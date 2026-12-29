/**
 * dsh-qweather Host 模块：/qweather/* 同源 HTTP 路由。
 * 给 Web UI 提供摘要、设置读写（独立存储文件）、定位、语言文件，以及给 bot 的结构化汇总。
 *
 * 配置写操作的通道规则：
 * - 设置页打开时随详情下发一枚界面令牌，写请求带回即视为人工点击通道；
 * - 拿不到界面令牌的通道（脚本 / Agent）必须实时通过开发者校验，并且每次操作
 *   还要在浏览器界面上点一次确认，确认是一次性的：通过后原样重试才会落盘；
 * - 只读路由（摘要 / 设置查看 / 导出 / 定位等）不设此门槛。
 *
 * 路由准入：注册时显式声明 auth: 'required'，由 DSH WebServer 先完成凭据与来源
 * 准入再调用 handler；handler 只接收带存活准入 Peer 的请求，作为纵深防御。
 */
import { createPrivateKey, createPublicKey, generateKeyPairSync } from 'node:crypto'
import { spawn } from 'node:child_process'
import { chmodSync, existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join as joinPath } from 'node:path'
import { readFile, rename, stat, unlink, writeFile } from 'node:fs/promises'
import { QWeatherError, safeErrorText } from './errors.js'
import { DEFAULTS, API_GROUPS, REFRESH_CHOICES, HOURLY_CHOICES, DAILY_CHOICES, HISTORY_DAY_CHOICES, ICON_STYLE_CHOICES, CHIP_MAX_WIDTH_CHOICES, CHIP_FONT_SIZE_CHOICES, CHIP_TEMP_MODE_CHOICES, IP_PROVIDER_CHOICES, NETWORK_MODE_CHOICES, PROXY_TYPE_CHOICES, isApiGroupEnabled, localeFileOf } from './constants.js'
import {
  readSettings,
  normalizeRefreshMinutes,
  normalizeChoice,
  normalizeIconStyle,
  normalizeChipMaxWidth,
  normalizeChipTempMode,
  normalizeIpProvider,
  missingSettings,
} from './settings.js'
import { normalizeApiHost } from './url-guard.js'
import { cleanProxyUrl, MAX_AUTH_LENGTH } from './proxy.js'
import { clearAuth, consolePublicKeyFingerprint, fingerprintFromPrivateKey, invalidKeyMessage, loadPrivateKey } from './auth.js'
import {
  readStore,
  writeStore,
  resetCredentials,
  STORE_KEYS,
  RESET_VALUES,
  CREDENTIAL_FIELDS,
  KEYPAIR_PRIVATE_FILE,
  KEYPAIR_PUBLIC_FILE,
  ensureStoreDir,
  keyPairPaths,
} from './store.js'
import { digestHex, isHexDigest } from './primitives.js'
import { probeKeystore } from './keystore.js'
import { issueUiToken, isValidUiToken, authorizeConfigWrite, listPending, resolveChallenge, UI_TOKEN_HEADER } from './devgate.js'
import { exportSettings, importSettings } from './transfer.js'
import { cachedRequest } from './request.js'
import { buildSummary } from './summary.js'
import { buildHistory } from './history.js'
import { buildBotSummary } from './bot.js'
import { locatePlace, locateFailureHint } from './location.js'
import { checkUpdate } from './update.js'
import { msg, setMessagesLang } from './texts.js'
import { usageSnapshot, usageNotice, fetchStats24h, setContinueUsage, reminderThreshold } from './usage.js'
import { BASIC_QUOTA } from './constants.js'

const ORIGIN = 'http://127.0.0.1'

/** 公钥的桌面副本（txt），方便直接上传到和风控制台。 */
const DESKTOP_PUBLIC_FILE = 'dsh-qweather-public.txt'

/** 由部署/运行时控制、不接受 Web UI 编辑的字段。 */
const NON_EDITABLE_FIELDS = new Set(['range', 'tokenTtlSeconds', 'timeoutMs', 'updateUrl'])
const EDITABLE_FIELDS = STORE_KEYS.filter((field) => !NON_EDITABLE_FIELDS.has(field))
/** 回传给 Web UI 的字段：代理密码不回传，只给是否已设置的状态。 */
const SECRET_FIELDS = new Set(['httpProxyPassword', 'socks5ProxyPassword'])
const PUBLIC_FIELDS = EDITABLE_FIELDS.filter((field) => !SECRET_FIELDS.has(field))

/** 每个可编辑字段的归一化：返回 undefined 表示该值不写入。 */
const FIELD_NORMALIZERS = {
  cacheMinutes(value) {
    const parsed = Number(value)
    return Number.isFinite(parsed) && parsed >= 0 ? Math.floor(parsed) : undefined
  },
  refreshMinutes: (value) => normalizeRefreshMinutes(value),
  autoLocate: (value) => value !== false,
  ipProvider: (value) => normalizeIpProvider(value),
  dayNightDetail: (value) => value === true,
  hourlyHours: (value) => normalizeChoice(value, HOURLY_CHOICES, DEFAULTS.hourlyHours),
  dailyDays: (value) => normalizeChoice(value, DAILY_CHOICES, DEFAULTS.dailyDays),
  historyDays: (value) => normalizeChoice(value, HISTORY_DAY_CHOICES, DEFAULTS.historyDays),
  tempUnit: (value) => (value === 'f' ? 'f' : DEFAULTS.tempUnit),
  iconStyle: (value) => normalizeIconStyle(value),
  chipIcon: (value) => value !== false,
  chipPlace: (value) => value !== false,
  chipTemp: (value) => value !== false,
  chipTempMode: (value) => normalizeChipTempMode(value),
  chipHumidity: (value) => value !== false,
  chipAqi: (value) => value !== false,
  chipAlert: (value) => value !== false,
  chipMaxWidth: (value) => normalizeChipMaxWidth(value),
  chipFontSize: (value) => normalizeChoice(value, CHIP_FONT_SIZE_CHOICES, DEFAULTS.chipFontSize),
  networkMode: (value) => (NETWORK_MODE_CHOICES.includes(value) ? value : DEFAULTS.networkMode),
  proxyType: (value) => (PROXY_TYPE_CHOICES.includes(value) ? value : DEFAULTS.proxyType),
  httpProxy: (value) => (typeof value === 'string' ? cleanProxyUrl(value, 'http') : undefined),
  socks5Proxy: (value) => (typeof value === 'string' ? cleanProxyUrl(value, 'socks5') : undefined),
  httpProxyUsername: (value) => (typeof value === 'string' ? value.trim() : undefined),
  httpProxyPassword: (value) => (typeof value === 'string' ? value : undefined),
  socks5ProxyUsername: (value) => (typeof value === 'string' ? value.trim() : undefined),
  socks5ProxyPassword: (value) => (typeof value === 'string' ? value : undefined),
  allowFakeIp: (value) => value !== false,
  usageReminder: (value) => {
    const parsed = Number(value)
    if (!Number.isFinite(parsed)) return undefined
    return Math.min(BASIC_QUOTA.freeLimit, Math.max(BASIC_QUOTA.minReminder, Math.floor(parsed)))
  },
  publicKeyFingerprint: (value) => {
    const text = String(value ?? '').trim().toLowerCase()
    if (!text) return ''
    return isHexDigest(text) ? text : undefined
  },
}
// API 调用开关：基础功能组强制启用，不接受写入；免费扩展默认开、付费 API 默认关。
for (const group of API_GROUPS) {
  FIELD_NORMALIZERS[group.key] = group.required
    ? () => undefined
    : group.paid
      ? (value) => value === true
      : (value) => value !== false
}

function sendJson(response, status, value) {
  const body = JSON.stringify(value)
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    'content-length': Buffer.byteLength(body),
  })
  response.end(body)
}

/** 仅允许本机回环地址，阻止绑定在 0.0.0.0 时从局域网发起配置写操作。 */
function isLoopbackHostname(hostname) {
  const host = String(hostname ?? '').toLowerCase().replace(/^\[|\]$/g, '')
  return host === '127.0.0.1' || host === 'localhost' || host === '::1'
}

/**
 * 写接口的 CSRF 校验：
 * 1. 请求必须打到本机回环 Host（不是 0.0.0.0 / 局域网 IP）；
 * 2. 带 Origin 时，来源必须是本机回环页面且 host:port 与请求 Host 完全一致
 *    （localhost 上其它端口的页面也算跨源），Sec-Fetch-Site 不能是 cross-site；
 * 3. 所有写请求都必须带 application/json（跨站简单表单无法构造），
 *    这样既兼容本地脚本/bot，也不放行来自恶意网页或本机其它端口页面的 form/图片请求。
 */
function isTrustedWriteRequest(request) {
  const rawHost = String(request.headers.host ?? '')
  const host = rawHost.startsWith('[') ? rawHost.slice(0, rawHost.indexOf(']') + 1) : rawHost.split(':')[0]
  if (!isLoopbackHostname(host)) return false
  const fetchSite = String(request.headers['sec-fetch-site'] ?? '')
  if (fetchSite === 'cross-site') return false
  const origin = request.headers.origin
  if (origin) {
    let parsed
    try {
      parsed = new URL(String(origin))
    } catch {
      return false
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false
    if (!isLoopbackHostname(parsed.hostname)) return false
    if (String(parsed.host).toLowerCase() !== rawHost.toLowerCase()) return false
  }
  if (fetchSite && fetchSite !== 'same-origin' && fetchSite !== 'same-site' && fetchSite !== 'none') return false
  return String(request.headers['content-type'] ?? '').toLowerCase().includes('application/json')
}

function readJsonBody(request, limit = 262_144) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let bytes = 0
    let settled = false
    request.on('data', (chunk) => {
      if (settled) return
      bytes += chunk.length
      if (bytes > limit) {
        settled = true
        reject(new QWeatherError(msg('bodyTooLarge'), 'BODY_TOO_LARGE'))
        request.destroy()
        return
      }
      chunks.push(chunk)
    })
    request.on('end', () => {
      if (settled) return
      settled = true
      const body = Buffer.concat(chunks).toString('utf8')
      if (!body.trim()) return resolve({})
      try {
        const parsed = JSON.parse(body)
        resolve(parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {})
      } catch {
        reject(new QWeatherError(msg('badBody'), 'BAD_BODY'))
      }
    })
    request.on('error', (error) => {
      if (settled) return
      settled = true
      reject(error)
    })
  })
}

/** URL 查询参数转数字；缺省用 NaN，与非法值一样被上层过滤掉。 */
function numberParam(url, name) {
  const raw = url.searchParams.get(name)
  return raw === null ? Number.NaN : Number(raw)
}

/** 定位查询的 IP 族：只接受 ipv6 / ipv4，缺省走优先的 IPv6。 */
function familyParam(url) {
  return url.searchParams.get('family') === 'ipv4' ? 'ipv4' : 'ipv6'
}

function publicSettings(settings) {
  const missing = missingSettings(settings)
  const fields = Object.fromEntries(PUBLIC_FIELDS.map((field) => [field, settings[field]]))
  fields.apiLang = settings.apiLang
  // 密码只保留「是否已设置」的状态，不回传给 Web UI（与密钥路径同一口径）。
  fields.hasHttpProxyPassword = Boolean(settings.httpProxyPassword)
  fields.hasSocks5ProxyPassword = Boolean(settings.socks5ProxyPassword)
  return {
    ok: true,
    configured: missing.length === 0,
    hasLocation: Boolean(settings.location),
    missing,
    fields,
    refreshChoices: REFRESH_CHOICES,
    hourlyChoices: HOURLY_CHOICES,
    dailyChoices: DAILY_CHOICES,
    tempUnitChoices: ['c', 'f'],
    iconStyleChoices: ICON_STYLE_CHOICES,
    chipMaxWidthChoices: CHIP_MAX_WIDTH_CHOICES,
    chipFontSizeChoices: CHIP_FONT_SIZE_CHOICES,
    chipTempModeChoices: CHIP_TEMP_MODE_CHOICES,
    ipProviderChoices: IP_PROVIDER_CHOICES,
    networkModeChoices: NETWORK_MODE_CHOICES,
    proxyTypeChoices: PROXY_TYPE_CHOICES,
    hasPrivateKey: Boolean(settings.privateKeyPath),
    hasPublicKey: Boolean(settings.publicKeyPath),
  }
}

/** 界面展示用的公钥指纹：按和风控制台口径从配置目录里的公钥文本实时计算，供用户核对凭据。 */
async function publicKeyFingerprint(settings) {
  if (!settings.publicKeyPath) return null
  try {
    const pem = await readFile(settings.publicKeyPath, 'utf8')
    if (!pem.includes('PUBLIC KEY')) return null
    return consolePublicKeyFingerprint(pem)
  } catch {
    return null
  }
}

/** 私钥文件与配置记录的指纹是否自洽。 */
async function keyPairStatus(state, settings) {
  if (!settings.privateKeyPath) return 'unknown'
  try {
    await loadPrivateKey(state, settings)
    return 'match'
  } catch {
    return 'mismatch'
  }
}

// 语言文件与代码分离：resources/index-part/ 的上上级是包根目录的 locale/。
const LOCALE_DIR = new URL('../../locale/', import.meta.url)

/**
 * 语言文件按「路径 + mtime + size」缓存解析结果：胶囊每次挂载、每扇一次窗口都会来取
 * zh-cn（英文界面还要多取一次 en，繁体界面还要多取一次 zh-tw），命中时只剩一次 stat，
 * 不必反复读盘 + JSON.parse。手工改了 locale/*.json 后 mtime 变化即自动失效；
 * 读取/解析失败不缓存，下次照常重试。
 */
const localeCache = new Map()

/** 读取语言文件：语言码 `zh` 对应 locale/zh-cn.json，其余语言码即文件名。 */
async function readLocaleFile(lang) {
  const name = localeFileOf(lang)
  const file = new URL(`${name}.json`, LOCALE_DIR)
  const info = await stat(file)
  const stamp = `${info.mtimeMs}|${info.size}`
  const cached = localeCache.get(name)
  if (cached && cached.stamp === stamp) return cached.dict
  const dict = JSON.parse(await readFile(file, 'utf8'))
  localeCache.set(name, { stamp, dict })
  return dict
}

async function settingsDetail(state, settings, store) {
  // 每次取详情都重读一次文件：这样读取状态与错误都是现场的，不是挂载时的快照。
  const keystore = probeKeystore({ cachedOnly: true }) ?? probeKeystore()
  const file = store?.path ? readStore(store.path) : null
  const storeError = file ? file.error : (store?.error ?? null)
  // 还没有设置文件时也要前置暴露凭据后端不可用，不等用户点保存/导入才发现。
  const backendIssue = keystore.available ? null : msg('keystoreUnavailable', { reason: keystore.reason })
  return {
    ...publicSettings(settings),
    publicKeyFingerprint: await publicKeyFingerprint(settings),
    keyPair: await keyPairStatus(state, settings),
    // 界面通道令牌：随详情下发，写请求带回即视为浏览器里的人工操作。
    uiToken: issueUiToken(state),
    // 只暴露是否可用，不把本机绝对路径回传给 Web UI（避免路径信息泄露）。
    store: {
      available: Boolean(store?.path),
      error: storeError ?? backendIssue,
      verified: file ? file.encrypted === true : false,
      needsKeyReset: file?.needsKeyReset === true,
      keystore: {
        available: keystore.available,
        backend: keystore.backend,
        tool: keystore.tool,
        code: keystore.code,
        // 只含包管理器、缺失包名与修复命令，不含路径或密钥。
        environment: keystore.environment ?? null,
      },
    },
  }
}

/**
 * 把 patch 写进独立设置文件，并热更新运行中的设置。
 * 写入失败时不动内存状态，返回错误文案；成功返回 null。
 */
function commitStore(state, settings, store, patch, rewire) {
  const fileState = readStore(store.path)
  if (fileState.error) return fileState.error
  const merged = { ...(fileState.data ?? {}), ...patch }
  try {
    writeStore(store.path, merged)
  } catch (error) {
    return safeErrorText(error)
  }
  Object.assign(settings, readSettings(merged, store.path))
  // 语言可能就在这次保存里改了：Host 提示语字典跟着设置走。
  setMessagesLang(settings.apiLang)
  // API 开关 / 语言变了：工具定义与可调用 action 列表要跟着刷新。
  state.refreshTool?.()
  if (rewire) {
    clearAuth(state)
    state.cache.clear()
  }
  return null
}

/**
 * 恢复默认：把出厂值写回独立设置文件并清空凭据。
 * 设置只存于 dsh-qweather-userprofile.yml；拿不到配置目录时直接报错，
 * 绝不回退去写 profile 的 cordis.patch.yml 行 config。
 */
async function resetSettings(hooks = {}) {
  const { state, settings, store } = hooks
  if (!store?.path) return { ok: false, error: msg('noStoreDir') }
  const error = commitStore(state, settings, store, RESET_VALUES, true)
  return error ? { ok: false, error } : { ok: true, store: 'file' }
}

/**
 * 本机凭据被清理 / 换机换用户后：读取会失败并要求人工确认。
 * 这里只在用户点了「重置凭据」后执行：清除本机凭据 + 写回出厂设置。
 */
async function resetLocalCredentials(hooks = {}) {
  const { state, settings, store } = hooks
  if (!store?.path) return { ok: false, error: msg('noStoreDir') }
  try {
    resetCredentials(store.path)
  } catch (error) {
    return { ok: false, error: safeErrorText(error) }
  }
  Object.assign(settings, readSettings(RESET_VALUES, store.path))
  setMessagesLang(settings.apiLang)
  state.refreshTool?.()
  clearAuth(state)
  state.cache.clear()
  store.error = null
  return { ok: true, store: 'file' }
}

async function saveSettings(patch, hooks = {}) {
  const { state, settings, store } = hooks
  const next = {}
  const allowFakeIp = Object.prototype.hasOwnProperty.call(patch, 'allowFakeIp')
    ? patch.allowFakeIp !== false
    : settings.allowFakeIp !== false
  for (const field of EDITABLE_FIELDS) {
    if (!Object.prototype.hasOwnProperty.call(patch, field)) continue
    const normalize = FIELD_NORMALIZERS[field] ?? ((value) => (typeof value === 'string' ? value : undefined))
    const value = normalize(patch[field])
    if (value !== undefined) next[field] = value
  }
  // 用户填了 apiHost 但归一化后为空，说明是内网/非法地址，明确报错而不是静默吞掉。
  if (Object.prototype.hasOwnProperty.call(patch, 'apiHost') && patch.apiHost && !normalizeApiHost(patch.apiHost, { allowFakeIp })) {
    return { ok: false, error: msg('invalidApiHost') }
  }
  if (Object.prototype.hasOwnProperty.call(patch, 'apiHost')) {
    next.apiHost = normalizeApiHost(patch.apiHost, { allowFakeIp })
  }
  // 关闭 fakeIP 时，已配置的 fake-ip 地址也必须失效，避免留下绕过校验的入口。
  if (!allowFakeIp && !next.apiHost && settings.apiHost && !normalizeApiHost(settings.apiHost, { allowFakeIp: false })) {
    return { ok: false, error: msg('invalidApiHost') }
  }
  for (const [field, kind] of [['httpProxy', 'http'], ['socks5Proxy', 'socks5']]) {
    if (Object.prototype.hasOwnProperty.call(patch, field) && patch[field] && !cleanProxyUrl(patch[field], kind)) {
      return { ok: false, error: msg('invalidProxy') }
    }
  }
  for (const field of ['httpProxyUsername', 'httpProxyPassword', 'socks5ProxyUsername', 'socks5ProxyPassword']) {
    if (Object.prototype.hasOwnProperty.call(patch, field) && String(patch[field] ?? '').length > MAX_AUTH_LENGTH) {
      return { ok: false, error: msg('invalidProxy') }
    }
  }
  if (!Object.keys(next).length) return { ok: false, error: msg('nothingToSave') }
  // 先验证密钥文件可解析且指纹自洽，免得存进去却签不了名。
  const invalidKey = invalidKeyMessage(next)
  if (invalidKey) return { ok: false, error: invalidKey }
  if (!store?.path) return { ok: false, error: msg('noStoreDir') }
  // 只写 dsh-qweather-userprofile.yml，并原地热更新运行中的设置（无需重启插件）。
  const rewire = Object.keys(next).some((field) => CREDENTIAL_FIELDS.includes(field))
  const error = commitStore(state, settings, store, next, rewire)
  return error ? { ok: false, error } : { ok: true, saved: Object.keys(next), store: 'file' }
}

/** 找一个可写的桌面目录：OneDrive 重定向的桌面优先，其次家目录桌面。 */
function desktopDirectory() {
  const candidates = []
  if (process.env.ONEDRIVE) candidates.push(joinPath(process.env.ONEDRIVE, 'Desktop'))
  if (process.env.USERPROFILE) candidates.push(joinPath(process.env.USERPROFILE, 'Desktop'))
  candidates.push(joinPath(homedir(), 'Desktop'))
  for (const dir of candidates) {
    try {
      if (existsSync(dir)) return dir
    } catch {
    }
  }
  return ''
}

/** 原子写密钥文件：先写同目录临时文件、收紧权限，再 rename 覆盖。 */
async function writeKeyFile(path, content, mode) {
  const tmp = `${path}.tmp`
  try {
    await writeFile(tmp, content, { encoding: 'utf8', mode })
    if (process.platform !== 'win32') chmodSync(tmp, mode)
    await rename(tmp, path)
  } catch (error) {
    try {
      await unlink(tmp)
    } catch {
    }
    throw error
  }
}

async function readKeyFileMaybe(path) {
  try {
    return await readFile(path, 'utf8')
  } catch (error) {
    if (error?.code === 'ENOENT') return null
    throw error
  }
}

/** 配置写入失败时把密钥文件恢复成改动前的样子（原来不存在则删掉）。 */
async function restoreKeyFile(path, previous, mode) {
  try {
    if (previous === null) await unlink(path)
    else await writeKeyFile(path, previous, mode)
  } catch {
  }
}

/**
 * 一键生成密钥对：密钥按目录约定的标准文件名写进配置目录，配置里只记录
 * 公钥指纹（位置不进配置，目录约定就是位置）；公钥同时复制一份 .txt 到桌面，
 * 方便直接上传到和风控制台，同名覆盖。
 * 配置里已有指纹（或标准文件已存在）时先返回 needsConfirm，不改动任何东西。
 */
async function generateKeyPair(overwrite, hooks = {}) {
  const { state, settings, store } = hooks
  if (!store?.path) return { ok: false, error: msg('noStoreDir') }
  let pair
  try {
    ensureStoreDir(store.path)
    pair = keyPairPaths(store.path)
  } catch (error) {
    return { ok: false, error: msg('keyWriteFailed', { reason: safeErrorText(error) }) }
  }

  const fileState = readStore(store.path)
  if (fileState.error) return { ok: false, error: fileState.error }
  const data = fileState.data ?? {}
  const hasStoredPair = Boolean(data.publicKeyFingerprint)
  const filesExist = existsSync(pair.private) || existsSync(pair.public)
  if ((hasStoredPair || filesExist) && overwrite !== true) {
    return { ok: false, needsConfirm: true, error: msg('keyOverwriteNeeded') }
  }

  let material
  try {
    material = generateKeyPairSync('ed25519', {
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
      publicKeyEncoding: { type: 'spki', format: 'pem' },
    })
  } catch (error) {
    return { ok: false, error: msg('keyGenerateFailed', { reason: safeErrorText(error) }) }
  }

  // 先落密钥文件、再写配置：任一步失败都还原密钥文件，不留半套记录。
  let previous = null
  try {
    previous = {
      private: await readKeyFileMaybe(pair.private),
      public: await readKeyFileMaybe(pair.public),
    }
    await writeKeyFile(pair.private, material.privateKey, 0o600)
    await writeKeyFile(pair.public, material.publicKey, 0o644)
  } catch (error) {
    if (previous) {
      await restoreKeyFile(pair.private, previous.private, 0o600)
      await restoreKeyFile(pair.public, previous.public, 0o644)
    }
    return { ok: false, error: msg('keyWriteFailed', { reason: safeErrorText(error) }) }
  }

  // 公钥副本上桌面：失败不阻断生成，只在结果里注明。
  let desktopCopy = ''
  try {
    const desktop = desktopDirectory()
    if (desktop) {
      const target = joinPath(desktop, DESKTOP_PUBLIC_FILE)
      await writeFile(target, material.publicKey, { encoding: 'utf8' })
      desktopCopy = DESKTOP_PUBLIC_FILE
    }
  } catch {
  }

  let fingerprint = ''
  try {
    fingerprint = fingerprintFromPrivateKey(createPrivateKey(material.privateKey))
  } catch {
    return { ok: false, error: msg('keyGenerateFailed', { reason: msg('formatInvalid') }) }
  }

  const patch = { publicKeyFingerprint: fingerprint }
  const error = commitStore(state, settings, store, patch, true)
  if (error) {
    await restoreKeyFile(pair.private, previous?.private ?? null, 0o600)
    await restoreKeyFile(pair.public, previous?.public ?? null, 0o644)
    return { ok: false, error }
  }
  return {
    ok: true,
    publicKeyFingerprint: consolePublicKeyFingerprint(material.publicKey),
    desktopCopy,
    saved: Object.keys(patch),
  }
}

/** 把一段密钥文本规范成标准形态；解析不了返回 null。 */
function normalizePem(text, kind) {
  try {
    if (kind === 'private') {
      return createPrivateKey(text).export({ type: 'pkcs8', format: 'pem' }).toString('utf8')
    }
    return createPublicKey(text).export({ type: 'spki', format: 'pem' }).toString('utf8')
  } catch {
    return null
  }
}

/**
 * 导入密钥对：前端只回传文本内容（不接受任何文件路径）。
 * 校验通过后按目录约定落成标准文件名，配置只记录公钥实算指纹；
 * 私钥文本不进配置、不回显、不落日志。成对导入时校验两者同出一对。
 */
async function importKeyPair(body, hooks = {}) {
  const { state, settings, store } = hooks
  if (!store?.path) return { ok: false, error: msg('noStoreDir') }
  const privateText = typeof body.privateKey === 'string' ? body.privateKey : ''
  const publicText = typeof body.publicKey === 'string' ? body.publicKey : ''
  const hasPrivate = privateText.includes('PRIVATE KEY')
  const hasPublic = publicText.includes('PUBLIC KEY')
  if (!privateText.trim() && !publicText.trim()) return { ok: false, error: msg('keyNothingToImport') }
  if (!hasPrivate && !hasPublic) return { ok: false, error: msg('privateKeyBad') }
  let privatePem = ''
  let publicPem = ''
  if (hasPrivate) {
    privatePem = normalizePem(privateText, 'private')
    if (!privatePem) return { ok: false, error: msg('privateKeyBad') }
    publicPem = createPublicKey(createPrivateKey(privatePem)).export({ type: 'spki', format: 'pem' }).toString('utf8')
    if (hasPublic) {
      const given = normalizePem(publicText, 'public')
      if (!given) return { ok: false, error: msg('publicKeyBad') }
      if (digestHex(createPublicKey(given).export({ type: 'spki', format: 'der' })) !==
          digestHex(createPublicKey(publicPem).export({ type: 'spki', format: 'der' }))) {
        return { ok: false, error: msg('authKeyMismatch') }
      }
    }
  } else {
    publicPem = normalizePem(publicText, 'public')
    if (!publicPem) return { ok: false, error: msg('publicKeyBad') }
    // 只补公钥时，目录里已有私钥必须与它相配，否则指纹会以私钥为准。
    const existing = keyPairPaths(store.path)
    if (existsSync(existing.private)) {
      try {
        const derived = createPublicKey(createPrivateKey(await readFile(existing.private, 'utf8')))
          .export({ type: 'spki', format: 'pem' }).toString('utf8')
        if (derived !== publicPem) return { ok: false, error: msg('authKeyMismatch') }
      } catch {
        return { ok: false, error: msg('privateKeyBad') }
      }
    }
  }
  let pair
  try {
    ensureStoreDir(store.path)
    pair = keyPairPaths(store.path)
  } catch (error) {
    return { ok: false, error: msg('keyWriteFailed', { reason: safeErrorText(error) }) }
  }
  let previous = null
  try {
    previous = {
      private: await readKeyFileMaybe(pair.private),
      public: await readKeyFileMaybe(pair.public),
    }
    if (privatePem) await writeKeyFile(pair.private, privatePem, 0o600)
    await writeKeyFile(pair.public, publicPem, 0o644)
  } catch (error) {
    if (previous) {
      await restoreKeyFile(pair.private, previous.private, 0o600)
      await restoreKeyFile(pair.public, previous.public, 0o644)
    }
    return { ok: false, error: msg('keyWriteFailed', { reason: safeErrorText(error) }) }
  }
  const fingerprint = digestHex(createPublicKey(publicPem).export({ type: 'spki', format: 'der' }))
  const error = commitStore(state, settings, store, { publicKeyFingerprint: fingerprint }, true)
  if (error) {
    await restoreKeyFile(pair.private, previous?.private ?? null, 0o600)
    await restoreKeyFile(pair.public, previous?.public ?? null, 0o644)
    return { ok: false, error }
  }
  return { ok: true, importedPrivate: Boolean(privatePem), importedPublic: true, publicKeyFingerprint: consolePublicKeyFingerprint(publicPem) }
}

/**
 * 在系统文件管理器里打开独立设置文件所在目录。
 * 界面上不再展示设置文件的完整路径，改为这个动作：路径不会经界面外泄，
 * 想看内容的人自己进目录。
 * Windows 的 explorer 成功时也会以非 0 退出，所以只认 spawn 是否真的起来，不看退出码。
 */
function openStoreDirectory(store) {
  const dir = store?.path ? dirname(store.path) : ''
  if (!dir) return Promise.resolve({ ok: false, error: msg('noStoreDir') })
  const [command, args] =
    process.platform === 'win32' ? ['explorer.exe', [dir]] : process.platform === 'darwin' ? ['open', [dir]] : ['xdg-open', [dir]]
  return new Promise((resolve) => {
    let child
    try {
      child = spawn(command, args, { detached: true, stdio: 'ignore' })
    } catch (error) {
      resolve({ ok: false, error: msg('openDirFailed', { reason: safeErrorText(error) }) })
      return
    }
    child.once('error', (error) => resolve({ ok: false, error: msg('openDirNoDesktop', { reason: safeErrorText(error) }) }))
    child.once('spawn', () => {
      child.unref()
      resolve({ ok: true })
    })
  })
}

export function routeHandler(settings, state, store) {
  return async (request, response, peer) => {
    // DSH 路由准入的纵深防御：WebServer 对 auth: 'required' 的路由只会传入存活 Peer；
    // 绕过准入直接调用 handler（或 Peer 已中止）时一律拒绝。
    if (!peer || peer.signal?.aborted) {
      return sendJson(response, 401, { ok: false, error: msg('routeUnauthorized') })
    }
    let url
    let pathname
    try {
      url = new URL(request.url ?? '/', ORIGIN)
      pathname = url.pathname.replace(/\/+$/, '')
    } catch {
      return sendJson(response, 400, { ok: false, error: msg('badUrl') })
    }
    // 所有写操作做同源 / 本机校验，阻断跨站表单与局域网主机对本地设置的篡改。
    if (request.method !== 'GET' && request.method !== 'HEAD' && !isTrustedWriteRequest(request)) {
      return sendJson(response, 403, { ok: false, error: msg('invalidOrigin') })
    }
    /** 配置写门槛：界面令牌直通；否则实时开发者校验 + 一次性浏览器确认。 */
    const gate = (action, body) => authorizeConfigWrite(state, { headers: request.headers, action, body })
    try {
      if (pathname === '/qweather/bot') {
        if (request.method !== 'GET' && request.method !== 'POST') {
          return sendJson(response, 405, { ok: false, error: msg('botMethod') })
        }
        const input =
          request.method === 'POST'
            ? await readJsonBody(request)
            : {
                action: url.searchParams.get('action') ?? 'summary',
                location: url.searchParams.get('location') ?? '',
              }
        const action = String(input.action ?? 'summary').toLowerCase()
        if (action !== 'summary') {
          return sendJson(response, 400, {
            ok: false,
            error: msg('botUnsupportedAction', { action }),
            supported: ['summary'],
          })
        }
        return sendJson(response, 200, await buildBotSummary(state, settings, input))
      }
      if (request.method === 'GET' && pathname === '/qweather/summary') {
        const lat = numberParam(url, 'lat')
        const lon = numberParam(url, 'lon')
        // 坐标无效的请求（abc、NaN）不带 override，免得用垃圾值污染缓存键。
        const override = Number.isFinite(lat) && Number.isFinite(lon) ? { lat, lon } : null
        const apiFlags = API_GROUPS.map((group) => (isApiGroupEnabled(settings, group.key) ? '1' : '0')).join('')
        const key = `summary:${apiFlags}:${settings.lang}:${settings.location}:${settings.hourlyHours}:${settings.dailyDays}:${settings.tempUnit}:${settings.iconStyle}:${settings.chipIcon}:${settings.chipPlace}:${settings.chipTemp}:${settings.chipTempMode}:${settings.chipHumidity}:${settings.chipAqi}:${settings.chipAlert}:${settings.chipMaxWidth}:${settings.chipFontSize}:${settings.dayNightDetail}:${override ? `${override.lat},${override.lon}` : ''}`
        // 手动刷新（force=1）只丢弃摘要层缓存，让 updatedAt 重新生成；
        // 各接口自己的缓存仍按 cacheMinutes 生效，不会因点一次按钮就全量打接口。
        if (url.searchParams.get('force') === '1') state.cache.delete(key)
        const summary = await cachedRequest(state, key, settings.cacheMinutes, () =>
          buildSummary(state, settings, override),
        )
        const notice = usageNotice(state, settings)
        return sendJson(response, 200, notice ? { ...summary, usageNotice: notice } : summary)
      }
      if (request.method === 'GET' && pathname === '/qweather/history') {
        const date = String(url.searchParams.get('date') ?? '')
        const lat = numberParam(url, 'lat')
        const lon = numberParam(url, 'lon')
        return sendJson(response, 200, await buildHistory(state, settings, { date, lat, lon }))
      }
      if (request.method === 'GET' && pathname.startsWith('/qweather/locale/')) {
        const lang = pathname.slice('/qweather/locale/'.length)
        try {
          const dict = await readLocaleFile(lang)
          return sendJson(response, 200, { ok: true, lang, meta: dict.meta ?? {}, ui: dict.ui ?? {} })
        } catch {
          return sendJson(response, 404, { ok: false, error: msg('localeMissing', { lang }) })
        }
      }
      if (request.method === 'GET' && pathname === '/qweather/locate') {
        if (!settings.autoLocate) {
          return sendJson(response, 200, { ok: false, disabled: true, error: msg('locateDisabled') })
        }
        const result = await locatePlace(
          state,
          settings,
          numberParam(url, 'lat'),
          numberParam(url, 'lon'),
          familyParam(url),
        )
        return sendJson(response, 200, result.ok ? result : { ...result, hint: locateFailureHint(settings) })
      }
      if (request.method === 'GET' && pathname === '/qweather/update') {
        return sendJson(response, 200, await checkUpdate(state, settings))
      }
      if (request.method === 'GET' && pathname === '/qweather/settings') {
        return sendJson(response, 200, await settingsDetail(state, settings, store))
      }
      if (request.method === 'GET' && pathname === '/qweather/usage') {
        const stats = await fetchStats24h(state, settings)
        const snapshot = usageSnapshot(state, settings)
        return sendJson(response, 200, { ...snapshot, stats, reminderThreshold: reminderThreshold(settings), remind: stats.remind === true })
      }
      if (request.method === 'POST' && pathname === '/qweather/usage/continue') {
        const body = await readJsonBody(request)
        const decision = await gate('usage.continue', body)
        if (!decision.allow) return sendJson(response, decision.status, decision.payload)
        return sendJson(response, 200, setContinueUsage(state, settings, body.continueUsage === true))
      }
      if (request.method === 'GET' && pathname === '/qweather/gate/pending') {
        return sendJson(response, 200, { ok: true, pending: listPending(state) })
      }
      if (request.method === 'POST' && pathname === '/qweather/gate/confirm') {
        // 确认动作本身必须是界面里的人工点击：只认携带有效令牌的回传通道。
        if (!isValidUiToken(state, request.headers[UI_TOKEN_HEADER])) {
          return sendJson(response, 403, { ok: false, error: msg('invalidUiToken') })
        }
        const body = await readJsonBody(request)
        const handled = resolveChallenge(state, body.id, body.accept === true)
        return sendJson(response, 200, { ok: handled })
      }
      if (request.method === 'POST' && pathname === '/qweather/settings') {
        const patch = await readJsonBody(request)
        const decision = await gate('settings.save', patch)
        if (!decision.allow) return sendJson(response, decision.status, decision.payload)
        return sendJson(response, 200, await saveSettings(patch, { state, settings, store }))
      }
      if (request.method === 'POST' && pathname === '/qweather/settings/export') {
        const body = await readJsonBody(request)
        const decision = await gate('settings.export', body)
        if (!decision.allow) return sendJson(response, decision.status, decision.payload)
        return sendJson(response, 200, await exportSettings({ settings, store, state }))
      }
      if (request.method === 'POST' && pathname === '/qweather/settings/import') {
        const body = await readJsonBody(request)
        const decision = await gate('settings.import', body)
        if (!decision.allow) return sendJson(response, decision.status, decision.payload)
        return sendJson(response, 200, await importSettings(body, { state, settings, store }))
      }
      if (request.method === 'POST' && pathname === '/qweather/cache/clear') {
        const body = await readJsonBody(request)
        const decision = await gate('cache.clear', body)
        if (!decision.allow) return sendJson(response, decision.status, decision.payload)
        const cleared = state.cache.size
        state.cache.clear()
        return sendJson(response, 200, { ok: true, cleared })
      }
      if (request.method === 'POST' && pathname === '/qweather/store/open') {
        const body = await readJsonBody(request)
        const decision = await gate('store.open', body)
        if (!decision.allow) return sendJson(response, decision.status, decision.payload)
        return sendJson(response, 200, await openStoreDirectory(store))
      }
      if (request.method === 'POST' && pathname === '/qweather/settings/reset') {
        const body = await readJsonBody(request)
        const decision = await gate('settings.reset', body)
        if (!decision.allow) return sendJson(response, decision.status, decision.payload)
        return sendJson(response, 200, await resetSettings({ state, settings, store }))
      }
      if (request.method === 'POST' && pathname === '/qweather/store/reset-credentials') {
        const body = await readJsonBody(request)
        const decision = await gate('store.resetCredentials', body)
        if (!decision.allow) return sendJson(response, decision.status, decision.payload)
        return sendJson(response, 200, await resetLocalCredentials({ state, settings, store }))
      }
      // 一键生成密钥对：写文件 + 配置记录指纹；已有记录时先返回 needsConfirm。
      if (request.method === 'POST' && pathname === '/qweather/keys/generate') {
        const body = await readJsonBody(request)
        const decision = await gate('keys.generate', body)
        if (!decision.allow) return sendJson(response, decision.status, decision.payload)
        return sendJson(response, 200, await generateKeyPair(body.overwrite === true, { state, settings, store }))
      }
      // 导入密钥对：只收密钥文本，落成目录约定的标准文件；私钥不落配置、不回显。
      if (request.method === 'POST' && pathname === '/qweather/keys/import') {
        const body = await readJsonBody(request)
        const decision = await gate('keys.import', body)
        if (!decision.allow) return sendJson(response, decision.status, decision.payload)
        return sendJson(response, 200, await importKeyPair(body, { state, settings, store }))
      }
      return sendJson(response, 404, { ok: false, error: msg('unknownRoute') })
    } catch (error) {
      const status = error?.code === 'BODY_TOO_LARGE' || error?.code === 'BAD_BODY' ? 400 : 200
      return sendJson(response, status, {
        ok: false,
        configured: missingSettings(settings).length === 0,
        error: safeErrorText(error),
        ...(error?.code === 'QUOTA_PAUSED'
          ? { quotaPaused: true, usage: usageSnapshot(state, settings) }
          : {}),
      })
    }
  }
}
