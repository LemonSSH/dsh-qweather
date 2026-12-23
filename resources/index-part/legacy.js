/**
 * dsh-qweather Host 模块：历史版本设置的识别与转换（仅启动链使用）。
 *
 * 自动转换只作用于插件自身定位的本地配置文件，进程内只执行一次，
 * 不接受外部传入的其他路径；任何一项可信条件不满足即判非法配置：
 * 不转换、不覆写、不按明文读取。「解析得出来」不等于「可信」。
 *
 * 转换动作：私钥文件（若有）落到配置目录的标准文件、新格式不留位置字段，
 * 写回后作废旧凭据文件与目录标识文件，并通知上层清空签名缓存。
 */
import { createPrivateKey, createPublicKey, createDecipheriv } from 'node:crypto'
import { copyFileSync, existsSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { basename, dirname, join as joinPath } from 'node:path'
import { SEAL_ALGO, decodeLocal, digestHex } from './primitives.js'
import { KEYPAIR_PRIVATE_FILE, KEYPAIR_PUBLIC_FILE, STORE_DIRNAME, STORE_FILENAME, ensureStoreDir, parseStore, readStore, writeStore } from './store.js'
import { msg } from './texts.js'
import { safeErrorText } from './errors.js'

export const LEGACY_KEY_FILENAME = 'dsh-qweather-userprofile.key'
export const LEGACY_ID_FILE = '.qweather-profile-id'

const LEGACY_FORMAT_VERSION = 1
const LEGACY_PROFILE_VERSION = 2
const LEGACY_VECTOR_BYTES = 12
const LEGACY_TAG_BYTES = 16
const LEGACY_MAX_FILE_BYTES = 256 * 1024
const LEGACY_KEY_SHAPE = /^[A-Za-z0-9+/]{43}=$/
const LEGACY_ID_SHAPE = /^[A-Za-z0-9]{32}$/
const LEGACY_BOUND = new Set(['payload', 'data', 'iv', 'tag'])

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype'])

export function resolveLegacyKeyPath(storePath) {
  return joinPath(dirname(storePath), LEGACY_KEY_FILENAME)
}

export function resolveLegacyIdPath(storePath) {
  return joinPath(dirname(storePath), LEGACY_ID_FILE)
}

function legacyContextV1(storePath) {
  return `qweather-store|v${LEGACY_FORMAT_VERSION}|${basename(storePath)}|${basename(dirname(storePath))}`
}

function legacyHeaderAad(fields) {
  return Object.keys(fields)
    .filter((key) => !LEGACY_BOUND.has(key))
    .sort()
    .map((key) => `${key}=${fields[key]}`)
    .join(';')
}

function legacyContextV2(storePath, profileId, fields) {
  return `qweather-store|v${LEGACY_PROFILE_VERSION}|${profileId}|${basename(storePath)}|${legacyHeaderAad(fields)}`
}

function legacyUnprotect(fields, key, context) {
  const source = typeof fields.payload === 'string' ? fields.payload : null
  let sealed = null
  if (source) {
    sealed = decodeLocal(source)
    if (!sealed || sealed.length < LEGACY_VECTOR_BYTES + LEGACY_TAG_BYTES + 1) throw new Error(msg('formatInvalid'))
    return decodeLegacyBody(sealed.subarray(0, LEGACY_VECTOR_BYTES), sealed.subarray(LEGACY_VECTOR_BYTES, sealed.length - LEGACY_TAG_BYTES), sealed.subarray(sealed.length - LEGACY_TAG_BYTES), key, context)
  }
  if (typeof fields.data !== 'string' || typeof fields.iv !== 'string' || typeof fields.tag !== 'string') throw new Error(msg('formatInvalid'))
  const vector = decodeLocal(fields.iv)
  const tag = decodeLocal(fields.tag)
  const body = decodeLocal(fields.data)
  if (!vector || !tag || !body || vector.length !== LEGACY_VECTOR_BYTES || tag.length !== LEGACY_TAG_BYTES) throw new Error(msg('formatInvalid'))
  return decodeLegacyBody(vector, body, tag, key, context)
}

function decodeLegacyBody(vector, body, tag, key, context) {
  const latter = createDecipheriv(SEAL_ALGO, key, vector)
  latter.setAAD(Buffer.from(context, 'utf8'))
  latter.setAuthTag(tag)
  const encoded = Buffer.concat([latter.update(body), latter.final()]).toString('utf8')
  const plain = decodeLocal(encoded)
  if (!plain) throw new Error(msg('formatInvalid'))
  return plain.toString('utf8')
}

/**
 * 可信判定。全部条件满足才返回 trusted；否则给出 invalid，调用方不得写盘。
 * @returns {{ status: 'none'|'trusted'|'invalid', data?: object, fields?: object, error?: string }}
 */
export function inspectLegacy(storePath) {
  let text
  try {
    text = readFileSync(storePath, 'utf8')
  } catch (error) {
    if (error?.code === 'ENOENT') return { status: 'none' }
    return { status: 'invalid', error: msg('formatInvalid') }
  }
  if (Buffer.byteLength(text, 'utf8') > LEGACY_MAX_FILE_BYTES) return { status: 'invalid', error: msg('formatInvalid') }
  let fields
  try {
    fields = parseStore(text)
  } catch {
    return { status: 'invalid', error: msg('formatInvalid') }
  }
  const version = Number(fields.v)
  if (!Number.isInteger(version) || version > LEGACY_PROFILE_VERSION) return { status: 'none' }
  if (version < LEGACY_FORMAT_VERSION) return { status: 'invalid', error: msg('formatInvalid') }
  if (typeof fields.payload !== 'string' && typeof fields.data !== 'string') return { status: 'none' }
  // 旧版导出文件：直接排除在可信之外。
  for (const marker of ['exportedBy', 'sha256', 'chk']) {
    if (marker in fields) return { status: 'invalid', error: msg('storeLegacyFile') }
  }
  const keyPath = resolveLegacyKeyPath(storePath)
  if (!existsSync(keyPath)) return { status: 'invalid', error: msg('storeLegacyFile') }
  let keyText = ''
  try {
    keyText = readFileSync(keyPath, 'utf8').trim()
  } catch {
    return { status: 'invalid', error: msg('storeLegacyFile') }
  }
  if (!LEGACY_KEY_SHAPE.test(keyText)) return { status: 'invalid', error: msg('storeLegacyFile') }
  const key = decodeLocal(keyText)
  if (!key || key.length !== 32) return { status: 'invalid', error: msg('storeLegacyFile') }
  let context
  if (version === LEGACY_PROFILE_VERSION) {
    const idPath = resolveLegacyIdPath(storePath)
    if (!existsSync(idPath)) return { status: 'invalid', error: msg('storeLegacyFile') }
    let profileId = ''
    try {
      profileId = readFileSync(idPath, 'utf8').trim()
    } catch {
      return { status: 'invalid', error: msg('storeLegacyFile') }
    }
    if (!LEGACY_ID_SHAPE.test(profileId)) return { status: 'invalid', error: msg('storeLegacyFile') }
    context = legacyContextV2(storePath, profileId, fields)
  } else {
    context = legacyContextV1(storePath)
  }
  try {
    const plain = legacyUnprotect(fields, key, context)
    const data = parseStore(plain)
    for (const marker of ['exportedBy', 'sha256', 'chk', 'payload']) {
      if (marker in data) return { status: 'invalid', error: msg('storeLegacyFile') }
    }
    for (const key of Object.keys(data)) {
      if (FORBIDDEN_KEYS.has(key)) return { status: 'invalid', error: msg('formatInvalid') }
    }
    return { status: 'trusted', data, fields }
  } catch {
    return { status: 'invalid', error: msg('storeLegacyFile') }
  }
}

/**
 * 密钥落成配置目录内的标准文件名。同名文件已存在时保持原样不覆盖——
 * 与新配置指纹是否相配，由加载时的密钥状态检查如实暴露，迁移不猜。
 */
function placePem(dir, name, contents) {
  const full = joinPath(dir, name)
  try {
    if (!existsSync(full)) writeFileSync(full, contents, { encoding: 'utf8', mode: 0o600 })
  } catch { /* 单个落盘失败不中断迁移：缺的文件之后可以走导入通道补 */ }
  return full
}

/** 新格式不记录密钥位置：历史位置与名字字段在落盘前一律剥除。 */
function stripKeyLocationFields(raw) {
  delete raw.privateKeyPath
  delete raw.privateKeyName
  delete raw.publicKeyPath
  delete raw.publicKeyName
  return raw
}

/** 沿历史位置线索找回旧密钥文件，复制成新目录里的标准名。 */
function relocatePem(candidates, dir, name) {
  const target = joinPath(dir, name)
  if (existsSync(target)) return
  for (const candidate of candidates) {
    try {
      if (typeof candidate === 'string' && candidate && existsSync(candidate)) {
        copyFileSync(candidate, target)
        return
      }
    } catch { /* 继续找下一个线索 */ }
  }
}

function fingerprintOfPublicKey(publicPem) {
  const pub = createPublicKey(publicPem)
  return digestHex(pub.export({ type: 'spki', format: 'der' }))
}

/** 以目录内最终生效的公钥（或私钥）实算指纹；都拿不到时沿用旧声明。 */
function resolveFingerprint(dir, raw) {
  try {
    const publicFile = joinPath(dir, KEYPAIR_PUBLIC_FILE)
    if (existsSync(publicFile)) return fingerprintOfPublicKey(readFileSync(publicFile, 'utf8'))
    const privateFile = joinPath(dir, KEYPAIR_PRIVATE_FILE)
    if (existsSync(privateFile)) return fingerprintOfPublicKey(createPublicKey(createPrivateKey(readFileSync(privateFile, 'utf8'))))
  } catch { /* 文件损坏：保持旧文件里的声明，由读取链拒绝 */ }
  return typeof raw.publicKeyFingerprint === 'string' ? raw.publicKeyFingerprint.trim().toLowerCase() : ''
}

/**
 * 启动链一次性迁移。
 * 只处理插件自身定位的两处：新目录内的文件，或上一级旧位置的同名文件。
 * 可信 v1/v2 先转换；否则旧位置若有一代文件则整体搬迁；其余不动一笔。
 * @param {{ onMigrated?: () => void }} hooks 迁移成功后的缓存清理
 */
let startupDone = false
export function migrateAtStartup(storePath, hooks = {}) {
  if (startupDone || !storePath) return { migrated: false, status: startupDone ? 'skipped' : 'none' }
  startupDone = true
  try {
    const source = existsSync(storePath) ? storePath : legacySibling(storePath)
    if (source && existsSync(source)) {
      const inspection = inspectLegacy(source)
      if (inspection.status === 'trusted') {
        convertTrusted(inspection.data, source, storePath)
        notifyMigrated(hooks)
        return { migrated: true, status: 'migrated', source }
      }
      const relocated = tryRelocateLegacy(source, storePath)
      if (relocated) {
        notifyMigrated(hooks)
        return { migrated: true, status: 'relocated', source }
      }
      if (inspection.status === 'invalid') {
        return { migrated: false, status: 'invalid', error: inspection.error ?? null }
      }
      return { migrated: false, status: 'none' }
    }
    return { migrated: false, status: 'none' }
  } catch (error) {
    return { migrated: false, status: 'failed', error: safeErrorText(error) }
  }
}

/** 上一级旧位置的同名配置文件（配置搬家前的所在），新目录场景才成立。 */
function legacySibling(storePath) {
  const dir = dirname(storePath)
  if (basename(dir) !== STORE_DIRNAME) return ''
  return joinPath(dirname(dir), STORE_FILENAME)
}

function notifyMigrated(hooks) {
  try {
    hooks.onMigrated?.()
  } catch { /* 缓存清理失败不影响迁移结果 */ }
}

/** 可信旧正文 → 新格式：密钥按标准名进新目录，配置里不留任何位置字段。 */
function convertTrusted(data, sourcePath, targetPath) {
  const dir = dirname(targetPath)
  ensureStoreDir(targetPath)
  const raw = stripKeyLocationFields({ ...data })
  const privateText = typeof data.privateKey === 'string' && data.privateKey.includes('PRIVATE KEY') ? data.privateKey : ''
  const publicText = typeof data.publicKey === 'string' && data.publicKey.includes('PUBLIC KEY') ? data.publicKey : ''
  delete raw.privateKey
  delete raw.publicKey
  const srcDir = dirname(sourcePath)
  if (privateText) {
    const priv = createPrivateKey(privateText)
    let publicPem = publicText
    if (!publicPem) publicPem = createPublicKey(priv).export({ type: 'spki', format: 'pem' }).toString('utf8')
    else publicPem = createPublicKey(publicPem).export({ type: 'spki', format: 'pem' }).toString('utf8')
    placePem(dir, KEYPAIR_PRIVATE_FILE, privateText.endsWith('\n') ? privateText : `${privateText}\n`)
    placePem(dir, KEYPAIR_PUBLIC_FILE, publicPem.endsWith('\n') ? publicPem : `${publicPem}\n`)
    raw.publicKeyFingerprint = fingerprintOfPublicKey(publicPem)
  } else if (publicText) {
    const publicPem = createPublicKey(publicText).export({ type: 'spki', format: 'pem' }).toString('utf8')
    placePem(dir, KEYPAIR_PUBLIC_FILE, publicPem.endsWith('\n') ? publicPem : `${publicPem}\n`)
    raw.publicKeyFingerprint = fingerprintOfPublicKey(publicPem)
  } else {
    // 旧版只记录位置的形态：按线索把文件搬进新目录，再以最终文件实算指纹。
    relocatePem([data.privateKeyPath, joinPath(srcDir, 'ed25519-private.pem'), joinPath(srcDir, KEYPAIR_PRIVATE_FILE)], dir, KEYPAIR_PRIVATE_FILE)
    relocatePem([data.publicKeyPath, joinPath(srcDir, 'ed25519-public.pem'), joinPath(srcDir, KEYPAIR_PUBLIC_FILE)], dir, KEYPAIR_PUBLIC_FILE)
    if (typeof data.publicKeyFingerprint === 'string' && data.publicKeyFingerprint.trim()) {
      raw.publicKeyFingerprint = data.publicKeyFingerprint.trim().toLowerCase()
    }
    const derived = resolveFingerprint(dir, raw)
    if (derived) raw.publicKeyFingerprint = derived
  }
  try {
    writeStore(targetPath, raw)
  } catch (error) {
    throw new Error(safeErrorText(error))
  }
  // 转换成功：作废旧位置的凭据文件与目录标识文件。
  for (const stale of [resolveLegacyKeyPath(sourcePath), resolveLegacyIdPath(sourcePath)]) {
    try {
      if (existsSync(stale)) unlinkSync(stale)
    } catch { /* 清理失败不改变迁移结论 */ }
  }
}

/** 旧位置的一代文件整体搬迁：字段原样带走，按新目录约定重写。 */
function tryRelocateLegacy(sourcePath, targetPath) {
  if (sourcePath === targetPath) return false
  try {
    const moved = readStore(sourcePath)
    if (!moved.data || moved.error) return false
    convertDecryptedSnapshot(moved.data, sourcePath, targetPath)
    return true
  } catch {
    return false
  }
}

/** 搬迁形态：正文已是新字段结构，剥离位置字段、移动标准名密钥文件并更新指纹。 */
function convertDecryptedSnapshot(data, sourcePath, targetPath) {
  const dir = dirname(targetPath)
  ensureStoreDir(targetPath)
  const raw = stripKeyLocationFields({ ...data })
  delete raw.privateKey
  delete raw.publicKey
  const srcDir = dirname(sourcePath)
  relocatePem([data.privateKeyPath, joinPath(srcDir, 'ed25519-private.pem'), joinPath(srcDir, KEYPAIR_PRIVATE_FILE)], dir, KEYPAIR_PRIVATE_FILE)
  relocatePem([data.publicKeyPath, joinPath(srcDir, 'ed25519-public.pem'), joinPath(srcDir, KEYPAIR_PUBLIC_FILE)], dir, KEYPAIR_PUBLIC_FILE)
  const fingerprint = resolveFingerprint(dir, raw)
  if (fingerprint) raw.publicKeyFingerprint = fingerprint
  writeStore(targetPath, raw)
}
