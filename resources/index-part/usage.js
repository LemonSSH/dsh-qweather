/**
 * dsh-qweather Host 模块：基础 API 月度用量计数、提醒与暂停门槛。
 *
 * 和风天气「天气和基础服务」（本插件中 paid=false 的 API 分组）按自然月计费：
 * 每月 0–50000 次免费，之后按量阶梯计费。本模块在每次实际发出基础 API 请求时
 * 递增本机计数（成功与错误响应均计入，与官方按次计费口径一致），并在达到
 * 设置的提醒阈值（默认 47500）时标记提醒，达到 50000 时暂停后续调用，
 * 除非用户在「设置 → 用量」里明确确认继续使用（可能产生费用）。
 *
 * 计数按本机时间每月 1 日 00:00 自动重置：读到跨月的持久化记录即清零，
 * 并一起撤销上个月的「继续使用」授权与提醒标记。
 * 计数文件是普通 JSON，与受保护的独立设置文件同目录（不含任何密钥）。
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join as joinPath } from 'node:path'
import { BASIC_QUOTA, CONSOLE_STATS_PATH, USER_AGENT } from './constants.js'
import { QWeatherError } from './errors.js'
import { accessToken } from './auth.js'
import { msg } from './texts.js'
import { normalizeApiHost } from './url-guard.js'
import { proxiedFetch } from './proxy.js'

export const USAGE_FILENAME = 'dsh-qweather-usage.json'
const USAGE_VERSION = 1

/** 自然月键（本机时间），如 2026-12；每月 1 日 00:00 这个键会变化。 */
export function monthKeyOf(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`
}

/** 下次计数重置时间（下个自然月 1 日 00:00，本机时间）。 */
export function nextResetAt(date = new Date()) {
  return new Date(date.getFullYear(), date.getMonth() + 1, 1, 0, 0, 0, 0)
}

function usageFilePath(state) {
  const storePath = state?.store?.path ?? state?.storePath ?? ''
  const dir = String(storePath ?? '').trim() ? dirname(String(storePath)) : ''
  return dir ? joinPath(dir, USAGE_FILENAME) : ''
}

function normalizeUsage(raw, month) {
  const data = raw && typeof raw === 'object' ? raw : {}
  const count = Number(data.count)
  return {
    v: USAGE_VERSION,
    month: typeof data.month === 'string' && /^\d{4}-\d{2}$/.test(data.month) ? data.month : month,
    count: Number.isFinite(count) && count > 0 ? Math.min(Math.floor(count), 1_000_000_000) : 0,
    continueUsage: data.continueUsage === true,
    remindedMonth: typeof data.remindedMonth === 'string' && /^\d{4}-\d{2}$/.test(data.remindedMonth) ? data.remindedMonth : '',
  }
}

/** 读取本月用量；跨月时自动重置计数、继续使用授权与提醒标记。 */
export function readUsage(state) {
  const month = monthKeyOf()
  const file = usageFilePath(state)
  let raw = null
  if (file && existsSync(file)) {
    try {
      raw = JSON.parse(readFileSync(file, 'utf8'))
    } catch {
      // 计数文件损坏时从 0 重新计数，不影响主配置与天气查询。
      raw = null
    }
  }
  const data = normalizeUsage(raw, month)
  if (data.month !== month) {
    data.month = month
    data.count = 0
    data.continueUsage = false
    data.remindedMonth = ''
  }
  state.usage = data
  return data
}

function writeUsage(state, data) {
  state.usage = data
  const file = usageFilePath(state)
  if (!file) return
  try {
    mkdirSync(dirname(file), { recursive: true })
    const tmp = `${file}.${process.pid}.tmp`
    writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`, 'utf8')
    renameSync(tmp, file)
  } catch {
    // 写盘失败不阻断天气接口；本次进程内的内存计数仍生效。
  }
}

export function reminderThreshold(settings) {
  const raw = Number(settings?.usageReminder)
  if (!Number.isFinite(raw) || raw < BASIC_QUOTA.minReminder) return BASIC_QUOTA.defaultReminder
  return Math.min(Math.floor(raw), BASIC_QUOTA.freeLimit)
}

/** 用量面板与提醒判断共用的快照。 */
export function usageSnapshot(state, settings) {
  const data = readUsage(state)
  const limit = BASIC_QUOTA.freeLimit
  const overage = Math.max(0, data.count - limit)
  return {
    ok: true,
    month: data.month,
    count: data.count,
    limit,
    threshold: reminderThreshold(settings),
    continueUsage: data.continueUsage,
    paused: data.count >= limit && !data.continueUsage,
    reminded: data.remindedMonth === data.month,
    overage,
    // 仅作阶梯估算：0–950000 超额区间 ¥0.0007/次，实际以和风账单为准。
    estimatedCost: Number((overage * BASIC_QUOTA.pricePerCall).toFixed(2)),
    pricePerCall: BASIC_QUOTA.pricePerCall,
    resetAt: nextResetAt().toISOString(),
    statsPath: '/metrics/v1/stats',
  }
}

/** 基础 API 中央准入门槛：达到 50000 次且未获用户继续使用确认时拒绝后续调用。 */
export function assertUsageAllowed(state, settings) {
  const snap = usageSnapshot(state, settings)
  if (snap.paused) {
    throw new QWeatherError(
      msg('quotaPaused', { limit: snap.limit, count: snap.count }),
      'QUOTA_PAUSED',
    )
  }
  return snap
}

/** 计一次基础 API 请求，返回本次是否刚跨过提醒阈值（提醒每月只触发一次）。 */
export function recordBasicRequest(state, settings) {
  const data = readUsage(state)
  data.count += 1
  const threshold = reminderThreshold(settings)
  let remind = false
  if (data.count >= threshold && data.remindedMonth !== data.month) {
    data.remindedMonth = data.month
    remind = true
  }
  writeUsage(state, data)
  return { remind, count: data.count, threshold }
}

/** 用户在达到 50000 次后选择「继续使用」或「暂停使用」；跨月自动失效。 */
export function setContinueUsage(state, settings, enabled) {
  const data = readUsage(state)
  data.continueUsage = enabled === true
  writeUsage(state, data)
  return usageSnapshot(state, settings)
}

/** 用于天气报告/工具文本的提醒片段：跨过阈值或已暂停时给出一句明确提示。 */
export function usageNotice(state, settings) {
  const snap = usageSnapshot(state, settings)
  if (snap.paused) return msg('quotaPaused', { limit: snap.limit, count: snap.count })
  if (snap.reminded && !snap.continueUsage) return msg('quotaReminder', { count: snap.count, limit: snap.limit })
  if (snap.continueUsage && snap.overage > 0) return msg('quotaOverage', { count: snap.count, limit: snap.limit })
  return ''
}

function sumHours(rows) {
  if (!Array.isArray(rows)) return []
  return rows.map((row) => {
    const hours = Array.isArray(row?.hours) ? row.hours : []
    return {
      api: String(row?.api ?? ''),
      count: hours.reduce((sum, value) => sum + (Number.isFinite(Number(value)) ? Number(value) : 0), 0),
    }
  })
}

/**
 * 从控制台 API GET /metrics/v1/stats 拉取账号最近 24 小时请求量。
 * 该统计按账号维度、延迟至上一小时或更早，且包含所有项目/凭据；
 * 失败时返回 {ok:false,error}，不影响本地月度计数展示。
 */
export async function fetchStats24h(state, settings) {
  const host = normalizeApiHost(settings.apiHost, { allowFakeIp: settings.allowFakeIp !== false })
  if (!host) return { ok: false, error: msg('invalidApiHost') }
  try {
    const token = await accessToken(state, settings)
    const url = new URL(`https://${host}${CONSOLE_STATS_PATH}`)
    const response = await proxiedFetch(url, settings, {
      headers: {
        authorization: `Bearer ${token}`,
        'accept-encoding': 'gzip',
        'user-agent': USER_AGENT,
      },
      timeout: settings.timeoutMs,
    })
    if (!response.ok) return { ok: false, error: `HTTP_${response.status}` }
    const body = JSON.parse(await response.text())
    if (String(body?.code ?? '200') !== '200') return { ok: false, error: `API_${body?.code}` }
    const success = sumHours(body.success)
    const errors = sumHours(body.errors)
    const merged = new Map()
    for (const item of success) merged.set(item.api, { api: item.api, success: item.count, errors: 0 })
    for (const item of errors) {
      const current = merged.get(item.api) ?? { api: item.api, success: 0, errors: 0 }
      current.errors = item.count
      merged.set(item.api, current)
    }
    const apis = [...merged.values()].map((item) => ({ ...item, total: item.success + item.errors }))
    return {
      ok: true,
      asOf: typeof body.asOf === 'string' ? body.asOf : '',
      hours: 24,
      totalSuccess: success.reduce((sum, item) => sum + item.count, 0),
      totalErrors: errors.reduce((sum, item) => sum + item.count, 0),
      total: apis.reduce((sum, item) => sum + item.total, 0),
      apis,
    }
  } catch (error) {
    return { ok: false, error: String(error?.message ?? error) }
  }
}
