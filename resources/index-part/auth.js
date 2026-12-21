/**
 * dsh-qweather Host 模块：JWT (EdDSA/Ed25519) 身份认证。
 * header 带 alg/kid，payload 带 sub/iat/exp（developerId 存在时再带 iss），私钥签名。
 */
import { createPrivateKey, createPublicKey, sign } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { QWeatherError } from './errors.js'
import { msg } from './texts.js'

const b64url = (buffer) => Buffer.from(buffer).toString('base64url')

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

/** 保存 / 导入前统一验证密钥能否解析；返回错误文案或 null。 */
export function invalidKeyMessage(data) {
  if (data.privateKey) {
    try { createPrivateKey(data.privateKey) } catch { return msg('privateKeyBad') }
  }
  if (data.publicKey) {
    try { createPublicKey(data.publicKey) } catch { return msg('publicKeyBad') }
  }
  return null
}

export async function loadPrivateKey(state, settings) {
  const source = settings.privateKey || settings.privateKeyPath
  if (state.key && state.keySource === source) return state.key
  const pem = settings.privateKey || (await readFile(settings.privateKeyPath, 'utf8'))
  let key
  try {
    key = createPrivateKey(pem)
  } catch {
    throw new QWeatherError(msg('authKeyUnreadable'), 'BAD_KEY')
  }
  state.key = key
  state.keySource = source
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
