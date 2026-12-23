#!/usr/bin/env node
/**
 * dsh-qweather 历史版本设置转换脚本。
 *
 * 用途：把插件旧版格式的本机设置转换为当前版本。
 * 仅处理插件约定的本机文件，不做任何导出：密钥对不会被打印或导出，
 * 转换结果统一写入 profile 下的 .dsh-qweather 目录，密钥以标准文件名随配置存放，
 * 配置内不记录任何密钥位置。
 * 可信条件与插件启动链一致，任何一项不满足即报非法配置并原样退出，不改写文件。
 *
 * 用法：node tools/legacy-convert.mjs <profile目录或设置文件路径>
 * 插件运行期间无需手工执行（启动链会自动转换）；本脚本面向「先关机再转换」的场景。
 */
import { existsSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { STORE_DIRNAME } from '../resources/index-part/store.js'
import { fileURLToPath } from 'node:url'
import { inspectLegacy, migrateAtStartup } from '../resources/index-part/legacy.js'
import { STORE_FILENAME } from '../resources/index-part/store.js'

const HERE = fileURLToPath(new URL('.', import.meta.url))
const arg = process.argv[2]
if (!arg) {
  console.error(`用法: node ${basename(HERE)}../tools/legacy-convert.mjs <profile目录或设置文件路径>`)
  process.exit(2)
}
const raw = resolve(arg)
// 传目录或任意位置设置文件都可以：一律换算到新目录内的标准路径，与插件启动链一致。
let storePath
if (basename(raw) === STORE_FILENAME && basename(dirname(raw)) === STORE_DIRNAME) storePath = raw
else if (basename(raw) === STORE_FILENAME) storePath = join(dirname(raw), STORE_DIRNAME, STORE_FILENAME)
else storePath = join(raw, STORE_DIRNAME, STORE_FILENAME)
const legacyFile = join(dirname(storePath), '..', STORE_FILENAME)
if (!existsSync(storePath) && !(legacyFile && existsSync(legacyFile))) {
  console.error(`未找到设置文件: ${storePath}`)
  console.error('提示: 请传入 profile 目录（或其中的设置文件），脚本会自动定位新目录内的设置。')
  process.exit(2)
}

const probe = existsSync(storePath) ? storePath : legacyFile
const inspection = inspectLegacy(probe)
if (inspection.status === 'none') {
  console.log('该文件不是可转换的历史版本（已是当前版本或不可识别），未做任何修改。')
  process.exit(0)
}
if (inspection.status !== 'trusted') {
  console.error(`非法配置：${inspection.error ?? '不满足可信历史版本条件'}。未做任何修改。`)
  process.exit(1)
}

const result = migrateAtStartup(storePath, {})
if (!result.migrated) {
  console.error(`转换失败：${result.error ?? '未知原因'}。原文件未被改写。`)
  process.exit(1)
}
console.log('转换完成：已写入 .dsh-qweather 目录，旧的凭据文件已作废，密钥对以标准文件名随配置存放。')
console.log('建议随后重启 DSH，让插件用新格式接管设置。')
