# dsh-prompt-optimize

简体中文 | [English](README.en.md)

**DeepSeek Harness（DSH）**的输入框提示词优化插件：在输入框尾部控制行（模型选择器左侧、发送按钮左侧）放一个按钮，把当前草稿结合本会话上下文改写成更清晰、可直接执行的指令，并回填到输入框。

- 无构建步骤、无安装脚本、无原生依赖、不依赖任何本地路径：把目录（或 `npm pack` 的 tgz）拷到装有 DSH 的机器即可。
- **DSH Web** 与 **DSH Desktop** 用同一份文件，所用的扩展点与载体无关。
- 要求 DSH **>= 0.2.1-rc.4**（`engines.dsh`；已在 0.2.1-rc.4 与 0.2.2-rc.5 上实测）。更低版本可用精确版本豁免：`dsh plugin --profile web allow-version dsh-prompt-optimize@1.0.1 --dsh-version <你的版本> --accept-risk`。

一条命令从 GitHub 安装（需要 DSH `>= 0.2.1-rc.4`、`git` 与网络）：

```bash
dsh plugin --profile web add github:aiultrayang/dsh-prompt-optimize
```

命令行安装只改 profile 配置，**重启 DSH Web** 后生效并刷新页面；在运行中的应用里用 **插件 → 添加插件** 安装则刷新页面即可。桌面端请在应用内 **插件 → 添加插件** 填同一个 `github:...` 值（CLI 不接受 `desktop` profile）。

更多安装方式与排障：[`INSTALL.md`](INSTALL.md) · English details: [`docs/DETAIL.md`](docs/DETAIL.md) · 许可：MIT，见 [`LICENSE`](LICENSE)，来源与致谢见 [`LICENSING.md`](LICENSING.md)。

## 交付内容

| 面 | 入口 |
|---|---|
| Host（`index.js`、`prompt.js`） | `POST /api/dsh-prompt-optimize/optimize`（`{requestId, sessionId?, draft}`）与 `POST /api/dsh-prompt-optimize/cancel`（`{requestId, sessionId?}`），注册在 `ctx.connection.fetch`；每次改写是一次辅助 `ctx.llm` 流式调用——不建 agent、不给工具、不写 transcript。响应体只回稳定文案，上游失败原文只留在 Host 日志 |
| Client（`client.js`） | `conversation.input.right` 条目（输入框尾部控制行的会话作用域列表 slot）；一个常驻按钮，角色随状态变化：空闲时为星芒图标「优化提示词」→「取消」→「还原 / 重试」（悬停或聚焦显示完整文案），没有可优化内容时置灰并就地给出原因，另有短状态行、`×` 关闭、错误码本地化 |
| 元数据（`locale/*.json`、`icon.svg`、`docs/*`） | 插件管理器的中英文标题/描述/详情页 |

## 宿主接口契约

插件只使用 DSH 的公开接口，**不 import 任何 `@deepseek-ai/*` 模块**，因此不绑定内部构建布局。

| 宿主 API | 用途 | 要求 |
|---|---|---|
| `ctx.connection.fetch.register({ path, methods, requestBody, fetch })` | 两个路由，位于认证闸门内 | 路径必须是 `/api` 下的绝对路径；未认证请求在进入 handler 前即被载体拒绝 |
| `ctx.llm.prepareCall({ provider, model, maxTokens }, signal)` → `.stream({ ...config, messages, system, signal })` | 改写调用 | 单次 `RequestMessage[]` 请求，指令放在 `system`；流式 chunk 为 `text-delta` / `block-end` / `finish` |
| `ctx.sessions.get(id)` → `session.requestHeader()`、`session.snapshotEvents()` | 路由继承与会话上下文 | `requestHeader()` 取最近一次请求配置；`snapshotEvents()` 取不可变日志 |
| `ctx.get('agentDefaultModel')?.currentSelection()` | 新会话的兜底路由 | 可选服务，缺失只少一层兜底 |
| `ctx.effect(fn, label)`、`ctx.logger` | 路由生命周期与告警 | 标准 Cordis 插件上下文 |

| 客户端 API | 用途 |
|---|---|
| `ctx.slots.inject('conversation.input.right', …)` / `ctx.slots.register({ name, id, order, locale }, Component)` | 按钮行 |
| 标准 session props：`useInput`、`inputActions`、`sessionId`，以及 locale 的 `t` | 读草稿、`setDraft`、会话路由、文案 |
| `ctx.locale.register(ns, { zh, en })` | 界面文案（其他语言回落到英文） |
| 裸 `fetch('/api/dsh-prompt-optimize/…')` | Web 端同源调用；桌面端由 shell 的 IPC fetch 桥转发同一 `/api` 路径 |

版本说明：插件依赖 Connection 的 exact Fetch 注册表、带 `useInput`/`inputActions` 标准 props 的 `conversation.input.right` slot、以及 `GenerateOptions.system`。三者在 **0.2.1-rc.4 与 0.2.2-rc.5** 均存在并已实测；`engines.dsh` 用于提示 registry 安装器目标宿主版本。

## 网页端与桌面端

同一份文件、同一个 slot、同一组路由，没有分端代码路径；差异只在运维层面：

| | 网页端（`dsh web`） | 桌面端（Electron） |
|---|---|---|
| profile | `~/.dsh/profiles/web` | `~/.dsh/profiles/desktop` |
| 安装 | 插件 → 添加插件，或 `dsh plugin --profile web add <spec>`（会自动登记 bundle） | 仅桌面应用内：插件 → 添加插件；CLI 拒装 `desktop` profile |
| 请求链路 | HTTP `/api` + 浏览器会话 Cookie | 桌面 shell 的 IPC fetch 桥，转同一 `/api` 路径 |
| 生效 | 刷新页面（改 Host 代码需重启） | 重启窗口/应用 |
| 验证状态 | ✅ 端到端（Web，维护者实测） | ✅ 维护者在自己的桌面端实测可用；本仓库的自动化测试仍不含 Electron |

## 配置

在插件行（`config`）中设置，全部可选：

| 字段 | 默认 | 说明 |
|---|---|---|
| `provider` / `model` | 空 | 显式路由，必须成对；为空则继承会话路由 |
| `maxOutputTokens` | `4096` | 单次改写输出上限 |
| `timeoutMs` | `120000` | 单次改写超时 |
| `contextMessages` | `8` | 从会话前置的上下文条数 |
| `maxContextChars` | `6000` | 上下文字符预算 |

## 安全模型

两个路由都在 DSH 的浏览器认证闸门内：无会话 Cookie → 401，外来 `Origin` → 403（均在运行中的 Host 上实测）。DSH 的浏览器认证共享单一 owner principal，能认证进 Host 的人本来就能在 GUI 打开任意会话；因此上下文注入**不扩大**既有权限，但本插件**不应部署为多租户服务**。响应体按错误码返回稳定文案，上游失败原文只进 Host 日志。

## 已知限制

- 会话上下文通过 `session.snapshotEvents()` 读取，DSH 已将其标记为“新代码不应使用”。0.2.1-rc.4 与 0.2.2-rc.5 上可用；未来若移除，将迁移到 `ctx.sessionProjections`。
- 每个 Host 只有一个 owner principal，没有按会话的访问控制可施加。
- 上下文只读文本块，不读图片、工具调用参数与思考内容。
- 改写结果只在输入框仍等于发起请求时的文本时回填；请求期间修改或清空草稿，结果不会覆盖输入，状态行提示「草稿已变化，未覆盖改写结果」。
- 改写是一次性调用，不进入会话日志，因此不会被保留；要留存请直接在输入框发送。
- 本仓库未对 DSH 桌面端做验证；代码路径相同，核对清单见 `INSTALL.md`。
- 视觉渲染（图标粗细、28px 命中区、暗色主题、状态截断、tooltip 裁切、live region 播报）不在自动化覆盖内；客户端测试只验证组件树与行为，安装后请在浏览器里目视确认。
- 还原的隐去依赖“输入框文本 == 改写结果”的比较，容忍行尾与换行空白规范化；若宿主以其他方式重排内容，还原可能停留得比预期久。

## 自检

```bash
npm test                       # 两套一起跑（宿主 34 项 + 客户端 61 项）
npm run selftest               # 只跑宿主
node scripts/client.test.mjs   # 只跑客户端
```

- `scripts/selftest.mjs`：用假 ctx 跑宿主半边（不需要 DSH、模型或网络），覆盖路由注册、信封与清洗规则、上下文组装、路由优先级、截断与全部错误路径。
- `scripts/client.test.mjs`：用桩模块加载器 + 迷你 React hook 运行时加载发布版 `client.js`，驱动组件走遍所有可达状态：空草稿、三种不可用原因、优化、取消、还原、改写后编辑、失败与重试、连点、鼠标/键盘聚焦、关闭、请求中卸载。无 DOM、无浏览器。

## 许可

MIT，见 [`LICENSE`](LICENSE)。改写思路参考了 [cc-haha](https://github.com/NanmiCoder/cc-haha) 的 composer 提示词优化器；本包不包含其代码或提示词原文（见 [`LICENSING.md`](LICENSING.md)）。
