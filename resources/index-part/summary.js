/**
 * dsh-qweather Host 模块：UI 摘要（天气卡片数据源），同时供 bot 结构化汇总复用。
 * 位置优先级：用户指定位置 > IPv6 公网 IP > GPS > IPv4 公网 IP；bot 可显式传地点。
 * 自动定位按 IPv6 公网 IP →（界面侧 GPS）→ IPv4 公网 IP 展开，见 location.js。
 */
import { API_GROUPS, DEFAULTS, LOCATION_MISMATCH_KM, MINUTELY_DRY_HOURS_CHOICES, PRECIPITATION_LABEL, isApiGroupEnabled } from './constants.js'
import { missingSettings } from './settings.js'
import { resolveLocation, placeFromCoordinates } from './location.js'
import {
  fetchCurrent,
  fetchHourly,
  fetchDaily,
  fetchAir,
  fetchAlerts,
  fetchMinutely,
  fetchIndices,
  pickAirIndex,
} from './fetch.js'
import { round, visibility, hourMinute, monthDay, nowHourMinute, windName, moonPhaseName } from './format.js'
import { msg } from './texts.js'

async function optional(loader) {
  try {
    return await loader()
  } catch {
    return null
  }
}

export async function buildSummary(state, settings, override = null, options = {}) {
  const missing = missingSettings(settings)
  if (missing.length) return { ok: false, configured: false, missing, error: msg('missingConfig', { fields: missing.join('、') }) }
  const opts = options && typeof options === 'object' ? options : {}
  const requestedLocation = typeof opts.location === 'string' ? opts.location.trim() : ''
  const clientLat = Number(override?.lat)
  const clientLon = Number(override?.lon)
  const hasClientPoint = Number.isFinite(clientLat) && Number.isFinite(clientLon)
  let place
  try {
    if (requestedLocation) {
      // Bot 调用可以指定地点；显式地点优先于插件默认位置。
      place = await resolveLocation(state, settings, requestedLocation)
      place.placeSource = 'request'
    } else if (settings.location) {
      place = await resolveLocation(state, settings, settings.location)
      place.placeSource = 'configured'
    } else if (hasClientPoint) {
      place = { ...(await placeFromCoordinates(state, settings, clientLat, clientLon)), placeSource: 'gps' }
    } else {
      place = await resolveLocation(state, settings, '')
    }
  } catch (error) {
    return { ok: false, configured: true, needsLocation: true, error: error?.message ?? String(error) }
  }
  const minutelyEnabled = isApiGroupEnabled(settings, 'apiMinutely')
  const dryHours = MINUTELY_DRY_HOURS_CHOICES.includes(Number(settings.minutelyDryHours))
    ? Number(settings.minutelyDryHours)
    : DEFAULTS.minutelyDryHours
  // 要判断未来 dryHours 小时是否有降水，逐小时预报至少取这么多小时；小窗仍只展示 hourlyHours 条。
  const hourlyFetchHours = Math.max(settings.hourlyHours, minutelyEnabled ? dryHours : 0)
  const [current, hourly, daily, air, alerts, indices] = await Promise.all([
    optional(() => fetchCurrent(state, settings, place)),
    optional(() => fetchHourly(state, settings, place, hourlyFetchHours)),
    // 多取一天作「今天」，展示的是明天起的 dailyDays 天。
    optional(() => fetchDaily(state, settings, place, Math.min(settings.dailyDays + 1, 10))),
    isApiGroupEnabled(settings, 'apiAir') ? optional(() => fetchAir(state, settings, place)) : null,
    isApiGroupEnabled(settings, 'apiWarning') ? optional(() => fetchAlerts(state, settings, place)) : null,
    isApiGroupEnabled(settings, 'apiIndices') ? optional(() => fetchIndices(state, settings, place)) : null,
  ])
  if (!current && !hourly && !daily) {
    return { ok: false, configured: true, error: msg('noData') }
  }
  // 「设置 → 显示」：未来 dryHours 小时内逐小时预报既无降水量也无降水概率时，
  // 不请求分钟级接口、不下发 minutely，天气小窗相应隐藏该区块。
  const hasUpcomingPrecip = (Array.isArray(hourly?.hours) ? hourly.hours : []).slice(0, dryHours).some((hour) =>
    (Number(hour.precipitation?.amount?.value) || 0) > 0 || (Number(hour.precipitation?.probability) || 0) > 0,
  )
  const minutely = minutelyEnabled && hasUpcomingPrecip ? await optional(() => fetchMinutely(state, settings, place)) : null
  const condition = current?.condition ?? {}
  const firstDay = Array.isArray(daily?.days) ? daily.days[0] : null
  const airIndex = pickAirIndex(air?.indexes)
  // 天文扩展 API 关闭时，不下发任何日出日落 / 月升月落 / 月相字段。
  const astroEnabled = isApiGroupEnabled(settings, 'apiAstronomy')
  const dayEntry = (day) => ({
    date: monthDay(day.forecastStartTime, place.tz),
    code: day.daytime?.condition?.code ?? '',
    textDay: day.daytime?.condition?.text ?? '',
    textNight: day.nighttime?.condition?.text ?? '',
    min: Number(day.temperatureMin?.value),
    max: Number(day.temperatureMax?.value),
    avg: Number(day.temperatureAvg?.value),
    precip: Number(day.daytime?.precipitation?.amount?.value) || 0,
    pop: Number(day.daytime?.precipitation?.probability) || 0,
    uvMax: day.uvIndexMax ?? null,
    humidity: Number(day.daytime?.humidity),
    wind: windName(day.daytime?.wind?.direction?.compass),
    windScale: day.daytime?.wind?.scale ?? null,
    ...(astroEnabled
      ? {
          sunrise: hourMinute(day.astro?.sunrise, place.tz),
          sunset: hourMinute(day.astro?.sunset, place.tz),
          moonrise: hourMinute(day.astro?.moonrise, place.tz),
          moonset: hourMinute(day.astro?.moonset, place.tz),
          moonPhase: moonPhaseName(day.astro?.moonPhase),
        }
      : {}),
    // 日间 7:00–19:00、夜间 19:00–次日 7:00 的详细预报，按设置按需下发。
    dayNight: settings.dayNightDetail
      ? {
          day: {
            text: day.daytime?.condition?.text ?? '',
            temp: Number(day.temperatureMax?.value),
            humidity: Number(day.daytime?.humidity),
            wind: windName(day.daytime?.wind?.direction?.compass),
            windScale: day.daytime?.wind?.scale ?? null,
            precip: Number(day.daytime?.precipitation?.amount?.value) || 0,
            pop: Number(day.daytime?.precipitation?.probability) || 0,
          },
          night: {
            text: day.nighttime?.condition?.text ?? '',
            temp: Number(day.temperatureMin?.value),
            humidity: Number(day.nighttime?.humidity),
            wind: windName(day.nighttime?.wind?.direction?.compass),
            windScale: day.nighttime?.wind?.scale ?? null,
            precip: Number(day.nighttime?.precipitation?.amount?.value) || 0,
            pop: Number(day.nighttime?.precipitation?.probability) || 0,
          },
        }
      : null,
  })
  return {
    ok: true,
    configured: true,
    place: {
      name: place.name,
      adm1: place.adm1,
      adm2: place.adm2,
      lat: Number(place.lat),
      lon: Number(place.lon),
      tz: place.tz,
      source: place.placeSource ?? 'configured',
      ipFamily: place.ipFamily ?? '',
      viaProxy: place.viaProxy === true,
    },
    updatedAt: new Date().toISOString(),
    localTime: nowHourMinute(place.tz),
    refreshMinutes: settings.refreshMinutes,
    lang: settings.apiLang,
    langSetting: settings.lang,
    tempUnit: settings.tempUnit,
    iconStyle: settings.iconStyle,
    autoLocate: settings.autoLocate,
    hourlyHours: settings.hourlyHours,
    dailyDays: settings.dailyDays,
    minutelyDryHours: dryHours,
    dayNightDetail: settings.dayNightDetail,
    // 随摘要下发各 API 分组开关：客户端据此隐藏对应数据区块与功能项。
    apiEnabled: Object.fromEntries(API_GROUPS.map((group) => [group.key, isApiGroupEnabled(settings, group.key)])),
    // 胶囊自定义：客户端据此决定显示哪些项、宽度与字号。
    chipIcon: settings.chipIcon,
    chipPlace: settings.chipPlace,
    chipTemp: settings.chipTemp,
    chipTempMode: settings.chipTempMode,
    chipHumidity: settings.chipHumidity,
    chipAqi: settings.chipAqi,
    chipAlert: settings.chipAlert,
    chipMaxWidth: settings.chipMaxWidth,
    chipFontSize: settings.chipFontSize,
    hasLocation: Boolean(requestedLocation || settings.location),
    mismatchKm: LOCATION_MISMATCH_KM,
    current: current
      ? {
          code: condition.code ?? '',
          text: condition.text ?? '',
          temperature: Number(current.temperature?.value),
          feelsLike: Number(current.feelsLike?.value),
          humidity: Number(current.humidity),
          wind: windName(current.wind?.direction?.compass),
          windScale: current.wind?.scale ?? null,
          windSpeed: Number(current.wind?.speed?.value),
          windSpeedUnit: current.wind?.speed?.unit ?? 'm/s',
          windGust: Number(current.windGust?.value),
          windGustUnit: current.windGust?.unit ?? 'm/s',
          pressure: Number(current.pressure?.value),
          visibility: visibility(current.visibility?.value, current.visibility?.unit),
          precipitation: Number(current.precipitation?.amount?.value),
          precipitationType: PRECIPITATION_LABEL[String(current.precipitation?.type ?? '')] ?? '',
          dewPoint: Number(current.dewPoint?.value),
          cloudCover: Number(current.cloudCover),
          uvIndex: current.uvIndex ?? null,
        }
      : null,
    today: firstDay
      ? {
          ...dayEntry(firstDay),
          ...(astroEnabled
            ? {
                civilDawn: hourMinute(firstDay.astro?.civilDawn, place.tz),
                civilDusk: hourMinute(firstDay.astro?.civilDusk, place.tz),
                solarNoon: hourMinute(firstDay.astro?.solarNoon, place.tz),
              }
            : {}),
        }
      : null,
    hourly: (Array.isArray(hourly?.hours) ? hourly.hours : []).slice(0, settings.hourlyHours).map((hour) => ({
      time: hourMinute(hour.forecastTime, place.tz),
      code: hour.condition?.code ?? '',
      text: hour.condition?.text ?? '',
      temp: Number(hour.temperature?.value),
      feelsLike: Number(hour.feelsLike?.value),
      humidity: Number(hour.humidity),
      wind: windName(hour.wind?.direction?.compass),
      windScale: hour.wind?.scale ?? null,
      precip: Number(hour.precipitation?.amount?.value) || 0,
      pop: Number(hour.precipitation?.probability) || 0,
      uv: hour.uvIndex ?? null,
    })),
    // 展示的是「明天 / 后天 / 大后天」；今天的数据用于标题区与天文区块。
    daily: (Array.isArray(daily?.days) ? daily.days.slice(1, settings.dailyDays + 1) : []).map(dayEntry),
    // 分钟级降水：未来 2 小时每 5 分钟一点的降水量（mm）与降水类型；
    // 仅当 apiMinutely 开启且未来 minutelyDryHours 小时内有降水时下发。
    minutely:
      minutelyEnabled && minutely
        ? {
            summary: minutely.summary ?? '',
            items: (Array.isArray(minutely.minutely) ? minutely.minutely : []).map((item) => ({
              time: hourMinute(item.fxTime, place.tz),
              precip: Number(item.precip) || 0,
              type: item.type === 'snow' ? 'snow' : 'rain',
            })),
          }
        : null,
    // 生活指数：今天全部类型（type=0），随 apiIndices 开关下发；关闭时返回空数组，界面不展示旧数据。
    indices: isApiGroupEnabled(settings, 'apiIndices') && Array.isArray(indices?.daily)
      ? indices.daily.map((item) => ({
          date: item.date ?? '',
          type: item.type ?? '',
          name: item.name ?? '',
          level: item.level ?? '',
          category: item.category ?? '',
          text: item.text ?? '',
        }))
      : [],
    air: isApiGroupEnabled(settings, 'apiAir') && airIndex
      ? {
          name: String(airIndex.name ?? 'AQI').replace(/\s*\([^)]*\)/g, '').trim() || 'AQI',
          standard: airIndex.code ?? '',
          aqi: airIndex.aqiDisplay ?? round(airIndex.aqi),
          category: airIndex.category ?? '',
          level: airIndex.level ?? '',
          primary: airIndex.primaryPollutant?.fullName ?? airIndex.primaryPollutant?.name ?? '',
          pollutants: (Array.isArray(air?.pollutants) ? air.pollutants : []).map((item) => ({
            code: item.code ?? '',
            name: item.name ?? item.code ?? '',
            value: item.concentration?.value,
            unit: item.concentration?.unit ?? '',
          })),
          sources: Array.isArray(air?.metadata?.attributions) ? air.metadata.attributions : [],
        }
      : null,
    alerts: (isApiGroupEnabled(settings, 'apiWarning') ? (alerts?.alerts ?? []) : []).map((alert) => ({
      headline: alert.headline ?? alert.eventType?.name ?? '天气预警',
      event: alert.eventType?.name ?? '',
      code: alert.eventType?.code ?? '',
      color: alert.color?.code ?? '',
      severity: alert.severity ?? '',
      effective: alert.effectiveTime ?? '',
      expire: alert.expireTime ?? '',
      sender: alert.senderName ?? '',
      description: alert.description ?? '',
      instruction: alert.instruction ?? '',
    })),
    alertSources: isApiGroupEnabled(settings, 'apiWarning') && Array.isArray(alerts?.attributions) ? alerts.attributions : [],
  }
}
