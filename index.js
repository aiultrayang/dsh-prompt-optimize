/**
 * Host half of the prompt-optimize bundle.
 *
 * Two exact Fetch routes inside Connection's authentication fence, one rewrite
 * service behind them. The call goes straight through `ctx.llm` as a single
 * auxiliary model request: no agent, no tools, no transcript write, so the
 * session log stays exactly as the user left it.
 */

import {
  buildOptimizeUserMessage,
  cleanOptimizedPrompt,
  MAX_DRAFT_CHARS,
  MAX_RESULT_CHARS,
  OPTIMIZE_SYSTEM_PROMPT,
} from './prompt.js'

export const inject = ['llm', 'sessions', 'connection']

const DEFAULTS = {
  /** Explicit provider route; empty inherits the session's last request route. */
  provider: '',
  /** Explicit model id; empty inherits the session's last request route. */
  model: '',
  /** Output-token cap for one rewrite. */
  maxOutputTokens: 4096,
  /** End-to-end deadline for one rewrite. */
  timeoutMs: 120_000,
  /** Newest conversation messages handed to the rewriter as context. */
  contextMessages: 8,
  /** Character budget for that context. */
  maxContextChars: 6000,
}

/** Client-facing text per error code; upstream detail never leaves the Host. */
const ERROR_MESSAGES = {
  BAD_JSON: 'Request body is not valid JSON',
  BAD_REQUEST: 'requestId and draft are required',
  EMPTY_DRAFT: 'The draft is empty',
  DRAFT_TOO_LONG: 'The draft is too long',
  NO_ROUTE: 'No model route is available',
  TIMEOUT: 'The rewrite timed out',
  ABORTED: 'The rewrite was cancelled',
  TRUNCATED: 'The rewrite was truncated by the output limit',
  EMPTY_RESULT: 'The model returned no prompt text',
  RESULT_TOO_LONG: 'The rewrite is too long',
  MODEL_ERROR: 'The model call failed',
  BUSY: 'A prompt rewrite is already running in this session',
  INTERNAL: 'The rewrite failed',
}

/** Failure carrying the HTTP status and stable code the client shows. */
class OptimizeError extends Error {
  constructor(status, code, message) {
    super(message)
    this.status = status
    this.code = code
  }
}

/**
 * JSON response with the no-store cache rule the composer expects.
 * @param {number} status - HTTP status.
 * @param {unknown} body - JSON body.
 * @returns {Response} response.
 */
function json(status, body) {
  return Response.json(body, { status, headers: { 'cache-control': 'no-store' } })
}

/**
 * Text-only content blocks of one message.
 * @param {{ content?: unknown }} message - message-like value.
 * @returns {Array<{ type: 'text', text: string }>} text blocks.
 */
function textContent(message) {
  const content = Array.isArray(message?.content) ? message.content : []
  const blocks = []
  for (const block of content) {
    if (block?.type !== 'text') continue
    if (typeof block.text !== 'string' || block.text.trim() === '') continue
    blocks.push({ type: 'text', text: block.text })
  }
  return blocks
}

/**
 * Newest conversation messages, scanned newest-first under a character budget.
 * @param {unknown} session - live session or undefined.
 * @param {number} maxMessages - message cap.
 * @param {number} maxChars - character cap.
 * @returns {Array<Record<string, unknown>>} request messages in log order.
 */
function collectContext(session, maxMessages, maxChars) {
  if (session === undefined || session === null) return []
  let events
  try {
    events = session.snapshotEvents()
  } catch {
    return []
  }
  const picked = []
  let chars = 0
  for (let index = events.length - 1; index >= 0 && picked.length < maxMessages; index -= 1) {
    const event = events[index]
    let message
    if (event?.type === 'user/message') message = event.data
    else if (event?.type === 'assistant/message') message = event.data?.message
    else continue
    if (message?.role !== 'user' && message?.role !== 'assistant') continue
    const content = textContent(message)
    if (content.length === 0) continue
    const length = content.reduce((total, block) => total + block.text.length, 0)
    if (picked.length > 0 && chars + length > maxChars) break
    chars += length
    picked.push({ ...message, content })
  }
  picked.reverse()
  while (picked.length > 0 && picked[0].role !== 'user') picked.shift()
  return picked
}

/**
 * The route for one rewrite: explicit config, else the session's last request
 * header, else the deployment default selection.
 * @param {import('@deepseek-ai/cordis').Context} ctx - plugin context.
 * @param {{ provider: string, model: string }} config - resolved config.
 * @param {unknown} session - live session or undefined.
 * @returns {{ provider: string, model: string }} route.
 */
function resolveRoute(ctx, config, session) {
  if (config.provider !== '' && config.model !== '') {
    return { provider: config.provider, model: config.model }
  }
  try {
    const callConfig = session?.requestHeader?.()?.config
    if (typeof callConfig?.provider === 'string' && typeof callConfig?.model === 'string') {
      return { provider: callConfig.provider, model: callConfig.model }
    }
  } catch {
    /* fall through to the deployment default */
  }
  try {
    const selection = ctx.get('agentDefaultModel')?.currentSelection?.()
    if (typeof selection?.provider === 'string' && typeof selection?.model === 'string') {
      return { provider: selection.provider, model: selection.model }
    }
  } catch {
    /* no default-model service in this composition */
  }
  throw new OptimizeError(503, 'NO_ROUTE', 'No model route is available to rewrite the prompt')
}

/**
 * Look up one live session, treating every failure as "no context".
 * @param {import('@deepseek-ai/cordis').Context} ctx - plugin context.
 * @param {string | undefined} sessionId - session identity from the client.
 * @returns {unknown} the session or undefined.
 */
function safeSession(ctx, sessionId) {
  if (typeof sessionId !== 'string' || sessionId === '') return undefined
  try {
    return ctx.sessions.get(sessionId)
  } catch {
    return undefined
  }
}

/**
 * One rewriting call: prepare the route, stream it, and return the cleaned text.
 * @param {import('@deepseek-ai/cordis').Context} ctx - plugin context.
 * @param {typeof DEFAULTS} config - resolved config.
 * @param {{ sessionId?: string, draft: string, signal: AbortSignal }} input - call input.
 * @returns {Promise<string>} the rewritten prompt.
 */
async function rewrite(ctx, config, input) {
  const draft = input.draft.trim()
  if (draft === '') throw new OptimizeError(400, 'EMPTY_DRAFT', 'The draft is empty')
  if (draft.length > MAX_DRAFT_CHARS) {
    throw new OptimizeError(400, 'DRAFT_TOO_LONG', `The draft exceeds ${MAX_DRAFT_CHARS} characters`)
  }

  const session = safeSession(ctx, input.sessionId)
  const route = resolveRoute(ctx, config, session)
  const messages = [
    ...collectContext(session, config.contextMessages, config.maxContextChars),
    { role: 'user', content: [{ type: 'text', text: buildOptimizeUserMessage(draft) }] },
  ]

  const controller = new AbortController()
  let timedOut = false
  const forward = () => controller.abort(input.signal.reason)
  input.signal.addEventListener('abort', forward, { once: true })
  const timer = setTimeout(() => {
    timedOut = true
    controller.abort()
  }, config.timeoutMs)

  try {
    const prepared = await ctx.llm.prepareCall(
      { provider: route.provider, model: route.model, maxTokens: config.maxOutputTokens },
      controller.signal,
    )
    let deltas = ''
    const settledBlocks = []
    const options = {
      ...prepared.config,
      messages,
      system: OPTIMIZE_SYSTEM_PROMPT,
      ...(session === undefined ? {} : { sessionId: session.id }),
      signal: controller.signal,
    }
    for await (const chunk of prepared.stream(options)) {
      if (chunk.type === 'text-delta') deltas += chunk.text
      else if (chunk.type === 'block-end' && chunk.block?.type === 'text') settledBlocks.push(chunk.block.text)
      else if (chunk.type === 'finish') {
        const kind = chunk.reason?.kind
        if (kind === 'error') {
          throw new OptimizeError(502, 'MODEL_ERROR', chunk.reason.failure?.message ?? 'The model call failed')
        }
        if (kind === 'aborted') throw new OptimizeError(499, 'ABORTED', 'The rewrite was aborted')
        if (kind === 'max-tokens') {
          throw new OptimizeError(502, 'TRUNCATED', `The rewrite stopped at the ${config.maxOutputTokens}-token output cap`)
        }
      }
    }
    const raw = deltas !== '' ? deltas : settledBlocks.join('')
    const optimizedPrompt = cleanOptimizedPrompt(raw)
    if (optimizedPrompt === '') throw new OptimizeError(502, 'EMPTY_RESULT', 'The model returned no prompt text')
    if (optimizedPrompt.length > MAX_RESULT_CHARS) {
      throw new OptimizeError(502, 'RESULT_TOO_LONG', `The rewrite exceeds ${MAX_RESULT_CHARS} characters`)
    }
    return optimizedPrompt
  } catch (error) {
    if (timedOut) throw new OptimizeError(504, 'TIMEOUT', 'The rewrite timed out')
    if (controller.signal.aborted && !(error instanceof OptimizeError)) {
      throw new OptimizeError(499, 'ABORTED', 'The rewrite was cancelled')
    }
    throw error
  } finally {
    clearTimeout(timer)
    input.signal.removeEventListener('abort', forward)
  }
}

/**
 * Register the rewriting service and its two authenticated routes.
 * @param {import('@deepseek-ai/cordis').Context} ctx - plugin context.
 * @param {Partial<typeof DEFAULTS>} [config] - row configuration.
 */
export function apply(ctx, config = {}) {
  const settings = { ...DEFAULTS, ...config }
  /** One in-flight rewrite per session, keyed like the cc-haha original. */
  const pending = new Map()
  const keyOf = (sessionId) => (typeof sessionId === 'string' && sessionId !== '' ? sessionId : 'global')

  // Upstream messages can name provider routes, environment variables, or
  // request internals: keep them in the Host log and return the stable text.
  const fail = (error) => {
    const status = error instanceof OptimizeError ? error.status : 500
    const code = error instanceof OptimizeError ? error.code : 'INTERNAL'
    if (status !== 499) ctx.logger?.warn?.(`prompt-optimize: ${code}: ${error?.message ?? error}`)
    return json(status, { error: { code, message: ERROR_MESSAGES[code] ?? ERROR_MESSAGES.INTERNAL } })
  }

  const handleOptimize = async (request) => {
    let body
    try {
      body = await request.json()
    } catch {
      return json(400, { error: { code: 'BAD_JSON', message: ERROR_MESSAGES.BAD_JSON } })
    }
    const requestId = typeof body?.requestId === 'string' ? body.requestId : ''
    const draft = typeof body?.draft === 'string' ? body.draft : ''
    const sessionId = typeof body?.sessionId === 'string' ? body.sessionId : undefined
    if (requestId === '' || draft === '') {
      return json(400, { error: { code: 'BAD_REQUEST', message: ERROR_MESSAGES.BAD_REQUEST } })
    }

    const key = keyOf(sessionId)
    if (pending.has(key)) {
      return json(409, { error: { code: 'BUSY', message: ERROR_MESSAGES.BUSY } })
    }
    const entry = { requestId, controller: new AbortController() }
    pending.set(key, entry)
    const onAbort = () => entry.controller.abort()
    request.signal.addEventListener('abort', onAbort, { once: true })
    try {
      const optimizedPrompt = await rewrite(ctx, settings, {
        sessionId,
        draft,
        signal: entry.controller.signal,
      })
      return json(200, { requestId, optimizedPrompt })
    } catch (error) {
      return fail(error)
    } finally {
      request.signal.removeEventListener('abort', onAbort)
      if (pending.get(key) === entry) pending.delete(key)
    }
  }

  const handleCancel = async (request) => {
    let body
    try {
      body = await request.json()
    } catch {
      return json(400, { error: { code: 'BAD_JSON', message: ERROR_MESSAGES.BAD_JSON } })
    }
    const requestId = typeof body?.requestId === 'string' ? body.requestId : ''
    const sessionId = typeof body?.sessionId === 'string' ? body.sessionId : undefined
    const entry = pending.get(keyOf(sessionId))
    const cancelled = entry !== undefined && entry.requestId === requestId
    if (cancelled) entry.controller.abort()
    return json(200, { requestId, cancelled })
  }

  ctx.effect(() => {
    const disposers = [
      ctx.connection.fetch.register({
        path: '/api/dsh-prompt-optimize/optimize',
        methods: ['POST'],
        requestBody: 'buffered',
        fetch: handleOptimize,
      }),
      ctx.connection.fetch.register({
        path: '/api/dsh-prompt-optimize/cancel',
        methods: ['POST'],
        requestBody: 'buffered',
        fetch: handleCancel,
      }),
    ]
    return () => {
      for (const dispose of disposers) void dispose()
    }
  }, 'prompt-optimize: authenticated routes')
}
