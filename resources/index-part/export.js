/**
 * dsh-qweather Host 模块：设置导出（单 payload 字段）。
 * 历史版本 / 明文 / 非本格式的文件一律判非法配置，不做兼容回退。
 */
import { randomBytes, createCipheriv, createDecipheriv, timingSafeEqual } from 'node:crypto'
import { SEP, SEAL_ALGO, decodeLocal, decodeUrl, digestHex, encodeLocal, encodeUrl, isHexDigest } from './primitives.js'
import { parseStore, stringifyStore } from './store.js'
import { msg } from './texts.js'
import { safeErrorText } from './errors.js'

/** 导出格式版本与内置常量编号。 */
export const EXPORT_FORMAT = 1
export const EXPORT_BLOB_ID = 'QWX1'

const BLOB_PARTS = [
  '69573911',
  '75d4d289',
  'f8adde0f',
  'eab8d9fc',
  'ab2eb91a',
  '5f0d0e8c',
  'cc6943bb',
  '2ba45b2e',
]

const VECTOR_BYTES = 12
const TAG_BYTES = 16
const MAX_EXPORT_BYTES = 256 * 1024
const EXPORT_AAD = `qweather-export|v${EXPORT_FORMAT}|${EXPORT_BLOB_ID}`

function builtinBlob() {
  return Buffer.from(BLOB_PARTS.join(''), 'hex')
}

/** 生成导出文件内容：单一 payload 字段。 */
export function buildExport(raw) {
  const body = `ef: ${EXPORT_FORMAT}\nkid: ${JSON.stringify(EXPORT_BLOB_ID)}\n${stringifyStore(raw, [])}`
  const encoded = encodeLocal(Buffer.from(body, 'utf8'))
  const vector = randomBytes(VECTOR_BYTES)
  const former = createCipheriv(SEAL_ALGO, builtinBlob(), vector)
  former.setAAD(Buffer.from(EXPORT_AAD, 'utf8'))
  const sealed = Buffer.concat([vector, former.update(Buffer.from(encoded, 'utf8')), former.final(), former.getAuthTag()])
  const payload = `${digestHex(sealed)}${SEP}${encodeUrl(sealed)}`
  return `payload: ${JSON.stringify(payload)}\n`
}

function sameDigest(left, right) {
  const a = Buffer.from(left, 'utf8')
  const b = Buffer.from(right, 'utf8')
  return a.length === b.length && b.length > 0 && timingSafeEqual(a, b)
}

/**
 * 解析导出文件。只接受本格式，其余一律非法配置。
 * @returns {{ data: object|null, error: string|null }}
 */
export function readExport(text) {
  if (typeof text !== 'string' || !text.trim()) return { data: null, error: msg('formatInvalid') }
  if (Buffer.byteLength(text, 'utf8') > MAX_EXPORT_BYTES) return { data: null, error: msg('formatInvalid') }
  let fields
  try {
    fields = parseStore(text)
  } catch (error) {
    return { data: null, error: msg('importParseFailed', { reason: safeErrorText(error) }) }
  }
  const keys = Object.keys(fields)
  if (keys.length !== 1 || keys[0] !== 'payload' || typeof fields.payload !== 'string') {
    return { data: null, error: msg('formatInvalid') }
  }
  const split = fields.payload.indexOf(SEP)
  const digest = split > 0 ? fields.payload.slice(0, split) : ''
  const bodyText = split > 0 ? fields.payload.slice(split + SEP.length) : ''
  if (!isHexDigest(digest) || !bodyText) return { data: null, error: msg('formatInvalid') }
  const sealed = decodeUrl(bodyText)
  if (!sealed || sealed.length < VECTOR_BYTES + TAG_BYTES + 1) return { data: null, error: msg('formatInvalid') }
  if (!sameDigest(digestHex(sealed), digest)) return { data: null, error: msg('exportTampered') }
  const vector = sealed.subarray(0, VECTOR_BYTES)
  const tag = sealed.subarray(sealed.length - TAG_BYTES)
  const streamBytes = sealed.subarray(VECTOR_BYTES, sealed.length - TAG_BYTES)
  let body
  try {
    const latter = createDecipheriv(SEAL_ALGO, builtinBlob(), vector)
    latter.setAAD(Buffer.from(EXPORT_AAD, 'utf8'))
    latter.setAuthTag(tag)
    body = Buffer.concat([latter.update(streamBytes), latter.final()]).toString('utf8')
  } catch {
    return { data: null, error: msg('exportTampered') }
  }
  const plain = decodeLocal(body)
  if (!plain) return { data: null, error: msg('formatInvalid') }
  let decoded
  try {
    decoded = parseStore(plain.toString('utf8'))
  } catch (error) {
    return { data: null, error: msg('importParseFailed', { reason: safeErrorText(error) }) }
  }
  // 格式版本与内置常量编号必须完全一致。
  if (Number(decoded.ef) !== EXPORT_FORMAT || String(decoded.kid ?? '') !== EXPORT_BLOB_ID) {
    return { data: null, error: msg('formatVersion', { version: String(decoded.ef ?? ''), current: String(EXPORT_FORMAT) }) }
  }
  for (const key of Object.keys(decoded)) {
    if (key === 'ef' || key === 'kid') continue
    if (key === 'payload' || key === 'chk' || key === 'exportedBy' || key === 'sha256' || key === 'data' || key === 'iv' || key === 'tag') {
      return { data: null, error: msg('formatInvalid') }
    }
  }
  delete decoded.ef
  delete decoded.kid
  return { data: decoded, error: null }
}
