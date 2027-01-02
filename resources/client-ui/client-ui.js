// 仅 touch mtime 或入口不变时浏览器会继续用缓存的旧分片（样式与设置页改动因此不可见）

// 分块缓存的版本戳：与主版本（package.json / client.meta.js）保持同步，测试会校验一致
const CHUNKS_REV = '0.1.15.261228'

// 语言包最多等多久；超时就用兜底文案先把界面挂上，之后不再阻塞
const UI_TEXT_TIMEOUT_MS = 2500

// 分片装载失败后再试一轮（Host 换路由 / 热重建的瞬间可能回一版非脚本内容）
const CHUNK_RETRY_DELAY_MS = 300
const CHUNK_ATTEMPTS = 2

window.__ModuleLoader__.load({
  id: '@LemonSSH/dsh-qweather',
  factory(require) {
    const CHUNKS = [
      './client.meta.js',
      './client.styles.js',
      './client.runtime.js',
      './client.format.js',
      './client.transfer.js',
      './client.icons.js',
      './client.renderbase.js',
      './client.chip.js',
      './client.weather.js',
      './client.history.js',
      './client.settings.js',
      './client.user.js',
    ]

    const after = (ms) => new Promise((resolve) => window.setTimeout(resolve, ms))

    // 统一的分片装载重试。Host 侧重建 bundle 路由或桌面转发换气的瞬间可能拿到一版非脚本内容；那种失败是瞬时的，重试一次即可恢复，否则胶囊会永久缺席
    const withRetry = async (load, attempt = 1) => {
      try {
        return await load()
      } catch (error) {
        if (attempt >= CHUNK_ATTEMPTS) throw error
        await after(CHUNK_RETRY_DELAY_MS * attempt)
        return withRetry(load, attempt + 1)
      }
    }

    // 装配全部分片；按内核装载唯一的浏览器渲染层走同一个重试通道
    const assemble = () => withRetry(() => Promise.all(CHUNKS.map((chunk) => require.async(chunk))))
    const assembleBrowser = (chunk) => withRetry(() => require.async(chunk))

    // 语言包读取加超时：接口慢或不可用时不能把胶囊一起拖住
    const withTimeout = (promise, fallback) =>
      new Promise((resolve) => {
        const finish = (value) => {
          window.clearTimeout(timer)
          resolve(value)
        }
        const timer = window.setTimeout(() => finish(fallback), UI_TEXT_TIMEOUT_MS)
        promise.then(finish, () => finish(fallback))
      })

    return {
      inject: ['slots'],
      apply(ctx) {
        // 只取宿主 locale 原文（zh / en / zh-CN / zh-TW / zh-Hant-HK / en-US…）
        let hostLocale = ''
        try {
          const snapshot = ctx.get('locale')?.getLocale?.()
          hostLocale = String(snapshot?.active ?? snapshot?.id ?? snapshot?.locale ?? snapshot?.current ?? '')
        } catch {
          // 语言信息不可用时留给 uiLangOf 的默认值（中文）
        }

        let alive = true
        let stopAutoUpdate = null
        ctx.effect(() => () => {
          alive = false
          stopAutoUpdate?.()
        })

        // 按需装配：全部 chunk 就绪后才注册槽位，避免组件用半套依赖渲染
        assemble()
          .then(([meta, styles, runtime, formatMod, transferMod, iconsMod, baseMod, chipMod, weatherMod, historyMod, settingsMod, userMod]) => {
            if (!alive) return
            // 由入口注入依赖后得到实例（chunk 之间不得互相同步 require，依赖全走这里）
            const lang = meta.uiLangOf(hostLocale)
            runtime.setLang(lang)
            const format = formatMod(runtime)
            const transfer = transferMod(runtime, format, meta)
            const icons = iconsMod(runtime)
            const browserChunk = baseMod.isFirefox() ? './client.firefox.js' : './client.chromium.js'
            const base = baseMod(runtime, styles.CSS)
            return assembleBrowser(browserChunk)
              .then((browserMod) => {
                if (!alive) return
                const browser = browserMod(base, runtime)
                const WeatherChip = chipMod(runtime, format, icons, styles.CSS, browser)
                const HistoryWindow = historyMod(runtime, format, browser, meta)
                const WeatherWindow = weatherMod(runtime, format, icons, browser, meta, transfer)
                const usage = userMod(runtime, format)
                const SettingsWindow = settingsMod(runtime, format, icons, browser, meta, transfer, usage)

                const register = () => {
                  if (!alive) return
                  const slots = [
                    ['conversation.composer.dock', { id: 'qweather', order: 20, label: runtime.T.title }, WeatherChip],
                    ['shell.overlay', { id: 'qweather-window', order: 20, label: runtime.T.title }, WeatherWindow],
                    ['shell.overlay', { id: 'qweather-settings', order: 21, label: `${runtime.T.title} ${runtime.T.settings}` }, SettingsWindow],
                    ['shell.overlay', { id: 'qweather-history', order: 22, label: `${runtime.T.title} ${runtime.T.history}` }, HistoryWindow],
                  ]
                  for (const [name, options, Component] of slots) {
                    ctx.slots.inject(name, () => ctx.slots.register({ name, ...options }, Component))
                  }
                }

                // 先把文案装上再注册槽位，避免组件用空字典渲染；语言包超时/失败也照样注册，胶囊不会因为一个慢请求永久缺席
                withTimeout(runtime.loadUiText(lang), meta.FALLBACK).then((ui) => {
                  if (!alive) return
                  runtime.setUiText(ui)
                  runtime.notify()
                  register()
                  stopAutoUpdate = runtime.stopAutoUpdate
                  runtime.startAutoUpdate()
                })
              })
          })
          .catch((error) => {
            // chunk 缺失或脚本抛错：胶囊缺席但页面其余功能不受影响，留下可读的现场信息
            window.__QWEATHER_CLIENT_ERROR__ = error
            console.error(`[qweather] 客户端模块装配失败（入口 ${CHUNKS_REV}）：`, error)
          })
      },
    }
  },
})
