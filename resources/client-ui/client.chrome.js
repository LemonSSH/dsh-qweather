/**
 * dsh-qweather Web UI 模块：浮窗骨架（Esc/点外关闭、拖动、缩放与尺寸记忆）。
 * 两个窗口共用同一份尺寸（同一个 store 字段与同一条 localStorage），
 * 所以无论从哪个窗口调，另一个打开时都是完全一样的大小。
 */
window.__ModuleLoader__.load({
  id: '@LemonSSH/dsh-qweather',
  chunk: 'client.chrome.js',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    return function createChrome(runtime, CSS) {
      const { store, patch, useStore } = runtime

      // 同胶囊：样式串固定，建一次复用同一元素，省掉浮窗每帧对这段文本的重复 diff。
      const STYLE = h('style', { key: 'qw-style' }, CSS)

      /** 浮窗：统一 Esc / 点窗外 / 关闭按钮的行为。 */
      function FloatingWindow(props) {
        const localRef = React.useRef(null)
        const boxRef = props.boxRef ?? localRef
        // 父组件每次渲染都传新闭包，用 ref 取最新回调，effect 就不用反复解绑重绑监听器。
        const closeRef = React.useRef(props.onClose)
        const escapeRef = React.useRef(props.onEscape)
        closeRef.current = props.onClose
        escapeRef.current = props.onEscape
        React.useEffect(() => {
          const onPointerDown = (event) => {
            const element = boxRef.current
            if (!element) return
            const target = event.target
            if (element.contains(target)) return
            if (target && typeof target.closest === 'function' && target.closest('[data-qw-anchor="chip"]')) return
            closeRef.current()
          }
          const onKeyDown = (event) => {
            if (event.key !== 'Escape') return
            if (escapeRef.current) escapeRef.current()
            else closeRef.current()
          }
          document.addEventListener('pointerdown', onPointerDown, true)
          document.addEventListener('keydown', onKeyDown)
          return () => {
            document.removeEventListener('pointerdown', onPointerDown, true)
            document.removeEventListener('keydown', onKeyDown)
          }
        }, [boxRef])

        return h(
          'div',
          {
            className: `qw-window${props.settings ? ' qw-window--settings' : ''}`,
            ref: boxRef,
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

      /** 可缩放浮窗：拖标题栏移动，拖右下角把手调整大小，松手记住尺寸。 */
      function useWindowChrome() {
        const state = useStore()
        const boxRef = React.useRef(null)

        // 首次挂载恢复上次尺寸；两个窗口都调用，用 store 判断避免重复恢复。
        React.useEffect(() => {
          if (store.windowRect) return
          try {
            const raw = window.localStorage.getItem(WINDOW_SIZE_KEY)
            const saved = raw ? JSON.parse(raw) : null
            if (saved && Number.isFinite(saved.width) && Number.isFinite(saved.height)) patch({ windowRect: clampWindowRect(saved) })
          } catch {
            // 读不到就用默认尺寸。
          }
        }, [])

        React.useEffect(() => {
          const onViewportResize = () => {
            if (store.windowRect) patch({ windowRect: clampWindowRect(store.windowRect) })
          }
          window.addEventListener('resize', onViewportResize)
          return () => window.removeEventListener('resize', onViewportResize)
        }, [])

        /** mode = 'resize' 拖右下角改尺寸；mode = 'drag' 拖标题栏移动窗口。 */
        const beginPointer = React.useCallback((event, mode) => {
          if (typeof event.button === 'number' && event.button !== 0) return
          const box = boxRef.current
          if (!box) return
          if (mode === 'drag') {
            const target = event.target
            if (target && typeof target.closest === 'function' && target.closest('button, a, input, select, textarea, [data-no-drag]')) return
          }
          event.preventDefault()
          const rect = box.getBoundingClientRect()
          const start = { x: event.clientX, y: event.clientY, left: rect.left, top: rect.top, width: rect.width, height: rect.height }
          const move = (moveEvent) => {
            const dx = moveEvent.clientX - start.x
            const dy = moveEvent.clientY - start.y
            patch({
              windowRect: clampWindowRect(
                mode === 'resize'
                  ? { left: start.left, top: start.top, width: start.width + dx, height: start.height + dy }
                  : { left: start.left + dx, top: start.top + dy, width: start.width, height: start.height },
              ),
            })
          }
          const stop = () => {
            document.removeEventListener('pointermove', move)
            document.removeEventListener('pointerup', stop)
            document.removeEventListener('pointercancel', stop)
            const finalRect = boxRef.current?.getBoundingClientRect()
            if (!finalRect) return
            try {
              window.localStorage.setItem(
                WINDOW_SIZE_KEY,
                JSON.stringify({ left: finalRect.left, top: finalRect.top, width: finalRect.width, height: finalRect.height }),
              )
            } catch {
              // 记不住尺寸不影响使用。
            }
          }
          document.addEventListener('pointermove', move)
          document.addEventListener('pointerup', stop)
          document.addEventListener('pointercancel', stop)
        }, [])

        const startDrag = React.useCallback((event) => beginPointer(event, 'drag'), [beginPointer])
        const startResize = React.useCallback((event) => beginPointer(event, 'resize'), [beginPointer])
        const rect = state.windowRect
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

        const renderGrip = (label) =>
          h('span', {
            key: 'grip',
            className: 'qw-grip',
            onPointerDown: startResize,
            role: 'separator',
            'aria-label': label,
            title: label,
          })

        return { boxRef, style, renderGrip, startDrag }
      }

      return { FloatingWindow, useWindowChrome }
    }
  },
})
