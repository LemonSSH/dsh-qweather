/**
 * dsh-qweather Host 模块：数值、时间与文本格式化。
 */
import { COMPASS_ZH, COMPASS_ARROW, SEVERITY_ZH, COLOR_ZH, MOON_PHASE_ZH, SUBSCRIPT_DIGITS } from './constants.js'

export function round(value, digits = 0) {
  const parsed = Number(value)
  if (!Number.isFinite(parsed)) return '-'
  const factor = 10 ** digits
  return String(Math.round(parsed * factor) / factor)
}

export function percent(value) {
  const parsed = Number(value)
  if (!Number.isFinite(parsed)) return '-'
  return `${Math.round(parsed <= 1 ? parsed * 100 : parsed)}%`
}

/** 小数值保留有效位数：0.02 不该被显示成 0。 */
export function compact(value) {
  const parsed = Number(value)
  if (!Number.isFinite(parsed)) return '-'
  if (parsed === 0) return '0'
  const magnitude = Math.abs(parsed)
  if (magnitude < 1) return String(Math.round(parsed * 1000) / 1000)
  if (magnitude < 10) return String(Math.round(parsed * 10) / 10)
  return String(Math.round(parsed))
}

export function visibility(value, unit) {
  const parsed = Number(value)
  if (!Number.isFinite(parsed)) return '-'
  return unit === 'm' ? `${round(parsed / 1000, 1)} km` : `${round(parsed, 1)} ${unit ?? ''}`.trim()
}

export function clip(value, limit) {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim()
  if (!text) return ''
  return text.length > limit ? `${text.slice(0, limit)}…` : text
}

export function windName(compass) {
  const key = String(compass ?? '').toLowerCase()
  const name = COMPASS_ZH[key] ?? '风向不明'
  const arrow = COMPASS_ARROW[key]
  return arrow ? `${arrow} ${name}` : name
}

/** 由中文风向名反查箭头，供历史天气这类直接返回文字风向的接口复用。 */
export function windArrowFromName(name) {
  const key = Object.keys(COMPASS_ZH).find((code) => COMPASS_ZH[code] === String(name ?? ''))
  return key ? COMPASS_ARROW[key] ?? '' : ''
}

/** 天气现象 code 的分段区间（互不重叠，顺序即优先级）。 */
const WEATHER_EMOJI_RANGES = [
  [100, 100, '☀️'], [101, 103, '⛅'], [104, 104, '☁️'], [150, 153, '🌙'],
  [200, 213, '🌬️'], [300, 399, '🌧️'], [400, 499, '🌨️'], [500, 515, '🌫️'],
  [900, 900, '🥵'], [901, 901, '🥶'],
]

export function weatherEmoji(code) {
  const parsed = Number(code)
  if (!Number.isFinite(parsed)) return '🌡️'
  return WEATHER_EMOJI_RANGES.find(([low, high]) => parsed >= low && parsed <= high)?.[2] ?? '🌡️'
}

/** 中文映射表统一查法：空值查不到时原样回显。 */
const zhName = (table, value) => table[String(value ?? '')] ?? String(value ?? '-')
export const moonPhaseName = (code) => zhName(MOON_PHASE_ZH, code)
export const severityName = (value) => zhName(SEVERITY_ZH, value)
export const colorName = (value) => zhName(COLOR_ZH, value)

/** 化学式里的数字写成下标：NO2 → NO₂、O3 → O₃、SO2 → SO₂（PM 2.5 这类带空格的保持原样）。 */
export function chemicalName(name) {
  return String(name ?? '').replace(/^([A-Za-z]+)(\d+)$/, (whole, letters, digits) =>
    `${letters}${[...digits].map((digit) => SUBSCRIPT_DIGITS[digit] ?? digit).join('')}`,
  )
}

const TIME_OPTIONS = { hour: '2-digit', minute: '2-digit', hour12: false }
const MONTH_DAY_OPTIONS = { month: '2-digit', day: '2-digit' }
const FULL_DATE_OPTIONS = { year: 'numeric', month: '2-digit', day: '2-digit' }

const pad2 = (value) => String(value).padStart(2, '0')

function localYmd(date) {
  return `${date.getFullYear()}${pad2(date.getMonth() + 1)}${pad2(date.getDate())}`
}

function localClock(date) {
  return `${pad2(date.getHours())}:${pad2(date.getMinutes())}`
}

/** Intl 构造不便宜：48 条逐时列表曾每行都重建一个格式化器，这里按 locale+时区+选项缓存。 */
const FORMATTERS = new Map()

function dateFormatter(locale, options, tz) {
  const key = `${locale}|${tz ?? ''}|${JSON.stringify(options)}`
  let formatter = FORMATTERS.get(key)
  if (!formatter) {
    formatter = new Intl.DateTimeFormat(locale, tz ? { ...options, timeZone: tz } : options)
    if (FORMATTERS.size > 64) FORMATTERS.clear()
    FORMATTERS.set(key, formatter)
  }
  return formatter
}

export function hourMinute(iso, tz) {
  if (typeof iso !== 'string' || iso === '') return '-'
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso.slice(11, 16) || iso
  try {
    return dateFormatter('en-GB', TIME_OPTIONS, tz).format(date)
  } catch {
    return iso.slice(11, 16) || iso
  }
}

export function monthDay(iso, tz) {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return String(iso ?? '').slice(5, 10)
  try {
    return dateFormatter('en-CA', MONTH_DAY_OPTIONS, tz).format(date)
  } catch {
    return String(iso ?? '').slice(5, 10)
  }
}

export function ymd(tz) {
  return ymdOffset(tz, 0)
}

export function nowHourMinute(tz) {
  try {
    return dateFormatter('en-GB', TIME_OPTIONS, tz).format(new Date())
  } catch {
    return localClock(new Date())
  }
}

export function utcOffsetParam(utcOffset, tz) {
  const direct = /^([+-])(\d{2}):?(\d{2})$/.exec(String(utcOffset ?? ''))
  if (direct) return `${direct[1]}${direct[2]}${direct[3]}`
  if (tz) {
    try {
      const name = new Intl.DateTimeFormat('en-US', {
        timeZone: tz,
        timeZoneName: 'longOffset',
      })
        .formatToParts(new Date())
        .find((part) => part.type === 'timeZoneName')?.value
      const match = /GMT([+-])(\d{2}):(\d{2})/.exec(name ?? '')
      if (match) return `${match[1]}${match[2]}${match[3]}`
    } catch {
      // 无法解析时退回 UTC。
    }
  }
  return '+0000'
}

export function validDate(value) {
  if (typeof value !== 'string') return ''
  const trimmed = value.trim()
  const dashed = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed)
  if (dashed) return `${dashed[1]}${dashed[2]}${dashed[3]}`
  return /^\d{8}$/.test(trimmed) ? trimmed : ''
}

/** 指定时区下、相对今天偏移若干天的 yyyyMMdd。 */
export function ymdOffset(tz, offsetDays) {
  const target = new Date(Date.now() + offsetDays * 86_400_000)
  try {
    return dateFormatter('en-CA', FULL_DATE_OPTIONS, tz).format(target).replace(/-/g, '')
  } catch {
    return localYmd(target)
  }
}

/** yyyyMMdd → MM-DD */
export function shortDate(value) {
  const text = String(value ?? '')
  return /^\d{8}$/.test(text) ? `${text.slice(4, 6)}-${text.slice(6, 8)}` : '-'
}
