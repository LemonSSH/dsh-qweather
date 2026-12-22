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
import { proxiedFetch } from './proxy.js'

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

async function geoIpLookup(state, settings, family) {
  const provider = typeof settings?.ipProvider === 'string' ? settings.ipProvider : 'auto'
  const networkMode = settings?.networkMode === 'system' || settings?.networkMode === 'custom' ? settings.networkMode : 'none'
  const key = `geoip:${provider}:${family}:${networkMode}`
  const hit = state.cache.get(key)
  if (hit && hit.expiresAt > Date.now()) return hit.value
  for (const endpoint of GEOIP_ENDPOINTS) {
    if (provider !== 'auto' && endpoint.id !== provider) continue
    if (!endpoint.families.includes(family)) continue
    try {
      // 未启用代理时强制直连：全局 fetch 可能被 NODE_USE_ENV_PROXY 走系统代理，
      // 那样拿到的是代理出口地址。用户显式选用系统/自定义代理时，才按网络设置走代理。
      const response = networkMode === 'none'
        ? await fetchDirect(endpoint.url, { timeout: GEOIP_TIMEOUT_MS })
        : await proxiedFetch(endpoint.url, settings, {
          headers: { accept: 'application/json' },
          timeout: GEOIP_TIMEOUT_MS,
          maxBytes: 64 * 1024,
        })
      if (!response.ok) continue
      const picked = endpoint.pick(await response.json())
      if (!picked || !matchesFamily(picked.ip, family)) continue
      if (!Number.isFinite(picked.lat) || !Number.isFinite(picked.lon)) continue
      // 脱敏：只判 IP 族，不留存原始公网地址；缓存和返回值只带粗粒度位置。
      const { ip: _rawIp, ...safePlace } = picked
      state.cache.set(key, { value: safePlace, expiresAt: Date.now() + GEOIP_TTL_MS })
      return safePlace
    } catch {
      // 换下一个服务。
    }
  }
  return null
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
  const ip = await geoIpLookup(state, settings, wanted)
  if (!ip) {
    return { ok: false, source: 'geoip', ipFamily: wanted, error: msg('locateUnavailable') }
  }
  const place = await placeFromCoordinates(state, settings, ip.lat, ip.lon)
  return {
    ok: true,
    source: 'geoip',
    ipFamily: wanted,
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
      for (const family of ['ipv6', 'ipv4']) {
        const located = await locatePlace(state, settings, Number.NaN, Number.NaN, family)
        if (located.ok) return { ...located.place, placeSource: located.source, ipFamily: located.ipFamily }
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
