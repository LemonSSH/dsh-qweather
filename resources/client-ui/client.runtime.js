// dsh-qweather Web UI 模块：共享状态与数据获取
window.__ModuleLoader__.load({
  id: '@LemonSSH/dsh-qweather',
  chunk: 'client.runtime.js',
  factory(require) {
    const React = require('react')
    // 当前语言字典，加载完成后整份替换内容
    const T = {}
    let currentLang = 'zh'
    let uiReady = false
    // 界面通道凭据：随设置详情下发，写请求带回即按人工点击通道处理
    const UI_TOKEN_HEADER = 'x-qweather-uitk'
    // 服务端令牌 15 分钟过期；界面提前 12 分钟刷新，避免长开页面后写请求拿到 403
    const UI_TOKEN_TTL_MS = 12 * 60_000
    let uiToken = ''
    let uiTokenAt = 0
    let uiTokenInflight = null

    const store = {
      data: null,
      error: '',
      pending: true,
      weatherOpen: false,
      settingsOpen: false,
      historyOpen: false,
      tab: 'display',
      detected: { status: 'idle', source: '', ipFamily: '', place: null },
      windowRect: null,
      detectedDismissed: false,
      update: { busy: false, result: null, error: '', checkedAt: 0 },
    }
    const listeners = new Set()
    let snapshotVersion = 0
    let inflight = null
    let inflightForce = false
    // 最近一次成功拿到摘要载荷的时刻：Host 缓存命中时 updatedAt 不变，
    // 被动刷新仍需按此时间戳节流，避免 cacheMinutes > refreshMinutes 时每帧打接口
    let lastSummaryFetchAt = 0
    let detecting = null
    let locateHint = ''
    let updateInflight = null
    let updateTimer = null

    function notify() {
      snapshotVersion += 1
      for (const listener of [...listeners]) listener()
    }

    function subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    }

    function patch(part) {
      Object.assign(store, part)
      notify()
    }

    // 三个浮窗互斥打开：共用一套开关逻辑，避免重复 patch 与文案重载
    function setOpen(which, value) {
      if (store[which] === value) return
      patch({
        [which]: value,
        weatherOpen: which === 'weatherOpen' ? value : value ? false : store.weatherOpen,
        settingsOpen: which === 'settingsOpen' ? value : value ? false : store.settingsOpen,
        historyOpen: which === 'historyOpen' ? value : value ? false : store.historyOpen,
      })
      if (value) {
        // 凭据缺失时直接落到「凭据」页，否则留在「显示」
        if (which === 'settingsOpen' && store.data?.configured === false) patch({ tab: 'credentials' })
        reloadUiText()
      }
    }

    const setWeatherOpen = (value) => setOpen('weatherOpen', value)
    const setSettingsOpen = (value) => setOpen('settingsOpen', value)
    const setHistoryOpen = (value) => setOpen('historyOpen', value)

    function setUiToken(value) {
      uiToken = typeof value === 'string' ? value : ''
      uiTokenAt = uiToken ? Date.now() : 0
    }

    // 让写请求拿到/刷新界面令牌：首次使用不打开设置页也能导入配置
    async function ensureUiToken(force = false) {
      if (!force && uiToken && Date.now() - uiTokenAt < UI_TOKEN_TTL_MS) return uiToken
      if (uiTokenInflight) return uiTokenInflight
      uiTokenInflight = (async () => {
        try {
          const payload = await callJson('/qweather/settings')
          if (typeof payload?.uiToken === 'string' && payload.uiToken) setUiToken(payload.uiToken)
        } catch {
          // 取详情失败时不阻断写请求：让后续 403 的服务器文案正常上屏
        } finally {
          uiTokenInflight = null
        }
        return uiToken
      })()
      return uiTokenInflight
    }

    // 写请求头：带当前令牌；callJson 会在写前自动补齐最新令牌
    function writeHeaders(extra) {
      return uiToken ? { [UI_TOKEN_HEADER]: uiToken, ...(extra ?? {}) } : { ...(extra ?? {}) }
    }

    function makeSignal(init) {
      return init?.signal ?? (typeof AbortSignal?.timeout === 'function' ? AbortSignal.timeout(10_000) : undefined)
    }

    // 读一个 JSON 接口；写请求自动带/刷新界面令牌，非 2xx 直接抛错并附服务端文案
    async function callJson(path, init) {
      const method = String(init?.method ?? 'GET').toUpperCase()
      const isWrite = method !== 'GET' && method !== 'HEAD'
      if (isWrite) await ensureUiToken()
      const authHeaders = () => ({
        ...(init?.headers ?? {}),
        ...(uiToken ? { [UI_TOKEN_HEADER]: uiToken } : {}),
      })
      const send = () => {
        const signal = makeSignal(init)
        return fetch(path, { ...(init ?? {}), headers: authHeaders(), ...(signal ? { signal } : {}) })
      }
      let response = await send()
      // 403 发生在写前（同源校验或令牌过期）：刷新令牌后安全重试一次
      if (isWrite && response.status === 403) {
        await ensureUiToken(true)
        response = await send()
      }
      if (!response.ok) {
        const failed = await response.json().catch(() => null)
        const detail = typeof failed?.error === 'string' ? failed.error.trim().slice(0, 160) : ''
        throw new Error(`HTTP ${response.status}${detail ? `: ${detail}` : ''}`)
      }
      const payload = await response.json().catch(() => null)
      if (!payload || typeof payload !== 'object') throw new Error('empty response')
      return payload
    }

    // 浏览器 GPS；不支持、被拒绝或超时都返回 null，交给 GeoIP 兜底
    function gpsPosition() {
      return new Promise((resolve) => {
        if (typeof navigator === 'undefined' || typeof navigator.geolocation?.getCurrentPosition !== 'function') {
          resolve(null)
          return
        }
        navigator.geolocation.getCurrentPosition(
          (position) => resolve({ latitude: position.coords.latitude, longitude: position.coords.longitude }),
          () => resolve(null),
          { enableHighAccuracy: false, timeout: 8000, maximumAge: 10 * 60_000 },
        )
      })
    }

    // 定位来源的统一文案：GPS / 时区推断 / 代理出口 IP / IPv6 / IPv4 / 旧版通用 IP
    function locateLabel(detected) {
      if (detected?.source === 'gps') return T.locateGps
      if (detected?.source === 'timezone') return T.locateTimezone
      if (detected?.viaProxy) return T.locateProxy
      if (detected?.ipFamily === 'ipv6') return T.locateIpv6
      if (detected?.ipFamily === 'ipv4') return T.locateIpv4
      return T.locateGeoip
    }

    // 取一次定位结果；disabled 单独返回，其余失败交给下一环兜底
    async function tryLocate(query) {
      const body = await callJson(`/qweather/locate${query}`)
      if (body?.disabled) return { disabled: true }
      if (body?.hint) locateHint = body.hint
      if (body?.ok && body.place) {
        return {
          place: body.place,
          source: body.source || 'geoip',
          ipFamily: body.ipFamily || '',
          viaProxy: body.viaProxy === true,
        }
      }
      return null
    }

    // 定位优先级：用户指定位置（由 summary 处理）> IPv6 公网 IP > 浏览器 GPS > IPv4 公网 IP
    async function detectLocation() {
      if (detecting) return detecting
      detecting = (async () => {
        locateHint = ''
        const idle = { status: 'working', source: '', ipFamily: '', place: null }
        patch({ detected: idle })
        let found = null
        // 1) IPv6：先问 Host，命中就不再请求浏览器定位
        try {
          found = await tryLocate('?family=ipv6')
        } catch {
        }
        if (found?.disabled) {
          patch({ detected: { status: 'off', source: '', ipFamily: '', place: null } })
          return
        }
        // 2) GPS：仅当 IPv6 不可用时才向浏览器申请授权
        if (!found) {
          const gps = await gpsPosition()
          if (gps) {
            try {
              found = await tryLocate(
                `?lat=${encodeURIComponent(gps.latitude)}&lon=${encodeURIComponent(gps.longitude)}&source=gps`,
              )
            } catch {
            }
          }
        }
        // 3) IPv4：IPv6 与 GPS 都没拿到时的最后兜底
        if (!found) {
          try {
            found = await tryLocate('?family=ipv4')
          } catch {
          }
        }
        patch({
          detected: found
            ? { status: 'ok', ...found }
            : { status: 'failed', source: '', ipFamily: '', place: null, hint: locateHint },
        })
        // 没配默认位置时，地点就靠定位决定，拿到定位后重新取一次天气
        if (store.data?.hasLocation === false || store.data?.needsLocation) await refresh()
      })().finally(() => {
        detecting = null
      })
      return detecting
    }

    // 自动检查的时间戳只存浏览器本地：没有后端状态，也不上传
    const UPDATE_AUTO_KEY = 'qweather.update.lastCheckAt'
    const UPDATE_AUTO_INTERVAL_MS = 12 * 60 * 60_000
    const UPDATE_AUTO_TICK_MS = 60 * 60_000

    function readUpdateCheckAt() {
      try {
        if (typeof localStorage === 'undefined') return 0
        const value = Number(localStorage.getItem(UPDATE_AUTO_KEY))
        return Number.isFinite(value) && value > 0 ? value : 0
      } catch {
        return 0
      }
    }

    function writeUpdateCheckAt(timestamp) {
      try {
        if (typeof localStorage === 'undefined') return
        localStorage.setItem(UPDATE_AUTO_KEY, String(timestamp))
      } catch {
        // 隐私模式 / 存储被禁时只是不记住时间，不影响本次检查
      }
    }

    function localDay(timestamp) {
      const date = new Date(timestamp)
      return Number.isFinite(date.getTime()) ? date.toDateString() : ''
    }

    // 没有检查过、跨了自然日，或距上次检查已满 12 小时，就检查一次
    function shouldAutoUpdate(now = Date.now()) {
      const last = readUpdateCheckAt()
      if (!last) return true
      const lastDay = localDay(last)
      return !lastDay || lastDay !== localDay(now) || now - last >= UPDATE_AUTO_INTERVAL_MS
    }

    // 在线升级检查：只读，不自动安装；结果与自动检查共用同一份 store 状态
    function checkUpdate() {
      if (updateInflight) return updateInflight
      patch({ update: { ...store.update, busy: true, error: '' } })
      updateInflight = (async () => {
        try {
          const payload = await callJson('/qweather/update')
          const result = payload?.ok ? payload : null
          const checkedAt = Date.now()
          patch({
            update: {
              busy: false,
              result,
              error: payload?.ok ? '' : payload?.error || T.updateFailed,
              checkedAt,
            },
          })
          writeUpdateCheckAt(checkedAt)
          return payload
        } catch (error) {
          const checkedAt = Date.now()
          const message = String(error?.message ?? error)
          patch({ update: { busy: false, result: null, error: message, checkedAt } })
          writeUpdateCheckAt(checkedAt)
          return { ok: false, error: message }
        } finally {
          updateInflight = null
        }
      })()
      return updateInflight
    }

    // 每日首次运行立即检查；之后每小时判断是否已满 12 小时（跨日也会触发）
    function startAutoUpdate() {
      stopAutoUpdate()
      const run = () => {
        if (shouldAutoUpdate()) void checkUpdate()
      }
      run()
      updateTimer = setInterval(run, UPDATE_AUTO_TICK_MS)
      // Node 测试宿主里别让定时器吊住进程；浏览器里没有 unref，照常运行
      if (updateTimer && typeof updateTimer.unref === 'function') updateTimer.unref()
    }

    function stopAutoUpdate() {
      if (updateTimer) clearInterval(updateTimer)
      updateTimer = null
    }

    // force=true 用于标题行的手动刷新：让 Host 丢弃摘要缓存、重建并推进 updatedAt
    function refresh(options) {
      const force = options === true || options?.force === true
      if (inflight) return force && !inflightForce ? inflight.then(() => refresh(true)) : inflight
      store.pending = true
      notify()
      inflightForce = force
      inflight = (async () => {
        try {
          const detected = store.detected.status === 'ok' ? store.detected.place : null
          // 只有「没配默认位置 + 定位结果确实来自 GPS」才把坐标带上去：GeoIP 结果交给 Host 按 IPv6→IPv4 优先级自行解析，配上手动位置则用手动设置
          const params = []
          if (
            detected &&
            store.detected.source === 'gps' &&
            store.data?.hasLocation === false &&
            Number.isFinite(Number(detected.lat))
          ) {
            params.push(`lat=${encodeURIComponent(detected.lat)}`, `lon=${encodeURIComponent(detected.lon)}`)
          }
          if (force) params.push('force=1')
          const query = params.length ? `?${params.join('&')}` : ''
          const signal = typeof AbortSignal?.timeout === 'function' ? AbortSignal.timeout(15_000) : undefined
          const payload = await callJson(`/qweather/summary${query}`, { signal })
          store.data = payload
          lastSummaryFetchAt = Date.now()
          store.error = payload.ok === false ? String(payload.error ?? T.unavailable) : ''
          // 语言设置（含「跟随系统」）由 Host 解析后下发，变化时换一套文案
          const nextLang = typeof payload?.lang === 'string' ? payload.lang : ''
          if (nextLang && nextLang !== currentLang && uiReady) {
            currentLang = nextLang
            reloadUiText()
          }
        } catch (cause) {
          store.error = cause?.message ?? String(cause)
        } finally {
          store.pending = false
          inflight = null
          inflightForce = false
          notify()
        }
      })()
      return inflight
    }

    function useStore() {
      const [snapshot, setSnapshot] = React.useState(() => ({ ...store, _v: snapshotVersion }))
      React.useEffect(() => {
        let alive = true
        const sync = () => {
          // 挂载时 initial state 已与 store 同步；版本号未变就跳过这次多余的渲染
          if (alive) setSnapshot((prev) => (prev._v === snapshotVersion ? prev : { ...store, _v: snapshotVersion }))
        }
        const unsubscribe = subscribe(sync)
        sync()
        return () => {
          alive = false
          unsubscribe()
        }
      }, [])
      return snapshot
    }

    // 换掉当前字典（整份替换内容，对象身份不变，删掉的键不会残留）
    function setUiText(ui) {
      for (const key of Object.keys(T)) delete T[key]
      Object.assign(T, ui)
      uiReady = true
    }

    // 切换窗口时重新读一次语言文件，改文案不用刷新页面
    async function reloadUiText() {
      if (!uiReady) return
      try {
        setUiText(await loadUiText(currentLang))
        notify()
      } catch {
      }
    }

    // 从 Host 读取语言文件；先取中文做底，再按界面语言覆盖
    async function loadUiText(lang) {
      const fetchDict = async (id) => {
        const response = await fetch(`/qweather/locale/${id}`)
        if (!response.ok) throw new Error(`locale ${id}: HTTP ${response.status}`)
        const payload = await response.json()
        if (!payload?.ui || typeof payload.ui !== 'object') throw new Error(`locale ${id}: empty`)
        return payload.ui
      }
      const base = await fetchDict('zh')
      if (lang === 'zh') return base
      try {
        return { ...base, ...(await fetchDict(lang)) }
      } catch {
        return base
      }
    }

    return {
      T,
      store,
      patch,
      notify,
      subscribe,
      useStore,
      refresh,
      lastSummaryFetchAt: () => lastSummaryFetchAt,
      detectLocation,
      checkUpdate,
      startAutoUpdate,
      stopAutoUpdate,
      locateLabel,
      callJson,
      writeHeaders,
      ensureUiToken,
      UI_TOKEN_HEADER,
      setUiToken,
      getUiToken() {
        return uiToken
      },
      setWeatherOpen,
      setSettingsOpen,
      setHistoryOpen,
      setUiText,
      reloadUiText,
      loadUiText,
      // 入口在挂载时注入界面语言；此后 currentLang 由 refresh 跟随 Host 下发值
      setLang(lang) {
        currentLang = lang
      },
    }
  },
})
