/**
 * dsh-qweather Host 模块：网络目标校验。
 *
 * 插件会携带 JWT 访问 API Host，也会按配置地址检查在线升级；如果这些地址能被
 * 填成本机 / 内网 / 元数据地址，就会变成凭据外泄或 SSRF。所有对外目标统一在这里
 * 校验：接受公网域名 / 公网 IPv4；设置里勾选「允许 fakeIP」时，额外放行代理 TUN
 * 常用的 fake-ip 虚拟地址段。始终拒绝路径注入、用户信息、环回 / 链路本地
 *（云元数据）/ 组播保留地址与 .local/.internal 等内部后缀。
 */
const HOST_LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/
const IPV4 = /^(?:\d{1,3}\.){3}\d{1,3}$/
const BLOCKED_TLDS = new Set(['local', 'localhost', 'internal', 'lan', 'home', 'arpa', 'test', 'invalid', 'example'])
/** 会把任意 IP（含内网地址）解析出来的通配 DNS 服务，一并拒绝。 */
const WILDCARD_DOMAINS = new Set(['nip.io', 'xip.io', 'sslip.io', 'localtest.me', 'lvh.me', 'vcap.me'])

/**
 * 常见 fake-ip 地址段：代理 TUN 把域名解析到这些虚拟 IP，插件可能直接使用。
 * 198.18.0.0/15 是 Clash / Surge / sing-box 默认的 RFC 2544 基准测试段；
 * 其余为代理工具常见的自定义 fake-ip 池。
 */
function isFakeIpv4([a, b]) {
  return (
    (a === 198 && (b === 18 || b === 19)) ||
    (a === 100 && b >= 64 && b <= 127) ||
    a === 10 ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168)
  )
}

function isAlwaysBlockedIpv4([a, b]) {
  // 环回、链路本地（含 169.254.169.254 云元数据）、组播与保留地址始终拒绝。
  return a === 0 || a === 127 || (a === 169 && b === 254) || a >= 224
}

/** 私网 / 共享地址段：域名解析结果落到这些地址时同样视为内网目标。 */
function isPrivateIpv4([a, b, c]) {
  return (
    a === 10 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 192 && b === 0) ||
    (a === 198 && (b === 18 || b === 19)) ||
    (a === 198 && b === 51 && c === 100) ||
    (a === 203 && b === 0 && c === 113)
  )
}

/**
 * DNS 解析结果的 IP 校验：公网 IPv4 放行，内网 / 环回 / 保留地址拒绝；
 * fake-ip 段仅在用户开启「允许 fakeIP」时放行。IPv6 与非法字面量一律拒绝。
 * 与 isBlockedHostname 不同，这里是给解析出的 IP 用的，不禁止公网 IP 字面量。
 */
export function isUnsafeResolvedIp(address, { allowFakeIp = false } = {}) {
  const host = String(address ?? '').trim().toLowerCase()
  if (!IPV4.test(host)) return true
  const parts = host.split('.').map(Number)
  if (parts.some((part) => part > 255) || isAlwaysBlockedIpv4(parts)) return true
  if (!isPrivateIpv4(parts)) return false
  return !(allowFakeIp && isFakeIpv4(parts))
}

/**
 * 判断主机名是否指向本机 / 内网；域名语法非法时也判为不可用。
 * allowFakeIp 为真时放行常见 fake-ip 段（由设置里的「允许 fakeIP」控制，默认开启）。
 */
export function isBlockedHostname(hostname, { allowFakeIp = false } = {}) {
  const host = String(hostname ?? '').trim().toLowerCase().replace(/\.$/, '')
  if (!host || host.length > 253) return true
  // IPv6 字面量（含 [::1]、[::ffff:127.0.0.1]）一律不接受。
  if (host.startsWith('[') || host.includes(':')) return true
  if (IPV4.test(host)) {
    const parts = host.split('.').map(Number)
    if (parts.some((part) => part > 255)) return true
    return isAlwaysBlockedIpv4(parts) || !(allowFakeIp && isFakeIpv4(parts))
  }
  const labels = host.split('.')
  if (labels.length < 2) return true
  if (!labels.every((label) => HOST_LABEL.test(label))) return true
  const tld = labels[labels.length - 1]
  if (!/^[a-z]{2,}$/.test(tld) || BLOCKED_TLDS.has(tld)) return true
  if (WILDCARD_DOMAINS.has(labels.slice(-2).join('.'))) return true
  // 通配 DNS 常见 `127.0.0.1.nip.io` 式写法：域名里嵌了 IPv4 字面量。
  if (/\d{1,3}(?:\.\d{1,3}){3}/.test(host)) return true
  return false
}

/**
 * 校验 API Host（可带端口，不带协议 / 路径 / 查询 / 用户信息）。
 * 合法返回小写 `host[:port]`，不合法返回 ''（由 missingSettings 视为未配置）。
 */
export function normalizeApiHost(value, options = {}) {
  const text = String(value ?? '')
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/\/+$/, '')
  if (!text || /[\s/?#@\\]/.test(text) || /[\x00-\x1f\x7f]/.test(text)) return ''
  let hostname = text
  let port = ''
  const colon = text.lastIndexOf(':')
  if (colon >= 0) {
    hostname = text.slice(0, colon)
    port = text.slice(colon + 1)
    if (!/^\d{1,5}$/.test(port)) return ''
    const portNumber = Number(port)
    if (portNumber < 1 || portNumber > 65535) return ''
  }
  if (isBlockedHostname(hostname, options)) return ''
  return `${hostname.toLowerCase()}${port ? `:${port}` : ''}`
}

/** 校验对外 URL：默认只允许 https，可选 allowHttp 供显示层外链使用。 */
export function normalizeSecureUrl(value, { allowHttp = false, allowFakeIp = false } = {}) {
  const text = String(value ?? '').trim()
  if (!text || text.length > 2048) return ''
  let parsed
  try {
    parsed = new URL(text)
  } catch {
    return ''
  }
  if (allowHttp ? parsed.protocol !== 'https:' && parsed.protocol !== 'http:' : parsed.protocol !== 'https:') {
    return ''
  }
  if (parsed.username || parsed.password) return ''
  if (isBlockedHostname(parsed.hostname, { allowFakeIp })) return ''
  return parsed.href
}

/** 界面里可点击的外链（如升级检查返回的 release 页面）也必须通过同样的校验。 */
export function isSafeExternalUrl(value, options = {}) {
  return Boolean(normalizeSecureUrl(value, options))
}
