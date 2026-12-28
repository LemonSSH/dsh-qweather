/**
 * dsh-qweather Web UI 模块：设置 → 用量（独立分片 client.user.js）。
 *
 * 展示最近 24 小时接口调用次数（和风控制台 GET /metrics/v1/stats 统计）、
 * 本机基础 API 本月计数与免费额度进度、提醒阈值（默认 47500），以及达到
 * 50000 次后的暂停 / 继续使用确认（继续使用可能产生费用）。
 * 计费周期为自然月，每月 1 日 00:00（本机时间）计数重置。
 * 跨模块依赖由 client-ui.js 装配时注入，本分片不 require 其他分片。
 */
window.__ModuleLoader__.load({
  id: '@LemonSSH/dsh-qweather',
  chunk: 'client.user.js',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    return function createUsage(runtime) {
      const { T, callJson, writeHeaders } = runtime

      /** 与 Host 的 /qweather/usage 返回结构一致。 */
      const EMPTY_USAGE = {
        month: '',
        count: 0,
        limit: 50000,
        threshold: 47500,
        continueUsage: false,
        paused: false,
        reminded: false,
        overage: 0,
        estimatedCost: 0,
        resetAt: '',
        stats: { ok: false },
      }

      function UsagePanel({ fields, setUserFields }) {
        const [usage, setUsage] = React.useState(EMPTY_USAGE)
        const [loading, setLoading] = React.useState(false)
        const [busy, setBusy] = React.useState(false)
        const [error, setError] = React.useState('')

        const loadUsage = React.useCallback(async () => {
          setLoading(true)
          try {
            const payload = await callJson('/qweather/usage')
            setUsage({ ...EMPTY_USAGE, ...(payload ?? {}) })
            setError('')
          } catch (err) {
            setError(String(err?.message ?? err))
          } finally {
            setLoading(false)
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
        const percent = Math.min(100, Math.round((count / limit) * 100))
        const barColor = usage.paused ? '#d94848' : count >= (usage.threshold || 47500) ? '#e08a2e' : '#3d9b6a'
        const stats = usage.stats ?? { ok: false }

        return h(
          'div',
          { className: 'qw-form' },
          h(
            'div',
            { className: 'qw-row-between' },
            h('span', null, T.usageMonthTitle),
            h(
              'button',
              { type: 'button', className: 'qw-link', disabled: loading, onClick: () => void loadUsage() },
              T.usageRefresh,
            ),
          ),
          h('div', { style: { fontSize: '18px', fontWeight: 600 } }, fmt('usageLocalCount', { count, limit })),
          h(
            'div',
            {
              style: {
                height: '8px',
                borderRadius: '4px',
                background: 'rgba(128,128,128,0.2)',
                overflow: 'hidden',
                margin: '6px 0',
              },
            },
            h('div', { style: { width: `${percent}%`, height: '100%', background: barColor } }),
          ),
          h('div', { className: 'qw-note' }, `${percent}%`),
          usage.overage > 0 ? h('div', { className: 'qw-paid' }, fmt('usageEstimatedCost', { cost: usage.estimatedCost })) : null,
          h('div', { className: 'qw-note' }, T.usageLocalHint),
          h('div', { className: 'qw-note' }, T.usageBillingHint),

          // 达 50000 次且未授权：明确询问是否继续使用并提示可能产生费用。
          usage.paused
            ? h(
                'div',
                { className: 'qw-paid-confirm', role: 'alertdialog', style: { marginTop: '10px' } },
                h('div', { style: { fontWeight: 600, color: '#d94848' } }, T.usagePausedTitle),
                h('div', { style: { marginTop: '4px' } }, T.usagePausedBody),
                h(
                  'div',
                  { className: 'qw-row-between', style: { marginTop: '8px' } },
                  h(
                    'button',
                    { type: 'button', className: 'qw-button qw-danger', disabled: busy, onClick: () => void postContinue(true) },
                    T.usageContinueBtn,
                  ),
                  h('button', { type: 'button', className: 'qw-button', disabled: busy, onClick: () => void postContinue(false) }, T.usageKeepPaused),
                ),
              )
            : null,
          usage.continueUsage && !usage.paused
            ? h(
                'div',
                { className: 'qw-paid-confirm', style: { marginTop: '10px' } },
                h('div', { style: { fontWeight: 600 } }, T.usageActiveTitle),
                h('div', { style: { marginTop: '4px' } }, T.usageActiveBody),
                h(
                  'button',
                  { type: 'button', className: 'qw-button', disabled: busy, onClick: () => void postContinue(false) },
                  T.usagePauseBtn,
                ),
              )
            : null,
          !usage.paused && usage.reminded && !usage.continueUsage
            ? h('div', { className: 'qw-paid', style: { marginTop: '8px' } }, T.usageThresholdNotice)
            : null,

          h(
            'label',
            { className: 'qw-field', style: { marginTop: '12px' } },
            h('span', null, T.usageReminderLabel),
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
            h('span', { className: 'qw-note' }, T.usageReminderHint),
          ),

          h(
            'div',
            { style: { marginTop: '12px', borderTop: '1px solid rgba(128,128,128,0.2)', paddingTop: '10px' } },
            h('div', null, T.usageStats24h),
            stats.ok
              ? h(
                  'div',
                  null,
                  h(
                    'div',
                    { style: { fontWeight: 600, marginTop: '4px' } },
                    fmt('usageStatsTotal', {
                      total: stats.total ?? 0,
                      success: stats.totalSuccess ?? 0,
                      errors: stats.totalErrors ?? 0,
                    }),
                  ),
                  stats.asOf ? h('div', { className: 'qw-note' }, fmt('usageStatsAsOf', { asOf: stats.asOf })) : null,
                  Array.isArray(stats.apis) && stats.apis.length
                    ? h(
                        'div',
                        { style: { marginTop: '6px' } },
                        stats.apis.map((item) =>
                          h(
                            'div',
                            { className: 'qw-row-between', key: item.api },
                            h('span', { className: 'qw-note' }, item.api),
                            h('span', null, `${item.total} (${item.success}/${item.errors})`),
                          ),
                        ),
                      )
                    : null,
                )
              : h('div', { className: 'qw-note', style: { marginTop: '4px' } }, T.usageStatsUnavailable),
            h('div', { className: 'qw-note', style: { marginTop: '6px' } }, T.usageStatsHint),
          ),
          error ? h('div', { className: 'qw-paid', style: { marginTop: '8px' } }, error) : null,
        )
      }

      return { UsagePanel }
    }
  },
})
