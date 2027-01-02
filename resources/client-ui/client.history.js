// dsh-qweather Web UI 模块：历史天气独立浮窗（shell.overlay）
window.__ModuleLoader__.load({
  id: '@LemonSSH/dsh-qweather',
  chunk: 'client.history.js',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    return function createHistory(runtime, format, browser, meta) {
      const { T, callJson, useStore, setHistoryOpen, setWeatherOpen } = runtime
      const { FloatingWindow, useWindowChrome } = browser
      const { degree, toDisplayTemp, degRange, percentOf } = format
      const { QWEATHER_HOME_URL } = meta

      const num = (value, digits = 1) => {
        if (value === null || value === undefined || (typeof value === 'string' && value.trim() === '')) return '–'
        const parsed = Number(value)
        return Number.isFinite(parsed) ? parsed.toFixed(digits) : '–'
      }
      const withUnit = (value, digits, unit) => {
        const text = num(value, digits)
        return text === '–' ? text : `${text}${unit}`
      }
      const poll = (label, value, note) =>
        h(
          'span',
          { className: 'qw-poll' },
          h('span', { className: 'qw-muted' }, label),
          h('b', null, value),
          note ? h('span', { className: 'qw-muted' }, note) : null,
        )
      const section = (title, ...body) =>
        h('div', null, h('div', { className: 'qw-caption' }, h('span', null, title)), ...body)

      function HistoryWindow() {
        const state = useStore()
        const windowUi = useWindowChrome()
        const [date, setDate] = React.useState('')
        const [history, setHistory] = React.useState(null)
        const [loadError, setLoadError] = React.useState('')
        const [busy, setBusy] = React.useState(false)
        const data = state.data
        const place = data?.place ?? null
        const enabled = state.historyOpen && data?.ok === true && data?.apiEnabled?.apiHistory !== false
        const astroEnabled = data?.apiEnabled?.apiAstronomy !== false
        const unit = data?.tempUnit === 'f' ? 'f' : 'c'
        const deg = (value) => degree(toDisplayTemp(value, unit), unit)
        const coord =
          place && Number.isFinite(Number(place.lat)) && Number.isFinite(Number(place.lon))
            ? `&lat=${encodeURIComponent(place.lat)}&lon=${encodeURIComponent(place.lon)}`
            : ''
        const historyDays = Number.isFinite(Number(data?.historyDays)) && Number(data?.historyDays) > 0 ? String(data.historyDays) : ''
        const query = `${date ? `date=${encodeURIComponent(date)}` : ''}${date && coord ? coord : coord ? coord.slice(1) : ''}${historyDays ? `${date || coord ? '&' : ''}historyDays=${historyDays}` : ''}`
        const lastQueryRef = React.useRef('')

        React.useEffect(() => {
          if (!enabled) return undefined
          // 同一查询（重开窗口、重复点选）不重复请求，结果保留在 state 中
          if (lastQueryRef.current === query) return undefined
          let cancelled = false
          setBusy(true)
          setLoadError('')
          callJson(`/qweather/history${query ? `?${query}` : ''}`)
            .then((result) => {
              if (cancelled) return
              if (result?.ok === true) {
                lastQueryRef.current = query
                setHistory(result)
                setLoadError('')
              } else {
                lastQueryRef.current = ''
                setHistory(null)
                setLoadError(String(result?.error ?? ''))
              }
            })
            .catch((err) => {
              if (cancelled) return
              lastQueryRef.current = ''
              setHistory(null)
              setLoadError(String(err?.message ?? err))
            })
            .finally(() => {
              if (!cancelled) setBusy(false)
            })
          return () => {
            cancelled = true
          }
        }, [enabled, query])

        // 设置里的日期范围缩小后，清掉已不在可选列表中的日期，避免停留在越界日期
        React.useEffect(() => {
          if (!date || !Array.isArray(history?.dates) || !history.dates.length) return
          if (!history.dates.includes(date)) setDate('')
        }, [history?.dates, date])

        if (!state.historyOpen) return null

        const dates = Array.isArray(history?.dates) ? history.dates : []
        const hourly = Array.isArray(history?.hourly) ? history.hourly : []
        const active = history?.date || date || dates[0] || ''

        return h(
          FloatingWindow,
          {
            label: `${T.title} · ${T.history}`,
            onClose: () => setHistoryOpen(false),
            style: windowUi.style,
            boxRef: windowUi.boxRef,
            grip: windowUi.renderGrip(T.resize ?? 'Resize'),
            scroll: false,
          },
          h(
            'div',
            { className: 'qw-head qw-head--compact', onPointerDown: windowUi.startDrag },
            h(
              'button',
              {
                type: 'button',
                className: 'qw-close qw-back',
                'data-no-drag': 'true',
                onClick: () => setWeatherOpen(true),
                'aria-label': T.back,
                title: T.back,
              },
              h(
                'svg',
                { viewBox: '0 0 24 24', width: 16, height: 16, 'aria-hidden': 'true', style: { display: 'block' } },
                h('path', {
                  d: 'M11 18l-6-6 6-6M5 12h14',
                  fill: 'none',
                  stroke: 'currentColor',
                  strokeWidth: 2,
                  strokeLinecap: 'round',
                  strokeLinejoin: 'round',
                }),
              ),
            ),
            h(
              'div',
              { className: 'qw-head-main' },
              h(
                'div',
                { className: 'qw-head-title' },
                h('span', null, T.history),
                (history?.place?.name ?? place?.name)
                  ? h('span', { className: 'qw-head-region' }, history?.place?.name ?? place?.name)
                  : null,
              ),
            ),
            h('button', { type: 'button', className: 'qw-close', 'data-no-drag': 'true', onClick: () => setHistoryOpen(false), 'aria-label': T.close, title: T.close }, '✕'),
          ),
          h(
            'div',
            { className: 'qw-history-body' },
            !enabled
              ? h('div', { className: 'qw-error' }, T.historyEmpty)
              : h(
                  'div',
                  null,
                  h(
                    'div',
                    { className: 'qw-note', style: { marginBottom: '7px' } },
                    T.historyHint.replace('{days}', String((history?.days ?? dates.length) || 7)),
                  ),
                  h(
                    'div',
                    { className: 'qw-history-dates', role: 'group', 'aria-label': T.historyDate },
                    dates.map((item) =>
                      h(
                        'button',
                        {
                          type: 'button',
                          key: item,
                          className: 'qw-history-date',
                          'data-active': item === active ? 'true' : undefined,
                          'data-no-drag': 'true',
                          disabled: busy,
                          onClick: () => setDate(item),
                        },
                        `${Number(item.slice(4, 6))}/${Number(item.slice(6, 8))}`,
                      ),
                    ),
                  ),
                  busy
                    ? h('div', { className: 'qw-note', style: { marginTop: '8px' } }, T.loading)
                    : history
                      ? h(
                          'div',
                          { style: { marginTop: '10px', display: 'grid', gap: '10px' } },
                          section(
                            T.historyDaily,
                            h(
                              'div',
                              { className: 'qw-polls' },
                              poll(T.temp, degRange(history.tempMin, history.tempMax, unit)),
                              poll(T.precip, withUnit(history.precip, 1, ' mm')),
                              poll(T.humidity, percentOf(history.humidity)),
                              poll(T.pressure, withUnit(history.pressure, 0, ' hPa')),
                              astroEnabled ? poll(T.sunrise, history.sunrise ?? '–') : null,
                              astroEnabled ? poll(T.sunset, history.sunset ?? '–') : null,
                              astroEnabled ? poll(T.moonrise, history.moonrise ?? '–') : null,
                              astroEnabled ? poll(T.moonset, history.moonset ?? '–') : null,
                              astroEnabled ? poll(T.moon, history.moonPhase ?? '–') : null,
                            ),
                          ),
                          hourly.length
                            ? section(
                                T.historyHourly,
                                h(
                                  'div',
                                  { className: 'qw-history-table-wrap' },
                                  h(
                                    'table',
                                    { className: 'qw-history-table', 'aria-label': T.historyHourly },
                                    h(
                                      'thead',
                                      null,
                                      h(
                                        'tr',
                                        null,
                                        h('th', { scope: 'col' }, T.time),
                                        h('th', { scope: 'col' }, T.weather),
                                        h('th', { scope: 'col' }, T.temp),
                                        h('th', { scope: 'col' }, T.humidity),
                                        h('th', { scope: 'col' }, T.precip),
                                      ),
                                    ),
                                    h(
                                      'tbody',
                                      null,
                                      hourly
                                        .slice()
                                        .sort((a, b) => String(a.time ?? '').localeCompare(String(b.time ?? ''), undefined, { numeric: true }))
                                        .map((hour, index) =>
                                          h(
                                            'tr',
                                            { key: `${hour.time}-${index}` },
                                            h('td', null, hour.time),
                                            h('td', null, hour.text || '–'),
                                            h('td', null, deg(hour.temp)),
                                            h('td', null, percentOf(hour.humidity)),
                                            h('td', null, withUnit(hour.precip, 1, ' mm')),
                                          ),
                                        ),
                                    ),
                                  ),
                                ),
                              )
                            : null,
                          h(
                            'div',
                            { className: 'qw-actions' },
                            h(
                              'span',
                              { className: 'qw-src' },
                              h(
                                'a',
                                {
                                  className: 'qw-link',
                                  href: QWEATHER_HOME_URL,
                                  target: '_blank',
                                  rel: 'noreferrer noopener',
                                  title: QWEATHER_HOME_URL,
                                },
                                T.poweredBy ?? '天气服务由和风天气驱动',
                              ),
                              ` · ${T.attrNote}`,
                            ),
                          ),
                        )
                      : loadError
                        ? h('div', { className: 'qw-error', style: { marginTop: '8px' } }, loadError)
                        : h('div', { className: 'qw-note', style: { marginTop: '8px' } }, T.historyEmpty),
                ),
          ),
        )
      }

      return HistoryWindow
    }
  },
})
