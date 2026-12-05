# 安装与分发（dsh-prompt-optimize）

这是一个**纯文件插件**：没有编译步骤、没有安装脚本、没有原生依赖，不需要 `pnpm install` 之外的任何准备。
把整个目录（或 `npm pack` 产出的 tgz）拷到目标机器即可。

- 目标机器要求：DSH **>= 0.2.1-rc.4**（`package.json` 声明 `engines.dsh`；已在 0.2.1-rc.4 与 0.2.2-rc.5 实测）。更低的版本需要精确版本豁免：`dsh plugin --profile <profile> allow-version dsh-prompt-optimize@1.0.1 --dsh-version <你的版本> --accept-risk`。自检脚本需要 Node 18+。
- 目标机器**不需要**本仓库、本机的任何路径或环境变量。
- 许可：MIT（见 `LICENSE`）。
- 模型调用复用目标机器自己的 `ctx.llm` 路由：默认继承当前会话的路由，或目标 profile 的默认模型（`agentDefaultModel`）。

---

## 最短路径（一条命令）

目标机有 `git` 与网络时：

```bash
dsh plugin --profile web add github:aiultrayang/dsh-prompt-optimize
```

然后重启 DSH Web，刷新页面。桌面端在应用内 **插件 → 添加插件** 填同一个值（桌面 profile 不接受命令行安装）。

> 没有 `git`、或网络访问不了 GitHub 时，用下面的离线包方式。

## 1. 离线安装包（可选）

在任意一台有本目录的机器上：

```bash
cd dsh-prompt-optimize
npm pack            # 产出 dsh-prompt-optimize-1.0.0.tgz
```

也可以直接拷贝整个目录（两种方式等价；tgz 更适合跨机器传输）。安装前可选跑一次自检：

```bash
node scripts/selftest.mjs     # 或 npm run selftest，全 PASS 即文件完整
```

---

## 2. 网页端（`dsh web`）安装

### 2.1 从 GitHub 安装

```bash
dsh plugin --profile web add github:aiultrayang/dsh-prompt-optimize
```

- 升级：重新执行同一条命令（pnpm 会拉到默认分支最新提交）；需要锁版本时用 `github:aiultrayang/dsh-prompt-optimize#<tag 或 commit>`。
- 卸载：`dsh plugin --profile web remove dsh-prompt-optimize`，并从 `~/.dsh/profiles/web/package.json` 的 `dsh.profile.bundles` 删掉该行。
- 命令只改 profile 配置，**重启 DSH Web 后**才生效。

### 2.2 GUI 安装（应用内，即时生效）

1. 打开 DSH Web（地址形如 `http://<host>:<port>/?token=...`）。
2. 进入 **插件（Plugins）** 页面 → **添加插件（Add plugin）**。
3. 填入安装来源：本机目录绝对路径（`/path/to/dsh-prompt-optimize`）、tgz 路径（`/path/to/dsh-prompt-optimize-1.0.0.tgz`），或已发布到 registry 时的包名（`dsh-prompt-optimize`）。
4. 确认安装，等待状态变为已启用（`applied`）。

> 本机实际验证过的是命令行路径（`dsh plugin --profile web add <tgz>`）与插件管理器的目录安装；
> 图形界面里的“填写路径”入口未逐项点测，若该版本界面只接受 registry 包名，请改用下面的命令行安装。

### 2.3 命令行安装（tgz / 目录）

在目标机器的 shell 里：

```bash
# 把包装进目标 profile（profile 名默认 web）；dsh 会同时把包登记进 dsh.profile.bundles
dsh plugin --profile web add /path/to/dsh-prompt-optimize-1.0.0.tgz
```

> 首次运行会自动从内置模板初始化该 profile。安装后确认 `~/.dsh/profiles/web/package.json` 里
> 同时出现依赖与 `dsh.profile.bundles` 中的 `dsh-prompt-optimize` 两项（`dsh plugin add` 与图形界面都会自动写入；
> 若手工只改依赖没写 bundles，插件不会进入配置树）。

### 2.4 生效

- 网页端：**刷新页面**（浏览器 F5）。客户端 bundle 由 Host 直接读取文件发布，不需要重启进程。
- 若改了 Host 侧代码（`index.js` / `prompt.js`）：需要**重启 DSH Web**（新模块代际才会加载）。

---

## 3. 桌面端（DSH Desktop）安装

> 状态：维护者已在自己的桌面端实测可用（2026-12）。本仓库的自动化测试不含 Electron，下面的步骤用于在其他桌面端复现。

桌面端是 Electron 应用，插件机制与网页端**完全相同**（同一套 bundle、同一个 `conversation.input.right` slot、同一组 `/api` 路由），差异只在安装位置与刷新方式。

桌面端的 `desktop` profile 由 Electron 应用独占管理，**命令行安装会被拒绝**：

```
$ dsh plugin --profile desktop add <路径或 tgz>
error: profile "desktop" is managed exclusively by the Electron application
```

因此桌面端只能走应用内的插件管理器：

1. 桌面端 profile 目录是 `~/.dsh/profiles/desktop`（Windows 为 `%USERPROFILE%\.dsh\profiles\desktop`），由应用自己维护，不要手改。
2. 打开桌面端 → **插件（Plugins）** → **添加插件（Add plugin）**，填入同一个目录路径或 tgz 路径，确认安装并启用。
3. 桌面端客户端 bundle 从本地磁盘发布：**重启桌面端窗口**（或退出应用重开）后生效。
4. 验证：输入框右侧、模型选择器左边出现「优化提示词」。

插件用到的是**载体无关**的接口，因此网页端与桌面端不需要分别构建，也不存在两份代码：

| 能力 | 网页端 | 桌面端 |
|---|---|---|
| 客户端 UI（`conversation.input.right`） | Web 客户端 bundle | 同一份 Web 客户端 bundle（Electron 渲染进程） |
| Host 路由（`ctx.connection.fetch`） | HTTP `/api` 通道 | 桌面 shell 的 IPC fetch 桥（同一份 Fetch 处理器） |
| 客户端调用 | 同源 `fetch('/api/...')` + 浏览器 Cookie | 同一路径，由桌面 shell 代转并持有认证 |
| 生效方式 | 刷新页面 | 重启桌面端窗口 |

---

## 4. 安装后验证清单

1. **文件完整**：`node scripts/selftest.mjs` 全 PASS。
2. **插件已启用**：插件页出现 `dsh-prompt-optimize`，状态 `applied`，图标/中文标题正常。
3. **按钮出现**：进入任意会话，输入框右侧控制行、模型选择器左侧出现星芒图标按钮（悬停或键盘聚焦显示「优化提示词」）。按钮常驻；空草稿、`/` 开头的命令、或正在发送消息时按钮置灰，点击会就地说明原因。
4. **全流程**：
   - 输入草稿 → 点「优化提示词」→ 按钮变「取消」并显示「优化中…」；
   - 完成后按钮变「还原」、显示「已优化」，输入框内容被替换；
   - 点「还原」恢复原文；编辑改写结果时「还原」自动隐去；
   - 断网或停止模型服务再点一次 → 显示「失败」/「重试」，`title` 里有具体错误。
5. **无报错**：浏览器控制台无 `slot entry crashed in 'conversation.input.right'`；桌面端无渲染进程错误。

---

## 5. 卸载

- GUI：插件页 → 卸载（Uninstall）。
- 命令行：`dsh plugin --profile <name> remove dsh-prompt-optimize`，并从 `dsh.profile.bundles` 删掉该行。

---

## 6. 常见问题

| 现象 | 原因 | 处理 |
|---|---|---|
| 插件页显示版本要求不满足 | 目标 DSH 低于 `0.2.1-rc.4` | 升级 DSH；或精确豁免：`dsh plugin --profile <profile> allow-version dsh-prompt-optimize@1.0.1 --dsh-version <你的版本> --accept-risk` |
| 装好了但按钮不出现 | 未加入 `dsh.profile.bundles`，或页面未刷新 | 检查 profile 的 `package.json`；刷新页面/重启桌面端窗口 |
| 按钮出现，点完提示「没有可用的模型路由」 | 目标机器没有可用模型或会话无路由 | 在 DSH 里配置模型/默认模型，或给插件行配置 `provider` + `model` |
| 提示「优化超时」 | 模型慢或端点不通 | 调大插件行 `timeoutMs`，或检查模型服务 |
| 桌面端读不到 `/api` | 桌面 shell 版本过旧，无 exact Fetch 桥 | 升级到与本插件相同的 DSH 版本代际 |
| 桌面端 `dsh plugin --profile desktop add` 报错 | 桌面 profile 由 Electron 应用独占管理 | 改在桌面端应用内：插件 → 添加插件 |
| 按钮完全不出现 | 可能是客户端模块没生效，或 slot 没渲染 | 浏览器控制台执行：`document.documentElement.dataset.dshPromptOptimize`（`'registered'` 表示模块已生效）与 `document.querySelectorAll('[data-plugin="dsh-prompt-optimize"]').length`（0 表示 slot 未渲染） |
