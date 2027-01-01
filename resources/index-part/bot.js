// 预警与归因。bot 不需要自己解析中文报告，直接读字段后组织摘要即可
import { buildSummary } from './summary.js'

// bot 载荷的版本标识：字段增删时改这里，调用方可据此判断兼容性
export const BOT_SCHEMA = 'qweather.bot.summary.v1'

export async function buildBotSummary(state, settings, input = {}) {
  const request = input && typeof input === 'object' ? input : {}
  const summary = await buildSummary(state, settings, null, { location: request.location })
  const payload = {
    schema: BOT_SCHEMA,
    action: 'summary',
    ok: summary.ok === true,
    configured: summary.configured === true,
    location: summary.place?.name ?? '',
    lang: summary.lang ?? settings.apiLang,
    tempUnit: summary.tempUnit ?? settings.tempUnit,
    updatedAt: summary.updatedAt ?? new Date().toISOString(),
    localTime: summary.localTime ?? '',
    hourlyHours: summary.hourlyHours ?? settings.hourlyHours,
    dailyDays: summary.dailyDays ?? settings.dailyDays,
    place: summary.place ?? null,
    current: summary.current ?? null,
    today: summary.today ?? null,
    hourly: Array.isArray(summary.hourly) ? summary.hourly : [],
    daily: Array.isArray(summary.daily) ? summary.daily : [],
    air: summary.air ?? null,
    alerts: Array.isArray(summary.alerts) ? summary.alerts : [],
    alertSources: Array.isArray(summary.alertSources) ? summary.alertSources : [],
  }
  if (Array.isArray(summary.missing) && summary.missing.length) payload.missing = summary.missing
  if (summary.error) payload.error = summary.error
  if (summary.needsLocation) payload.needsLocation = true
  // JSON 不能表示 NaN 与 Infinity；把非有限数值归一为 null，避免整份载荷序列化失败
  const clean = (value) => {
    if (typeof value === 'number') return Number.isFinite(value) ? value : null
    if (Array.isArray(value)) return value.map(clean)
    if (value && typeof value === 'object') {
      const out = {}
      for (const [key, item] of Object.entries(value)) {
        const normalized = clean(item)
        if (normalized !== undefined) out[key] = normalized
      }
      return out
    }
    return value
  }
  return clean(payload)
}
