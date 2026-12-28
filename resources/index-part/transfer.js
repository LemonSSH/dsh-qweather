/**
 * dsh-qweather Host 模块：设置导出 / 导入。
 *
 * 导出文件是自包含的单字段文档，可在任意机器导入；私钥从不随导出走，
 * 换机后需在新机器重新导入或生成密钥对。
 * 导入通道一律拒收旧版本格式：只认当前导出文档的规范结构，任何一项不符即报非法配置。
 */
import { normalizeHost, readSettings } from './settings.js'
import { normalizeSecureUrl } from './url-guard.js'
import { cleanProxyUrl, MAX_AUTH_LENGTH } from './proxy.js'
import { safeErrorText } from './errors.js'
import { STORE_KEYS, RESET_VALUES, readStore, writeStore, STORE_FILENAME as EXPORT_YML_NAME } from './store.js'
import { buildExport, readExport } from './export.js'
import { clearAuth, invalidKeyMessage } from './auth.js'
import { msg, setMessagesLang } from './texts.js'
import { digestHex } from './primitives.js'

/** 同一份设置重复导出时复用同一份文件的时间窗，避免重复下载相同内容。 */
const EXPORT_REUSE_MS = 5 * 60_000
/** 导入文本上限：防止超大文件造成解析开销。 */
const MAX_IMPORT_YML = 256 * 1024

/** 按设置文件的字段收集当前生效值：导出什么，导入端就恢复什么。 */
function exportValues(settings) {
  const raw = {}
  for (const key of STORE_KEYS) {
    const value = settings[key]
    if (value === undefined || value === null) continue
    raw[key] = value
  }
  return raw
}

/** 导出：返回设置文件内容，由界面触发下载。 */
export async function exportSettings({ settings, store, state }) {
  try {
    // 设置文件当前读不出来时不能拿内存值冒充用户设置。
    const live = store?.path ? readStore(store.path) : null
    if (live?.error) return { ok: false, error: msg('exportFailed', { reason: live.error }) }
    const raw = exportValues(settings)
    // 设置没变时复用刚生成的文件：用户再点一次导出，不会重复下载同一份内容。
    const signature = digestHex(JSON.stringify(raw))
    if (state?.lastExport && state.lastExport.signature === signature && Date.now() - state.lastExport.at < EXPORT_REUSE_MS) {
      return state.lastExport.result
    }
    const yml = buildExport(raw)
    const result = {
      ok: true,
      files: [{ name: EXPORT_YML_NAME, content: yml }],
    }
    if (state) state.lastExport = { signature, at: Date.now(), result }
    return result
  } catch (error) {
    return { ok: false, error: msg('exportFailed', { reason: safeErrorText(error) }) }
  }
}

/** 未出现在导入文件里的字段回到出厂值，避免把当前机器上的旧凭据混进恢复结果。 */
export async function importSettings(body, hooks = {}) {
  const { state, settings, store } = hooks
  const yml = typeof body?.yml === 'string' ? body.yml : ''
  if (!yml.trim()) return { ok: false, error: msg('importNoFile') }
  if (Buffer.byteLength(yml, 'utf8') > MAX_IMPORT_YML) {
    return { ok: false, error: msg('bodyTooLarge') }
  }

  const parsed = readExport(yml)
  if (parsed.error) return { ok: false, error: parsed.error }
  const data = parsed.data
  if (!data || typeof data !== 'object') return { ok: false, error: msg('importEmpty') }
  // 至少要有一个已知设置字段：否则选错一个普通文件也会被当成「空设置」清空凭据。
  const imported = STORE_KEYS.filter((name) => Object.prototype.hasOwnProperty.call(data, name))
  if (!imported.length) return { ok: false, error: msg('importEmpty') }
  const invalid = invalidKeyMessage(data)
  if (invalid) return { ok: false, error: invalid }

  // 只恢复白名单字段，忽略导入文件里可能夹带的未知键（含 __proto__）。
  const restored = { ...RESET_VALUES }
  for (const name of STORE_KEYS) {
    if (Object.prototype.hasOwnProperty.call(data, name)) restored[name] = data[name]
  }
  const allowFakeIp = restored.allowFakeIp !== false
  if (restored.apiHost && !normalizeHost(restored.apiHost, { allowFakeIp })) {
    return { ok: false, error: msg('invalidApiHost') }
  }
  restored.apiHost = normalizeHost(restored.apiHost, { allowFakeIp })
  restored.updateUrl = normalizeSecureUrl(restored.updateUrl, { allowFakeIp })
  // 代理地址与凭据同样按界面保存的规则校验：畸形代理串或超长凭据一律整份拒绝，
  // 不做静默丢弃，避免导入后网络行为与用户预期不一致。
  for (const [name, kind] of [['httpProxy', 'http'], ['socks5Proxy', 'socks5']]) {
    if (restored[name] && (typeof restored[name] !== 'string' || !cleanProxyUrl(restored[name], kind))) {
      return { ok: false, error: msg('invalidProxy') }
    }
  }
  for (const name of ['httpProxyUsername', 'httpProxyPassword', 'socks5ProxyUsername', 'socks5ProxyPassword']) {
    if (String(restored[name] ?? '').length > MAX_AUTH_LENGTH) {
      return { ok: false, error: msg('invalidProxy') }
    }
  }
  // 统一过一遍设置归一化（代理去内嵌凭据、数值限幅、枚举回默认），只写回白名单字段。
  const normalized = readSettings(restored, store?.path ?? '')
  const saved = {}
  for (const name of STORE_KEYS) saved[name] = normalized[name]
  if (store?.path) {
    try {
      writeStore(store.path, saved)
    } catch (error) {
      return { ok: false, error: msg('writeStoreFailed', { reason: safeErrorText(error) }) }
    }
    Object.assign(settings, normalized)
    setMessagesLang(settings.apiLang)
    state?.refreshTool?.()
    store.error = null
    clearAuth(state)
    state.cache.clear()
    return { ok: true, store: 'file', imported }
  }

  // 设置只存于 dsh-qweather-userprofile.yml；拿不到配置目录时直接报错，
  // 绝不回退去写 profile 的 cordis.patch.yml 行 config。
  return { ok: false, error: msg('noStoreDir') }
}
