// dsh-qweather Host 模块：接口取数（实况 / 逐时 / 每日 / 预警 / 空气质量 / 分钟级降水 / 生活指数）
import { API } from './constants.js'
import { cachedApi } from './request.js'
import { formatCoordinates, pointPath, queryCoordinates } from './location.js'
import { colorName } from './format.js'

// 通用本地时间参数（fetchAir 有意不带 localTime）
const localParams = (settings, extra = {}) => ({ ...extra, lang: settings.apiLang, localTime: 'true' })

// /weather/v1/* 的湿度、云量、降水概率统一为 [0, 1] 小数（0.69 = 69%），
// 而 /v7/* 历史天气、生活指数返回 0~100 的整数字符串。
// 在取数入口一次性归一成 0~100 百分比，下游 percent() / percentOf() 才能统一按百分数渲染。
const fractionToPercent = (value) => {
  const parsed = Number(value)
  return Number.isFinite(parsed) && parsed >= 0 && parsed <= 1 ? Math.round(parsed * 1000) / 10 : value
}

const normalizePrecipitation = (precipitation) =>
  precipitation && typeof precipitation === 'object'
    ? { ...precipitation, probability: fractionToPercent(precipitation.probability) }
    : precipitation

const normalizeCurrent = (body) =>
  body && typeof body === 'object'
    ? {
        ...body,
        humidity: fractionToPercent(body.humidity),
        cloudCover: fractionToPercent(body.cloudCover),
        precipitation: normalizePrecipitation(body.precipitation),
      }
    : body

const normalizeHours = (body) =>
  body && typeof body === 'object'
    ? {
        ...body,
        hours: Array.isArray(body.hours)
          ? body.hours.map((hour) => ({
              ...hour,
              humidity: fractionToPercent(hour.humidity),
              cloudCover: fractionToPercent(hour.cloudCover),
              precipitation: normalizePrecipitation(hour.precipitation),
            }))
          : body.hours,
      }
    : body

const normalizeDays = (body) =>
  body && typeof body === 'object'
    ? {
        ...body,
        days: Array.isArray(body.days)
          ? body.days.map((day) => ({
              ...day,
              daytime: day.daytime
                ? {
                    ...day.daytime,
                    humidity: fractionToPercent(day.daytime.humidity),
                    cloudCover: fractionToPercent(day.daytime.cloudCover),
                    precipitation: normalizePrecipitation(day.daytime.precipitation),
                  }
                : day.daytime,
              nighttime: day.nighttime
                ? {
                    ...day.nighttime,
                    humidity: fractionToPercent(day.nighttime.humidity),
                    cloudCover: fractionToPercent(day.nighttime.cloudCover),
                    precipitation: normalizePrecipitation(day.nighttime.precipitation),
                  }
                : day.nighttime,
            }))
          : body.days,
      }
    : body

export function fetchAlerts(state, settings, place) {
  return cachedApi(
    state,
    settings,
    `alerts:${formatCoordinates(place)}`,
    'alerts',
    pointPath(API.alerts, place),
    localParams(settings),
    (body) => ({
      zero: body?.metadata?.zeroResult === true,
      alerts: Array.isArray(body?.alerts) ? body.alerts : [],
      // 归因要求：预警数据必须原样、完整地随数据展示 metadata.attributions，不得修改
      attributions: Array.isArray(body?.metadata?.attributions) ? body.metadata.attributions : [],
    }),
  )
}

export async function safeAlerts(state, settings, place) {
  try {
    return await fetchAlerts(state, settings, place)
  } catch {
    return null
  }
}

export function alertLine(alerts) {
  if (!alerts) return null
  if (alerts.zero || alerts.alerts.length === 0) return '✅ 无生效中的天气预警'
  const brief = alerts.alerts
    .slice(0, 4)
    .map((item) => `${item.eventType?.name ?? '预警'}${item.color?.code ? `(${colorName(item.color.code)})` : ''}`)
    .join('、')
  const more = alerts.alerts.length > 4 ? ` 等 ${alerts.alerts.length} 条` : ''
  return `⚠️ 生效预警：${brief}${more}（详情用 action=alerts）`
}

export function fetchCurrent(state, settings, place) {
  return cachedApi(state, settings, `current:${formatCoordinates(place)}`, 'current', pointPath(API.current, place), localParams(settings), normalizeCurrent)
}

export function fetchHourly(state, settings, place, hours) {
  return cachedApi(
    state,
    settings,
    `hourly:${formatCoordinates(place)}:${hours}`,
    'hourly',
    pointPath(API.hourly, place),
    localParams(settings, { hours }),
    normalizeHours,
  )
}

export function fetchDaily(state, settings, place, days) {
  return cachedApi(state, settings, `daily:${formatCoordinates(place)}:${days}`, 'daily', pointPath(API.daily, place), localParams(settings, { days }), normalizeDays)
}

export function fetchAir(state, settings, place) {
  return cachedApi(state, settings, `air:${formatCoordinates(place)}`, 'air', pointPath(API.air, place), {
    lang: settings.apiLang,
  })
}

// 分钟级降水（未来 2 小时，每 5 分钟一个点）；仅支持坐标查询
export function fetchMinutely(state, settings, place) {
  return cachedApi(state, settings, `minutely:${formatCoordinates(place)}`, 'minutely', API.minutely, {
    location: queryCoordinates(place),
    lang: settings.apiLang,
  })
}

// 生活指数预报：默认取今天全部类型（type=0），与天气小窗展示一致
export function fetchIndices(state, settings, place, days = '1d', types = '0') {
  const safeDays = days === '3d' ? '3d' : '1d'
  const safeTypes = /^[\d,]+$/.test(String(types)) ? String(types) : '0'
  return cachedApi(
    state,
    settings,
    `indices:${formatCoordinates(place)}:${safeDays}:${safeTypes}`,
    'indices',
    `/v7/indices/${safeDays}`,
    { type: safeTypes, location: queryCoordinates(place), lang: settings.apiLang },
  )
}

export function pickAirIndex(indexes) {
  const list = Array.isArray(indexes) ? indexes : []
  for (const code of ['cn-mee', 'cn-mee-1h', 'qaqi']) {
    const found = list.find((item) => item.code === code)
    if (found) return found
  }
  return list[0] ?? null
}
