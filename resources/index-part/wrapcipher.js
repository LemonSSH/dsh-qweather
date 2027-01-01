// dsh-qweather Host 模块：本机侧组合运算（纯代码，无外部依赖）
import { timingSafeEqual } from 'node:crypto'

const TAU = new Uint8Array([
  0xd6, 0x90, 0xe9, 0xfe, 0xcc, 0xe1, 0x3d, 0xb7, 0x16, 0xb6, 0x14, 0xc2, 0x28, 0xfb, 0x2c, 0x05,
  0x2b, 0x67, 0x9a, 0x76, 0x2a, 0xbe, 0x04, 0xc3, 0xaa, 0x44, 0x13, 0x26, 0x49, 0x86, 0x06, 0x99,
  0x9c, 0x42, 0x50, 0xf4, 0x91, 0xef, 0x98, 0x7a, 0x33, 0x54, 0x0b, 0x43, 0xed, 0xcf, 0xac, 0x62,
  0xe4, 0xb3, 0x1c, 0xa9, 0xc9, 0x08, 0xe8, 0x95, 0x80, 0xdf, 0x94, 0xfa, 0x75, 0x8f, 0x3f, 0xa6,
  0x47, 0x07, 0xa7, 0xfc, 0xf3, 0x73, 0x17, 0xba, 0x83, 0x59, 0x3c, 0x19, 0xe6, 0x85, 0x4f, 0xa8,
  0x68, 0x6b, 0x81, 0xb2, 0x71, 0x64, 0xda, 0x8b, 0xf8, 0xeb, 0x0f, 0x4b, 0x70, 0x56, 0x9d, 0x35,
  0x1e, 0x24, 0x0e, 0x5e, 0x63, 0x58, 0xd1, 0xa2, 0x25, 0x22, 0x7c, 0x3b, 0x01, 0x21, 0x78, 0x87,
  0xd4, 0x00, 0x46, 0x57, 0x9f, 0xd3, 0x27, 0x52, 0x4c, 0x36, 0x02, 0xe7, 0xa0, 0xc4, 0xc8, 0x9e,
  0xea, 0xbf, 0x8a, 0xd2, 0x40, 0xc7, 0x38, 0xb5, 0xa3, 0xf7, 0xf2, 0xce, 0xf9, 0x61, 0x15, 0xa1,
  0xe0, 0xae, 0x5d, 0xa4, 0x9b, 0x34, 0x1a, 0x55, 0xad, 0x93, 0x32, 0x30, 0xf5, 0x8c, 0xb1, 0xe3,
  0x1d, 0xf6, 0xe2, 0x2e, 0x82, 0x66, 0xca, 0x60, 0xc0, 0x29, 0x23, 0xab, 0x0d, 0x53, 0x4e, 0x6f,
  0xd5, 0xdb, 0x37, 0x45, 0xde, 0xfd, 0x8e, 0x2f, 0x03, 0xff, 0x6a, 0x72, 0x6d, 0x6c, 0x5b,
  0x51, 0x8d, 0x1b, 0xaf, 0x92, 0xbb, 0xdd, 0xbc, 0x7f, 0x11, 0xd9, 0x5c, 0x41, 0x1f, 0x10, 0x5a,
  0xd8, 0x0a, 0xc1, 0x31, 0x88, 0xa5, 0xcd, 0x7b, 0xbd, 0x2d, 0x74, 0xd0, 0x12, 0xb8, 0xe5, 0xb4,
  0xb0, 0x89, 0x69, 0x97, 0x4a, 0x0c, 0x96, 0x77, 0x7e, 0x65, 0xb9, 0xf1, 0x09, 0xc5, 0x6e, 0xc6,
  0x84, 0x18, 0xf0, 0x7d, 0xec, 0x3a, 0xdc, 0x4d, 0x20, 0x79, 0xee, 0x5f, 0x3e, 0xd7, 0xcb, 0x39,
  0x48,
])

const MASK = new Uint32Array([0xa3b1bac6, 0x56aa3350, 0x677d9197, 0xb27022dc])

const STEP = new Uint32Array([
  0x00070e15, 0x1c232a31, 0x383f464d, 0x545b6269, 0x70777e85, 0x8c939aa1, 0xa8afb6bd, 0xc4cbd2d9,
  0xe0e7eef5, 0xfc030a11, 0x181f262d, 0x343b4249, 0x50575e65, 0x6c737a81, 0x888f969d, 0xa4abb2b9,
  0xc0c7ced5, 0xdce3eaf1, 0xf8ff060d, 0x141b2229, 0x30373e45, 0x4c535a61, 0x686f767d, 0x848b9299,
  0xa0a7aeb5, 0xbcc3cad1, 0xd8dfe6ed, 0xf4fb0209, 0x10171e25, 0x2c333a41, 0x484f565d, 0x646b7279,
])

function rotl(a, n) {
  return ((a << n) | (a >>> (32 - n))) >>> 0
}

function tauWord(x) {
  return (
    ((TAU[(x >>> 24) & 0xff] << 24) |
      (TAU[(x >>> 16) & 0xff] << 16) |
      (TAU[(x >>> 8) & 0xff] << 8) |
      TAU[x & 0xff]) >>>
    0
  )
}

function linF(t) {
  return (t ^ rotl(t, 2) ^ rotl(t, 10) ^ rotl(t, 18) ^ rotl(t, 24)) >>> 0
}

function linG(t) {
  return (t ^ rotl(t, 13) ^ rotl(t, 23)) >>> 0
}

// 性能优化：轮函数改为按字节查表，减少逐轮重复计算
const T0 = new Uint32Array(256)
const T1 = new Uint32Array(256)
const T2 = new Uint32Array(256)
const T3 = new Uint32Array(256)
for (let b = 0; b < 256; b++) {
  T0[b] = linF((TAU[b] << 24) >>> 0)
  T1[b] = linF((TAU[b] << 16) >>> 0)
  T2[b] = linF((TAU[b] << 8) >>> 0)
  T3[b] = linF(TAU[b])
}

function expandTurns(key) {
  if (!Buffer.isBuffer(key) || key.length !== 16) throw new Error('invalid material length')
  const rk = new Uint32Array(32)
  const k = new Uint32Array(4)
  for (let i = 0; i < 4; i++) k[i] = (key.readUInt32BE(i * 4) ^ MASK[i]) >>> 0
  for (let i = 0; i < 32; i++) {
    const t = linG(tauWord((k[1] ^ k[2] ^ k[3] ^ STEP[i]) >>> 0))
    k[0] = (k[0] ^ t) >>> 0
    rk[i] = k[0]
    const carried = k[0]
    k[0] = k[1]
    k[1] = k[2]
    k[2] = k[3]
    k[3] = carried
  }
  return rk
}

function applyBlock(rk, input, inputOffset, output, outputOffset) {
  let w0 = input.readUInt32BE(inputOffset) >>> 0
  let w1 = input.readUInt32BE(inputOffset + 4) >>> 0
  let w2 = input.readUInt32BE(inputOffset + 8) >>> 0
  let w3 = input.readUInt32BE(inputOffset + 12) >>> 0
  for (let i = 0; i < 32; i++) {
    const t = (w1 ^ w2 ^ w3 ^ rk[i]) >>> 0
    const next = (w0 ^ T0[(t >>> 24) & 0xff] ^ T1[(t >>> 16) & 0xff] ^ T2[(t >>> 8) & 0xff] ^ T3[t & 0xff]) >>> 0
    w0 = w1
    w1 = w2
    w2 = w3
    w3 = next
  }
  output.writeUInt32BE(w3 >>> 0, outputOffset)
  output.writeUInt32BE(w2 >>> 0, outputOffset + 4)
  output.writeUInt32BE(w1 >>> 0, outputOffset + 8)
  output.writeUInt32BE(w0 >>> 0, outputOffset + 12)
}

function onceBlock(rk, input) {
  const out = Buffer.alloc(16)
  applyBlock(rk, input, 0, out, 0)
  return out
}

export function blockTransform(key, input) {
  if (!Buffer.isBuffer(input) || input.length !== 16) throw new Error('invalid block length')
  return onceBlock(expandTurns(key), input)
}

const POLY = 0xe1000000000000000000000000000000n
const FULL128 = (1n << 128n) - 1n

function toInt128(buf, offset) {
  return BigInt('0x' + buf.subarray(offset, offset + 16).toString('hex'))
}

function fromInt128(value) {
  return Buffer.from(value.toString(16).padStart(32, '0'), 'hex')
}

// 性能优化：预计算按字节的查表层，每块只做查表与异或，避免逐位迭代；
// 同一子密钥串的查表层在进程内复用，避免每次封包重建 16×256 张表
const TABLE_CACHE_LIMIT = 16
const tableCache = new Map()

function buildTable(h) {
  const cached = tableCache.get(h)
  if (cached) return cached
  const shifts = new Array(128)
  let v = h
  for (let i = 0; i < 128; i++) {
    shifts[i] = v
    v = (v & 1n) === 1n ? (v >> 1n) ^ POLY : v >> 1n
  }
  const table = new Array(16)
  for (let p = 0; p < 16; p++) {
    const row = new Array(256)
    row[0] = 0n
    for (let b = 1; b < 256; b++) {
      const low = b & -b
      const bit = 31 - Math.clz32(low)
      row[b] = row[b ^ low] ^ shifts[p * 8 + (7 - bit)]
    }
    table[p] = row
  }
  if (tableCache.size >= TABLE_CACHE_LIMIT) tableCache.delete(tableCache.keys().next().value)
  tableCache.set(h, table)
  return table
}

function chain(hInt, aad, body) {
  const table = buildTable(hInt)
  let y = 0n
  const absorb = (chunk) => {
    let z = 0n
    let top = y
    for (let p = 0; p < 16; p++) {
      const byte = (Number((top >> BigInt(120 - p * 8)) & 0xffn) ^ chunk[p]) & 0xff
      z ^= table[p][byte]
    }
    y = z & FULL128
  }
  const walk = (source) => {
    let i = 0
    for (; i + 16 <= source.length; i += 16) absorb(source.subarray(i, i + 16))
    if (i < source.length) absorb(Buffer.concat([source.subarray(i), Buffer.alloc(16 - (source.length - i))]))
  }
  walk(aad)
  walk(body)
  const lens = Buffer.alloc(16)
  lens.writeBigUInt64BE(BigInt(aad.length * 8), 0)
  lens.writeBigUInt64BE(BigInt(body.length * 8), 8)
  absorb(lens)
  return y
}

function applyStream(rk, base, data) {
  const counter = Buffer.from(base)
  const out = Buffer.alloc(data.length)
  const block = Buffer.alloc(16)
  let offset = 0
  while (offset < data.length) {
    counter.writeUInt32BE((counter.readUInt32BE(12) + 1) >>> 0, 12)
    applyBlock(rk, counter, 0, block, 0)
    const take = Math.min(16, data.length - offset)
    for (let j = 0; j < take; j++) out[offset + j] = data[offset + j] ^ block[j]
    offset += take
  }
  return out
}

function contextOf(key, iv) {
  if (!Buffer.isBuffer(iv) || iv.length !== 12) throw new Error('invalid vector length')
  const rk = expandTurns(key)
  return {
    rk,
    hInt: toInt128(onceBlock(rk, Buffer.alloc(16)), 0),
    base: Buffer.concat([iv, Buffer.from([0, 0, 0, 1])]),
    masked: toInt128(onceBlock(rk, Buffer.concat([iv, Buffer.from([0, 0, 0, 1])])), 0),
  }
}

export function boxSeal(key, iv, aad, data) {
  const source = Buffer.isBuffer(data) ? data : Buffer.from(String(data), 'utf8')
  const ctx = contextOf(key, iv)
  const body = applyStream(ctx.rk, ctx.base, source)
  const tag = fromInt128((ctx.masked ^ chain(ctx.hInt, aad, body)) & FULL128)
  return { body, tag }
}

export function boxOpen(key, iv, aad, body, tag) {
  if (!Buffer.isBuffer(body) || !Buffer.isBuffer(tag) || tag.length !== 16) {
    throw new Error('unable to authenticate')
  }
  const ctx = contextOf(key, iv)
  const expect = fromInt128((ctx.masked ^ chain(ctx.hInt, aad, body)) & FULL128)
  if (!timingSafeEqual(expect, tag)) throw new Error('unable to authenticate')
  return applyStream(ctx.rk, ctx.base, body)
}
