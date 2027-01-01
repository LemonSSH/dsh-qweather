// 诊断日志只记录平台、工具、别名与 errno/status，绝不记录密钥、payload 或 stdout
import { randomBytes } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { hostname, userInfo } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { QWeatherError, safeErrorText } from './errors.js'
import { msg } from './texts.js'
import { decodeLocal, digestHex, encodeLocal } from './primitives.js'

export const SECRET_BYTES = 16

const ENTRY_PREFIX = 'dsh-qweather'
const RUN_TIMEOUT_MS = 15_000
const STDERR_DETAIL_MAX = 70
const PROBE_TTL_MS = 30_000
const ENV_CACHE_TTL_MS = 30_000
const HERE = dirname(fileURLToPath(import.meta.url))
const WINDOWS_SCRIPT = join(HERE, 'keystore.win.ps1')

const LINUX_MANAGERS = [
  {
    id: 'apt',
    binary: 'apt-get',
    queryCommand: 'dpkg-query',
    queryArgs: (pkg) => ['-W', '-f=${Status}', pkg],
    toolPackage: 'libsecret-tools',
    packages: ['libsecret-tools', 'libsecret-1-0', 'gnome-keyring'],
    install: (binary, pkgs) => `sudo ${binary} install ${pkgs.join(' ')}`,
  },
  {
    id: 'pacman',
    binary: 'pacman',
    queryCommand: 'pacman',
    queryArgs: (pkg) => ['-Q', pkg],
    toolPackage: 'libsecret',
    packages: ['libsecret', 'gnome-keyring'],
    install: (binary, pkgs) => `sudo ${binary} -S ${pkgs.join(' ')}`,
  },
  {
    id: 'yum',
    binary: 'yum',
    alternateBinary: 'dnf',
    queryCommand: 'rpm',
    queryArgs: (pkg) => ['-q', pkg],
    toolPackage: 'libsecret-tools',
    packages: ['libsecret-tools', 'libsecret', 'gnome-keyring'],
    install: (binary, pkgs) => `sudo ${binary} install ${pkgs.join(' ')}`,
  },
]

let machineCache = null
let probeCache = null
let envCache = null

function quietProbe(file, args) {
  try {
    return spawnSync(file, args, {
      encoding: 'utf8',
      timeout: 3000,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
  } catch {
    return null
  }
}

function detectLinuxManager() {
  for (const entry of LINUX_MANAGERS) {
    const binaries = entry.alternateBinary ? [entry.binary, entry.alternateBinary] : [entry.binary]
    for (const binary of binaries) {
      const probe = quietProbe(binary, ['--version'])
      if (probe && !probe.error && probe.status === 0) return { ...entry, installBinary: binary }
    }
  }
  return null
}

function packageInstalled(manager, pkg) {
  const result = quietProbe(manager.queryCommand, manager.queryArgs(pkg))
  if (!result || result.error || result.status !== 0) return false
  if (manager.id === 'apt') return /install ok installed/.test(String(result.stdout ?? ''))
  return true
}

// Linux 凭据运行环境只读预检：按包管理器列出缺失的凭据包与修复命令
// 不读取密钥、stdout 或凭据条目，结果只含包管理器、包名与命令
export function linuxCredentialEnvironment(options = {}) {
  if (process.platform !== 'linux') {
    return { platform: process.platform, packageManager: null, missingPackages: [], installCommand: '', hint: '' }
  }
  if (!options.force && envCache && Date.now() - envCache.at < ENV_CACHE_TTL_MS) return envCache
  const manager = detectLinuxManager()
  const packages = manager ? manager.packages : ['libsecret-tools', 'libsecret', 'gnome-keyring']
  const missing = new Set(manager ? packages.filter((pkg) => !packageInstalled(manager, pkg)) : packages)
  if (options.missingTool) missing.add(manager ? manager.toolPackage : 'libsecret-tools')
  const missingPackages = [...missing]
  const installCommand = manager && missingPackages.length ? manager.install(manager.installBinary, missingPackages) : ''
  const hint = manager
    ? missingPackages.length
      ? msg('keystoreEnvMissing', {
          manager: manager.installBinary,
          packages: missingPackages.join(', '),
          command: installCommand,
        })
      : msg('keystoreBackendHint')
    : msg('keystoreEnvUnknown', { packages: packages.join(', ') })
  const result = {
    platform: 'linux',
    packageManager: manager?.installBinary ?? null,
    missingPackages,
    installCommand,
    hint,
    at: Date.now(),
  }
  if (!options.missingTool) envCache = result
  return result
}

function backendName() {
  if (process.platform === 'win32') return 'windows-dpapi'
  if (process.platform === 'darwin') return 'macos-keychain'
  return 'linux-secret-service'
}

function toolName() {
  if (process.platform === 'win32') return 'powershell.exe'
  if (process.platform === 'darwin') return 'security'
  return 'secret-tool'
}

// 只取 stderr 的第一条有效行做诊断：绝不读 stdout（lookup 的 stdout 是密钥本身）
function stderrDetail(stderr) {
  const line = String(stderr ?? '')
    .split(/\r?\n/)
    .map((part) => part.replace(/[\x00-\x1f\x7f]/g, ' ').trim())
    .find(Boolean)
  return line ? safeErrorText(line).slice(0, STDERR_DETAIL_MAX) : ''
}

function logVaultDiagnostic(facts) {
  try {
    console.warn('[dsh-qweather] keystore', JSON.stringify({ platform: process.platform, backend: backendName(), ...facts }))
  } catch {
  }
}

function spawnFailure(op, file, error, alias = '') {
  const missing = error?.code === 'ENOENT'
  const code = missing ? 'KEYSTORE_TOOL_MISSING' : 'KEYSTORE_SPAWN_FAILED'
  let reason
  let env = null
  if (missing) {
    if (process.platform === 'linux' && file === 'secret-tool') {
      env = linuxCredentialEnvironment({ force: true, missingTool: true })
      reason = env.packageManager
        ? env.hint
        : msg('keystoreEnvUnknown', { tool: file, packages: env.missingPackages.join(', ') })
    } else {
      reason = msg('keystoreToolMissing', { tool: file })
    }
  } else {
    reason = msg('keystoreSpawnFailed', { tool: file, reason: safeErrorText(error) })
  }
  logVaultDiagnostic({
    op,
    tool: file,
    alias,
    code,
    errno: error?.code ?? '',
    ...(env ? { packageManager: env.packageManager, missingPackages: env.missingPackages } : {}),
  })
  return new QWeatherError(reason, code)
}

function commandFailure(op, result, file, alias = '') {
  const detail = stderrDetail(result.stderr)
  const hint = process.platform === 'linux' ? ` ${linuxCredentialEnvironment({ force: true }).hint}` : ''
  const message = `vault-${op}:${result.status}${detail ? ` (${detail})` : ''}${hint}`
  logVaultDiagnostic({ op, tool: file, alias, code: 'KEYSTORE_BACKEND_UNAVAILABLE', status: result.status, stderr: detail })
  return new QWeatherError(message, 'KEYSTORE_BACKEND_UNAVAILABLE')
}

function checkResult(op, result, file, missingStatus = null, alias = '') {
  if (missingStatus !== null && result.status === missingStatus && !stderrDetail(result.stderr)) return false
  if (result.status !== 0) throw commandFailure(op, result, file, alias)
  return true
}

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
    ...(options.input !== undefined ? { input: options.input } : {}),
  })
  if (started.error) throw spawnFailure(options.op ?? 'run', file, started.error, options.alias)
  return started
}

function normalizeStored(text) {
  const value = String(text ?? '').trim()
  if (!value) return null
  const buf = decodeLocal(value)
  return buf && buf.length === SECRET_BYTES ? buf : null
}

function readSecretBackend(alias) {
  if (process.platform === 'win32') {
    const result = runCommand('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', WINDOWS_SCRIPT, 'read', alias], { alias })
    if (checkResult('read', result, 'powershell.exe', 1, alias)) return normalizeStored(String(result.stdout ?? '').replace(/\s+/g, ''))
    return null
  }
  if (process.platform === 'darwin') {
    const result = runCommand('security', ['find-generic-password', '-s', ENTRY_PREFIX, '-a', alias, '-w'], { alias })
    // 44 = errSecItemNotFound（条目不存在）；其它非 0 视为后端异常，避免被误判为「凭据缺失」
    if (checkResult('read', result, 'security', 44, alias)) return normalizeStored(result.stdout)
    return null
  }
  const result = runCommand('secret-tool', ['lookup', 'service', ENTRY_PREFIX, 'account', alias], { op: 'read', alias })
  if (checkResult('read', result, 'secret-tool', 1, alias)) return normalizeStored(result.stdout)
  return null
}

// 凭据后端（Windows 上每次调用都要同步起一个 PowerShell）在同一分钟内复用结果；
// 写入 / 删除会即时失效，probeKeystore 用 fresh:true 绕过缓存做真实探测
const SECRET_CACHE_TTL_MS = 60_000
const secretCache = new Map()

export function readSecret(alias, { fresh = false } = {}) {
  if (!fresh) {
    const hit = secretCache.get(alias)
    if (hit && hit.expiresAt > Date.now()) return hit.value
  }
  const value = readSecretBackend(alias)
  secretCache.set(alias, { value, expiresAt: Date.now() + SECRET_CACHE_TTL_MS })
  return value
}

export function writeSecret(alias, secret) {
  secretCache.delete(alias)
  const value = encodeLocal(secret)
  if (process.platform === 'win32') {
    const result = runCommand(
      'powershell.exe',
      ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', WINDOWS_SCRIPT, 'write', alias],
      { env: { DSH_QW_V: value }, op: 'write', alias },
    )
    checkResult('write', result, 'powershell.exe', null, alias)
    return
  }
  if (process.platform === 'darwin') {
    const result = runCommand('security', ['add-generic-password', '-U', '-s', ENTRY_PREFIX, '-a', alias, '-w', value], { op: 'write', alias })
    checkResult('write', result, 'security', null, alias)
    return
  }
  const result = runCommand(
    'secret-tool',
    ['store', '--label', `${ENTRY_PREFIX} ${alias}`, 'service', ENTRY_PREFIX, 'account', alias],
    { input: value, op: 'write', alias },
  )
  checkResult('write', result, 'secret-tool', null, alias)
}

export function removeSecret(alias) {
  secretCache.delete(alias)
  if (process.platform === 'win32') {
    const result = runCommand('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', WINDOWS_SCRIPT, 'delete', alias], { op: 'delete', alias })
    checkResult('delete', result, 'powershell.exe', null, alias)
    return
  }
  if (process.platform === 'darwin') {
    const result = runCommand('security', ['delete-generic-password', '-s', ENTRY_PREFIX, '-a', alias], { op: 'delete', alias })
    checkResult('delete', result, 'security', null, alias)
    return
  }
  const result = runCommand('secret-tool', ['clear', 'service', ENTRY_PREFIX, 'account', alias], { op: 'delete', alias })
  checkResult('delete', result, 'secret-tool', null, alias)
}

export function newSecret() {
  return randomBytes(SECRET_BYTES)
}

// 只读能力探测：安装/启动凭据守护进程后无需重启插件即可重试
// 用永远不会写入的探针别名做一次 lookup，判断工具与后端是否可用，不返回任何密钥
export function probeKeystore(options = {}) {
  const now = Date.now()
  // cachedOnly：界面取详情时只复用启动链已探测的结果，不为读一次设置而同步起 PowerShell
  if (probeCache && (options.cachedOnly || (!options.force && now - probeCache.at < PROBE_TTL_MS))) return probeCache
  if (options.cachedOnly) return null
  const alias = `${ENTRY_PREFIX}:probe:${machineTag().hash.slice(0, 8)}`
  let result
  try {
    readSecret(alias, { fresh: true })
    result = { available: true, backend: backendName(), tool: toolName(), code: null, reason: null, at: now }
  } catch (error) {
    const env = process.platform === 'linux'
      ? linuxCredentialEnvironment({ force: true, missingTool: error?.code === 'KEYSTORE_TOOL_MISSING' })
      : null
    result = {
      available: false,
      backend: backendName(),
      tool: toolName(),
      code: error?.code ?? 'KEYSTORE_UNAVAILABLE',
      reason: safeErrorText(error),
      ...(env ? { environment: { packageManager: env.packageManager, missingPackages: env.missingPackages, installCommand: env.installCommand } } : {}),
      at: now,
    }
  }
  probeCache = result
  return result
}
