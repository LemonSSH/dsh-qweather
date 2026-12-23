/**
 * dsh-qweather Host 模块：会上屏的提示语文案表。
 *
 * 以前这些中文串硬编码在 routes / store / request / location / auth / summary 里，
 * 英文界面下照样冒中文。现在统一按插件「语言」设置（settings.apiLang）取
 * locale/<lang>.json 的 msg 与 codes 段：**中文为主**（源文件是 locale/zh-cn.json，
 * 语言码仍是 `zh`，文件名与 zh-tw.json 相对应），
 * en.json 同步翻译；缺语言回退 zh，缺键回退键名，永远不返回 undefined。
 *
 * 只收「人看得到的提示」；工具报告（reports.js / fetch.js / location.js 的地点提示等）
 * 是给模型读的，仍按 apiLang 走接口语言，不在这份表里。
 */
import { readFileSync, statSync } from 'node:fs'
import { normalizeLocaleCode, localeFileOf } from './constants.js'

const LOCALE_DIR = new URL('../../locale/', import.meta.url)
const FALLBACK_LANG = 'zh'

/** 语言包按「路径 + mtime + size」缓存，手工改 locale/*.json 后 mtime 变化即自动失效。 */
const packs = new Map()
let currentLang = FALLBACK_LANG

function safeLang(code) {
  return normalizeLocaleCode(code) || FALLBACK_LANG
}

function loadPack(code) {
  // 缓存按文件名分键：语言码 `zh` 与 `zh-cn` 都落到 zh-cn.json，只留一份解析结果。
  const name = localeFileOf(code)
  const file = new URL(`${name}.json`, LOCALE_DIR)
  let stamp = ''
  try {
    const info = statSync(file)
    stamp = `${info.mtimeMs}|${info.size}`
  } catch {
    return null
  }
  const hit = packs.get(name)
  if (hit && hit.stamp === stamp) return hit.pack
  try {
    const dict = JSON.parse(readFileSync(file, 'utf8'))
    const pack = { msg: dict.msg ?? {}, codes: dict.codes ?? {} }
    packs.set(name, { stamp, pack })
    return pack
  } catch {
    // 读取/解析失败不缓存，下次照常重试；回退链在下面统一处理。
    return null
  }
}

function packOf(lang) {
  return loadPack(lang) ?? loadPack(FALLBACK_LANG) ?? { msg: {}, codes: {} }
}

/** 由入口在挂载、保存、重置后调用：与界面文案用的是同一个语言设置。 */
export function setMessagesLang(next) {
  currentLang = safeLang(next)
  return currentLang
}

function fill(text, params) {
  if (!params) return text
  return String(text).replace(/\{(\w+)\}/g, (whole, name) => (name in params ? String(params[name]) : whole))
}

/**
 * 取一条提示语：当前语言 → zh → 键名本身。
 * @param {string} key msg 段的键
 * @param {Record<string, string|number>} [params] `{name}` 占位符的取值
 */
export function msg(key, params) {
  const current = packOf(currentLang)
  const text = current.msg[key] ?? loadPack(FALLBACK_LANG)?.msg?.[key] ?? key
  return fill(text, params)
}

/** 和风接口错误码的解释文案（codes 段），取不到返回 null，由调用方兜底。 */
export function codeMessage(code) {
  const current = packOf(currentLang)
  const value = current.codes[String(code)] ?? loadPack(FALLBACK_LANG)?.codes?.[String(code)]
  return value ?? null
}
