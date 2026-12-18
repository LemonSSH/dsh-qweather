/**
 * dsh-qweather Web UI 模块：收起态胶囊（composer dock）。
 * 图标、地区、今日温度范围、湿度、AQI；有预警时加最高等级着色的警示三角。
 * 它同时是数据生命周期的宿主：定时刷新与首次定位都从这里启动。
 */
window.__ModuleLoader__.load({
  id: '@LemonSSH/dsh-qweather',
  chunk: 'client.chip.js',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    return function createChip(runtime, format, icons, CSS) {
      const { T, store, refresh, detectLocation, setWeatherOpen } = runtime
      const { degree, toDisplayTemp, degRange, percentOf, aqiColor } = format
      const { strongestAlert, WeatherGlyph, AlertTriangle } = icons

      // 样式串恒定不变：建一次、每帧复用同一个元素，React 按引用直接短路，
      // 胶囊高频重渲染时不再反复 diff 这段 12KB 的文本子节点。
      const STYLE = h('style', { key: 'qw-style' }, CSS)

      function WeatherChip() {
        const state = runtime.useStore()
        const data = state.data
        const current = data?.current ?? null
        const today = data?.today ?? null
        const air = data?.air ?? null
        const alerts = Array.isArray(data?.alerts) ? data.alerts : []
        const top = strongestAlert(alerts)
        const unit = data?.tempUnit === 'f' ? 'f' : 'c'
        const deg = (value) => degree(toDisplayTemp(value, unit), unit)
        const minutes = Math.max(Number(data?.refreshMinutes) || 15, 1)

        React.useEffect(() => {
          refresh().then(() => {
            if (store.data?.autoLocate !== false && store.detected.status === 'idle') detectLocation()
          })
          const timer = window.setInterval(refresh, minutes * 60_000)
          const onVisible = () => {
            if (document.visibilityState === 'visible') refresh()
          }
          document.addEventListener('visibilitychange', onVisible)
          return () => {
            window.clearInterval(timer)
            document.removeEventListener('visibilitychange', onVisible)
          }
        }, [minutes])

        const ready = data?.ok === true
        const place = data?.place?.name ?? ''
        const range =
          today && Number.isFinite(Number(today.min)) && Number.isFinite(Number(today.max))
            ? degRange(today.min, today.max, unit)
            : current
              ? deg(current.temperature)
              : ''

        const label = (() => {
          if (ready && current) {
            const aqi = air?.aqi ? ` · AQI ${air.aqi}` : ''
            return `${place} ${range} ${T.humidity}${percentOf(current.humidity)}${aqi}`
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
              type: 'button',
              className: 'qw-chip',
              'data-open': state.weatherOpen ? 'true' : undefined,
              'data-tone': ready ? undefined : 'warn',
              'data-qw-anchor': 'chip',
              'aria-haspopup': 'dialog',
              'aria-expanded': state.weatherOpen,
              'aria-label': `${T.title}：${label}`,
              title: label,
              onClick: () => setWeatherOpen(!state.weatherOpen),
            },
            h('span', { className: 'qw-glyph' }, WeatherGlyph({ code: ready ? (current?.code ?? today?.code) : undefined, size: 15 })),
            h('span', { className: 'qw-place' }, ready ? place : label),
            ready && range ? h('span', { className: 'qw-temp' }, range) : null,
            ready && current ? h('span', { className: 'qw-humid' }, `${T.humidity}${percentOf(current.humidity)}`) : null,
            ready && air && air.aqi != null && air.aqi !== ''
              ? h(
                  'span',
                  { className: 'qw-air', title: [air.name, air.category].filter(Boolean).join(' · ') || undefined },
                  h('i', { className: 'qw-aqi', style: { background: aqiColor(air.level) } }),
                  `AQI ${air.aqi}`,
                )
              : null,
            top ? h(AlertTriangle, { key: 'alert', style: top, label: top.alert?.headline ?? T.alerts }) : null,
          ),
        )
      }

      return WeatherChip
    }
  },
})
