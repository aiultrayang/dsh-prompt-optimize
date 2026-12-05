window.__ModuleLoader__.load({
  id: 'dsh-prompt-optimize',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    const NS = 'prompt-optimize'
    const OPTIMIZE_PATH = '/api/dsh-prompt-optimize/optimize'
    const CANCEL_PATH = '/api/dsh-prompt-optimize/cancel'
    const STYLE_ID = 'dsh-prompt-optimize-style'

    const ZERO_HOOK = () => undefined

    function randomId() {
      const crypto = globalThis.crypto
      if (typeof crypto?.randomUUID === 'function') return crypto.randomUUID()
      return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (char) => {
        const rand = Math.floor(Math.random() * 16)
        const value = char === 'x' ? rand : (rand & 0x3) | 0x8
        return value.toString(16)
      })
    }

    /** Drafts starting with `/` belong to the command surface, not the rewriter. */
    function isOptimizable(text) {
      const trimmed = typeof text === 'string' ? text.trim() : ''
      return trimmed !== '' && !trimmed.startsWith('/')
    }

    /** Compare drafts the way the host editor stores them: line endings and
     * trailing whitespace may be normalized by paragraph splitting. */
    function sameDraft(left, right) {
      const canon = (text) => String(text)
        .replace(/\r\n?/g, '\n')
        .replace(/[ \t]+$/gm, '')
        .replace(/\n+$/, '')
      return canon(left) === canon(right)
    }

    /** Locale key for one server error code; unknown codes fall back to the generic line. */
    function errorKey(code) {
      switch (code) {
        case 'TIMEOUT': return 'error.timeout'
        case 'BUSY': return 'error.busy'
        case 'NO_ROUTE': return 'error.noRoute'
        case 'DRAFT_TOO_LONG': return 'error.tooLong'
        case 'EMPTY_RESULT':
        case 'MODEL_ERROR': return 'error.model'
        case 'TRUNCATED': return 'error.truncated'
        default: return 'error.failed'
      }
    }

    /** One 16px outline glyph that inherits the button's colour. */
    function iconGlyph(children) {
      return h('svg', {
        viewBox: '0 0 16 16',
        width: 16,
        height: 16,
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.5,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        'aria-hidden': 'true',
        focusable: 'false',
      }, children)
    }

    /** Sparkle: the optimize/polish action. */
    function sparkleIcon() {
      return iconGlyph([
        h('path', { key: 'star', d: 'M8 2.2c.6 3 1.6 4 4.6 4.6-3 .6-4 1.6-4.6 4.6-.6-3-1.6-4-4.6-4.6 3-.6 4-1.6 4.6-4.6z' }),
        h('path', { key: 'spark', d: 'M12.4 10.6c.2 1 .5 1.3 1.5 1.5-1 .2-1.3.5-1.5 1.5-.2-1-.5-1.3-1.5-1.5 1-.2 1.3-.5 1.5-1.5z' }),
      ])
    }

    function PromptOptimize(props) {
      const t = typeof props.t === 'function' ? props.t : (key) => key
      const inputActions = props.inputActions
      const useInput = typeof props.useInput === 'function' ? props.useInput : ZERO_HOOK
      const draft = useInput((state) => (state === undefined || state === null ? undefined : state.draft))
      const phase = useInput((state) => (state === undefined || state === null ? undefined : state.phase))
      const sessionId = props.sessionId

      const [stage, setStage] = React.useState('idle')
      const [errorCode, setErrorCode] = React.useState('')
      const [hint, setHint] = React.useState('')
      const [focused, setFocused] = React.useState(false)
      const abortRef = React.useRef(null)
      const runningRef = React.useRef(false)
      const hintTimerRef = React.useRef(null)
      const requestRef = React.useRef('')
      const optimizedRef = React.useRef('')
      const originalRef = React.useRef('')
      const alignedRef = React.useRef(false)
      const textRef = React.useRef('')
      textRef.current = typeof draft === 'string' ? draft : ''

      React.useEffect(() => () => {
        if (abortRef.current !== null) abortRef.current.abort()
        if (hintTimerRef.current !== null) clearTimeout(hintTimerRef.current)
      }, [])

      // The restore offer lives while the composer still holds the rewritten
      // text. Editing it retires the offer instead of overwriting the edit.
      // `alignedRef` absorbs the render where stage is already `done` but the
      // host has not published the rewritten draft yet.
      React.useEffect(() => {
        if (stage !== 'done') {
          alignedRef.current = false
          return
        }
        if (typeof draft !== 'string') return
        if (sameDraft(draft, optimizedRef.current)) {
          alignedRef.current = true
          return
        }
        if (alignedRef.current) setStage('idle')
      }, [draft, stage])

      const dismiss = () => {
        setStage('idle')
        setErrorCode('')
      }

      const cancel = () => {
        const requestId = requestRef.current
        abortRef.current?.abort()
        abortRef.current = null
        if (requestId !== '') {
          void fetch(CANCEL_PATH, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ requestId, sessionId }),
          }).catch(() => undefined)
        }
        runningRef.current = false
        setStage('idle')
      }

      const restore = () => {
        if (originalRef.current !== '') inputActions?.setDraft?.(originalRef.current)
        setStage('idle')
      }

      const run = async () => {
        const raw = textRef.current
        const text = raw.trim()
        // `stage` lags one render behind a fast double click; the ref closes
        // that window so one click can never start two model calls.
        if (runningRef.current || !isOptimizable(text) || !inputActions) return
        runningRef.current = true
        const requestId = randomId()
        requestRef.current = requestId
        const controller = new AbortController()
        abortRef.current = controller
        setErrorCode('')
        setStage('optimizing')
        try {
          const response = await fetch(OPTIMIZE_PATH, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ requestId, sessionId, draft: text }),
            signal: controller.signal,
          })
          const payload = await response.json().catch(() => null)
          const optimized = payload?.optimizedPrompt
          if (!response.ok || typeof optimized !== 'string' || optimized.trim() === '') {
            setErrorCode(typeof payload?.error?.code === 'string' ? payload.error.code : '')
            setStage('error')
            return
          }
          // The composer may have changed while the call ran: applying the stale
          // rewrite would silently discard what the user typed meanwhile.
          if (textRef.current !== raw) {
            abortRef.current = null
            requestRef.current = ''
            setStage('idle')
            announce(t('hint.changed'))
            return
          }
          inputActions?.setDraft?.(optimized)
          abortRef.current = null
          requestRef.current = ''
          originalRef.current = raw
          optimizedRef.current = optimized
          setStage('done')
        } catch {
          abortRef.current = null
          requestRef.current = ''
          if (controller.signal.aborted) {
            setStage('idle')
            return
          }
          setErrorCode('')
          setStage('error')
        } finally {
          runningRef.current = false
        }
      }

      // The control stays visible in every state. Hiding it made the plugin look
      // absent whenever the draft was empty or a session was still binding;
      // unusable states stay focusable and explain themselves instead.
      const plain = phase === undefined || phase === 'plain'
      const busy = stage === 'optimizing'
      const runnable = Boolean(inputActions) && isOptimizable(draft) && plain
      const blockedReason = !inputActions
        ? ''
        : !isOptimizable(draft)
          ? (typeof draft === 'string' && draft.trim().startsWith('/') ? t('hint.command') : t('hint.empty'))
          : !plain ? t('hint.busy') : ''

      const announce = (text) => {
        setHint(text)
        if (hintTimerRef.current !== null) clearTimeout(hintTimerRef.current)
        hintTimerRef.current = setTimeout(() => {
          hintTimerRef.current = null
          setHint('')
        }, 3000)
      }

      let label = t('button')
      let action = () => {
        if (!blockedReason) {
          setHint('')
          void run()
          return
        }
        announce(blockedReason)
      }
      if (busy) {
        label = t('cancel')
        action = cancel
      } else if (stage === 'done') {
        label = t('restore')
        action = restore
      } else if (stage === 'error') {
        label = t('retry')
      }

      let status = null
      if (hint !== '') {
        status = h('span', { className: 'po-status', role: 'status', 'aria-live': 'polite' }, hint)
      } else if (busy) {
        status = h('span', {
          className: 'po-status',
          role: 'status',
          'aria-live': 'polite',
          title: t('optimizing'),
        }, t('optimizing.short'))
      } else if (stage === 'done') {
        status = h('span', {
          className: 'po-status po-status-ok',
          role: 'status',
          'aria-live': 'polite',
          title: t('optimized'),
        }, t('optimized.short'))
      } else if (stage === 'error') {
        status = h('span', {
          className: 'po-status po-status-error',
          role: 'alert',
          title: t(errorKey(errorCode)),
        }, t('error.short'))
      } else if (focused) {
        // Icon-only when idle: keyboard focus surfaces the full copy in place.
        status = h('span', { className: 'po-status', role: 'status', 'aria-live': 'polite' }, label)
      }

      const iconOnly = stage === 'idle'
      return h('div', { className: 'po-row', 'data-plugin': 'dsh-prompt-optimize' },
        h('button', {
          type: 'button',
          className: iconOnly ? 'po-btn po-icon' : 'po-btn',
          'aria-disabled': !runnable && !busy ? 'true' : undefined,
          'aria-busy': busy ? 'true' : undefined,
          'aria-label': label,
          title: !runnable && !busy && blockedReason !== '' ? blockedReason : label,
          onFocus: (event) => setFocused(event?.currentTarget?.matches?.(':focus-visible') ?? false),
          onBlur: () => setFocused(false),
          onClick: action,
        }, iconOnly ? sparkleIcon() : label),
        status,
        stage === 'done' || stage === 'error'
          ? h('button', {
            type: 'button',
            className: 'po-btn po-close',
            'aria-label': t('close'),
            title: t('close'),
            onClick: dismiss,
          }, '×')
          : null)
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        // Owned by the plugin fiber: an unwrapped call survives unload, and the
        // next module generation then hits a duplicate namespace before the
        // slot is ever registered.
        ctx.effect(() => {
          try {
            return ctx.locale.register(NS, {
              zh: {
                'button': '优化提示词',
                'optimizing': '正在结合上下文优化提示词…',
                'optimizing.short': '优化中…',
                'cancel': '取消',
                'optimized': '提示词已优化，可一键还原',
                'optimized.short': '已优化',
                'restore': '还原',
                'retry': '重试',
                'close': '关闭',
                'error.short': '失败',
                'error.failed': '优化失败',
                'error.timeout': '优化超时，可重试',
                'error.busy': '当前会话正在优化中',
                'error.noRoute': '没有可用的模型路由',
                'error.tooLong': '草稿过长，请拆分',
                'error.truncated': '输出被截断，可缩短草稿后重试',
                'error.model': '模型返回异常，可重试',
                'hint.empty': '先输入内容再优化',
                'hint.command': '以 / 开头的命令不参与优化',
                'hint.busy': '正在发送或处理消息，稍后再试',
                'hint.changed': '草稿已变化，未覆盖改写结果',
              },
              en: {
                'button': 'Optimize prompt',
                'optimizing': 'Optimizing prompt with context…',
                'optimizing.short': 'Optimizing…',
                'cancel': 'Cancel',
                'optimized': 'Prompt optimized, restore available',
                'optimized.short': 'Optimized',
                'restore': 'Restore',
                'retry': 'Retry',
                'close': 'Close',
                'error.short': 'Failed',
                'error.failed': 'Optimization failed',
                'error.timeout': 'Optimization timed out, retry',
                'error.busy': 'Optimization already running in this session',
                'error.noRoute': 'No model route available',
                'error.tooLong': 'Draft too long, split it up',
                'error.truncated': 'Output truncated, shorten the draft and retry',
                'error.model': 'The model returned an unusable result, retry',
                'hint.empty': 'Type something first',
                'hint.command': 'Slash commands are not optimized',
                'hint.busy': 'Sending or busy, try again shortly',
                'hint.changed': 'Draft changed, rewrite not applied',
              },
            })
          } catch {
            // A previous module generation may still own the namespace; the
            // strings resolve either way, so keep going and register the slot
            // instead of losing the button until a full reload.
            return () => {}
          }
        }, 'prompt-optimize: dictionaries')

        ctx.effect(() => {
          if (document.querySelector(`style[data-plugin-css="${STYLE_ID}"]`) !== null) return () => {}
          const style = document.createElement('style')
          style.dataset.plugin = 'dsh-prompt-optimize'
          style.dataset.pluginCss = STYLE_ID
          style.textContent = `
            .po-row{display:flex;align-items:center;gap:8px;min-width:0;font-size:var(--dsw-font-xxs-12-font-size,12px);line-height:var(--dsw-font-xxs-12-line-height,18px)}
            .po-btn{appearance:none;border:0;background:transparent;color:var(--dsw-alias-label-tertiary);cursor:pointer;border-radius:var(--dsw-radius-sm,6px);padding:2px 8px;font:inherit;transition:background .15s ease,color .15s ease}
            .po-btn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-secondary)}
            .po-btn:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:1px}
            .po-btn[aria-busy="true"]{cursor:progress;color:var(--dsw-alias-label-secondary)}
            .po-btn:disabled,.po-btn[aria-disabled="true"]{color:var(--dsw-alias-label-caption);cursor:default}
            .po-btn[aria-disabled="true"]:hover{background:transparent;color:var(--dsw-alias-label-caption)}
            .po-icon{width:28px;height:28px;padding:0;display:inline-flex;align-items:center;justify-content:center}
            .po-icon svg{display:block}
            .po-close{padding:2px 6px}
            .po-status{color:var(--dsw-alias-label-tertiary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:120px}
            .po-status-ok{color:var(--dsw-alias-state-success-primary)}
            .po-status-error{color:var(--dsw-alias-state-error-primary)}
          `
          document.head.appendChild(style)
          return () => {
            style.remove()
          }
        }, 'prompt-optimize: composer styles')

        // Support marker: distinguishes "module never applied" from "applied
        // but the slot did not render" when a user reports a missing button.
        ctx.effect(() => {
          document.documentElement.dataset.dshPromptOptimize = 'registered'
          return () => {
            delete document.documentElement.dataset.dshPromptOptimize
          }
        }, 'prompt-optimize: registration marker')

        // Sits in the composer's trailing control row, immediately left of the
        // model seat and the submit action; `sessionId` arrives as a standard
        // prop of this session-scoped slot.
        ctx.slots.inject('conversation.input.right', () => ctx.slots.register({
          name: 'conversation.input.right',
          id: 'prompt-optimize',
          order: 5,
          locale: NS,
        }, PromptOptimize))
      },
    }
  },
})
