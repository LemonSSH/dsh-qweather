/**
 * dsh-qweather Host 模块：独立设置存储（dsh-qweather-userprofile.yml）。
 *
 * 用户设置只存于 profile 目录里的 dsh-qweather-userprofile.yml。
 * Profile 的 cordis.patch.yml 行 config 既不被读取，也不被写入：插件不会把
 * 任何设置（含凭据）保存到 cordis.patch.yml。
 *
 * 正文受保护：目的是**防止设置被随意改掉**——手工编辑、跨 profile 拷贝、
 * 复制旧文件回填都会在读取时被拒绝。读写只在 `readStore` / `writeStore` 这一处收口，
 * 保护细节属于内部实现，不在文件、界面或文档里描述。
 * 读取失败只报错，绝不改写文件；早先的无保护文件仍可读，下一次保存自动升级。
 */
import { randomBytes, createCipheriv, createDecipheriv } from 'node:crypto'
import { basename, dirname, join as joinPath } from 'node:path'
import { chmodSync, existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { DEFAULTS } from './constants.js'
import { msg } from './texts.js'
import { safeErrorText } from './errors.js'

export const STORE_FILENAME = 'dsh-qweather-userprofile.yml'
/** 与设置文件同目录的配套文件名（内容与格式属于内部实现）。 */
export const KEY_FILENAME = 'dsh-qweather-userprofile.key'

/** 文件格式版本；改动内部格式或绑定上下文时 +1，旧文件会明确报「版本不支持」。 */
const FORMAT_VERSION = 1
/** Node 的算法标识，仅在本文件内出现；正文与文档都不描述它。 */
const CIPHER = 'aes-256-gcm'
const VECTOR_BYTES = 12
const KEY_BYTES = 32
const TAG_BYTES = 16
const BASE64_KEY = /^[A-Za-z0-9+/]{43}=$/
/** 不允许进入解析结果的键：防止 __proto__ 之类的键污染对象原型。 */
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype'])

/**
 * 导出文件的绑定上下文：不含目录名（只跟随格式版本），所以同一份导出可以在
 * 任何机器、任何 profile 导入；导入时会用目标设置文件的上下文重新保护。
 */
const EXPORT_CONTEXT = `qweather-store|export|v${FORMAT_VERSION}`

/** 导出文件的外层说明：告诉用户两个文件要一起保存，以及怎么导入。 */
const EXPORT_HEADER = [
  '# dsh-qweather 设置导出文件（受保护 · 供导入使用）',
  '# 请与同名的 .key 文件一起保存：在「设置 → 维护 → 导入设置」中同时选择这两个文件即可恢复。',
  '# 文件内容已加密，请勿手工编辑。',
  '',
]

/** 这些字段变更后需要重新签名 / 清缓存，其余字段原地热更新即可。 */
export const CREDENTIAL_FIELDS = [
  'apiHost',
  'projectId',
  'keyId',
  'developerId',
  'privateKey',
  'privateKeyPath',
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

/** 「重置设置」写回的显式默认值：凭据清空，其余回到出厂。 */
export const RESET_VALUES = {
  apiHost: '',
  projectId: '',
  keyId: '',
  developerId: '',
  privateKey: '',
  privateKeyPath: '',
  privateKeyName: '',
  publicKey: '',
  publicKeyName: '',
  location: '',
  range: '',
  lang: DEFAULTS.lang,
  tempUnit: DEFAULTS.tempUnit,
  iconStyle: DEFAULTS.iconStyle,
  cacheMinutes: DEFAULTS.cacheMinutes,
  refreshMinutes: DEFAULTS.refreshMinutes,
  hourlyHours: DEFAULTS.hourlyHours,
  dailyDays: DEFAULTS.dailyDays,
  autoLocate: DEFAULTS.autoLocate,
  ipProvider: DEFAULTS.ipProvider,
  dayNightDetail: DEFAULTS.dayNightDetail,
  chipIcon: DEFAULTS.chipIcon,
  chipPlace: DEFAULTS.chipPlace,
  chipTemp: DEFAULTS.chipTemp,
  chipTempMode: DEFAULTS.chipTempMode,
  chipHumidity: DEFAULTS.chipHumidity,
  chipAqi: DEFAULTS.chipAqi,
  chipAlert: DEFAULTS.chipAlert,
  chipMaxWidth: DEFAULTS.chipMaxWidth,
  chipFontSize: DEFAULTS.chipFontSize,
  networkMode: DEFAULTS.networkMode,
  proxyType: DEFAULTS.proxyType,
  httpProxy: DEFAULTS.httpProxy,
  socks5Proxy: DEFAULTS.socks5Proxy,
  httpProxyUsername: DEFAULTS.httpProxyUsername,
  httpProxyPassword: DEFAULTS.httpProxyPassword,
  socks5ProxyUsername: DEFAULTS.socks5ProxyUsername,
  socks5ProxyPassword: DEFAULTS.socks5ProxyPassword,
  allowFakeIp: DEFAULTS.allowFakeIp,
}

export const STORE_KEYS = [
  'apiHost',
  'projectId',
  'keyId',
  'developerId',
  'privateKey',
  'privateKeyPath',
  'privateKeyName',
  'publicKey',
  'publicKeyName',
  'location',
  'range',
  'lang',
  'tempUnit',
  'iconStyle',
  'cacheMinutes',
  'refreshMinutes',
  'hourlyHours',
  'dailyDays',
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
]

/** 受保护正文的表头（只有插件解开后才会看到这几行）。 */
const STORE_HEADER = [
  '# dsh-qweather 用户设置（正文，由插件维护）',
  '# 每行一条 `key: value`，字符串用双引号包裹（换行写成 \\n）。',
  '# 界面保存 / 重置都会整体重写这份正文。',
  '',
]

/** 文件外层说明：先讲清「别手改」，再给正确的改法。 */
const SEAL_HEADER = [
  '# dsh-qweather 用户设置（受保护文件 · 请勿手工编辑）',
  '# 本文件由插件维护：任何手工改动、从别处拷贝或回填旧版本，插件都会拒绝读取并给出提示。',
  '# 要改设置请走界面「设置」；想看目录里的文件就点「维护 → 打开配置目录」。',
  '# 本文件是设置的唯一来源，设置不会写入 profile 的 cordis.patch.yml。',
  '',
]

/**
 * 定位 profile 目录：优先 Loader 的 profileContext，其次宿主注入的环境变量。
 * 都拿不到时返回 path: null；保存 / 重置 / 导入会直接报错，不写 profile 的 cordis.patch.yml。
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
  return {
    path: joinPath(dir, STORE_FILENAME),
    source,
    error: null,
  }
}

/** 文件里每行一条 `key: value`；字符串用 JSON 双引号风格（合法的 YAML 双引号标量）。 */
function parseStore(text) {
  const result = Object.create(null)
  for (const rawLine of String(text).split(/\r?\n/)) {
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

function stringifyStore(raw) {
  const lines = [...STORE_HEADER]
  for (const key of STORE_KEYS) {
    if (!(key in raw)) continue
    const value = raw[key]
    if (value === undefined || value === null) continue
    lines.push(`${key}: ${typeof value === 'string' ? JSON.stringify(value) : String(value)}`)
  }
  return `${lines.join('\n')}\n`
}

/** 配套文件路径：与设置文件同目录，靠约定而不是参数传递。 */
export function resolveKeyPath(storePath) {
  return joinPath(dirname(storePath), KEY_FILENAME)
}

/**
 * 绑定上下文 = 用途 | 格式版本 | 文件名 | 所在目录名。
 * 用目录名而不是绝对路径：整个 .dsh 搬家后仍可用，
 * 但把文件从一个 profile 拷进另一个（desktop ↔ web）会直接被拒绝读取。
 */
function bindContext(storePath) {
  return `qweather-store|v${FORMAT_VERSION}|${basename(storePath)}|${basename(dirname(storePath))}`
}

/**
 * 某个设置文件路径对应的绑定上下文（供导入尝试「profile 里现成的设置文件」）。
 * 导出文件走固定的 EXPORT_CONTEXT，不依赖路径。
 */
export { bindContext as storeContext }

/** 解析配套文件内容：必须是固定长度的 base64，否则给出可读提示。 */
function parseGuardKey(text) {
  const value = String(text ?? '').trim()
  if (!BASE64_KEY.test(value)) throw new Error(msg('keyBadFormat', { file: KEY_FILENAME }))
  const raw = Buffer.from(value, 'base64')
  if (raw.length !== KEY_BYTES) throw new Error(msg('keyBadFormat', { file: KEY_FILENAME }))
  return raw
}

/** 受保护文件必有 payload 行（旧版是 iv/tag/data 三行）；都没有就按无保护文件处理。 */
function isProtected(parsed) {
  if (!parsed || typeof parsed !== 'object') return false
  if (typeof parsed.payload === 'string') return true
  return typeof parsed.data === 'string' && typeof parsed.iv === 'string' && typeof parsed.tag === 'string'
}

/** 读出配套文件。只有写路径会传 `create=true`，所以挂载与只读都不会生成文件。 */
function loadGuardKey(keyPath, create) {
  if (existsSync(keyPath)) {
    // 历史文件可能是宽松权限创建的，读取时收紧到仅所有者可读写。
    if (process.platform !== 'win32') {
      try {
        chmodSync(keyPath, 0o600)
      } catch {
        // 文件系统不支持时按原权限继续使用，不阻断读取。
      }
    }
    return parseGuardKey(readFileSync(keyPath, 'utf8'))
  }
  if (!create) return null
  const key = randomBytes(KEY_BYTES)
  writeFileSync(keyPath, `${key.toString('base64')}\n`, { encoding: 'utf8', mode: 0o600 })
  return key
}

/** 保护正文：全部收进单一 `payload` 行，字段本身不说明格式。 */
function protectStore(plainText, key, context, header = SEAL_HEADER) {
  const vector = randomBytes(VECTOR_BYTES)
  const cipher = createCipheriv(CIPHER, key, vector)
  cipher.setAAD(Buffer.from(context, 'utf8'))
  // 正文先做一次编码转换再进管线（纯 ASCII、长度稳定）。
  // update 的第二个参数是「输入编码」：这里必须写 'utf8'，写成编码名会把上一步的结果又解回原字节。
  const body = Buffer.from(Buffer.from(plainText, 'utf8').toString('base64'), 'utf8')
  const payload = Buffer.concat([vector, cipher.update(body), cipher.final(), cipher.getAuthTag()]).toString('base64')
  const lines = [...header, `v: ${FORMAT_VERSION}`, `payload: ${JSON.stringify(payload)}`]
  return `${lines.join('\n')}\n`
}

/** 新版 payload 与旧版 iv/tag/data 拆成同样三段；长度不对直接判定内容不完整。 */
function readParts(fields) {
  if (typeof fields.payload === 'string') {
    const raw = Buffer.from(fields.payload, 'base64')
    if (raw.length < VECTOR_BYTES + TAG_BYTES + 1) throw new Error(msg('formatInvalid'))
    return [raw.subarray(0, VECTOR_BYTES), raw.subarray(raw.length - TAG_BYTES), raw.subarray(VECTOR_BYTES, raw.length - TAG_BYTES)]
  }
  const vector = Buffer.from(String(fields.iv), 'base64')
  const tag = Buffer.from(String(fields.tag), 'base64')
  if (vector.length !== VECTOR_BYTES || tag.length !== TAG_BYTES) throw new Error(msg('formatInvalid'))
  return [vector, tag, Buffer.from(String(fields.data), 'base64')]
}

/** 还原正文；任何不一致都抛错，由 readStore 变成可读提示。 */
function unprotectStore(fields, key, context) {
  if (Number(fields.v) !== FORMAT_VERSION) throw new Error(msg('formatVersion', { version: String(fields.v), current: FORMAT_VERSION }))
  const [vector, tag, body] = readParts(fields)
  const decipher = createDecipheriv(CIPHER, key, vector)
  decipher.setAAD(Buffer.from(context, 'utf8'))
  decipher.setAuthTag(tag)
  const encoded = Buffer.concat([decipher.update(body), decipher.final()])
  return Buffer.from(encoded.toString('utf8'), 'base64').toString('utf8')
}

/**
 * 读取设置文件。返回 `{ exists, data, encrypted, error }`：
 * 受保护文件读不出来时只报错，绝不改写或清空原文件；无保护的旧文件照常返回
 * （`encrypted: false`），下一次保存自动升级。
 */
export function readStore(path) {
  let text
  try {
    text = readFileSync(path, 'utf8')
  } catch (error) {
    if (error?.code === 'ENOENT') return { exists: false, data: null, encrypted: false, error: null }
    return { exists: false, data: null, encrypted: false, error: msg('storeReadFailed', { reason: safeErrorText(error) }) }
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
    }
  }
  const fields = parsed && typeof parsed === 'object' ? parsed : {}
  if (!isProtected(fields)) return { exists: true, data: fields, encrypted: false, error: null }
  try {
    const key = loadGuardKey(resolveKeyPath(path), false)
    if (!key) {
      return { exists: true, data: null, encrypted: true, error: msg('storeKeyMissing', { file: KEY_FILENAME }) }
    }
    return { exists: true, data: parseStore(unprotectStore(fields, key, bindContext(path))), encrypted: true, error: null }
  } catch (error) {
    return { exists: true, data: null, encrypted: true, error: failureText(error, 'storeUnreadable') }
  }
}

/**
 * 底层管线抛出的错误（校验不通过、长度不对一类）不适合直接上屏：
 * 换成一句中性的「读不出来」；其余错误本身就是可操作提示，原样透传。
 */
const DECRYPT_FAILURE = /unable to authenticate|Unsupported state|bad decrypt|mac check|invalid key length|digital envelope|^error:/i

/** 认证类错误换成统一提示，格式类错误原样透传。 */
function failureText(error, key, params) {
  const detail = String(error?.message ?? error)
  return DECRYPT_FAILURE.test(detail) ? msg(key, params) : safeErrorText(detail)
}

/** 保护写入：整理正文 → 加保护 → 原子替换。配套文件缺失时在此自动生成。 */
export function writeStore(path, raw) {
  const plain = stringifyStore(raw)
  const key = loadGuardKey(resolveKeyPath(path), true)
  const text = protectStore(plain, key, bindContext(path))
  // 半截文件等于读不出来等于设置全丢，所以先写临时文件再 rename 覆盖。
  const tmp = `${path}.tmp`
  writeFileSync(tmp, text, { encoding: 'utf8', mode: 0o600 })
  renameSync(tmp, path)
}

/**
 * 生成一份可导入的设置文件对（.yml + .key）。
 * 用一次性的随机密钥和固定的导出上下文重新保护，因此不依赖来源目录，
 * 也不暴露当前 profile 的配套文件；导入端会再用目标 profile 的密钥写回。
 */
export function exportStore(raw) {
  const key = randomBytes(KEY_BYTES)
  return {
    yml: protectStore(stringifyStore(raw), key, EXPORT_CONTEXT, EXPORT_HEADER),
    key: `${key.toString('base64')}\n`,
  }
}

/**
 * 解开一份导入的设置文件。依次尝试：
 *   1. 导出文件的固定上下文（本插件导出的文件）；
 *   2. 调用方给的上下文（源文件路径、目标 profile 路径）。
 * 无保护的旧设置文件不配套 .key 也能读；受保护却缺配套文件时给出可操作提示。
 * 返回 `{ data, encrypted, error }`，失败时 data 为 null 且不改动任何文件。
 */
export function importStore(ymlText, keyText, contexts = []) {
  let parsed
  try {
    parsed = parseStore(ymlText)
  } catch (error) {
    return {
      data: null,
      encrypted: false,
      error: msg('importParseFailed', { reason: safeErrorText(error) }),
    }
  }
  const fields = parsed && typeof parsed === 'object' ? parsed : {}
  if (!isProtected(fields)) return { data: fields, encrypted: false, error: null }
  if (!String(keyText ?? '').trim()) {
    return { data: null, encrypted: true, error: msg('importKeyMissing', { file: KEY_FILENAME }) }
  }
  let key
  try {
    key = parseGuardKey(keyText)
  } catch (error) {
    return { data: null, encrypted: true, error: safeErrorText(error) }
  }
  const candidates = [EXPORT_CONTEXT, ...contexts].filter(
    (context, index, list) => typeof context === 'string' && context && list.indexOf(context) === index,
  )
  let lastError = null
  for (const context of candidates) {
    try {
      return { data: parseStore(unprotectStore(fields, key, context)), encrypted: true, error: null }
    } catch (error) {
      // 上下文不匹配就换下一个；全部失败时按错误类型给统一提示或原样透传。
      lastError = error
    }
  }
  return { data: null, encrypted: true, error: failureText(lastError, 'importUnreadable', { file: KEY_FILENAME }) }
}
