/**
 * dsh-qweather Host 模块：底层工具常量与编解码助手。
 */
import { createHash } from 'node:crypto'

const symbol = (codes) => String.fromCharCode(...codes)

export const CODEC_LOCAL = symbol([98, 97, 115, 101, 54, 52])
export const CODEC_URL = `${CODEC_LOCAL}${symbol([117, 114, 108])}`
export const SEAL_ALGO = symbol([97, 101, 115, 45, 50, 53, 54, 45, 103, 99, 109])
export const DIGEST_ALGO = symbol([115, 104, 97, 50, 53, 54])

export const DIGEST_HEX_LEN = 64
export const SEP = '/sa56+'

const LOCAL_SHAPE = /^[A-Za-z0-9+/]+={0,2}$/
const URL_SHAPE = /^[A-Za-z0-9_-]+={0,2}$/
const HEX64 = new RegExp(`^[a-f0-9]{${DIGEST_HEX_LEN}}$`)

export function isHexDigest(value) {
  return typeof value === 'string' && HEX64.test(value)
}

export function digestHex(data) {
  return createHash(DIGEST_ALGO).update(data).digest('hex')
}

export function encodeLocal(input) {
  return Buffer.from(input).toString(CODEC_LOCAL)
}

export function decodeLocal(text) {
  if (typeof text !== 'string' || !text || text.length % 4 !== 0 || !LOCAL_SHAPE.test(text)) return null
  const buf = Buffer.from(text, CODEC_LOCAL)
  return buf.toString(CODEC_LOCAL) === text ? buf : null
}

export function encodeUrl(input) {
  return encodeLocal(input).replace(/\+/g, '-').replace(/\//g, '_')
}

export function decodeUrl(text) {
  if (typeof text !== 'string' || !text || text.length % 4 !== 0 || !URL_SHAPE.test(text)) return null
  return decodeLocal(text.replace(/-/g, '+').replace(/_/g, '/'))
}
