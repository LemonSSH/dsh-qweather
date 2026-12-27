/**
 * dsh-qweather Web UI 模块：基本渲染与通用渲染基座（Chromium / Firefox 共用）。
 *
 * 只放与浏览器内核无关的部分：浏览器探测、样式节点、窗口尺寸夹取与持久化、
 * 浮窗外壳（结构 / Esc 关闭）、窗口尺寸状态。浏览器事件与挂载差异分别由
 * client.chromium.js（Chromium 内核）与 client.firefox.js（Firefox 内核）实现。
 */
window.__ModuleLoader__.load({
  id: '@LemonSSH/dsh-qweather',
  chunk: 'client.renderbase.js',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    /** 浏览器内核探测：只用于选择渲染分支，不影响通用渲染。 */
    function isFirefox() {
      if (typeof navigator === 'undefined') return false
      return /Firefox\//i.test(String(navigator.userAgent || ''))
    }

    /** 把窗口尺寸限制在视口内。 */
    function clampWindowRect(rect) {
      const viewportWidth = typeof window === 'undefined' ? 1024 : window.innerWidth
      const viewportHeight = typeof window === 'undefined' ? 768 : window.innerHeight
      const width = Math.min(Math.max(Number(rect.width) || 360, 320), Math.max(320, viewportWidth - 16))
      const height = Math.min(Math.max(Number(rect.height) || 320, 200), Math.max(200, viewportHeight - 16))
      const left = Math.min(Math.max(Number(rect.left) || 0, 8), Math.max(8, viewportWidth - width - 8))
      const top = Math.min(Math.max(Number(rect.top) || 0, 8), Math.max(8, viewportHeight - height - 8))
      return { left, top, width, height }
    }

    const WINDOW_SIZE_KEY = 'qweather:window-size'

    /** 读取上次记住的窗口尺寸。 */
    function loadWindowRect() {
      try {
        const raw = window.localStorage.getItem(WINDOW_SIZE_KEY)
        const saved = raw ? JSON.parse(raw) : null
        if (saved && Number.isFinite(saved.width) && Number.isFinite(saved.height)) return clampWindowRect(saved)
      } catch {
        // 读不到就用默认尺寸。
      }
      return null
    }

    /** 记住窗口尺寸。 */
    function saveWindowRect(rect) {
      try {
        window.localStorage.setItem(
          WINDOW_SIZE_KEY,
          JSON.stringify({ left: rect.left, top: rect.top, width: rect.width, height: rect.height }),
        )
      } catch {
        // 记不住尺寸不影响使用。
      }
    }

    function createRenderBase(runtime, CSS) {
      const { store, patch } = runtime

      // 样式串固定，建一次复用同一元素，省掉浮窗/胶囊每帧对这段文本的重复 diff。
      const STYLE = h('style', { key: 'qw-style' }, CSS)

      /** 通用浮窗外壳：结构、样式、Esc 关闭；事件分流交给浏览器适配层。 */
      function WindowFrame(props) {
        React.useEffect(() => {
          const onKeyDown = (event) => {
            if (event.key !== 'Escape') return
            if (props.onEscape) props.onEscape()
            else props.onClose?.()
          }
          document.addEventListener('keydown', onKeyDown)
          return () => document.removeEventListener('keydown', onKeyDown)
        }, [props.onEscape, props.onClose])

        return h(
          'div',
          {
            className: `qw-window${props.settings ? ' qw-window--settings' : ''}`,
            ref: props.boxRef,
            style: props.style,
            role: 'dialog',
            'aria-label': props.label,
          },
          STYLE,
          h('div', { className: `qw-body${props.scroll === false ? ' qw-body--fixed' : ''}` }, props.children),
          props.footer,
          props.grip,
        )
      }

      /** 通用尺寸状态：首次挂载恢复、视口变化时夹取、提供松手后的持久化回调。 */
      function useWindowRect() {
        const boxRef = React.useRef(null)
        const storeRef = React.useRef(store)
        storeRef.current = store

        // 首次挂载恢复上次尺寸；两个窗口都调用，用 store 判断避免重复恢复。
        React.useEffect(() => {
          if (storeRef.current.windowRect) return
          const saved = loadWindowRect()
          if (saved) patch({ windowRect: saved })
        }, [])

        React.useEffect(() => {
          const onViewportResize = () => {
            if (storeRef.current.windowRect) patch({ windowRect: clampWindowRect(storeRef.current.windowRect) })
          }
          window.addEventListener('resize', onViewportResize)
          return () => window.removeEventListener('resize', onViewportResize)
        }, [])

        const commitRect = React.useCallback(() => {
          const finalRect = boxRef.current?.getBoundingClientRect()
          if (finalRect) saveWindowRect(finalRect)
        }, [])

        const rect = store.windowRect
        const style = rect
          ? {
              left: `${rect.left}px`,
              top: `${rect.top}px`,
              width: `${rect.width}px`,
              height: `${rect.height}px`,
              bottom: 'auto',
              maxHeight: 'none',
              maxWidth: 'none',
              transform: 'none',
            }
          : undefined

        return { boxRef, style, commitRect }
      }

      return { STYLE, WindowFrame, useWindowRect, clampWindowRect, WINDOW_SIZE_KEY, saveWindowRect }
    }

    // 让入口在实例化通用基座之前即可探测内核，决定装载哪个浏览器渲染层。
    createRenderBase.isFirefox = isFirefox
    return createRenderBase
  },
})
