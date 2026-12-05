# dsh-prompt-optimize

[简体中文](README.md) | English

Composer prompt optimizer for **DeepSeek Harness (DSH)**: one button in the composer's trailing control row (left of the model seat and the send action) rewrites the current draft into a clearer, directly executable instruction, using this session as context, and writes the result back into the composer.

- No build step, no install scripts, no native dependencies, no local paths: copy the directory (or the `npm pack` tarball) to any machine with DSH.
- Works on **DSH Web** and **DSH Desktop** from the same files — the extension points it uses are carrier-neutral.
- Requires DSH **>= 0.2.1-rc.4** (`engines.dsh`; verified on 0.2.1-rc.4 and 0.2.2-rc.5). On an older build, grant the exact-version exemption: `dsh plugin --profile web allow-version dsh-prompt-optimize@1.0.1 --dsh-version <yours> --accept-risk`.

Install from GitHub in one command (DSH `>= 0.2.1-rc.4`, `git` and network required):

```bash
dsh plugin --profile web add github:aiultrayang/dsh-prompt-optimize
```

A CLI install edits the profile, so **restart DSH Web** once and refresh the page. Installing from **Plugins → Add plugin** in the running app needs only a page refresh. Desktop: use **Plugins → Add plugin** with the same `github:...` value (the CLI refuses the `desktop` profile).

More options and troubleshooting: [`INSTALL.md`](INSTALL.md) (Chinese) · 中文详情: [`docs/DETAIL.zh.md`](docs/DETAIL.zh.md) · License: MIT, see [`LICENSE`](LICENSE) and credits in [`LICENSING.md`](LICENSING.md).

## What it delivers

| Surface | Entry |
|---|---|
| Host (`index.js`, `prompt.js`) | `POST /api/dsh-prompt-optimize/optimize` (`{requestId, sessionId?, draft}`) and `POST /api/dsh-prompt-optimize/cancel` (`{requestId, sessionId?}`), registered on `ctx.connection.fetch`; one auxiliary `ctx.llm` stream per rewrite — no agent, no tools, no transcript write. Responses carry a stable per-code message; upstream failure text stays in the Host log |
| Client (`client.js`) | `conversation.input.right` entry (session-scoped list slot in the composer's trailing row); one always-visible button that changes role: a sparkle icon for 优化提示词 → 取消 → 还原 / 重试 (hover or focus shows the full label), muted with an inline reason when there is nothing to rewrite, plus a short live status, `×` dismiss, and localized error codes |
| Metadata (`locale/*.json`, `icon.svg`, `docs/*`) | Plugin Manager title/description/detail page in `en` and `zh` |

## Host interface contract

Everything the plugin touches is a public DSH surface; it imports no `@deepseek-ai/*` module, so it never binds to an internal build layout.

| Host API | Used for | Required shape |
|---|---|---|
| `ctx.connection.fetch.register({ path, methods, requestBody, fetch })` | Both routes, inside the authenticated `/api` fence | Paths must be absolute under `/api`; unauthenticated callers are refused by the carrier before the handler runs |
| `ctx.llm.prepareCall({ provider, model, maxTokens }, signal)` → `.stream({ ...config, messages, system, signal })` | The rewriting call | A single `RequestMessage[]` request with a `system` slot; stream chunks `text-delta` / `block-end` / `finish` |
| `ctx.sessions.get(id)` → `session.requestHeader()`, `session.snapshotEvents()` | Route inheritance and session context | `requestHeader()` returns the last `request/header` config; `snapshotEvents()` returns the immutable log |
| `ctx.get('agentDefaultModel')?.currentSelection()` | Fallback route on a fresh session | Optional service; absence only removes the fallback |
| `ctx.effect(fn, label)`, `ctx.logger` | Route lifetime and warnings | Standard Cordis plugin context |

| Client API | Used for |
|---|---|
| `ctx.slots.inject('conversation.input.right', …)` / `ctx.slots.register({ name, id, order, locale }, Component)` | The button row |
| Standard session props `useInput`, `inputActions`, `sessionId`, plus locale `t` | Draft read, `setDraft`, session routes, copy |
| `ctx.locale.register(ns, { zh, en })` | UI strings (falls back to English for other locales) |
| Raw `fetch('/api/dsh-prompt-optimize/…')` | Same-origin call on Web; the Desktop shell forwards the same `/api` path over its IPC fetch bridge |

Version notes: the plugin needs the Connection exact-Fetch registry, the `conversation.input.right` slot with `useInput`/`inputActions` standard props, and `GenerateOptions.system`. All three exist in **0.2.1-rc.4 and 0.2.2-rc.5**, both exercised by this build; `engines.dsh` tells a registry installer which hosts this build targets.

## Web vs Desktop

Same files, same slot, same routes — no per-surface code path. Differences are operational only:

| | Web (`dsh web`) | Desktop (Electron) |
|---|---|---|
| Profile | `~/.dsh/profiles/web` | `~/.dsh/profiles/desktop` |
| Install | Plugins → Add plugin, or `dsh plugin --profile web add <spec>` (also registers the bundle) | Desktop app only: Plugins → Add plugin; the CLI refuses the `desktop` profile |
| Request path | HTTP `/api` with the browser session cookie | Desktop shell's IPC fetch bridge for the same `/api` path |
| Take effect | Refresh the page (Host code changes need a restart) | Restart the window / app |
| Verified | ✅ end to end on Web (maintainer) | ✅ working on a real Desktop install (maintainer-reported); the automated suites here still cannot run Electron |

## Configuration

Set on the plugin row (`config`), all optional:

| Field | Default | Meaning |
|---|---|---|
| `provider` / `model` | empty | Explicit route, used only as a pair; empty inherits the session route |
| `maxOutputTokens` | `4096` | Output cap for one rewrite |
| `timeoutMs` | `120000` | Deadline for one rewrite |
| `contextMessages` | `8` | Context messages prepended from the session |
| `maxContextChars` | `6000` | Context character budget |

## Security model

Both routes live behind DSH's browser-authentication fence: no session cookie → 401, foreign `Origin` → 403 (both verified against a running Host). DSH's browser authentication shares one owner principal, so anyone who can authenticate to a Host can already open any session in the GUI; context injection therefore does not widen that authority, and this plugin must not be deployed as a multi-tenant service. Response bodies carry a stable message per error code; upstream failure text stays in the Host log.

## Known limits

- Session context is read with `session.snapshotEvents()`, which DSH marks deprecated for new calls. It works on 0.2.2-rc.5; if a later release removes it, the read moves to `ctx.sessionProjections`.
- One owner principal per Host: there is no per-session access control to enforce.
- Context is text-only: no images, tool-call arguments, or reasoning text.
- A rewrite is applied only while the composer still holds the text that was sent. Editing or clearing the draft during the call keeps your text and reports "draft changed, rewrite not applied".
- The rewrite is a one-off call outside the session log, so it is not retained; send it from the composer to keep it.
- DSH Desktop is verified on a real desktop install by the maintainer; the automated suites in this repository cannot run Electron, so desktop coverage stays manual. `INSTALL.md` lists the checks.
- Visual rendering (icon weight, 28 px hit area, dark theme, status truncation, tooltip clipping, live-region announcements) is not covered by the automated suites; the client suite verifies the component tree and behavior only. Check it in a browser after installing.
- The restore offer is retired by comparing the composer text with the rewrite, ignoring line-ending and trailing-whitespace normalization. A host that reflows content in other ways would keep the offer longer than intended.

## Self-test

```bash
npm test                       # both suites (34 host + 61 client)
npm run selftest               # host half only
node scripts/client.test.mjs   # client half only
```

- `scripts/selftest.mjs` runs the host half against fakes (no DSH, no model, no network): route registration, envelope and cleaning rules, context assembly, route precedence, truncation, and every error path.
- `scripts/client.test.mjs` loads the shipped `client.js` with a stub module loader and a minimal React hook runtime, then drives the component through every reachable state: empty draft, blocked reasons, optimize, cancel, restore, edit-after-rewrite, error plus retry, double click, mouse versus keyboard focus, dismissal, and unmount during a request. No DOM, no browser.

## License

MIT — see [`LICENSE`](LICENSE). The rewriting approach was informed by [cc-haha](https://github.com/NanmiCoder/cc-haha)'s composer optimizer; this package contains none of its code or prompt text (see [`LICENSING.md`](LICENSING.md)).
