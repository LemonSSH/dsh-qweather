// dsh-qweather Host 模块：月度用量、提醒与暂停门槛（全部来源于和风控制台 API）
// 因此本模块不统计本插件发出的请求，而是把每次拉取到的官方小时级统计按 UTC 小时键
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join as joinPath } from 'node:path'
import { BASIC_QUOTA, CONSOLE_STATS_PATH, USER_AGENT } from './constants.js'
import { QWeatherError } from './errors.js'
import { accessToken } from './auth.js'
import { msg } from './texts.js'
import { normalizeApiHost } from './url-guard.js'
import { proxiedFetch } from './proxy.js'

export const USAGE_FILENAME = 'dsh-qweather-usage.json'
const USAGE_VERSION = 2
// 后台自动向控制台同步统计的最短间隔（毫秒）；界面点「刷新用量」不受此限制
const SYNC_INTERVAL_MS = 30 * 60 * 1000
const HOUR_KEY_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:00Z$/
// 统计接口中属于独立付费分组的 API 名称（不计入基础 API 免费额度）
const PAID_STATS_APIS = new Set(['tropicalcyclone', 'ocean', 'solarradiation'])

// 自然月键（本机时间），如 2026-12；每月 1 日 00:00 这个键会变化
export function monthKeyOf(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`
}

// 小时样本键（如 2026-12-28T01:00Z，UTC）所属的本机自然月
function hourMonthOf(key) {
  return monthKeyOf(new Date(key.replace('Z', ':00.000Z')))
}

// 下次计数重置时间（下个自然月 1 日 00:00，本机时间）
export function nextResetAt(date = new Date()) {
  return new Date(date.getFullYear(), date.getMonth() + 1, 1, 0, 0, 0, 0)
}

function usageFilePath(state) {
  const storePath = state?.store?.path ?? state?.storePath ?? ''
  const dir = String(storePath ?? '').trim() ? dirname(String(storePath)) : ''
  return dir ? joinPath(dir, USAGE_FILENAME) : ''
}

// 把 asOf（如 2025-05-12T02:59Z）归一为所在 UTC 整点键 2025-05-12T02:00Z
function hourKeyOf(value) {
  const date = value instanceof Date ? value : new Date(String(value ?? ''))
  if (!Number.isFinite(date.getTime())) return ''
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(date.getUTCDate()).padStart(2, '0')}T${String(date.getUTCHours()).padStart(2, '0')}:00Z`
}

// 以 asOf 所在小时为末尾，生成最近 hours 个小时的 UTC 整点键（旧 → 新）
function recentHourKeys(asOf, hours = 24) {
  const last = new Date(`${hourKeyOf(asOf).replace('Z', ':00.000Z')}`)
  if (!Number.isFinite(last.getTime())) return []
  const keys = []
  for (let offset = hours - 1; offset >= 0; offset -= 1) {
    const d = new Date(last.getTime() - offset * 3600_000)
    keys.push(hourKeyOf(d))
  }
  return keys
}

function normalizeUsage(raw, month) {
  const data = raw && typeof raw === 'object' ? raw : {}
  const hours = {}
  if (data.hours && typeof data.hours === 'object' && !Array.isArray(data.hours)) {
    for (const [key, value] of Object.entries(data.hours)) {
      const count = Number(value)
      if (!HOUR_KEY_RE.test(key)) continue
      // 样本按本机自然月归属，跨月时只保留本月小时
      if (hourMonthOf(key) !== month) continue
      if (Number.isFinite(count) && count > 0) hours[key] = Math.min(Math.floor(count), 1_000_000_000)
    }
  }
  return {
    v: USAGE_VERSION,
    month,
    hours,
    asOf: typeof data.asOf === 'string' ? data.asOf : '',
    continueUsage: data.continueUsage === true,
    remindedMonth: typeof data.remindedMonth === 'string' && /^\d{4}-\d{2}$/.test(data.remindedMonth) ? data.remindedMonth : '',
  }
}

// 读取本月用量样本；跨月时自动重置样本、继续使用授权与提醒标记
// 按文件 mtime+size 缓存解析结果，避免每个报告段落重复同步读盘与 JSON.parse
let usageFileCache = { file: '', stamp: '', raw: null }

function readUsageFile(file) {
  if (!file || !existsSync(file)) return null
  let stamp = ''
  try {
    const info = statSync(file)
    stamp = `${info.mtimeMs}|${info.size}`
  } catch {
    return null
  }
  if (usageFileCache.file === file && usageFileCache.stamp === stamp) return usageFileCache.raw
  let raw = null
  try {
    raw = JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    // 样本文件损坏时从空样本重新开始，不影响主配置与天气查询
  }
  usageFileCache = { file, stamp, raw }
  return raw
}

export function readUsage(state) {
  const month = monthKeyOf()
  const file = usageFilePath(state)
  const raw = readUsageFile(file)
  const data = normalizeUsage(raw, month)
  if (raw?.month !== month) {
    data.hours = {}
    data.asOf = ''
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
    usageFileCache = { file, stamp: '', raw: null }
  } catch {
    // 写盘失败不阻断天气接口；本次进程内的样本仍生效
  }
}

function monthCountOf(data) {
  let total = 0
  for (const [key, value] of Object.entries(data?.hours ?? {})) {
    if (hourMonthOf(key) === data.month) total += Number(value) || 0
  }
  return total
}

function earliestHourOf(data) {
  const keys = Object.keys(data?.hours ?? {}).sort()
  return keys[0] ?? ''
}

export function reminderThreshold(settings) {
  const raw = Number(settings?.usageReminder)
  if (!Number.isFinite(raw) || raw < BASIC_QUOTA.minReminder) return BASIC_QUOTA.defaultReminder
  return Math.min(Math.floor(raw), BASIC_QUOTA.freeLimit)
}

// 用量面板与提醒判断共用的快照（count 为 API 小时统计累计出的本月次数）
export function usageSnapshot(state, settings) {
  const data = readUsage(state)
  const count = monthCountOf(data)
  const limit = BASIC_QUOTA.freeLimit
  const overage = Math.max(0, count - limit)
  return {
    ok: true,
    month: data.month,
    count,
    limit,
    threshold: reminderThreshold(settings),
    continueUsage: data.continueUsage,
    paused: count >= limit && !data.continueUsage,
    reminded: data.remindedMonth === data.month,
    overage,
    // 仅作阶梯估算：0–950000 超额区间 ¥0.0007/次，实际以和风账单为准
    estimatedCost: Number((overage * BASIC_QUOTA.pricePerCall).toFixed(2)),
    pricePerCall: BASIC_QUOTA.pricePerCall,
    resetAt: nextResetAt().toISOString(),
    since: earliestHourOf(data),
    asOf: data.asOf || '',
    statsPath: CONSOLE_STATS_PATH,
  }
}

// 把一次官方 24 小时响应合并进本月小时样本，并更新提醒标记
export function ingestStats(state, settings, body) {
  const hourKeys = recentHourKeys(body.asOf, 24)
  if (!hourKeys.length) return { remind: false, count: monthCountOf(readUsage(state)), threshold: reminderThreshold(settings) }
  const rows = [...(Array.isArray(body.success) ? body.success : []), ...(Array.isArray(body.errors) ? body.errors : [])]
  const hourly = new Array(24).fill(0)
  for (const row of rows) {
    const api = String(row?.api ?? '').toLowerCase()
    if (PAID_STATS_APIS.has(api)) continue
    const values = Array.isArray(row?.hours) ? row.hours : []
    for (let i = 0; i < 24; i += 1) {
      const n = Number(values[i])
      if (Number.isFinite(n) && n > 0) hourly[i] += n
    }
  }
  const data = readUsage(state)
  const month = data.month
  hourKeys.forEach((key, index) => {
    if (hourMonthOf(key) !== month) return
    if (hourly[index] > 0) data.hours[key] = Math.floor(hourly[index])
    else delete data.hours[key]
  })
  for (const key of Object.keys(data.hours)) {
    if (hourMonthOf(key) !== month) delete data.hours[key]
  }
  data.asOf = typeof body.asOf === 'string' ? body.asOf : ''
  const count = monthCountOf(data)
  const threshold = reminderThreshold(settings)
  let remind = false
  if (count >= threshold && data.remindedMonth !== month) {
    data.remindedMonth = month
    remind = true
  }
  writeUsage(state, data)
  return { remind, count, threshold }
}

// 基础 API 中央准入门槛：达到 50000 次且未获用户继续使用确认时拒绝后续调用
export function assertUsageAllowed(state, settings) {
  const snap = usageSnapshot(state, settings)
  if (snap.paused) {
    throw new QWeatherError(
      msg('quotaPaused', { limit: snap.limit, count: snap.count }),
      'QUOTA_PAUSED',
    )
  }
  // 后台低频同步官方小时统计，避免每次天气请求都额外调用控制台统计接口
  void maybeSyncUsage(state, settings)
  return snap
}

// 用户在达到 50000 次后选择「继续使用」或「暂停使用」；跨月自动失效
export function setContinueUsage(state, settings, enabled) {
  const data = readUsage(state)
  data.continueUsage = enabled === true
  writeUsage(state, data)
  return usageSnapshot(state, settings)
}

// 用于天气报告/工具文本的提醒片段：跨过阈值或已暂停时给出一句明确提示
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

// 该统计按账号维度、延迟至上一小时或更早，且包含所有项目/凭据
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
    const ingest = ingestStats(state, settings, body)
    return {
      ok: true,
      asOf: typeof body.asOf === 'string' ? body.asOf : '',
      hours: 24,
      totalSuccess: success.reduce((sum, item) => sum + item.count, 0),
      totalErrors: errors.reduce((sum, item) => sum + item.count, 0),
      total: apis.reduce((sum, item) => sum + item.total, 0),
      apis,
      remind: ingest.remind,
    }
  } catch (error) {
    return { ok: false, error: String(error?.message ?? error) }
  }
}

// 后台节流同步：界面点「刷新用量」传 force=true，始终实时拉取
// 并发请求共享同一次同步；只在成功时推进节流时间戳，失败不静默压制 30 分钟
export function maybeSyncUsage(state, settings, { force = false } = {}) {
  const now = Date.now()
  if (!force && now - Number(state.usageSyncAt || 0) < SYNC_INTERVAL_MS) {
    return Promise.resolve(state.lastStats || null)
  }
  if (state.usageSyncPromise) {
    // 后台同步在途时，界面显式刷新要等它结束后再强制拉取一次；所有强制刷新共享同一次强制请求
    if (!force || state.usageSyncForce) return state.usageSyncPromise
    return state.usageSyncPromise.then(() => maybeSyncUsage(state, settings, { force: true }))
  }
  state.usageSyncForce = force
  const promise = fetchStats24h(state, settings)
    .then((result) => {
      if (result?.ok) {
        state.usageSyncAt = Date.now()
        state.lastStats = result
      }
      return result
    })
    .finally(() => {
      if (state.usageSyncPromise === promise) {
        state.usageSyncPromise = null
        state.usageSyncForce = false
      }
    })
  state.usageSyncPromise = promise
  return promise
}
