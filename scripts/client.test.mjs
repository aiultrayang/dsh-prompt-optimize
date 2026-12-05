#!/usr/bin/env node
/**
 * Client interaction tests for dsh-prompt-optimize.
 *
 * Loads the shipped `client.js` with a stub module loader, a minimal React hook
 * runtime, a fake host context and a fake clock, then drives the component
 * through every state a user can reach. No DOM, no browser, no network.
 *
 * Usage: node scripts/client.test.mjs   (exit code 0 = all checks passed)
 */

import { pathToFileURL } from 'node:url'
import { setTimeout as realSetTimeout } from 'node:timers'

let failures = 0

/**
 * Assert one condition.
 * @param {string} label - check name.
 * @param {unknown} actual - observed value.
 * @param {unknown} expected - expected value.
 */
function check(label, actual, expected) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected)
  if (!ok) failures += 1
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${ok ? '' : `  got ${JSON.stringify(actual)} want ${JSON.stringify(expected)}`}`)
}

// --- fake clock ------------------------------------------------------------
const timers = []
globalThis.setTimeout = (fn, ms) => {
  const timer = { fn, ms, cleared: false }
  timers.push(timer)
  return timer
}
globalThis.clearTimeout = (timer) => {
  if (timer && typeof timer === 'object') timer.cleared = true
}
function fireTimers() {
  for (const timer of timers.splice(0)) {
    if (!timer.cleared) timer.fn()
  }
}

// --- fake module loader + document ----------------------------------------
let captured = null
globalThis.window = { __ModuleLoader__: { load: (definition) => { captured = definition } } }
const styleTags = []
globalThis.document = {
  documentElement: { dataset: {} },
  querySelector: () => null,
  createElement: () => {
    const tag = { dataset: {}, textContent: '', remove() { styleTags.pop() } }
    return tag
  },
  head: { appendChild: (tag) => styleTags.push(tag) },
}

const clientModule = await import(pathToFileURL(new URL('../client.js', import.meta.url).pathname).href)
check('client registers one factory', typeof captured?.factory, 'function')

// --- minimal React ---------------------------------------------------------
function createReact() {
  const state = []
  let cursor = 0
  let component = null
  let props = null
  let dirty = false

  const api = {
    createElement(type, elementProps, ...children) {
      return { type, props: { ...(elementProps ?? {}), children: children.flat() } }
    },
    useState(initial) {
      const slot = cursor++
      if (!(slot in state)) state[slot] = { kind: 'state', value: typeof initial === 'function' ? initial() : initial }
      return [state[slot].value, (next) => {
        const value = typeof next === 'function' ? next(state[slot].value) : next
        if (Object.is(value, state[slot].value)) return
        state[slot].value = value
        dirty = true
      }]
    },
    useRef(initial) {
      const slot = cursor++
      if (!(slot in state)) state[slot] = { kind: 'ref', current: initial }
      return state[slot]
    },
    useEffect(fn, deps) {
      const slot = cursor++
      const previous = state[slot]
      const same = previous?.deps !== undefined && Array.isArray(deps)
        && deps.length === previous.deps.length && deps.every((dep, i) => Object.is(dep, previous.deps[i]))
      if (previous !== undefined && same) return
      state[slot] = { kind: 'effect', deps: deps === undefined ? undefined : [...deps] }
      pendingEffects.push(() => {
        previous?.cleanup?.()
        const cleanup = fn()
        state[slot].cleanup = typeof cleanup === 'function' ? cleanup : undefined
      })
    },
    useCallback(fn) { return fn },
    useMemo(fn) { return fn() },
    Fragment: 'fragment',
  }
  const pendingEffects = []

  return {
    api,
    mount(Component, initialProps) {
      component = Component
      props = initialProps
      this.render()
    },
    render() {
      if (component === null) return
      for (let pass = 0; pass < 20; pass += 1) {
        cursor = 0
        dirty = false
        const tree = component(props)
        for (const effect of pendingEffects.splice(0)) effect()
        this._tree = tree
        if (!dirty) break
      }
    },
    unmount() {
      for (const slot of state) slot?.cleanup?.()
    },
    setProps(next) { props = next; this.render() },
    get tree() { return this._tree },
  }
}

// --- fake host context -----------------------------------------------------
/** Locale service that behaves like the real one: duplicates throw. */
function makeLocale() {
  const registered = new Map()
  return {
    registered,
    register(ns, dicts) {
      if (registered.has(ns)) throw new Error(`locale "${ns}" is already registered`)
      registered.set(ns, dicts)
      return () => { registered.delete(ns) }
    },
  }
}

function loadClient(react, locale = makeLocale()) {
  const registry = { slot: null }
  const ctx = {
    locale,
    effect: (fn) => { const cleanup = fn(); registry.cleanups ??= []; if (typeof cleanup === 'function') registry.cleanups.push(cleanup) },
    slots: {
      inject: (_name, callback) => {
        const register = callback()
        return register
      },
      register: (options, Component) => { registry.slot = { options, Component }; return () => {} },
    },
  }
  const exports = captured.factory((name) => (name === 'react' ? react.api : {}))
  exports.apply(ctx)
  return registry
}

// One throwaway instance proves registration before the per-view mounts.
const probe = loadClient(createReact(), makeLocale())
check('slot is conversation.input.right', probe.slot?.options?.name, 'conversation.input.right')
check('slot keeps its id', probe.slot?.options?.id, 'prompt-optimize')

// --- harness ---------------------------------------------------------------
const zh = {
  button: '优化提示词', cancel: '取消', restore: '还原', retry: '重试', close: '关闭',
  optimizing: '正在结合上下文优化提示词…', 'optimizing.short': '优化中…',
  optimized: '提示词已优化，可一键还原', 'optimized.short': '已优化',
  'error.short': '失败', 'error.failed': '优化失败', 'error.timeout': '优化超时，可重试',
  'error.busy': '当前会话正在优化中', 'error.noRoute': '没有可用的模型路由',
  'error.tooLong': '草稿过长，请拆分', 'error.model': '模型返回异常，可重试',
  'error.truncated': '输出被截断，可缩短草稿后重试',
  'hint.empty': '先输入内容再优化', 'hint.command': '以 / 开头的命令不参与优化',
  'hint.busy': '正在发送或处理消息，稍后再试',
  'hint.changed': '草稿已变化，未覆盖改写结果',
}
const requests = []
let nextResponse = { ok: true, status: 200, body: { optimizedPrompt: '改写后的内容' } }
globalThis.fetch = async (url, init) => {
  requests.push({ url, init })
  if (init?.signal?.aborted) throw Object.assign(new Error('aborted'), { name: 'AbortError' })
  return {
    ok: nextResponse.ok,
    status: nextResponse.status,
    json: async () => nextResponse.body,
  }
}

function harness(draft) {
  const input = { draft, phase: 'plain', draftRev: 1 }
  const writes = []
  const props = {
    t: (key) => zh[key] ?? key,
    useInput: (selector) => selector(input),
    inputActions: {
      setDraft: (text) => { writes.push(text); input.draft = text },
      focus: () => {},
    },
    sessionId: 'session-1',
  }
  const mounted = createReact()
  const registry = loadClient(mounted, makeLocale())
  mounted.mount(registry.slot.Component, props)
  return {
    props,
    writes,
    input,
    get tree() { return mounted.tree },
    setDraft(text) { input.draft = text; mounted.render() },
    rerender: () => mounted.render(),
    unmount: () => mounted.unmount(),
  }
}

/** Find the first element whose className contains `name`. */
function byClass(node, name) {
  if (node === null || typeof node !== 'object') return null
  const className = node.props?.className
  if (typeof className === 'string' && className.split(' ').includes(name)) return node
  for (const child of node.props?.children ?? []) {
    const found = byClass(child, name)
    if (found !== null) return found
  }
  return null
}

/** Collect text content of a tree. */
function textOf(node) {
  if (node === null || node === undefined || node === false) return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textOf).join('')
  return textOf(node.props?.children)
}

/** Resolve after the component's promises settle. */
const settle = async () => {
  for (let i = 0; i < 5; i += 1) await new Promise((resolve) => realSetTimeout(resolve, 0))
}

// --- 1. idle, empty draft --------------------------------------------------
{
  const view = harness('')
  const button = byClass(view.tree, 'po-btn')
  check('empty draft: button still rendered', button !== null, true)
  check('empty draft: icon-only', button.props.children[0]?.type, 'svg')
  check('empty draft: aria-disabled', button.props['aria-disabled'], 'true')
  check('empty draft: aria-label', button.props['aria-label'], '优化提示词')
  check('empty draft: title explains', button.props.title, '先输入内容再优化')
  check('empty draft: no status text', textOf(byClass(view.tree, 'po-status')), '')

  button.props.onClick()
  view.rerender()
  check('blocked click announces', textOf(byClass(view.tree, 'po-status')), '先输入内容再优化')
  fireTimers()
  view.rerender()
  check('hint auto-clears', textOf(byClass(view.tree, 'po-status')), '')
  check('blocked click never calls the model', requests.length, 0)
  view.unmount()
}

// --- 2. idle, draft present ------------------------------------------------
{
  requests.length = 0
  nextResponse = { ok: true, status: 200, body: { optimizedPrompt: '改写后的内容' } }
  const view = harness('把安装说明写清楚')
  const button = byClass(view.tree, 'po-btn')
  check('draft: enabled', button.props['aria-disabled'], undefined)
  check('draft: title is the action', button.props.title, '优化提示词')

  button.props.onClick()
  await settle()
  view.rerender()
  check('one request per click', requests.length, 1)
  check('request carries the draft', JSON.parse(requests[0].init.body).draft, '把安装说明写清楚')
  check('success writes the rewrite', view.writes, ['改写后的内容'])
  check('success: status', textOf(byClass(view.tree, 'po-status')), '已优化')
  check('success: label becomes restore', byClass(view.tree, 'po-btn').props['aria-label'], '还原')
  check('success: dismiss offered', byClass(view.tree, 'po-close') !== null, true)

  // restore returns the original text verbatim
  byClass(view.tree, 'po-btn').props.onClick()
  view.rerender()
  check('restore writes the original', view.writes.at(-1), '把安装说明写清楚')
  check('restore returns to idle', byClass(view.tree, 'po-status'), null)
  view.unmount()
}

// --- 3. editing the rewrite retires restore -------------------------------
{
  const view = harness('原始草稿')
  byClass(view.tree, 'po-btn').props.onClick()
  await settle()
  view.rerender()
  view.setDraft('改写后的内容 + 我补了一句')
  check('edit retires restore', byClass(view.tree, 'po-status'), null)
  check('edit returns to idle button', byClass(view.tree, 'po-btn').props['aria-label'], '优化提示词')
  view.unmount()
}

// --- 4. blocked reasons ----------------------------------------------------
for (const [draft, phase, expected] of [
  ['/help', 'plain', '以 / 开头的命令不参与优化'],
  ['有草稿', 'sending', '正在发送或处理消息，稍后再试'],
]) {
  const view = harness(draft)
  view.input.phase = phase
  view.rerender()
  byClass(view.tree, 'po-btn').props.onClick()
  view.rerender()
  check(`blocked reason: ${draft.slice(0, 8)}`, textOf(byClass(view.tree, 'po-status')), expected)
  fireTimers()
  view.unmount()
}

// --- 5. error + retry ------------------------------------------------------
{
  requests.length = 0
  nextResponse = { ok: false, status: 502, body: { error: { code: 'TRUNCATED' } } }
  const view = harness('很长的草稿')
  byClass(view.tree, 'po-btn').props.onClick()
  await settle()
  view.rerender()
  check('error: status text', textOf(byClass(view.tree, 'po-status')), '失败')
  const errorStatus = byClass(view.tree, 'po-status-error')
  check('error: localized title', errorStatus.props.title, '输出被截断，可缩短草稿后重试')
  check('error: label becomes retry', byClass(view.tree, 'po-btn').props['aria-label'], '重试')

  nextResponse = { ok: true, status: 200, body: { optimizedPrompt: '第二次成功' } }
  byClass(view.tree, 'po-btn').props.onClick()
  await settle()
  view.rerender()
  check('retry issues a second request', requests.length, 2)
  check('retry succeeds', view.writes.at(-1), '第二次成功')
  view.unmount()
}

// --- 6. cancel -------------------------------------------------------------
{
  requests.length = 0
  const view = harness('慢请求')
  let finish
  globalThis.fetch = (url, init) => {
    requests.push({ url, init })
    if (!url.endsWith('/optimize')) return Promise.resolve({ ok: true, status: 200, json: async () => ({}) })
    return new Promise((resolve, reject) => {
      finish = { resolve, reject, init }
      init.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })), { once: true })
    })
  }
  byClass(view.tree, 'po-btn').props.onClick()
  await settle()
  view.rerender()
  check('busy: label is cancel', byClass(view.tree, 'po-btn').props['aria-label'], '取消')
  check('busy: aria-busy', byClass(view.tree, 'po-btn').props['aria-busy'], 'true')
  check('busy: status', textOf(byClass(view.tree, 'po-status')), '优化中…')

  byClass(view.tree, 'po-btn').props.onClick() // cancel
  await settle()
  view.rerender()
  check('cancel aborts the request', finish.init.signal.aborted, true)
  check('cancel returns to idle', byClass(view.tree, 'po-btn').props['aria-label'], '优化提示词')
  check('cancel posts to the cancel route', requests.some((r) => r.url.endsWith('/cancel')), true)
  view.unmount()
  globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => nextResponse.body })
}

// --- 7. double click -------------------------------------------------------
{
  requests.length = 0
  globalThis.fetch = (url, init) => {
    requests.push({ url, init })
    return new Promise(() => {})
  }
  const view = harness('连点两次')
  const button = byClass(view.tree, 'po-btn')
  button.props.onClick()
  button.props.onClick() // same tick: state has not flushed yet
  await settle()
  view.rerender()
  check('double click issues one request', requests.filter((r) => r.url.endsWith('/optimize')).length, 1)
  view.unmount()
  globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => nextResponse.body })
}

// --- 8. focus behaviour ----------------------------------------------------
{
  const view = harness('有草稿')
  const button = byClass(view.tree, 'po-btn')
  // mouse focus: no text should appear
  button.props.onFocus({ currentTarget: { matches: () => false } })
  view.rerender()
  check('mouse focus shows no text', textOf(byClass(view.tree, 'po-status')), '')
  // keyboard focus: the full label is surfaced
  button.props.onFocus({ currentTarget: { matches: () => true } })
  view.rerender()
  check('keyboard focus shows the label', textOf(byClass(view.tree, 'po-status')), '优化提示词')
  button.props.onBlur()
  view.rerender()
  check('blur clears the label', textOf(byClass(view.tree, 'po-status')), '')
  view.unmount()
}


// --- 9. done state: aria-label, dismiss ------------------------------------
{
  nextResponse = { ok: true, status: 200, body: { optimizedPrompt: '改写完成' } }
  const view = harness('要改写的草稿')
  byClass(view.tree, 'po-btn').props.onClick()
  await settle()
  view.rerender()
  check('done: aria-label', byClass(view.tree, 'po-btn').props['aria-label'], '还原')
  const dismiss = byClass(view.tree, 'po-close')
  dismiss.props.onClick()
  view.rerender()
  check('dismiss clears the status', byClass(view.tree, 'po-status'), null)
  check('dismiss returns to idle', byClass(view.tree, 'po-btn').props['aria-label'], '优化提示词')
  view.unmount()
}

// --- 10. unmount aborts the in-flight request ------------------------------
{
  let signal
  globalThis.fetch = (url, init) => new Promise((resolve, reject) => {
    if (!url.endsWith('/optimize')) return resolve({ ok: true, status: 200, json: async () => ({}) })
    signal = init.signal
    init.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })), { once: true })
  })
  const view = harness('离开页面')
  byClass(view.tree, 'po-btn').props.onClick()
  await settle()
  view.unmount()
  check('unmount aborts the request', signal.aborted, true)
  globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => nextResponse.body })
}

// --- 11. hint outranks the keyboard focus label ---------------------------
{
  const view = harness('')
  const button = byClass(view.tree, 'po-btn')
  button.props.onFocus({ currentTarget: { matches: () => true } })
  view.rerender()
  check('focus label without hint', textOf(byClass(view.tree, 'po-status')), '优化提示词')
  byClass(view.tree, 'po-btn').props.onClick()
  view.rerender()
  check('hint outranks focus label', textOf(byClass(view.tree, 'po-status')), '先输入内容再优化')
  fireTimers()
  view.rerender()
  check('after the hint, focus label returns', textOf(byClass(view.tree, 'po-status')), '优化提示词')
  view.unmount()
}



// --- 13. the draft changed while the rewrite ran --------------------------
{
  let release
  let optimizeCalls = 0
  globalThis.fetch = (url, init) => new Promise((resolve) => {
    if (!url.endsWith('/optimize')) return resolve({ ok: true, status: 200, json: async () => ({}) })
    optimizeCalls += 1
    release = () => resolve({ ok: true, status: 200, json: async () => ({ optimizedPrompt: '旧草稿的改写' }) })
  })
  const view = harness('原始草稿')
  byClass(view.tree, 'po-btn').props.onClick()
  await settle()
  view.rerender()
  view.setDraft('原始草稿 + 我补了一句')
  release()
  await settle()
  view.rerender()
  check('edited during request: no overwrite', view.input.draft, '原始草稿 + 我补了一句')
  check('edited during request: nothing written', view.writes, [])
  check('edited during request: explains why', textOf(byClass(view.tree, 'po-status')), '草稿已变化，未覆盖改写结果')
  view.unmount()
  globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => nextResponse.body })
}

// --- 14. the draft was cleared while the rewrite ran ----------------------
{
  let release
  globalThis.fetch = (url) => new Promise((resolve) => {
    if (!url.endsWith('/optimize')) return resolve({ ok: true, status: 200, json: async () => ({}) })
    release = () => resolve({ ok: true, status: 200, json: async () => ({ optimizedPrompt: '别处写入' }) })
  })
  const view = harness('稍后清空')
  byClass(view.tree, 'po-btn').props.onClick()
  await settle()
  view.rerender()
  view.setDraft('')
  release()
  await settle()
  view.rerender()
  check('cleared during request: stays empty', view.input.draft, '')
  check('cleared during request: nothing written', view.writes, [])
  check('cleared during request: explains why', textOf(byClass(view.tree, 'po-status')), '草稿已变化，未覆盖改写结果')
  view.unmount()
  globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => nextResponse.body })
}


// --- 15. module reload keeps registrations disposable ---------------------
{
  const locale = makeLocale()
  const first = loadClient(createReact(), locale)
  check('dictionaries registered', locale.registered.has('prompt-optimize'), true)
  for (const cleanup of (first.cleanups ?? []).splice(0).reverse()) cleanup()
  check('dictionaries released on unload', locale.registered.has('prompt-optimize'), false)

  let error = null
  try {
    loadClient(createReact(), locale)
  } catch (cause) {
    error = cause.message
  }
  check('re-apply after unload does not throw', error, null)
}


// --- 16. a stale namespace from an older generation must not kill the slot --
{
  const locale = makeLocale()
  loadClient(createReact(), locale) // older generation still owns the namespace
  let error = null
  let second = null
  try {
    second = loadClient(createReact(), locale)
  } catch (cause) {
    error = cause.message
  }
  check('duplicate namespace does not throw', error, null)
  check('slot registers despite the stale namespace', second?.slot?.options?.name, 'conversation.input.right')
}


// --- 17. host whitespace normalization keeps the restore offer aligned ------
{
  let release
  globalThis.fetch = (url) => new Promise((resolve) => {
    if (!url.endsWith('/optimize')) return resolve({ ok: true, status: 200, json: async () => ({}) })
    release = () => resolve({ ok: true, status: 200, json: async () => ({ optimizedPrompt: '第一段\n第二段' }) })
  })
  const view = harness('原始')
  byClass(view.tree, 'po-btn').props.onClick()
  await settle()
  view.rerender()
  release()
  await settle()
  view.rerender()
  // The host reflows the paragraphs it received: a trailing newline appears
  // after the write, which is not a user edit.
  view.setDraft('第一段\n第二段\n')
  view.rerender()
  check('normalized draft still shows restore', byClass(view.tree, 'po-btn').props['aria-label'], '还原')
  view.setDraft('第一段\n第二段\n我补的第三段')
  view.rerender()
  check('real edit retires restore after normalization', byClass(view.tree, 'po-btn').props['aria-label'], '优化提示词')
  view.unmount()
  globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => nextResponse.body })
}

console.log(failures === 0 ? '\nAll client checks passed.' : `\n${failures} client check(s) failed.`)
process.exit(failures === 0 ? 0 : 1)
