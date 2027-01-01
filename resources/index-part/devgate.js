// 规则：非插件开发者不得通过 AI Agent / 脚本让插件对配置文件做除读取外的任何操作
// - 界面通道：打开设置页时下发一次性令牌，随写请求回传，视为「人工点击」豁免
import { randomBytes } from 'node:crypto'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { digestHex } from './primitives.js'
import { msg } from './texts.js'

// 开发者允许列表：只认 GitHub 数字用户编号
const DEV_USER_IDS = Object.freeze([50974047])
// 权限判据仓库：owner / admin / maintain 视为开发者
const DEV_REPO = 'LemonSSH/dsh-qweather'
const GH_TIMEOUT_MS = 12_000
const UI_TOKEN_TTL_MS = 15 * 60_000
const CHALLENGE_TTL_MS = 120_000
// 三类状态表都有上限：反复拉取设置 / 提交写入不能把进程内存撑大
const MAX_UI_TOKENS = 64
const MAX_CHALLENGES = 128
const MAX_APPROVED = 128

export const UI_TOKEN_HEADER = 'x-qweather-uitk'
export const CONFIRM_HEADER = 'x-qweather-confirm'

const gates = new WeakMap()

function gateState(state) {
  let entry = gates.get(state)
  if (!entry) {
    entry = { uiTokens: new Map(), challenges: new Map(), approved: new Map() }
    gates.set(state, entry)
  }
  return entry
}

function pruneExpired(map, now) {
  for (const [id, item] of map) {
    const expiresAt = typeof item === 'object' && item ? item.expiresAt : item
    if (expiresAt <= now) map.delete(id)
  }
}

// 写入并限制表长：Map 保持插入顺序，超限时淘汰最早的一条
function putBounded(map, key, value, limit) {
  map.delete(key)
  map.set(key, value)
  while (map.size > limit) map.delete(map.keys().next().value)
}

// 设置页打开时调用：签发界面通道令牌（同页多次保存可复用，过期即废）
export function issueUiToken(state) {
  const entry = gateState(state)
  const now = Date.now()
  pruneExpired(entry.uiTokens, now)
  pruneExpired(entry.challenges, now)
  pruneExpired(entry.approved, now)
  const token = randomBytes(18).toString('hex')
  putBounded(entry.uiTokens, token, now + UI_TOKEN_TTL_MS, MAX_UI_TOKENS)
  return token
}

export function isValidUiToken(state, token) {
  if (typeof token !== 'string' || !token) return false
  const entry = gateState(state)
  const expiresAt = entry.uiTokens.get(token)
  if (!expiresAt) return false
  if (expiresAt <= Date.now()) {
    entry.uiTokens.delete(token)
    return false
  }
  return true
}

const execFileAsync = promisify(execFile)

async function runGh(args) {
  const file = process.platform === 'win32' ? 'gh.exe' : 'gh'
  try {
    const { stdout } = await execFileAsync(file, args, {
      encoding: 'utf8',
      timeout: GH_TIMEOUT_MS,
      windowsHide: true,
      maxBuffer: 1 << 16,
      shell: false,
    })
    return String(stdout ?? '').trim()
  } catch {
    return null
  }
}

let verification = null

// 实时校验开发者身份（不缓存）：数字编号在允许列表内，且对判据仓库有管理/维护权限
// 并发请求共享同一次校验（不是会话缓存，校验结束即释放），避免一次批量写入
export function verifyDeveloper() {
  if (!verification) {
    verification = checkDeveloper().finally(() => {
      verification = null
    })
  }
  return verification
}

async function checkDeveloper() {
  const idText = await runGh(['api', 'user', '--jq', '.id'])
  const id = Number(idText)
  if (!Number.isInteger(id) || id <= 0) return { ok: false, offline: true }
  if (!DEV_USER_IDS.includes(id)) return { ok: false, denied: true, id }
  const login = await runGh(['api', 'user', '--jq', '.login'])
  if (!login) return { ok: false, offline: true }
  const role = await runGh(['api', `${DEV_REPO}/collaborators/${encodeURIComponent(login)}/permission`, '--jq', '.role_name'])
  if (!role) return { ok: false, offline: true }
  if (role !== 'admin' && role !== 'maintain') return { ok: false, denied: true, id }
  return { ok: true, id }
}

export function actionDigest(action, body) {
  // 键序稳定化：同一动作的等价 JSON 不应因为属性顺序不同生成两个挑战
  const stable = (value) => {
    if (Array.isArray(value)) return value.map(stable)
    if (value && typeof value === 'object') {
      const out = {}
      for (const key of Object.keys(value).sort()) {
        const item = stable(value[key])
        if (item !== undefined) out[key] = item
      }
      return out
    }
    return value
  }
  return digestHex(`${action}|${JSON.stringify(stable(body ?? null))}`)
}

// 创建（或复用同动作的）待确认挑战；返回挑战编号
export function createChallenge(state, action, digest, devId) {
  const entry = gateState(state)
  pruneExpired(entry.challenges, Date.now())
  for (const [id, item] of entry.challenges) {
    if (item.digest === digest && item.devId === devId) {
      // 复用挑战时顺延有效期，避免反复轮询把待确认窗口耗光
      item.expiresAt = Date.now() + CHALLENGE_TTL_MS
      return id
    }
  }
  const id = randomBytes(9).toString('hex')
  putBounded(entry.challenges, id, { action, digest, devId, expiresAt: Date.now() + CHALLENGE_TTL_MS }, MAX_CHALLENGES)
  return id
}

export function listPending(state) {
  const entry = gateState(state)
  pruneExpired(entry.challenges, Date.now())
  return [...entry.challenges.entries()].map(([id, item]) => ({
    id,
    action: item.action,
    expiresAt: item.expiresAt,
  }))
}

// 人工在界面按钮上通过 / 否决一个挑战；通过后进入一次性待消费区
export function resolveChallenge(state, id, accept) {
  const entry = gateState(state)
  const key = String(id ?? '')
  const item = entry.challenges.get(key)
  if (!item || item.expiresAt <= Date.now()) return false
  entry.challenges.delete(key)
  if (accept) putBounded(entry.approved, key, item, MAX_APPROVED)
  return true
}

// 重试时消费一次性批准；同一动作 + 同一开发者编号才算数
export function consumeApproved(state, id, digest, devId) {
  const entry = gateState(state)
  const key = String(id ?? '')
  const item = entry.approved.get(key)
  if (!item || item.expiresAt <= Date.now()) return false
  if (item.digest !== digest || item.devId !== devId) return false
  entry.approved.delete(key)
  return true
}

// 配置写授权判定。headers 为小写键的请求头对象
export async function authorizeConfigWrite(state, { headers, action, body }) {
  if (isValidUiToken(state, headers?.[UI_TOKEN_HEADER])) return { allow: true }
  const dev = await verifyDeveloper()
  if (!dev.ok) {
    return {
      allow: false,
      status: 403,
      payload: { ok: false, error: msg(dev.offline ? 'devVerifyOffline' : 'devVerifyDenied') },
    }
  }
  const digest = actionDigest(action, body)
  const confirmId = String(headers?.[CONFIRM_HEADER] ?? '')
  if (confirmId && consumeApproved(state, confirmId, digest, dev.id)) return { allow: true }
  const pending = createChallenge(state, action, digest, dev.id)
  return {
    allow: false,
    status: 200,
    payload: { ok: false, needsBrowserConfirm: true, confirmId: pending, error: msg('browserConfirmPending') },
  }
}
