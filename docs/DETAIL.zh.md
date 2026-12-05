# 提示词优化（dsh-prompt-optimize）

输入框右侧控制条里的“优化提示词”按钮（发送按钮左侧、模型选择器旁边）：把当前草稿结合本会话上下文改写成更清晰、可直接执行的指令，改写结果回填到输入框，并可一键还原。

## 用法

1. 在输入框里写下草稿（以 `/` 开头的命令不参与优化）。按钮常驻在输入栏右侧，默认只显示星芒图标（鼠标悬停、键盘聚焦或读屏时给出「优化提示词」完整文案）；没有可优化内容时置灰，点击会就地提示原因（空草稿 / 命令 / 正在发送）。
2. 点击输入栏右侧的 **优化提示词**（在模型选择器左边、发送按钮左边）。
3. 输入框内容被替换为改写结果，同一个按钮变为 **还原**：把原文写回；一旦你编辑了改写结果，还原按钮就隐去，不会覆盖你的新输入。`×` 关闭这一行。
4. 优化进行中按钮变为 **取消**，可随时中止。

## 设计要点

- **单轮零工具**：改写走 `ctx.llm` 的一次辅助调用（`system` 放固定指令，`user` 放草稿），不创建 agent、不给工具、不写 transcript，会话日志保持原样。
- **上下文注入**：取本会话最近的消息（默认 8 条、6000 字符），仅保留文本块，用于消解“上面那个”“刚才的报错”这类指代。
- **路由继承**：优先用插件 `provider`/`model` 配置；未配置时继承该会话最近一次 `request/header` 的路由；再退到部署默认模型（`agentDefaultModel`）。
- **提示词工程**（指令与清洗逻辑为本项目独立编写，思路参考见 `LICENSING.md`）：
  - 动态标签包裹草稿（`chooseDraftTag`），避免用户文本里的 `</user_draft>` 逃逸；
  - 强制只输出改写后的提示词，禁止执行/回答草稿本身；
  - 保留 `@引用`、路径、符号名、报错原文与代码片段；
  - 语言跟随草稿；
  - 输出侧清洗：剥掉外层 XML 包装、`优化后的提示词：` 之类标签行、以及整段包裹的 markdown 代码围栏。
- **位置**：注册在 `conversation.input.right`（会话作用域、列表 slot，位于发送按钮所在的尾部控制行、模型选择器左侧）；`sessionId` 由该 slot 的标准 props 提供，不需要额外注入。
- **端点**：`POST /api/dsh-prompt-optimize/optimize`（`{requestId, sessionId?, draft}`）与 `POST /api/dsh-prompt-optimize/cancel`（`{requestId, sessionId?}`），均在 Connection 认证闸门内。
- **并发与取消**：同一会话同时只允许一次改写（第二次返回 `409 BUSY`）；`取消` 走独立路由中止上游调用；端到端超时默认 120 秒。
- **无障碍**：进行中/成功态是 `role="status"` + `aria-live="polite"`，失败态是 `role="alert"`；按钮在 idle→进行中→完成/失败之间是同一个 DOM 节点，焦点不会被卸载；错误按服务端 `code` 本地化（`TIMEOUT`/`BUSY`/`NO_ROUTE`/`DRAFT_TOO_LONG`/`TRUNCATED`/`EMPTY_RESULT`/`MODEL_ERROR`），原始英文消息只放在 `title`。
- **样式**：只用宿主主题令牌（`--dsw-alias-*`、`--dsw-font-xxs-12-font-size`、`--dsw-radius-sm`），静息文字色与宿主输入区里 activity/usage 两个统计控件对齐（`label-tertiary` → hover `label-secondary` + `interactive-bg-hover`），成功态用 `state-success-primary`。

## 配置

在插件行的 `config` 中覆盖（均有默认值）：

| 字段 | 默认 | 说明 |
|---|---|---|
| `provider` / `model` | 空 | 成对填写才生效；空则继承会话路由 |
| `maxOutputTokens` | `4096` | 单次改写输出上限 |
| `timeoutMs` | `120000` | 单次改写超时 |
| `contextMessages` | `8` | 注入的上下文消息条数 |
| `maxContextChars` | `6000` | 上下文总字符预算 |

## 安全边界

两个路由在 DSH 的浏览器认证闸门内：无会话 Cookie 返回 401，外来 `Origin` 返回 403（均已实测）。DSH 的浏览器认证只有一个 owner principal，能认证进这个 Host 的人本来就能在 GUI 里打开任意会话，因此插件的会话上下文**不扩大**既有权限；但这也意味着它**不应部署为多租户服务**。响应体只回稳定文案，上游失败原文只留在 Host 日志。

## 已知限制

- 会话上下文通过 `session.snapshotEvents()` 读取，DSH 已把该 API 标记为“新代码不应使用”。在 0.2.1-rc.4 与 0.2.2-rc.5 上工作正常；未来版本若移除，需要迁移到 `ctx.sessionProjections`。
- 单 owner principal：Host 内没有按会话的访问控制。
- 上下文只读文本块，不读图片、工具调用参数与思考内容；`/goal`、`/compact` 等命令态事件不注入。
- 还原只在输入框仍是改写结果时可用，离开该状态或刷新/切换会话后消失。
- 改写结果只在输入框仍等于发起请求时的文本时才回填；请求期间你修改或清空了草稿，结果不会覆盖你的输入，状态行提示「草稿已变化，未覆盖改写结果」。
- 改写是一次性模型调用，不进入会话历史，因此不会被后续请求沿用；需要保留改写结果请直接在输入框发送。
- 分发许可：MIT，见 `LICENSE`。

## 独立分发与安装

本插件是**纯文件包**：没有构建步骤、没有安装脚本、没有原生依赖，也不引用本机任何绝对路径或环境变量。

### 目标机器要求

- DSH **>= 0.2.1-rc.4**（清单里的 `engines.dsh`；已在 0.2.1-rc.4 与 0.2.2-rc.5 实测）。更低版本需精确版本豁免。
- 该机器自己的模型配置：插件不携带密钥，改写走目标机器自己的 `ctx.llm` 路由。

### 打包与安装

```bash
# 打包（在源机器）
cd dsh-prompt-optimize && npm pack        # → dsh-prompt-optimize-1.0.0.tgz

# 安装前自检（在目标机器，可不依赖 DSH）
node scripts/selftest.mjs

# 网页端
dsh plugin --profile web add /path/dsh-prompt-optimize-1.0.0.tgz
#   然后把 "dsh-prompt-optimize" 加入 ~/.dsh/profiles/web/package.json 的 dsh.profile.bundles

# 桌面端：CLI 会被拒绝（desktop profile 由 Electron 应用独占管理）
#   error: profile "desktop" is managed exclusively by the Electron application
#   改用桌面端应用内：插件 → 添加插件
```

也可以用图形界面：**插件（Plugins）→ 添加插件（Add plugin）**，填目录路径或 tgz 路径即可（GUI 会自动完成 bundle 启用）。

### 生效方式

- 网页端：刷新页面即可（客户端 bundle 由 Host 直接读取发布）；只有改动 Host 侧 `index.js` / `prompt.js` 时才需要重启 DSH Web。
- 桌面端：重启窗口/应用后生效。

### 对外暴露的文件

| 文件 | 作用 |
|---|---|
| `index.js` | Host 入口：注册两个 `/api` 路由与改写服务（`apply` + `inject`） |
| `prompt.js` | 提示词结构：系统指令、动态草稿信封、输出清洗 |
| `client.js` | 客户端入口：`dsh.client` 声明的 `./client` bundle，注册 `conversation.input.right` slot |
| `cordis.patch.yml` | bundle 补丁：插入 `dsh-prompt-optimize` 行 |
| `package.json` | 清单：`dsh.bundle`、`dsh.client`、`engines.dsh`、`exports`、`files` |
| `locale/en.json`、`locale/zh.json` | 插件管理器里的标题/描述/详情页 |
| `icon.svg` | 插件图标 |
| `docs/` | 详情文档（中英） |
| `scripts/selftest.mjs` | 不依赖 DSH 的自检脚本 |
| `README.md`、`INSTALL.md`、`LICENSE`、`LICENSING.md` | 说明、安装、MIT 许可与致谢 |

### 用到的宿主接口（契约与版本要求）

| 宿主接口 | 用途 | 版本要求 |
|---|---|---|
| `ctx.connection.fetch.register({ path, methods, requestBody, fetch })` | 两个路由挂在 `/api` 认证闸门内 | 需 Connection 的 exact Fetch 路由注册表（0.2.1-rc.4 与 0.2.2-rc.5 均具备） |
| `ctx.llm.prepareCall(...)` + `.stream({ ..., system, messages })` | 单轮改写调用 | 需 `GenerateOptions.system` 与流式 chunk 契约 |
| `ctx.sessions.get(id)`、`session.requestHeader()`、`session.snapshotEvents()` | 路由继承与会话上下文 | 0.2.1-rc.4 与 0.2.2-rc.5 均具备 |
| `ctx.get('agentDefaultModel')?.currentSelection()` | 新会话的兜底路由（可选服务） | 无该服务时只是少了兜底 |
| `conversation.input.right` slot（session 作用域、列表）+ 标准 props `useInput` / `inputActions` / `sessionId` | 按钮挂载与草稿读写 | 需该 slot 与标准 props |
| `ctx.locale.register(ns, { zh, en })` | 界面文案 | — |
| 客户端 `fetch('/api/dsh-prompt-optimize/…')` | 同源调用 | 网页端走 HTTP；桌面端走 shell 的 IPC fetch 桥 |

### 桌面端与网页端的差异

**插件层面没有差异**：同一份 bundle、同一个 slot、同一组路由，不需要分别构建或分别发布。差异只在运维层面：

| | 网页端 | 桌面端 |
|---|---|---|
| profile 目录 | `~/.dsh/profiles/web` | `~/.dsh/profiles/desktop`（Windows 为 `%USERPROFILE%\.dsh\profiles\desktop`） |
| 请求链路 | HTTP `/api` + 浏览器会话 Cookie | 桌面 shell 的 IPC fetch 桥，转同一个 `/api` 路径并持有认证 |
| 生效 | 刷新页面 | 重启窗口/应用 |
| 本机验证状态 | 已端到端验证 | 本环境无桌面端安装，未验证（按 `INSTALL.md` 清单核对） |
