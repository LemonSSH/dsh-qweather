/**
 * dsh-qweather Web UI 模块：Firefox 内核浏览器专用渲染层。
 *
 * Firefox 下宿主 overlay 层的 pointer-events / inert 与捕获阶段 pointerdown 监听器，
 * 以及「pointerdown 上 preventDefault 会压掉兼容性鼠标事件」的行为，与 Chromium 不同，
 * 会让天气小窗和胶囊出现「点击无反应」。本模块为 Firefox 启用独立渲染路径：
 *   - FirefoxPortal：把浮窗挂到 document.body，避开宿主 overlayLayer / inert 的命中与焦点限制；
 *   - useActivate：在真实 DOM 节点上挂原生 click，绕过 React 合成事件委托链；
 *   - FloatingWindow：冒泡阶段 click + composedPath 判定窗外点击，不在捕获阶段抢先关窗；
 *   - useWindowChrome：拖动/缩放超过位移阈值才 preventDefault，避免吞掉点击。
 * 通用外壳与尺寸状态来自 client.renderbase.js；Chromium 的对应行为在 client.chromium.js。
 */
window.__ModuleLoader__.load({
  id: '@LemonSSH/dsh-qweather',
  chunk: 'client.firefox.js',
  factory(require) {
    const React = require('react')
    const ReactDOM = require('react-dom')
    const h = React.createElement

    /** Firefox 下浮窗的独立挂载点：脱离宿主 overlayLayer 的 stacking / inert / pointer-events。 */
    function FirefoxPortal(props) {
      const [host] = React.useState(() => {
        if (typeof document === 'undefined') return null
        const node = document.createElement('div')
        node.className = 'qw-firefox-root'
        node.setAttribute('data-qw-firefox-root', 'true')
        document.body.appendChild(node)
        return node
      })
      React.useEffect(() => {
        if (!host) return undefined
        return () => {
          if (host.parentNode) host.parentNode.removeChild(host)
        }
      }, [host])
      return host ? ReactDOM.createPortal(props.children, host) : props.children
    }

    return function createFirefox(base, runtime) {
      const { patch } = runtime
      const { STYLE, WindowFrame, useWindowRect, clampWindowRect } = base

      /** Firefox 浮窗：冒泡阶段 click 判定窗外点击，避免捕获阶段 pointerdown 抢先关窗。 */
      function FloatingWindow(props) {
        const localRef = React.useRef(null)
        const boxRef = props.boxRef ?? localRef
        const closeRef = React.useRef(props.onClose)
        const escapeRef = React.useRef(props.onEscape)
        closeRef.current = props.onClose
        escapeRef.current = props.onEscape
        React.useEffect(() => {
          // React 19 对 click 同步提交并同步刷新 useEffect：打开本窗口的那次原生 click
          // 仍在冒泡，若立刻武装窗外关闭，新挂载的窗口会被同一次 click 关掉（设置页打不开）。
          let armed = false
          const timer = window.setTimeout(() => { armed = true }, 0)
          const onClick = (event) => {
            if (!armed) return
            const element = boxRef.current
            if (!element) return
            const path = typeof event.composedPath === 'function' ? event.composedPath() : null
            if (path ? path.includes(element) : element.contains(event.target)) return
            const target = event.target
            if (target && typeof target.closest === 'function' && target.closest('[data-qw-anchor="chip"]')) return
            closeRef.current()
          }
          document.addEventListener('click', onClick)
          return () => {
            window.clearTimeout(timer)
            document.removeEventListener('click', onClick)
          }
        }, [boxRef])

        const panel = h(
          WindowFrame,
          {
            ...props,
            boxRef,
            STYLE,
            onEscape: () => (escapeRef.current ? escapeRef.current() : closeRef.current()),
          },
          props.children,
        )
        return h(FirefoxPortal, null, panel)
      }

      /**
       * 按钮激活：Firefox 下直接给真实 DOM 挂原生 click 监听器，
       * 返回 undefined 作为 React 的 onClick（避免同一次点击触发两次）。
       */
      function useActivate(ref, handler) {
        const latest = React.useRef(handler)
        latest.current = handler
        React.useEffect(() => {
          const node = ref.current
          if (!node) return undefined
          const onClick = (event) => {
            // 只响应主按钮点击与键盘 Enter/Space（detail === 0）。
            if (event.button !== 0 && event.detail !== 0) return
            event.preventDefault()
            event.stopPropagation()
            latest.current(event)
          }
          node.addEventListener('click', onClick)
          return () => node.removeEventListener('click', onClick)
        }, [ref])
        return undefined
      }

      /** Firefox 可缩放浮窗：指针移动超过阈值才 preventDefault，避免吞掉按钮点击。 */
      function useWindowChrome() {
        const { boxRef, style, commitRect } = useWindowRect()

        const beginPointer = React.useCallback((event, mode) => {
          if (typeof event.button === 'number' && event.button !== 0) return
          const box = boxRef.current
          if (!box) return
          if (mode === 'drag') {
            const target = event.target
            if (target && typeof target.closest === 'function' && target.closest('button, a, input, select, textarea, [data-no-drag]')) return
          }
          const rect = box.getBoundingClientRect()
          const start = { x: event.clientX, y: event.clientY, left: rect.left, top: rect.top, width: rect.width, height: rect.height }
          let dragging = false
          const move = (moveEvent) => {
            const dx = moveEvent.clientX - start.x
            const dy = moveEvent.clientY - start.y
            if (!dragging) {
              if (Math.abs(dx) + Math.abs(dy) < 3) return
              dragging = true
            }
            moveEvent.preventDefault()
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
            if (dragging) commitRect()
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
