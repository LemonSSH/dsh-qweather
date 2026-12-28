/**
 * dsh-qweather Host 模块：独立设置存储（dsh-qweather-userprofile.yml，v3）。
 *
 * 用户设置只存于 profile 目录下 .dsh-qweather/ 里的 dsh-qweather-userprofile.yml，
 * 密钥对文件也放在同一目录（固定标准名，正文不记录任何路径）。
 * Profile 的 cordis.patch.yml 行 config 既不被读取，也不被写入：插件不会把
 * 任何设置（含凭据）保存到 cordis.patch.yml。
 *
 * 文件受保护且绑定本机，读不出时只报错、绝不静默重建。
 * 历史版本文件的识别与转换在启动链（legacy.js）里完成，
 * 运行期读到旧版文件一律按非法配置处理。
 */
import { randomBytes, timingSafeEqual } from 'node:crypto'
import { basename, dirname, join as joinPath } from 'node:path'
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { DEFAULTS } from './constants.js'
import { msg } from './texts.js'
import { safeErrorText } from './errors.js'
import { DIGEST_HEX_LEN, decodeLocal, digestHex, encodeLocal, isHexDigest } from './primitives.js'
import { boxOpen, boxSeal } from './wrapcipher.js'
import { credentialAlias, machineTag, newSecret, readSecret, removeSecret, writeSecret } from './keystore.js'

export const STORE_FILENAME = 'dsh-qweather-userprofile.yml'
/** 插件专属配置目录：设置文件与密钥对文件都住在这里（profile 目录的同级子目录）。 */
export const STORE_DIRNAME = '.dsh-qweather'
/** 密钥对的标准文件名：导入与生成都会落到配置目录里的这两个名字，配置正文不再记录路径。 */
export const KEYPAIR_PRIVATE_FILE = 'dsh-qweather-private.pem'
export const KEYPAIR_PUBLIC_FILE = 'dsh-qweather-public.pem'

/** 当前格式版本；低于它的属于历史版本，高于它的一律拒读。 */
export const STORE_VERSION = 3
const LEGACY_VERSIONS = [1, 2]

const VECTOR_BYTES = 12
const TAG_BYTES = 16
const MAX_STORE_FILE_BYTES = 256 * 1024
const MAX_STORE_LINE_CHARS = 4096

/** 不允许进入解析结果的键：防止 __proto__ 之类的键污染对象原型。 */
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype'])

/** v3 文件允许出现的头部键，多余键视为篡改。 */
const ALLOWED_FILE_KEYS = new Set(['v', 'kid', 'chk', 'payload'])

/** 这些字段变更后需要重新签名 / 清缓存，其余字段原地热更新即可。 */
export const CREDENTIAL_FIELDS = [
  'apiHost',
  'projectId',
  'keyId',
  'developerId',
  'publicKeyFingerprint',
  'lang',
  'tokenTtlSeconds',
  'timeoutMs',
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

export const STORE_KEYS = [
  'apiHost',
  'projectId',
  'keyId',
  'developerId',
  'publicKeyFingerprint',
  'location',
  'range',
  'lang',
  'tempUnit',
  'iconStyle',
  'cacheMinutes',
  'refreshMinutes',
  'hourlyHours',
  'dailyDays',
  'historyDays',
  'minutelyDryHours',
  'autoLocate',
  'ipProvider',
  'dayNightDetail',
  'chipIcon',
  'chipPlace',
  'chipTemp',
  'chipTempMode',
  'chipHumidity',
  'chipAqi',
  'chipAlert',
  'chipMaxWidth',
  'chipFontSize',
  'tokenTtlSeconds',
  'timeoutMs',
  'updateUrl',
  'networkMode',
  'proxyType',
  'httpProxy',
  'socks5Proxy',
  'httpProxyUsername',
  'httpProxyPassword',
  'socks5ProxyUsername',
  'socks5ProxyPassword',
  'allowFakeIp',
  'apiGeo',
  'apiWeather',
  'apiWarning',
  'apiAir',
  'apiIndices',
  'apiMinutely',
  'apiHistory',
  'apiAstronomy',
  'apiCyclone',
  'apiOcean',
  'apiSolarRadiation',
]

/** 「重置设置」写回的显式默认值：所有字段回到出厂值，凭据及自定义覆盖（含 updateUrl）清空。 */
export const RESET_VALUES = Object.fromEntries(STORE_KEYS.map((key) => [key, DEFAULTS[key] ?? '']))

const STORE_HEADER = [
  '# dsh-qweather 用户设置（正文，由插件维护）',
  '# 每行一条 `key: value`，字符串用双引号包裹（换行写成 \\n）。',
  '# 界面保存 / 重置都会整体重写这份正文。',
  '',
]

const SEAL_HEADER = [
  '# dsh-qweather 用户设置（受保护文件 · 请勿手工编辑）',
  '# 本文件由插件维护，受保护内容绑定本机与当前系统用户：',
  '# 任何手工改动、从别处拷贝或回填历史版本，插件都会拒绝读取并给出提示。',
  '# 要改设置请走界面「设置」；想看目录里的文件就点「维护 → 打开配置目录」。',
  '# 本文件是设置的唯一来源，设置不会写入 profile 的 cordis.patch.yml。',
  '',
]

/**
 * 定位 profile 目录：优先 Loader 的 profileContext，其次宿主注入的环境变量。
 * 都拿不到时返回 path: null；保存 / 重置 / 导入会直接报错，不写 profile 的 cordis.patch.yml。
 * path 指向配置目录里的现行文件；legacyPath 指向历史版本曾用的 profile 根位置，
 * 仅供启动链做一次性迁移探测。
 */
export function resolveStorePath(ctx) {
  let profile
  try {
    profile = ctx?.get?.('profileContext')
  } catch {
    profile = null
  }
  const env = typeof process !== 'undefined' ? process.env ?? {} : {}
  let dir = null
  let source = null
  if (profile && typeof profile === 'object') {
    for (const key of ['dir', 'directory', 'profileDir', 'path', 'root']) {
      const value = profile[key]
      if (typeof value === 'string' && value.trim()) {
        dir = value.trim()
        source = 'profileContext'
        break
      }
    }
  }
  if (!dir && env.DSH_PROFILE_DIR) {
    dir = String(env.DSH_PROFILE_DIR).trim()
    source = 'env'
  }
  if (!dir && typeof profile === 'string' && profile.trim() && env.DSH_HOME) {
    dir = joinPath(String(env.DSH_HOME), 'profiles', profile.trim())
    source = 'profileContext+env'
  }
  if (!dir) return { path: null, source: 'none', error: null }
  const storeDir = joinPath(dir, STORE_DIRNAME)
  return {
    path: joinPath(storeDir, STORE_FILENAME),
    legacyPath: joinPath(dir, STORE_FILENAME),
    source,
    error: null,
  }
}

/** 配置目录（设置文件与密钥对文件的共同落点）；确保存在后返回。 */
export function ensureStoreDir(storePath) {
  const dir = dirname(storePath)
  mkdirSync(dir, { recursive: true })
  return dir
}

/** 密钥对在配置目录里的标准位置。 */
export function keyPairPaths(storePath) {
  const dir = dirname(storePath)
  return { private: joinPath(dir, KEYPAIR_PRIVATE_FILE), public: joinPath(dir, KEYPAIR_PUBLIC_FILE) }
}

/** 文件里每行一条 `key: value`；字符串用 JSON 双引号风格（合法的 YAML 双引号标量）。 */
export function parseStore(text) {
  const result = Object.create(null)
  for (const rawLine of String(text).split(/\r?\n/)) {
    if (rawLine.length > MAX_STORE_LINE_CHARS) throw new Error(msg('badLine', { line: rawLine.slice(0, 60) }))
    const line = rawLine.trim()
    if (!line || line.startsWith('#')) continue
    const separator = line.indexOf(':')
    if (separator <= 0) throw new Error(msg('badLine', { line: rawLine.trim().slice(0, 60) }))
    const key = line.slice(0, separator).trim()
    // 键名只接受 STORE_KEYS 风格的字母下划线，杜绝原型污染与异常键。
    if (!/^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(key) || FORBIDDEN_KEYS.has(key)) continue
    const valueText = line.slice(separator + 1).trim()
    if (valueText.startsWith('"')) {
      const value = JSON.parse(valueText)
      if (value !== null && typeof value === 'object') throw new Error(msg('badLine', { line: rawLine.trim().slice(0, 60) }))
      result[key] = value
      continue
    }
    if (valueText === 'true') result[key] = true
    else if (valueText === 'false') result[key] = false
    else if (valueText === 'null' || valueText === '') result[key] = ''
    else if (/^-?\d+(\.\d+)?$/.test(valueText)) result[key] = Number(valueText)
    else result[key] = valueText
  }
  return result
}

export function stringifyStore(raw, header = STORE_HEADER) {
  const lines = [...header]
  for (const key of STORE_KEYS) {
    if (!(key in raw)) continue
    const value = raw[key]
    if (value === undefined || value === null) continue
    lines.push(`${key}: ${typeof value === 'string' ? JSON.stringify(value) : String(value)}`)
  }
  return `${lines.join('\n')}\n`
}

export function canonicalHeaders(fields) {
  return Object.keys(fields)
    .filter((key) => key !== 'payload' && key !== 'chk')
    .sort()
    .map((key) => `${key}=${String(fields[key])}`)
    .join(';')
}

function wrapContext(storePath, fields) {
  const tag = machineTag()
  return [
    `qweather-store|v${STORE_VERSION}`,
    tag.hash,
    tag.user,
    basename(dirname(storePath)),
    basename(storePath),
    canonicalHeaders(fields),
  ].join('|')
}

const OPEN_FAILURE = /unable to authenticate|Unsupported state|bad decrypt|mac check|invalid key length|digital envelope|^error:|vault-/i

export function failureText(error, key, params) {
  const detail = String(error?.message ?? error)
  return OPEN_FAILURE.test(detail) ? msg(key, params) : safeErrorText(detail)
}

/** 包装凭据异常时保留机器可读 code，供上层区分工具缺失与后端不可用。 */
function keystoreFailure(error, key) {
  const wrapped = new Error(msg(key, { reason: safeErrorText(error) }))
  wrapped.code = error?.code ?? 'KEYSTORE_UNAVAILABLE'
  return wrapped
}

function protectStore(plain, key, storePath, alias) {
  const encoded = encodeLocal(Buffer.from(plain, 'utf8'))
  const fields = { v: STORE_VERSION, kid: alias }
  const vector = randomBytes(VECTOR_BYTES)
  const { body, tag } = boxSeal(key, vector, Buffer.from(wrapContext(storePath, fields), 'utf8'), Buffer.from(encoded, 'utf8'))
  const sealed = Buffer.concat([vector, body, tag])
  const payload = encodeLocal(sealed)
  const chk = digestHex(Buffer.from(`${canonicalHeaders(fields)}\u0000${payload}`, 'utf8'))
  const lines = [
    ...SEAL_HEADER,
    `v: ${STORE_VERSION}`,
    `kid: ${JSON.stringify(alias)}`,
    `chk: ${JSON.stringify(chk)}`,
    `payload: ${JSON.stringify(payload)}`,
  ]
  return `${lines.join('\n')}\n`
}

function splitSealed(body) {
  if (body.length < VECTOR_BYTES + TAG_BYTES + 1) throw new Error(msg('formatInvalid'))
  return [body.subarray(0, VECTOR_BYTES), body.subarray(body.length - TAG_BYTES), body.subarray(VECTOR_BYTES, body.length - TAG_BYTES)]
}

function sameDigest(left, right) {
  const a = Buffer.from(left, 'utf8')
  const b = Buffer.from(right, 'utf8')
  return a.length === DIGEST_HEX_LEN && b.length === DIGEST_HEX_LEN && timingSafeEqual(a, b)
}

function unprotectStore(fields, key, storePath) {
  const alias = credentialAlias(storePath)
  const body = decodeLocal(fields.payload)
  if (!body) throw new Error(msg('formatInvalid'))
  // 先验证完整性再看本机绑定标识：被改动的 kid 应报“内容被篡改”，
  // 而不是把用户引向会删除配置的“重置本机凭据”入口。
  if (!isHexDigest(fields.chk) || !sameDigest(String(fields.chk), digestHex(Buffer.from(`${canonicalHeaders(fields)}\u0000${fields.payload}`, 'utf8')))) {
    throw new Error(msg('storeTampered'))
  }
  if (String(fields.kid ?? '') !== alias) {
    const reset = new Error(msg('storeKeyResetNeeded'))
    reset.needsKeyReset = true
    throw reset
  }
  const [vector, tag, sealed] = splitSealed(body)
  const encoded = boxOpen(key, vector, Buffer.from(wrapContext(storePath, fields), 'utf8'), sealed, tag).toString('utf8')
  const plain = decodeLocal(encoded)
  if (!plain) throw new Error(msg('formatInvalid'))
  return plain.toString('utf8')
}

export function readStore(path) {
  let text
  try {
    text = readFileSync(path, 'utf8')
  } catch (error) {
    if (error?.code === 'ENOENT') return { exists: false, data: null, encrypted: false, error: null, needsKeyReset: false }
    return { exists: false, data: null, encrypted: false, error: msg('storeReadFailed', { reason: safeErrorText(error) }), needsKeyReset: false }
  }
  if (Buffer.byteLength(text, 'utf8') > MAX_STORE_FILE_BYTES) {
    return { exists: true, data: null, encrypted: false, error: msg('formatInvalid'), needsKeyReset: false }
  }
  let parsed
  try {
    parsed = parseStore(text)
  } catch (error) {
    return {
      exists: true,
      data: null,
      encrypted: false,
      error: msg('storeParseFailed', { reason: safeErrorText(error), file: STORE_FILENAME }),
      needsKeyReset: false,
    }
  }
  const fields = parsed && typeof parsed === 'object' ? parsed : {}
  const version = Number(fields.v)
  const hasBody = typeof fields.payload === 'string'
  if (!hasBody) {
    // 无正文块：旧版导出或不可识别输入，运行期一律判非法配置（历史版本迁移只在启动链）。
    const looksLegacy = LEGACY_VERSIONS.includes(version) || typeof fields.exportedBy === 'string' || typeof fields.sha256 === 'string'
    return { exists: true, data: null, encrypted: false, error: msg(looksLegacy ? 'storeLegacyFile' : 'formatInvalid'), needsKeyReset: false }
  }
  if (version > STORE_VERSION) {
    return {
      exists: true,
      data: null,
      encrypted: true,
      error: msg('formatVersion', { version: String(fields.v), current: String(STORE_VERSION) }),
      needsKeyReset: false,
    }
  }
  if (version < STORE_VERSION || typeof fields.kid !== 'string' || typeof fields.chk !== 'string') {
    return { exists: true, data: null, encrypted: true, error: msg('storeLegacyFile'), needsKeyReset: false }
  }
  for (const key of Object.keys(fields)) {
    if (!ALLOWED_FILE_KEYS.has(key)) {
      return { exists: true, data: null, encrypted: true, error: msg('storeTampered'), needsKeyReset: false }
    }
  }
  let key = null
  try {
    key = readSecret(credentialAlias(path))
  } catch (error) {
    // 凭据存储后端不可用与“条目被清理”是两回事：前者不能引导用户重置并删除配置。
    return {
      exists: true,
      data: null,
      encrypted: true,
      error: keystoreFailure(error, 'keystoreReadFailed').message,
      needsKeyReset: false,
    }
  }
  if (!key) {
    return { exists: true, data: null, encrypted: true, error: msg('storeKeyResetNeeded'), needsKeyReset: true }
  }
  try {
    return { exists: true, data: parseStore(unprotectStore(fields, key, path)), encrypted: true, error: null, needsKeyReset: false }
  } catch (error) {
    if (error?.needsKeyReset) {
      return { exists: true, data: null, encrypted: true, error: msg('storeKeyResetNeeded'), needsKeyReset: true }
    }
    return { exists: true, data: null, encrypted: true, error: failureText(error, 'storeUnreadable'), needsKeyReset: false }
  }
}

export function writeStore(path, raw) {
  const plain = stringifyStore(raw)
  const alias = credentialAlias(path)
  let key = null
  try {
    key = readSecret(alias)
  } catch (error) {
    throw keystoreFailure(error, 'keystoreUnavailable')
  }
  let created = false
  if (!key) {
    key = newSecret()
    try {
      writeSecret(alias, key)
      created = true
    } catch (error) {
      throw keystoreFailure(error, 'keystoreUnavailable')
    }
  }
  let text
  try {
    text = protectStore(plain, key, path, alias)
    if (Buffer.byteLength(text, 'utf8') > MAX_STORE_FILE_BYTES) {
      throw new Error(msg('storeTooLarge'))
    }
  } catch (error) {
    if (created) {
      try {
        removeSecret(alias)
      } catch {
      }
    }
    throw error
  }
  // 凭据就绪后才创建配置目录：后端不可用时不在 profile 下留下空目录。
  try {
    ensureStoreDir(path)
  } catch (error) {
    if (created) {
      try {
        removeSecret(alias)
      } catch {
      }
    }
    throw new Error(msg('storeWriteFailed', { reason: safeErrorText(error) }))
  }
  // 半截文件等于读不出来等于设置全丢，所以先写临时文件再 rename 覆盖。
  const tmp = `${path}.tmp`
  try {
    writeFileSync(tmp, text, { encoding: 'utf8', mode: 0o600 })
    if (process.platform !== 'win32') {
      try {
        chmodSync(tmp, 0o600)
      } catch {
      }
    }
    renameSync(tmp, path)
  } catch (error) {
    try {
      if (existsSync(tmp)) unlinkSync(tmp)
    } catch {
    }
    if (created) {
      // 回收本次新建的条目，保证不落单。
      try {
        removeSecret(alias)
      } catch {
      }
    }
    throw new Error(msg('storeWriteFailed', { reason: safeErrorText(error) }))
  }
}

/**
 * 凭据重置（用户在界面确认后调用）：清除本机凭据并恢复出厂配置。
 * 读取失败本身绝不触发。
 */
export function resetCredentials(path) {
  const alias = credentialAlias(path)
  try {
    removeSecret(alias)
  } catch {
  }
  writeStore(path, { ...RESET_VALUES })
}
