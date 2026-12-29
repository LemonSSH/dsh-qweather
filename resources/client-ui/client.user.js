/**
 * dsh-qweather Web UI 模块：设置 → 用量（独立分片 client.user.js）。
 *
 * 本月调用次数由和风控制台 GET /metrics/v1/stats 最近 24 小时按小时统计累计得出
 * （不含本机计数，仅计天气和基础服务 API），展示免费额度进度、提醒阈值（默认 47500）、
 * 24 小时接口调用明细，以及达到 50000 次后的暂停 / 继续使用确认（可能产生费用）。
 * 计费周期为自然月，每月 1 日 00:00（本机时间）计数重置。
 * 跨模块依赖由 client-ui.js 装配时注入，本分片不 require 其他分片。
 */
window.__ModuleLoader__.load({
  id: '@LemonSSH/dsh-qweather',
  chunk: 'client.user.js',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    return function createUsage(runtime, format) {
      const { T, callJson, writeHeaders } = runtime
      const alertTime = format?.alertTime

      /** 与设置页其他分片统一的卡片 / 行 / 提示块结构。 */
      const card = (...children) => h('div', { className: 'qw-card' }, ...children)
      const cardBody = (...children) => h('div', { className: 'qw-card-body' }, ...children)
      const lead = (text) => h('div', { className: 'qw-card-lead' }, text)
      const banner = (title, body, actions = null, tone = '') =>
        h(
          'div',
          { className: `qw-banner${tone ? ` qw-banner--${tone}` : ''}` },
          title ? h('div', { className: 'qw-banner-title' }, title) : null,
          body ? h('div', null, body) : null,
          actions ? h('div', { className: 'qw-banner-actions' }, actions) : null,
        )

      /** 用量页时间与天气预警统一口径：yyyy-mm-dd hh:mm:ss (UTC±h:mm)，按定位城市时区显示。 */
      const displayTime = (iso, tz) => {
        const raw = String(iso ?? '').trim()
        if (!raw) return ''
        return alertTime ? alertTime(raw, tz || '') : raw
      }

      /** 与 Host 的 /qweather/usage 返回结构一致。 */
      const EMPTY_USAGE = {
        month: '',
        count: 0,
        limit: 50000,
        threshold: 47500,
        continueUsage: false,
        paused: false,
        reminded: false,
        remind: false,
        overage: 0,
        estimatedCost: 0,
        resetAt: '',
        since: '',
        stats: { ok: false },
      }

      function UsagePanel({ fields, setUserFields }) {
        const state = runtime.useStore()
        const tz = state.data?.place?.tz || ''
        const [usage, setUsage] = React.useState(EMPTY_USAGE)
        const [loading, setLoading] = React.useState(false)
        const [refreshing, setRefreshing] = React.useState(false)
        const [busy, setBusy] = React.useState(false)
        const [error, setError] = React.useState('')
        const mounted = React.useRef(true)
        React.useEffect(() => () => { mounted.current = false }, [])

        // 刷新与首次加载共用同一套同步效果：刷新时立即进入忙碌态，成功后一次更新
        // 月度累计与 24 小时明细，避免进度条和明细来自不同时刻的快照。
        const loadUsage = React.useCallback(async () => {
          setLoading(true)
          setRefreshing(true)
          try {
            const payload = await callJson('/qweather/usage')
            if (!mounted.current) return
            setUsage({ ...EMPTY_USAGE, ...(payload ?? {}) })
            setError('')
          } catch (err) {
            if (!mounted.current) return
            setError(String(err?.message ?? err))
          } finally {
            if (mounted.current) {
              setLoading(false)
              setRefreshing(false)
            }
          }
        }, [])

        React.useEffect(() => {
          void loadUsage()
        }, [loadUsage])

        const postContinue = async (continueUsage) => {
          setBusy(true)
          try {
            const payload = await callJson('/qweather/usage/continue', {
              method: 'POST',
              headers: { 'content-type': 'application/json', ...writeHeaders() },
              body: JSON.stringify({ continueUsage }),
            })
            setUsage((current) => ({ ...current, ...(payload ?? {}) }))
            setError('')
          } catch (err) {
            setError(String(err?.message ?? err))
          } finally {
            setBusy(false)
          }
        }

        const fmt = (key, map) =>
          Object.entries(map ?? {}).reduce((text, [name, value]) => text.replace(`{${name}}`, String(value)), T[key] ?? key)

        const limit = Number(usage.limit) || 50000
        const count = Number(usage.count) || 0
        const threshold = Number(usage.threshold) || 47500
        const percent = Math.min(100, Math.round((count / limit) * 100))
        const barTone = usage.paused ? 'error' : count >= threshold ? 'warn' : ''
        const stats = usage.stats ?? { ok: false }
        const disabled = loading || busy
        const asOfText = displayTime(stats.asOf, tz)

        return h(
          'div',
          { className: 'qw-form' },
          card(
            h(
              'div',
              { className: 'qw-card-head' },
              h('h3', { className: 'qw-card-title' }, T.usageMonthTitle),
              h(
                'button',
                { type: 'button', className: 'qw-button', disabled, onClick: () => void loadUsage() },
                refreshing ? T.usageRefreshing : T.usageRefresh,
              ),
            ),
            cardBody(
              h('div', { className: 'qw-metric' }, fmt('usageMonthCount', { count, limit })),
              h('div', { className: 'qw-meter' }, h('div', { className: 'qw-meter-fill', 'data-tone': barTone, style: { width: `${percent}%` } })),
              lead(`${percent}% · ${usage.month || ''}`),
              usage.overage > 0 ? banner(null, h('span', { className: 'qw-paid' }, fmt('usageEstimatedCost', { cost: usage.estimatedCost })), null, 'warn') : null,
              lead(fmt('usageDerivedHint', {
                since: displayTime(usage.since, tz) || T.usageSinceUnknown,
              })),
              lead(T.usageBillingHint),
              // 达 50000 次且未授权：明确询问是否继续使用并提示可能产生费用。
              usage.paused
                ? banner(
                    T.usagePausedTitle,
                    T.usagePausedBody,
                    [
                      h(
                        'button',
                        { key: 'continue', type: 'button', className: 'qw-button qw-danger', disabled, onClick: () => void postContinue(true) },
                        T.usageContinueBtn,
                      ),
                      h('button', { key: 'keep', type: 'button', className: 'qw-button', disabled, onClick: () => void postContinue(false) }, T.usageKeepPaused),
                    ],
                    'error',
                  )
                : null,
              usage.continueUsage && !usage.paused
                ? banner(
                    T.usageActiveTitle,
                    T.usageActiveBody,
                    h('button', { type: 'button', className: 'qw-button', disabled, onClick: () => void postContinue(false) }, T.usagePauseBtn),
                    'warn',
                  )
                : null,
              !usage.paused && (usage.remind || usage.reminded) && !usage.continueUsage
                ? banner(null, h('span', { className: 'qw-paid' }, fmt('usageThresholdReached', { threshold })), null, 'warn')
                : null,
            ),
          ),

          card(
            h('div', { className: 'qw-card-head' }, h('h3', { className: 'qw-card-title' }, T.usageStats24h)),
            cardBody(
              stats.ok
                ? h(
                    'div',
                    { className: 'qw-kv-list' },
                    h('div', { className: 'qw-metric' }, fmt('usageStatsTotal', {
                      total: stats.total ?? 0,
                      success: stats.totalSuccess ?? 0,
                      errors: stats.totalErrors ?? 0,
                    })),
                    asOfText ? lead(fmt('usageStatsAsOf', { asOf: asOfText })) : null,
                    Array.isArray(stats.apis) && stats.apis.length
                      ? h(
                          'div',
                          { className: 'qw-kv-list' },
                          stats.apis.map((item) =>
                            h(
                              'div',
                              { className: 'qw-kv-row', key: item.api },
                              h('span', null, item.api),
                              h('span', null, `${item.total} (${item.success}/${item.errors})`),
                            ),
                          ),
                        )
                      : null,
                  )
                : banner(null, `${T.usageStatsUnavailable}${stats.error ? ` (${stats.error})` : ''}`, null, 'warn'),
              lead(T.usageStatsHint),
            ),
          ),

          card(
            cardBody(
              h(
                'label',
                { className: 'qw-field' },
                h('span', { className: 'qw-field-label' }, T.usageReminderLabel),
                h('input', {
                  className: 'qw-input',
                  type: 'number',
                  min: 1,
                  max: limit,
                  step: 1,
                  value: fields?.usageReminder ?? 47500,
                  onChange: (event) =>
                    setUserFields((current) => ({ ...(current ?? {}), usageReminder: event.target.value })),
                }),
                h('span', { className: 'qw-field-hint' }, T.usageReminderHint),
              ),
              error ? banner(null, error, null, 'error') : null,
            ),
          ),
        )
      }

      return { UsagePanel }
    }
  },
})
