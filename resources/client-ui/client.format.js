/**
 * dsh-qweather Web UI 模块：数值格式化与通用工具。
 * 唯一例外是 uvLevel —— 分级词汇来自语言字典，所以它持有 runtime 的 T。
 */
window.__ModuleLoader__.load({
  id: '@LemonSSH/dsh-qweather',
  chunk: 'client.format.js',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    return function createFormat(runtime) {
      const T = runtime.T

      /** 显示层温度换算：数据一律摄氏度；unit 为 'f' 时换算成华氏度再取整显示。 */
      function toDisplayTemp(value, unit) {
        const parsed = Number(value)
        if (!Number.isFinite(parsed)) return parsed
        return unit === 'f' ? parsed * 1.8 + 32 : parsed
      }

      /** 温度渲染：显式携带单位字母（21°C / 70°F），换算后的数值不再有歧义。 */
      function degree(value, unit) {
        const parsed = Number(value)
        if (!Number.isFinite(parsed)) return '–'
        return `${Math.round(parsed)}°${unit === 'f' ? 'F' : 'C'}`
      }

      /** 温度区间渲染：单位只出现一次（18~26°C），比「18°C~26°C」更紧凑。 */
      function degRange(min, max, unit) {
        if (!Number.isFinite(Number(min)) || !Number.isFinite(Number(max))) return '–'
        return `${Math.round(toDisplayTemp(min, unit))}~${Math.round(toDisplayTemp(max, unit))}°${unit === 'f' ? 'F' : 'C'}`
      }

      /** 摘要更新时间渲染为本地 HH:mm:ss；无法解析时返回空串。 */
      function updatedClock(iso) {
        const date = new Date(iso)
        return Number.isNaN(date.getTime())
          ? ''
          : date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
      }

      function percentOf(value) {
        const parsed = Number(value)
        if (!Number.isFinite(parsed)) return '–'
        return `${Math.round(parsed <= 1 ? parsed * 100 : parsed)}%`
      }

      /** AQI 等级配色固定不变：提到闭包层建一次，胶囊每次渲染都直接索引。 */
      const AQI_COLORS = ['#00e400', '#ffff00', '#ff7e00', '#ff0000', '#99004c', '#7e0023']

      function aqiColor(level) {
        const parsed = Number(level)
        if (!Number.isFinite(parsed)) return 'var(--dsw-alias-label-secondary)'
        return AQI_COLORS[Math.min(Math.max(parsed, 1), 6) - 1]
      }

      function valueOf(value, unit, digits = 1) {
        const parsed = Number(value)
        if (!Number.isFinite(parsed)) return '–'
        const factor = 10 ** digits
        return `${Math.round(parsed * factor) / factor}${unit ?? ''}`
      }

      /** 化学式渲染节点：能拆的带上标 <sub>（NO₂），拆不了（如 “PM 2.5”）原样返回。 */
      function pollutantLabel(name) {
        const match = /^([A-Za-z]+)(\d+)$/.exec(String(name ?? ''))
        return match ? [match[1], h('sub', { key: 'sub' }, match[2])] : name
      }

      /** 紫外线指数分级（WHO 口径）。 */
      function uvLevel(value) {
        const parsed = Number(value)
        if (!Number.isFinite(parsed)) return ''
        const scale = T.uvScale ?? []
        const band = [2, 5, 7, 10].findIndex((max) => parsed <= max)
        return scale[band === -1 ? 4 : band] ?? ''
      }

      /** 以文本读取用户选中的本地文件；File.text() 不可用时退回 FileReader。 */
      function readTextFile(file) {
        if (typeof file?.text === 'function') return file.text()
        return new Promise((resolve, reject) => {
          const reader = new FileReader()
          reader.onload = () => resolve(String(reader.result ?? ''))
          reader.onerror = () => reject(reader.error ?? new Error('read failed'))
          reader.readAsText(file)
        })
      }

      /** 公钥指纹：与控制台凭据页显示的 SHA256 对照用。 */
      async function sha256Hex(text) {
        try {
          const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
          return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('')
        } catch {
          return ''
        }
      }

      /** 两点间大圆距离（公里）。 */
      function distanceKm(from, to) {
        const lat1 = Number(from?.lat)
        const lon1 = Number(from?.lon)
        const lat2 = Number(to?.lat)
        const lon2 = Number(to?.lon)
        if (![lat1, lon1, lat2, lon2].every(Number.isFinite)) return null
        const rad = (deg) => (deg * Math.PI) / 180
        const dLat = rad(lat2 - lat1)
        const dLon = rad(lon2 - lon1)
        const a = Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLon / 2) ** 2
        return 6371 * 2 * Math.asin(Math.min(1, Math.sqrt(a)))
      }

      /** 上级地名（省 / 市）去空去重后拼成一行副标题。 */
      const placeSub = (place) => [...new Set([place?.adm1, place?.adm2].filter(Boolean))].join(' / ')

      return { toDisplayTemp, degree, degRange, updatedClock, percentOf, aqiColor, valueOf, pollutantLabel, uvLevel, readTextFile, sha256Hex, distanceKm, placeSub }
    }
  },
})
