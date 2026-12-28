/**
 * dsh-qweather Host 模块：常量与静态表。
 * 接口路径、action 列表、缓存时长、默认值，以及各类中文映射表。
 */

/** 和风天气接口路径。v1 接口用 经纬度 路径参数，v7 / geo 接口用 lon,lat 查询参数。 */
export const API = {
  lookup: '/geo/v2/city/lookup',
  topCity: '/geo/v2/city/top',
  poi: '/geo/v2/poi/lookup',
  poiRange: '/geo/v2/poi/range',
  current: '/weather/v1/current',
  hourly: '/weather/v1/hourly',
  daily: '/weather/v1/daily',
  alerts: '/weatheralert/v1/current',
  air: '/airquality/v1/current',
  airHourly: '/airquality/v1/hourly',
  airDaily: '/airquality/v1/daily',
  history: '/v7/historical/weather',
  minutely: '/v7/minutely/5m',
  sun: '/v7/astronomy/sun',
  moon: '/v7/astronomy/moon',
  solar: '/v7/astronomy/solar-elevation-angle',
  stormList: '/v7/tropical/storm-list',
  stormTrack: '/v7/tropical/storm-track',
  stormForecast: '/v7/tropical/storm-forecast',
  tide: '/v7/ocean/tide',
  // 太阳辐射预报：实际路径为 /solarradiation/v1/forecast/{lat}/{lon}，调用方拼上坐标。
  radiation: '/solarradiation/v1/forecast',
}

export const ACTIONS = [
  'current',
  'hourly',
  'daily',
  'alerts',
  'air',
  'indices',
  'minutely',
  'astro',
  'solar',
  'lookup',
  'history',
  'cyclone',
  'tide',
  'radiation',
  'summary',
]

/** 各接口的建议缓存时长（分钟）。官方最佳实践：实时数据 5 分钟，预报 30~60 分钟。 */
export const TTL_MINUTES = {
  current: 5,
  hourly: 30,
  daily: 60,
  alerts: 5,
  air: 15,
  airHourly: 30,
  airDaily: 60,
  indices: 120,
  minutely: 2,
  astro: 360,
  solar: 30,
  lookup: 1440,
  topCity: 1440,
  poi: 1440,
  poiRange: 1440,
  history: 1440,
  stormList: 360,
  stormTrack: 10,
  stormForecast: 30,
  tide: 360,
  radiation: 30,
}

/**
 * 和风天气「天气和基础服务」价格分组（基础 API）：0–50000 次/自然月免费，
 * 之后 950000 次按 ¥0.0007/次阶梯计费。计数在每个自然月 1 日 00:00（本机时间）重置。
 * 台风/海洋与太阳辐照属于另外的付费分组，不计入这份免费额度。
 */
export const BASIC_QUOTA = {
  freeLimit: 50_000,
  defaultReminder: 47_500,
  minReminder: 1,
  pricePerCall: 0.0007,
}

/** 控制台 API：最近 24 小时请求量统计（成功与错误分别列出）。 */
export const CONSOLE_STATS_PATH = '/metrics/v1/stats'

export const DEFAULTS = {
  lang: 'auto',
  tempUnit: 'c',
  iconStyle: 'line',
  cacheMinutes: 10,
  refreshMinutes: 15,
  hourlyHours: 24,
  dailyDays: 3,
  historyDays: 7,
  // 分钟级降水：未来 N 小时内无降水则隐藏该区块（8 / 12 / 24，默认 24）。
  autoLocate: true,
  // IP 定位服务：auto 依次尝试全部内置服务；也可在设置 → 位置手动指定。
  ipProvider: 'auto',
  // 多日预报：默认折叠日间/夜间详细预报，按需开启。
  dayNightDetail: false,
  // 胶囊自定义：默认展示天气图标、地区、温度、湿度、AQI 与预警，宽度不设上限。
  chipIcon: true,
  chipPlace: true,
  chipTemp: true,
  chipTempMode: 'today',
  chipHumidity: true,
  chipAqi: true,
  chipAlert: true,
  chipMaxWidth: 0,
  chipFontSize: 12,
  tokenTtlSeconds: 900,
  timeoutMs: 12_000,
  // 网络连接方式：none 直连 / system 系统代理 / custom 自定义代理；默认直连最安全。
  networkMode: 'none',
  proxyType: 'http',
  httpProxy: '',
  socks5Proxy: '',
  httpProxyUsername: '',
  httpProxyPassword: '',
  socks5ProxyUsername: '',
  socks5ProxyPassword: '',
  // 网络安全：允许代理 TUN 常用的 fake-ip 虚拟地址段，默认允许。
  allowFakeIp: true,
  // 「设置 → 功能」：基础 API 强制启用，扩展 API 默认开启，付费 API 默认关闭。
  apiGeo: true,
  apiWeather: true,
  apiWarning: true,
  apiAir: true,
  apiIndices: true,
  apiMinutely: true,
  apiHistory: true,
  apiAstronomy: true,
  apiCyclone: false,
  apiOcean: false,
  apiSolarRadiation: false,
  // 「设置 → 用量」：基础 API 本月调用次数提醒阈值（默认 47500，达到 50000 暂停）。
  usageReminder: BASIC_QUOTA.defaultReminder,
}

/** 所有对外 HTTP（天气、GeoIP、更新检查）共用的标识。 */
export const USER_AGENT = 'dsh-qweather/1.0'

/** 与 package.json、client.meta.js、client-ui.js 的 CHUNKS_REV 保持一致。 */
export const PLUGIN_VERSION = '0.1.15.261228'

/**
 * 「设置 → 功能」的 API 调用分组（按开发文档的 API 分支划分）：
 * - 基础功能含「天气预报」分支（实时 / 每日 / 小时）与 GeoAPI 分支（城市 / 热门城市 / POI 检索）；
 *   required 分组强制启用，不接受界面或配置文件关闭；
 * - 其余均为扩展功能，可独立开关；paid 付费 API 默认关闭，须显式开启。
 * - prefixes 是 callApi 的中央准入门槛，任何调用路径都绕不过去；
 * - actions 决定 qweather 工具向模型暴露哪些 action。
 */
export const API_GROUPS = [
  { key: 'apiGeo', required: true, paid: false, prefixes: ['/geo/v2/'], actions: ['lookup'] },
  { key: 'apiWeather', required: true, paid: false, prefixes: ['/weather/v1/'], actions: ['current', 'hourly', 'daily', 'summary'] },
  { key: 'apiWarning', required: false, paid: false, prefixes: ['/weatheralert/v1/'], actions: ['alerts'] },
  { key: 'apiAir', required: false, paid: false, prefixes: ['/airquality/v1/'], actions: ['air'] },
  { key: 'apiIndices', required: false, paid: false, prefixes: ['/v7/indices/'], actions: ['indices'] },
  { key: 'apiMinutely', required: false, paid: false, prefixes: ['/v7/minutely/'], actions: ['minutely'] },
  { key: 'apiHistory', required: false, paid: false, prefixes: ['/v7/historical/'], actions: ['history'] },
  { key: 'apiAstronomy', required: false, paid: false, prefixes: ['/v7/astronomy/'], actions: ['astro', 'solar'] },
  { key: 'apiCyclone', required: false, paid: true, prefixes: ['/v7/tropical/'], actions: ['cyclone'] },
  { key: 'apiOcean', required: false, paid: true, prefixes: ['/v7/ocean/'], actions: ['tide'] },
  { key: 'apiSolarRadiation', required: false, paid: true, prefixes: ['/solarradiation/'], actions: ['radiation'] },
]

/** 按请求路径找出所属的 API 分组；未登记的调用路径一律拒绝。 */
export function matchApiGroup(pathname) {
  const path = String(pathname ?? '')
  return API_GROUPS.find((group) => group.prefixes.some((prefix) => path.startsWith(prefix))) ?? null
}

/** 当前生效的 API 分组开关：required 分组恒为 true。 */
export function isApiGroupEnabled(settings, key) {
  const group = API_GROUPS.find((item) => item.key === key)
  if (!group) return false
  return group.required ? true : settings?.[key] === true
}

/** 当前允许模型使用的 action 列表（顺序同 ACTIONS）。 */
export function enabledActions(settings) {
  return ACTIONS.filter((action) => {
    if (action === 'summary') return true
    return API_GROUPS.some((group) => isApiGroupEnabled(settings, group.key) && group.actions.includes(action))
  })
}

/**
 * 在线升级检查入口：仓库的 DSH 插件索引 market/index.json，读取 versions[].version。
 * GitHub blob 页面地址在 update.js 中自动转成 raw 文件地址。
 * 独立设置文件里的 updateUrl 可覆盖，指向自己的发行渠道；留空则按「已是最新」处理。
 */
export const UPDATE_URL = 'https://github.com/LemonSSH/dsh-qweather/blob/main/market/index.json'
export const UPDATE_TTL_MS = 6 * 60 * 60_000
export const UPDATE_TIMEOUT_MS = 8000

/** 天气图标画法：线性 / 实心 / 双色 / 单色（设置 → 显示）。 */
export const ICON_STYLE_CHOICES = ['line', 'filled', 'duotone', 'mono']

/** IP 地址查询提供商：auto 表示沿用原来的自动回退顺序。 */
export const IP_PROVIDER_CHOICES = ['auto', 'myip', 'ipinfo', 'ipapi', 'ipapi-co']

/** 网络连接方式与自定义代理类型。 */
export const NETWORK_MODE_CHOICES = ['none', 'system', 'custom']
export const PROXY_TYPE_CHOICES = ['http', 'socks5']

/** 定位结果与手动位置相差超过这个距离（公里）就提示用户选择。 */
export const LOCATION_MISMATCH_KM = 15

/**
 * 把宿主 / 浏览器风格的语言代码（zh-CN、zh_TW、zh-Hant-HK、en-US…）折成插件用的语言码：
 * 中文按字形分流（简体 `zh`、繁体 `zh-tw`），其余取两位主语言，
 * 同时也是和风接口支持的 lang 值。无法识别时返回 ''，由调用方决定回退。
 */
export function normalizeLocaleCode(value) {
  const raw = String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/_/g, '-')
  const match = /^([a-z]{2})(?:-([a-z]{2,4}))?/.exec(raw)
  if (!match) return ''
  const base = match[1]
  const sub = match[2] ?? ''
  if (base !== 'zh') return base
  return sub === 'tw' || sub === 'hk' || sub === 'mo' || sub.startsWith('hant') ? 'zh-tw' : 'zh'
}

/**
 * 语言码 → locale 文件名。简体中文的语言码仍是 `zh`（和风接口要的就是这个值），
 * 但文件叫 `zh-cn.json`，与 `zh-tw.json` 配对；其余语言码即文件名。
 */
export function localeFileOf(code) {
  const safe = normalizeLocaleCode(code)
  if (!safe || safe === 'zh') return 'zh-cn'
  return safe
}

/** 界面允许的自动刷新间隔（分钟）：默认 15，可就近取允许值。 */
export const REFRESH_CHOICES = [10, 15, 20, 30, 60]

/** 界面可以选择的逐小时条数与每日天数。 */
export const HOURLY_CHOICES = [8, 12, 24]
export const DAILY_CHOICES = [3, 7]
export const HISTORY_DAY_CHOICES = [3, 7, 10]
/** 「设置 → 显示」：未来多少小时内无降水就不展示分钟级降水。 */

/** 胶囊自定义：可选最大宽度（px，0=不限）与字号（px）。 */
export const CHIP_MAX_WIDTH_CHOICES = [0, 120, 180, 240, 320, 480]
export const CHIP_FONT_SIZE_CHOICES = [10, 11, 12, 14, 16, 18, 20, 24]
/** 胶囊温度显示：today=今日温度范围（默认），now=当前实时温度。 */
export const CHIP_TEMP_MODE_CHOICES = ['today', 'now']

export const OUTPUT_SCHEMA = {
  type: 'object',
  properties: {
    action: { type: 'string', description: 'The action that produced this report.' },
    location: { type: 'string', description: 'The resolved place name.' },
    text: { type: 'string', description: 'The formatted weather report, or the bot summary JSON for action=summary.' },
    data: { type: 'object', description: 'Structured weather summary returned by action=summary.' },
  },
  required: ['action', 'location', 'text'],
  additionalProperties: false,
}

/** 16 方位风向中文名：采用气象惯用的「偏」字命名，避免「北东北风」这类生硬直译。 */
export const COMPASS_ZH = {
  n: '北风',
  nne: '东北偏北风',
  ne: '东北风',
  ene: '东北偏东风',
  e: '东风',
  ese: '东南偏东风',
  se: '东南风',
  sse: '东南偏南风',
  s: '南风',
  ssw: '西南偏南风',
  sw: '西南风',
  wsw: '西南偏西风',
  w: '西风',
  wnw: '西北偏西风',
  nw: '西北风',
  nnw: '西北偏北风',
  vrb: '不定风',
  none: '静风',
}

/**
 * 风向箭头：指向风的来向（与风向名称一致，如「北风」用 ↑）。
 * 16 方位归入 8 个方向箭头；不定风用环形箭头；静风无方向，不设箭头。
 */
export const COMPASS_ARROW = {
  n: '↑', nne: '↗', ne: '↗', ene: '→', e: '→', ese: '↘', se: '↘', sse: '↓',
  s: '↓', ssw: '↙', sw: '↙', wsw: '←', w: '←', wnw: '↖', nw: '↖', nnw: '↑',
  vrb: '⟳',
}

export const SEVERITY_ZH = {
  minor: '轻微',
  moderate: '中等',
  severe: '严重',
  extreme: '极端',
  unknown: '未知',
}

export const COLOR_ZH = {
  white: '白色',
  gray: '灰色',
  green: '绿色',
  blue: '蓝色',
  yellow: '黄色',
  amber: '琥珀色',
  orange: '橙色',
  red: '红色',
  purple: '紫色',
  black: '黑色',
}

export const MOON_PHASE_ZH = {
  'new-moon': '新月',
  'waxing-crescent': '蛾眉月',
  'first-quarter': '上弦月',
  'waxing-gibbous': '盈凸月',
  'full-moon': '满月',
  'waning-gibbous': '亏凸月',
  'last-quarter': '下弦月',
  'waning-crescent': '残月',
}

export const POI_TYPE_LABEL = { scenic: '景点', TSTA: '潮汐站点' }

export const SUBSCRIPT_DIGITS = { 0: '₀', 1: '₁', 2: '₂', 3: '₃', 4: '₄', 5: '₅', 6: '₆', 7: '₇', 8: '₈', 9: '₉' }

export const PRECIPITATION_LABEL = {
  rain: '雨',
  snow: '雪',
  ice: '冰粒',
  mixed: '混合降水',
  none: '无降水',
  unknown: '未知',
}
