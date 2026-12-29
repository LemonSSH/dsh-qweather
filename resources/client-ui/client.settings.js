/**
 * dsh-qweather Web UI 模块：设置窗（shell.overlay，独立于天气小窗）。
 * 九个选项卡按「高频呈现（显示 / 胶囊 / 位置）→ 接入与接口（凭据 / 功能 / 用量）→ 连接与系统（网络 / 维护 / 关于）」排列：
 * 显示 / 胶囊 / 位置 / 凭据 / 功能 / 用量 / 网络 / 维护 / 关于。
 * 自动刷新间隔是天气小窗的自动数据刷新间隔，保留在「显示」页；历史天数并入「功能」页（紧邻历史天气开关）。
 * 保存写回 Host 的独立设置文件，
 * 界面从不接触密钥文本；密钥文件与指纹的状态由 Host 实时复核，本机凭据被清理时在此确认后重置。
 * 非界面通道的配置写入会挂在「待确认」列表里，须在这里人工点允许才生效。
 * 「胶囊」页可逐项开关胶囊上的图标 / 地区 / 温度 / 湿度 / AQI / 预警，并调整最大宽度与字号。
 */
window.__ModuleLoader__.load({
  id: '@LemonSSH/dsh-qweather',
  chunk: 'client.settings.js',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    return function createSettings(runtime, format, icons, browser, meta, transfer, usage) {
      const { T, patch, refresh, detectLocation, setWeatherOpen, setSettingsOpen, callJson, checkUpdate, locateLabel, writeHeaders, setUiToken } = runtime
      const { importSettings: importSettingsFile, exportSettings: exportSettingsFile } = transfer
      const { FloatingWindow, useWindowChrome } = browser
      const { GitHubIcon, PinIcon } = icons
      const { REFRESH_FALLBACK, PLUGIN_VERSION, PLUGIN_STAGE, PLUGIN_AUTHOR, PLUGIN_REPO, QWEATHER_ATTRIBUTION_URL, delay } = meta

      const EMPTY_FIELDS = {
        apiHost: '',
        projectId: '',
        keyId: '',
        developerId: '',
        publicKeyFingerprint: '',
        location: '',
        lang: 'zh',
        tempUnit: 'c',
        iconStyle: 'line',
        ipProvider: 'auto',
        dayNightDetail: false,
        chipIcon: true,
        chipPlace: true,
        chipTemp: true,
        chipTempMode: 'today',
        chipHumidity: true,
        chipAqi: true,
        chipAlert: true,
        chipMaxWidth: 0,
        chipFontSize: 12,
        range: '',
        networkMode: 'none',
        proxyType: 'http',
        httpProxy: '',
        socks5Proxy: '',
        httpProxyUsername: '',
        httpProxyPassword: '',
        socks5ProxyUsername: '',
        socks5ProxyPassword: '',
        hasHttpProxyPassword: false,
        hasSocks5ProxyPassword: false,
        httpProxyClearPassword: false,
        socks5ProxyClearPassword: false,
        allowFakeIp: true,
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
        usageReminder: 47500,
      }

      /** 「功能」页免费 API 分组，与 Host 的 API_GROUPS 一一对应（基础功能 + 免费扩展）。 */
      const API_GROUP_ROWS = [
        { key: 'apiGeo', label: 'apiGroupApiGeo', required: true },
        { key: 'apiWeather', label: 'apiGroupApiWeather', required: true },
        { key: 'apiWarning', label: 'apiGroupApiWarning' },
        { key: 'apiAir', label: 'apiGroupApiAir' },
        { key: 'apiIndices', label: 'apiGroupApiIndices' },
        { key: 'apiMinutely', label: 'apiGroupApiMinutely' },
        { key: 'apiHistory', label: 'apiGroupApiHistory' },
        { key: 'apiAstronomy', label: 'apiGroupApiAstronomy' },
      ]

      /** 「功能」页付费 API 单独列出，默认关闭。 */
      const API_PAID_ROWS = [
        { key: 'apiCyclone', label: 'apiGroupApiCyclone', paid: true },
        { key: 'apiOcean', label: 'apiGroupApiOcean', paid: true },
        { key: 'apiSolarRadiation', label: 'apiGroupApiSolarRadiation', paid: true },
      ]

      /** POST 到同源路由并读回 JSON；始终带 JSON 头以满足 Host 的 CSRF 校验。 */
      const postJson = (path, payload) =>
        callJson(path, {
          method: 'POST',
          headers: { 'content-type': 'application/json', ...writeHeaders() },
          body: payload === undefined ? '{}' : JSON.stringify(payload),
        })

      /** 待确认写入的动作标识 → 界面文案。 */
      const GATE_ACTION_LABELS = {
        'settings.save': T.gateActionSave,
        'settings.import': T.gateActionImport,
        'settings.reset': T.gateActionReset,
        'store.resetCredentials': T.gateActionCredReset,
        'keys.generate': T.gateActionKeygen,
        'keys.import': T.gateActionKeyImport,
        'usage.continue': T.gateActionUsageContinue,
      }

      /** 外链兜底：只接受无用户信息的 https 绝对地址，避免远端升级索引塞入危险协议或伪装域名。 */
      const safeReleaseUrl = (value) => {
        try {
          const parsed = new URL(String(value ?? ''))
          return parsed.protocol === 'https:' && !parsed.username && !parsed.password ? parsed.href : ''
        } catch {
          return ''
        }
      }

      function SettingsWindow() {
        const state = runtime.useStore()
        const windowUi = useWindowChrome()
        const [fields, setFields] = React.useState(null)
        // 用户每次就地修改表单都会推进 epoch；异步 loadDetail 回来时若 epoch 变了就保留用户编辑，
        // 避免打开设置时仍在途的详情请求把刚点下的 API 开关覆盖回原值。
        const fieldsEpoch = React.useRef(0)
        const setFieldsRaw = React.useCallback((updater) => {
          setFields(updater)
        }, [])
        const setUserFields = React.useCallback((updater) => {
          fieldsEpoch.current += 1
          setFields(updater)
        }, [])
        const [choices, setChoices] = React.useState(REFRESH_FALLBACK)
        const [hourlyChoices, setHourlyChoices] = React.useState([8, 12, 24])
        const [dailyChoices, setDailyChoices] = React.useState([3, 7])
        const [chipMaxWidthChoices, setChipMaxWidthChoices] = React.useState([0, 120, 180, 240, 320, 480])
        const [chipFontSizeChoices, setChipFontSizeChoices] = React.useState([10, 11, 12, 14, 16, 18, 20, 24])
        const [chipTempModeChoices, setChipTempModeChoices] = React.useState(['today', 'now'])
        const [ipProviderChoices, setIpProviderChoices] = React.useState(['auto', 'ipinfo', 'ipapi', 'ipapi-co', 'myip'])
        const [status, setStatus] = React.useState('')
        const [saving, setSaving] = React.useState(false)
        const [detail, setDetail] = React.useState(null)
        const [cacheState, setCacheState] = React.useState({ busy: false, label: '' })
        const [resetState, setResetState] = React.useState({ busy: false, label: '', armed: false })
        const [dirState, setDirState] = React.useState({ busy: false, label: '' })
        const [transferState, setTransferState] = React.useState({ busy: false, action: '', status: '' })
        const [keyBusy, setKeyBusy] = React.useState(false)
        // 原生 confirm 被 webview 拦掉时，就地渲染同一套确认流程：{ message, yes, no }
        const [keyConfirm, setKeyConfirm] = React.useState(null)
        // 启用付费 API 的就地二次确认：{ label, yes, no }，付费名称在确认文案中加红加粗。
        const [paidConfirm, setPaidConfirm] = React.useState(null)
        // 待确认的外部写入请求（Agent / 脚本通道发起的），来自 /qweather/gate/pending。
        const [gateItems, setGateItems] = React.useState([])
        // 本机凭据重置按钮的二次确认状态。
        const [keyResetState, setKeyResetState] = React.useState({ busy: false, label: '', armed: false })
        const privateInput = React.useRef(null)
        const publicInput = React.useRef(null)
        const importInput = React.useRef(null)
        const open = state.settingsOpen
        const openRef = React.useRef(open)
        openRef.current = open
        const updateState = state.update ?? { busy: false, result: null, error: '', checkedAt: 0 }

        const loadDetail = React.useCallback(async () => {
          const epoch = fieldsEpoch.current
          try {
            const payload = await callJson('/qweather/settings')
            if (openRef.current && fieldsEpoch.current === epoch) {
              setFieldsRaw({
                ...(payload.fields ?? {}),
                httpProxyPassword: '',
                socks5ProxyPassword: '',
                httpProxyClearPassword: false,
                socks5ProxyClearPassword: false,
              })
            }
            // 界面通道凭据：之后的写请求带上它，人工点击不再触发额外门槛。
            setUiToken(payload.uiToken)
            setDetail(payload)
            if (Array.isArray(payload.refreshChoices) && payload.refreshChoices.length) setChoices(payload.refreshChoices)
            if (Array.isArray(payload.hourlyChoices) && payload.hourlyChoices.length) setHourlyChoices(payload.hourlyChoices)
            if (Array.isArray(payload.dailyChoices) && payload.dailyChoices.length) setDailyChoices(payload.dailyChoices)
            if (Array.isArray(payload.chipMaxWidthChoices) && payload.chipMaxWidthChoices.length) setChipMaxWidthChoices(payload.chipMaxWidthChoices)
            if (Array.isArray(payload.chipFontSizeChoices) && payload.chipFontSizeChoices.length) setChipFontSizeChoices(payload.chipFontSizeChoices)
            if (Array.isArray(payload.chipTempModeChoices) && payload.chipTempModeChoices.length) setChipTempModeChoices(payload.chipTempModeChoices)
            if (Array.isArray(payload.ipProviderChoices) && payload.ipProviderChoices.length) setIpProviderChoices(payload.ipProviderChoices)
          } catch {
            if (openRef.current && fieldsEpoch.current === epoch) setFieldsRaw({ ...EMPTY_FIELDS })
          }
        }, [setFieldsRaw])

        /** 外部写入的待确认列表：设置窗打开期间每 3 秒轮询一次。 */
        const pollGate = React.useCallback(async () => {
          try {
            const payload = await callJson('/qweather/gate/pending')
            setGateItems(Array.isArray(payload?.pending) ? payload.pending : [])
          } catch {
            // 轮询失败保持上次状态。
          }
        }, [])

        /** 在线升级检查：手动点击只负责发起，结果与自动检查共用 runtime.store.update。 */
        const runUpdateCheck = React.useCallback(() => {
          void checkUpdate()
        }, [checkUpdate])

        React.useEffect(() => {
          // 组件常驻挂载（overlay 关闭只是不渲染），上次的临时提示不会自己消失：
          // 每次重新打开设置都清掉「保存完毕」等状态与维护页按钮的残留标签。
          if (open) {
            setStatus('')
            setCacheState({ busy: false, label: '' })
            setResetState({ busy: false, label: '', armed: false })
            setDirState({ busy: false, label: '' })
            setTransferState({ busy: false, action: '', status: '' })
            setKeyBusy(false)
            setKeyConfirm(null)
            setPaidConfirm(null)
            setKeyResetState({ busy: false, label: '', armed: false })
            patch({ update: { busy: false, result: null, error: '', checkedAt: 0 } })
            loadDetail()
            void pollGate()
          } else {
            // 关闭时清掉上一轮的字段快照：下次打开先显示「正在加载设置…」，
            // 不会拿旧值渲染开关，也不给在途详情请求留下覆盖新点击的机会。
            setFieldsRaw(null)
          }
        }, [open, loadDetail, pollGate])

        // 设置窗打开期间轮询「待确认的外部写入」。
        React.useEffect(() => {
          if (!open) return undefined
          const timer = window.setInterval(() => void pollGate(), 3000)
          return () => window.clearInterval(timer)
        }, [open, pollGate])

        if (!open) return null

        const set = (name) => (event) => {
          const value = event.target.value
          setUserFields((current) => {
            const next = { ...(current ?? {}), [name]: value }
            if (name === 'httpProxyPassword' && value) delete next.httpProxyClearPassword
            if (name === 'socks5ProxyPassword' && value) delete next.socks5ProxyClearPassword
            return next
          })
        }

        /**
         * 把选中的文件读成文本：界面只走内容通道，本机绝对路径不进界面、不进请求。
         */
        const readTextFile = (file) =>
          new Promise((resolve, reject) => {
            const reader = new FileReader()
            reader.onload = () => resolve(String(reader.result ?? ''))
            reader.onerror = () => reject(reader.error ?? new Error(String(file.name)))
            reader.readAsText(file)
          })

        /**
         * 导入密钥：读出密钥文本交给 Host，校验通过后由 Host 落成配置目录里的标准文件。
         * 私钥文本只在本次请求里出现：不进界面状态、不进设置、不回显。
         */
        const importKeyFile = (kind) => async (event) => {
          const file = event.target.files?.[0]
          event.target.value = ''
          if (!file) return
          setKeyBusy(true)
          setStatus(T.importingKey ?? T.importing)
          try {
            const text = await readTextFile(file)
            const payload = kind === 'private' ? { privateKey: text } : { publicKey: text }
            const result = await postJson('/qweather/keys/import', payload)
            if (result.ok) {
              setStatus(`${T.keyImported}：${file.name}`)
              await loadDetail()
              await refresh()
            } else if (result.needsBrowserConfirm) {
              noteBrowserConfirm(result)
            } else {
              setStatus(String(result.error ?? T.unavailable))
            }
          } catch (cause) {
            setStatus(cause?.message ?? String(cause))
          } finally {
            setKeyBusy(false)
          }
        }

        /**
         * 一键生成密钥对：Host 把密钥按标准文件名写进配置目录、登记公钥指纹，
         * 并把公钥复制一份 .txt 到桌面方便上传控制台。已有记录时先确认是否覆盖。
         */
        const generateKeypair = async () => {
          const run = async (overwrite) => {
            setKeyBusy(true)
            setStatus(T.generating)
            try {
              const result = await postJson('/qweather/keys/generate', { overwrite })
              if (result.needsConfirm) {
                setStatus('')
                return result
              }
              if (result.needsBrowserConfirm) {
                setStatus(T.browserConfirmPending)
                void pollGate()
                return result
              }
              if (result.ok) {
                const desktop = result.desktopCopy ? `（${T.desktopCopied}）` : ''
                setStatus(`${T.keyGenerated}${desktop}`)
                await loadDetail()
                await refresh()
              } else {
                setStatus(String(result.error ?? T.unavailable))
              }
              return result
            } catch (cause) {
              setStatus(cause?.message ?? String(cause))
              return { ok: false }
            } finally {
              setKeyBusy(false)
            }
          }
          const first = await run(false)
          if (!first?.needsConfirm) return
          const overwrite = async () => run(true)
          const cancelled = () => setStatus(T.generateKeyCancelled)

          if (typeof window.confirm === 'function') {
            if (window.confirm(T.generateKeyConfirm)) await overwrite()
            else cancelled()
            return
          }
          setKeyConfirm({
            message: T.generateKeyConfirm,
            yes: async () => {
              setKeyConfirm(null)
              await overwrite()
            },
            no: () => {
              setKeyConfirm(null)
              cancelled()
            },
          })
        }

        /** 待确认写入的人工裁决：允许 / 拒绝都只影响这一条一次性凭据。 */
        const gateDecide = async (id, accept) => {
          try {
            await postJson('/qweather/gate/confirm', { id, accept })
            await pollGate()
          } catch (cause) {
            setStatus(cause?.message ?? String(cause))
          }
        }

        /** 本机凭据被清理后的重置：二次确认后删除本机密钥条目并恢复出厂设置。 */
        const resetLocalCreds = async () => {
          if (!keyResetState.armed) {
            setKeyResetState({ busy: false, label: T.storeKeyResetConfirm, armed: true })
            window.setTimeout(() => setKeyResetState((current) => (current.armed ? { busy: false, label: '', armed: false } : current)), 4000)
            return
          }
          setKeyResetState({ busy: true, label: T.resetting, armed: false })
          try {
            const result = await postJson('/qweather/store/reset-credentials')
            if (result.ok) {
              setKeyResetState({ busy: false, label: T.storeKeyResetDone, armed: false })
              await delay(1600)
              await loadDetail()
              await refresh()
            } else {
              setKeyResetState({ busy: false, label: String(result.error ?? T.unavailable), armed: false })
            }
          } catch (cause) {
            setKeyResetState({ busy: false, label: cause?.message ?? String(cause), armed: false })
          }
        }

        /** 需要浏览器确认的写入结果统一提示。 */
        const noteBrowserConfirm = (result) => {
          setStatus(T.browserConfirmPending)
          void pollGate()
          return result
        }

        const save = async () => {
          if (!fields) return
          // 必填表只在保存时组装（曾用字段名 + 当前文案），不再占用每次渲染。
          const requiredFields = [
            ['apiHost', T.apiHost],
            ['projectId', T.projectId],
            ['keyId', T.keyId],
            ['developerId', T.developerId],
          ]
          const missing = requiredFields
            .filter(([name]) => !String(fields[name] ?? '').trim())
            .map(([, label]) => label)
          // 私钥同样是必填：看 Host 实时回报的目录状态（导入或生成后即可通过）。
          if (!detail?.hasPrivateKey && !String(fields.publicKeyFingerprint ?? detail?.publicKeyFingerprint ?? '').trim()) missing.push(T.privateKey)
          if (missing.length) {
            setStatus(`${T.requiredMissing}：${missing.join('、')}`)
            return
          }
          setSaving(true)
          setStatus(T.saving)
          try {
            const payload = { ...fields }
            // 代理密码只在本次新填或明确点「清除」时提交，留空表示保持已保存的密码不变。
            for (const kind of ['http', 'socks5']) {
              const passKey = `${kind}ProxyPassword`
              const clearKey = `${kind}ProxyClearPassword`
              const hasKey = kind === 'http' ? 'hasHttpProxyPassword' : 'hasSocks5ProxyPassword'
              if (!payload[passKey] && !payload[clearKey]) delete payload[passKey]
              delete payload[clearKey]
              delete payload[hasKey]
            }
            const result = await postJson('/qweather/settings', payload)
            if (result.ok) {
              setStatus(T.saved)
              await delay(1600)
              await refresh()
              // 保存成功直接回到天气小窗，不用再手动关设置。
              setSettingsOpen(false)
              setWeatherOpen(true)
            } else if (result.needsBrowserConfirm) {
              noteBrowserConfirm(result)
            } else {
              setStatus(String(result.error ?? T.unavailable))
            }
          } catch (cause) {
            setStatus(cause?.message ?? String(cause))
          } finally {
            setSaving(false)
          }
        }

        const clearCache = async () => {
          setCacheState({ busy: true, label: T.clearing })
          try {
            const result = await postJson('/qweather/cache/clear')
            if (result.ok) {
              await refresh()
              setCacheState({ busy: false, label: T.cacheCleared })
            } else {
              setCacheState({ busy: false, label: String(result.error ?? T.unavailable) })
            }
          } catch (cause) {
            setCacheState({ busy: false, label: cause?.message ?? String(cause) })
          }
          window.setTimeout(() => setCacheState({ busy: false, label: '' }), 2500)
        }

        /** 在系统文件管理器里打开设置目录：界面不再显示文件路径，要看细节就直接进目录。 */
        const openStoreDir = async () => {
          setDirState({ busy: true, label: T.openingDir })
          try {
            const result = await postJson('/qweather/store/open')
            setDirState({ busy: false, label: result.ok ? T.dirOpened : String(result.error ?? T.unavailable) })
          } catch (cause) {
            setDirState({ busy: false, label: cause?.message ?? String(cause) })
          }
          window.setTimeout(() => setDirState({ busy: false, label: '' }), 2500)
        }

        const resetSettings = async () => {
          if (!resetState.armed) {
            // 第一次点击只变成确认提示，4 秒内再点一次才真的重置。
            setResetState({ busy: false, label: T.resetConfirm, armed: true })
            window.setTimeout(() => setResetState((current) => (current.armed ? { busy: false, label: '', armed: false } : current)), 4000)
            return
          }
          setResetState({ busy: true, label: T.resetting, armed: false })
          try {
            const result = await postJson('/qweather/settings/reset')
            if (result.ok) {
              setResetState({ busy: false, label: T.resetDone, armed: false })
              await delay(1600)
              await loadDetail()
              await refresh()
            } else {
              setResetState({ busy: false, label: String(result.error ?? T.unavailable), armed: false })
            }
          } catch (cause) {
            setResetState({ busy: false, label: cause?.message ?? String(cause), armed: false })
          }
        }

        /** 导入设置：选中导出 .yml，未通过来源校验时需二次确认，Host 校验后写回并热更新。 */
        const importFromFiles = async (event) => {
          // 先把 FileList 拷成数组再清空 input：直接清空可能让 live 的 FileList 一起变空。
          const files = Array.from(event.target.files ?? [])
          event.target.value = ''
          if (!files.length) return
          setTransferState({ busy: true, action: 'import', status: T.importing })
          const result = await importSettingsFile(files)
          if (result.ok) {
            await loadDetail()
            await refresh()
          }
          setTransferState({
            busy: false,
            action: '',
            status: result.ok ? T.imported : String(result.error ?? T.unavailable),
          })
        }

        /** 导出设置：下载单份 .yml。 */
        const exportToFiles = async () => {
          setTransferState({ busy: true, action: 'export', status: T.exporting })
          const result = await exportSettingsFile()
          setTransferState({
            busy: false,
            action: '',
            status: result.ok ? String(T.exported) : String(result.error ?? T.unavailable),
          })
        }

        const field = (name, label, hint, options = {}) =>
          h(
            'label',
            { className: 'qw-field', key: name },
            h(
              'span',
              null,
              label,
              options.required ? h('span', { key: 'req', className: 'qw-req' }, ' *') : null,
            ),
            h('input', {
              className: 'qw-input',
              type: 'text',
              value: fields?.[name] ?? '',
              onChange: set(name),
              spellCheck: false,
              placeholder: options.placeholder ?? '',
            }),
            hint ? h('span', null, hint) : null,
          )

        /** 下拉字段：options 为 [{ value, label }]，fallback 用于字段为空时的显示值。 */
        const selectField = (name, label, hint, options, fallback) =>
          h(
            'label',
            { className: 'qw-field', key: name },
            h('span', null, label),
            h(
              'select',
              { className: 'qw-select', value: String(fields?.[name] ?? fallback), onChange: set(name) },
              options.map((option) => h('option', { key: String(option.value), value: String(option.value) }, option.label)),
            ),
            hint ? h('span', null, hint) : null,
          )

        /** 布尔开关行：左标签(+说明)，右侧 qw-switch；defaultOn 决定字段缺失时的状态。 */
        const toggleField = (name, label, hint, defaultOn = true) => {
          const isOn = (current) => (current?.[name] === undefined ? defaultOn : current[name] !== false)
          return h(
            'div',
            { className: 'qw-row-between', key: name },
            h(
              'div',
              { style: { display: 'flex', flexDirection: 'column', gap: '1px' } },
              h('span', { style: { fontSize: '12px' } }, label),
              hint ? h('span', { className: 'qw-note' }, hint) : null,
            ),
            h(
              'button',
              {
                type: 'button',
                className: 'qw-switch',
                role: 'switch',
                'aria-checked': isOn(fields),
                'aria-label': label,
                'data-on': isOn(fields) ? 'true' : 'false',
                onClick: () => setUserFields((current) => ({ ...(current ?? {}), [name]: !isOn(current) })),
              },
              h('i'),
            ),
          )
        }

        /** 付费 API 开关：开启时先就地二次确认，关闭直接生效。 */
        const paidToggleField = (group) => {
          const name = group.key
          const label = T[group.label]
          const on = fields?.[name] === true
          return h(
            'div',
            { className: 'qw-row-between', key: name },
              h(
                'div',
                { style: { display: 'flex', flexDirection: 'column', gap: '1px' } },
                h('span', { style: { fontSize: '12px' } }, label),
                h(
                  'span',
                  { className: 'qw-note' },
                  T.apiGroupPaidHintPrefix,
                  h('span', { className: 'qw-paid' }, T.apiGroupPaidInline),
                  T.apiGroupPaidHintTail,
                ),
              ),
            h(
              'button',
              {
                type: 'button',
                className: 'qw-switch',
                role: 'switch',
                'aria-checked': on,
                'aria-label': label,
                'data-on': on ? 'true' : 'false',
                onClick: () => {
                  if (on) {
                    setUserFields((current) => ({ ...(current ?? {}), [name]: false }))
                    return
                  }
                  setPaidConfirm({
                    label,
                    yes: () => {
                      setPaidConfirm(null)
                      setUserFields((current) => ({ ...(current ?? {}), [name]: true }))
                    },
                    no: () => {
                      setPaidConfirm(null)
                      setStatus(T.paidApiCancelled)
                    },
                  })
                },
              },
              h('i'),
            ),
          )
        }

        /** 凭据页隐藏的密钥文件输入：私钥 / 公钥只差 ref 与 onChange。 */
        const keyFileInput = (ref, onChange) =>
          h('input', {
            type: 'file',
            accept: '.pem,.key,.txt,.crt,.pub',
            ref,
            onChange,
            style: { display: 'none' },
            'aria-hidden': 'true',
          })

        /** 某一种代理（http / socks5）独立的用户名与密码输入框；密码不回显，留空表示保持不变。 */
        const proxyCredentialFields = (kind) => {
          const userKey = `${kind}ProxyUsername`
          const passKey = `${kind}ProxyPassword`
          const clearKey = `${kind}ProxyClearPassword`
          const hasKey = kind === 'http' ? 'hasHttpProxyPassword' : 'hasSocks5ProxyPassword'
          return [
            field(userKey, T.proxyUsername, T.proxyUsernameHint, { placeholder: T.proxyUsernameOptional }),
            h(
              'label',
              { className: 'qw-field', key: passKey },
              h('span', null, T.proxyPassword),
              h('input', {
                className: 'qw-input',
                type: 'password',
                value: fields?.[passKey] ?? '',
                onChange: set(passKey),
                autoComplete: 'new-password',
                spellCheck: false,
                placeholder: fields?.[hasKey] ? T.proxyPasswordSaved : T.proxyPasswordPlaceholder,
              }),
              h(
                'span',
                { style: { display: 'flex', alignItems: 'center', gap: '8px' } },
                T.proxyPasswordHint,
                fields?.[hasKey]
                  ? h(
                      'button',
                      {
                        type: 'button',
                        className: 'qw-link',
                        onClick: () => setUserFields((current) => ({ ...(current ?? {}), [passKey]: '', [clearKey]: true })),
                      },
                      T.proxyPasswordClear,
                    )
                  : null,
              ),
            ),
          ]
        }

        const tab = (id, label) =>
          h(
            'button',
            {
              type: 'button',
              className: 'qw-tab',
              'data-active': state.tab === id ? 'true' : undefined,
              'aria-selected': state.tab === id,
              role: 'tab',
              onClick: () => patch({ tab: id }),
            },
            label,
          )

        /** 关于页一行：左标签右内容。 */
        const aboutRow = (label, value) =>
          h(
            'div',
            { className: 'qw-row-between', key: label },
            h('span', { className: 'qw-note' }, label),
            value,
          )

        /** 维护页单按钮行：打开目录 / 清缓存 / 重置。 */
        const actionRow = (onClick, disabled, label, className = 'qw-button') =>
          h(
            'div',
            { className: 'qw-file-row' },
            h('button', { type: 'button', className, onClick, disabled: Boolean(disabled) }, label),
          )

        // 密钥不进配置也不进界面状态：文件与指纹的存在性由 Host 按目录约定实时探测。
        const hasKeySource = Boolean(detail?.hasPrivateKey)
        const hasPublicFile = Boolean(detail?.hasPublicKey)
        const keyStatus = hasKeySource ? T.keyImported : T.keyNotImported
        const fingerprint = detail?.publicKeyFingerprint || ''
        const keyPair = detail?.keyPair ?? 'unknown'
        const showPair = keyPair !== 'unknown'

        // 「归因·和风天气」区块的接口归因原文：只留空气质量接口的 attributions 原样去重，
        // 预警归因随预警数据展示在天气小窗预警区末尾；规范链接不再重复列出。
        const attributionNotes = [
          ...new Set(Array.isArray(state.data?.airSources) ? state.data.airSources : []),
        ].filter((note) => String(note) !== QWEATHER_ATTRIBUTION_URL)

        return h(
          FloatingWindow,
          {
            label: `${T.title} · ${T.settings}`,
            settings: true,
            onClose: () => setSettingsOpen(false),
            style: windowUi.style,
            boxRef: windowUi.boxRef,
            grip: windowUi.renderGrip(T.resize ?? 'Resize'),
            scroll: false,
            // 维护页与关于页没有可保存的内容，底部条直接不渲染。
            footer:
              state.tab === 'maintenance' || state.tab === 'about'
                ? null
                : h(
                    'div',
                    { className: 'qw-window-footer' },
                    status ? h('span', { className: 'qw-note' }, status) : null,
                    h(
                      'button',
                      { type: 'button', className: 'qw-button', 'data-primary': true, onClick: save, disabled: saving || !fields },
                      T.save,
                    ),
                  ),
          },
          h(
            'div',
            { className: 'qw-head', onPointerDown: windowUi.startDrag },
            h(
              'button',
              {
                type: 'button',
                className: 'qw-close qw-back',
                onClick: () => {
                  setSettingsOpen(false)
                  setWeatherOpen(true)
                },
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
              h('div', { className: 'qw-head-title' }, h('span', null, `${T.title} · ${T.settings}`)),
            ),
            h('button', { type: 'button', className: 'qw-close', onClick: () => setSettingsOpen(false), 'aria-label': T.close, title: T.close }, '✕'),
          ),

          h(
            'div',
            { className: 'qw-settings' },
            h(
              'div',
              { className: 'qw-tabs qw-tabs--vertical', role: 'tablist' },
              tab('display', T.tabDisplay),
              tab('chip', T.tabChip),
              tab('location', T.tabLocation),
              tab('credentials', T.tabCredentials),
              tab('api', T.tabApi),
              tab('usage', T.tabUsage),
              tab('network', T.tabNetwork),
              tab('maintenance', T.tabMaintenance),
              tab('about', T.tabAbout),
            ),
            h(
              'div',
              { className: 'qw-tab-panel' },
              !fields ? h('div', { className: 'qw-note' }, T.loadingSettings) : null,

              // 外部通道（脚本 / Agent）发起的配置写入：必须在界面里逐条人工点确认。
              gateItems.length
                ? h(
                    'div',
                    { className: 'qw-note qw-gate-banner', key: 'gate-banner' },
                    h('div', null, T.gatePending),
                    ...gateItems.map((item) =>
                      h(
                        'div',
                        { className: 'qw-file-row', key: item.id },
                        h('span', null, GATE_ACTION_LABELS[item.action] ?? item.action),
                        h('button', { type: 'button', className: 'qw-button', onClick: () => gateDecide(item.id, true) }, T.gateAllow),
                        h('button', { type: 'button', className: 'qw-button qw-danger', onClick: () => gateDecide(item.id, false) }, T.gateDeny),
                      ),
                    ),
                  )
                : null,

              // 本机凭据被清理 / 换了系统用户：读取已被 fail-closed，只能人工重置。
              detail?.store?.needsKeyReset
                ? h(
                    'div',
                    { className: 'qw-note qw-error', key: 'key-reset-banner' },
                    h('div', null, T.storeKeyResetNeeded),
                    actionRow(
                      resetLocalCreds,
                      keyResetState.busy,
                      keyResetState.label || T.storeKeyResetAction,
                      'qw-button qw-danger',
                    ),
                  )
                : null,

              fields && state.tab === 'display'
                ? h(
                    'div',
                    { className: 'qw-form' },
                    selectField(
                      'lang',
                      T.langLabel,
                      T.langHint,
                      [
                        { value: 'auto', label: T.langAuto },
                        { value: 'zh', label: T.langZh ?? '简体中文' },
                        { value: 'zh-tw', label: T.langTw ?? '繁體中文' },
                        { value: 'en', label: T.langEn ?? 'English' },
                      ],
                      'auto',
                    ),
                    selectField(
                      'tempUnit',
                      T.tempUnit,
                      T.tempUnitHint,
                      [
                        { value: 'c', label: T.unitC },
                        { value: 'f', label: T.unitF },
                      ],
                      'c',
                    ),
                    selectField(
                      'iconStyle',
                      T.iconStyle,
                      T.iconStyleHint,
                      [
                        { value: 'line', label: T.iconStyleLine ?? 'Line' },
                        { value: 'filled', label: T.iconStyleFilled ?? 'Filled' },
                        { value: 'duotone', label: T.iconStyleDuotone ?? 'Duotone' },
                        { value: 'mono', label: T.iconStyleMono ?? 'Mono' },
                      ],
                      'line',
                    ),
                    selectField(
                      'hourlyHours',
                      T.hourlyCount,
                      T.hourlyCountHint,
                      hourlyChoices.map((hours) => ({ value: hours, label: `${hours} ${T.hoursUnit}` })),
                      24,
                    ),
                    selectField(
                      'dailyDays',
                      T.dailyCount,
                      T.dailyCountHint,
                      dailyChoices.map((days) => ({ value: days, label: `${days} ${T.daysUnit}` })),
                      3,
                    ),
                    toggleField('dayNightDetail', T.dayNightDetail, T.dayNightDetailHint, false),
                    // 天气小窗的自动数据刷新间隔，属于小窗展示与更新行为。
                    selectField(
                      'refreshMinutes',
                      T.refreshInterval,
                      T.refreshHint,
                      choices.map((minutes) => ({ value: minutes, label: `${minutes} ${T.minutes}` })),
                      15,
                    ),
                  )
                : null,

              fields && state.tab === 'chip'
                ? h(
                    'div',
                    { className: 'qw-form' },
                    h('div', { className: 'qw-note' }, T.chipHint),
                    selectField(
                      'chipMaxWidth',
                      T.chipMaxWidth,
                      T.chipMaxWidthHint,
                      chipMaxWidthChoices.map((width) => ({ value: width, label: width === 0 ? T.chipWidthAuto : `${width} px` })),
                      0,
                    ),
                    selectField(
                      'chipFontSize',
                      T.chipFontSize,
                      T.chipFontSizeHint,
                      chipFontSizeChoices.map((size) => ({ value: size, label: `${size} px` })),
                      12,
                    ),
                    toggleField('chipIcon', T.chipIcon, T.chipIconHint),
                    toggleField('chipPlace', T.chipPlace, T.chipPlaceHint),
                    toggleField('chipTemp', T.chipTemp, T.chipTempHint),
                    selectField(
                      'chipTempMode',
                      T.chipTempMode,
                      T.chipTempModeHint,
                      chipTempModeChoices.map((mode) => ({ value: mode, label: mode === 'now' ? T.chipTempNow : T.chipTempToday })),
                      'today',
                    ),
                    toggleField('chipHumidity', T.chipHumidity, T.chipHumidityHint),
                    fields.apiAir !== false ? toggleField('chipAqi', T.chipAqi, T.chipAqiHint) : null,
                    fields.apiWarning !== false ? toggleField('chipAlert', T.chipAlert, T.chipAlertHint) : null,
                  )
                : null,

              fields && state.tab === 'location'
                ? h(
                    'div',
                    { className: 'qw-form' },
                    field('location', T.location, T.locationHint),
                    h(
                      'div',
                      { className: 'qw-row-between', key: 'auto-locate' },
                      h(
                        'div',
                        { style: { display: 'flex', flexDirection: 'column', gap: '1px' } },
                        h('span', { style: { fontSize: '12px' } }, T.autoLocate),
                        h('span', { className: 'qw-note' }, T.autoLocateHint),
                      ),
                      h(
                        'button',
                        {
                          type: 'button',
                          className: 'qw-switch',
                          role: 'switch',
                          'aria-checked': fields.autoLocate !== false,
                          'aria-label': T.autoLocate,
                          'data-on': fields.autoLocate !== false ? 'true' : 'false',
                          onClick: () => {
                            const next = fields.autoLocate === false
                            setUserFields((current) => ({ ...(current ?? {}), autoLocate: next }))
                            if (next) detectLocation()
                          },
                        },
                      h('i'),
                      ),
                    ),
                    selectField(
                      'ipProvider',
                      T.ipProvider,
                      T.ipProviderHint,
                      ipProviderChoices.map((provider) => ({
                        value: provider,
                        label: provider === 'auto' ? T.ipProviderAuto : provider === 'myip' ? 'MyIP.la' : provider === 'ipapi-co' ? 'ipapi.co' : provider === 'ipapi' ? 'ip-api.com' : 'ipinfo.io',
                      })),
                      'auto',
                    ),
                    h(
                      'div',
                      { className: 'qw-row-between' },
                      h(
                        'span',
                        { className: 'qw-inline qw-note' },
                        h(PinIcon, { size: 11 }),
                        state.detected.status === 'working'
                          ? T.locateWorking
                          : state.detected.status === 'ok'
                            ? `${state.detected.place?.name ?? ''}（${locateLabel(state.detected)}）`
                            : state.detected.status === 'off'
                              ? T.locateOff
                              : state.detected.status === 'failed'
                                ? T.locateFailed
                                : '',
                      ),
                      h(
                        'button',
                        {
                          type: 'button',
                          className: 'qw-button',
                          disabled: fields.autoLocate === false || state.detected.status === 'working',
                          onClick: () => detectLocation(),
                        },
                        T.relocate,
                      ),
                    ),
                  )
                : null,

              fields && state.tab === 'credentials'
                ? h(
                    'div',
                    { className: 'qw-form' },
                    h('div', { className: 'qw-note' }, T.credentialsHint),
                    h(
                      'a',
                      {
                        className: 'qw-link',
                        href: 'https://console.qweather.com/',
                        target: '_blank',
                        rel: 'noreferrer noopener',
                        title: 'https://console.qweather.com/',
                      },
                      `↗ ${T.consoleLink}`,
                    ),
                    field('apiHost', T.apiHost, T.apiHostHint, { required: true }),
                    field('projectId', T.projectId, '', { required: true }),
                    field('keyId', T.keyId, '', { required: true }),
                    field('developerId', T.developerId, T.developerIdHint, { required: true }),
                    h(
                      'div',
                      { className: 'qw-field', key: 'keys' },
                      h('span', null, T.privateKey, h('span', { key: 'req', className: 'qw-req' }, ' *')),
                      h(
                        'a',
                        {
                          className: 'qw-link',
                          href: 'https://dev.qweather.com/docs/configuration/authentication/#generate-ed25519-key',
                          target: '_blank',
                          rel: 'noreferrer noopener',
                          title: 'https://dev.qweather.com/docs/configuration/authentication/#generate-ed25519-key',
                        },
                        `↗ ${T.tutorialLink}`,
                      ),
                      h(
                        'div',
                        { className: 'qw-file-row' },
                        h(
                          'button',
                          {
                            type: 'button',
                            className: 'qw-button',
                            onClick: generateKeypair,
                            disabled: keyBusy,
                            title: T.generateKeyHint,
                          },
                          keyBusy ? T.generating : T.generateKeyPair,
                        ),
                        h('button', { type: 'button', className: 'qw-button', onClick: () => publicInput.current?.click() }, T.selectPublicKey),
                        h('button', { type: 'button', className: 'qw-button', onClick: () => privateInput.current?.click() }, T.selectPrivateKey),
                        showPair
                          ? h('span', { className: keyPair === 'match' ? 'qw-ok' : 'qw-error' }, keyPair === 'match' ? T.keyMatch : T.keyMismatch)
                          : null,
                      ),
                      keyConfirm
                        ? h(
                            'div',
                            { className: 'qw-note', key: 'key-confirm' },
                            h('span', null, keyConfirm.message),
                            h('button', { type: 'button', className: 'qw-button', onClick: keyConfirm.yes }, T.confirm),
                            h('button', { type: 'button', className: 'qw-button', onClick: keyConfirm.no }, T.cancel),
                          )
                        : null,
                      h('span', { className: hasKeySource ? undefined : 'qw-error' }, keyStatus),
                      hasPublicFile && !hasKeySource ? h('span', { className: 'qw-note' }, T.publicOnlyHint) : null,
                      fingerprint
                        ? h('span', { className: 'qw-fingerprint', title: T.publicFingerprintHint }, `${T.publicFingerprint}：${fingerprint}`)
                        : null,
                      keyFileInput(privateInput, importKeyFile('private')),
                      keyFileInput(publicInput, importKeyFile('public')),
                    ),
                    h('div', { className: 'qw-note qw-req-note' }, h('span', { className: 'qw-req' }, '*'), ' ', T.requiredNote),
                  )
                : null,

              fields && state.tab === 'api'
                ? h(
                    'div',
                    { className: 'qw-form' },
                    h('div', { className: 'qw-note' }, T.apiGroupsHint),
                    API_GROUP_ROWS.flatMap((group) => [
                      group.required
                        ? h(
                            'div',
                            { className: 'qw-row-between', key: group.key },
                            h(
                              'div',
                              { style: { display: 'flex', flexDirection: 'column', gap: '1px' } },
                              h('span', { style: { fontSize: '12px' } }, T[group.label]),
                              h('span', { className: 'qw-note' }, T.apiGroupBaseHint),
                            ),
                            h('span', { className: 'qw-note' }, T.apiGroupForced),
                          )
                        : toggleField(group.key, T[group.label], T.apiGroupOptionalHint, true),
                      // 历史天气天数由「显示」页迁入，紧跟对应 API 开关，集中同一业务配置。
                      group.key === 'apiHistory'
                        ? selectField(
                            'historyDays',
                            T.historyDays,
                            T.historyDaysHint,
                            [3, 7, 10].map((days) => ({ value: days, label: `${days} ${T.daysUnit}` })),
                            7,
                          )
                        : null,
                    ]),
                    h('div', { className: 'qw-note qw-paid', style: { marginTop: '10px' } }, T.apiGroupPaidSection),
                    API_PAID_ROWS.map((group) => paidToggleField(group)),
                    paidConfirm
                      ? h(
                          'div',
                          { className: 'qw-paid-confirm', key: 'paid-confirm', role: 'alertdialog' },
                          h(
                            'div',
                            null,
                            T.paidApiEnableConfirm,
                            h('span', { className: 'qw-paid' }, T.apiGroupPaidInline),
                            T.paidApiEnableConfirmOpen,
                            paidConfirm.label,
                            T.paidApiEnableConfirmTail,
                          ),
                          h(
                            'div',
                            { className: 'qw-row-between', style: { marginTop: '6px' } },
                            h('button', { type: 'button', className: 'qw-button qw-danger', onClick: paidConfirm.yes }, T.confirm),
                            h('button', { type: 'button', className: 'qw-button', onClick: paidConfirm.no }, T.cancel),
                          ),
                        )
                      : null,
                  )
                : null,

              fields && state.tab === 'usage' && usage?.UsagePanel
                ? h(usage.UsagePanel, { key: 'usage-panel', fields, setUserFields })
                : null,

              fields && state.tab === 'network'
                ? h(
                    'div',
                    { className: 'qw-form' },
                    h('div', { className: 'qw-note' }, T.networkHint),
                    selectField(
                      'networkMode',
                      T.networkMode,
                      T.networkModeHint,
                      [
                        { value: 'none', label: T.networkNone },
                        { value: 'system', label: T.networkSystem },
                        { value: 'custom', label: T.networkCustom },
                      ],
                      'none',
                    ),
                    fields.networkMode === 'custom'
                      ? h(
                          'div',
                          { style: { display: 'grid', gap: '8px' } },
                          selectField(
                            'proxyType',
                            T.proxyType,
                            T.proxyTypeHint,
                            [
                              { value: 'http', label: T.proxyHttp },
                              { value: 'socks5', label: T.proxySocks5 },
                            ],
                            'http',
                          ),
                          fields.proxyType === 'socks5'
                            ? field('socks5Proxy', T.socks5Proxy, T.socks5ProxyHint, { placeholder: 'socks5://127.0.0.1:1080' })
                            : field('httpProxy', T.httpProxy, T.httpProxyHint, { placeholder: 'http://127.0.0.1:7890' }),
                          h('div', { className: 'qw-note' }, T.proxyCredentialHint),
                          ...proxyCredentialFields(fields.proxyType === 'socks5' ? 'socks5' : 'http'),
                        )
                      : null,
                    h('div', { className: 'qw-note', style: { marginTop: '10px' } }, T.networkSecurity),
                    toggleField('allowFakeIp', T.allowFakeIp, T.allowFakeIpHint, true),
                  )
                : null,

              fields && state.tab === 'maintenance'
                ? h(
                    'div',
                    { className: 'qw-form' },
                    // 路径不再上屏：想核对就一键打开目录。
                    detail?.store?.error
                      ? h('div', { className: 'qw-note qw-error' }, detail.store.error)
                      : null,
                    detail?.store?.available
                      ? h('div', { className: 'qw-note' }, detail.store.verified ? T.storeSealed : T.storeSealPending)
                      : null,
                    detail?.store?.available
                      ? actionRow(openStoreDir, dirState.busy, dirState.label || T.openStoreDir)
                      : null,
                    // 导入 / 导出：导出单份 .yml，导入后立即热更新。
                    h('div', { className: 'qw-note' }, T.transferHint),
                    h(
                      'div',
                      { className: 'qw-file-row' },
                      h(
                        'button',
                        { type: 'button', className: 'qw-button', onClick: exportToFiles, disabled: Boolean(transferState.busy) },
                        transferState.busy && transferState.action === 'export' ? T.exporting : T.exportSettings,
                      ),
                      h(
                        'button',
                        { type: 'button', className: 'qw-button', onClick: () => importInput.current?.click(), disabled: Boolean(transferState.busy) },
                        transferState.busy && transferState.action === 'import' ? T.importing : T.importSettings,
                      ),
                      h('input', {
                        type: 'file',
                        accept: '.yml,.yaml',
                        ref: importInput,
                        onChange: importFromFiles,
                        style: { display: 'none' },
                        'aria-hidden': 'true',
                      }),
                    ),
                    transferState.status ? h('div', { className: 'qw-note' }, transferState.status) : null,
                    h('div', { className: 'qw-note' }, T.cacheHint),
                    actionRow(clearCache, cacheState.busy, cacheState.label || T.clearCache),
                    h('div', { className: 'qw-note' }, T.resetHint),
                    actionRow(resetSettings, resetState.busy, resetState.label || T.resetSettings, 'qw-button qw-danger'),
                  )
                : null,

              state.tab === 'about'
                ? h(
                    'div',
                    { className: 'qw-form' },
                    h('div', { className: 'qw-head-title' }, T.title, h('span', { className: 'qw-pill' }, PLUGIN_STAGE)),
                    h('div', { className: 'qw-note' }, T.aboutIntro),
                    aboutRow(T.aboutVersion, h('span', { className: 'qw-fingerprint' }, PLUGIN_VERSION)),
                    aboutRow(T.aboutDeveloper, h('span', null, PLUGIN_AUTHOR)),
                    aboutRow(
                      T.aboutHome,
                      h(
                        'a',
                        { className: 'qw-link', href: PLUGIN_REPO, target: '_blank', rel: 'noreferrer noopener', title: PLUGIN_REPO },
                        h(GitHubIcon, { size: 13 }),
                        'GitHub',
                      ),
                    ),
                    // 在线升级：只检查、不自动安装；安装请用 DSH 的插件管理器。
                    h(
                      'div',
                      { className: 'qw-note', style: { marginTop: '10px' } },
                      T.updateHint,
                      h('br'),
                      T.updateAuto,
                    ),
                    h(
                      'div',
                      { className: 'qw-file-row' },
                      h(
                        'button',
                        { type: 'button', className: 'qw-button', onClick: runUpdateCheck, disabled: updateState.busy },
                        updateState.busy ? T.updateChecking : T.updateCheck,
                      ),
                    ),
                    updateState.result
                      ? h(
                          'div',
                          {
                            className: 'qw-note',
                            style: { marginTop: '4px', display: 'grid', gap: '2px', wordBreak: 'break-all' },
                          },
                          h('span', null, updateState.result.available ? T.updateAvailable : T.updateCurrent),
                          updateState.result.unreachable
                            ? h('span', null, T.updateUnreachable)
                            : null,
                          !updateState.result.unreachable && updateState.result.latestVersion
                            ? h('span', null, `${T.updateLatest}: ${updateState.result.latestVersion}`)
                            : null,
                          updateState.result.available && safeReleaseUrl(updateState.result.url)
                            ? h(
                                'a',
                                {
                                  className: 'qw-link',
                                  href: safeReleaseUrl(updateState.result.url),
                                  target: '_blank',
                                  rel: 'noreferrer noopener',
                                },
                                T.updateOpenRelease,
                              )
                            : null,
                        )
                      : updateState.error
                        ? h('div', { className: 'qw-note', style: { marginTop: '4px' } }, `${T.updateFailed}: ${updateState.error}`)
                        : null,
                    // 归因·和风天气：通用归因在天气小窗右下角，预警归因在预警区末尾；
                    // 此处是归因说明链接与空气质量归因原文。
                    h('div', { className: 'qw-caption', style: { marginTop: '8px' } }, h('span', null, T.attributionTitle)),
                    aboutRow(
                      T.attributionLink,
                      h(
                        'a',
                        {
                          className: 'qw-link',
                          href: QWEATHER_ATTRIBUTION_URL,
                          target: '_blank',
                          rel: 'noreferrer noopener',
                          title: QWEATHER_ATTRIBUTION_URL,
                        },
                        QWEATHER_ATTRIBUTION_URL.replace('https://', ''),
                      ),
                    ),
                    attributionNotes.length
                      ? h(
                          'div',
                          {
                            className: 'qw-note',
                            style: {
                              marginTop: '4px',
                              padding: '6px 9px',
                              border: '1px solid var(--dsw-alias-border-l1)',
                              borderRadius: '8px',
                              background: 'var(--dsw-alias-bg-layer-1)',
                              display: 'grid',
                              gap: '2px',
                              wordBreak: 'break-all',
                            },
                          },
                          attributionNotes.map((note, index) => h('div', { key: `attr-${index}` }, note)),
                        )
                      : null,
                    // 「仅供参考，以官方发布为准」不在这里重复：右下角通用归因已带它，
                    // 预警口径的官方声明以原文形式放在天气小窗的预警区末尾。
                  )
                : null,
            ),
          ),
        )
      }

      return SettingsWindow
    }
  },
})
