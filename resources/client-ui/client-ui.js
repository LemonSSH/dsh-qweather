/**
 * 和风天气 (QWeather) DSH 插件 · Web UI 入口（精简编排层）。
 *
 * 本目录（resources/client-ui/）是客户端模块的真拆分：
 *   - 入口注册主工厂；每个功能住在自己的 chunk（client.<name>.js）里，
 *     由 DSH 客户端模块加载器按需投放（/plugins/@LemonSSH/dsh-qweather/client.<name>.js）；
 *   - chunk 是「自包含」的经典脚本：工厂体内可同步 require 平台模块（react），
 *     但不得同步 require 其他 chunk——跨模块依赖统一由本入口装配后注入；
 *   - 模块：meta（版本/URL/兜底文案）、styles（CSS）、runtime（共享状态与数据）、
 *     format（数值格式化）、transfer（设置导入/导出）、icons（SVG 天气图标）、
 *     renderbase（基本与通用渲染）、chromium / firefox（按内核二选一的浏览器渲染层）、
 *     chip（胶囊，内容/宽度/字号/温度模式由「设置 → 胶囊」驱动）、
 *     weather（天气小窗，降水统一展示量/概率、无降水不再显示 0 mm，预警卡片默认折叠长文本、时间按定位城市时区显示）、settings（设置窗，含「胶囊」自定义页）、user（设置窗「用量」页）。
 *     history（历史天气独立小窗，跟随天气小窗刷新按钮后的历史按钮打开，随 apiHistory 开关显隐）、
 *
 * 数据来自 Host 半边的同源路由 /qweather/*；私钥只在 Host 进程里。
 * 改动 client.*.js 分片后同步修改本入口注释（改变入口大小/revision），让浏览器重新拉取分片。
 * 修改任一 client.*.js 分片后请一并修改本入口：分块 URL 的 revision 跟随入口内容大小，
 * 仅 touch mtime 或入口不变时浏览器会继续用缓存的旧分片（样式与设置页改动因此不可见）。
 * 设置窗所有页签统一保留等高底部条；维护/关于页不显示保存按钮，卡片标题与说明统一 3px 间距；主色/危险色按钮在设置窗作用域下保持高优先级。
 */

/** 分块缓存的版本戳：与主版本（package.json / client.meta.js）保持同步，测试会校验一致。 */
const CHUNKS_REV = '0.1.15.261228'

/** 语言包最多等多久；超时就用兜底文案先把界面挂上，之后不再阻塞。 */
const UI_TEXT_TIMEOUT_MS = 2500

/** 分片装载失败后再试一轮（Host 换路由 / 热重建的瞬间可能回一版非脚本内容）。 */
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

    /** 等一会儿（不阻塞别的装配工作）。 */
    const after = (ms) => new Promise((resolve) => window.setTimeout(resolve, ms))

    /**
     * 装配全部分片。分片请求是「按 URL 取一段脚本」，Host 侧重建 bundle 路由或桌面转发
     * 换气的那一瞬间可能拿到一版非脚本内容；那种失败是瞬时的，重试一次即可恢复，
     * 否则整个胶囊会因为一次抖动而永久缺席。
     */
    const assemble = async (attempt = 1) => {
      try {
        return await Promise.all(CHUNKS.map((chunk) => require.async(chunk)))
      } catch (error) {
        if (attempt >= CHUNK_ATTEMPTS) throw error
        await after(CHUNK_RETRY_DELAY_MS * attempt)
        return assemble(attempt + 1)
      }
    }

    /** 按内核装载唯一的浏览器渲染层（client.chromium.js 或 client.firefox.js）。 */
    const assembleBrowser = async (chunk, attempt = 1) => {
      try {
        return await require.async(chunk)
      } catch (error) {
        if (attempt >= CHUNK_ATTEMPTS) throw error
        await after(CHUNK_RETRY_DELAY_MS * attempt)
        return assembleBrowser(chunk, attempt + 1)
      }
    }

    /** 语言包读取加超时：接口慢或不可用时不能把胶囊一起拖住。 */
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
        // 只取宿主 locale 原文（zh / en / zh-CN / zh-TW / zh-Hant-HK / en-US…）；
        // DSH 0.4 的 LocaleSnapshot 用 active，旧版用 id / locale / current；
        // 归一成语言码交给 meta.uiLangOf——中文按字形分流，简中 zh、繁中 zh-tw。
        let hostLocale = ''
        try {
          const snapshot = ctx.get('locale')?.getLocale?.()
          hostLocale = String(snapshot?.active ?? snapshot?.id ?? snapshot?.locale ?? snapshot?.current ?? '')
        } catch {
          // 语言信息不可用时留给 uiLangOf 的默认值（中文）。
        }

        let alive = true
        let stopAutoUpdate = null
        ctx.effect(() => () => {
          alive = false
          stopAutoUpdate?.()
        })

        // 按需装配：全部 chunk 就绪后才注册槽位，避免组件用半套依赖渲染。
        assemble()
          .then(([meta, styles, runtime, formatMod, transferMod, iconsMod, baseMod, chipMod, weatherMod, historyMod, settingsMod, userMod]) => {
            if (!alive) return
            // runtime/styles/meta 分片导出纯对象；format/icons/chip 等导出创建函数，
            // 由入口注入依赖后得到实例（chunk 之间不得互相同步 require，依赖全走这里）。
            // 支持任意 locale/<lang>.json；没有对应文件时 loadUiText 会退回中文。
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
                const HistoryWindow = historyMod(runtime, format, browser)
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

                // 先把文案装上再注册槽位，避免组件用空字典渲染；语言包超时/失败也照样注册，
                // 胶囊不会因为一个慢请求永久缺席。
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
            // chunk 缺失或脚本抛错：胶囊缺席但页面其余功能不受影响，留下可读的现场信息。
            // 同时挂到 window 上，便于在控制台/自动化里一眼看到失败原因。
            window.__QWEATHER_CLIENT_ERROR__ = error
            console.error(`[qweather] 客户端模块装配失败（入口 ${CHUNKS_REV}）：`, error)
          })
      },
    }
  },
})
