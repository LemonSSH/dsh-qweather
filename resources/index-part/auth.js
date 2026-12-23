/**
 * dsh-qweather Host 模块：JWT 身份认证。
 * header 带 alg/kid，payload 带 sub/iat/exp（developerId 存在时再带 iss），私钥签名。
 * 密钥对住在配置目录的固定文件名里，每次签名前实际读取并核对公钥指纹，不符即拒签。
 */
import { createPrivateKey, createPublicKey, sign } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { QWeatherError, safeErrorText } from './errors.js'
import { CODEC_URL, digestHex, isHexDigest } from './primitives.js'
import { msg } from './texts.js'

const b64url = (buffer) => Buffer.from(buffer).toString(CODEC_URL)

/** 丢弃当前 JWT，下次调用重新签名（私钥缓存保留）。 */
export function forgetToken(state) {
  state.token = ''
  state.tokenExpiresAt = 0
}

/** 凭据变更 / 重置后丢弃签名与私钥缓存。 */
export function clearAuth(state) {
  forgetToken(state)
  state.key = null
  state.keySource = ''
}

/** 由私钥计算公钥指纹。 */
export function fingerprintFromPrivateKey(key) {
  return digestHex(createPublicKey(key).export({ type: 'spki', format: 'der' }))
}

/** 与和风天气控制台一致的公钥指纹：对公钥文本去首尾空白后计算 SHA-256。 */
export function consolePublicKeyFingerprint(publicPem) {
  return digestHex(String(publicPem).trim())
}

/**
 * 保存 / 导入前统一校验密钥字段；返回错误文案或 null。
 * 密钥只住配置目录：把密钥文本或外部路径塞进设置字段的行为一律拒绝。
 */
export function invalidKeyMessage(data) {
  // 导入文档里出现历史遗留的其它键一律忽略；只有塞密钥文本才必须拒绝。
  if (data.privateKey || data.publicKey) return msg('privateKeyBad')
  const fingerprint = String(data.publicKeyFingerprint ?? '')
  if (fingerprint && !isHexDigest(fingerprint)) return msg('publicKeyBad')
  return null
}

/** 从配置目录的标准位置读取私钥并校验指纹。每次签名都实际读取并比对，不做缓存（缓存交给 JWT 层）。 */
export async function loadPrivateKey(state, settings) {
  const path = String(settings.privateKeyPath ?? '')
  if (!path) throw new QWeatherError(msg('authKeyMissing'), 'BAD_KEY')
  const fingerprint = String(settings.publicKeyFingerprint ?? '').toLowerCase()
  let pem
  try {
    pem = await readFile(path, 'utf8')
  } catch (error) {
    throw new QWeatherError(msg('authKeyUnreadable', { reason: safeErrorText(error) }), 'BAD_KEY')
  }
  let key
  try {
    key = createPrivateKey(pem)
  } catch {
    throw new QWeatherError(msg('authKeyUnreadable'), 'BAD_KEY')
  }
  let derived = ''
  try {
    derived = fingerprintFromPrivateKey(key)
  } catch {
    throw new QWeatherError(msg('authKeyUnreadable'), 'BAD_KEY')
  }
  if (!isHexDigest(fingerprint) || derived !== fingerprint) {
    throw new QWeatherError(msg('authKeyMismatch'), 'BAD_KEY')
  }
  state.key = key
  state.keySource = `${path}|${fingerprint}`
  return key
}

export async function accessToken(state, settings) {
  const now = Math.floor(Date.now() / 1000)
  if (state.token && state.tokenExpiresAt > now + 120) return state.token
  const key = await loadPrivateKey(state, settings)
  const issuedAt = now - 30
  const expiresAt = issuedAt + settings.tokenTtlSeconds
  const header = b64url(JSON.stringify({ alg: 'EdDSA', kid: settings.keyId }))
  const claims = { sub: settings.projectId, iat: issuedAt, exp: expiresAt }
  if (settings.developerId) claims.iss = settings.developerId
  const payload = b64url(JSON.stringify(claims))
  const signingInput = `${header}.${payload}`
  const signature = b64url(sign(null, Buffer.from(signingInput), key))
  state.token = `${signingInput}.${signature}`
  state.tokenExpiresAt = expiresAt
  return state.token
}
