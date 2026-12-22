/**
 * dsh-qweather Host 模块：在线升级检查（只检查，不自动安装）。
 * 默认读仓库里的 version.json（GitHub 页面地址自动转成 raw 文件地址）；
 * 独立设置文件里的 updateUrl 可指向自有发行渠道；行 config 不参与。
 * 读不到、内容不合法或版本与本地一致都按「已是最新」处理；结果按小时缓存。
 */
import {
  PLUGIN_VERSION, UPDATE_URL, UPDATE_TTL_MS, UPDATE_TIMEOUT_MS, USER_AGENT,
} from './constants.js'
import { normalizeSecureUrl } from './url-guard.js'
import { proxiedFetch } from './proxy.js'

/** version.json 响应体上限：避免异常端点返回超大文本。 */
const MAX_UPDATE_BYTES = 128 * 1024

/** '0.0.20+261218' → [0, 0, 20]；非数字段按 0 处理，比较不抛错。 */
export function versionParts(value) {
  const main = String(value ?? '').replace(/^v/i, '').split('+')[0]
  return main.split(/[.\-]/).map((part) => {
    const number = Number.parseInt(part, 10)
    return Number.isFinite(number) ? number : 0
  })
}

/**
 * 正数表示 left 更新，0 相同，负数表示 right 更新。
 * 只比前三段语义版本；'0.0.20.261218' 与 release tag '0.0.20+261218' 视为同一版。
 */
export function compareVersions(left, right) {
  const a = versionParts(left).slice(0, 3)
  const b = versionParts(right).slice(0, 3)
  for (let index = 0; index < Math.max(a.length, b.length); index += 1) {
    const delta = (a[index] ?? 0) - (b[index] ?? 0)
    if (delta) return delta
  }
  return 0
}

/**
 * GitHub 页面地址 → raw.githubusercontent.com 候选地址。
 * 同时兼容两种写法：
 *   仓库根目录下的 release/latest/version.json（默认分支）
 *   release 分支下的 latest/version.json
 * 非 GitHub 地址原样返回，交给部署方自己的服务。
 */
export function updateCandidates(url) {
  const text = String(url ?? '').trim()
  if (!text) return []
  let parsed
  try {
    parsed = new URL(text)
  } catch {
    return []
  }
  const fallback = normalizeSecureUrl(text)
  if (parsed.hostname !== 'github.com') return fallback ? [fallback] : []
  const parts = parsed.pathname.split('/').filter(Boolean)
  if (parts.length < 3) return fallback ? [fallback] : []
  const [owner, repo, ...rest] = parts
  const ownerPart = encodeURIComponent(owner)
  const repoPart = encodeURIComponent(repo)
  const pathPart = rest.map((segment) => encodeURIComponent(segment)).join('/')
  const branchPart = encodeURIComponent(rest[0])
  const branchPath = rest.slice(1).map((segment) => encodeURIComponent(segment)).join('/')
  return Array.from(new Set([
    `https://raw.githubusercontent.com/${ownerPart}/${repoPart}/HEAD/${pathPart}`,
    `https://raw.githubusercontent.com/${ownerPart}/${repoPart}/${branchPart}/${branchPath}`,
  ].map((candidate) => normalizeSecureUrl(candidate)).filter((candidate) => candidate && !candidate.endsWith('/'))))
}

function parseVersionDocument(document) {
  const latestVersion = String(
    document?.version ?? document?.plugin_version ?? document?.tag_name ?? document?.tag ?? '',
  ).trim()
  return {
    latestVersion,
    // 远端 JSON 不可信：外链只允许 https 公网地址，避免 javascript: 等危险协议进入界面。
    url: normalizeSecureUrl(document?.releaseUrl ?? document?.url ?? document?.html_url),
    notes: String(document?.notes ?? document?.body ?? '').slice(0, 2000),
  }
}

function latestResult({ latestVersion = '', url = '', notes = '', unreachable = false } = {}) {
  const usable = Boolean(latestVersion)
  return {
    ok: true,
    available: usable && compareVersions(latestVersion, PLUGIN_VERSION) > 0,
    currentVersion: PLUGIN_VERSION,
    latestVersion: usable ? latestVersion : PLUGIN_VERSION,
    url,
    notes,
    unreachable: unreachable || !usable,
  }
}

export async function checkUpdate(state, settings, fetchImpl = null) {
  // 双重校验：设置读取时已归一化，这里再兜一次，阻止内网 / 非 https 地址。
  const allowFakeIp = settings?.allowFakeIp !== false
  const configured = normalizeSecureUrl(settings?.updateUrl || UPDATE_URL, { allowFakeIp })
  const cacheKey = `update:${configured}`
  const hit = state?.cache?.get(cacheKey)
  if (hit && hit.expiresAt > Date.now()) return hit.value

  // 没有配置入口、地址读不通或内容不可解析时都按「已是最新」返回，不报错。
  if (!configured) {
    const result = latestResult({ unreachable: true })
    state?.cache?.set(cacheKey, { value: result, expiresAt: Date.now() + UPDATE_TTL_MS })
    return result
  }

  let document = null
  for (const candidate of updateCandidates(configured)) {
    try {
      const headers = { accept: 'application/json, text/plain', 'user-agent': USER_AGENT }
      const response = fetchImpl
        ? await fetchImpl(candidate, { headers, redirect: 'error', signal: AbortSignal.timeout(UPDATE_TIMEOUT_MS) })
        : await proxiedFetch(candidate, settings, {
          headers,
          timeout: UPDATE_TIMEOUT_MS,
          maxBytes: MAX_UPDATE_BYTES,
        })
      if (!response.ok) continue
      const body = await response.text()
      if (Buffer.byteLength(body, 'utf8') > MAX_UPDATE_BYTES) continue
      const payload = JSON.parse(body)
      if (payload && typeof payload === 'object' && !Array.isArray(payload)) {
        document = payload
        break
      }
    } catch {
      // 换下一个候选地址；全部失败时统一按「已是最新」处理。
    }
  }

  const parsed = document ? parseVersionDocument(document) : {}
  const result = latestResult({ ...parsed, unreachable: !document })
  state?.cache?.set(cacheKey, { value: result, expiresAt: Date.now() + UPDATE_TTL_MS })
  return result
}
