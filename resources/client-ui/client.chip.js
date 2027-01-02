// dsh-qweather Web UI 模块：收起态胶囊（composer dock）
window.__ModuleLoader__.load({
  id: '@LemonSSH/dsh-qweather',
  chunk: 'client.chip.js',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    return function createChip(runtime, format, icons, CSS, browser) {
      const { T, store, refresh, detectLocation, setWeatherOpen } = runtime
      const { degree, toDisplayTemp, degRange, percentOf, aqiColor } = format
      const { strongestAlert, WeatherGlyph, AlertTriangle } = icons

      // 样式串恒定不变：建一次、每帧复用同一个元素，React 按引用直接短路，胶囊高频重渲染时不再反复 diff 这段 12KB 的文本子节点
      const STYLE = h('style', { key: 'qw-style' }, CSS)

      function WeatherChip() {
        const state = runtime.useStore()
        const chipRef = React.useRef(null)
        const activate = browser.useActivate(chipRef, () => setWeatherOpen(!state.weatherOpen))
        const data = state.data
        const current = data?.current ?? null
        const today = data?.today ?? null
        const air = data?.air ?? null
        const alerts = Array.isArray(data?.alerts) ? data.alerts : []
        const top = strongestAlert(alerts)
        const unit = data?.tempUnit === 'f' ? 'f' : 'c'
        const deg = (value) => degree(toDisplayTemp(value, unit), unit)
        const minutes = Math.max(Number(data?.refreshMinutes) || 15, 1)

        // 胶囊自定义配置：跟随摘要载荷热更新，缺省值与 Host 默认保持一致
        const api = data?.apiEnabled ?? {}
        const cfg = {
          icon: data?.chipIcon !== false,
          place: data?.chipPlace !== false,
          temp: data?.chipTemp !== false,
          tempMode: data?.chipTempMode === 'now' ? 'now' : 'today',
          humidity: data?.chipHumidity !== false,
          aqi: api.apiAir !== false && data?.chipAqi !== false,
          alert: api.apiWarning !== false && data?.chipAlert !== false,
          maxWidth: Number(data?.chipMaxWidth) || 0,
          fontSize: Number(data?.chipFontSize) || 12,
        }
        const chipStyle = {
          fontSize: `${cfg.fontSize}px`,
          lineHeight: `${cfg.fontSize + 6}px`,
          ...(cfg.maxWidth > 0 ? { maxWidth: `min(100%, ${cfg.maxWidth}px)` } : {}),
        }

        React.useEffect(() => {
          const intervalMs = minutes * 60_000
          // 被动刷新（挂载 / 定时 / 切回标签页）遵守刷新间隔，避免短时间内重复请求摘要
          const refreshIfStale = () => {
            const stamp = Math.max(Date.parse(store.data?.updatedAt ?? ''), runtime.lastSummaryFetchAt?.() ?? 0)
            if (store.data?.ok === true && Number.isFinite(stamp) && Date.now() - stamp < intervalMs) {
              return Promise.resolve(store.data)
            }
            return refresh()
          }
          refreshIfStale().then(() => {
            const status = store.detected.status
            if (store.data?.autoLocate === false || (status !== 'idle' && status !== 'failed')) return
            // 自动定位冷却 30 分钟：页面重载 / 胶囊重复挂载不再重复问 GeoIP 与 GPS
            // 设置窗与天气窗里的人工「重新定位」仍直接调 detectLocation，不受冷却影响
            const key = 'qweather:auto-detect-at'
            let last = 0
            try { last = Number(window.localStorage.getItem(key)) || 0 } catch {}
            if (Date.now() - last < 30 * 60_000) return
            Promise.resolve(detectLocation()).finally(() => {
              try { window.localStorage.setItem(key, String(Date.now())) } catch {}
            })
          })
          const timer = window.setInterval(refreshIfStale, intervalMs)
          const onVisible = () => {
            if (document.visibilityState === 'visible') refreshIfStale()
          }
          document.addEventListener('visibilitychange', onVisible)
          return () => {
            window.clearInterval(timer)
            document.removeEventListener('visibilitychange', onVisible)
          }
        }, [minutes])

        const ready = data?.ok === true
        const place = data?.place?.name ?? ''
        // 温度显示模式：today=今日气温范围（无预报时回退实时温度），now=当前实时温度
        const range =
          cfg.tempMode === 'now'
            ? current
              ? deg(current.temperature)
              : ''
            : today && Number.isFinite(Number(today.min)) && Number.isFinite(Number(today.max))
              ? degRange(today.min, today.max, unit)
              : current
                ? deg(current.temperature)
                : ''

        // 无障碍标签随「胶囊」页的开关变化：只念真正显示出来的项
        const label = (() => {
          if (ready && current) {
            const parts = []
            if (cfg.place && place) parts.push(place)
            if (cfg.temp && range) parts.push(range)
            if (cfg.humidity) parts.push(`${T.humidity}${percentOf(current.humidity)}`)
            if (cfg.aqi && air?.aqi) parts.push(`AQI ${air.aqi}`)
            return parts.join(' · ') || place || T.title
          }
          if (state.pending && !data) return T.loading
          if (data?.needsLocation) return data.autoLocate === false ? T.locateOff : T.locateWorking
          if (data && data.configured === false) return T.unconfigured
          return T.unavailable
        })()

        return h(
          React.Fragment,
          null,
          STYLE,
          h(
            'button',
            {
              ref: chipRef,
              type: 'button',
              className: 'qw-chip',
              style: chipStyle,
              'data-open': state.weatherOpen ? 'true' : undefined,
              'data-tone': ready ? undefined : 'warn',
              'data-qw-anchor': 'chip',
              'aria-haspopup': 'dialog',
              'aria-expanded': state.weatherOpen,
              'aria-label': `${T.title}：${label}`,
              title: label,
              // 浏览器适配层提供激活回调（Firefox 下挂原生 click，Chromium 下走 React 合成事件）
              onClick: activate,
            },
            cfg.icon
              ? h('span', { className: 'qw-glyph' }, WeatherGlyph({ code: ready ? (current?.code ?? today?.code) : undefined, size: Math.round(cfg.fontSize * 15 / 12) }))
              : null,
            // 未就绪时始终显示状态文案（加载中 / 未配置），不受「地区」开关影响
            ready
              ? cfg.place && place
                ? h('span', { className: 'qw-place' }, place)
                : null
              : h('span', { className: 'qw-place' }, label),
            ready && cfg.temp && range ? h('span', { className: 'qw-temp' }, range) : null,
            ready && cfg.humidity && current ? h('span', { className: 'qw-humid' }, `${T.humidity}${percentOf(current.humidity)}`) : null,
            ready && cfg.aqi && air && air.aqi != null && air.aqi !== ''
              ? h(
                  'span',
                  { className: 'qw-air', title: [air.name, air.category].filter(Boolean).join(' · ') || undefined },
                  h('i', { className: 'qw-aqi', style: { background: aqiColor(air.level) } }),
                  `AQI ${air.aqi}`,
                )
              : null,
            ready && cfg.alert && top ? h(AlertTriangle, { key: 'alert', style: top, label: top.alert?.headline ?? T.alerts }) : null,
          ),
        )
      }

      return WeatherChip
    }
  },
})
