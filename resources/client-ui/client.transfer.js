/**
 * dsh-qweather Web UI 模块：设置导入 / 导出（维护页与首次使用界面共用）。
 *
 * 导出的文件沿用插件受保护设置文件的形态：一份 `.yml` + 一份同名 `.key`。
 * 界面把两份文本分别下载；导入时让用户一次选中这两个文件，按扩展名 / 内容区分，
 * 交给 Host 解密并写回当前 profile。
 */
window.__ModuleLoader__.load({
  id: '@LemonSSH/dsh-qweather',
  chunk: 'client.transfer.js',
  factory() {
    return function createTransfer(runtime, format, meta) {
      const { T, callJson, refresh } = runtime
      const { readTextFile } = format
      const { delay } = meta

      /** POST 同源路由；HTTP 失败由 callJson 抛错，调用方统一转成提示。 */
      const postJson = (path, payload) =>
        callJson(path, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(payload ?? {}),
        })

      /** 配套密钥文件是一行固定长度的 base64；用它兜住被改名的 .key。 */
      const looksLikeKey = (text) => /^[A-Za-z0-9+/]{43}=$/.test(String(text ?? '').trim())

      /** 设置文件是若干 `key: value` 行（前面可有注释），认 payload / v / 普通字段。 */
      const looksLikeSettings = (text) =>
        /(^|\n)\s*(payload:|v:\s*\d+|[A-Za-z][A-Za-z0-9_]*:\s)/.test(String(text ?? ''))

      /** 逐个读取用户选中的文件；路径只在 Electron 里可用，用于还原源 profile 上下文。 */
      async function readFiles(list) {
        const entries = []
        for (const file of Array.from(list ?? [])) {
          if (!file) continue
          entries.push({
            name: String(file.name ?? ''),
            path: String(file.path ?? ''),
            text: await readTextFile(file),
          })
        }
        return entries
      }

      /** 从选中的文件里挑出设置文件与配套密钥文件；扩展名优先，再看内容。 */
      function splitFiles(entries) {
        if (!entries.length) return { error: T.transferPickFiles ?? '' }
        const isSettings = (entry) =>
          !looksLikeKey(entry.text) && (/\.(ya?ml)$/i.test(entry.name) || looksLikeSettings(entry.text))
        const yml = entries.find(isSettings)
        if (!yml) return { error: T.transferNoSettings ?? T.transferPickFiles ?? '' }
        const key = entries.find(
          (entry) => entry !== yml && (/\.key$/i.test(entry.name) || looksLikeKey(entry.text)),
        )
        return { yml, key: key ?? null }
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

      /** 导入：选中 .yml（与受保护时的 .key）→ Host 解密写回 → 重取天气摘要。 */
      async function importSettings(files) {
        let entries
        try {
          entries = await readFiles(files)
        } catch (error) {
          return { ok: false, error: `${T.fileNotRead ?? 'Read failed'}: ${error?.message ?? error}` }
        }
        const picked = splitFiles(entries)
        if (picked.error) return { ok: false, error: picked.error }
        try {
          const result = await postJson('/qweather/settings/import', {
            yml: picked.yml.text,
            key: picked.key?.text ?? '',
            sourcePath: picked.yml.path,
          })
          // 导入成功后 Host 已热更新设置：重取一次摘要，界面立即变成已配置状态。
          if (result.ok) await refresh()
          return result
        } catch (error) {
          return { ok: false, error: error?.message ?? String(error) }
        }
      }

      /** 导出：Host 生成加密文本，界面把 .yml 与 .key 各下载一次。 */
      async function exportSettings() {
        try {
          // 导出不需要请求体：路由只读当前设置并生成两个文件。
          const result = await callJson('/qweather/settings/export', { method: 'POST' })
          if (!result.ok) return result
          const files = Array.isArray(result.files) ? result.files : []
          let saved = 0
          for (const file of files) {
            if (downloadTextFile(file.name, file.content)) saved += 1
            // 连续两次下载之间留一点间隔，避免浏览器把第二次当成自动下载拦掉。
            await delay(160)
          }
          return saved ? { ok: true, count: saved } : { ok: false, error: T.transferDownloadFailed ?? '' }
        } catch (error) {
          return { ok: false, error: error?.message ?? String(error) }
        }
      }

      return { importSettings, exportSettings, splitFiles, downloadTextFile }
    }
  },
})
