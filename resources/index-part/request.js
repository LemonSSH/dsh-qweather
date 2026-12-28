/**
 * dsh-qweather Host 模块：HTTP 请求、错误映射与按接口缓存。
 * 所有请求走控制台分配的项目专属 API Host，并附带 JWT。
 */
import { QWeatherError } from './errors.js'
import { TTL_MINUTES, USER_AGENT, matchApiGroup, isApiGroupEnabled } from './constants.js'
import { accessToken, forgetToken } from './auth.js'
import { msg, codeMessage } from './texts.js'
import { normalizeApiHost } from './url-guard.js'
import { proxiedFetch } from './proxy.js'
import { assertUsageAllowed, recordBasicRequest } from './usage.js'

/** 单次 API 响应体上限：防止异常端点用超大响应耗尽内存。 */
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024

function httpMessage(status) {
  if (status === 401) return msg('authFailed')
  if (status === 403) return msg('forbidden')
  if (status === 429) return msg('rateLimited')
  if (status >= 500) return msg('http5xx', { status })
  return msg('httpOther', { status })
}

export async function callApi(state, settings, pathname, params = {}) {
  const group = matchApiGroup(pathname)
  if (group && !isApiGroupEnabled(settings, group.key)) {
    throw new QWeatherError(msg('apiDisabled', { name: msg(`apiGroup.${group.key}`) }), 'API_DISABLED')
  }
  // 基础 API 月度配额门槛与计数（付费分组及控制台统计不计入免费额度）。
  if (group && !group.paid) assertUsageAllowed(state, settings)
  const allowFakeIp = settings.allowFakeIp !== false
  const host = normalizeApiHost(settings.apiHost, { allowFakeIp })
  if (!host) throw new QWeatherError(msg('invalidApiHost'), 'INVALID_HOST')
  const url = new URL(`https://${host}${pathname}`)
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === '') continue
    url.searchParams.set(key, String(value))
  }
  const token = await accessToken(state, settings)
  if (group && !group.paid) recordBasicRequest(state, settings)
  let response
  try {
    response = await proxiedFetch(url, settings, {
      headers: {
        authorization: `Bearer ${token}`,
        'accept-encoding': 'gzip',
        'user-agent': USER_AGENT,
      },
      // 不跟随重定向：避免携带 JWT 的请求被转到未经验证的目标。
      timeout: settings.timeoutMs,
      maxBytes: MAX_RESPONSE_BYTES,
    })
  } catch (error) {
    if (error?.name === 'TimeoutError' || error?.name === 'AbortError' || error?.code === 'ETIMEDOUT') {
      throw new QWeatherError(msg('timeout', { timeout: settings.timeoutMs }), 'TIMEOUT')
    }
    throw new QWeatherError(msg('networkFailed', { host, reason: String(error?.message ?? error) }), 'NETWORK')
  }
  if (response.status === 401) forgetToken(state)
  if (!response.ok) throw new QWeatherError(httpMessage(response.status), `HTTP_${response.status}`)
  let body
  let text
  try {
    text = await response.text()
  } catch {
    throw new QWeatherError(msg('badJson'), 'BAD_JSON')
  }
  if (Buffer.byteLength(text, 'utf8') > MAX_RESPONSE_BYTES) {
    throw new QWeatherError(msg('bodyTooLarge'), 'BODY_TOO_LARGE')
  }
  try {
    body = JSON.parse(text)
  } catch {
    // 真遇到非 JSON（网关 HTML、代理错误页等）时带上简短诊断，便于定位，
    // 但截断并去掉控制字符，避免把整页内容或敏感数据塞进界面。
    const preview = String(text ?? '')
      .replace(/[\x00-\x1f\x7f]+/g, ' ')
      .trim()
      .slice(0, 120)
    const contentType = response.headers?.['content-type'] ? `, ${response.headers['content-type']}` : ''
    const detail = `${response.status}${contentType}${preview ? `: ${preview}` : ''}`
    throw new QWeatherError(`${msg('badJson')}（${detail}）`, 'BAD_JSON')
  }
  if (body && typeof body === 'object' && body.code !== undefined && String(body.code) !== '200') {
    const code = Number(body.code)
    const reason = codeMessage(code) ?? msg('unknownError')
    throw new QWeatherError(msg('apiError', { code: body.code, reason }), `API_${body.code}`)
  }
  return body
}

/** 触发容量整理的水位线；超过后先清过期项，仍超上限才按插入顺序淘汰最旧项。 */
const CACHE_LIMIT = 256

/**
 * 把过期条目从缓存里清掉；若清理后仍触顶，再淘汰最早插入的若干条。
 * Map 保持插入顺序，`keys().next()` 就是最旧的一条。只在写入超限时线性扫一遍，
 * 读命中路径不受影响。相比旧的整体 clear()，这里保留了仍然有效的结果，
 * 避免一次容量触顶把全部接口打回冷启动。
 */
function evictExpired(state, now) {
  const cache = state.cache
  if (cache.size < CACHE_LIMIT) return
  for (const [key, entry] of cache) {
    if (entry.expiresAt <= now) cache.delete(key)
  }
  while (cache.size >= CACHE_LIMIT) {
    const oldest = cache.keys().next()
    if (oldest.done) break
    cache.delete(oldest.value)
  }
}

/**
 * 按接口缓存响应。loader 返回 `{ ok: false }` 的结果不进缓存，避免把一次网络故障
 * 缓存成十分钟的“不可用”。同一 key 的并发调用共享同一个 in-flight 请求，
 * 防止界面定时刷新与工具调用撞在一起时重复打接口、重复签 JWT。
 */
export function cachedRequest(state, key, ttlMinutes, load) {
  const now = Date.now()
  const hit = state.cache.get(key)
  if (hit && hit.expiresAt > now) return Promise.resolve(hit.value)
  const running = state.inflight.get(key)
  if (running) return running
  const promise = load()
    .then((value) => {
      if (!(value && value.ok === false)) {
        evictExpired(state, Date.now())
        state.cache.set(key, { value, expiresAt: Date.now() + ttlMinutes * 60_000 })
      }
      return value
    })
    .finally(() => {
      state.inflight.delete(key)
    })
  state.inflight.set(key, promise)
  return promise
}

export function ttlFor(settings, action) {
  const base = TTL_MINUTES[action] ?? 10
  return settings.cacheMinutes > 0 ? Math.min(settings.cacheMinutes, base) : base
}

/**
 * 带缓存与 TTL 的接口调用：key 决定缓存槽位，action 决定建议缓存时长，
 * map 可选地把响应体整理成报告 / 摘要更趁手的小对象。
 */
export function cachedApi(state, settings, key, action, pathname, params, map) {
  // 中央准入门槛要在读缓存之前：关闭分组后，TTL 内的旧响应也不能再被任何调用路径命中。
  const group = matchApiGroup(pathname)
  if (group && !isApiGroupEnabled(settings, group.key)) {
    return Promise.reject(new QWeatherError(msg('apiDisabled', { name: msg(`apiGroup.${group.key}`) }), 'API_DISABLED'))
  }
  return cachedRequest(state, key, ttlFor(settings, action), async () => {
    const body = await callApi(state, settings, pathname, params)
    return map ? map(body) : body
  })
}
