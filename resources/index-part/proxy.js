// dsh-qweather Host 模块：按「设置 → 网络」的连接方式发起对外请求
import http from 'node:http'
import https from 'node:https'
import net from 'node:net'
import tls from 'node:tls'
import { CODEC_LOCAL } from './primitives.js'
import { lookup as dnsLookup } from 'node:dns'
import { brotliDecompressSync, gunzipSync, inflateSync } from 'node:zlib'
import { USER_AGENT } from './constants.js'
import { isBlockedHostname, isUnsafeResolvedIp } from './url-guard.js'

export const NETWORK_MODES = ['none', 'system', 'custom']
export const PROXY_TYPES = ['http', 'socks5']

const DEFAULT_PORTS = { http: 80, https: 443, socks5: 1080, socks5h: 1080 }
const MAX_PROXY_URL_LENGTH = 512
export const MAX_AUTH_LENGTH = 255
const HOSTNAME_RE = /^(?:(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)*[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?|(?:\d{1,3}\.){3}\d{1,3}|\[[0-9a-f:]+\])$/i

function networkError(code, message, cause) {
  const error = new Error(message)
  error.code = code
  if (cause) error.cause = cause
  return error
}

// 解析代理地址。kind 为 'http' / 'socks5' / 'auto'（自动按协议判定）
export function parseProxyUrl(raw, kind = 'auto') {
  let text = String(raw ?? '').trim()
  if (!text || text.length > MAX_PROXY_URL_LENGTH || /[\s\x00-\x1f\x7f]/.test(text)) return null
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) {
    text = `${kind === 'socks5' ? 'socks5' : 'http'}://${text}`
  }
  let parsed
  try {
    parsed = new URL(text)
  } catch {
    return null
  }
  const protocol = parsed.protocol.toLowerCase()
  let proxyKind
  if (protocol === 'http:' || protocol === 'https:') {
    if (kind === 'socks5') return null
    proxyKind = 'http'
  } else if (protocol === 'socks5:' || protocol === 'socks5h:') {
    if (kind === 'http') return null
    proxyKind = 'socks5'
  } else {
    return null
  }
  const host = parsed.hostname.toLowerCase()
  if (!host || !HOSTNAME_RE.test(host)) return null
  const port = parsed.port ? Number(parsed.port) : DEFAULT_PORTS[protocol.slice(0, -1)]
  if (!Number.isInteger(port) || port < 1 || port > 65535) return null
  let username = ''
  let password = ''
  try {
    username = decodeURIComponent(parsed.username)
    password = decodeURIComponent(parsed.password)
  } catch {
    return null
  }
  if (
    Buffer.byteLength(username, 'utf8') > MAX_AUTH_LENGTH
    || Buffer.byteLength(password, 'utf8') > MAX_AUTH_LENGTH
  ) return null
  return {
    kind: proxyKind,
    tls: protocol === 'https:',
    host,
    port,
    username,
    password,
    auth: username || password ? `Basic ${Buffer.from(`${username}:${password}`).toString(CODEC_LOCAL)}` : '',
  }
}

// 归一化自定义代理地址：去掉可能内嵌的 userinfo，只保留 scheme + host + port
export function cleanProxyUrl(raw, kind = 'auto') {
  const parsed = parseProxyUrl(raw, kind)
  if (!parsed) return ''
  const scheme = parsed.tls ? 'https' : parsed.kind === 'socks5' ? 'socks5' : 'http'
  return `${scheme}://${parsed.host}:${parsed.port}`
}

// 由独立凭据字段生成代理认证头；无凭据时返回空串
export function proxyAuthHeader(username, password) {
  const user = String(username ?? '')
  const pass = String(password ?? '')
  if (!user && !pass) return ''
  if (
    Buffer.byteLength(user, 'utf8') > MAX_AUTH_LENGTH
    || Buffer.byteLength(pass, 'utf8') > MAX_AUTH_LENGTH
  ) return ''
  return `Basic ${Buffer.from(`${user}:${pass}`).toString(CODEC_LOCAL)}`
}

// NO_PROXY：支持 `*`、`example.com`、`.example.com` 与可选端口
function noProxyMatches(hostname, noProxy) {
  const host = String(hostname ?? '').toLowerCase()
  for (const raw of String(noProxy ?? '').split(',')) {
    const entry = raw.trim().toLowerCase()
    if (!entry) continue
    const rule = entry.replace(/:\d+$/, '').replace(/^\./, '')
    if (rule === '*') return true
    if (host === rule || host.endsWith(`.${rule}`)) return true
  }
  return false
}

// 解析代理并把“未配置代理”与“已配置但无效”区分开，后者不能静默直连
function resolveProxyState(settings, targetUrl) {
  const mode = NETWORK_MODES.includes(settings?.networkMode) ? settings.networkMode : 'none'
  if (mode === 'none') return { proxy: null }
  let target
  try {
    target = new URL(String(targetUrl))
  } catch {
    return { proxy: null }
  }
  if (mode === 'system') {
    if (noProxyMatches(target.hostname, process.env.NO_PROXY || process.env.no_proxy)) return { proxy: null }
    const env = process.env
    const raw = target.protocol === 'https:'
      ? env.HTTPS_PROXY || env.https_proxy || env.ALL_PROXY || env.all_proxy || env.HTTP_PROXY || env.http_proxy
      : env.HTTP_PROXY || env.http_proxy || env.ALL_PROXY || env.all_proxy || env.HTTPS_PROXY || env.https_proxy
    if (!String(raw ?? '').trim()) return { proxy: null }
    const proxy = parseProxyUrl(raw, 'auto')
    if (!proxy) return { proxy: null, error: 'configured system proxy is invalid or unsupported' }
    return { proxy }
  }
  const useSocks5 = settings.proxyType === 'socks5'
  const raw = useSocks5 ? settings.socks5Proxy : settings.httpProxy
  if (!String(raw ?? '').trim()) return { proxy: null, error: 'configured proxy is missing' }
  const proxy = parseProxyUrl(raw, useSocks5 ? 'socks5' : 'http')
  if (!proxy) return { proxy: null, error: 'configured proxy is invalid or unsupported' }
  const username = useSocks5 ? settings.socks5ProxyUsername : settings.httpProxyUsername
  const password = useSocks5 ? settings.socks5ProxyPassword : settings.httpProxyPassword
  const auth = proxyAuthHeader(username, password)
  if (!auth) return { proxy }
  return {
    proxy: {
      ...proxy,
      username: String(username ?? ''),
      password: String(password ?? ''),
      auth,
    },
  }
}

// 按网络模式与 NO_PROXY 决定本次请求使用的代理；返回 null 表示直连
export function resolveProxy(settings, targetUrl) {
  return resolveProxyState(settings, targetUrl).proxy
}

// 建立到代理本身的 TCP 连接；HTTPS 代理再包一层 TLS
function connectProxyTransport(proxy, timeout) {
  return new Promise((resolve, reject) => {
    const socket = net.connect({ host: proxy.host, port: proxy.port })
    let settled = false
    const fail = (error) => {
      if (settled) return
      settled = true
      socket.destroy()
      reject(error)
    }
    socket.setTimeout(timeout, () => fail(networkError('ETIMEDOUT', 'proxy connection timeout')))
    socket.once('error', (error) => fail(networkError('EPROXY', `proxy connection failed: ${error.code || 'error'}`)))
    socket.once('connect', () => {
      if (!proxy.tls) {
        settled = true
        socket.setTimeout(0)
        resolve(socket)
        return
      }
      const secure = tls.connect({ socket, servername: proxy.host, rejectUnauthorized: true })
      secure.setTimeout(timeout, () => fail(networkError('ETIMEDOUT', 'proxy TLS timeout')))
      secure.once('error', (error) => fail(networkError('EPROXY', `proxy TLS failed: ${error.code || 'error'}`)))
      secure.once('secureConnect', () => {
        if (settled) return
        settled = true
        secure.setTimeout(0)
        resolve(secure)
      })
    })
  })
}

// HTTP CONNECT 隧道：向代理申请连到目标 host:port，拿到已连通的双向 socket
async function openHttpConnect(proxy, targetHost, targetPort, timeout) {
  const transport = await connectProxyTransport(proxy, timeout)
  const authority = `${targetHost}:${targetPort}`
  const headers = { host: authority }
  if (proxy.auth) headers['proxy-authorization'] = proxy.auth
  return new Promise((resolve, reject) => {
    let settled = false
    const done = (error, socket) => {
      if (settled) return
      settled = true
      if (error) {
        transport.destroy()
        reject(error)
        return
      }
      resolve(socket)
    }
    const request = http.request({
      host: proxy.host,
      port: proxy.port,
      method: 'CONNECT',
      path: authority,
      headers,
      timeout,
      createConnection: () => transport,
    })
    request.once('connect', (response, socket, head) => {
      if (response.statusCode !== 200) {
        done(networkError('EPROXY', `proxy CONNECT rejected: ${response.statusCode}`))
        return
      }
      if (head?.length) socket.unshift(head)
      done(null, socket)
    })
    request.once('response', (response) => {
      response.resume()
      done(networkError('EPROXY', `proxy rejected: ${response.statusCode}`))
    })
    request.once('timeout', () => done(networkError('ETIMEDOUT', 'proxy CONNECT timeout')))
    request.once('error', (error) => done(networkError('EPROXY', `proxy CONNECT failed: ${error.code || 'error'}`)))
    request.end()
  })
}

// 从 socket 读满 n 字节；不足或超时即视为代理握手失败
const pendingHandshakeBytes = new WeakMap()

function readExact(socket, size, timeout) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let received = 0
    let settled = false
    // 单步的 idle 超时之外再加总时长上限：多步握手不能靠每步重置超时无限拖延
    const deadline = Date.now() + timeout
    const cleanup = () => {
      socket.off('data', onData)
      socket.off('end', onEnd)
      socket.off('error', onError)
      socket.off('timeout', onTimeout)
    }
    const fail = (error) => {
      if (settled) return
      settled = true
      cleanup()
      reject(error)
    }
    // 一次读取可能连带收到后续握手阶段的字节，留到下一次 readExact 消费，不用 socket.unshift（暂停流上 unshift 不会自动触发下一个 data 监听器）
    const finishIfReady = () => {
      if (settled || received < size) return
      settled = true
      cleanup()
      const buffer = Buffer.concat(chunks)
      resolve(buffer.subarray(0, size))
      if (buffer.length > size) pendingHandshakeBytes.set(socket, buffer.subarray(size))
    }
    const onData = (chunk) => {
      if (Date.now() > deadline) {
        fail(networkError('ETIMEDOUT', 'proxy handshake timeout'))
        return
      }
      chunks.push(chunk)
      received += chunk.length
      finishIfReady()
    }
    const onEnd = () => fail(networkError('EPROXY', 'proxy closed during handshake'))
    const onError = (error) => fail(networkError('EPROXY', `proxy socket failed: ${error.code || 'error'}`))
    const onTimeout = () => fail(networkError('ETIMEDOUT', 'proxy handshake timeout'))
    socket.setTimeout(timeout, onTimeout)
    socket.on('data', onData)
    socket.once('end', onEnd)
    socket.once('error', onError)
    socket.once('timeout', onTimeout)
    if (socket.readableEnded) onEnd()
    const queued = pendingHandshakeBytes.get(socket)
    if (queued) {
      pendingHandshakeBytes.delete(socket)
      chunks.push(queued)
      received += queued.length
      finishIfReady()
    }
  })
}

// SOCKS5 CONNECT（RFC 1928，支持无认证与用户名/密码认证）
async function openSocks5(proxy, targetHost, targetPort, timeout) {
  const socket = await connectProxyTransport(proxy, timeout)
  try {
    const authMethod = proxy.username || proxy.password ? 0x02 : 0x00
    socket.write(Buffer.from([0x05, 0x01, authMethod]))
    const greeting = await readExact(socket, 2, timeout)
    if (greeting[0] !== 0x05 || greeting[1] === 0xff) {
      throw networkError('EPROXY', 'proxy SOCKS5 auth method rejected')
    }
    if (greeting[1] === 0x02) {
      if (!proxy.username && !proxy.password) throw networkError('EPROXY', 'proxy requested unexpected auth')
      const user = Buffer.from(proxy.username, 'utf8')
      const pass = Buffer.from(proxy.password, 'utf8')
      if (user.length > 255 || pass.length > 255) {
        throw networkError('EPROXY', 'proxy SOCKS5 credentials too long')
      }
      socket.write(Buffer.concat([Buffer.from([0x01, user.length]), user, Buffer.from([pass.length]), pass]))
      const auth = await readExact(socket, 2, timeout)
      if (auth[0] !== 0x01 || auth[1] !== 0x00) throw networkError('EPROXY', 'proxy SOCKS5 auth failed')
    } else if (greeting[1] !== 0x00) {
      throw networkError('EPROXY', 'unsupported SOCKS5 auth method')
    }

    const isIpv4 = /^(?:\d{1,3}\.){3}\d{1,3}$/.test(targetHost)
    const hostBuf = Buffer.from(targetHost, 'ascii')
    if (!isIpv4 && (hostBuf.length < 1 || hostBuf.length > 255)) {
      throw networkError('EPROXY', 'proxy target hostname too long')
    }
    const addr = isIpv4
      ? Buffer.concat([Buffer.from([0x01]), ...targetHost.split('.').map((part) => Buffer.from([Number(part)]))])
      : Buffer.concat([Buffer.from([0x03, hostBuf.length]), hostBuf])
    const portBuf = Buffer.alloc(2)
    portBuf.writeUInt16BE(targetPort)
    socket.write(Buffer.concat([Buffer.from([0x05, 0x01, 0x00]), addr, portBuf]))

    const header = await readExact(socket, 4, timeout)
    if (header[0] !== 0x05 || header[1] !== 0x00) {
      throw networkError('EPROXY', `proxy SOCKS5 connect rejected: ${header[1]}`)
    }
    const boundLength = header[3] === 0x01 ? 4 : header[3] === 0x04 ? 16 : header[3] === 0x03 ? null : -1
    if (boundLength === -1) throw networkError('EPROXY', 'proxy SOCKS5 reply malformed')
    if (boundLength === null) {
      const lenBuf = await readExact(socket, 1, timeout)
      await readExact(socket, lenBuf[0] + 2, timeout)
    } else {
      await readExact(socket, boundLength + 2, timeout)
    }
    socket.setTimeout(0)
    return socket
  } catch (error) {
    socket.destroy()
    throw error
  }
}

// 按代理类型建立隧道，并在 https 目标时完成带主机名校验的 TLS 握手
export async function openChannel(proxy, target, timeout) {
  const port = target.port ? Number(target.port) : target.protocol === 'https:' ? 443 : 80
  const socket = proxy.kind === 'socks5'
    ? await openSocks5(proxy, target.hostname, port, timeout)
    : await openHttpConnect(proxy, target.hostname, port, timeout)
  if (target.protocol !== 'https:') return socket
  return new Promise((resolve, reject) => {
    const secure = tls.connect({ socket, servername: target.hostname, rejectUnauthorized: true, timeout })
    const fail = (error) => {
      secure.destroy()
      reject(error)
    }
    secure.once('error', () => fail(networkError('EPROXY', 'TLS verification failed for proxy target')))
    secure.once('timeout', () => fail(networkError('ETIMEDOUT', 'TLS handshake timeout')))
    secure.once('secureConnect', () => {
      if (secure.authorized === false) {
        fail(networkError('EPROXY', 'TLS verification failed for proxy target'))
        return
      }
      secure.setTimeout(0)
      resolve(secure)
    })
  })
}

// 解压响应体；解压前后都限制大小，防止压缩炸弹
function decodeBody(buffer, encoding, maxBytes) {
  const enc = String(encoding ?? '').toLowerCase().trim()
  let decoded = buffer
  // maxOutputLength 限制解压后字节数，避免小压缩输入展开成超大响应耗尽内存
  const limit = { maxOutputLength: maxBytes }
  if (enc.includes('gzip')) decoded = gunzipSync(buffer, limit)
  else if (enc.includes('deflate')) decoded = inflateSync(buffer, limit)
  else if (enc.includes('br')) decoded = brotliDecompressSync(buffer, limit)
  if (decoded.length > maxBytes) throw new Error('response too large')
  return decoded.toString('utf8')
}

// 防止域名在校验后重新解析到 127.0.0.1 / 169.254.169.254 等内网地址（DNS rebinding）
function safeLookup(allowFakeIp) {
  return (hostname, options, callback) => {
    const opts = typeof options === 'object' && options ? options : { family: options }
    dnsLookup(hostname, { ...opts, all: true }, (error, addresses) => {
      if (error) return callback(error)
      const safe = addresses.filter(({ address }) => !isUnsafeResolvedIp(address, { allowFakeIp }))
      if (!safe.length) return callback(new Error('blocked request target'))
      if (opts.all) return callback(null, safe)
      return callback(null, safe[0].address, safe[0].family)
    })
  }
}

// 发一次 GET：channel 为 null 时直接发起 https/http 请求（agent:false），否则在已建立的 CONNECT / SOCKS5 / TLS 通道上发送 HTTP 报文
export function sendRequest(channel, target, { headers = {}, timeout = 12_000, maxBytes = 2 * 1024 * 1024, allowFakeIp = false } = {}) {
  return new Promise((resolve, reject) => {
    const direct = !channel
    // 数字 IP 会跳过 DNS 回调，这里兜底校验字面量目标（域名由 safeLookup 校验解析结果）
    if (direct && isBlockedHostname(target.hostname, { allowFakeIp })) {
      reject(networkError('EBADURL', 'blocked request target'))
      return
    }
    const transport = direct ? (target.protocol === 'https:' ? https : http) : http
    const options = {
      host: target.hostname,
      port: target.port || (target.protocol === 'https:' ? 443 : 80),
      path: `${target.pathname}${target.search}`,
      method: 'GET',
      headers: {
        accept: 'application/json',
        'accept-encoding': 'gzip',
        'user-agent': USER_AGENT,
        ...headers,
      },
      agent: false,
      timeout,
    }
    if (!direct) {
      options.createConnection = () => channel
      // createConnection 只在未指定 agent 时生效；agent:false 会让 Node 忽略它并直连目标
      delete options.agent
    } else options.lookup = safeLookup(allowFakeIp)
    const request = transport.request(options, (response) => {
      const chunks = []
      let bytes = 0
      response.on('data', (chunk) => {
        bytes += chunk.length
        if (bytes > maxBytes) {
          fail(new Error('response too large'))
          return
        }
        chunks.push(chunk)
      })
      response.on('end', () => {
        if (settled) return
        settled = true
        let text
        try {
          text = decodeBody(Buffer.concat(chunks), response.headers['content-encoding'], maxBytes)
        } catch {
          reject(new Error('response body invalid'))
          return
        }
        resolve({
          ok: response.statusCode >= 200 && response.statusCode < 300,
          status: response.statusCode,
          headers: response.headers,
          text: async () => text,
          json: async () => JSON.parse(text),
        })
      })
      response.on('error', fail)
    })
    let settled = false
    const fail = (error) => {
      if (settled) return
      settled = true
      request.destroy()
      reject(error)
    }
    request.once('timeout', () => fail(networkError('ETIMEDOUT', 'request timeout')))
    request.once('error', (error) => fail(networkError('ENETWORK', error.message)))
    request.end()
  })
}

// 按网络设置发起 GET，返回 `{ ok, status, text, json }`
export async function proxiedFetch(url, settings, options = {}) {
  const { headers = {}, timeout = 12_000, maxBytes = 2 * 1024 * 1024, allowHttp = false } = options
  let target
  try {
    target = new URL(String(url))
  } catch {
    throw networkError('EBADURL', 'invalid request url')
  }
  if (target.protocol !== 'https:' && !(allowHttp && target.protocol === 'http:')) {
    throw networkError('EBADURL', 'request url requires https')
  }
  if (isBlockedHostname(target.hostname, { allowFakeIp: settings?.allowFakeIp !== false })) {
    throw networkError('EBADURL', 'blocked request target')
  }
  const resolved = resolveProxyState(settings, target)
  if (resolved.error) throw networkError('EPROXY', resolved.error)
  const proxy = resolved.proxy
  if (!proxy) {
    return sendRequest(null, target, { headers, timeout, maxBytes, allowFakeIp: settings?.allowFakeIp !== false })
  }
  const channel = await openChannel(proxy, target, timeout)
  return sendRequest(channel, target, { headers, timeout, maxBytes })
}
