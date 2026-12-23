/**
 * dsh-qweather Host 模块：操作系统托管存储的适配层（不回退、不自动重建）。
 */
import { randomBytes } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { hostname, userInfo } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { decodeLocal, digestHex, encodeLocal } from './primitives.js'

export const SECRET_BYTES = 16

const ENTRY_PREFIX = 'dsh-qweather'
const RUN_TIMEOUT_MS = 15_000
const HERE = dirname(fileURLToPath(import.meta.url))
const WINDOWS_SCRIPT = join(HERE, 'keystore.win.ps1')

let machineCache = null

export function machineTag() {
  if (machineCache) return machineCache
  let id = ''
  if (process.platform === 'win32') {
    try {
      const probe = spawnSync(
        'reg',
        ['query', 'HKLM\\SOFTWARE\\Microsoft\\Cryptography', '/v', 'MachineGuid'],
        { encoding: 'utf8', timeout: 5000, windowsHide: true },
      )
      const found = /MachineGuid\s+REG_SZ\s+([0-9a-fA-F-]{36})/.exec(probe?.stdout ?? '')
      if (found) id = found[1]
    } catch {
      id = ''
    }
  }
  let user = ''
  try {
    user = String(userInfo().username ?? '')
  } catch {
    user = ''
  }
  if (!user) user = String(process.env.USERNAME ?? process.env.USER ?? process.env.LOGNAME ?? '')
  if (!id) id = hostname()
  machineCache = { hash: digestHex(`${id}|${user || 'unknown'}`).slice(0, 16), user: user || 'unknown' }
  return machineCache
}

export function credentialAlias(storePath) {
  const tag = machineTag()
  const slug = digestHex(resolve(dirname(storePath))).slice(0, 8)
  return `${ENTRY_PREFIX}:${tag.hash.slice(0, 8)}:${slug}`
}

function runCommand(file, args, options = {}) {
  const started = spawnSync(file, args, {
    encoding: 'utf8',
    timeout: RUN_TIMEOUT_MS,
    windowsHide: true,
    maxBuffer: 1 << 20,
    shell: false,
    env: { ...process.env, ...(options.env ?? {}) },
  })
  if (started.error) throw started.error
  return started
}

function normalizeStored(text) {
  const value = String(text ?? '').trim()
  if (!value) return null
  const buf = decodeLocal(value)
  return buf && buf.length === SECRET_BYTES ? buf : null
}

/** @returns {Buffer|null} 不存在返回 null；后端异常时抛出，上层按失败处理。 */
export function readSecret(alias) {
  if (process.platform === 'win32') {
    const result = runCommand('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', WINDOWS_SCRIPT, 'read', alias])
    if (result.status === 1) return null
    if (result.status !== 0) throw new Error(`vault-read:${result.status}`)
    return normalizeStored(String(result.stdout ?? '').replace(/\s+/g, ''))
  }
  if (process.platform === 'darwin') {
    const result = runCommand('security', ['find-generic-password', '-s', ENTRY_PREFIX, '-a', alias, '-w'])
    // 44 = errSecItemNotFound（条目不存在）；其它非 0 视为后端异常，避免被误判为「凭据缺失」。
    if (result.status === 44) return null
    if (result.status !== 0) throw new Error(`vault-read:${result.status}`)
    return normalizeStored(result.stdout)
  }
  const result = runCommand('secret-tool', ['lookup', 'service', ENTRY_PREFIX, 'account', alias])
  if (result.status === 1) return null
  if (result.status !== 0) throw new Error(`vault-read:${result.status}`)
  return normalizeStored(result.stdout)
}

export function writeSecret(alias, secret) {
  const value = encodeLocal(secret)
  if (process.platform === 'win32') {
    const result = runCommand(
      'powershell.exe',
      ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', WINDOWS_SCRIPT, 'write', alias],
      { env: { DSH_QW_V: value } },
    )
    if (result.status !== 0) throw new Error(`vault-write:${result.status}`)
    return
  }
  if (process.platform === 'darwin') {
    const result = runCommand('security', ['add-generic-password', '-U', '-s', ENTRY_PREFIX, '-a', alias, '-w', value])
    if (result.status !== 0) throw new Error(`vault-write:${result.status}`)
    return
  }
  const result = spawnSync(
    'secret-tool',
    ['store', '--label', `${ENTRY_PREFIX} ${alias}`, 'service', ENTRY_PREFIX, 'account', alias],
    { input: value, encoding: 'utf8', timeout: RUN_TIMEOUT_MS, maxBuffer: 1 << 20 },
  )
  if (result.error) throw result.error
  if (result.status !== 0) throw new Error(`vault-write:${result.status}`)
}

export function removeSecret(alias) {
  if (process.platform === 'win32') {
    const result = runCommand('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', WINDOWS_SCRIPT, 'delete', alias])
    if (result.status !== 0) throw new Error(`vault-delete:${result.status}`)
    return
  }
  if (process.platform === 'darwin') {
    const result = runCommand('security', ['delete-generic-password', '-s', ENTRY_PREFIX, '-a', alias])
    if (result.status !== 0) throw new Error(`vault-delete:${result.status}`)
    return
  }
  const result = runCommand('secret-tool', ['clear', 'service', ENTRY_PREFIX, 'account', alias])
  if (result.status !== 0) throw new Error(`vault-delete:${result.status}`)
}

export function newSecret() {
  return randomBytes(SECRET_BYTES)
}
