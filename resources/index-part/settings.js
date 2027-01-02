// dsh-qweather Host 模块：设置读取与归一化
import { existsSync } from 'node:fs'
import {
  DEFAULTS,
  REFRESH_CHOICES,
  HOURLY_CHOICES,
  DAILY_CHOICES,
  HISTORY_DAY_CHOICES,
  ICON_STYLE_CHOICES,
  CHIP_MAX_WIDTH_CHOICES,
  CHIP_FONT_SIZE_CHOICES,
  CHIP_TEMP_MODE_CHOICES,
  IP_PROVIDER_CHOICES,
  NETWORK_MODE_CHOICES,
  PROXY_TYPE_CHOICES,
  API_GROUPS,
  BASIC_QUOTA,
  normalizeLocaleCode,
} from './constants.js'
import { msg } from './texts.js'
import { normalizeApiHost, normalizeSecureUrl } from './url-guard.js'
import { parseProxyUrl, cleanProxyUrl, MAX_AUTH_LENGTH } from './proxy.js'
import { keyPairPaths } from './store.js'

// 跟随系统：用运行环境（Node/OS）的 locale 决定，中文再按字形分流
let cachedSystemLang
function systemLang() {
  if (cachedSystemLang !== undefined) return cachedSystemLang
  try {
    const locale = Intl.DateTimeFormat().resolvedOptions().locale || 'zh'
    cachedSystemLang = normalizeLocaleCode(locale) || 'zh'
  } catch {
    cachedSystemLang = 'zh'
  }
  return cachedSystemLang
}

// 解析插件语言设置：auto 跟随系统；zh / zh-tw / 其他主语言代码直接使用，认不出的回退系统
export function resolveLang(value) {
  const raw = String(value ?? '').trim().toLowerCase()
  if (!raw || raw === 'auto') return systemLang()
  return normalizeLocaleCode(raw) || systemLang()
}

// 在允许值里就近取整数选项；非法值回退 fallback
export function normalizeChoice(value, choices, fallback) {
  const parsed = Number(value)
  if (!Number.isFinite(parsed) || parsed <= 0) return fallback
  const int = Math.floor(parsed)
  if (choices.includes(int)) return int
  return choices.reduce((best, option) => (Math.abs(option - int) < Math.abs(best - int) ? option : best), fallback)
}

export function normalizeRefreshMinutes(value) {
  return normalizeChoice(value, REFRESH_CHOICES, DEFAULTS.refreshMinutes)
}

// 胶囊最大宽度专用：0 表示不限宽，是合法选项，不能走 normalizeChoice（它会把 0 当非法）
export function normalizeChipMaxWidth(value) {
  const parsed = Number(value)
  if (!Number.isFinite(parsed) || parsed < 0) return DEFAULTS.chipMaxWidth
  const int = Math.floor(parsed)
  return CHIP_MAX_WIDTH_CHOICES.includes(int) ? int : CHIP_MAX_WIDTH_CHOICES.reduce((best, option) => (Math.abs(option - int) < Math.abs(best - int) ? option : best), DEFAULTS.chipMaxWidth)
}

// 天气图标画法：认不出的值回到默认线条画法
export function normalizeIconStyle(value) {
  const style = String(value ?? '').trim().toLowerCase()
  return ICON_STYLE_CHOICES.includes(style) ? style : DEFAULTS.iconStyle
}

// 胶囊温度显示模式：today=今日气温范围，now=实时气温；认不出的值回到默认
export function normalizeChipTempMode(value) {
  const mode = String(value ?? '').trim().toLowerCase()
  return CHIP_TEMP_MODE_CHOICES.includes(mode) ? mode : DEFAULTS.chipTempMode
}

// IP 定位服务：认不出的值回到自动模式
export function normalizeIpProvider(value) {
  const provider = String(value ?? '').trim().toLowerCase()
  return IP_PROVIDER_CHOICES.includes(provider) ? provider : DEFAULTS.ipProvider
}

export function asText(value, fallback = '') {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : fallback
}

export function asPositiveInt(value, fallback, max = Number.MAX_SAFE_INTEGER) {
  const parsed = Number(value)
  if (!Number.isFinite(parsed) || parsed <= 0) return fallback
  return Math.min(Math.floor(parsed), max)
}

function asNonNegativeInt(value, fallback, max) {
  if (value === undefined || value === null || String(value).trim() === '') return fallback
  const parsed = Number(value)
  if (!Number.isFinite(parsed) || parsed < 0) return fallback
  return Math.min(Math.floor(parsed), max)
}

export function normalizeHost(value, options = {}) {
  return normalizeApiHost(value, options)
}

// 归一化设置。storePath 用于把密钥对还原成配置目录里的标准位置：密钥文件从不写进配置正文
export function readSettings(config, storePath = '') {
  const raw = config && typeof config === 'object' ? config : {}
  const lang = asText(raw.lang, 'auto').toLowerCase()
  const allowFakeIp = raw.allowFakeIp !== false
  const networkMode = NETWORK_MODE_CHOICES.includes(raw.networkMode) ? raw.networkMode : DEFAULTS.networkMode
  const proxyType = PROXY_TYPE_CHOICES.includes(raw.proxyType) ? raw.proxyType : DEFAULTS.proxyType
  // 代理地址只保留 scheme + host + port：导入的设置里不能混入畸形代理串或内嵌凭据
  const proxyText = (value, kind) => cleanProxyUrl(asText(value), kind)
  // 兼容旧设置：以前把认证信息写在代理地址里，迁移到各代理类型独立的凭据字段
  const legacyHttp = parseProxyUrl(asText(raw.httpProxy), 'http')
  const legacySocks5 = parseProxyUrl(asText(raw.socks5Proxy), 'socks5')
  const proxyAuth = (user, pass, legacy) => ({
    username: (user === undefined ? String(legacy?.username ?? '') : String(user ?? '')).slice(0, MAX_AUTH_LENGTH),
    password: (pass === undefined ? String(legacy?.password ?? '') : String(pass ?? '')).slice(0, MAX_AUTH_LENGTH),
  })
  const httpAuth = proxyAuth(raw.httpProxyUsername, raw.httpProxyPassword, legacyHttp)
  const socks5Auth = proxyAuth(raw.socks5ProxyUsername, raw.socks5ProxyPassword, legacySocks5)
  // 密钥对按目录约定还原：文件在才算有，正文里的历史路径字段不采信
  const pair = storePath ? keyPairPaths(storePath) : { private: '', public: '' }
  const privateKeyPath = pair.private && existsSync(pair.private) ? pair.private : ''
  const publicKeyPath = pair.public && existsSync(pair.public) ? pair.public : ''
  // 「设置 → 功能」：基础 API 强制启用，免费扩展默认开启（仅显式 false 关闭），付费 API 默认关闭（仅显式 true 开启）
  const apiGroups = Object.fromEntries(
    API_GROUPS.map((group) => [
      group.key,
      group.required ? true : group.paid ? raw[group.key] === true : raw[group.key] !== false,
    ]),
  )
  return {
    apiHost: normalizeHost(asText(raw.apiHost), { allowFakeIp }),
    projectId: asText(raw.projectId),
    keyId: asText(raw.keyId),
    developerId: asText(raw.developerId),
    privateKeyPath,
    publicKeyPath,
    publicKeyFingerprint: asText(raw.publicKeyFingerprint).toLowerCase(),
    location: asText(raw.location),
    lang,
    tempUnit: raw.tempUnit === 'f' ? 'f' : 'c',
    iconStyle: normalizeIconStyle(raw.iconStyle),
    apiLang: resolveLang(lang),
    range: asText(raw.range),
    cacheMinutes: asNonNegativeInt(raw.cacheMinutes, DEFAULTS.cacheMinutes, 1440),
    refreshMinutes: normalizeRefreshMinutes(raw.refreshMinutes),
    hourlyHours: normalizeChoice(raw.hourlyHours, HOURLY_CHOICES, 24),
    dailyDays: normalizeChoice(raw.dailyDays, DAILY_CHOICES, 3),
    historyDays: normalizeChoice(raw.historyDays, HISTORY_DAY_CHOICES, DEFAULTS.historyDays),
    autoLocate: raw.autoLocate !== false,
    ipProvider: normalizeIpProvider(raw.ipProvider),
    dayNightDetail: raw.dayNightDetail === true,
    // 胶囊自定义：布尔项默认开启，宽度 0 表示不限，字号限制在 10–24
    chipIcon: raw.chipIcon !== false,
    chipPlace: raw.chipPlace !== false,
    chipTemp: raw.chipTemp !== false,
    chipTempMode: normalizeChipTempMode(raw.chipTempMode),
    chipHumidity: raw.chipHumidity !== false,
    chipAqi: raw.chipAqi !== false,
    chipAlert: raw.chipAlert !== false,
    chipMaxWidth: normalizeChipMaxWidth(raw.chipMaxWidth),
    chipFontSize: normalizeChoice(raw.chipFontSize, CHIP_FONT_SIZE_CHOICES, DEFAULTS.chipFontSize),
    tokenTtlSeconds: asPositiveInt(raw.tokenTtlSeconds, DEFAULTS.tokenTtlSeconds, 86_400),
    timeoutMs: asPositiveInt(raw.timeoutMs, DEFAULTS.timeoutMs, 60_000),
    // 「设置 → 网络」：连接方式、自定义代理与 fakeIP 安全开关
    networkMode,
    proxyType,
    httpProxy: proxyText(raw.httpProxy, 'http'),
    socks5Proxy: proxyText(raw.socks5Proxy, 'socks5'),
    httpProxyUsername: httpAuth.username,
    httpProxyPassword: httpAuth.password,
    socks5ProxyUsername: socks5Auth.username,
    socks5ProxyPassword: socks5Auth.password,
    allowFakeIp,
    // 只保留安全的 https 公网地址，避免导入的设置文件把检查请求导向内网
    updateUrl: normalizeSecureUrl(raw.updateUrl, { allowFakeIp }),
    // 「设置 → 用量」提醒阈值：限制在 1..50000（免费额度上限），非法值回退 47500
    usageReminder: asPositiveInt(raw.usageReminder, DEFAULTS.usageReminder, BASIC_QUOTA.freeLimit),
    ...apiGroups,
  }
}

// 必填的文本字段（顺序即上屏提示顺序）
const REQUIRED_TEXT_FIELDS = ['apiHost', 'projectId', 'keyId', 'developerId']

export function missingSettings(settings) {
  const missing = REQUIRED_TEXT_FIELDS.filter((field) => !settings[field])
  if (!settings.privateKeyPath) missing.push(msg('needPrivateKey'))
  else if (!settings.publicKeyFingerprint) missing.push(msg('needKeyFingerprint'))
  return missing
}
