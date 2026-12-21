/**
 * dsh-qweather Host 模块：给 bot 的结构化天气汇总。
 *
 * 复用 Web UI 摘要（/qweather/summary）的取数与归一化结果，裁成稳定的
 * `qweather.bot.summary.v1` 载荷：地点、实况、今日、逐小时、多日、空气质量、
 * 预警与归因。bot 不需要自己解析中文报告，直接读字段后组织摘要即可。
 *
 * 该模块同时被 qweather 工具的 summary action 与 /qweather/bot 路由使用。
 */
import { buildSummary } from './summary.js'

/** bot 载荷的版本标识：字段增删时改这里，调用方可据此判断兼容性。 */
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
  // JSON 不能表示 NaN；做一次安全序列化，保证 data 与 text 里的 JSON 完全一致。
  return JSON.parse(JSON.stringify(payload))
}
