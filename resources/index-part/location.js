/**
 * dsh-qweather Host 模块：位置解析。
 * 城市检索、坐标写法、GeoIP 兜底、手动位置与模糊匹配提示。
 */
import { API } from './constants.js'
import { QWeatherError } from './errors.js'
import { cachedRequest, ttlFor, callApi } from './request.js'
import { asText } from './settings.js'
import { msg } from './texts.js'
import { fetchDirect } from './direct-fetch.js'
import { proxiedFetch, resolveProxy } from './proxy.js'
import { readFileSync, readlinkSync } from 'node:fs'
import { networkInterfaces } from 'node:os'

/** 仅测试使用的注入点；生产环境保持 null，可同时替换直连与代理两条 GeoIP 通道。 */
let geoFetchOverride = null
export function setGeoFetchOverride(fn) {
  geoFetchOverride = typeof fn === 'function' ? fn : null
}

const COORDINATES = /^\s*(-?\d{1,3}(?:\.\d+)?)\s*,\s*(-?\d{1,3}(?:\.\d+)?)\s*$/

export function formatCoordinates(place) {
  return `${Number(place.lat).toFixed(2)},${Number(place.lon).toFixed(2)}`
}

/** v1 接口把坐标放在路径里：/接口/纬度/经度 */
export function pointPath(base, place) {
  return `${base}/${Number(place.lat).toFixed(2)}/${Number(place.lon).toFixed(2)}`
}

/** v7 接口把坐标放在 location 查询参数里：经度,纬度 */
export function queryCoordinates(place) {
  return `${Number(place.lon).toFixed(2)},${Number(place.lat).toFixed(2)}`
}

export async function lookupCity(state, settings, query) {
  const key = `geo:${settings.apiLang}:${settings.range}:${query.toLowerCase()}`
  return cachedRequest(state, key, ttlFor(settings, 'lookup'), async () => {
    const body = await callApi(state, settings, API.lookup, {
      location: query,
      lang: settings.apiLang,
      range: settings.range,
    })
    const list = Array.isArray(body?.location) ? body.location : []
    return list.map((item) => ({
      id: item.id ?? '',
      name: item.name ?? '',
      adm1: item.adm1 ?? '',
      adm2: item.adm2 ?? '',
      country: item.country ?? '',
      lat: item.lat ?? '',
      lon: item.lon ?? '',
      tz: item.tz ?? '',
      utcOffset: item.utcOffset ?? '',
    }))
  })
}

/**
 * 公网 IP 的 GeoIP 定位，按 IP 族分开：IPv6 命中先于 GPS，IPv4 命中殿后。
 * 只用不要求 API Key 的公开接口；命中按族缓存一天，失败不缓存，
 * 避免一次网络抖动把定位钉死一整天。
 */
/** 统一 GeoIP 返回形状：地点名 / 区域 / 国家缺省为空串。 */
const geoPlace = (ip, lat, lon, city, region, country) => ({ ip, lat, lon, city, region, country })
const GEOIP_TIMEOUT_MS = 5000
const GEOIP_TTL_MS = 86_400_000

/**
 * families 决定端点可用于哪一族；族由响应里的 ip 字段判定（含 ':' 即 IPv6），
 * 不依赖运行环境的协议栈偏好。ip-api.com 只走 IPv4，其余三家同时支持两族；
 * 自动模式优先尝试 MyIP.la，失败后再依次回退。
 */
const GEOIP_ENDPOINTS = [
  {
    id: 'myip',
    families: ['ipv6', 'ipv4'],
    url: 'https://api.myip.la/en?json',
    pick: (body) =>
      geoPlace(body?.ip, Number(body?.location?.latitude), Number(body?.location?.longitude), body?.location?.city ?? '', body?.location?.province ?? '', body?.location?.country_name ?? ''),
  },
  {
    id: 'ipinfo',
    families: ['ipv6', 'ipv4'],
    url: 'https://ipinfo.io/json',
    pick: (body) => {
      const [latText, lonText] = String(body?.loc ?? '').split(',')
      return geoPlace(body?.ip, Number(latText), Number(lonText), body?.city ?? '', body?.region ?? '', body?.country ?? '')
    },
  },
  {
    id: 'ipapi',
    families: ['ipv4'],
    url: 'https://ip-api.com/json/?fields=status,lat,lon,city,regionName,country',
    pick: (body) =>
      body?.status === 'success'
        ? geoPlace(body?.query, Number(body?.lat), Number(body?.lon), body?.city ?? '', body?.regionName ?? '', body?.country ?? '')
        : null,
  },
  {
    id: 'ipapi-co',
    families: ['ipv6', 'ipv4'],
    url: 'https://ipapi.co/json/',
    pick: (body) =>
      geoPlace(body?.ip, Number(body?.latitude), Number(body?.longitude), body?.city ?? '', body?.region ?? '', body?.country_name ?? ''),
  },
]

/** IPv6 地址含 ':'；缺失或非法的 IP 不算命中该族。 */
function matchesFamily(ip, family) {
  if (typeof ip !== 'string' || !ip.trim()) return false
  return family === 'ipv6' ? ip.includes(':') : !ip.includes(':')
}

/**
 * 本机是否存在全局 IPv6 地址。Linux 容器多数只配了 IPv4，
 * 这时逐个尝试 IPv6 GeoIP 端点只会连续超时（4 × 5 秒）；
 * 未启用代理时直接跳过 IPv6 这一环，已启用代理则出口仍可能有 IPv6，不跳过。
 */
export function hasGlobalIpv6() {
  for (const list of Object.values(networkInterfaces())) {
    if (!Array.isArray(list)) continue
    for (const item of list) {
      if ((item.family !== 'IPv6' && item.family !== 6) || item.internal || item.scopeid) continue
      const address = String(item.address ?? '').toLowerCase()
      if (!address || address === '::1' || /^f[cd]/.test(address) || /^fe80/.test(address)) continue
      return true
    }
  }
  return false
}

/** 容器只读时区线索：TZ 环境变量 → /etc/timezone → /etc/localtime 符号链接。 */
export function containerTimezone() {
  const candidates = []
  const envTz = String(process.env.TZ ?? '').trim()
  if (envTz) candidates.push(envTz)
  try {
    candidates.push(readFileSync('/etc/timezone', 'utf8').trim())
  } catch {
    // 非 Debian 系没有这个文件。
  }
  try {
    const link = readlinkSync('/etc/localtime')
    const index = link.indexOf('zoneinfo/')
    if (index >= 0) candidates.push(link.slice(index + 'zoneinfo/'.length).trim())
  } catch {
    // /etc/localtime 不是指向 zoneinfo 的符号链接。
  }
  for (const tz of candidates) {
    if (!tz || tz.length > 64 || !/^[A-Za-z0-9_+\-/.]+$/.test(tz)) continue
    if (/^(?:etc\/)?(?:utc|gmt|gmt0|zulu|posix|right)(?:\/|$)/i.test(tz)) continue
    try {
      new Intl.DateTimeFormat('en-US', { timeZone: tz }).format()
    } catch {
      continue
    }
    return tz
  }
  return ''
}

/** 常见 IANA 时区对应的中文城市名，避免英文城市名在和风检索里落空。 */
const TZ_CITY_NAMES = {
  'Asia/Shanghai': '上海',
  'Asia/Chongqing': '重庆',
  'Asia/Urumqi': '乌鲁木齐',
  'Asia/Hong_Kong': '香港',
  'Asia/Macau': '澳门',
  'Asia/Taipei': '台北',
  'Asia/Tokyo': '东京',
  'Asia/Seoul': '首尔',
  'Asia/Singapore': '新加坡',
  'Asia/Bangkok': '曼谷',
  'Asia/Kolkata': '新德里',
  'Asia/Dubai': '迪拜',
  'Europe/London': '伦敦',
  'Europe/Paris': '巴黎',
  'Europe/Berlin': '柏林',
  'Europe/Moscow': '莫斯科',
  'America/New_York': '纽约',
  'America/Los_Angeles': '洛杉矶',
  'America/Chicago': '芝加哥',
  'America/Toronto': '多伦多',
  'Australia/Sydney': '悉尼',
}

/** 时区兜底：只做粗略推断，结果由 source='timezone' 显式标注，不冒充 IP 定位。 */
async function timezoneLookup(state, settings) {
  const tz = containerTimezone()
  if (!tz) return null
  const queries = [TZ_CITY_NAMES[tz], String(tz).split('/').pop().replace(/_/g, ' ').trim()]
  for (const query of [...new Set(queries.filter(Boolean))]) {
    try {
      const found = await lookupCity(state, settings, query)
      if (found[0]) return { ...found[0], tz: found[0].tz || tz, timezone: tz }
    } catch {
      // 和风接口不可用时保留下一个候选，不阻断。
    }
  }
  return null
}

async function geoIpLookup(state, settings, family) {
  const provider = typeof settings?.ipProvider === 'string' ? settings.ipProvider : 'auto'
  const endpoints = GEOIP_ENDPOINTS.filter(
    (endpoint) => (provider === 'auto' || endpoint.id === provider) && endpoint.families.includes(family),
  )
  if (!endpoints.length) return null
  const proxy = resolveProxy(settings, endpoints[0].url)
  const key = `geoip:${provider}:${family}${proxy ? `:proxy:${proxy.kind}:${proxy.host}:${proxy.port}` : ''}`
  const hit = state.cache.get(key)
  if (hit && hit.expiresAt > Date.now()) return hit.value
  for (const endpoint of endpoints) {
    // 直连优先：本机有直连出网时绝不把公网 IP 查询交给代理。
    // 仅当直连失败且已开启 system/custom 代理时才回退到代理出口 IP，
    // 解决 Linux 容器「只能经代理出网」导致的定位不可用，并用 viaProxy 显式标注。
    const attempts = [{ fetch: fetchDirect, viaProxy: false }]
    if (resolveProxy(settings, endpoint.url)) {
      attempts.push({
        fetch: (url, { headers, timeout }) =>
          proxiedFetch(url, settings, { headers, timeout, maxBytes: 64 * 1024 }),
        viaProxy: true,
      })
    }
    for (const attempt of attempts) {
      try {
        const request = { headers: { accept: 'application/json' }, timeout: GEOIP_TIMEOUT_MS }
        const response = geoFetchOverride
          ? await geoFetchOverride(endpoint.url, { ...request, viaProxy: attempt.viaProxy })
          : await attempt.fetch(endpoint.url, request)
        if (!response.ok) continue
        const picked = endpoint.pick(await response.json())
        if (!picked || !matchesFamily(picked.ip, family)) continue
        if (!Number.isFinite(picked.lat) || !Number.isFinite(picked.lon)) continue
        // 脱敏：只判 IP 族，不留存原始公网地址；缓存和返回值只带粗粒度位置。
        const { ip: _rawIp, ...safePlace } = picked
        const value = { ...safePlace, viaProxy: attempt.viaProxy }
        state.cache.set(key, { value, expiresAt: Date.now() + GEOIP_TTL_MS })
        return value
      } catch {
        // 换下一个尝试 / 服务。
      }
    }
  }
  return null
}

/** 直连失败且未启用代理、但环境里有代理变量时，给出可执行的容器网络提示。 */
export function locateFailureHint(settings) {
  if (resolveProxy(settings, GEOIP_ENDPOINTS[0].url)) return ''
  const env = process.env
  const hasEnvProxy = Boolean(
    env.HTTPS_PROXY || env.https_proxy || env.HTTP_PROXY || env.http_proxy || env.ALL_PROXY || env.all_proxy,
  )
  return hasEnvProxy ? msg('locateProxyHint') : ''
}

/** 坐标 → 地点名：优先用 QWeather 反查，失败就用坐标字符串。 */
export async function placeFromCoordinates(state, settings, lat, lon) {
  const fallback = { name: `${lon.toFixed(2)},${lat.toFixed(2)}`, adm1: '', adm2: '', lat, lon, tz: '' }
  try {
    const found = await lookupCity(state, settings, `${lon.toFixed(2)},${lat.toFixed(2)}`)
    if (found[0]) {
      return { ...fallback, name: found[0].name, adm1: found[0].adm1, adm2: found[0].adm2, tz: found[0].tz }
    }
  } catch {
    // 反查失败就用坐标。
  }
  return fallback
}

/**
 * 定位：用户指定位置由调用方先处理；这里按 IPv6 公网 IP → GPS → IPv4 公网 IP 的顺序。
 * 浏览器先问 Host 的 IPv6，失败才交出 GPS，最后才回落到 IPv4；服务端没有 GPS，
 * 工具调用时由 resolveLocation 直接跑 IPv6 → IPv4。ipFamily 让界面标明来源。
 */
export async function locatePlace(state, settings, lat, lon, family = 'ipv6') {
  const wanted = family === 'ipv4' ? 'ipv4' : 'ipv6'
  const hasGps =
    Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180
  if (hasGps) {
    return { ok: true, source: 'gps', place: await placeFromCoordinates(state, settings, lat, lon) }
  }
  const proxyReady = Boolean(resolveProxy(settings, GEOIP_ENDPOINTS[0].url))
  if (wanted === 'ipv6' && !hasGlobalIpv6() && !proxyReady) {
    return { ok: false, source: 'geoip', ipFamily: wanted, error: msg('locateUnavailable'), reason: 'no-ipv6' }
  }
  const ip = await geoIpLookup(state, settings, wanted)
  if (!ip) {
    // IPv4 是客户端与服务端定位链的最后一步：GeoIP 全失败时用容器时区推断兜底。
    if (wanted === 'ipv4') {
      const tzPlace = await timezoneLookup(state, settings)
      if (tzPlace) return { ok: true, source: 'timezone', ipFamily: '', place: tzPlace }
    }
    return { ok: false, source: 'geoip', ipFamily: wanted, error: msg('locateUnavailable') }
  }
  const place = await placeFromCoordinates(state, settings, ip.lat, ip.lon)
  return {
    ok: true,
    source: 'geoip',
    ipFamily: wanted,
    viaProxy: ip.viaProxy === true,
    place: { ...place, ipCity: ip.city, ipRegion: ip.region, ipCountry: ip.country },
  }
}

export function notFound(query) {
  return new QWeatherError(msg('placeNotFound', { query }), 'NOT_FOUND')
}

export async function resolveLocation(state, settings, input) {
  const raw = asText(input) || settings.location
  if (!raw) {
    // 没有默认位置也没有显式位置时退回自动定位：IPv6 公网 IP → IPv4 公网 IP。
    // 浏览器 GPS 由界面在 IPv6 失败后单独传坐标，工具调用拿不到，跳过这一环。
    if (settings.autoLocate) {
      const proxyReady = Boolean(resolveProxy(settings, GEOIP_ENDPOINTS[0].url))
      const families = hasGlobalIpv6() || proxyReady ? ['ipv6', 'ipv4'] : ['ipv4']
      for (const family of families) {
        const located = await locatePlace(state, settings, Number.NaN, Number.NaN, family)
        if (located.ok) {
          return {
            ...located.place,
            placeSource: located.source,
            ipFamily: located.ipFamily ?? '',
            viaProxy: located.viaProxy === true,
          }
        }
      }
    }
    throw new QWeatherError(msg('noLocation'), 'NO_LOCATION')
  }
  const coordinates = COORDINATES.exec(raw)
  if (coordinates) {
    // 和风天气的坐标写法是「经度,纬度」。写反成「纬度,经度」时，第二位会超过 90
    // 而第一位不会，据此纠正一次，避免一个顺序错误静默查错地方。
    let lon = Number(coordinates[1])
    let lat = Number(coordinates[2])
    if (Math.abs(lat) > 90 && Math.abs(lon) <= 90) [lon, lat] = [lat, lon]
    if (Math.abs(lat) > 90 || Math.abs(lon) > 180) {
      throw new QWeatherError(msg('badCoordinates', { raw }), 'BAD_LOCATION')
    }
    const place = {
      name: `${lon.toFixed(2)},${lat.toFixed(2)}`,
      adm1: '',
      adm2: '',
      lat: String(lat),
      lon: String(lon),
      tz: '',
      utcOffset: '',
    }
    // 坐标反查一次，用来补上地名与时区，让时间按当地时间显示；失败不阻断。
    try {
      const found = await lookupCity(state, settings, `${lon.toFixed(2)},${lat.toFixed(2)}`)
      if (found[0]) Object.assign(place, found[0], { lat: String(lat), lon: String(lon) })
    } catch {
      // 保留原始坐标。
    }
    return place
  }
  let found
  try {
    found = await lookupCity(state, settings, raw)
  } catch (error) {
    if (error instanceof QWeatherError && /^API_(204|404)$/.test(error.code)) throw notFound(raw)
    throw error
  }
  if (!Array.isArray(found) || found.length === 0) throw notFound(raw)
  const place = found[0]
  // 城市检索是模糊匹配：查不到时会给出最相近的城市（例如「不存在的城市xyzq」→ 日本安城市）。
  // 名字对不上时明确提示，避免把别处的天气当成本地天气回答。
  if (looksLikeDifferentPlace(raw, place.name)) {
    const parent = [...new Set([place.adm1, place.adm2].filter((part) => part && part !== place.name))].join('/')
    place.hint = `提示：位置「${raw}」匹配到的是「${place.name}」${parent ? `（${parent}）` : ''}。如果这不是目标地点，请先用 action=lookup 确认。`
  }
  return place
}

/** 去掉「市/县/区」等后缀后仍互不包含，就认为模糊匹配到了别的城市。 */
function looksLikeDifferentPlace(query, matched) {
  const strip = (value) =>
    String(value ?? '')
      .replace(/[（(].*?[)）]/g, '')
      .replace(/[省市区县旗盟州]$/u, '')
      .trim()
      .toLowerCase()
  const left = strip(query)
  const right = strip(matched)
  if (!left || !right) return false
  if (/^\d+$/.test(left)) return false
  return !(left.includes(right) || right.includes(left))
}

export function placeTitle(place) {
  const parent = [place.adm1, place.adm2].filter((part) => part && part !== place.name)
  const unique = [...new Set(parent)]
  return unique.length ? `${place.name}（${unique.join(' / ')}）` : place.name || '当前位置'
}
