/**
 * dsh-qweather Host 模块：历史天气独立小窗（client.history.js）的数据。
 * 与工具 history action 共用 /v7/historical/weather 缓存键，避免重复请求。
 */
import { API, DEFAULTS, HISTORY_DAY_CHOICES, isApiGroupEnabled } from './constants.js'
import { cachedApi } from './request.js'
import { resolveLocation, placeFromCoordinates, lookupCity } from './location.js'
import { missingSettings } from './settings.js'
import { hourMinute, moonPhaseName, validDate, ymd, ymdOffset } from './format.js'
import { msg } from './texts.js'

export async function buildHistory(state, settings, input = {}) {
  if (!isApiGroupEnabled(settings, 'apiHistory')) {
    return { ok: false, disabled: true, error: msg('apiDisabled', { name: msg('apiGroup.apiHistory') }) }
  }
  const missing = missingSettings(settings)
  if (missing.length) {
    return { ok: false, configured: false, missing, error: msg('missingConfig', { fields: missing.join('、') }) }
  }
  const lat = Number(input?.lat)
  const lon = Number(input?.lon)
  const hasClientPoint = Number.isFinite(lat) && Number.isFinite(lon)
  let place
  try {
    if (settings.location) place = await resolveLocation(state, settings, settings.location)
    else if (hasClientPoint) place = await placeFromCoordinates(state, settings, lat, lon)
    else place = await resolveLocation(state, settings, '')
  } catch (error) {
    return { ok: false, needsLocation: true, error: error?.message ?? String(error) }
  }
  // 时光机只接受 LocationID；GPS 坐标反查一次补齐 id。
  let id = String(place?.id ?? '')
  if (!/^\d{4,}$/.test(id) && Number.isFinite(Number(place?.lat)) && Number.isFinite(Number(place?.lon))) {
    try {
      const found = await lookupCity(state, settings, `${Number(place.lon).toFixed(2)},${Number(place.lat).toFixed(2)}`)
      id = String(found[0]?.id ?? '')
    } catch {
      // 反查失败时返回明确的提示。
    }
  }
  if (!/^\d{4,}$/.test(id)) return { ok: false, error: msg('historyNeedsLocationId') }
  const today = ymd(place.tz)
  const days = HISTORY_DAY_CHOICES.includes(Number(settings.historyDays)) ? Number(settings.historyDays) : DEFAULTS.historyDays
  const earliest = ymdOffset(place.tz, -days)
  const latest = ymdOffset(place.tz, -1)
  const requested = validDate(input?.date) || latest
  if (requested >= today || requested < earliest) {
    return { ok: false, error: msg('historyBadDate', { days, earliest, latest }) }
  }
  const body = await cachedApi(state, settings, `history:${id}:${requested}`, 'history', API.history, {
    location: id,
    date: requested,
    lang: settings.apiLang,
  })
  const daily = body?.weatherDaily ?? {}
  const hourly = Array.isArray(body?.weatherHourly) ? body.weatherHourly : []
  const astroEnabled = isApiGroupEnabled(settings, 'apiAstronomy')
  const dates = []
  for (let offset = -1; offset >= -days; offset--) dates.push(ymdOffset(place.tz, offset))
  return {
    ok: true,
    date: requested,
    dates,
    days,
    place: { name: place.name, adm1: place.adm1, adm2: place.adm2, tz: place.tz, id },
    tempMin: daily.tempMin,
    tempMax: daily.tempMax,
    humidity: daily.humidity,
    precip: daily.precip,
    pressure: daily.pressure,
    ...(astroEnabled
      ? {
          sunrise: hourMinute(daily.sunrise, place.tz),
          sunset: hourMinute(daily.sunset, place.tz),
          moonrise: hourMinute(daily.moonrise, place.tz),
          moonset: hourMinute(daily.moonset, place.tz),
          moonPhase: moonPhaseName(daily.moonPhase),
        }
      : {}),
    hourly: hourly.map((hour) => ({
      time: hourMinute(hour.time, place.tz),
      text: hour.text ?? '',
      temp: hour.temp,
      humidity: hour.humidity,
      windDir: hour.windDir ?? '',
      windScale: hour.windScale ?? '',
      precip: hour.precip,
    })),
    sources: Array.isArray(body?.refer?.sources) ? body.refer.sources : [],
  }
}
