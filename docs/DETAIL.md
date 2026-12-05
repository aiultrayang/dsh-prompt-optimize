# Prompt optimizer

One icon button in the composer's trailing control row (left of the model seat and the send action) rewrites the current draft into a clearer, directly executable instruction, using this session as context, and writes the result back into the composer. It shows a sparkle glyph; hover, keyboard focus, or a screen reader reveals the full label.

## Usage

1. Type a draft in the composer (a line starting with `/` is a command and is not optimized).
2. Press **Optimize prompt** in the composer's trailing control row, left of the model seat.
3. The draft is replaced by the rewrite. The same button becomes **Restore**; it puts the original draft back and disappears as soon as you edit the rewritten text. `×` dismisses the row.
4. While a rewrite runs, the button becomes **Cancel**.

## How it works

- **One auxiliary call.** The rewrite is a single `ctx.llm` stream (`system` carries the fixed instruction, `user` carries the draft). No agent, no tools, no transcript write: the session log is unchanged by optimizing.
- **Session context.** The newest messages of the current session (8 by default, 6000 characters) are prepended, text blocks only, so "that one above" or "the error from earlier" resolves.
- **Route inheritance.** The plugin's `provider`/`model` config wins; otherwise the route of the session's last `request/header`; otherwise the deployment default (`agentDefaultModel`).
- **Prompt craft**: a dynamic envelope tag that user text cannot close early; rules that forbid acting on the draft; `@mentions`, paths, symbols, error text and code kept verbatim; the draft's language is preserved; the output cleaner drops an outer XML wrapper, a "优化后的提示词："-style label line, or one enclosing markdown fence. Original wording (see `LICENSING.md` for the cc-haha credit).
- **Concurrency and cancellation.** One rewrite per session (a second call gets `409 BUSY`); `Cancel` aborts the upstream call through its own route; the end-to-end deadline is 120 s.

## Placement

The entry registers in `conversation.input.right`: a session-scoped list slot in the composer's trailing row, left of the model seat and the submit action. `sessionId` arrives as a standard prop of that slot.

## Endpoints

`POST /api/dsh-prompt-optimize/optimize` (`{requestId, sessionId?, draft}`) and `POST /api/dsh-prompt-optimize/cancel` (`{requestId, sessionId?}`). Both are exact Fetch routes on Connection's `/api` channel, so they are behind the same browser-authentication fence as the rest of the GUI: unauthenticated requests get 401, Host/Origin failures 403.

## Configuration

Override these in the plugin row's `config`:

| Field | Default | Meaning |
|---|---|---|
| `provider` / `model` | empty | Used only as a pair; empty inherits the session route |
| `maxOutputTokens` | `4096` | Output cap for one rewrite |
| `timeoutMs` | `120000` | Deadline for one rewrite |
| `contextMessages` | `8` | Context messages prepended |
| `maxContextChars` | `6000` | Context character budget |

## Security model

The routes sit behind DSH's browser-authentication fence: no session cookie means 401, and a foreign `Origin` means 403 (both verified). DSH's browser authentication shares a single owner principal, so anyone who can authenticate to the Host can already open any session in the GUI; the plugin's session context therefore does not widen that authority, and it must not be deployed as a multi-tenant service. Responses carry a stable message per error code, while upstream failure text is kept in the Host log.

## Known limits

- Session context is read through `session.snapshotEvents()`, which DSH marks deprecated for new calls. It works on 0.2.1-rc.4 and 0.2.2-rc.5; a future release may remove it, at which point the read migrates to `ctx.sessionProjections`.
- The narrow hosting boundary above: one owner principal per Host, no per-session access control.
- Context reads text blocks only: no images, no tool-call arguments, no reasoning text.
- The rewrite is applied only while the composer still holds the text that was sent; editing or clearing it during the call keeps your text and reports "draft changed, rewrite not applied".
- The rewrite is a one-off model call outside the session history; send it from the composer to keep it.
- The restore action lives only while the composer still holds the rewritten text; it is client-side memory and disappears on reload or session switch.
