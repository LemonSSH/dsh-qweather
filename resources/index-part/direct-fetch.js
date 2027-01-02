// 直连 HTTP 小工具：只用 node 核心 http/https，不走任何代理
import https from 'node:https'
import { USER_AGENT } from './constants.js'
import { isBlockedHostname } from './url-guard.js'

// GeoIP 响应体上限：防止异常服务用超大响应耗尽内存
const MAX_RESPONSE_BYTES = 64 * 1024

// 仅测试使用的注入点；生产环境保持 null
let directFetchOverride = null
export function setDirectFetchOverride(fn) {
  directFetchOverride = typeof fn === 'function' ? fn : null
}

// 发起一次不走代理的 GET，返回带 ok/status/json() 的小响应对象
export function fetchDirect(url, { headers = {}, timeout = 5000 } = {}) {
  if (directFetchOverride) return directFetchOverride(url, { headers, timeout })
  return new Promise((resolve, reject) => {
    let target
    try {
      target = new URL(String(url))
    } catch (error) {
      reject(error)
      return
    }
    // 直连只用于公网 GeoIP 服务，强制 https
    if (target.protocol !== 'https:') {
      reject(new Error('direct fetch requires https'))
      return
    }
    // 直连只访问内置公网 GeoIP 端点；即使 URL 来源于配置也拒绝本机 / 内网目标
    if (isBlockedHostname(target.hostname)) {
      reject(new Error('direct fetch blocked host'))
      return
    }
    let settled = false
    const finish = (fn, value) => {
      if (settled) return
      settled = true
      fn(value)
    }
    const request = https.request(
      target,
      {
        method: 'GET',
        agent: false,
        timeout,
        headers: {
          accept: 'application/json',
          'accept-encoding': 'identity',
          'user-agent': USER_AGENT,
          ...headers,
        },
      },
      (response) => {
        const chunks = []
        let bytes = 0
        response.on('data', (chunk) => {
          bytes += chunk.length
          if (bytes > MAX_RESPONSE_BYTES) {
            request.destroy(new Error('direct fetch response too large'))
            return
          }
          chunks.push(chunk)
        })
        response.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8')
          finish(resolve, {
            ok: response.statusCode >= 200 && response.statusCode < 300,
            status: response.statusCode,
            headers: response.headers,
            text: async () => text,
            json: async () => JSON.parse(text),
          })
        })
        response.on('aborted', () => finish(reject, new Error('direct fetch response aborted')))
        response.on('error', (error) => finish(reject, error))
        response.on('close', () => {
          if (!response.complete) finish(reject, new Error('direct fetch response incomplete'))
        })
      },
    )
    request.on('timeout', () => request.destroy(new Error('direct fetch timeout')))
    request.on('error', (error) => finish(reject, error))
    request.end()
  })
}
