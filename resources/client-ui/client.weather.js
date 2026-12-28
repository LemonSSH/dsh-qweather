/**
 * dsh-qweather Web UI 模块：天气小窗（shell.overlay）。
 * 尽量展示接口能取到的全部数据：实况指标、今日天文、逐小时、多日预报、
 * 空气质量与全部污染物、紫外线分级、预警全文；预警区末尾是预警接口归因原文，
 * 右下角是通用归因；标题行紧跟定位图钉的是刷新按钮（请求期间图标旋转）与历史天气按钮。
 */
window.__ModuleLoader__.load({
  id: '@LemonSSH/dsh-qweather',
  chunk: 'client.weather.js',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    return function createWeather(runtime, format, icons, browser, meta, transfer) {
      const { T, patch, refresh, detectLocation, setWeatherOpen, setSettingsOpen, setHistoryOpen, callJson, locateLabel } = runtime
      const { importSettings: importSettingsFile } = transfer
      const { FloatingWindow, useWindowChrome } = browser
      const { WeatherGlyph, PinIcon, RefreshIcon, HistoryIcon, alertStyle } = icons
      const {
        degree,
        toDisplayTemp,
        degRange,
        updatedClock,
        alertTime,
        percentOf,
        aqiColor,
        valueOf,
        pollutantLabel,
        uvLevel,
        distanceKm,
        placeSub,
      } = format
      const { QWEATHER_HOME_URL, QWEATHER_ATTRIBUTION_URL, delay } = meta

      // 以下辅助只捕获装配期的稳定引用，提到组件外建一次，
      // 免得小窗每次重渲染（每次 store 通知都会）重新分配这些闭包。
      const isParticle = (item) => /^pm/i.test(String(item?.code ?? item?.name ?? ''))

      const cell = (label, value, key) =>
        h('div', { className: 'qw-cell', key: key ?? label }, h('span', null, label), h('b', null, value))

      /** 一行胶囊：标签 + 值（+ 可选备注），替代成片的 qw-poll 手工拼装。 */
      const poll = (label, value, note) =>
        h(
          'span',
          { className: 'qw-poll' },
          h('span', { className: 'qw-muted' }, label),
          h('b', null, value),
          note ? h('span', { className: 'qw-muted' }, note) : null,
        )

      /** 统一的小窗分区：标题行 + 内容；标题文案由调用方给出。 */
      const section = (title, ...body) =>
        h('div', null, h('div', { className: 'qw-caption' }, h('span', null, title)), ...body)

      /** 提示区的平铺操作条：无上边框，内部按钮自行换行。 */
      const flatActions = (...children) =>
        h('div', { className: 'qw-actions', style: { borderTop: 'none', paddingTop: 0 } }, ...children)

      /** 风向 + 风力：风级后缀随语言变化，读取的是装配后的最新文案字典。 */
      const windText = (wind, scale) => `${wind ?? '–'}${scale ? `${scale}${T.windScaleSuffix ?? ''}` : ''}`

      /** 降水显示：有量先报量、再报概率；都没有时明确写「无降水」，不再用 0 mm 或湿度冒充。 */
      const precipText = (amount, pop, type) => {
        const value = Number(amount)
        const chance = Number(pop)
        const hasAmount = Number.isFinite(value) && value > 0
        const hasChance = Number.isFinite(chance) && chance > 0
        if (!hasAmount && !hasChance) return T.noPrecip ?? 'No precipitation'
        const parts = []
        if (hasAmount) parts.push(valueOf(value, ' mm'))
        if (hasChance) parts.push(percentOf(chance))
        if (type && hasAmount) parts.push(String(type))
        return parts.join(' · ')
      }

      /** 多日列表里的降水项：有数据带上「降水」标签，无数据直接显示「无降水」。 */
      const precipCell = (amount, pop) => {
        const text = precipText(amount, pop)
        return text === (T.noPrecip ?? 'No precipitation') ? text : `${T.precip} ${text}`
      }

      /** 预警卡片精简：默认只显示标题 + 等级色，长文本折叠在「详情」里，避免多条预警时刷屏。 */
      const alertCard = (alert, index, tz) => {
        const meta = [alert.event, alert.severity, alert.sender].filter(Boolean).join(' · ')
        const detailRows = [
          meta ? h('div', { className: 'qw-note' }, meta) : null,
          alert.description ? h('div', { className: 'qw-note' }, alert.description) : null,
          alert.instruction ? h('div', { className: 'qw-note' }, `${T.defense}：${alert.instruction}`) : null,
        ].filter(Boolean)
        return h(
          'div',
          { className: 'qw-alert', key: `${alert.headline}-${index}`, style: { borderLeftColor: alertStyle(alert.color).color } },
          h('div', null, alert.headline),
          // 时间行放在卡片可见区（不放进折叠详情），确保 yyyy-mm-dd hh:mm:ss (UTC±h:mm) 格式直接可见。
          alert.effective || alert.expire
            ? h('div', { className: 'qw-note' }, `${alertTime(alert.effective, tz)} → ${alertTime(alert.expire, tz)}`)
            : null,
          detailRows.length
            ? h('details', { className: 'qw-alert-details' }, h('summary', null, T.alertDetails ?? 'Details'), ...detailRows)
            : null,
        )
      }

      const applyDetected = async (place) => {
        const target = place?.name || `${place?.lon},${place?.lat}`
        if (!target) return
        try {
          const result = await callJson('/qweather/settings', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ location: target }),
          })
          if (!result.ok) return
          await delay(1600)
          await refresh()
          patch({ detectedDismissed: true })
        } catch {
          // 保存失败时保留提示，用户可以再点一次。
        }
      }

      function WeatherWindow() {
        const state = runtime.useStore()
        const windowUi = useWindowChrome()
        const [transferState, setTransferState] = React.useState({ busy: false, status: '' })
        const importInput = React.useRef(null)
        // 组件常驻挂载：每次重新打开小窗清掉上一次导入的临时提示。
        React.useEffect(() => {
          if (state.weatherOpen) setTransferState({ busy: false, status: '' })
        }, [state.weatherOpen])
        if (!state.weatherOpen) return null

        const data = state.data
        const ready = data?.ok === true
        // 随摘要下发的 API 分组开关：关闭的扩展 API 对应区块整块隐藏，不显示旧数据。
        const api = data?.apiEnabled ?? {}
        const can = (key) => api[key] !== false
        const current = data?.current ?? null
        const today = data?.today ?? null
        const air = data?.air ?? null
        const alerts = Array.isArray(data?.alerts) ? data.alerts : []
        // 预警归因原文（含「国家预警信息发布中心」这类来源声明）：接口要求随预警数据原样展示，
        // 因此放在预警区末尾；与规范链接重复的那条不再出现，空气质量归因仍在「关于」页。
        const alertNotes = [...new Set(Array.isArray(data?.alertSources) ? data.alertSources : [])].filter(
          (note) => String(note) !== QWEATHER_ATTRIBUTION_URL,
        )
        const hourly = Array.isArray(data?.hourly) ? data.hourly : []
        const dailyList = Array.isArray(data?.daily) ? data.daily : []
        const minutelyItems = Array.isArray(data?.minutely?.items) ? data.minutely.items : []
        const maxMinutelyPrecip = Math.max(0, ...minutelyItems.map((item) => Number(item.precip) || 0))
        const indices = Array.isArray(data?.indices) ? data.indices : []
        const unit = data?.tempUnit === 'f' ? 'f' : 'c'
        const deg = (value) => degree(toDisplayTemp(value, unit), unit)
        const uvValues = hourly.map((hour) => Number(hour.uv)).filter((value) => Number.isFinite(value))
        const maxHourlyUv = uvValues.length ? Math.max(...uvValues) : null
        const needsSetup = Boolean(data) && (data.configured !== true || (Array.isArray(data.missing) && data.missing.length > 0))
        // 首次使用（还没有任何凭据）：界面只留「设置」与「导入设置」两个入口。
        const firstRun = Boolean(data) && data.configured === false

        /** 首次使用 / 维护页共用：选中导出 .yml 交给 Host 校验恢复；旧格式文件一律拒收。 */
        const runImport = async (event) => {
          // 先把 FileList 拷成数组再清空 input：直接清空可能让 live 的 FileList 一起变空。
          const files = Array.from(event.target.files ?? [])
          event.target.value = ''
          if (!files.length) return
          setTransferState({ busy: true, status: T.importing })
          const result = await importSettingsFile(files)
          setTransferState({ busy: false, status: result.ok ? T.imported : String(result.error ?? T.unavailable) })
        }

        const pollutants = Array.isArray(air?.pollutants) ? air.pollutants : []
        const particles = pollutants.filter(isParticle)
        const gases = pollutants.filter((item) => !isParticle(item))

        // 定位与手动位置的比较：超过阈值才提示用户选择。
        const detectedPlace = state.detected.status === 'ok' ? state.detected.place : null
        const configuredPlace = data?.configured === true ? data?.place ?? null : null
        const gapKm = detectedPlace && configuredPlace ? distanceKm(detectedPlace, configuredPlace) : null
        const mismatch =
          Boolean(detectedPlace && configuredPlace && !state.detectedDismissed) &&
          (gapKm === null || gapKm > Number(data?.mismatchKm ?? 25))

        return h(
          FloatingWindow,
          {
            label: `${T.title} · ${data?.place?.name ?? ''}`,
            onClose: () => setWeatherOpen(false),
            style: windowUi.style,
            boxRef: windowUi.boxRef,
            grip: windowUi.renderGrip(T.resize ?? 'Resize'),
          },
          h(
            'div',
            { className: 'qw-head', onPointerDown: windowUi.startDrag },
            h(
              'span',
              { className: 'qw-head-glyph' },
              WeatherGlyph({ code: current?.code ?? today?.code, size: 42 }),
            ),
            h(
              'div',
              { className: 'qw-head-main' },
              h(
                'div',
                { className: 'qw-head-title' },
                h('span', null, data?.place?.name ?? T.title),
                ready && placeSub(data?.place) ? h('span', { className: 'qw-head-region' }, placeSub(data?.place)) : null,
                data?.place?.source && data.place.source !== 'configured'
                  ? h(
                      'span',
                      {
                        className: 'qw-head-pin',
                        title: `${T.autoLocate} · ${locateLabel(data.place)}`,
                      },
                      h(PinIcon, { size: 12 }),
                    )
                  : null,
                // 刷新按钮：由底部操作条移到标题行、紧跟定位图钉。请求进行中 data-pending 让图标转圈，
                // 请求结束（store.pending 落回 false）后属性消失，图标恢复静止显示。
                // 手动点击带 force=1：Host 重建摘要，updatedAt（副标题的「更新于」）随之推进。
                // 首次使用还没凭据，刷新没有意义：整个按钮不出现。
                firstRun
                  ? null
                  : h(
                      'button',
                      {
                        type: 'button',
                        className: 'qw-head-btn',
                        onClick: () => refresh({ force: true }),
                        disabled: state.pending,
                        'data-pending': state.pending ? 'true' : undefined,
                        'aria-label': T.refresh,
                        title: T.refresh,
                      },
                      h(RefreshIcon, { size: 14 }),
                    ),
                // 历史天气按钮：紧跟刷新图标后方，单开历史天气小窗（apiHistory 关闭时不出现）。
                !firstRun && can('apiHistory')
                  ? h(
                      'button',
                      {
                        type: 'button',
                        className: 'qw-head-btn',
                        'data-no-drag': 'true',
                        onClick: () => setHistoryOpen(true),
                        'aria-label': T.history,
                        title: T.history,
                      },
                      h(HistoryIcon, { size: 14 }),
                    )
                  : null,
              ),
              firstRun
                ? null
                : h(
                    'div',
                    { className: 'qw-head-sub' },
                    ready
                      ? [current?.text ?? today?.textDay, data.updatedAt ? `${T.updatedAt ?? 'Updated'} ${updatedClock(data.updatedAt)}`.trim() : '']
                          .filter(Boolean)
                          .join(' · ')
                      : state.pending
                        ? T.loading
                        : state.error || T.unavailable,
                  ),
              ready && current
                ? h(
                    'div',
                    { className: 'qw-head-temp' },
                    h('b', null, deg(current.temperature)),
                    h('span', { className: 'qw-temp-meta' },
                      [
                        `${T.feels} ${deg(current.feelsLike)}`,
                        today ? `${T.today} ${degRange(today.min, today.max, unit)}` : '',
                      ]
                        .filter(Boolean)
                        .join(' · '),
                    ),
                  )
                : null,
            ),
            h('button', { type: 'button', className: 'qw-close', onClick: () => setWeatherOpen(false), 'aria-label': T.close, title: T.close }, '✕'),
          ),

          mismatch
            ? h(
                'div',
                { className: 'qw-locate', role: 'group', 'aria-label': T.detectMismatch },
                h(
                  'div',
                  { className: 'qw-locate-head' },
                  h(PinIcon, { size: 14 }),
                  h('span', { className: 'qw-locate-title' }, T.detectMismatch),
                  h('span', { className: 'qw-pill' }, locateLabel(state.detected)),
                ),
                h(
                  'div',
                  { className: 'qw-compare' },
                  h(
                    'span',
                    { className: 'qw-place-card', 'data-active': 'true', title: detectedPlace.name },
                    h('b', null, detectedPlace.name),
                    h('span', null, placeSub(detectedPlace) || T.detectedAt),
                  ),
                  h(
                    'span',
                    { className: 'qw-between' },
                    gapKm !== null ? T.distanceShort.replace('{km}', String(Math.round(gapKm))) : '≠',
                    h('span', { 'aria-hidden': 'true' }, '→'),
                  ),
                  h(
                    'span',
                    { className: 'qw-place-card', title: configuredPlace.name },
                    h('b', null, configuredPlace.name),
                    h('span', null, placeSub(configuredPlace) || T.configuredAt),
                  ),
                ),
                flatActions(
                  h(
                    'button',
                    { type: 'button', className: 'qw-button', 'data-primary': true, onClick: () => applyDetected(detectedPlace) },
                    `${T.useDetected}「${detectedPlace.name}」`,
                  ),
                  h(
                    'button',
                    { type: 'button', className: 'qw-button', onClick: () => patch({ detectedDismissed: true }) },
                    `${T.keepConfigured}「${configuredPlace.name}」`,
                  ),
                ),
              )
            : null,

          data?.needsLocation
            ? h(
                'div',
                { className: 'qw-locate' },
                h(
                  'div',
                  { className: 'qw-locate-head' },
                  h(PinIcon, { size: 14 }),
                  h('span', { className: 'qw-locate-title' }, T.locateFailed),
                ),
                h('div', { className: 'qw-note' }, [data.error, state.detected.hint].filter(Boolean).join(' ')),
                flatActions(
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'qw-button',
                      'data-primary': true,
                      disabled: state.detected.status === 'working',
                      onClick: () => detectLocation(),
                    },
                    T.relocate,
                  ),
                  h('button', { type: 'button', className: 'qw-button', onClick: () => setSettingsOpen(true) }, T.settings),
                ),
              )
            : null,

          firstRun
            ? flatActions(
                h(
                  'button',
                  { type: 'button', className: 'qw-button', 'data-primary': true, onClick: () => setSettingsOpen(true) },
                  T.settings,
                ),
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'qw-button',
                    disabled: transferState.busy,
                    onClick: () => importInput.current?.click(),
                  },
                  transferState.busy ? T.importing : T.importSettings,
                ),
                h('input', {
                  type: 'file',
                  accept: '.yml,.yaml',
                  ref: importInput,
                  onChange: runImport,
                  style: { display: 'none' },
                  'aria-hidden': 'true',
                }),
                transferState.status
                  ? h('span', { className: 'qw-note', style: { flexBasis: '100%' } }, transferState.status)
                  : null,
              )
            : needsSetup
              ? h(
                  'div',
                  { className: 'qw-form' },
                  h('div', { className: 'qw-note', style: { color: 'var(--dsw-alias-state-warn-primary)' } }, T.needsConfig),
                  h(
                    'div',
                    { className: 'qw-actions' },
                    h('button', { type: 'button', className: 'qw-button', 'data-primary': true, onClick: () => setSettingsOpen(true) }, T.settings),
                  ),
                )
              : null,

          state.error && !needsSetup && !ready && !data?.needsLocation ? h('div', { className: 'qw-error' }, state.error) : null,

          ready && current
            ? section(
                T.now,
                h(
                  'div',
                  { className: 'qw-grid' },
                  cell(T.humidity, percentOf(current.humidity)),
                  cell(T.wind, windText(current.wind, current.windScale)),
                  cell(T.windSpeed, valueOf(current.windSpeed, ` ${current.windSpeedUnit}`)),
                  cell(T.gust, valueOf(current.windGust, ` ${current.windGustUnit}`)),
                  cell(T.pressure, Number.isFinite(Number(current.pressure)) ? `${Math.round(Number(current.pressure))} hPa` : '–'),
                  cell(T.visibility, current.visibility ?? '–'),
                  cell(T.dew, deg(current.dewPoint)),
                  cell(T.cloud, percentOf(current.cloudCover)),
                  cell(T.precip, precipText(current.precipitation, null, current.precipitationType)),
                ),
              )
            : null,

          ready && hourly.length
            ? section(
                T.hourly.replace('{n}', String(hourly.length)),
                h(
                  'div',
                  { className: 'qw-hours' },
                  [
                    // 前置「现在」列：用实况数据锚定时间线，随后的列为逐小时预报。
                    ready && current
                      ? {
                          now: true,
                          time: T.nowColumn ?? '现在',
                          code: current.code,
                          text: current.text,
                          temp: current.temperature,
                          humidity: current.humidity,
                          precip: current.precipitation,
                          wind: current.wind,
                          windScale: current.windScale,
                        }
                      : null,
                    ...hourly,
                  ]
                    .filter(Boolean)
                    .map((hour, index) =>
                      h(
                        'div',
                        {
                          className: 'qw-hour',
                          key: `${hour.time}-${index}`,
                          'data-now': hour.now ? 'true' : undefined,
                          title: `${hour.time} ${hour.text} ${deg(hour.temp)} ${T.humidity}${percentOf(hour.humidity)} ${windText(hour.wind, hour.windScale)} ${T.precip} ${precipText(hour.precip, hour.pop)}`,
                        },
                        h('span', { className: 'qw-muted' }, hour.time),
                        WeatherGlyph({ code: hour.code, size: 18 }),
                        h('b', null, deg(hour.temp)),
                        h('span', { className: 'qw-muted' }, hour.pop > 0 ? percentOf(hour.pop) : percentOf(hour.humidity)),
                      ),
                    ),
                ),
              )
            : null,

          // 分钟级降水：未来 2 小时每 5 分钟一柱，高度按该时段最大降水量归一化；
          // 仅随 apiMinutely 开关开启时展示，关闭时整块隐藏。
          ready && can('apiMinutely') && data?.minutely
            ? section(
                T.minutely,
                minutelyItems.length
                  ? [
                      h(
                        'div',
                        { className: 'qw-minutely' },
                        minutelyItems.map((item, index) => {
                          const isSnow = item.type === 'snow'
                          const precip = Number(item.precip) || 0
                          const height = maxMinutelyPrecip > 0 ? Math.max(3, Math.round((precip / maxMinutelyPrecip) * 34)) : 3
                          return h('div', {
                            key: `${item.time}-${index}`,
                            className: 'qw-minutely-bar',
                            'data-snow': isSnow ? 'true' : undefined,
                            style: { height: `${height}px` },
                            title: `${item.time} ${isSnow ? T.minutelySnow : T.minutelyRain} ${precip} mm`,
                          })
                        }),
                      ),
                      h(
                        'div',
                        { className: 'qw-minutely-axis' },
                        h('span', null, minutelyItems[0].time),
                        h('span', null, maxMinutelyPrecip > 0 ? `${T.minutelyRain} ${maxMinutelyPrecip} mm` : T.minutelyNoRain),
                        h('span', null, minutelyItems[minutelyItems.length - 1].time),
                      ),
                    ]
                  : h('div', { className: 'qw-minutely-axis' }, h('span', null, data.minutely.summary || T.minutelyNoRain)),
              )
            : null,

          ready && dailyList.length
            ? section(
                T.daily.replace('{n}', String(dailyList.length)),
                h(
                  'div',
                  { className: 'qw-days' },
                  dailyList.map((day, index) =>
                    h(
                      'div',
                      {
                        className: 'qw-day',
                        key: `${day.date}-${index}`,
                        // 次要信息（日出日落 / 月升月落 / 月相）收进悬停提示，行内只留高频项；
                        // 天文扩展 API 关闭时不显示这些字段。
                        title: can('apiAstronomy')
                          ? `${day.date} · ${T.sunrise} ${day.sunrise ?? '–'} · ${T.sunset} ${day.sunset ?? '–'} · ${T.moonrise} ${day.moonrise ?? '–'} · ${T.moonset} ${day.moonset ?? '–'} · ${T.moon} ${day.moonPhase ?? '–'}`
                          : day.date,
                      },
                      h(
                        'div',
                        { className: 'qw-day-main' },
                        h('span', { className: 'qw-muted' }, day.date),
                        WeatherGlyph({ code: day.code, size: 18 }),
                        h('span', null, `${day.textDay || '–'} / ${day.textNight || '–'}`),
                        h('b', null, degRange(day.min, day.max, unit)),
                      ),
                      h(
                        'div',
                        { className: 'qw-day-sub' },
                        h('span', null, precipCell(day.precip, day.pop)),
                        h('span', null, `${T.uv} ${day.uvMax ?? '–'}`),
                        h('span', null, `${T.humidity} ${percentOf(day.humidity)}`),
                        h('span', null, windText(day.wind, day.windScale)),
                      ),
                      data?.dayNightDetail && day.dayNight
                        ? h(
                            'div',
                            { className: 'qw-day-night' },
                            [
                              ['day', T.dayNightDay, T.dayNightDayTime],
                              ['night', T.dayNightNight, T.dayNightNightTime],
                            ].map(([part, label, time]) => {
                              const item = day.dayNight[part] ?? {}
                              return h(
                                'div',
                                { className: 'qw-day-night-row', key: part },
                                h('span', { className: 'qw-muted' }, `${label} ${time}`),
                                h('span', null, item.text || '–'),
                                h('b', null, deg(item.temp)),
                                h('span', null, `${T.humidity} ${percentOf(item.humidity)}`),
                                h('span', null, windText(item.wind, item.windScale)),
                                h('span', null, `${T.precip} ${precipCell(item.precip, item.pop)}`),
                              )
                            }),
                          )
                        : null,
                    ),
                  ),
                ),
              )
            : null,

          ready && air && can('apiAir')
            ? section(
                T.air,
                h(
                  'div',
                  { className: 'qw-note' },
                  h('i', { className: 'qw-aqi', style: { background: aqiColor(air.level) } }),
                  `${air.name} ${air.aqi}${air.category ? ` · ${air.category}` : ''}${air.level ? ` · ${T.levelLabel ?? ''} ${air.level}` : ''}${air.primary ? ` · ${T.primary} ${air.primary}` : ''}`,
                ),
                air.pollutants?.length
                  ? h(
                      'div',
                      { style: { marginTop: '6px' } },
                      // 颗粒物（PM2.5 / PM10）与气体污染物分两行显示。
                      [particles, gases].map((group, groupIndex) =>
                        group.length
                          ? h(
                              'div',
                              { className: 'qw-polls', key: `group-${groupIndex}`, style: groupIndex === 0 ? undefined : { marginTop: '6px' } },
                              group.map((item, index) =>
                                h(
                                  'span',
                                  { className: 'qw-poll', key: `${item.name}-${index}` },
                                  h('span', { className: 'qw-muted' }, pollutantLabel(item.name)),
                                  h('b', null, valueOf(item.value, '', 3)),
                                  h('span', { className: 'qw-muted' }, item.unit),
                                ),
                              ),
                            )
                          : null,
                      ),
                    )
                  : null,
                // 接口归因原文集中在「设置 → 关于」页的「归因·和风天气」区块；通用归因见窗口右下角。
              )
            : null,

          // 生活指数：今天全部类型（type=0），点击名称展开说明；仅随 apiIndices 开关展示。
          ready && can('apiIndices')
            ? section(
                T.indices,
                indices.length
                  ? h(
                      'div',
                      { className: 'qw-indices' },
                      indices.map((item, index) =>
                        h(
                          'details',
                          { className: 'qw-index', key: `${item.type}-${index}` },
                          h('summary', null,
                            h('b', null, item.name),
                            h('span', null, item.level),
                            h('i', null, item.category),
                          ),
                          item.text ? h('p', null, item.text) : h('p', { className: 'qw-muted' }, T.indicesEmpty),
                        ),
                      ),
                    )
                  : h('div', { className: 'qw-muted' }, T.indicesEmpty),
              )
            : null,

          ready && (today || current)
            ? section(
                T.uvSection,
                h(
                  'div',
                  { className: 'qw-polls' },
                  current && Number.isFinite(Number(current.uvIndex))
                    ? poll(T.uvNow, String(current.uvIndex), uvLevel(current.uvIndex))
                    : null,
                  today && Number.isFinite(Number(today.uvMax))
                    ? poll(T.uvPeak, String(today.uvMax), uvLevel(today.uvMax))
                    : null,
                  maxHourlyUv !== null && maxHourlyUv !== Number(today?.uvMax)
                    ? poll(T.uvMaxWindow.replace('{n}', String(hourly.length)), String(maxHourlyUv), uvLevel(maxHourlyUv))
                    : null,
                ),
              )
            : null,

          ready && today && can('apiAstronomy')
            ? section(
                T.sunMoon,
                // 太阳一行：日出 → 正午 → 日落
                h(
                  'div',
                  { className: 'qw-polls' },
                  poll(T.sunrise, today.sunrise ?? '–'),
                  poll(T.noon, today.solarNoon ?? '–'),
                  poll(T.sunset, today.sunset ?? '–'),
                ),
                // 月亮一行：月升 → 月落 → 月相
                h(
                  'div',
                  { className: 'qw-polls', style: { marginTop: '6px' } },
                  poll(T.moonrise, today.moonrise ?? '–'),
                  poll(T.moonset, today.moonset ?? '–'),
                  poll(T.moon, today.moonPhase ?? '–'),
                ),
              )
            : null,

          ready && can('apiWarning')
            ? h(
                'div',
                null,
                h(
                  'div',
                  { className: 'qw-caption' },
                  h('span', null, T.alerts),
                  // 数量只在有预警时显示，措辞为「共 n 条预警」；无预警时保持标题干净。
                  alerts.length ? h('span', null, T.alertsCount.replace('{n}', String(alerts.length))) : null,
                ),
                alerts.length
                  ? h('div', { className: 'qw-days' }, alerts.map((alert, index) => alertCard(alert, index, data.place?.tz)))
                  : h('div', { className: 'qw-note' }, T.noAlerts),
                alertNotes.length
                  ? h(
                      'div',
                      {
                        className: 'qw-note',
                        style: {
                          marginTop: '6px',
                          padding: '6px 9px',
                          border: '1px solid var(--dsw-alias-border-l1)',
                          borderRadius: '8px',
                          background: 'var(--dsw-alias-bg-layer-1)',
                          display: 'grid',
                          gap: '2px',
                          wordBreak: 'break-all',
                        },
                      },
                      alertNotes.map((note, index) => h('div', { key: `alert-attr-${index}` }, note)),
                    )
                  : null,
              )
            : null,

          firstRun
            ? null
            : h(
                'div',
                { className: 'qw-actions' },
                // 刷新已上移到标题行，这一行只留「设置」与右下角通用归因。
                h('button', { type: 'button', className: 'qw-button', onClick: () => setSettingsOpen(true) }, T.settings),
                // 右下角通用归因：预警归因在上方预警区末尾，规范链接与空气质量归因在「关于」页。
                data?.updatedAt
                  ? h(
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
                    )
                  : null,
              ),
        )
      }

      return WeatherWindow
    }
  },
})
