/**
 * dsh-qweather Web UI 模块：设置窗（shell.overlay，独立于天气小窗）。
 * 七个选项卡：显示 / 胶囊 / 位置 / 网络 / 凭据 / 维护 / 关于。保存写回 Host 的独立设置文件，
 * 界面不回读私钥；维护页显示保护状态，并可打开配置目录、导入 / 导出设置、清缓存与二次确认重置。
 * 「胶囊」页可逐项开关胶囊上的图标 / 地区 / 温度 / 湿度 / AQI / 预警，并调整最大宽度与字号。
 */
window.__ModuleLoader__.load({
  id: '@LemonSSH/dsh-qweather',
  chunk: 'client.settings.js',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    return function createSettings(runtime, format, icons, chrome, meta, transfer) {
      const { T, patch, refresh, detectLocation, setWeatherOpen, setSettingsOpen, callJson, checkUpdate, locateLabel } = runtime
      const { importSettings: importSettingsFile, exportSettings: exportSettingsFile } = transfer
      const { FloatingWindow, useWindowChrome } = chrome
      const { GitHubIcon, PinIcon } = icons
      const { readTextFile, sha256Hex } = format
      const { REFRESH_FALLBACK, PLUGIN_VERSION, PLUGIN_STAGE, PLUGIN_AUTHOR, PLUGIN_REPO, QWEATHER_ATTRIBUTION_URL, delay } = meta

      const EMPTY_FIELDS = {
        apiHost: '',
        projectId: '',
        keyId: '',
        developerId: '',
        privateKey: '',
        publicKey: '',
        privateKeyPath: '',
        privateKeyName: '',
        publicKeyName: '',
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
      }

      /** POST 到同源路由并读回 JSON；始终带 JSON 头以满足 Host 的 CSRF 校验。 */
      const postJson = (path, payload) =>
        callJson(path, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: payload === undefined ? '{}' : JSON.stringify(payload),
        })

      /** 外链兜底：只接受无用户信息的 https 绝对地址，避免远端 version.json 塞入危险协议或伪装域名。 */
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
        const [choices, setChoices] = React.useState(REFRESH_FALLBACK)
        const [hourlyChoices, setHourlyChoices] = React.useState([8, 12, 24])
        const [dailyChoices, setDailyChoices] = React.useState([3, 7])
        const [chipMaxWidthChoices, setChipMaxWidthChoices] = React.useState([0, 120, 180, 240, 320, 480])
        const [chipFontSizeChoices, setChipFontSizeChoices] = React.useState([10, 11, 12, 14, 16, 18, 20, 24])
        const [chipTempModeChoices, setChipTempModeChoices] = React.useState(['today', 'now'])
        const [ipProviderChoices, setIpProviderChoices] = React.useState(['auto', 'ipinfo', 'ipapi', 'ipapi-co', 'myip'])
        const [status, setStatus] = React.useState('')
        const [saving, setSaving] = React.useState(false)
        const [hasKey, setHasKey] = React.useState(false)
        const [detail, setDetail] = React.useState(null)
        const [publicPreview, setPublicPreview] = React.useState(null)
        const [cacheState, setCacheState] = React.useState({ busy: false, label: '' })
        const [resetState, setResetState] = React.useState({ busy: false, label: '', armed: false })
        const [dirState, setDirState] = React.useState({ busy: false, label: '' })
        const [transferState, setTransferState] = React.useState({ busy: false, action: '', status: '' })
        const [keyBusy, setKeyBusy] = React.useState(false)
        // 原生 confirm 被 webview 拦掉时，就地渲染同一套确认流程：{ message, yes, no }
        const [keyConfirm, setKeyConfirm] = React.useState(null)
        const privateInput = React.useRef(null)
        const publicInput = React.useRef(null)
        const importInput = React.useRef(null)
        const open = state.settingsOpen
        const updateState = state.update ?? { busy: false, result: null, error: '', checkedAt: 0 }

        const loadDetail = React.useCallback(async () => {
          try {
            const payload = await callJson('/qweather/settings')
            setFields({
              ...(payload.fields ?? {}),
              privateKey: '',
              publicKey: '',
              httpProxyPassword: '',
              socks5ProxyPassword: '',
              httpProxyClearPassword: false,
              socks5ProxyClearPassword: false,
            })
            setHasKey(Boolean(payload.hasPrivateKey))
            setDetail(payload)
            if (Array.isArray(payload.refreshChoices) && payload.refreshChoices.length) setChoices(payload.refreshChoices)
            if (Array.isArray(payload.hourlyChoices) && payload.hourlyChoices.length) setHourlyChoices(payload.hourlyChoices)
            if (Array.isArray(payload.dailyChoices) && payload.dailyChoices.length) setDailyChoices(payload.dailyChoices)
            if (Array.isArray(payload.chipMaxWidthChoices) && payload.chipMaxWidthChoices.length) setChipMaxWidthChoices(payload.chipMaxWidthChoices)
            if (Array.isArray(payload.chipFontSizeChoices) && payload.chipFontSizeChoices.length) setChipFontSizeChoices(payload.chipFontSizeChoices)
            if (Array.isArray(payload.chipTempModeChoices) && payload.chipTempModeChoices.length) setChipTempModeChoices(payload.chipTempModeChoices)
            if (Array.isArray(payload.ipProviderChoices) && payload.ipProviderChoices.length) setIpProviderChoices(payload.ipProviderChoices)
          } catch {
            setFields({ ...EMPTY_FIELDS })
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
            patch({ update: { busy: false, result: null, error: '', checkedAt: 0 } })
            loadDetail()
          }
        }, [open, loadDetail])

        if (!open) return null

        const set = (name) => (event) => {
          const value = event.target.value
          setFields((current) => {
            const next = { ...(current ?? {}), [name]: value }
            if (name === 'httpProxyPassword' && value) delete next.httpProxyClearPassword
            if (name === 'socks5ProxyPassword' && value) delete next.socks5ProxyClearPassword
            return next
          })
        }

        /** 读取用户选中的文件并校验 PEM 头；取消 / 格式错误 / 读取失败都返回 null。 */
        const pickFile = async (event, pattern, wrongText) => {
          const file = event.target.files?.[0]
          event.target.value = ''
          if (!file) return null
          try {
            const text = await readTextFile(file)
            if (!pattern.test(text)) {
              setStatus(wrongText)
              return null
            }
            return { text, name: file.name, path: file.path || '' }
          } catch (cause) {
            setStatus(`${T.fileNotRead}：${cause?.message ?? cause}`)
            return null
          }
        }

        const importPrivateKey = async (event) => {
          const picked = await pickFile(event, /-----BEGIN [A-Z ]*PRIVATE KEY-----/, T.keyFormatWrong)
          if (!picked) return
          const location = picked.path || picked.name
          setFields((current) => ({ ...(current ?? {}), privateKey: picked.text, privateKeyPath: '', privateKeyName: location }))
          setHasKey(true)
          setStatus(`${T.keyImported}：${location}`)
        }

        const importPublicKey = async (event) => {
          const picked = await pickFile(event, /-----BEGIN PUBLIC KEY-----/, T.publicFormatWrong)
          if (!picked) return
          const location = picked.path || picked.name
          setFields((current) => ({ ...(current ?? {}), publicKey: picked.text, publicKeyName: location }))
          setPublicPreview({ name: picked.name, path: picked.path, fingerprint: await sha256Hex(picked.text.trim()) })
          setStatus(`${T.publicImported}：${location}`)
        }

        /**
         * 一键生成：先让 Host 检查是否已有密钥；needsConfirm 时先问是否覆盖配置，
         * 取消则再问是否仅生成文件（不导入配置）。Host 负责写 PEM 文件与导入设置。
         */
        const generateKeypair = async () => {
          const run = async (overwrite, filesOnly = false) => {
            setKeyBusy(true)
            setStatus(T.generating)
            try {
              const result = await postJson('/qweather/keys/generate', { overwrite, filesOnly })
              if (result.needsConfirm) {
                setStatus('')
                return result
              }
              if (result.ok) {
                const label = filesOnly ? T.keyFilesOnlyGenerated : T.keyGenerated
                setStatus(`${label}：${result.privateKeyName} / ${result.publicKeyName}`)
                if (!filesOnly) {
                  await loadDetail()
                  await refresh()
                }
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
          const overwrite = async () => {
            await run(true)
          }
          const filesOnly = async () => {
            await run(false, true)
          }
          const cancelled = () => setStatus(T.generateKeyCancelled)

          if (typeof window.confirm === 'function') {
            if (window.confirm(T.generateKeyConfirm)) await overwrite()
            else if (window.confirm(T.generateKeyFilesOnlyConfirm)) await filesOnly()
            else cancelled()
            return
          }
          setKeyConfirm({
            message: T.generateKeyConfirm,
            yes: async () => {
              setKeyConfirm(null)
              await overwrite()
            },
            no: () =>
              setKeyConfirm({
                message: T.generateKeyFilesOnlyConfirm,
                yes: async () => {
                  setKeyConfirm(null)
                  await filesOnly()
                },
                no: () => {
                  setKeyConfirm(null)
                  cancelled()
                },
              }),
          })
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
          // 私钥同样是必填：本次导入的内容或之前已保存的都算。
          if (!hasKey && !String(fields.privateKey ?? '').trim()) missing.push(T.privateKey)
          if (missing.length) {
            setStatus(`${T.requiredMissing}：${missing.join('、')}`)
            return
          }
          setSaving(true)
          setStatus(T.saving)
          try {
            const payload = { ...fields }
            if (!payload.privateKey) delete payload.privateKey
            if (!payload.publicKey) delete payload.publicKey
            // 代理密码只在本次新填或明确点「清除」时提交，留空表示保持已加密保存的密码不变。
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

        /** 导入设置：同时选中 .yml 与配套 .key，Host 解密后整体恢复并热更新。 */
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

        /** 导出设置：下载 .yml 与配套 .key 两个文件。 */
        const exportToFiles = async () => {
          setTransferState({ busy: true, action: 'export', status: T.exporting })
          const result = await exportSettingsFile()
          setTransferState({
            busy: false,
            action: '',
            status: result.ok ? String(T.exported).replace('{n}', String(result.count)) : String(result.error ?? T.unavailable),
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
                onClick: () => setFields((current) => ({ ...(current ?? {}), [name]: !isOn(current) })),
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
                        onClick: () => setFields((current) => ({ ...(current ?? {}), [passKey]: '', [clearKey]: true })),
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

        const savedKeyPath = fields?.privateKeyName || fields?.privateKeyPath || ''
        const hasKeySource = Boolean(fields?.privateKey || hasKey || savedKeyPath)
        const keyStatus = hasKeySource
          ? `${T.keyImported}${savedKeyPath ? `：${savedKeyPath}` : ''}`
          : T.keyNotImported
        const publicPath = fields?.publicKeyName || detail?.fields?.publicKeyName || ''
        const fingerprint = publicPreview?.fingerprint || detail?.publicKeyFingerprint || ''
        const keyPair = detail?.keyPair ?? 'unknown'
        const showPair = !fields?.publicKey && keyPair !== 'unknown'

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
              tab('network', T.tabNetwork),
              tab('credentials', T.tabCredentials),
              tab('maintenance', T.tabMaintenance),
              tab('about', T.tabAbout),
            ),
            h(
              'div',
              { className: 'qw-tab-panel' },
              !fields ? h('div', { className: 'qw-note' }, T.loading) : null,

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
                      publicPath ? h('span', null, `${T.publicImported}：${publicPath}`) : null,
                      fingerprint ? h('span', { className: 'qw-fingerprint' }, `${T.publicFingerprint}：${fingerprint}`) : null,
                      keyFileInput(privateInput, importPrivateKey),
                      keyFileInput(publicInput, importPublicKey),
                    ),
                    h('div', { className: 'qw-note qw-req-note' }, h('span', { className: 'qw-req' }, '*'), ' ', T.requiredNote),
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
                    toggleField('chipAqi', T.chipAqi, T.chipAqiHint),
                    toggleField('chipAlert', T.chipAlert, T.chipAlertHint),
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
                            setFields((current) => ({ ...(current ?? {}), autoLocate: next }))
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
                    // 路径不再上屏（设置文件与配套文件都只说"在目录里"）：想核对就一键打开目录。
                    detail?.store?.error
                      ? h('div', { className: 'qw-note qw-error' }, detail.store.error)
                      : null,
                    detail?.store?.available
                      ? h('div', { className: 'qw-note' }, detail.store.encrypted ? T.storeSealed : T.storeSealPending)
                      : null,
                    detail?.store?.available
                      ? actionRow(openStoreDir, dirState.busy, dirState.label || T.openStoreDir)
                      : null,
                    // 导入 / 导出：沿用设置文件的 .yml + .key 形态，导入后立即热更新。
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
                        multiple: true,
                        accept: '.yml,.yaml,.key,.txt',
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
