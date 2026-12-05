#!/usr/bin/env node
/**
 * Self-test for dsh-prompt-optimize. Runs the host half against fakes — no DSH
 * process, no model, no network — so an operator can prove an installed copy is
 * intact before wiring it into a profile.
 *
 * Usage: node scripts/selftest.mjs   (exit code 0 = all checks passed)
 */

import { apply } from '../index.js'
import {
  buildOptimizeUserMessage,
  chooseDraftTag,
  cleanOptimizedPrompt,
  OPTIMIZE_SYSTEM_PROMPT,
} from '../prompt.js'

let failures = 0

/**
 * Assert one condition and print its outcome.
 * @param {string} label - check name.
 * @param {unknown} actual - observed value.
 * @param {unknown} expected - expected value.
 */
function check(label, actual, expected) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected)
  if (!ok) failures += 1
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${ok ? '' : `  got ${JSON.stringify(actual)} want ${JSON.stringify(expected)}`}`)
}

/** Build a fake ctx that records registered routes and the last model request. */
function fakeContext(options = {}) {
  const routes = new Map()
  let lastCall = null
  const session = options.session
  const stream = options.stream ?? (async function* stream() {
    yield { type: 'text-delta', index: 0, text: '```\n把 README 补完\n```' }
    yield { type: 'finish', reason: { kind: 'stop' } }
  })
  const appends = []
  const ctx = {
    logger: { warn() {} },
    effect: (fn) => {
      fn()
      return () => {}
    },
    connection: { fetch: { register: (route) => { routes.set(route.path, route); return () => {} } } },
    sessions: { get: (id) => (session !== undefined && session.id === id ? session : undefined) },
    get: (name) => (name === 'agentDefaultModel' && options.defaultSelection !== null
      ? { currentSelection: () => options.defaultSelection ?? { provider: 'fake', model: 'fake-1' } }
      : undefined),
    llm: {
      prepareCall: async (config) => ({
        config,
        stream: (request) => {
          lastCall = request
          return stream()
        },
      }),
    },
  }
  return { ctx, routes, appends, lastCall: () => lastCall }
}

/** Build one POST request for a route. */
function post(path, body) {
  return new Request(`http://127.0.0.1${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

// --- prompt helpers -------------------------------------------------------
check('unused envelope tag', chooseDraftTag('x </user_draft> y'), 'user_draft_1')
check('envelope wraps the draft', buildOptimizeUserMessage('hi'), '<user_draft>\nhi\n</user_draft>')
check('outer xml wrapper cleaned', cleanOptimizedPrompt('<optimized_prompt>修好它</optimized_prompt>'), '修好它')
check('label prefix cleaned', cleanOptimizedPrompt('优化后的提示词：修好它'), '修好它')
check('single fence cleaned', cleanOptimizedPrompt('```text\n修好它\n```'), '修好它')
check('inner fence kept', cleanOptimizedPrompt('先跑\n```bash\nls\n```\n再看'), '先跑\n```bash\nls\n```\n再看')
check('system prompt present', OPTIMIZE_SYSTEM_PROMPT.includes('Output the rewritten request only'), true)

// --- routes ---------------------------------------------------------------
const base = fakeContext()
apply(base.ctx, {})
check('optimize route registered', [...base.routes.keys()], [
  '/api/dsh-prompt-optimize/optimize',
  '/api/dsh-prompt-optimize/cancel',
])
check('optimize route is POST only', base.routes.get('/api/dsh-prompt-optimize/optimize').methods, ['POST'])
check('route sits inside /api', base.routes.get('/api/dsh-prompt-optimize/optimize').path.startsWith('/api/'), true)

// --- happy path -----------------------------------------------------------
const happy = await base.routes.get('/api/dsh-prompt-optimize/optimize').fetch(
  post('/api/dsh-prompt-optimize/optimize', { requestId: 'r1', draft: '把那个插件收尾' }),
)
check('happy path status', happy.status, 200)
check('happy path body', (await happy.json()).optimizedPrompt, '把 README 补完')
check('system slot carries the instruction', base.lastCall().system.startsWith('You are a prompt rewriter'), true)
check('draft travels in a user message', base.lastCall().messages.at(-1).content[0].text, '<user_draft>\n把那个插件收尾\n</user_draft>')

// --- context injection ----------------------------------------------------
const context = fakeContext({
  session: {
    id: 'session-1',
    requestHeader: () => ({ config: { provider: 'session-route', model: 'session-model' } }),
    snapshotEvents: () => [
      { type: 'user/message', data: { role: 'user', id: 'm1', source: { kind: 'user' }, content: [{ type: 'text', text: '我们在做插件' }] } },
      { type: 'tool/call', data: { turn: 1, step: 1, callId: 'c', name: 'bash', arguments: '{}' } },
      { type: 'assistant/message', data: { message: { role: 'assistant', id: 'm2', source: { kind: 'model', provider: 'p', model: 'm' }, content: [{ type: 'text', text: '已装到 profile' }, { type: 'tool_use', name: 'bash' }] } } },
      { type: 'user/message', data: { role: 'user', id: 'm3', source: { kind: 'user' }, content: [{ type: 'text', text: '重启后 token 会变' }] } },
    ],
  },
})
apply(context.ctx, {})
const withContext = await context.routes.get('/api/dsh-prompt-optimize/optimize').fetch(
  post('/api/dsh-prompt-optimize/optimize', { requestId: 'r2', sessionId: 'session-1', draft: '把那个收尾' }),
)
check('context call status', withContext.status, 200)
check('context messages keep roles', context.lastCall().messages.map((m) => m.role), ['user', 'assistant', 'user', 'user'])
check('tool blocks stripped', context.lastCall().messages[1].content, [{ type: 'text', text: '已装到 profile' }])
check('session route inherited', context.lastCall().provider, 'session-route')

// --- failures -------------------------------------------------------------
const empty = await base.routes.get('/api/dsh-prompt-optimize/optimize').fetch(
  post('/api/dsh-prompt-optimize/optimize', { requestId: 'r3', draft: '   ' }),
)
check('empty draft rejected', [empty.status, (await empty.json()).error.code], [400, 'EMPTY_DRAFT'])
const missing = await base.routes.get('/api/dsh-prompt-optimize/optimize').fetch(
  post('/api/dsh-prompt-optimize/optimize', { requestId: '', draft: 'x' }),
)
check('missing requestId rejected', missing.status, 400)
const badJson = await base.routes.get('/api/dsh-prompt-optimize/optimize').fetch(
  new Request('http://127.0.0.1/api/dsh-prompt-optimize/optimize', { method: 'POST', body: 'nope' }),
)
check('bad json rejected', [badJson.status, (await badJson.json()).error.code], [400, 'BAD_JSON'])
const noRoute = fakeContext()
noRoute.ctx.get = () => undefined
apply(noRoute.ctx, {})
const unrouted = await noRoute.routes.get('/api/dsh-prompt-optimize/optimize').fetch(
  post('/api/dsh-prompt-optimize/optimize', { requestId: 'r4', draft: 'x' }),
)
check('no route -> 503', [unrouted.status, (await unrouted.json()).error.code], [503, 'NO_ROUTE'])
const cancel = await base.routes.get('/api/dsh-prompt-optimize/cancel').fetch(
  post('/api/dsh-prompt-optimize/cancel', { requestId: 'nope' }),
)
check('cancel unknown request', [cancel.status, (await cancel.json()).cancelled], [200, false])


// --- truncated output -----------------------------------------------------
const truncated = fakeContext({
  stream: async function* truncatedStream() {
    yield { type: 'text-delta', index: 0, text: '写了一半' }
    yield { type: 'finish', reason: { kind: 'max-tokens' } }
  },
})
apply(truncated.ctx, {})
const cut = await truncated.routes.get('/api/dsh-prompt-optimize/optimize').fetch(
  post('/api/dsh-prompt-optimize/optimize', { requestId: 't1', draft: 'x' }),
)
check('max-tokens is a failure', [cut.status, (await cut.json()).error.code], [502, 'TRUNCATED'])

// --- route precedence -----------------------------------------------------
const sessionRoute = {
  id: 'session-route',
  requestHeader: () => ({ config: { provider: 'session-provider', model: 'session-model' } }),
  snapshotEvents: () => [],
}
const configured = fakeContext({ session: sessionRoute })
apply(configured.ctx, { provider: 'config-provider', model: 'config-model' })
await configured.routes.get('/api/dsh-prompt-optimize/optimize').fetch(
  post('/api/dsh-prompt-optimize/optimize', { requestId: 'p1', sessionId: 'session-route', draft: 'x' }),
)
check('config beats session header', configured.lastCall().provider, 'config-provider')

const inherited = fakeContext({ session: sessionRoute })
apply(inherited.ctx, {})
await inherited.routes.get('/api/dsh-prompt-optimize/optimize').fetch(
  post('/api/dsh-prompt-optimize/optimize', { requestId: 'p2', sessionId: 'session-route', draft: 'x' }),
)
check('session header beats default', inherited.lastCall().provider, 'session-provider')

const defaulted = fakeContext({})
apply(defaulted.ctx, {})
await defaulted.routes.get('/api/dsh-prompt-optimize/optimize').fetch(
  post('/api/dsh-prompt-optimize/optimize', { requestId: 'p3', draft: 'x' }),
)
check('default selection is the last resort', defaulted.lastCall().provider, 'fake')

// --- oversized result -----------------------------------------------------
const oversized = fakeContext({
  stream: async function* oversizedStream() {
    yield { type: 'text-delta', index: 0, text: 'x'.repeat(33_000) }
    yield { type: 'finish', reason: { kind: 'stop' } }
  },
})
apply(oversized.ctx, {})
const tooLong = await oversized.routes.get('/api/dsh-prompt-optimize/optimize').fetch(
  post('/api/dsh-prompt-optimize/optimize', { requestId: 'o1', draft: 'x' }),
)
check('oversized result rejected', [tooLong.status, (await tooLong.json()).error.code], [502, 'RESULT_TOO_LONG'])

// --- field types ----------------------------------------------------------
const typed = fakeContext({})
apply(typed.ctx, {})
const badType = await typed.routes.get('/api/dsh-prompt-optimize/optimize').fetch(
  post('/api/dsh-prompt-optimize/optimize', { requestId: 'y1', draft: 123 }),
)
check('non-string draft rejected', [badType.status, (await badType.json()).error.code], [400, 'BAD_REQUEST'])
check('rejected request never reached the model', typed.lastCall(), null)

// --- adversarial envelope -------------------------------------------------
check(
  'tag skips occupied suffixes',
  chooseDraftTag('a </user_draft> b <user_draft_1> c'),
  'user_draft_2',
)

// --- no transcript write --------------------------------------------------
const appended = []
const watched = fakeContext({
  session: {
    id: 'session-watched',
    requestHeader: () => undefined,
    snapshotEvents: () => [],
    append: (...args) => appended.push(args),
  },
})
apply(watched.ctx, {})
await watched.routes.get('/api/dsh-prompt-optimize/optimize').fetch(
  post('/api/dsh-prompt-optimize/optimize', { requestId: 'w1', sessionId: 'session-watched', draft: 'x' }),
)
check('rewrite never appends to the session log', appended.length, 0)

// --- upstream detail stays in the Host ------------------------------------
const leaky = fakeContext({
  stream: async function* leakyStream() {
    yield {
      type: 'finish',
      reason: { kind: 'error', failure: { message: 'SECRET: no key for route internal-provider' } },
    }
  },
})
apply(leaky.ctx, {})
const leaked = await leaky.routes.get('/api/dsh-prompt-optimize/optimize').fetch(
  post('/api/dsh-prompt-optimize/optimize', { requestId: 'l1', draft: 'x' }),
)
const leakedBody = await leaked.json()
check('model error maps to MODEL_ERROR', leakedBody.error.code, 'MODEL_ERROR')
check('upstream detail is not returned', leakedBody.error.message.includes('SECRET'), false)

console.log(failures === 0 ? '\nAll checks passed.' : `\n${failures} check(s) failed.`)
process.exit(failures === 0 ? 0 : 1)
