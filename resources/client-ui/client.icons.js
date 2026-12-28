/**
 * dsh-qweather Web UI 模块：天气图标与预警视觉。
 * 图标一律 24×24 几何 SVG——emoji 的字形尺寸、基线与内边距在各平台都不一致，
 * 与小号文字并排必然错位；SVG 几何统一、按天气类型着色，任何尺寸都对得齐。
 * 画法（线性 / 实心 / 双色 / 单色）由「设置 → 显示 → 天气图标」决定，
 * 见 ICON_STYLES 与 buildGlyph。
 */
window.__ModuleLoader__.load({
  id: '@LemonSSH/dsh-qweather',
  chunk: 'client.icons.js',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    return function createIcons(runtime) {
      const T = runtime.T

      /** 装饰性小图标共用的 SVG 外壳；extra 可覆盖 viewBox / fill / className。 */
      const iconSvg = (size, extra, ...children) =>
        h('svg', {
          viewBox: '0 0 24 24', width: size, height: size, 'aria-hidden': 'true',
          style: { flex: 'none', display: 'block' }, ...(extra ?? {}),
        }, ...children)

      const ALERT_STYLE = {
        red: { color: '#e5484d', rank: 6, ink: '#ffffff' },
        black: { color: '#3f3f46', rank: 5, ink: '#ffffff' },
        orange: { color: '#f08a24', rank: 4, ink: '#ffffff' },
        amber: { color: '#f0b429', rank: 4, ink: '#3f2a00' },
        purple: { color: '#a855f7', rank: 4, ink: '#ffffff' },
        yellow: { color: '#f2c200', rank: 3, ink: '#3f3200' },
        blue: { color: '#3b82f6', rank: 2, ink: '#ffffff' },
        green: { color: '#22c55e', rank: 1, ink: '#08300f' },
        white: { color: '#c9ccd1', rank: 1, ink: '#2b2b2b' },
        gray: { color: '#9ca3af', rank: 1, ink: '#1f2937' },
      }

      function alertStyle(code) {
        return ALERT_STYLE[String(code ?? '').toLowerCase()] ?? { color: '#f08a24', rank: 3, ink: '#ffffff' }
      }

      function strongestAlert(alerts) {
        let best = null
        for (const alert of Array.isArray(alerts) ? alerts : []) {
          const style = alertStyle(alert.color)
          if (!best || style.rank > best.rank) best = { ...style, alert }
        }
        return best
      }

      /** 定位图钉。 */
      function PinIcon(props) {
        return iconSvg(props?.size ?? 13, undefined,
          h('path', {
            d: 'M12 21s6.5-6.1 6.5-11a6.5 6.5 0 1 0-13 0C5.5 14.9 12 21 12 21Z',
            fill: 'none',
            stroke: 'currentColor',
            strokeWidth: 1.7,
            strokeLinejoin: 'round',
          }),
          h('circle', { cx: 12, cy: 10, r: 2.3, fill: 'currentColor' }),
        )
      }

      /** GitHub 猫徽标（octicon mark-github）。 */
      function GitHubIcon(props) {
        return iconSvg(props?.size ?? 14, { viewBox: '0 0 16 16', fill: 'currentColor' },
          h('path', {
            d: 'M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.24-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8Z',
          }),
        )
      }

      /**
       * 刷新（顺时针回旋箭头，lucide rotate-cw 形状）：天气小窗标题栏的刷新按钮用。
       * 图标自身不带动画，旋转由外层按钮的 `[data-pending="true"]` 驱动（见 client.styles.js），
       * 这样"进行中转、完成后静止显示"随状态自动切换。
       */
      function RefreshIcon(props) {
        return iconSvg(props?.size ?? 14, { className: 'qw-refresh' },
          h('path', {
            d: 'M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8',
            fill: 'none',
            stroke: 'currentColor',
            strokeWidth: 1.9,
            strokeLinecap: 'round',
            strokeLinejoin: 'round',
          }),
          h('path', {
            d: 'M21 3v5h-5',
            fill: 'none',
            stroke: 'currentColor',
            strokeWidth: 1.9,
            strokeLinecap: 'round',
            strokeLinejoin: 'round',
          }),
        )
      }

      /** 历史天气（lucide history：逆时针回旋箭头 + 时钟指针）。 */
      function HistoryIcon(props) {
        return iconSvg(props?.size ?? 14, { className: 'qw-history-icon' },
          h('path', {
            d: 'M3 12a9 9 0 1 0 2.64-6.36L3 8',
            fill: 'none',
            stroke: 'currentColor',
            strokeWidth: 1.9,
            strokeLinecap: 'round',
            strokeLinejoin: 'round',
          }),
          h('path', {
            d: 'M3 3v5h5',
            fill: 'none',
            stroke: 'currentColor',
            strokeWidth: 1.9,
            strokeLinecap: 'round',
            strokeLinejoin: 'round',
          }),
          h('path', {
            d: 'M12 7v5l3 2',
            fill: 'none',
            stroke: 'currentColor',
            strokeWidth: 1.9,
            strokeLinecap: 'round',
            strokeLinejoin: 'round',
          }),
        )
      }

      function AlertTriangle(props) {
        const style = props.style
        return h(
          'svg',
          {
            className: 'qw-alert-icon',
            viewBox: '0 0 24 22',
            width: props.width ?? 15,
            height: props.height ?? 14,
            role: 'img',
            'aria-label': props.label ?? T.alerts ?? '',
          },
          h('path', { d: 'M12 1.9 22.2 20.1H1.8Z', fill: style.color, stroke: style.color, strokeWidth: 1.4, strokeLinejoin: 'round' }),
          h('rect', { x: 11.1, y: 7.4, width: 1.8, height: 6.6, rx: 0.9, fill: style.ink }),
          h('circle', { cx: 12, cy: 16.9, r: 1.05, fill: style.ink }),
        )
      }

      /** condition code → 图标名（按范围查表，顺序与原 if 链一致，302~304 仍优先于雨）。 */
      const CONDITION_RANGES = [
        [100, 100, 'sun'], [150, 150, 'moon'], [151, 153, 'moon-cloud'], [101, 103, 'sun-cloud'],
        [104, 104, 'cloud'], [200, 213, 'wind'], [302, 304, 'storm'], [300, 399, 'rain'],
        [400, 499, 'snow'], [500, 515, 'fog'],
      ]
      function conditionIcon(code) {
        const c = Number(code)
        if (!Number.isFinite(c)) return 'thermo'
        const hit = CONDITION_RANGES.find(([lo, hi]) => c >= lo && c <= hi)
        return hit ? hit[2] : 'thermo'
      }

      const ICON_COLOR = {
        sun: '#f5a623',
        'sun-cloud': '#f5a623',
        moon: '#a9b3d6',
        'moon-cloud': '#a9b3d6',
        rain: '#4c8dff',
        storm: '#9b7bff',
        snow: '#57c1ff',
        wind: '#2fbfa5',
      }

      /**
       * 天气图标画法（设置 → 显示 → 天气图标）：
       *   line    线性描边（默认，原有外观）
       *   filled  实心填充 + 加粗细节
       *   duotone 同色淡底 + 描边
       *   mono    单色描边，颜色跟随当前文字
       */
      const ICON_STYLES = ['line', 'filled', 'duotone', 'mono']

      function normalizeIconStyle(value) {
        const style = String(value ?? '').trim().toLowerCase()
        return ICON_STYLES.includes(style) ? style : 'line'
      }

      /** 画法来自摘要载荷（Host 下发）；首帧还没有数据时按默认画法。 */
      function currentIconStyle() {
        return normalizeIconStyle(runtime?.store?.data?.iconStyle)
      }

      /**
       * SVG 树记忆化：输出只由 (画法, kind, size) 决定，而实况 + 逐时（最多 25 列）+
       * 每日列表一次渲染就要建几十棵结构重复的元素树。React 元素是不可变描述对象，
       * 按引用共享安全；键空间很小，兜底清空防漂移。
       */
      const GLYPH_CACHE = new Map()

      function WeatherGlyph(props) {
        const size = props?.size ?? 16
        const style = normalizeIconStyle(props?.style ?? currentIconStyle())
        const kind = conditionIcon(props?.code)
        const key = `${style}|${kind}|${size}`
        const hit = GLYPH_CACHE.get(key)
        if (hit) return hit
        const element = buildGlyph(kind, size, style)
        if (GLYPH_CACHE.size > 160) GLYPH_CACHE.clear()
        GLYPH_CACHE.set(key, element)
        return element
      }

      const CLOUD_PATH = 'M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z'
      const MOON_PATH = 'M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z'

      function buildGlyph(kind, size, style) {
        const mono = style === 'mono'
        const filled = style === 'filled'
        const duotone = style === 'duotone'
        const color = mono ? 'currentColor' : (ICON_COLOR[kind] ?? 'var(--dsw-alias-label-secondary)')
        // 双色铺一层同色淡底，实心铺满；描边与单色不铺底。fillOpacity 为 0 时直接不写，
        // 免得 React 在 SVG 属性上留下一个无意义的 0。
        const fillOpacity = filled ? 1 : duotone ? 0.22 : 0
        // 闭合形状与细节线共用的描边基线（键顺序对 React/SVG 无关）。
        const strokeBase = { stroke: color, strokeLinecap: 'round', strokeLinejoin: 'round' }
        // 闭合形状：实心时只留一道细边，避免同色粗描边把图形撑胖。
        const shape = {
          ...strokeBase,
          fill: fillOpacity ? color : 'none',
          fillOpacity: fillOpacity || undefined,
          strokeWidth: filled ? 1.1 : 1.7,
        }
        // 细节线（阳光、雨滴、雪花、风、雾）：实心时加粗，视觉重量才跟实心云匹配。
        const detail = { ...strokeBase, fill: 'none', strokeWidth: filled ? 2.5 : 1.7 }
        const line = (d) => h('path', { ...detail, key: d, d })
        const dot = (props) => h('circle', { ...shape, ...props })
        // 云底在 y19，组合图标用 0.78 缩放把云挪进上部，下方留给雨滴、雪花与闪电。
        const cloudGroup = (tx, ty, s = 0.78) =>
          h(
            'g',
            { key: 'cloud', transform: `translate(${tx} ${ty}) scale(${s})` },
            h('path', { ...shape, d: CLOUD_PATH }),
          )
        const dropX = [8.4, 12.2, 16]

        let body
        switch (kind) {
          case 'sun':
            body = [
              dot({ key: 'c', cx: 12, cy: 12, r: filled ? 4.4 : 3.9 }),
              line('M12 3.2v1.6'), line('M12 19.2v1.6'),
              line('M3.2 12h1.6'), line('M19.2 12h1.6'),
              line('M5.86 5.86l1.13 1.13'), line('M17.01 17.01l1.13 1.13'),
              line('M18.14 5.86l-1.13 1.13'), line('M6.99 17.01l-1.13 1.13'),
            ]
            break
          case 'moon':
            body = [h('path', { ...shape, key: 'moon', d: MOON_PATH })]
            break
          case 'sun-cloud':
            body = [
              dot({ key: 'c', cx: 17.3, cy: 6.4, r: 1.9 }),
              line('M17.3 3.1v1'), line('M20.6 6.4h-1'),
              line('M19.65 4.05l-.75.75'), line('M14.95 4.05l.75.75'),
              cloudGroup(1.1, 0.8),
            ]
            break
          case 'moon-cloud':
            body = [
              h('g', { key: 'moon', transform: 'translate(0.4 1) scale(0.6)' }, h('path', { ...shape, d: MOON_PATH })),
              cloudGroup(2.2, 1.6, 0.74),
            ]
            break
          case 'cloud':
            body = [cloudGroup(0, 0, 1)]
            break
          case 'rain':
            body = [cloudGroup(1.1, 0.8), ...dropX.map((x) => line(`M${x} 17.8l-.9 2.7`))]
            break
          case 'snow':
            body = [cloudGroup(1.1, 0.8), line('M8 19.5h2.3'), line('M11.6 21.7h2.3'), line('M15.2 19.5h2.3')]
            break
          case 'storm':
            body = [
              cloudGroup(1.1, 0.8),
              // 实心闪电用白芯叠在实心云上，否则同色会糊成一块。
              filled
                ? h('path', { key: 'bolt', d: 'M13.8 16.8 10 21.3h2.4l-1.1 2.3 4.9-5.8h-2.4l1-1Z', fill: '#ffffff', fillOpacity: 0.92 })
                : line('M13.6 17.2l-2.6 3.2h2.2l-1.4 2.4'),
            ]
            break
          case 'wind':
            body = [line('M9.59 4.59A2 2 0 1 1 11 8H2m10.59 11.41A2 2 0 1 0 14 16H2m15.73-8.27A2.5 2.5 0 1 1 19.5 12H2')]
            break
          case 'fog':
            body = [
              cloudGroup(1.1, 0),
              line('M5.6 19h3.2'), line('M9.6 21.4h3.6'), line('M14.6 19h3.2'),
            ]
            break
          default:
            body = [
              // 温度计本体是闭合路径：实心画法下改用加粗线条，避免内部水银柱被同色盖住。
              h('path', {
                ...(filled ? detail : shape),
                key: 'thermo',
                d: 'M14 4.5v9.9a4 4 0 1 1-4 0V4.5a2 2 0 0 1 4 0Z',
              }),
              line('M12 9.5v5'),
            ]
        }
        return h(
          'svg',
          {
            viewBox: '0 0 24 24',
            width: size,
            height: size,
            'aria-hidden': 'true',
            style: { display: 'block', flex: 'none', color },
          },
          body,
        )
      }

      return {
        alertStyle,
        strongestAlert,
        PinIcon,
        GitHubIcon,
        RefreshIcon,
        HistoryIcon,
        AlertTriangle,
        WeatherGlyph,
        normalizeIconStyle,
        ICON_STYLES,
      }
    }
  },
})
