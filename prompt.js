/**
 * The rewriting brain: the instruction, the draft envelope, and the output
 * cleaner. The wording here is original to this package; the approach was
 * informed by composer-side prompt rewriters that wrap the draft in an XML
 * envelope so user text cannot close it early.
 */

/** Longest draft the service accepts, in UTF-16 characters. */
export const MAX_DRAFT_CHARS = 32_000

/** Longest rewritten prompt the service returns, in UTF-16 characters. */
export const MAX_RESULT_CHARS = 32_000

/**
 * Fixed instruction for the rewrite call. It lives in the request's system
 * slot, so the provider's prefix cache still hits across clicks.
 */
export const OPTIMIZE_SYSTEM_PROMPT = `You are a prompt rewriter. You receive one draft request from a user, plus recent conversation excerpts when they are supplied.

Return a single rewritten request that an AI agent can act on without asking follow-up questions.

Rules:
1. Output the rewritten request only. Do not perform, answer, or discuss the draft itself.
2. You have no tools. Do not claim to have inspected, run, searched, or edited anything.
3. Use the supplied conversation excerpts only to replace vague references (files, symbols, error text, earlier decisions) with what they point to.
4. Keep the author's intent and scope. Add no requirements they did not ask for, and no filler.
5. Write in the author's language.
6. Match the structure to the job: one direct instruction for a simple request; for a compound one, state the goal, the constraints and context that matter, and the result or verification expected.
7. Copy @mentions, file paths, symbol names, error strings, and code fragments verbatim.
8. No preamble, no commentary, no quotation marks around the whole answer, and no markdown fence around the whole answer.`

/**
 * Pick a wrapper tag name that the draft does not already contain, so a
 * closing tag inside user text cannot end the envelope early.
 * @param {string} draft - user text.
 * @returns {string} an unused tag name.
 */
export function chooseDraftTag(draft) {
  let tag = 'user_draft'
  for (let suffix = 1; draft.includes(`<${tag}>`) || draft.includes(`</${tag}>`); suffix += 1) {
    tag = `user_draft_${suffix}`
  }
  return tag
}

/**
 * Envelope the draft as one user message.
 * @param {string} draft - the trimmed draft.
 * @returns {string} user-message text.
 */
export function buildOptimizeUserMessage(draft) {
  const tag = chooseDraftTag(draft)
  return `<${tag}>\n${draft}\n</${tag}>`
}

/** Unwrap one outer element, but only when the same tag appears once. */
function unwrapOuterTag(text) {
  const match = text.match(/^<([a-z_]+)>([\s\S]*)<\/\1>$/i)
  if (match === null) return text
  const [, tag, inner] = match
  if (inner.toLowerCase().includes(`</${tag.toLowerCase()}>`)) return text
  return inner.trim()
}

/** Drop one leading label such as "优化的提示词：" that a model may add. */
function dropLeadingLabel(text) {
  const labels = [
    'optimized prompt', 'rewritten prompt', 'improved prompt', 'revised prompt',
    '优化后的提示词', '優化後的提示詞', '改进后的提示词', '改進後的提示詞',
    '最適化されたプロンプト', '최적화된 프롬프트',
  ]
  const pattern = new RegExp(`^\\s*(?:${labels.map((label) => label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})\\s*[:：]\\s*`, 'i')
  return text.replace(pattern, '').trim()
}

/** Drop one fence that wraps the entire answer and contains no other fence. */
function dropOuterFence(text) {
  const match = text.match(/^```[a-zA-Z0-9_-]*\r?\n([\s\S]*?)\r?\n```$/)
  if (match === null || match[1].includes('```')) return text
  return match[1].trim()
}

/**
 * Strip wrappers or meta labels a model occasionally adds around the rewrite,
 * while leaving internal code blocks intact.
 * @param {string} raw - raw model text.
 * @returns {string} the cleaned prompt, possibly empty.
 */
export function cleanOptimizedPrompt(raw) {
  let text = String(raw ?? '').trim()
  if (text === '') return ''
  text = dropLeadingLabel(unwrapOuterTag(text))
  text = dropOuterFence(text)
  return text
}
