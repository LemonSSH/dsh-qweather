/**
 * 和风天气 (QWeather) DSH 插件
 *
 * 对外提供两件事：
 *   1. `qweather` 工具：让模型按 action 查询实时天气、逐小时、每日、预警、空气质量、
 *      生活指数、分钟级降水、天文、太阳高度角和城市检索。
 *   2. `/qweather/*` 同源 HTTP 路由：给 Web UI 的天气卡片读摘要、读写配置、导入/导出设置，
 *      以及给 bot 的结构化汇总（/qweather/bot）。
 *
 * 身份认证沿用和风天气官方的 JWT 方案：header 带 alg/kid，
 * payload 带 sub/iat/exp（配置了 developerId 时再带 iss），私钥用于签名。
 * 所有请求走控制台分配的项目专属 API Host。
 *
 * 本文件只是 Host 半边的精简入口（编排层）；具体功能拆在 resources/index-part/：
 *   constants（接口路径/默认值/映射表）、errors（错误类型）、settings（设置归一化）、
 *   primitives（底层工具常量）、keystore（系统托管存储接入）、
 *   auth（JWT 签名）、request（HTTP 调用与缓存）、format（格式化）、location（位置解析）、
 *   fetch（接口取数）、reports（11 个 action 报告）、summary（UI 摘要）、
 *   bot（bot 结构化汇总）、store（独立设置文件）、legacy（历史版本一次性转换）、
 *   devgate（写通道门槛）、export（跨机迁移文档）、
 *   transfer（设置导入 / 导出）、texts（上屏提示语，读 locale 的 msg / codes 段）、
 *   routes（HTTP 路由）、tool（工具定义）。
 */
import { readSettings } from './resources/index-part/settings.js'
import { resolveStorePath, readStore } from './resources/index-part/store.js'
import { probeKeystore } from './resources/index-part/keystore.js'
import { migrateAtStartup } from './resources/index-part/legacy.js'
import { clearAuth } from './resources/index-part/auth.js'
import { toolDefinition } from './resources/index-part/tool.js'
import { routeHandler } from './resources/index-part/routes.js'
import { msg, setMessagesLang } from './resources/index-part/texts.js'

export const name = 'qweather'
export const inject = ['tools']

export function apply(ctx, _config) {
  // 设置只从 <profile>/.dsh-qweather/dsh-qweather-userprofile.yml 读取（旧位置的文件会在启动链里被自动搬过来）。
  // 行 config（profile 的 cordis.patch.yml）不参与任何设置：插件既不读它，也不写它。
  const store = resolveStorePath(ctx)
  const state = {
    token: '',
    tokenExpiresAt: 0,
    key: null,
    keySource: '',
    cache: new Map(),
    inflight: new Map(),
    // 用量月样本的持久化目录由 store.path 推导，必须在初始 state 上带上。
    storePath: store.path,
  }
  // 进程启动链上的一次性动作：若本机存在可信的历史版本配置，先转换再读取。
  // 只在这里触发——界面重载、保存、导入导出都不会走这条迁移路径。
  if (store.path) {
    const migration = migrateAtStartup(store.path, { onMigrated: () => clearAuth(state) })
    if (migration.migrated) store.migrated = true
  }
  const fileState = store.path ? readStore(store.path) : { exists: false, data: null, error: null }
  if (fileState.error) store.error = fileState.error
  const settings = readSettings(fileState.data ?? {}, store.path)
  // 提示语字典与界面文案用同一个语言设置，英文界面下不再冒中文提示。
  setMessagesLang(settings.apiLang)
  // 启动链只做一次只读能力探测：首启尚无设置文件时也能提前显示凭据后端不可用。
  const keystore = probeKeystore()
  if (!keystore.available && !store.error) store.error = msg('keystoreUnavailable', { reason: keystore.reason })
  let disposeTool = null
  const refreshTool = () => {
    if (disposeTool) disposeTool()
    disposeTool = ctx.tools.register(toolDefinition(state, settings))
  }
  ctx.effect(refreshTool, 'qweather: qweather tool')
  state.refreshTool = refreshTool

  const registerRoutes = (scope) => {
    const handler = routeHandler(settings, state, store)
    return scope.effect(
      () =>
        scope.webServer.register({
          kind: 'prefix',
          path: '/qweather',
          // 显式接入 DSH 路由准入：由 WebServer 的 webserver/authorize 完成
          // 凭据与来源策略决策，并把准入 Peer 作为第三个参数传给 handler。
          auth: 'required',
          handler,
        }),
      'qweather: /qweather routes',
    )
  }

  // webServer 只存在于 Web profile：用可选注入，缺失时工具仍然可用。
  if (typeof ctx.inject === 'function') {
    ctx.inject(['webServer'], registerRoutes)
  } else if (ctx.get('webServer')) {
    registerRoutes(ctx)
  }
}
