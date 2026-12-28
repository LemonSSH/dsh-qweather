/**
 * dsh-qweather Web UI 模块：元信息与最小常量。
 * 由入口 client-ui.js 经 require.async 按需加载；包内 chunk，不是 ESM。
 */
window.__ModuleLoader__.load({
  id: '@LemonSSH/dsh-qweather',
  chunk: 'client.meta.js',
  factory() {
    /**
     * 文案全部来自 locale/*.json（与代码分离），由 Host 的 /qweather/locale/<lang> 路由提供。
     * 加载失败时用这份最小兜底，保证界面不至于空白。
     */
    const FALLBACK = {
      title: 'QWeather',
      loading: 'Loading…',
      loadingSettings: 'Loading settings…',
      unavailable: 'QWeather · unavailable',
      unconfigured: 'QWeather · not configured',
      close: 'Close',
      settings: 'Settings',
      tabChip: 'Chip',
      chipHint: 'Customize the weather chip: toggle each item, adjust width and font size',
      chipIcon: 'Weather icon',
      chipPlace: 'Place name',
      chipTemp: 'Temperature',
      chipTempMode: 'Temperature display',
      chipTempModeHint: 'Show today’s temperature range or the current live temperature on the chip',
      chipTempToday: 'Today',
      chipTempNow: 'Live now',
      chipHumidity: 'Humidity',
      chipAqi: 'Air quality (AQI)',
      chipAlert: 'Alert badge',
      chipMaxWidth: 'Maximum width',
      chipWidthAuto: 'Unlimited',
      chipFontSize: 'Font size',
      alertDetails: 'Details',
      noPrecip: 'No precipitation',
      minutely: 'Minutely precipitation',
      minutelyNext2h: 'Next 2 hours',
      minutelyNoRain: 'No precipitation in the next 2 hours',
      minutelyRain: 'Rain',
      minutelySnow: 'Snow',
      minutelyDryHours: 'Hide minutely precipitation when dry',
      minutelyDryHoursHint: 'Hide the minutely precipitation section when no precipitation is forecast within the selected hours (default 24)',
      indices: 'Life indices',
      indicesEmpty: 'No life indices available',
      dayNightDay: 'Day',
      dayNightNight: 'Night',
      dayNightDayTime: '7:00–19:00',
      dayNightNightTime: '19:00–next day 7:00',
      dayNightDetail: 'Day/night detail',
      dayNightDetailHint: 'Show day (7:00–19:00) and night (19:00–next day 7:00) condition, temperature, humidity, wind and precipitation in the daily forecast',
      ipProvider: 'IP lookup provider',
      ipProviderHint: 'Service used for IP-based location; manual choice uses only that service',
      ipProviderAuto: 'Auto (MyIP.la first)',
      importSettings: 'Import settings',
      exportSettings: 'Export settings',
      importing: 'Importing…',
      exporting: 'Exporting…',
      imported: 'Settings imported',
      exported: 'Settings exported — check your downloads',
      transferHint: 'Export without the private key; import overwrites all settings and accepts only unmodified exports.',
      transferPickFiles: 'Choose the settings file (.yml)',
      transferNoSettings: 'None of the selected files is a settings file (.yml)',
      transferDownloadFailed: 'The browser did not save the exported file',
      poweredBy: 'Weather service powered by QWeather',
      tabAbout: 'About',
      aboutIntro: 'QWeather weather tool and composer weather chip for DSH.',
      aboutVersion: 'Version',
      aboutDeveloper: 'Developer',
      aboutHome: 'Project home',
      locateIpv6: 'IPv6 location',
      locateIpv4: 'IPv4 location',
      locateProxy: 'Proxy exit IP location',
      locateTimezone: 'Timezone estimate',
      updateHint: 'Online upgrade only checks for a new version; it never installs automatically. Use the DSH plugin manager to install.',
      updateCheck: 'Check for updates',
      updateChecking: 'Checking…',
      updateAvailable: 'Update available',
      updateCurrent: 'You are up to date',
      updateLatest: 'Latest version',
      updateOpenRelease: 'Open release page',
      updateFailed: 'Update check failed',
    }

    /**
     * 宿主 locale → 语言码：zh / zh-tw / 其他两位主语言（简体的文件名是 locale/zh-cn.json，
     * 由 Host 侧 localeFileOf 映射，客户端只说码）。
     * 与 Host 侧 constants.js 的 normalizeLocaleCode 同一套规则（改一处就要改两处，
     * test/client-harness.mjs 会拿同一批输入比对两边结果）。
     */
    function uiLangOf(id) {
      const raw = String(id ?? '').trim().toLowerCase().replace(/_/g, '-')
      const match = /^([a-z]{2})(?:-([a-z]{2,4}))?/.exec(raw)
      if (!match) return 'zh'
      const base = match[1]
      const sub = match[2] ?? ''
      if (base !== 'zh') return base
      return sub === 'tw' || sub === 'hk' || sub === 'mo' || sub.startsWith('hant') ? 'zh-tw' : 'zh'
    }

    return {
      FALLBACK,
      REFRESH_FALLBACK: [10, 15, 20, 30, 60],
      uiLangOf,

      // 关于页信息：发新版本时改这里（版本号与 package.json 保持一致）。
      PLUGIN_VERSION: '0.1.13.261228',
      // 关于页标题旁的发布阶段徽标（Alpha / Beta / 稳定版留空）。
      PLUGIN_STAGE: 'Alpha',
      PLUGIN_AUTHOR: 'LemonSSH',
      PLUGIN_REPO: 'https://github.com/LemonSSH/dsh-qweather',
      QWEATHER_HOME_URL: 'https://www.qweather.com',
      QWEATHER_ATTRIBUTION_URL: 'https://developer.qweather.com/attribution.html',

      /** 保存/重置后稍等再重取，给 Host 端缓存换血留出时间。 */
      delay: (ms) => new Promise((resolve) => window.setTimeout(resolve, ms)),
    }
  },
})
