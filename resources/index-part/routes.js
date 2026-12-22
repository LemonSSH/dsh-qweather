/**
 * dsh-qweather Host 模块：/qweather/* 同源 HTTP 路由。
 * 给 Web UI 提供摘要、设置读写（独立存储文件）、定位、语言文件，以及给 bot 的结构化汇总。
 */
import { createHash, createPublicKey, generateKeyPairSync } from 'node:crypto'
import { spawn } from 'node:child_process'
import { chmodSync, existsSync } from 'node:fs'
import { dirname, join as joinPath } from 'node:path'
import { readFile, stat, writeFile } from 'node:fs/promises'
import { QWeatherError, safeErrorText } from './errors.js'
import { DEFAULTS, REFRESH_CHOICES, HOURLY_CHOICES, DAILY_CHOICES, ICON_STYLE_CHOICES, CHIP_MAX_WIDTH_CHOICES, CHIP_FONT_SIZE_CHOICES, CHIP_TEMP_MODE_CHOICES, IP_PROVIDER_CHOICES, NETWORK_MODE_CHOICES, PROXY_TYPE_CHOICES, localeFileOf } from './constants.js'
import {
  readSettings,
  normalizeHost,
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
import { loadPrivateKey, clearAuth, invalidKeyMessage } from './auth.js'
import { readStore, writeStore, RESET_VALUES, CREDENTIAL_FIELDS } from './store.js'
import { exportSettings, importSettings } from './transfer.js'
import { cachedRequest } from './request.js'
import { buildSummary } from './summary.js'
import { buildBotSummary } from './bot.js'
import { locatePlace } from './location.js'
import { checkUpdate } from './update.js'
import { msg, setMessagesLang } from './texts.js'

const ORIGIN = 'http://127.0.0.1'

/** 一键生成的密钥对文件：沿用官方文档命名，与设置文件同目录。 */
const GENERATED_PRIVATE_FILE = 'ed25519-private.pem'
const GENERATED_PUBLIC_FILE = 'ed25519-public.pem'

const EDITABLE_FIELDS = [
  'apiHost',
  'projectId',
  'keyId',
  'developerId',
  'privateKey',
  'privateKeyPath',
  'privateKeyName',
  'location',
  'lang',
  'tempUnit',
  'iconStyle',
  'cacheMinutes',
  'refreshMinutes',
  'publicKey',
  'publicKeyName',
  'autoLocate',
  'ipProvider',
  'dayNightDetail',
  'hourlyHours',
  'dailyDays',
  'chipIcon',
  'chipPlace',
  'chipTemp',
  'chipTempMode',
  'chipHumidity',
  'chipAqi',
  'chipAlert',
  'chipMaxWidth',
  'chipFontSize',
  'networkMode',
  'proxyType',
  'httpProxy',
  'socks5Proxy',
  'httpProxyUsername',
  'httpProxyPassword',
  'socks5ProxyUsername',
  'socks5ProxyPassword',
  'allowFakeIp',
]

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
  tempUnit: (value) => (value === 'f' ? 'f' : DEFAULTS.tempUnit),
  iconStyle: (value) => normalizeIconStyle(value),
  apiHost: (value) => (typeof value === 'string' ? normalizeHost(value) : undefined),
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
 * 2. 带 Origin 时，来源必须是本机回环页面，且 Sec-Fetch-Site 不能是 cross-site；
 * 3. 无 Origin 的非浏览器请求必须带 application/json（跨站简单表单无法构造），
 *    这样既兼容本地脚本/bot，也不放行来自恶意网页的 form/图片请求。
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
    return isLoopbackHostname(parsed.hostname)
  }
  if (fetchSite && fetchSite !== 'same-origin' && fetchSite !== 'same-site' && fetchSite !== 'none') return false
  return String(request.headers['content-type'] ?? '').toLowerCase().includes('application/json')
}

function readJsonBody(request, limit = 262_144) {
  return new Promise((resolve, reject) => {
    let body = ''
    let settled = false
    request.setEncoding('utf8')
    request.on('data', (chunk) => {
      if (settled) return
      body += chunk
      if (body.length > limit) {
        settled = true
        reject(new QWeatherError(msg('bodyTooLarge'), 'BODY_TOO_LARGE'))
        request.destroy()
      }
    })
    request.on('end', () => {
      if (settled) return
      settled = true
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
  return {
    ok: true,
    configured: missing.length === 0,
    hasLocation: Boolean(settings.location),
    missing,
    fields: {
      apiHost: settings.apiHost,
      projectId: settings.projectId,
      keyId: settings.keyId,
      developerId: settings.developerId,
      privateKeyPath: settings.privateKeyPath,
      privateKeyName: settings.privateKeyName,
      publicKeyName: settings.publicKeyName,
      location: settings.location,
      lang: settings.lang,
      tempUnit: settings.tempUnit,
      iconStyle: settings.iconStyle,
      apiLang: settings.apiLang,
      cacheMinutes: settings.cacheMinutes,
      refreshMinutes: settings.refreshMinutes,
      autoLocate: settings.autoLocate,
      ipProvider: settings.ipProvider,
      dayNightDetail: settings.dayNightDetail,
      hourlyHours: settings.hourlyHours,
      dailyDays: settings.dailyDays,
      chipIcon: settings.chipIcon,
      chipPlace: settings.chipPlace,
      chipTemp: settings.chipTemp,
      chipTempMode: settings.chipTempMode,
      chipHumidity: settings.chipHumidity,
      chipAqi: settings.chipAqi,
      chipAlert: settings.chipAlert,
      chipMaxWidth: settings.chipMaxWidth,
      chipFontSize: settings.chipFontSize,
      networkMode: settings.networkMode,
      proxyType: settings.proxyType,
      httpProxy: settings.httpProxy,
      socks5Proxy: settings.socks5Proxy,
      httpProxyUsername: settings.httpProxyUsername,
      socks5ProxyUsername: settings.socks5ProxyUsername,
      // 密码只保留「是否已设置」的状态，不回传给 Web UI（与私钥同一口径）。
      hasHttpProxyPassword: Boolean(settings.httpProxyPassword),
      hasSocks5ProxyPassword: Boolean(settings.socks5ProxyPassword),
      allowFakeIp: settings.allowFakeIp,
    },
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
    hasPrivateKey: Boolean(settings.privateKey),
    hasPublicKey: Boolean(settings.publicKey),
  }
}

/** 控制台凭据页显示的是公钥内容（去掉首尾空白）的 SHA256，这里算同一份。 */
function publicKeyFingerprint(settings) {
  if (!settings.publicKey) return null
  try {
    return createHash('sha256').update(settings.publicKey.trim()).digest('hex')
  } catch {
    return null
  }
}

/** 私钥与公钥是否配对：用私钥导出公钥，再和导入的公钥比较 SPKI。 */
async function keyPairStatus(state, settings) {
  if (!settings.publicKey) return 'unknown'
  try {
    const privateKey = await loadPrivateKey(state, settings)
    const derived = createPublicKey(privateKey).export({ type: 'spki', format: 'der' })
    const declared = createPublicKey(settings.publicKey).export({ type: 'spki', format: 'der' })
    return Buffer.compare(derived, declared) === 0 ? 'match' : 'mismatch'
  } catch {
    return 'unknown'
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
  // 每次取详情都重读一次文件：这样保护状态与读取错误都是现场的，不是挂载时的快照。
  const file = store?.path ? readStore(store.path) : null
  return {
    ...publicSettings(settings),
    publicKeyFingerprint: publicKeyFingerprint(settings),
    keyPair: await keyPairStatus(state, settings),
    // 只暴露是否可用，不把本机绝对路径回传给 Web UI（避免路径信息泄露）。
    store: {
      available: Boolean(store?.path),
      error: file ? file.error : (store?.error ?? null),
      encrypted: file ? file.encrypted === true : false,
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
    return msg('writeStoreFailed', { reason: safeErrorText(error) })
  }
  Object.assign(settings, readSettings(merged))
  // 语言可能就在这次保存里改了：Host 提示语字典跟着设置走。
  setMessagesLang(settings.apiLang)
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
  // 先验证密钥能被解析，免得存进去却签不了名。
  const invalidKey = invalidKeyMessage(next)
  if (invalidKey) return { ok: false, error: invalidKey }
  if (!store?.path) return { ok: false, error: msg('noStoreDir') }
  // 只写 dsh-qweather-userprofile.yml，并原地热更新运行中的设置（无需重启插件）。
  const rewire = Object.keys(next).some((field) => CREDENTIAL_FIELDS.includes(field))
  const error = commitStore(state, settings, store, next, rewire)
  return error ? { ok: false, error } : { ok: true, saved: Object.keys(next), store: 'file' }
}

/**
 * 一键生成 Ed25519 密钥对：PEM 文件写到设置文件同目录，PEM 全文直接导入设置。
 * 配置文件里已有密钥（或目标文件已存在）时先返回 needsConfirm，不改动任何东西。
 * filesOnly=true 时不碰配置，只在同目录生成新 PEM；默认文件名被占用时自动加序号，
 * 避免覆盖可能仍在使用的旧文件。
 * 用 Node 的 ed25519 + PKCS#8/SPKI PEM，与官方文档的 OpenSSL 产物等价。
 */
async function generateKeyPair(overwrite, hooks = {}, filesOnly = false) {
  const { state, settings, store } = hooks
  if (!store?.path) return { ok: false, error: msg('noStoreDir') }
  const dir = dirname(store.path)

  if (!filesOnly) {
    const fileState = readStore(store.path)
    if (fileState.error) return { ok: false, error: fileState.error }
    const data = fileState.data ?? {}
    const hasStoredPair = Boolean(
      data.privateKey || data.privateKeyPath || data.privateKeyName || data.publicKey || data.publicKeyName,
    )
    const filesExist = existsSync(joinPath(dir, GENERATED_PRIVATE_FILE)) || existsSync(joinPath(dir, GENERATED_PUBLIC_FILE))
    if ((hasStoredPair || filesExist) && overwrite !== true) {
      return { ok: false, needsConfirm: true, error: msg('keyOverwriteNeeded') }
    }
  }

  let privateName = GENERATED_PRIVATE_FILE
  let publicName = GENERATED_PUBLIC_FILE
  if (filesOnly) {
    let index = 1
    while (existsSync(joinPath(dir, privateName)) || existsSync(joinPath(dir, publicName))) {
      index += 1
      privateName = `ed25519-private-${index}.pem`
      publicName = `ed25519-public-${index}.pem`
    }
  }
  const privatePath = joinPath(dir, privateName)
  const publicPath = joinPath(dir, publicName)

  let material
  try {
    material = generateKeyPairSync('ed25519', {
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
      publicKeyEncoding: { type: 'spki', format: 'pem' },
    })
  } catch (error) {
    return { ok: false, error: msg('keyGenerateFailed', { reason: safeErrorText(error) }) }
  }

  // 先落文件再写设置：设置里存的是 PEM 全文，文件只是留档与上传公钥用。
  try {
    await writeFile(privatePath, material.privateKey, { encoding: 'utf8', mode: 0o600 })
    await writeFile(publicPath, material.publicKey, { encoding: 'utf8', mode: 0o644 })
    // 覆盖已有文件时 writeFile 的 mode 不会生效，显式收紧私钥权限。
    if (process.platform !== 'win32') chmodSync(privatePath, 0o600)
  } catch (error) {
    return { ok: false, error: msg('keyWriteFailed', { reason: safeErrorText(error) }) }
  }

  // 仅生成模式：配置保持原样，不热更新、不清缓存，只把新文件名与指纹交回界面。
  if (filesOnly) {
    return {
      ok: true,
      filesOnly: true,
      privateKeyName: privateName,
      publicKeyName: publicName,
      publicKeyFingerprint: createHash('sha256').update(material.publicKey.trim()).digest('hex'),
      saved: [],
    }
  }

  const patch = {
    privateKey: material.privateKey,
    privateKeyPath: '',
    privateKeyName: privateName,
    publicKey: material.publicKey,
    publicKeyName: publicName,
  }
  const error = commitStore(state, settings, store, patch, true)
  if (error) return { ok: false, error }
  return {
    ok: true,
    privateKeyName: privateName,
    publicKeyName: publicName,
    publicKeyFingerprint: publicKeyFingerprint(settings),
    saved: Object.keys(patch),
  }
}

/**
 * 在系统文件管理器里打开独立设置文件所在目录。
 * 界面上不再展示设置文件与配套文件的完整路径，改为这个动作：路径不会经界面外泄，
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
  return async (request, response) => {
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
        const key = `summary:${settings.location}:${settings.hourlyHours}:${settings.dailyDays}:${settings.tempUnit}:${settings.iconStyle}:${settings.chipIcon}:${settings.chipPlace}:${settings.chipTemp}:${settings.chipTempMode}:${settings.chipHumidity}:${settings.chipAqi}:${settings.chipAlert}:${settings.chipMaxWidth}:${settings.chipFontSize}:${settings.dayNightDetail}:${override ? `${override.lat},${override.lon}` : ''}`
        // 手动刷新（force=1）只丢弃摘要层缓存，让 updatedAt 重新生成；
        // 各接口自己的缓存仍按 cacheMinutes 生效，不会因点一次按钮就全量打接口。
        if (url.searchParams.get('force') === '1') state.cache.delete(key)
        const summary = await cachedRequest(state, key, settings.cacheMinutes, () =>
          buildSummary(state, settings, override),
        )
        return sendJson(response, 200, summary)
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
        return sendJson(
          response,
          200,
          await locatePlace(state, settings, numberParam(url, 'lat'), numberParam(url, 'lon'), familyParam(url)),
        )
      }
      if (request.method === 'GET' && pathname === '/qweather/update') {
        return sendJson(response, 200, await checkUpdate(state, settings))
      }
      if (request.method === 'GET' && pathname === '/qweather/settings') {
        return sendJson(response, 200, await settingsDetail(state, settings, store))
      }
      if (request.method === 'POST' && pathname === '/qweather/settings') {
        const patch = await readJsonBody(request)
        return sendJson(response, 200, await saveSettings(patch, { state, settings, store }))
      }
      // 导出：返回加密的 .yml 与配套 .key 文本，界面负责保存成两个文件。
      if (request.method === 'POST' && pathname === '/qweather/settings/export') {
        return sendJson(response, 200, await exportSettings({ settings, store, state }))
      }
      // 导入：接收 .yml（与可选的 .key、源文件路径），解密后整体写回并热更新。
      if (request.method === 'POST' && pathname === '/qweather/settings/import') {
        const body = await readJsonBody(request)
        return sendJson(response, 200, await importSettings(body, { state, settings, store }))
      }
      if (request.method === 'POST' && pathname === '/qweather/cache/clear') {
        const cleared = state.cache.size
        state.cache.clear()
        return sendJson(response, 200, { ok: true, cleared })
      }
      if (request.method === 'POST' && pathname === '/qweather/store/open') {
        return sendJson(response, 200, await openStoreDirectory(store))
      }
      if (request.method === 'POST' && pathname === '/qweather/settings/reset') {
        return sendJson(response, 200, await resetSettings({ state, settings, store }))
      }
      // 一键生成 Ed25519 密钥对：写文件 + 直接导入设置；已有密钥时先返回 needsConfirm。
      if (request.method === 'POST' && pathname === '/qweather/keys/generate') {
        const body = await readJsonBody(request)
        return sendJson(response, 200, await generateKeyPair(body.overwrite === true, { state, settings, store }, body.filesOnly === true))
      }
      return sendJson(response, 404, { ok: false, error: msg('unknownRoute') })
    } catch (error) {
      const status = error?.code === 'BODY_TOO_LARGE' || error?.code === 'BAD_BODY' ? 400 : 200
      return sendJson(response, status, {
        ok: false,
        configured: missingSettings(settings).length === 0,
        error: safeErrorText(error),
      })
    }
  }
}
