/**
 * dsh-qweather Web UI 模块：Chromium 内核浏览器专用渲染层。
 *
 * 承载 Chromium 下的浮窗挂载、捕获阶段 pointerdown 窗外关闭、React 合成事件激活，
 * 以及 pointerdown 即 preventDefault 的拖动/缩放行为；通用外壳与尺寸状态来自 client.renderbase.js。
 * Firefox 的对应行为在 client.firefox.js。
 */
window.__ModuleLoader__.load({
  id: '@LemonSSH/dsh-qweather',
  chunk: 'client.chromium.js',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    return function createChromium(base, runtime) {
      const { patch } = runtime
      const { STYLE, WindowFrame, useWindowRect, clampWindowRect } = base

      /** Chromium 浮窗：捕获阶段 pointerdown 统一 Esc / 点窗外 / 关闭按钮的行为。 */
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
          document.addEventListener('pointerdown', onPointerDown, true)
          return () => document.removeEventListener('pointerdown', onPointerDown, true)
        }, [boxRef])

        return h(
          WindowFrame,
          {
            ...props,
            boxRef,
            STYLE,
            onEscape: () => (escapeRef.current ? escapeRef.current() : closeRef.current()),
          },
          props.children,
        )
      }

      /** Chromium 下沿用 React 合成事件激活按钮。 */
      function useActivate(ref, handler) {
        const latest = React.useRef(handler)
        latest.current = handler
        return (event) => latest.current(event)
      }

      /** Chromium 可缩放浮窗：拖标题栏移动，拖右下角把手调整大小，松手记住尺寸。 */
      function useWindowChrome() {
        const { boxRef, style, commitRect } = useWindowRect()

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
            commitRect()
          }
          document.addEventListener('pointermove', move)
          document.addEventListener('pointerup', stop)
          document.addEventListener('pointercancel', stop)
        }, [])

        const startDrag = React.useCallback((event) => beginPointer(event, 'drag'), [beginPointer])
        const startResize = React.useCallback((event) => beginPointer(event, 'resize'), [beginPointer])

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

      return { FloatingWindow, useWindowChrome, useActivate }
    }
  },
})
