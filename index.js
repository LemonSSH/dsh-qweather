// 和风天气 (QWeather) DSH 插件对外提供两件事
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
  // 设置只从 <profile>/.dsh-qweather/dsh-qweather-userprofile.yml 读取（旧位置的文件会在启动链里被自动搬过来）
  const store = resolveStorePath(ctx)
  const state = {
    token: '',
    tokenExpiresAt: 0,
    key: null,
    keySource: '',
    cache: new Map(),
    inflight: new Map(),
    // 用量月样本的持久化目录由 store.path 推导，必须在初始 state 上带上
    storePath: store.path,
  }
  // 进程启动链上的一次性动作：若本机存在可信的历史版本配置，先转换再读取
  if (store.path) {
    const migration = migrateAtStartup(store.path, { onMigrated: () => clearAuth(state) })
    if (migration.migrated) store.migrated = true
  }
  const fileState = store.path ? readStore(store.path) : { exists: false, data: null, error: null }
  if (fileState.error) store.error = fileState.error
  const settings = readSettings(fileState.data ?? {}, store.path)
  // 提示语字典与界面文案用同一个语言设置，英文界面下不再冒中文提示
  setMessagesLang(settings.apiLang)
  // 启动链只做一次只读能力探测：首启尚无设置文件时也能提前显示凭据后端不可用
  const keystore = probeKeystore()
  if (!keystore.available && !store.error) store.error = msg('keystoreUnavailable', { reason: keystore.reason })
  let disposeTool = null
  const disposeCurrentTool = () => {
    if (!disposeTool) return
    const dispose = disposeTool
    disposeTool = null
    dispose()
  }
  const refreshTool = () => {
    disposeCurrentTool()
    disposeTool = ctx.tools.register(toolDefinition(state, settings))
  }
  ctx.effect(() => {
    refreshTool()
    return disposeCurrentTool
  }, 'qweather: qweather tool')
  state.refreshTool = refreshTool

  const registerRoutes = (scope) => {
    const handler = routeHandler(settings, state, store)
    return scope.effect(
      () =>
        scope.webServer.register({
          kind: 'prefix',
          path: '/qweather',
          // 凭据与来源策略决策，并把准入 Peer 作为第三个参数传给 handler
          auth: 'required',
          handler,
        }),
      'qweather: /qweather routes',
    )
  }

  // webServer 只存在于 Web profile：用可选注入，缺失时工具仍然可用
  if (typeof ctx.inject === 'function') {
    ctx.inject(['webServer'], registerRoutes)
  } else if (ctx.get('webServer')) {
    registerRoutes(ctx)
  }
}
