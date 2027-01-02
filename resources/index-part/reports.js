// dsh-qweather Host 模块：qweather 工具的 11 个 action 报告
import { QWeatherError } from './errors.js'
import { API, DEFAULTS, HISTORY_DAY_CHOICES, POI_TYPE_LABEL, PRECIPITATION_LABEL } from './constants.js'
import { cachedApi } from './request.js'
import { formatCoordinates, pointPath, queryCoordinates, lookupCity, notFound, resolveLocation, placeTitle } from './location.js'
import { fetchAlerts, safeAlerts, alertLine, fetchCurrent, fetchHourly, fetchDaily, fetchAir, pickAirIndex } from './fetch.js'
import {
  round,
  percent,
  compact,
  visibility,
  clip,
  windName,
  windArrowFromName,
  weatherEmoji,
  moonPhaseName,
  severityName,
  colorName,
  chemicalName,
  hourMinute,
  monthDay,
  ymd,
  nowHourMinute,
  utcOffsetParam,
  validDate,
  ymdOffset,
  shortDate,
} from './format.js'
import { asText } from './settings.js'
import { isApiGroupEnabled } from './constants.js'
import { msg } from './texts.js'

// 参数夹取：非法 / 缺失用 fallback，结果限制在 [min, max]
const clampInt = (value, fallback, max, min = 1) => {
  const parsed = value === undefined || value === null || String(value).trim() === '' ? Number.NaN : Number(value)
  const base = Number.isFinite(parsed) && (parsed > 0 || (parsed === 0 && min === 0)) ? Math.floor(parsed) : fallback
  return Math.min(Math.max(base, min), max)
}

// 归因要求：空气质量接口返回的 metadata.attributions 必须原样展示
const appendAttributions = (lines, body) => {
  if (!Array.isArray(body?.metadata?.attributions)) return
  for (const note of body.metadata.attributions) lines.push(`📌 ${note}`)
}

// 来源归因：v7 接口在 refer.sources，太阳辐射在 metadata.attributions
const sourceLine = (body) => {
  const sources = Array.isArray(body?.refer?.sources)
    ? body.refer.sources
    : Array.isArray(body?.metadata?.attributions)
      ? body.metadata.attributions
      : []
  return sources.length ? `数据来源：${sources.join('、')}` : ''
}

// 保留接口返回的原始本地时间（如 2021-02-06T03:48+08:00 → 02-06 03:48）
const localStamp = (iso) => String(iso ?? '').replace('T', ' ').slice(5, 16)

// 付费 API 未开启时的统一拒绝文案
const requireGroup = (settings, key) => {
  if (isApiGroupEnabled(settings, key)) return
  throw new QWeatherError(msg('apiDisabled', { name: msg(`apiGroup.${key}`) }), 'API_DISABLED')
}

const cityLine = (item) =>
  `${item.id} ${item.name} ${[item.adm1, item.adm2].filter(Boolean).join('/')} ${item.lat},${item.lon} 时区${item.tz || '-'}`

async function reportCurrent(state, settings, place) {
  // 预警与实况彼此独立，并行请求省一个来回
  const alertsPromise = isApiGroupEnabled(settings, 'apiWarning') ? safeAlerts(state, settings, place) : Promise.resolve(null)
  const body = await fetchCurrent(state, settings, place)
  const condition = body?.condition ?? {}
  const wind = body?.wind ?? {}
  const lines = [
    `${placeTitle(place)} 实时天气 · ${nowHourMinute(place.tz)}`,
    `${weatherEmoji(condition.code)} ${condition.text ?? '未知'} ${round(body?.temperature?.value, 1)}°C（体感 ${round(body?.feelsLike?.value, 1)}°C）`,
    `湿度 ${percent(body?.humidity)} · ${windName(wind.direction?.compass)} ${wind.scale ?? '-'} 级 ${round(wind.speed?.value, 1)} ${wind.speed?.unit ?? 'm/s'} · 阵风 ${round(body?.windGust?.value, 1)} ${body?.windGust?.unit ?? 'm/s'}`,
    `气压 ${round(body?.pressure?.value, 1)} ${body?.pressure?.unit ?? 'hPa'} · 能见度 ${visibility(body?.visibility?.value, body?.visibility?.unit)} · 降水 ${round(body?.precipitation?.amount?.value, 1)} mm · 紫外线 ${round(body?.uvIndex)} · 云量 ${percent(body?.cloudCover)}`,
  ]
  const line = alertLine(await alertsPromise)
  if (line) lines.push(line)
  return lines.join('\n')
}

async function reportHourly(state, settings, place, input) {
  const hours = clampInt(input.hours, 24, 48)
  const body = await fetchHourly(state, settings, place, hours)
  const list = Array.isArray(body?.hours) ? body.hours : []
  if (!list.length) return `${placeTitle(place)} 逐小时预报：暂无数据`
  const lines = [`${placeTitle(place)} 逐小时预报 · ${list.length} 小时`]
  for (const hour of list) {
    const condition = hour.condition ?? {}
    const precipitation = hour.precipitation ?? {}
    const probability = Number(precipitation.probability)
    const chance = Number.isFinite(probability) && probability > 0 ? ` ${percent(probability)}` : ''
    lines.push(
      `${hourMinute(hour.forecastTime, place.tz)} ${weatherEmoji(condition.code)} ${condition.text ?? '-'} ${round(hour.temperature?.value)}°C 体感${round(hour.feelsLike?.value)}°C 湿度${percent(hour.humidity)} ${windName(hour.wind?.direction?.compass)}${hour.wind?.scale ?? '-'}级 降水${round(precipitation.amount?.value, 1)}mm${chance}`,
    )
  }
  return lines.join('\n')
}

async function reportDaily(state, settings, place, input) {
  const days = clampInt(input.days, 7, 10)
  const body = await fetchDaily(state, settings, place, days)
  const list = Array.isArray(body?.days) ? body.days : []
  if (!list.length) return `${placeTitle(place)} 每日预报：暂无数据`
  const lines = [`${placeTitle(place)} 每日预报 · ${list.length} 天`]
  for (const day of list) {
    const daytime = day.daytime ?? {}
    const nighttime = day.nighttime ?? {}
    const precipitation = daytime.precipitation ?? {}
    const astro = day.astro ?? {}
    const chanceProbability = Number(precipitation.probability)
    const chance = Number.isFinite(chanceProbability) && chanceProbability > 0 ? `(${percent(chanceProbability)})` : ''
    const astroText = isApiGroupEnabled(settings, 'apiAstronomy')
      ? ` 日出${hourMinute(astro.sunrise, place.tz)} 日落${hourMinute(astro.sunset, place.tz)} ${moonPhaseName(astro.moonPhase)}`
      : ''
    lines.push(
      `${monthDay(day.forecastStartTime, place.tz)} 白天${daytime.condition?.text ?? '-'} / 夜间${nighttime.condition?.text ?? '-'} ${round(day.temperatureMin?.value)}~${round(day.temperatureMax?.value)}°C 降水${round(precipitation.amount?.value, 1)}mm${chance} 紫外线${round(day.uvIndexMax)}${astroText}`,
    )
  }
  return lines.join('\n')
}

async function reportAlerts(state, settings, place) {
  const result = await fetchAlerts(state, settings, place)
  const lines = [`${placeTitle(place)} 天气预警`]
  if (result.zero || result.alerts.length === 0) {
    lines.push('✅ 当前无生效中的天气预警')
  } else {
    for (const alert of result.alerts) {
      lines.push(`⚠️ ${alert.headline ?? alert.eventType?.name ?? '天气预警'}`)
      lines.push(
        `   类型 ${alert.eventType?.name ?? '-'}(${alert.eventType?.code ?? '-'}) · 严重度 ${severityName(alert.severity)} · 颜色 ${colorName(alert.color?.code)} · 发布 ${alert.senderName ?? '-'}`,
      )
      lines.push(`   生效 ${alert.effectiveTime ?? '-'} → 失效 ${alert.expireTime ?? '-'}`)
      const description = clip(alert.description, 400)
      if (description) lines.push(`   详情 ${description}`)
      const instruction = clip(alert.instruction, 400)
      if (instruction) lines.push(`   防御 ${instruction}`)
    }
  }
  for (const note of result.attributions) lines.push(`📌 ${note}`)
  return lines.join('\n')
}

function airIndexLine(index) {
  if (!index) return '暂无空气质量数据'
  const primary = index.primaryPollutant?.fullName ?? index.primaryPollutant?.name ?? '无'
  return `${index.name ?? 'AQI'} ${index.aqiDisplay ?? round(index.aqi)} · 类别 ${index.category ?? '-'} · 等级 ${index.level ?? '-'} · 首要污染物 ${primary}`
}

function airPollutantLine(pollutants) {
  const list = Array.isArray(pollutants) ? pollutants : []
  if (!list.length) return ''
  return list
    .map((item) => `${chemicalName(item.name ?? item.code ?? '-')} ${compact(item.concentration?.value)}${item.concentration?.unit ?? ''}`)
    .join(' · ')
}

async function reportAir(state, settings, place, input) {
  const scope = String(input.scope ?? 'now').toLowerCase()
  if (scope === 'hourly') return reportAirHourly(state, settings, place)
  if (scope === 'daily') return reportAirDaily(state, settings, place, input)
  const body = await fetchAir(state, settings, place)
  const index = pickAirIndex(body?.indexes)
  const lines = [`${placeTitle(place)} 实时空气质量`]
  if (!index) {
    lines.push('暂无空气质量数据（该地区可能不在覆盖范围内）')
    return lines.join('\n')
  }
  lines.push(airIndexLine(index))
  const advice = index.health?.advice
  if (advice?.generalPopulation) lines.push(`一般人群：${clip(advice.generalPopulation, 160)}`)
  if (advice?.sensitivePopulation) lines.push(`敏感人群：${clip(advice.sensitivePopulation, 160)}`)
  const pollutants = airPollutantLine(body?.pollutants)
  if (pollutants) lines.push(pollutants)
  // 归因要求：空气质量数据必须原样、完整地随数据展示 metadata.attributions，不得修改
  for (const note of Array.isArray(body?.metadata?.attributions) ? body.metadata.attributions : []) {
    lines.push(`📌 ${note}`)
  }
  return lines.join('\n')
}

// 空气质量小时预报：接口固定返回未来 24 小时，没有条数参数
async function reportAirHourly(state, settings, place) {
  const body = await cachedApi(
    state,
    settings,
    `airHourly:${formatCoordinates(place)}`,
    'airHourly',
    pointPath(API.airHourly, place),
    { lang: settings.apiLang },
  )
  const list = Array.isArray(body?.hours) ? body.hours : []
  const lines = [`${placeTitle(place)} 空气质量小时预报 · ${list.length} 小时`]
  if (!list.length) {
    lines.push('暂无空气质量小时预报（该地区可能不在覆盖范围内）')
    appendAttributions(lines, body)
    return lines.join('\n')
  }
  for (const hour of list) {
    const index = pickAirIndex(hour.indexes)
    const primary = index?.primaryPollutant?.name ? ` 首要${index.primaryPollutant.name}` : ''
    const value = index ? `${index.aqiDisplay ?? round(index.aqi)} ${index.category ?? ''}`.trim() : '无数据'
    lines.push(`${hourMinute(hour.forecastTime, place.tz)} ${value}${primary}`)
  }
  appendAttributions(lines, body)
  return lines.join('\n')
}

// 空气质量每日预报：接口固定返回未来 3 天
async function reportAirDaily(state, settings, place, input) {
  const limit = clampInt(input.days, 3, 3)
  const body = await cachedApi(
    state,
    settings,
    `airDaily:${formatCoordinates(place)}`,
    'airDaily',
    pointPath(API.airDaily, place),
    { lang: settings.apiLang },
  )
  const list = Array.isArray(body?.days) ? body.days.slice(0, limit) : []
  const lines = [`${placeTitle(place)} 空气质量每日预报 · ${list.length} 天`]
  if (!list.length) {
    lines.push('暂无空气质量每日预报（该地区可能不在覆盖范围内）')
    appendAttributions(lines, body)
    return lines.join('\n')
  }
  for (const day of list) {
    lines.push(`${monthDay(day.forecastStartTime, place.tz)} ${airIndexLine(pickAirIndex(day.indexes))}`)
  }
  appendAttributions(lines, body)
  return lines.join('\n')
}

function normalizeTypes(value) {
  const source = Array.isArray(value)
    ? value.map((item) => String(item).trim())
    : typeof value === 'string'
      ? value.split(',').map((item) => item.trim())
      : []
  // 数值上下限由插件自己守住（DSH 0.4 的 JSON Schema 子集不支持 minimum/maximum）
  const valid = source.filter((item) => /^\d+$/.test(item) && Number(item) <= 16)
  return valid.length ? valid.join(',') : '0'
}

async function reportIndices(state, settings, place, input) {
  const days = Number(input.days) === 3 || String(input.days) === '3d' ? '3d' : '1d'
  const types = normalizeTypes(input.types)
  const coordinates = queryCoordinates(place)
  const body = await cachedApi(
    state,
    settings,
    `indices:${formatCoordinates(place)}:${days}:${types}`,
    'indices',
    `/v7/indices/${days}`,
    { type: types, location: coordinates, lang: settings.apiLang },
  )
  const list = Array.isArray(body?.daily) ? body.daily : []
  const lines = [`${placeTitle(place)} 天气指数 · ${days === '3d' ? '未来 3 天' : '今天'}`]
  if (!list.length) {
    lines.push('暂无天气指数数据（该地区可能不在覆盖范围内）')
    return lines.join('\n')
  }
  for (const item of list) {
    lines.push(`${item.date ?? '-'} ${item.name ?? '-'}：${item.category ?? '-'}（等级 ${item.level ?? '-'}）`)
    const text = clip(item.text, 160)
    if (text) lines.push(`   ${text}`)
  }
  return lines.join('\n')
}

async function reportMinutely(state, settings, place) {
  const coordinates = queryCoordinates(place)
  const body = await cachedApi(state, settings, `minutely:${formatCoordinates(place)}`, 'minutely', API.minutely, {
    location: coordinates,
    lang: settings.apiLang,
  })
  const lines = [`${placeTitle(place)} 分钟级降水（未来 2 小时）`]
  const summary = clip(body?.summary, 160)
  if (summary) lines.push(`摘要：${summary}`)
  const list = Array.isArray(body?.minutely) ? body.minutely : []
  const runs = []
  let current = null
  for (const item of list) {
    const amount = Number(item.precip) || 0
    if (!(amount > 0)) {
      // 无降水点会打断连续过程：中间的停雨不能被合并进同一段
      current = null
      continue
    }
    const label = PRECIPITATION_LABEL[String(item.type ?? 'rain')] ?? '降水'
    if (current && current.label === label) {
      current.end = item.fxTime
      current.peak = Math.max(current.peak, amount)
    } else {
      current = { label, start: item.fxTime, end: item.fxTime, peak: amount }
      runs.push(current)
    }
  }
  if (!list.length || runs.length === 0) {
    lines.push('✅ 未来 2 小时无降水')
    return lines.join('\n')
  }
  for (const run of runs.slice(0, 12)) {
    lines.push(`${hourMinute(run.start, place.tz)}–${hourMinute(run.end, place.tz)} ${run.label} 峰值 ${round(run.peak, 2)} mm`)
  }
  return lines.join('\n')
}

async function reportAstro(state, settings, place, input) {
  const coordinates = queryCoordinates(place)
  const date = validDate(input.date) || ymd(place.tz)
  const key = (name) => `${name}:${coordinates}:${date}`
  const [sun, moon] = await Promise.all([
    cachedApi(state, settings, key('sun'), 'astro', API.sun, { location: coordinates, date }),
    cachedApi(state, settings, key('moon'), 'astro', API.moon, { location: coordinates, date, lang: settings.apiLang }),
  ])
  const lines = [`${placeTitle(place)} 天文 · ${date}`]
  lines.push(`日出 ${hourMinute(sun?.sunrise, place.tz)} · 日落 ${hourMinute(sun?.sunset, place.tz)}`)
  lines.push(`月升 ${hourMinute(moon?.moonrise, place.tz)} · 月落 ${hourMinute(moon?.moonset, place.tz)}`)
  const phases = Array.isArray(moon?.moonPhase) ? moon.moonPhase : []
  if (phases.length) {
    // 逐小时月相，取首、中、末三个采样点，名称和照明都一样时只留一条
    const samples = [phases[0], phases[Math.floor(phases.length / 2)], phases[phases.length - 1]]
    const seen = new Set()
    for (const phase of samples) {
      if (!phase) continue
      const line = `${hourMinute(phase.fxTime, place.tz)} 月相 ${phase.name ?? '-'} 照明 ${phase.illumination ?? '-'}%`
      if (seen.has(line)) continue
      seen.add(line)
      lines.push(line)
    }
  }
  return lines.join('\n')
}

async function reportSolar(state, settings, place, input) {
  const coordinates = queryCoordinates(place)
  const date = validDate(input.date) || ymd(place.tz)
  const requested = String(input.time ?? '').trim()
  const time = /^(?:[01]\d|2[0-3])[0-5]\d$/.test(requested) ? requested : nowHourMinute(place.tz).replace(':', '')
  const alt = clampInt(input.altitude, 0, 10_000, 0)
  const body = await cachedApi(
    state,
    settings,
    `solar:${coordinates}:${date}:${time}:${alt}`,
    'solar',
    API.solar,
    {
      location: coordinates,
      date,
      time,
      tz: utcOffsetParam(place.utcOffset, place.tz, date),
      alt,
    },
  )
  const lines = [`${placeTitle(place)} 太阳位置 · ${date} ${time.slice(0, 2)}:${time.slice(2)}`]
  lines.push(
    `高度角 ${round(body?.solarElevationAngle, 2)}° · 方位角 ${round(body?.solarAzimuthAngle, 2)}°（正北 0°） · 太阳时 ${body?.solarHour ?? '-'} · 时角 ${body?.hourAngle ?? '-'}`,
  )
  return lines.join('\n')
}

// 两点间大圆距离（公里），用来给周边 POI 排序展示
function distanceKm(from, to) {
  const lat1 = Number(from?.lat)
  const lon1 = Number(from?.lon)
  const lat2 = Number(to?.lat)
  const lon2 = Number(to?.lon)
  if (![lat1, lon1, lat2, lon2].every(Number.isFinite)) return null
  const rad = (deg) => (deg * Math.PI) / 180
  const dLat = rad(lat2 - lat1)
  const dLon = rad(lon2 - lon1)
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLon / 2) ** 2
  return 6371 * 2 * Math.asin(Math.min(1, Math.sqrt(a)))
}

function normalizePoiType(input) {
  return /^tsta$/i.test(String(input.poiType ?? '').trim()) ? 'TSTA' : 'scenic'
}

// distance 由调用方算好传入（nearby 排序时已经算过一遍），缺省表示未知、不显示距离段
function poiLine(item, distance) {
  const where = [item.adm1, item.adm2].filter(Boolean).join('/')
  const near = distance == null ? '' : `${round(distance, 1)} km · `
  return `${item.name ?? '-'} ${near}${where} ${item.lat},${item.lon}${item.id ? ` id=${item.id}` : ''}`
}

async function reportCityLookup(state, settings, input, query) {
  const found = await lookupCity(state, settings, query)
  if (!found.length) throw notFound(query)
  const count = clampInt(input.count, 8, 20)
  const shown = found.slice(0, count)
  const lines = [`「${query}」匹配到 ${found.length} 个地点（显示前 ${shown.length} 个）`]
  for (const place of shown) lines.push(cityLine(place))
  return { location: found[0].name, text: lines.join('\n') }
}

async function reportTopCity(state, settings, input) {
  const count = clampInt(input.count, 10, 20)
  const range = asText(input.range) || settings.range
  const body = await cachedApi(state, settings, `top:${range}:${count}:${settings.apiLang}`, 'topCity', API.topCity, {
    range,
    number: count,
    lang: settings.apiLang,
  })
  // 文档字段表把 topCityList 写成 object，示例与字段列表实际是数组
  const list = Array.isArray(body?.topCityList) ? body.topCityList : []
  const lines = [`热门城市${range ? `（${range}）` : '（全球）'} · ${list.length} 个`]
  if (!list.length) {
    lines.push('暂无热门城市数据')
    return { location: '', text: lines.join('\n') }
  }
  for (const item of list) lines.push(cityLine(item))
  return { location: list[0].name ?? '', text: lines.join('\n') }
}

async function reportPoi(state, settings, input, query) {
  const type = normalizePoiType(input)
  const count = clampInt(input.count, 10, 20)
  const body = await cachedApi(state, settings, `poi:${type}:${query}:${count}:${settings.apiLang}`, 'poi', API.poi, {
    location: query,
    type,
    number: count,
    lang: settings.apiLang,
  })
  const list = Array.isArray(body?.poi) ? body.poi : []
  const lines = [`「${query}」的${POI_TYPE_LABEL[type] ?? type} · ${list.length} 个`]
  if (!list.length) {
    lines.push('没有匹配的地点；可以换一个更具体的城市名，或先把 location 换成 经度,纬度')
    return { location: query, text: lines.join('\n') }
  }
  for (const item of list) lines.push(poiLine(item, null))
  return { location: list[0].name ?? query, text: lines.join('\n') }
}

async function reportPoiNearby(state, settings, place, input) {
  const type = normalizePoiType(input)
  const radius = clampInt(input.radius, 5, 50)
  const count = clampInt(input.count, 10, 20)
  const coordinates = queryCoordinates(place)
  const body = await cachedApi(
    state,
    settings,
    `poiRange:${type}:${coordinates}:${radius}:${count}:${settings.apiLang}`,
    'poiRange',
    API.poiRange,
    { location: coordinates, type, radius, number: count, lang: settings.apiLang },
  )
  const list = Array.isArray(body?.poi) ? body.poi : []
  const lines = [`${placeTitle(place)} 周边 ${radius} 公里内的${POI_TYPE_LABEL[type] ?? type} · ${list.length} 个`]
  if (!list.length) {
    lines.push('该范围内没有匹配的地点，可以调大 radius（最大 50 公里）')
    return { location: place.name, text: lines.join('\n') }
  }
  // 距离每个 POI 只算一次，排序与展示都复用这份结果
  const ranked = list.map((item) => ({ item, distance: distanceKm(place, item) }))
  ranked.sort((a, b) => (a.distance ?? Number.POSITIVE_INFINITY) - (b.distance ?? Number.POSITIVE_INFINITY))
  for (const { item, distance } of ranked) lines.push(poiLine(item, distance))
  return { location: place.name, text: lines.join('\n') }
}

async function reportLookup(state, settings, input) {
  const kind = String(input.kind ?? 'city').toLowerCase()
  if (kind === 'top') return reportTopCity(state, settings, input)
  const query = asText(input.location) || settings.location
  if (!query) {
    throw new QWeatherError('action=lookup 需要传入 location（地名、LocationID 或 经度,纬度）', 'NO_LOCATION')
  }
  if (kind === 'poi') return reportPoi(state, settings, input, query)
  if (kind === 'nearby') return reportPoiNearby(state, settings, await resolveLocation(state, settings, query), input)
  return reportCityLookup(state, settings, input, query)
}

async function reportHistory(state, settings, place, input) {
  // 时光机只接受 LocationID，窗口与设置里的 historyDays 保持一致（不含今天）
  if (!/^\d{4,}$/.test(String(place.id ?? ''))) {
    throw new QWeatherError(
      '时光机只支持 LocationID：请先用 action=lookup 查出城市的 id（如 101010100），或直接把 location 写成该 id',
      'BAD_LOCATION',
    )
  }
  const days = HISTORY_DAY_CHOICES.includes(Number(settings.historyDays)) ? Number(settings.historyDays) : DEFAULTS.historyDays
  const today = ymd(place.tz)
  const earliest = ymdOffset(place.tz, -days)
  const latest = ymdOffset(place.tz, -1)
  const requested = validDate(input.date) || latest
  if (requested >= today || requested < earliest) {
    throw new QWeatherError(
      `时光机只提供最近 ${days} 天（不含今天）的历史天气：date 需在 ${earliest}~${latest} 之间`,
      'BAD_DATE',
    )
  }
  const body = await cachedApi(state, settings, `history:${place.id}:${requested}`, 'history', API.history, {
    location: place.id,
    date: requested,
    lang: settings.apiLang,
  })
  const daily = body?.weatherDaily ?? {}
  const hourly = Array.isArray(body?.weatherHourly) ? body.weatherHourly : []
  const lines = [`${placeTitle(place)} 历史天气 · ${shortDate(requested)}`]
  if (!daily.date && !hourly.length) {
    lines.push('该日期没有历史天气数据')
    return lines.join('\n')
  }
  lines.push(
    `日汇总 ${round(daily.tempMin)}~${round(daily.tempMax)}°C · 湿度 ${percent(daily.humidity)} · 降水 ${round(daily.precip, 1)} mm · 气压 ${round(daily.pressure)} hPa`,
  )
  lines.push(
    `日出 ${hourMinute(daily.sunrise, place.tz)} · 日落 ${hourMinute(daily.sunset, place.tz)} · 月升 ${hourMinute(daily.moonrise, place.tz)} · 月落 ${hourMinute(daily.moonset, place.tz)} · ${moonPhaseName(daily.moonPhase)}`,
  )
  for (const hour of hourly) {
    lines.push(
      `${hourMinute(hour.time, place.tz)} ${weatherEmoji(hour.icon)} ${hour.text ?? '-'} ${round(hour.temp)}°C 湿度${percent(hour.humidity)} ${windArrowFromName(hour.windDir) ? `${windArrowFromName(hour.windDir)} ` : ''}${hour.windDir ?? ''}${hour.windScale ?? '-'}级 降水${round(hour.precip, 1)}mm`,
    )
  }
  // 时光机是 v7 接口，来源在 refer.sources，同样必须完整显示
  const referSources = Array.isArray(body?.refer?.sources) ? body.refer.sources : []
  if (referSources.length) lines.push(`数据来源：${referSources.join('、')}`)
  return lines.join('\n')
}

// 热带气旋（台风）：mode=list 列表 / track 实况与路径 / forecast 预报路径
async function reportCyclone(state, settings, input) {
  requireGroup(settings, 'apiCyclone')
  const mode = String(input.mode ?? 'list').toLowerCase()
  if (mode === 'list') {
    const basin = String(input.basin ?? 'NP').toUpperCase()
    if (basin !== 'NP') {
      throw new QWeatherError('热带气旋目前仅支持西北太平洋 basin=NP', 'BAD_BASIN')
    }
    const currentYear = new Date().getUTCFullYear()
    const year = clampInt(input.year, currentYear, currentYear, currentYear - 1)
    const body = await cachedApi(state, settings, `storm:list:${year}`, 'stormList', API.stormList, { basin, year })
    const storms = Array.isArray(body?.storm) ? body.storm : []
    const lines = [`热带气旋列表 · ${basin} · ${year} 年`]
    if (!storms.length) lines.push('暂无热带气旋记录')
    for (const storm of storms) {
      lines.push(`${storm.id} ${storm.name ?? '-'} ${storm.isActive === '1' ? '活跃' : '已结束'}`)
    }
    const source = sourceLine(body)
    if (source) lines.push(source)
    return lines.join('\n')
  }
  if (mode !== 'track' && mode !== 'forecast') {
    throw new QWeatherError(`未知的 cyclone mode「${mode}」：可用 list / track / forecast`, 'BAD_MODE')
  }
  const stormid = asText(input.stormid)
  if (!stormid) {
    throw new QWeatherError('action=cyclone 的 mode=track / forecast 需要传入 stormid（如 NP2018）；可先用 mode=list 查询', 'NO_STORMID')
  }
  const isTrack = mode === 'track'
  const cacheAction = isTrack ? 'stormTrack' : 'stormForecast'
  const body = await cachedApi(state, settings, `storm:${mode}:${stormid}`, cacheAction, isTrack ? API.stormTrack : API.stormForecast, { stormid })
  const pointLine = (point) => {
    const radii = [30, 50, 64]
      .map((km) => {
        const r = point[`windRadius${km}`]
        return r ? `${km}km风圈 ${r.neRadius ?? '-'}/${r.seRadius ?? '-'}/${r.swRadius ?? '-'}/${r.nwRadius ?? '-'}` : ''
      })
      .filter(Boolean)
      .join('；')
    return [
      `${localStamp(point.pubTime ?? point.time)} ${point.type ?? '-'} ${point.lat ?? '-'},${point.lon ?? '-'}`,
      `气压 ${point.pressure ?? '-'}hPa 风速 ${point.windSpeed ?? '-'}m/s 移动 ${point.moveDir ?? '-'} ${point.moveSpeed ?? '-'}km/h`,
      radii,
    ]
      .filter(Boolean)
      .join(' · ')
  }
  const lines = [`热带气旋 ${stormid} ${isTrack ? '实况与路径' : '预报路径'}`]
  if (isTrack && body?.now && Object.keys(body.now).length) {
    if (body.isActive !== undefined) lines.push(`是否活跃：${body.isActive === '1' ? '是' : '否'}`)
    lines.push(`当前：${pointLine(body.now)}`)
  }
  const points = Array.isArray(body?.[isTrack ? 'track' : 'forecast']) ? body[isTrack ? 'track' : 'forecast'] : []
  if (!points.length) lines.push(isTrack ? '暂无路径记录' : '暂无预报路径（气旋可能已结束）')
  else {
    lines.push(`${isTrack ? '路径记录' : '预报点'}（${points.length} 条）`)
    for (const point of points) lines.push(pointLine(point))
  }
  const source = sourceLine(body)
  if (source) lines.push(source)
  return lines.join('\n')
}

// 潮汐：location 为潮汐观测站 LocationID（P 开头），date 为今天起未来 10 天
async function reportTide(state, settings, input) {
  requireGroup(settings, 'apiOcean')
  const query = asText(input.location) || settings.location
  if (!query) {
    throw new QWeatherError('action=tide 需要传入潮汐观测站 LocationID（如 P66981），或先用 action=lookup kind=poi poiType=TSTA 查询', 'NO_LOCATION')
  }
  let stationId = /^P\d{3,}$/i.test(query) ? query.toUpperCase() : ''
  if (!stationId) {
    const body = await cachedApi(state, settings, `poi:TSTA:${query}:${settings.apiLang}`, 'poi', API.poi, {
      location: query,
      type: 'TSTA',
      number: 1,
      lang: settings.apiLang,
    })
    stationId = asText(body?.poi?.[0]?.id)
    if (!stationId) {
      throw new QWeatherError(`未找到「${query}」附近的潮汐观测站：请传入 P 开头的观测站 ID，或用 action=lookup kind=poi poiType=TSTA 查询`, 'NOT_FOUND')
    }
  }
  const today = ymd('Asia/Shanghai')
  const latest = ymdOffset('Asia/Shanghai', 10)
  const date = validDate(input.date) || today
  if (date < today || date > latest) {
    throw new QWeatherError(`潮汐只提供今天起未来 10 天的数据：date 需在 ${today}~${latest} 之间`, 'BAD_DATE')
  }
  const body = await cachedApi(state, settings, `tide:${stationId}:${date}`, 'tide', API.tide, {
    location: stationId,
    date,
  })
  const table = Array.isArray(body?.tideTable) ? body.tideTable : []
  const hourly = Array.isArray(body?.tideHourly) ? body.tideHourly : []
  const lines = [`${stationId} 潮汐 · ${shortDate(date)}`]
  if (!table.length && !hourly.length) lines.push('暂无潮汐数据')
  if (table.length) {
    lines.push(`满潮 / 干潮（${table.length} 条）`)
    for (const item of table) {
      lines.push(`${localStamp(item.fxTime)} ${item.type === 'H' ? '满潮' : item.type === 'L' ? '干潮' : item.type ?? '-'} ${item.height ?? '-'} m`)
    }
  }
  if (hourly.length) {
    lines.push(`逐小时潮高（${hourly.length} 小时，米）`)
    for (let i = 0; i < hourly.length; i += 6) {
      lines.push(hourly.slice(i, i + 6).map((item) => `${localStamp(item.fxTime).slice(6)} ${item.height ?? '-'}`).join(' · '))
    }
  }
  const source = sourceLine(body)
  if (source) lines.push(source)
  return { location: stationId, text: lines.join('\n') }
}

// 太阳辐射预报：路径参数 lat/lon（最多两位小数），可选 hours / interval / extra / localTime
async function reportRadiation(state, settings, place, input) {
  requireGroup(settings, 'apiSolarRadiation')
  const lat = Number(place.lat).toFixed(2)
  const lon = Number(place.lon).toFixed(2)
  const hours = clampInt(input.hours, 24, 72)
  const interval = [15, 30, 60].includes(Number(input.interval)) ? Number(input.interval) : 60
  const extras = String(input.extra ?? '')
    .split(',')
    .map((item) => item.trim().toLowerCase())
    .filter((item) => item === 'weather' || item === 'poa')
  const extra = [...new Set(extras)].join(',')
  const tilt = clampInt(input.tilt, 30, 90, 0)
  const azimuth = clampInt(input.azimuth, 180, 359, 0)
  const localTime = input.localTime === true ? 'true' : 'false'
  const body = await cachedApi(
    state,
    settings,
    `radiation:${lat}/${lon}:${hours}:${interval}:${extra}:${tilt}:${azimuth}:${localTime}`,
    'radiation',
    `${API.radiation}/${lat}/${lon}`,
    {
      hours,
      interval,
      extra: extra || undefined,
      tilt: extra.includes('poa') ? tilt : undefined,
      azimuth: extra.includes('poa') ? azimuth : undefined,
      localTime,
    },
  )
  const forecasts = Array.isArray(body?.forecasts) ? body.forecasts : []
  const lines = [`${placeTitle(place)} 太阳辐射预报 · 每 ${interval} 分钟 / ${hours} 小时（${localTime === 'true' ? '当地时间' : 'UTC'}）`]
  if (!forecasts.length) lines.push('暂无太阳辐射数据')
  for (const item of forecasts) {
    const parts = [
      String(item.forecastTime ?? '').replace('T', ' ').replace('Z', ' UTC'),
      `太阳方位 ${item.solarAngle?.azimuth ?? '-'}° 高度 ${item.solarAngle?.elevation ?? '-'}°`,
      `DNI ${item.dni?.value ?? '-'} DHI ${item.dhi?.value ?? '-'} GHI ${item.ghi?.value ?? '-'} W/m²`,
    ]
    if (item.weather) {
      parts.push(`气温 ${item.weather.temperature?.value ?? '-'}${item.weather.temperature?.unit ?? '°C'} 风速 ${item.weather.windSpeed?.value ?? '-'}${item.weather.windSpeed?.unit ?? 'm/s'} 湿度 ${item.weather.humidity ?? '-'}%`)
    }
    if (item.poa) {
      parts.push(`POA 总 ${item.poa.global?.value ?? '-'} 直 ${item.poa.direct?.value ?? '-'} 散 ${item.poa.diffuse?.value ?? '-'} 反 ${item.poa.reflected?.value ?? '-'} W/m²`)
    }
    lines.push(parts.join(' · '))
  }
  const source = sourceLine(body)
  if (source) lines.push(source)
  return lines.join('\n')
}

// action → 报告函数。签名统一为 (state, settings, place, input)，各实现忽略不需要的参数
const REPORTERS = {
  current: reportCurrent,
  hourly: reportHourly,
  daily: reportDaily,
  alerts: reportAlerts,
  air: reportAir,
  history: reportHistory,
  indices: reportIndices,
  minutely: reportMinutely,
  astro: reportAstro,
  solar: reportSolar,
  radiation: reportRadiation,
}

export async function runReport(state, settings, action, input) {
  if (action === 'lookup') return reportLookup(state, settings, input)
  if (action === 'cyclone') return { location: '', text: await reportCyclone(state, settings, input) }
  if (action === 'tide') return reportTide(state, settings, input)
  const reporter = REPORTERS[action]
  if (!reporter) throw new QWeatherError(`未知 action「${action}」`, 'BAD_ACTION')
  const place = await resolveLocation(state, settings, input.location)
  const text = await reporter(state, settings, place, input)
  return { location: place.name, text: place.hint ? `${text}\n${place.hint}` : text }
}
