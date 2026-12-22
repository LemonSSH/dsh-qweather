/**
 * 直连 HTTP 小工具：只用 node 核心 http/https，不走任何代理。
 *
 * 为什么不用全局 fetch：Node 24 起全局 fetch 可能被 NODE_USE_ENV_PROXY 装配成
 * EnvHttpProxyAgent，会自动读取 HTTP_PROXY / HTTPS_PROXY / ALL_PROXY。查公网 IP 时
 * 走代理得到的是代理出口地址，不是本机的 IPv6/IPv4，也会把请求交给第三方代理。
 * http/https.request 不读取这些环境变量；agent:false 明确不复用任何连接池。
 */
import http from 'node:http'
import https from 'node:https'
import { USER_AGENT } from './constants.js'

/** GeoIP 响应体上限：防止异常服务用超大响应耗尽内存。 */
const MAX_RESPONSE_BYTES = 64 * 1024

/** 仅测试使用的注入点；生产环境保持 null。 */
let directFetchOverride = null
export function setDirectFetchOverride(fn) {
  directFetchOverride = typeof fn === 'function' ? fn : null
}

/**
 * 发起一次不走代理的 GET，返回带 ok/status/json() 的小响应对象。
 * @param {string} url
 * @param {{headers?: Record<string,string>, timeout?: number}} [options]
 */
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
    // 直连只用于公网 GeoIP 服务，强制 https，避免明文泄露本机公网 IP。
    if (target.protocol !== 'https:') {
      reject(new Error('direct fetch requires https'))
      return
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
          resolve({
            ok: response.statusCode >= 200 && response.statusCode < 300,
            status: response.statusCode,
            headers: response.headers,
            text: async () => text,
            json: async () => JSON.parse(text),
          })
        })
      },
    )
    request.on('timeout', () => request.destroy(new Error('direct fetch timeout')))
    request.on('error', reject)
    request.end()
  })
}
