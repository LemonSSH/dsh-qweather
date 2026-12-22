/**
 * dsh-qweather Host 模块：设置导入 / 导出。
 *
 * 导出沿用独立设置文件的受保护格式：一份 `.yml`（正文受保护）加一份同名 `.key`。
 * 导出时用一次性密钥和固定上下文重新保护，所以文件与来源机器、profile 目录无关；
 * 导入时会用目标 profile 的密钥重新写回，设置立即热更新，无需重启插件。
 *
 * 导入同时兼容「profile 里现成的受保护设置文件」：按源文件路径与目标 profile
 * 两套上下文尝试解密，两处目录同名（例如都用 desktop）时也可直接恢复。
 */
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { normalizeHost, readSettings } from './settings.js'
import { normalizeSecureUrl } from './url-guard.js'
import { safeErrorText } from './errors.js'
import {
  STORE_KEYS, RESET_VALUES, exportStore, importStore, readStore, writeStore, storeContext,
  STORE_FILENAME as EXPORT_YML_NAME,
  KEY_FILENAME as EXPORT_KEY_NAME,
} from './store.js'
import { clearAuth, invalidKeyMessage } from './auth.js'
import { msg, setMessagesLang } from './texts.js'

/** 同一份设置重复导出时复用同一对文件的时间窗：浏览器拦下第二个下载后，再点一次能拿到配套文件。 */
const EXPORT_REUSE_MS = 5 * 60_000
/** 私钥文件体积上限，避免被误导到超大文件后整段读进设置导出。 */
const MAX_PRIVATE_KEY_BYTES = 64 * 1024
/** 导入文本上限：防止超大 .yml/.key 造成解析开销。 */
const MAX_IMPORT_YML = 256 * 1024
const MAX_IMPORT_KEY = 4096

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

/**
 * 私钥只配置了路径时，把文件内容读进来再导出，否则换一台机器就没有私钥了。
 * 读不到不阻断导出：用户仍可导出其余设置，之后再单独导入私钥。
 */
async function inlinePrivateKey(raw) {
  if (raw.privateKey || !raw.privateKeyPath) return
  try {
    const content = await readFile(raw.privateKeyPath, 'utf8')
    if (Buffer.byteLength(content, 'utf8') > MAX_PRIVATE_KEY_BYTES) return
    const text = content.trim()
    // 只有确为 PEM 私钥才内联导出，避免把被误配的任意文件内容带进导出包。
    if (!/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/.test(text)) return
    raw.privateKey = text
    raw.privateKeyPath = ''
  } catch {
    // 保留原路径，导入后可在「凭据」页重新选择私钥；错误文案可能含路径，不向上透传。
  }
}

/** 导出：返回两个文件的文本内容，由界面触发下载。 */
export async function exportSettings({ settings, store, state }) {
  try {
    // 设置文件当前读不出来时不能拿行 config 的默认值冒充用户设置。
    const live = store?.path ? readStore(store.path) : null
    if (live?.error) return { ok: false, error: msg('exportFailed', { reason: live.error }) }
    const raw = exportValues(settings)
    await inlinePrivateKey(raw)
    // 设置没变时复用刚生成的文件对：用户再点一次导出，拿到的 .key 与上次的 .yml 仍然配套。
    const signature = createHash('sha256').update(JSON.stringify(raw)).digest('hex')
    if (state?.lastExport && state.lastExport.signature === signature && Date.now() - state.lastExport.at < EXPORT_REUSE_MS) {
      return state.lastExport.result
    }
    const pair = exportStore(raw)
    const result = {
      ok: true,
      files: [
        { name: EXPORT_YML_NAME, content: pair.yml },
        { name: EXPORT_KEY_NAME, content: pair.key },
      ],
    }
    if (state) state.lastExport = { signature, at: Date.now(), result }
    return result
  } catch (error) {
    return { ok: false, error: msg('exportFailed', { reason: safeErrorText(error) }) }
  }
}

/**
 * 导入：解开 .yml + .key → 校验 → 整体写回设置文件并热更新。
 * 未出现在导入文件里的字段回到出厂值，避免把当前机器上的旧凭据混进恢复结果。
 */
export async function importSettings(body, hooks = {}) {
  const { state, settings, store } = hooks
  const yml = typeof body?.yml === 'string' ? body.yml : ''
  const key = typeof body?.key === 'string' ? body.key : ''
  const sourcePath = typeof body?.sourcePath === 'string' ? body.sourcePath : ''
  if (!yml.trim()) return { ok: false, error: msg('importNoFile') }
  if (Buffer.byteLength(yml, 'utf8') > MAX_IMPORT_YML || Buffer.byteLength(key, 'utf8') > MAX_IMPORT_KEY) {
    return { ok: false, error: msg('bodyTooLarge') }
  }

  const contexts = []
  if (sourcePath) contexts.push(storeContext(sourcePath))
  if (store?.path) contexts.push(storeContext(store.path))
  const parsed = importStore(yml, key, contexts)
  if (parsed.error) return { ok: false, error: parsed.error }
  const data = parsed.data
  if (!data || typeof data !== 'object') return { ok: false, error: msg('importEmpty') }
  // 至少要有一个已知设置字段：否则选错一个普通 YAML 也会被当成「空设置」清空凭据。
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
  if (store?.path) {
    try {
      writeStore(store.path, restored)
    } catch (error) {
      return { ok: false, error: msg('writeStoreFailed', { reason: safeErrorText(error) }) }
    }
    Object.assign(settings, readSettings(restored))
    setMessagesLang(settings.apiLang)
    store.error = null
    clearAuth(state)
    state.cache.clear()
    return { ok: true, store: 'file', imported }
  }

  // 设置只存于 dsh-qweather-userprofile.yml；拿不到配置目录时直接报错，
  // 绝不回退去写 profile 的 cordis.patch.yml 行 config。
  return { ok: false, error: msg('noStoreDir') }
}
