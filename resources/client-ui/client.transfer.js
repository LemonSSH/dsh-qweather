/**
 * dsh-qweather Web UI 模块：设置导入 / 导出（维护页与首次使用界面共用）。
 * 导出文件是自包含的单份 .yml；导入只收这种文件，其余（包括任何旧版格式）由 Host 判非法。
 */
window.__ModuleLoader__.load({
  id: '@LemonSSH/dsh-qweather',
  chunk: 'client.transfer.js',
  factory() {
    return function createTransfer(runtime, format, meta) {
      const { T, callJson, refresh, writeHeaders } = runtime
      const { readTextFile } = format

      /** POST 同源路由；写请求带界面令牌，人工点击通道不触发额外门槛。 */
      const postJson = (path, payload) =>
        callJson(path, {
          method: 'POST',
          headers: { 'content-type': 'application/json', ...writeHeaders() },
          body: JSON.stringify(payload ?? {}),
        })

      /** 从选中的文件里取设置文件：导入框只放行 .yml/.yaml，选中即取第一个。 */
      function pickSettingsFile(files) {
        const file = Array.from(files ?? [])[0]
        if (!file) return null
        return { file, name: String(file.name ?? '') }
      }

      /** 触发一次文本文件下载；浏览器不支持 Blob URL 时返回 false。 */
      function downloadTextFile(name, text) {
        if (typeof document === 'undefined' || typeof document.createElement !== 'function') return false
        const blob = new Blob([String(text ?? '')], { type: 'text/plain;charset=utf-8' })
        if (typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') return false
        const href = URL.createObjectURL(blob)
        const anchor = document.createElement('a')
        anchor.href = href
        anchor.download = name
        anchor.rel = 'noopener'
        anchor.style.display = 'none'
        const parent = document.body ?? document.documentElement
        if (!parent || typeof parent.appendChild !== 'function') {
          URL.revokeObjectURL(href)
          return false
        }
        parent.appendChild(anchor)
        anchor.click()
        anchor.remove()
        window.setTimeout(() => URL.revokeObjectURL(href), 10_000)
        return true
      }

      /** 导入：选中导出 .yml → Host 校验并写回 → 重取天气摘要。 */
      async function importSettings(files) {
        const picked = pickSettingsFile(files)
        if (!picked) return { ok: false, error: T.transferNoSettings ?? T.transferPickFiles ?? '' }
        let text
        try {
          text = await readTextFile(picked.file)
        } catch (error) {
          return { ok: false, error: `${T.fileNotRead ?? 'Read failed'}: ${error?.message ?? error}` }
        }
        try {
          const result = await postJson('/qweather/settings/import', { yml: text })
          // 导入成功后 Host 已热更新设置：重取一次摘要，界面立即变成已配置状态。
          if (result.ok) await refresh()
          return result
        } catch (error) {
          return { ok: false, error: error?.message ?? String(error) }
        }
      }

      /** 导出：Host 生成设置文本，界面下载单份 .yml。 */
      async function exportSettings() {
        try {
          // 导出不需要参数；仍按 POST + JSON 发起以通过写接口的同源校验。
          const result = await postJson('/qweather/settings/export', {})
          if (!result.ok) return result
          const files = Array.isArray(result.files) ? result.files : []
          let saved = 0
          for (const file of files) {
            if (downloadTextFile(file.name, file.content)) saved += 1
          }
          return saved ? { ok: true, count: saved } : { ok: false, error: T.transferDownloadFailed ?? '' }
        } catch (error) {
          return { ok: false, error: error?.message ?? String(error) }
        }
      }

      return { importSettings, exportSettings, downloadTextFile }
    }
  },
})
