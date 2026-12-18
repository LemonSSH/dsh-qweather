/**
 * dsh-qweather Host 模块：设置读取与归一化。
 * 独立设置文件（dsh-qweather-userprofile.yml）里的原始字段在这里变成运行期 settings 对象。
 */
import {
  DEFAULTS,
  REFRESH_CHOICES,
  HOURLY_CHOICES,
  DAILY_CHOICES,
  ICON_STYLE_CHOICES,
  normalizeLocaleCode,
} from './constants.js'
import { msg } from './texts.js'

/** 跟随系统：用运行环境（Node/OS）的 locale 决定，中文再按字形分流。 */
function systemLang() {
  try {
    const locale = Intl.DateTimeFormat().resolvedOptions().locale || 'zh'
    return normalizeLocaleCode(locale) || 'zh'
  } catch {
    return 'zh'
  }
}

/** 解析插件语言设置：auto 跟随系统；zh / zh-tw / 其他主语言代码直接使用，认不出的回退系统。 */
export function resolveLang(value) {
  const raw = String(value ?? '').trim().toLowerCase()
  if (!raw || raw === 'auto') return systemLang()
  return normalizeLocaleCode(raw) || systemLang()
}

/** 在允许值里就近取整数选项；非法值回退 fallback。 */
export function normalizeChoice(value, choices, fallback) {
  const parsed = Number(value)
  if (!Number.isFinite(parsed) || parsed <= 0) return fallback
  if (choices.includes(parsed)) return parsed
  return choices.reduce((best, option) => (Math.abs(option - parsed) < Math.abs(best - parsed) ? option : best), fallback)
}

export function normalizeRefreshMinutes(value) {
  return normalizeChoice(value, REFRESH_CHOICES, DEFAULTS.refreshMinutes)
}

/** 天气图标画法：认不出的值回到默认线条画法。 */
export function normalizeIconStyle(value) {
  const style = String(value ?? '').trim().toLowerCase()
  return ICON_STYLE_CHOICES.includes(style) ? style : DEFAULTS.iconStyle
}

export function asText(value, fallback = '') {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : fallback
}

export function asPositiveInt(value, fallback, max = Number.MAX_SAFE_INTEGER) {
  const parsed = Number(value)
  if (!Number.isFinite(parsed) || parsed <= 0) return fallback
  return Math.min(Math.floor(parsed), max)
}

export function normalizeHost(value) {
  return value
    .replace(/^https?:\/\//i, '')
    .replace(/\/+$/, '')
    .trim()
}

export function readSettings(config) {
  const raw = config && typeof config === 'object' ? config : {}
  const lang = asText(raw.lang, 'auto').toLowerCase()
  return {
    apiHost: normalizeHost(asText(raw.apiHost)),
    projectId: asText(raw.projectId),
    keyId: asText(raw.keyId),
    developerId: asText(raw.developerId),
    privateKey: asText(raw.privateKey),
    privateKeyPath: asText(raw.privateKeyPath),
    privateKeyName: asText(raw.privateKeyName),
    publicKey: asText(raw.publicKey),
    publicKeyName: asText(raw.publicKeyName),
    location: asText(raw.location),
    lang,
    tempUnit: raw.tempUnit === 'f' ? 'f' : 'c',
    iconStyle: normalizeIconStyle(raw.iconStyle),
    apiLang: resolveLang(lang),
    range: asText(raw.range),
    cacheMinutes: asPositiveInt(raw.cacheMinutes, DEFAULTS.cacheMinutes, 1440),
    refreshMinutes: normalizeRefreshMinutes(raw.refreshMinutes),
    hourlyHours: normalizeChoice(raw.hourlyHours, HOURLY_CHOICES, 24),
    dailyDays: normalizeChoice(raw.dailyDays, DAILY_CHOICES, 3),
    autoLocate: raw.autoLocate !== false,
    tokenTtlSeconds: asPositiveInt(raw.tokenTtlSeconds, DEFAULTS.tokenTtlSeconds, 86_400),
    timeoutMs: asPositiveInt(raw.timeoutMs, DEFAULTS.timeoutMs, 60_000),
    // 升级入口：随独立设置文件保存，不给界面改，由部署方在文件里配置。
    updateUrl: asText(raw.updateUrl),
  }
}

/** 必填的文本字段（顺序即上屏提示顺序）。 */
const REQUIRED_TEXT_FIELDS = ['apiHost', 'projectId', 'keyId', 'developerId']

export function missingSettings(settings) {
  const missing = REQUIRED_TEXT_FIELDS.filter((field) => !settings[field])
  if (!settings.privateKey && !settings.privateKeyPath) missing.push(msg('needPrivateKey'))
  return missing
}
