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

      /** UTC 偏移渲染：UTC+8:00 / UTC-5:30（小时不补零，与示例格式一致）。 */
      function utcOffsetText(minutes) {
        const sign = minutes >= 0 ? '+' : '-'
        const abs = Math.abs(minutes)
        return `${sign}${Math.floor(abs / 60)}:${String(abs % 60).padStart(2, '0')}`
      }

      /** IANA 时区在某时刻的 UTC 偏移（分钟）；拿不到返回 null。 */
      function tzOffsetMinutes(date, tz) {
        try {
          const parts = new Intl.DateTimeFormat('en-US', {
            timeZone: tz,
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
            hourCycle: 'h23',
          }).formatToParts(date)
          const get = (type) => Number(parts.find((part) => part.type === type)?.value ?? 0)
          const localAsUTC = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second'))
          return Math.round((localAsUTC - date.getTime()) / 60_000)
        } catch {
          return null
        }
      }

      /**
       * 预警时间渲染：yyyy-mm-dd hh:mm:ss (UTC±h:mm)，时区以定位城市为准。
       * 和风预警时间形如 2026-12-21T16:46+08:00（城市当地时间，可能不带秒）；
       * ISO 自带偏移只作为定位城市时区不可用时的兜底。
       */
      function alertTime(iso, tz) {
        const raw = String(iso ?? '').trim()
        if (!raw) return '–'
        // 和风实际返回的 effectiveTime/expireTime 可能省略秒（16:46+08:00），
        // 秒缺省为 00；也兼容带秒、带小数秒与空格分隔的形式。
        const match = /^(\d{4})-(\d{1,2})-(\d{1,2})[T ](\d{1,2}):(\d{2})(?::(\d{2}))?(?:[.,]\d+)?(Z|[+-]\d{2}:?\d{2})?$/.exec(raw)
        if (!match) return raw
        const [, year, month, day, hour, minute, second = '00', zone] = match
        const pad = (value) => String(value).padStart(2, '0')
        const wallUTC = Date.UTC(+year, +month - 1, +day, +hour, +minute, +second)
        let sourceOffset = null
        if (zone === 'Z') {
          sourceOffset = 0
        } else if (zone) {
          const sign = zone[0] === '-' ? -1 : 1
          const digits = zone.slice(1).replace(':', '')
          sourceOffset = sign * (Number(digits.slice(0, 2)) * 60 + Number(digits.slice(2, 4)))
        }
        // 没带偏移时按城市当地时间解读（和风预警时间的口径）。
        if (sourceOffset === null) sourceOffset = tz ? tzOffsetMinutes(new Date(wallUTC), tz) : null
        if (sourceOffset === null) return raw
        const instant = wallUTC - sourceOffset * 60_000
        // 目标偏移严格以定位城市为准；城市时区不可用时退回源偏移。
        const targetOffset = tz ? tzOffsetMinutes(new Date(instant), tz) ?? sourceOffset : sourceOffset
        const local = new Date(instant + targetOffset * 60_000)
        const stamp = `${pad(local.getUTCFullYear())}-${pad(local.getUTCMonth() + 1)}-${pad(local.getUTCDate())} ${pad(local.getUTCHours())}:${pad(local.getUTCMinutes())}:${pad(local.getUTCSeconds())}`
        return `${stamp} (UTC${utcOffsetText(targetOffset)})`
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

      return { toDisplayTemp, degree, degRange, updatedClock, alertTime, percentOf, aqiColor, valueOf, pollutantLabel, uvLevel, readTextFile, sha256Hex, distanceKm, placeSub }
    }
  },
})
