# 学伴（Study Companion）

本地优先的桌面学习阅读器：把你用 Agent 生成的一堆学习 **HTML / Markdown**，变成一个「能翻、能问、能记」的本地学习空间——**选中即问，问完就留在原文上**。

- 以**目录（资料库）**为入口，递归扫描 `.html / .htm / .md / .markdown`
- 选中正文 → 浮动工具条「**复制 / 追问**」→ 气泡里输入问题 → `✓` **先加入队列不发送**（可跨段落、跨文档攒问题）
- 点「**全部发送**」→ 调用本机已安装的 Agent CLI（`claude` / `codex` / 自定义命令）**串行**执行，回答**流式**显示
- 回答可一键回填为 **① 脚注上标 `[n]` + 悬浮/点击备注 ② 文末「参考与备注」 ③ 右侧栏批注卡片**，三者**互斥、可切换迁移**
- 批注、未发送队列、回答、阅读位置、设置全部保存在**应用数据目录**，重启恢复；**原始 HTML/MD 文件只读，绝不改写**

---

## 1. 功能范围

### 已实现（P0，详见 `docs/PRD.md` P0-01 ~ P0-27）

| 模块 | 已实现能力 |
|---|---|
| 资料库 | 添加本地目录（系统目录选择框）、最近 8 个目录下拉切换与移除、一键加载示例资料库、递归扫描（4 类后缀、大小写不敏感、跳过 `node_modules/.git`/隐藏目录、5000 文件 / 5MB 上限）、目录树 / 平铺视图、文件名+相对路径搜索过滤、最近打开（≤10）与滚动位置恢复、目录不存在提示 |
| 阅读器 | HTML 在**沙箱 iframe（`blob:` + `sandbox="allow-same-origin"`，无脚本）** 内渲染，作者 `<style>` 不污染外壳、相对图片/CSS/SVG 可加载、外链走系统浏览器、文档内链接可在应用内打开同库文档；Markdown 走 **GFM** 管线（表格、代码块高亮+横向滚动、任务列表、删除线、相对图片、原始 HTML 清洗）；字号 5 档（缩放保持阅读位置）、主题浅色/深色/跟随系统、正文最大宽度、同目录上一篇/下一篇 |
| 划词与追问 | 选中文字弹「复制 / 追问」工具条；复制走主进程剪贴板；追问气泡（引文预览 ≤60 字、多行输入、`✓` 入队、`↑` 立即发送、`×` 关闭，空输入双按钮禁用、`Ctrl+Enter` = 入队、`Esc` 关闭）；入队后选区浅色高亮 + 气泡形锚点 |
| 队列与回答 | 跨段落/跨文档累积队列、编辑问题、删除、序号重排；全部发送（串行、流式增量、停止全部、单条取消、失败重试）；状态徽标（待发送/生成中/已完成/失败/已取消）、引擎名与耗时；错误中文原因 + 可展开原始详情；中断恢复（`running → queued + interrupted`） |
| 回填与批注 | 脚注上标 `[n]`（overlay 定位，不修改文档 DOM）+ 悬浮 300ms / 点击钉住备注浮层 + 移除；文末「参考与备注」仅汇总 reference 条目（可折叠、复制、移除）；侧边批注在原文处显示 **22px 带序号青绿色圆形徽标**（悬浮查看备注；点击切到右侧「批注」Tab 并滚动/高亮对应卡片）；右侧「批注」页签只展示当前文档 margin 条目，点击卡片滚动回原文并闪烁 1.5 秒；同一回答三选一互斥、换形式即迁移（编号不变）、重复点击幂等/可移除；**跨文档回填时 toast 明确写出目标文档名（如「已添加到《01-视频规格入门.html》的脚注」）并提供「查看」按钮**（点击打开目标文档并定位脚注/文末参考/批注卡片，不自动跳转、不打断当前阅读）；每文档独立序号递增不回收；锚点失效（原文被改）自动降级到「锚点已失效」分组，内容仍可读、不误标 |
| 批注写入原文档 | HTML 文档的顶栏提供「写入原文档」（仅 HTML 显示）与「移除批注」按钮：**正文只在批注位置插入角标 `[n]`（hover 弹出问题/回答，纯 CSS 无脚本），全部实质内容汇总到文末「参考与备注（学伴批注）」区块**；写入幂等（重复写不产生重复标记）、写前自动在应用数据目录 `embed-backups/<docKey>.html` 保留上一版备份；应用内识别文件里已有的角标并停用对应浮层（避免双标），锚点不受影响（插入节点全部带 `data-xb-skip`，可见文本流不变）；删除应用内批注且该文档已写入时会自动重写文件同步移除；写入统一转存为 UTF-8（自动补 `<meta charset="utf-8">`）；文件用任何浏览器打开都能看到角标、hover 内容与文末区块 |
| 深色模式对比度 | 深色主题下除主题文字色外，自动修正作者硬编码的浅色背景：`html/body` 强制深色纸底，作者浅色背景的块级/表格/卡片容器（`data-xb-dark-surface`）与作者写死的深色文字（`data-xb-dark-ink`）统一改为深色主题对应色；仅给**现有元素**加属性（不增删/移动节点，不影响锚点偏移），浅色主题下完全不生效。示例 HTML 实测深色正文对比度 **13.35:1**、表头 **12.3:1**（修复前正文 1.12:1） |
| Agent | 自动检测 `claude` / `codex` / 自定义命令（可用·版本 / 未安装 / 已安装未登录 / 检测失败；正常负载下 5 秒内返回，缓慢/重载时最坏约 7–12 秒）；单选切换引擎；模型、附加参数、超时（15–600s）、工作目录；自定义命令模板（`{prompt}` 占位或 stdin、`shell-quote` 拆 argv、**不经 shell**）；设置页「试运行一句」；无可用引擎时禁用发送并引导打开设置 |
| 隐私与数据 | 首次启动隐私提示（记住已读）；设置页固定隐私说明；应用自身零网络请求（`webRequest` 白名单）、零埋点、权限全拒；资料库只读；清除批注 / 清空队列 / 清空全部数据（二次确认） |

### 未实现 / 留待 P1（本次范围之外，符合 PRD §4.2）

- 朗读（TTS）、导出带批注 HTML（已由「写入原文档」替代实现）、文档大纲 TOC、批注总览/全局搜索、正文全文搜索
- 重新生成（保留历史版本）、并发 >1、批量重试失败项、书签/已读、学习单元、导入导出批注
- **文档内脚本执行**（P0 明确禁止；P1 再提供显式开关）→ 依赖 JS 的图表类页面当前不渲染图表
- 多标签 / 多窗口、两侧栏拖拽调宽（仅支持折叠）
- 无内置 API Key、不直连模型 HTTP 接口（只调用本机 CLI）

### 已知限制

- **批注写入原文档**：目前仅支持 HTML 文档（Markdown 不提供写入入口，批注仍保存在应用数据中）；写入会**真实修改原文件**（这是该功能的用途），改写前自动备份到应用数据目录 `embed-backups/<docKey>.html`（滚动保留上一版），也可用「移除批注」按钮把文件恢复为无标记状态；写入统一转存 UTF-8；若原文件被 agent 重新生成，文件里的标记会丢失（应用内批注数据仍在，点「写入原文档」即可重新写入）；在**未打开**的文档里删除批注不会立即改写其文件，下次打开该文档点「写入原文档」同步。
- 本机 `codex` **已安装但未登录**（`codex login status` → `Not logged in`）：应用会正确显示「已安装 v0.174.0 · 未登录」并引导登录，**不会发起调用**；登录后同一适配器即可使用（解析器已有单测）。codex 登录后的真实调用未验证。
- 应用内不执行文档脚本（P0 安全约束）；依赖 JS 的图表类页面当前不渲染图表。
- 自动化测试默认不调用真实 `claude`/`codex`（避免费用与不稳定）；真实 `claude` 仅做过 QA 的 1 次受控短问答冒烟（`tests/qa/real-claude.spec.ts`，默认 skip），长回答/真实超时/取消未用真实引擎穷举。
- 回答正文按受限 Markdown 展示（纯文本 + 粗体/行内代码/列表/代码块/安全链接），不渲染图片与原始 HTML。
- 拖拽调宽两侧栏未实现（PRD 允许 P1 只做折叠）；无边框自定义标题栏未做。
- 打包产物为未签名版本：`win.signAndEditExecutable: false`，无自定义 exe 图标/版本资源/代码签名。
- **深色模式作者样式修正的边界**：自动覆盖针对「作者浅色背景的块级/表格/卡片容器 + 作者写死的深色文字」；带背景图（`background-image`）的元素与图片/SVG 不参与背景替换（避免破坏图片/渐变），纯内联元素上的作者浅色背景不做改色；如作者用极特殊的混色（如浅底+浅色文字本就低对比）仍可能出现局部低对比。
- `stale` 批注只在右栏「锚点已失效」分组展示；若一条 `reference` 失效，会同时出现在文末参考（带「锚点已失效」标记）与右栏 stale 分组。
- 未验证项：高 DPI（125%/150%）布局与浮层偏移、30 分钟长时阅读内存、原生目录选择框自动化的取消/拒绝分支、50 条批注恢复计时、codex 登录后真实调用（详见 `docs/QA_REPORT.md` §⑥）。

---

## 2. 环境要求

- Windows 10/11 x64
- Node.js ≥ 20（开发验证使用 Node 22.23）
- pnpm 11（`corepack enable` 或 `npm i -g pnpm`）
- 可选：本机已安装的 Agent CLI
  - `claude`（Claude Code，已登录时可用）
  - `codex`（Codex CLI，需 `codex login` 后才可用）
  - 或使用「自定义命令」接任意本地脚本/模型（含自带的离线 mock）

> 项目**零原生依赖**（无 SQLite / node-gyp / electron-rebuild）。`pnpm install` 会下载 Electron 二进制；国内网络可设置镜像：
> `ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/ pnpm install`
> （首次安装若 Electron 下载缓慢，可中断后带镜像环境变量重跑 `pnpm install`。）

---

## 3. 快速开始

```bash
pnpm install

# 开发模式（Vite HMR + Electron）
pnpm dev

# 类型检查（node + web 两份 tsconfig）
pnpm typecheck

# 构建到 out/（main / preload / renderer）
pnpm build

# 单元测试（Vitest）
pnpm test

# 端到端测试（Playwright + Electron，使用 mock agent，断网零费用）
pnpm test:e2e

# 打包：Windows 免安装目录（release/win-unpacked/学伴.exe）
pnpm package
# 打包为 zip（Windows）
pnpm package:zip
```

> **打包说明（实测）**：`pnpm package` = `pnpm build` + `node tools/run-package.mjs`（electron-builder 先输出到临时目录 `.package-tmp-*`，再把 `win-unpacked` 同步到 `release/win-unpacked`；若目标文件被宿主进程占用则原地覆盖 `app.asar`，避免清理旧 `release/` 失败；同步后自动清理临时目录——受管环境里 Node 的 `fs.rmSync` 被批量删除保护拒绝时退回系统命令删除，并顺带清理已退出进程遗留的 `.package-tmp-*`），已在本机成功产出 `release/win-unpacked/学伴.exe`（**约 305MB**，第 2 轮重打包实测：77 个文件合计 **319,353,587 字节**，其中 `学伴.exe` 188,614,144 字节、`resources/app.asar` 38,630,881 字节，另含 `resources/sample-library/`、`resources/tools/mock-agent.mjs`、`locales/`；运行时还会生成 `debug.log`）。独立启动产物验证通过：隐私提示 → 一键加载示例资料库（3 篇）→ 打开 HTML → 相对 SVG 图片正常显示，`app://xueban/index.html` 正常；QA `tests/qa/packaged.spec.ts` 亦在重建后的产物上通过。
>
> `electron-builder.yml` 中设置了 `win.signAndEditExecutable: false`（未配置代码签名证书时跳过签名与 exe 资源改写；同时规避非管理员 Windows 环境解压 `winCodeSign` 内 macOS 符号链接失败的问题）。若需要自定义 exe 图标/版本资源或签名，可在具备符号链接权限（开发者模式/管理员）的机器上去掉该字段并配置证书。
> 首次打包时 electron-builder 可能需下载 Electron 发行包，可设置 `ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/`（以及 `ELECTRON_BUILDER_BINARIES_MIRROR=https://npmmirror.com/mirrors/electron-builder-binaries/`）。

### 环境变量（可选）

| 变量 | 作用 |
|---|---|
| `XUEBAN_DATA_DIR` | 覆盖应用数据目录（默认 `%APPDATA%/xueban`）；E2E 用临时目录隔离 |
| `XUEBAN_E2E=1` | E2E 模式（立即显示窗口、跳过非必要动效） |
| `XUEBAN_DISABLE_GPU=1` | 受限/虚拟化/沙箱环境中若 Electron GPU 子进程无法启动，关闭硬件加速与 GPU（含 `--no-sandbox`），仅用于此类环境/CI |
| `ELECTRON_RUN_AS_NODE` | 若从 IDE/宿主继承了该变量，`tools/run-electron-vite.mjs` 与 E2E 助手会自动清除它 |

> `pnpm dev` / `pnpm start` 通过 `tools/run-electron-vite.mjs` 启动，会自动剔除可能导致 Electron 以 Node 模式运行的 `ELECTRON_RUN_AS_NODE`。
> 在受限环境中启动失败（GPU process crashed）时，请带 `XUEBAN_DISABLE_GPU=1 pnpm dev`。

### 加载学习内容

- 首次启动空态：点击「**添加学习目录**」（系统目录选择框）或「**加载示例资料库**」（内置 `sample-library/`，3 篇示例：HTML 含样式隔离/脚本注入/相对图片/外链，MD 含 5×5 表格/`ts` 代码块/任务列表/相对图片，另有子目录文档）。
- 顶部工具栏「添加目录」随时添加；左侧资料库名称处可切换/移除最近目录（最多 8 个，移除资料库不删除批注）。
- 左侧面板支持「目录树 / 全部文件」切换、文件名搜索（`Esc` 清空）、最近打开列表；顶部有同目录「上一篇 / 下一篇」。

### 主链路操作

1. 打开一篇文档 → 在正文里**选中任意文字** → 出现「复制 / 追问」工具条。
2. 点「**追问**」→ 气泡输入问题 → 点 `✓`（或 `Ctrl+Enter`）**加入队列（不发送）**；可换文档继续攒。
3. 右侧「提问队列」点「**全部发送**」→ 串行执行，回答流式追加；可「停止」或单条「取消」，失败可「重试」。
4. 回答卡片底部：复制 / 添加到脚注 / 添加到文末参考 / 添加到侧边批注。三种形式互斥，再点另一种为**迁移**并提示「已改为…」；再点当前已激活的形式 = 移除。**若回答属于另一篇文档**：toast 会写明目标文档（如「已添加到《01-视频规格入门.html》的脚注」）并带「查看」按钮，点击后才打开该文档并定位；当前阅读不会被自动打断。
5. 脚注 `[n]` 悬浮 300ms 或点击 → 备注浮层（引文 + 问题 + 完整回答 + 复制/移除）；`Esc` 关闭（焦点在文档正文 iframe 内同样有效）。侧边批注在原文处显示带序号的青绿色圆形徽标，点击跳到右侧「批注」Tab 并高亮对应卡片。
6. toast 统一在**阅读区底部居中**显示（不覆盖右侧栏操作区），最多同时 3 条、同文案去重重置计时；默认停留约 2.2 秒，带「查看」动作或错误约 5 秒。
7. 重启应用 → 自动回到上次资料库与上次文档，脚注/高亮/侧栏批注/未发送队列/回答全部恢复；深色主题下作者硬编码的浅色背景/深色文字会自动修正为可读的深色主题配色。

---

## 4. Agent 引擎配置

设置入口：顶部右侧「⚙」或引擎徽标。设置分四页签：**Agent 引擎 / 自定义命令 / 阅读 / 数据与隐私**。

### 内置引擎

| 引擎 | 调用方式 | 说明 |
|---|---|---|
| `claude`（Claude Code） | `claude -p --output-format stream-json --include-partial-messages --verbose --no-session-persistence --tools "" [--model M] [...extra]`，prompt 走 **stdin** | 永不携带 `--dangerously-skip-permissions`；`stream_event/text_delta` 增量、`thinking_delta` 忽略、`result` 为权威最终文本；stderr 仅收集不判失败 |
| `codex`（Codex） | `codex exec --skip-git-repo-check --sandbox read-only --json --color never [-m M] [...extra] -`，prompt 走 **stdin** | 未登录时检测为「已安装 · 未登录」，不发起调用；解析 `item.completed(agent_message)` / `turn.completed` / `error` / `turn.failed` |
| 自定义命令 | 命令模板按 `shell-quote` 拆 argv，`shell:false` 启动，**绝不经过 shell** | 支持 `{prompt}` 占位符（argv 级替换）或 `stdin` 传问题；stdout 原文即回答；可设附加参数；设置页可「试运行一句」 |

- 模型 / 附加参数 / 单次超时（默认 120s，范围 15–600s 夹取）/ 工作目录（默认应用数据目录，**不会**默认用资料库目录）。
- 并发固定 1（P0）。
- 错误归类中文提示：未安装、未登录、超时（自动杀进程树）、已取消、退出码非零（含 stderr 尾部）、空输出、命令模板非法等；卡片可展开 800 字原始详情。

### 自定义命令 Mock 示例（离线、零费用）

```text
node tools/mock-agent.mjs --delay 400 --chunks 3
```

- 模板写在「设置 → 自定义命令 → 命令模板」，传递方式选「通过 stdin 传递问题」，当前引擎选「自定义命令」。
- mock 参数：`--delay <ms>` 每段间隔、`--chunks <n>` 段数、`--fail` 输出后退出码 1、`--hang` 挂起以验证超时/取消、`--empty` 空输出、`--log <file>` 记录每次调用（验证「入队未发送不触发调用」）、`--marker <id>` 在回答中带标记。
- 命令行验证 mock：`echo "问题" | node tools/mock-agent.mjs --delay 100 --chunks 2`。

### 引擎检测

- 首次启动后台预热；进入设置页可点「重新检测」（30 秒缓存，手动检测绕过缓存）。
- 探测策略（避免高负载下误判「检测超时」）：`claude` 的 `--version` 与 `auth status`、`codex` 的 `--version` 与 `login status` 均**并行**执行，单次超时 7 秒；单引擎整体硬上限 12 秒（正常负载下 5 秒内返回，缓慢/重载时最坏约 7–12 秒）。
- 缓存策略：**超时 / 抛异常属瞬时失败**——结果照常显示在徽标和设置页，但不写入 30 秒缓存（并丢弃旧缓存），下次调用或点「重新检测」会立即重新探测；「未安装 / 已安装未登录 / 自定义命令未填」等确定性结果仍缓存 30 秒。并发调用复用同一批探测（`inflight`）。
- 顶部引擎徽标实时显示：`claude ✓ 2.1.337`（可用）/ `codex 未登录` / `未安装` / `检测失败`；不可用时红色，点击打开设置。
- 本机实测：`claude` → 可用 v2.1.337（auth status loggedIn=true）；`codex` → 已安装 v0.174.0 · 未登录。

---

## 5. 数据存储与隐私边界

### 数据位置

默认 `%APPDATA%/xueban`（可用 `XUEBAN_DATA_DIR` 覆盖）。所有业务数据仅存在以下 JSON 文件中（原子写：tmp + fsync + rename；损坏自动备份到 `backups/<file>.<时间戳>.corrupt.json` 并降级重置，不阻止启动）：

| 文件 | 内容 |
|---|---|
| `settings.json` | 当前引擎、各引擎参数、超时、工作目录、字号/主题/行宽、隐私已读标记、面板开关等 |
| `libraries.json` | 资料库列表（根目录路径、名称、添加/最近使用时间）与最近目录/上次资料/上次文档会话 |
| `reading.json` | 每篇文档（docKey）最近打开时间、滚动位置、下一个批注序号（≤2000 条按最近保留） |
| `questions.json` | 提问队列 + 回答 + 错误 + 单调 `nextSeq`（含未发送条目） |
| `annotations.json` | 全部批注（含 anchor 锚点与 snapshot 快照，按 docKey 归属，与资料库解耦） |

- 资料库目录**只读**：应用只做 `readdir / stat / readFile / realpath`，不写入、不重命名、不生成旁挂文件；批注、队列与原文解耦（删除资料库保留批注，重新添加同目录批注自动回归）。
- 应用重启恢复：`running` 状态条目重置为 `queued` + `interrupted`（提示「上次发送被中断」），其余状态、批注、队列原样恢复。

### 隐私边界

> 你的问题与所选原文摘录会被发送到你所选的本机 Agent，并由其背后的模型服务商处理；本应用不收集、不上传任何数据，不需要账号。

- 只发送「引文（归一化）+ 前后各 ≤30 字上下文 + 问题」，**不发送整篇文档**。
- 应用自身不发起网络请求、不埋点：主进程 `webRequest` 白名单只放行 `app://`、`xueban-asset://`、`blob:`、`data:` 与开发期 localhost；其余请求一律取消并记录日志；权限请求全部拒绝。
- 外链只通过系统默认浏览器打开；回答中的链接同样走系统浏览器。
- 文档资源协议 `xueban-asset://<libraryId>/<相对路径>`：经 `pathGuard` 防穿越/符号链接逃逸/空字节，MIME 白名单（仅图片/字体/CSS，明确拒绝 html/js 等），`Cache-Control: no-store`。
- 子文档三重隔离：`sandbox="allow-same-origin"`（无 `allow-scripts`）+ 子文档 CSP（`script-src 'none'` 等）+ 管线删除 `<script>/<iframe>/<object>/<embed>/…` 与事件处理器 + DOMPurify / rehype-sanitize 清洗。

---

## 6. 测试与验证记录

### 单元测试（Vitest）— **96 passed / 11 files**

```bash
pnpm test
```

覆盖：`docKey`、可见文本索引与偏移映射、锚点生成/三级降级/fuzzy 打分与短引文防护、claude/codex 流式解析器与 prompt 构造、路径防护（含符号链接逃逸）、扫描器（200+ 文件、隐藏目录、5MB 上限、只读哈希前后一致）、问题/批注服务（幂等、迁移不改号、序号不回收、空回答拒绝）、stateStore 崩溃恢复（running→queued+interrupted、孤儿批注保留、损坏备份、session 过滤）、processRunner（stdin、分段输出、超时 kill、取消、ENOENT）、customEngine（模板解析/占位符/detect）、detectAll（超时/异常的瞬时失败不写 30s 缓存且下次重新探测、确定性结果命中缓存、`force` 绕过、并发复用 `inflight`、`PER_ENGINE_TIMEOUT` 10–12s）、agentRunner（严格串行、失败继续、空输出、超时、cancelAll 剩余保持 queued）、HTML/MD 管线与文档模板（脚本/事件/远程资源清洗、GFM、CSP）、overlayMath（坐标换算、flip、夹取）、**批注写入原文档（插入角标 + 文末区块、可见文本流不变、幂等、锚点失效跳过、编码统一 UTF-8、同点多角标编号升序、strip 反向移除）**。

> 说明：`vitest.config.ts` 使用 `pool: 'forks' + singleFork: true`，避免多 worker 并发写同一个 Vitest 临时文件在 Windows 受限环境触发 EPERM。

### E2E（Playwright + Electron，11 passed）

```bash
pnpm test:e2e   # 先 pnpm build，再运行 tests/e2e/*.spec.ts
```

> 耗时说明（本机实测，随环境浮动）：`pnpm test` 约 **12.5s**；`pnpm test:e2e` 约 **2m09s**（QA 本机实测；工程师在受控环境复跑约 1m18 含构建）。早期版本文档写的「约 52s / 主链路 11.5s」偏乐观，已更正。
>
> 覆盖边界：最近打开、滚动位置恢复、悬浮 **300ms 阈值**、原生 Esc 焦点、真实 Claude 等由 **QA 独立用例**验证（`tests/qa/reading-state.spec.ts`、`tests/qa/footnote-overlay.spec.ts`、`tests/qa/real-claude.spec.ts` 等），不在本节的 `tests/e2e/` 断言范围内。

- `tests/e2e/app.spec.ts`（主链路）：自动加载种子资料库 → 目录树 3 篇 / 搜索过滤空态 / 平铺视图 → 打开 HTML（脚本 0 个、CSP 生效、相对 SVG 图片加载成功、作者样式不污染外壳）→ 划词工具条 / 复制（核对系统剪贴板）/ Esc → 追问气泡（空输入禁用、引文预览、`✓` 入队且 mock.log 行数 0、队列锚点）→ 切 MD 验证 5×5 表格、`ts` 代码高亮、任务列表勾选、MD 脚本被清洗、相对图片 → 跨文档累积队列 → 全部发送（串行、生成中/待发送、流式非空、回答与问题对应不串位、引擎名与耗时）→ 跨文档回填脚注（toast 含《01-视频规格入门.html》+「查看」动作 → 点击后打开目标文档并闪烁定位；300ms 阈值本身由 QA 验证）→ 文末参考 / 侧边批注 / 回跳闪烁 / 迁移回脚注（数量与状态矩阵逐步断言、无重复标记）→ 批注徽标点击切批注 Tab 并高亮卡片 → 移除后重新添加序号不回收 → 再积攒一条未发送队列 → 字号/主题切换（**深色下作者浅色背景的正文与表头对比度 ≥4.5 断言**）→ 折叠右栏无横向滚动 → **原文哈希+mtime+文件列表全程不变** → 重启后恢复上次文档、脚注 `[2]`、3 条队列（1 待发送 + 2 已完成）、切 MD 后侧边批注卡片与批注标记、点击卡片定位无错误提示。
- `tests/e2e/crossdoc-feedback.spec.ts`（1 用例）：当前读 B、对 A 的回答连续切换脚注→文末参考→侧边批注：三条 toast 分别含目标文档名与「查看」；toast 数量 ≤3 且整体位于阅读区底部（`right` 不超过右栏左边界、在视口内）；点「查看」打开 A 并切到批注 Tab、卡片高亮、批注徽标（22px、含序号、title="查看批注"）可见；点击原文徽标切回批注 Tab 并高亮卡片；跨文档改为文末参考后点「查看」→ 打开 A、文末条目出现且展开/闪烁；同文档迁移 toast 文案简洁且无「查看」。
- `tests/e2e/faults.spec.ts`（6 用例）：`--fail` 错误卡片 + 中文原因 + 展开详情 + 重试；`--empty` 空输出提示；`--hang` + 超时 15s 自动终止并给出超时原因、期间可取消、失败后仍可切文档；无可用引擎（空自定义模板）时徽标变红、发送禁用、划词/入队仍可用、引导打开设置；AC-14 外部改写原文后重启 → 脚注不误标、右栏「锚点已失效」分组仍可读、切文档正常；首次启动隐私提示 → 加载示例资料库 → 设置弹窗（自定义命令可用、重新检测、改超时持久化、试运行输出、数据目录/版本/隐私文案、清除队列二次确认）。
- `tests/e2e/embed-annotations.spec.ts`（1 用例）：回填脚注 → 点「写入原文档」→ 原文件出现 `sup[data-xb-ann]` 角标 + 文末「参考与备注」区块 + 样式块且保留原文内容 → 应用内浮层角标消失（无双标）、hover 文件角标弹层可见 → 重复写入幂等（仍 1 个角标）→ 删除应用内批注 → 文件自动同步移除全部标记 → 「移除批注」按钮在无标记时禁用 → Markdown 文档不显示写入入口。
- `tests/e2e/overlay-reflow.spec.ts`（2 用例）：面板开合后批注徽标与脚注上标仍贴着目标文本（含**固定高度文档**判别性用例——文档总高度恒定、contentHeight 兜底路径失效，只有 ResizeObserver 修复能通过；修复禁用时偏差 402px 永不收敛）。
- E2E 不调用真实 `claude`/`codex`（统一使用 `tools/mock-agent.mjs` + 自定义命令引擎），也不点击外链（避免真的拉起系统浏览器）；外链仅断言已带 `data-xb-external` 与 CSP，且应用内有 `setWindowOpenHandler`/`will-navigate` 拦截（走 `shell.openExternal`）。

### 手工验证记录

- **R1（沙箱 iframe 可行性）**：用 `r1-demo/main.cjs` 在 `app://xueban` 页面内创建 `blob:` iframe + `sandbox="allow-same-origin"`（无 `allow-scripts`），验证结果 `result.json`：`hasDoc: true`、`hasHighlightAPI: true`、`hlOk: true`（在子 window 的 `CSS.highlights` 注册成功）、`origin/frameOrigin: app://xueban`、`range.toString(): "R1 测试"`。**R1 成立，按架构方案 B 实现**；后续在真实文档中同样验证了父级读取 `contentDocument`、`selectionchange`、`CSS.highlights`、`getClientRects` 全部可用。
  - 实现中发现并修正：父页面 CSP 的 `base-uri 'none'` 会**继承到 blob 子文档**并拦截 `<base href="xueban-asset://…">`（导致相对图片失效）。已把父 CSP 与开发 CSP 改为 `base-uri 'self' xueban-asset:`，子文档 CSP 仍为 `base-uri xueban-asset:`。
- **真实引擎检测**（本机）：UI 显示 `claude ✓ 2.1.337`；设置页：`Claude Code：可用 · v2.1.337`、`Codex：已安装 v0.174.0 · 未登录`、`自定义命令：检测失败：未填写自定义命令模板`；点「重新检测」结果一致。
- **开发模式**：`XUEBAN_DISABLE_GPU=1 pnpm dev` 成功启动 Vite 开发服务（`http://localhost:5173` 返回 200，开发 CSP 已按插件替换为含 `'unsafe-inline' 'unsafe-eval'` / `ws://localhost:*` 版本）与 Electron 窗口；以 `ELECTRON_RENDERER_URL=http://localhost:5173` 启动验证：3 篇示例文档、文档 iframe、相对图片加载、真实 claude 检测均正常。
- **构建**：`pnpm build` 通过（tsc node + tsc web 零错误；产物 `out/main/index.js`、`out/preload/index.js`、`out/renderer/index.html`）。
- **打包产物验证**：`release/win-unpacked/学伴.exe` 独立启动 → 隐私提示 → 加载示例资料库（3 篇）→ 打开 HTML → 相对 SVG 图片加载成功，无页面错误。

### 性能抽测（开发机，仅记录）

| 项 | 结果 |
|---|---|
| 扫描 205 个文件（含子目录、混合后缀） | 约 0.8s（Node 单测实测，含写文件之外扫描耗时） |
| 打开示例 HTML（约 4KB）+ 构建 TextIndex + 叠加层 | 首屏 < 1s（E2E 中等待文档 frame 就绪通常在 1s 内） |
| 96 条单测总耗时（11 文件） | 约 11–13s |
| E2E 全量（`pnpm test:e2e`：build + 11 用例，含 2 次启动、多轮回填迁移、15s 超时用例、写入原文档全链路） | 约 1.2–2m09s（随环境浮动） |
| 打包（`pnpm package`，含 build） | 约 35s；产物 `release/win-unpacked` 约 305MB（第 2 轮重打包：77 个文件合计 319,353,587 字节） |
| 写入节流 | 流式增量约 50ms 合批上报；滚动位置 400ms 去抖上报 |

---

## 7. `data-testid` 约定（供 QA 自动化）

与架构文档 §10.1/§10.6 保持一致，主要稳定定位点：

- 外壳：`app-shell`、`top-bar`、`library-panel`、`right-panel`、`library-switcher`、`library-switcher-item-<id>`、`library-add`、`library-add-menu`、`library-load-sample`、`search-input`、`search-clear`、`search-empty`、`doc-path-label`、`prev-doc`、`next-doc`、`engine-badge`、`font-decrease`/`font-increase`、`theme-toggle`、`settings-open`、`panel-toggle-left`/`panel-toggle-right`、`doc-tree`、`tree-dir`、`doc-item`（`data-doc-key` / `data-relpath` / `aria-current="page"`）、`doc-flat-list`、`recent-item`、`view-toggle-tree`/`view-toggle-flat`
- 空态/引导：`reader-empty`、`onboarding-add-library`、`onboarding-load-sample`、`library-empty`、`scan-error`、`encoding-warning`、`doc-error`
- 阅读器：`doc-frame`（iframe）、`reader-scroll`、`selection-toolbar`、`selection-copy`、`selection-ask`、`ask-bubble`、`ask-bubble-quote`、`ask-bubble-input`、`ask-add-queue`、`ask-send-now`、`ask-bubble-close`、`ask-bubble-no-engine`
- 叠加层：`footnote-marker-<n>`、`margin-marker-<n>`、`selection-pin-<questionId>`、`footnote-popover`、`footnote-popover-content`、`footnote-popover-copy`、`footnote-popover-remove`
- 队列/回答：`queue-tab`、`queue-count`、`queue-send-all`、`queue-stop-all`、`queue-empty`、`queue-list`、`queue-item-<questionId>`（`data-status`）、`queue-item-quote`、`queue-item-question`、`queue-item-status`、`queue-item-source`、`queue-item-edit`、`queue-item-delete`、`queue-interrupted-badge`、`answer-card-<id>`、`answer-status-<id>`（`data-status`）、`answer-text-<id>`、`answer-meta-<id>`、`answer-cancel-<id>`、`answer-retry-<id>`、`answer-error-<id>`、`answer-detail-toggle-<id>`（展开/收起详情）、`answer-error-detail-<id>`（原始详情内容）、`answer-copy-<id>`、`answer-apply-footnote-<questionId>`、`answer-apply-reference-<questionId>`、`answer-apply-margin-<questionId>`（同时带 `data-action="footnote|reference|margin"`、`data-question-id`、`data-active="1|0"`）
- 批注：`tab-queue`、`tab-annotation`、`annotation-tab`、`annotation-empty`、`annotation-card-<annotationId>`（带 `data-ann-id`）、`annotation-card-copy-<id>`、`annotation-card-remove-<id>`、`annotation-stale-group`、`annotation-stale-<id>`（带 `data-ann-id`）、`annotation-stale-copy-<id>`、`annotation-stale-remove-<id>`、`reference-section`、`reference-item-<n>`、`reference-quote-<n>`、`reference-toggle-<n>`、`reference-answer-<n>`、`reference-item-copy-<n>`、`reference-item-remove-<n>`
- 设置：`settings-modal`、`settings-close`、`settings-tab-agent|custom|reading|data`、`engine-option-claude|codex|custom`、`engine-status-claude|codex|custom`、`engine-detect-refresh`、`engine-model-input`、`engine-extraargs-input`、`timeout-input`、`workdir-input`、`engine-concurrency-input`、`custom-template-input`、`custom-stdin-toggle`、`custom-extraargs-input`、`custom-test-run`、`custom-test-output`、`font-scale-select`、`theme-select`、`maxwidth-input`、`recent-enabled-toggle`、`data-dir-label`、`data-clear-annotations`、`data-clear-queue`、`data-clear-all`、`privacy-text`、`app-version`
- 其他：`privacy-notice-modal`、`privacy-ack`、`confirm-dialog`、`confirm-ok`、`confirm-cancel`、`toast`（`data-level`）、`app-loading`

> 多回答场景下，回填按钮使用 **`<动作>-<questionId>`** 命名（如 `answer-apply-footnote-<questionId>`），并同时提供 `data-action` / `data-question-id` / `data-active` 便于稳定选择；错误详情展开按钮为 `answer-detail-toggle-<id>`（避免与 `answer-error-detail-<id>` 前缀冲突）。

---

## 8. 实现说明与架构偏差记录

- **载体方案（R1 结论）**：统一采用 `blob:` + `sandbox="allow-same-origin"` 的 iframe（HTML 与 MD 同一载体），`DocFrame` 封装坐标换算（`transform: scale()` 字号缩放 + `overlayMath`），高亮使用子 window 的 `CSS Custom Highlight API`（`xb-anchor` / `xb-queued` / `xb-note` / `xb-flash`），脚注上标/批注标记/队列锚点为父级 overlay 绝对定位，**不往文档 DOM 插入任何节点**（保持文本偏移稳定）。文档 DOM 中仅由父级挂载事件监听（点击外链/内链、mousedown、selectionchange）。
- **文件组织**：按 lead 指示「务实优先」对架构 154 文件蓝图做了合并：main 侧按职责合并为 `services/*`、`store/*`、`protocol/*`、`agents/*`、`ipc/index.ts`；renderer 侧 `ReaderView.tsx` 承载阅读载体 + 叠加层 + 划词工具条/气泡/浮层/文末参考，`RightPanel.tsx` 聚合队列/回答卡片/批注页签，`SettingsModal.tsx` 聚合四个设置分区，`components/shell/TopBar.tsx`、`components/library/LibraryPanel.tsx`、`components/common/{PrivacyNotice,Feedback}.tsx`、`App.tsx`。功能与 `data-testid` 契约保持完整。
- **状态管理**：`zustand` 两个 store（`appStore` 业务数据 + `uiStore` 浮层/toast/页签等）；事件唯一入口 `api/eventWiring.ts`；main 仍是唯一数据写者，所有变更经 `invoke` 落盘后通过 `ev:statePatch` 回流；乐观更新仅用于回传结果的即时回显（同样会收到 patch）。
- **持久化**：5 个 JSON 文件 + 原子写 + 写队列合并 + 损坏备份；不使用 SQLite。
- **依赖**：严格按架构依赖清单（未引 MUI/Tailwind/AntD）；图标 `lucide-react`；无原生依赖。
- **prompt 安全**：prompt 只走 stdin 或 argv 级 `{prompt}` 替换；`--dangerously-skip-permissions` 在 claude/codex 适配器中过滤；代码中无该参数的实际使用。
- **取消语义**：取消不保存半截回答；取消/失败条目可重试并沿用原锚点；`cancelAll` 后剩余条目保持 `queued`。
- **删除语义**：删除队列条目/清空队列不删除批注（批注带 snapshot 自洽）；移除批注不影响队列；删除资料库保留批注（按 docKey 归属）。
- **序号规则**：每文档独立从 1 递增、不回收；脚注与文末参考共用同一序列；迁移不改号。
- **锚点失效**：解析时 `exact → fuzzy → stale`；stale 由渲染层上报 `annotation:markStale`（仅值变化时落盘），右栏「批注」页出现独立「锚点已失效」分组（任意 form 的 stale 条目），正常条目仍只在对应形式中展示（脚注/文末参考不混入右栏批注卡片）。
- **脚本/工具**：`tools/mock-agent.mjs`（零依赖 mock）、`tools/run-electron-vite.mjs`（清理 `ELECTRON_RUN_AS_NODE` 的启动包装）、`r1-demo/`（R1 验证 demo，已加入 `.gitignore`）。
- **开发 CSP**：`electron.vite.config.ts` 中 `cspDevPlugin` 在 serve 阶段把 `index.html` 的 CSP meta 替换为开发版（放宽 inline/eval/ws），生产仍为严格 CSP。

---

## 9. 目录结构（主要文件）

```text
package.json / pnpm-workspace.yaml / .npmrc
electron.vite.config.ts / electron-builder.yml
tsconfig.json / tsconfig.node.json / tsconfig.web.json
vitest.config.ts / playwright.config.ts
README.md
tools/mock-agent.mjs
tools/run-electron-vite.mjs
sample-library/
  01-视频规格入门.html
  02-渲染管线笔记.md
  02-素材与工具/03-素材清单.md
  assets/diagram.svg
src/shared/            types.ts constants.ts ipc.ts api.ts docKey.ts textIndex.ts anchor.ts prompt.ts
  parsers/             claudeStreamParser.ts codexStreamParser.ts plainTextParser.ts
  __tests__/           docKey textIndex anchor parsers
src/main/              index.ts env.ts window.ts security.ts
  store/               jsonFile.ts stateStore.ts defaults.ts
  services/            scanner.ts libraryService.ts docService.ts encoding.ts questionService.ts annotationService.ts settingsService.ts hash.ts
  protocol/            appProtocol.ts assetProtocol.ts pathGuard.ts mime.ts
  agents/              agentEngine.ts processRunner.ts detect.ts claudeEngine.ts codexEngine.ts customEngine.ts agentRunner.ts
  ipc/                 index.ts
  __tests__…           pathGuard scanner annotationService agents
src/preload/index.ts
src/renderer/index.html
src/renderer/src/      main.tsx App.tsx env.d.ts
  api/                 bridge.ts eventWiring.ts
  store/               appStore.ts uiStore.ts
  reader/              ReaderView.tsx htmlPipeline.ts mdPipeline.ts docTemplate.ts rewriteUrls.ts readerTheme.ts reader.css highlightRegistry.ts overlayMath.ts
  components/          shell/TopBar.tsx library/LibraryPanel.tsx queue/RightPanel.tsx settings/SettingsModal.tsx common/PrivacyNotice.tsx common/Feedback.tsx
  lib/                 excerpt.ts answerMarkdown.ts
  styles/              tokens.css base.css app.css
  __tests__…           overlayMath pipelines
tests/e2e/             helpers.ts app.spec.ts faults.spec.ts
```

---

## 10. 验收与质量（QA 报告与修复回归）

- **独立验收报告**：`docs/QA_REPORT.md`（QA 严过关编写，含 AC-01~AC-16 逐条证据、实跑命令与遗留风险）。
- **QA 截图**：`docs/qa-screenshots/`（01~16 为 QA 走查截图；`fix-*.png` 为本次修复的回归截图：`fix-light-main.png`、`fix-dark-main.png`、`fix-dark-table.png`、`fix-toast-stack.png`、`fix-margin-marker-light.png`、`fix-margin-marker-dark.png`）。
- **QA 测试复跑命令**：

```bash
# QA 单测（2 files / 6 tests）
npx vitest run --config tests/qa/vitest.qa.config.ts
# QA E2E（31 用例：30 通过 + 1 按条件跳过；含打包产物、安全、流式取消、深色对比度、toast/徽标、视觉走查；真实 Claude 默认 skip，需 XUEBAN_REAL_CLAUDE=1）
XUEBAN_DISABLE_GPU=1 npx playwright test --config tests/qa/playwright.qa.config.ts
# 真实 Claude 受控冒烟（仅 1 次调用，按需手动执行）
XUEBAN_DISABLE_GPU=1 XUEBAN_REAL_CLAUDE=1 npx playwright test tests/qa/real-claude.spec.ts --config tests/qa/playwright.qa.config.ts
```

### 本次 QA 缺陷修复（P1×1 + P2×4 + 文档）

| 编号 | 修复内容 | 主要改动 / 验证 |
|---|---|---|
| P1-1 | 深色模式下作者硬编码浅色背景导致正文不可读 | `docTemplate.ts` 首屏写入 `data-xb-dark`；`reader.css` 深色强制 `html/body` 纸底与墨色；新增 `themeReconcile.ts`（仅给现有元素打 `data-xb-dark-surface` / `data-xb-dark-ink`，不增删节点、浅色不生效）；`ReaderView` 在加载/主题切换时调用。QA `theme-contrast.spec.ts`：深色正文对比度 **1.12 → 13.35**（表头 12.3、表格单元 13.35），2 用例通过；`app.spec.ts` 增加正文/表头 ≥4.5 断言 |
| P2-1 | 焦点在文档 iframe 内时 `Esc` 关不掉浮层/工具条 | `ReaderView.handleIframeLoad` 在子文档注册 `keydown`（与 click/mousedown 同生命周期清理），与父级窗口共用 `escapeHandlerRef` 关闭栈。QA `footnote-overlay.spec.ts` 的「焦点在 iframe 内按 Esc」用例通过（`activeElement=IFRAME`、popover count 0） |
| P2-2 | 跨文档回填无去向反馈 | `uiStore` toast 支持 `action`（`data-testid="toast-action"`，约 5s 停留）；`appStore.applyAnnotation` 文案含目标文档名（`已添加到《…》的脚注` / `已改为《…》的…`），跨文档附带「查看」：打开目标文档并按形式定位（脚注/文末参考定位原文或文末条目、侧边批注切批注 Tab 并高亮卡片），**不自动跳转**；同文档保持简洁文案。`ReaderView` 定位支持等待新文档加载后重试；`tests/e2e/crossdoc-feedback.spec.ts` 覆盖全部路径（QA `backfill.spec.ts:163` 旧断言按预期失败，待 QA 更新） |
| P2-3 | toast 堆在右下角遮挡右栏按钮 | `.toasts` 改为固定在**阅读区底部居中**（随左右栏折叠自适应，`max-width` 不超出阅读区），最多同时 3 条（超出丢最旧）、同文案去重并重置计时、默认约 2.2s / 带动作或错误约 5s；容器 `pointer-events:none`，仅 toast/按钮可点。`crossdoc-feedback.spec.ts` 断言 3 条并存时 toast 右边界不超过右栏左边界且位于视口内；截图 `fix-toast-stack.png` |
| P2-4 | 侧边批注标记过小（约 8px）难辨认 | `.margin-marker` 改为 **22px 青绿色圆形徽标 + 白色序号**（主题描边、阴影、hover 放大 1.16×，`title="查看批注"`），仍由 overlay 绝对定位；点击切到右侧「批注」Tab、滚动并高亮（flash）对应卡片（`uiStore.focusAnnotationId` + `RightPanel`/`ReaderView`）；截图 `fix-margin-marker-light.png` / `fix-margin-marker-dark.png`（浅/深色均清晰），`crossdoc-feedback.spec.ts` 验证尺寸与点击行为 |
| P2-5 | README 与事实不一致 | 已更新耗时（`pnpm test` ≈12.5s、`pnpm test:e2e` ≈2m09s，标注本机实测随环境浮动）、打包大小（约 305MB，第 1 轮为 319,352,318 字节、第 2 轮重打包后 319,353,587 字节）、覆盖边界（最近打开/滚动恢复/300ms 阈值/真实 Claude 由 QA 独立用例验证）、已知限制（深色修正边界、Codex 未登录、P0 禁 JS、无拖拽调宽、无签名/图标、未验证项），并新增本节「验收与质量」 |

### 第 2 轮回归修复（P2×1 + P3×2）

| 编号 | 修复内容 | 主要改动 / 验证 |
|---|---|---|
| P2-6 | 高负载下 `claude` 检测被误判「检测超时」，徽标变红、发送禁用，且错误被缓存 30s | `claudeEngine.detect()` / `codexEngine.detect()` 的两次探测（`--version` + 登录态）改为 `Promise.all` **并行**，单次超时 7s；`detect.ts` 的 `PER_ENGINE_TIMEOUT` 4500 → **12000**；**瞬时失败（超时 / 抛异常）不写 30 秒缓存**（`isTransientStatus`：`availability==='error'` 且文案以「检测超时 / 检测失败」开头），并丢弃旧缓存，确定性结果（未安装 / 未登录 / 自定义命令未填）仍缓存；`inflight` 并发复用保留。单测（`agents.test.ts` 新增 7 例）：超时后再次调用会重新探测（`detect` 调用计数 1→2）、异常同样不缓存、ready 命中缓存且 `force=true` 绕过、确定性失败命中缓存、混合场景整体不缓存、并发只探测一次、`PER_ENGINE_TIMEOUT` 区间 10000–12000。新增可选参数 `detectAll(engines, force, { perEngineTimeoutMs })` 仅用于测试缩短等待。实测：本机正常负载下 `claude --version` 与 `claude auth status` 并行总耗时 **1.27s**（修复前串行 + 4.5s 上限在高负载 5.45s/6.68s 时必超） |
| P3-1 | 退出瞬间最后一次写入可能丢失（入队 3 条立刻关窗，重启只剩 2 条） | `src/main/index.ts` 的 `before-quit` 改为可重入安全落盘：首次进入 `killAllProcesses()` + `event.preventDefault()` → 置 `quitPhase='flushing'` → 等 ~120ms（让被杀进程的 close 回调把状态写入排进队列）→ `flushAll()` → 再等 30ms → 再 `flushAll()`，整段以 **2s** 上限兜底 → `quitPhase='done'` 后 `app.quit()` 放行；再次进入 `before-quit` 直接放行（不会卡住、不会循环）。`window-all-closed → app.quit()` 同一路径生效。临时脚本实测（`XUEBAN_DATA_DIR` 独立数据目录 + mock 引擎）：`window.xueban.queue.add` 连续 3 条后**立刻** `app.close()` → `questions.json` 3 条全为 `queued`；重启后界面显示 3 条「退出落盘测试 0/1/2」；第二次 `close()` 耗时 362ms（首次 1.3s 含首启进程收尾），无挂起 |
| P3-1 | 退出瞬间最后一次写入可能丢失（入队 3 条立刻关窗，重启只剩 2 条） | `src/main/index.ts` 的 `before-quit` 改为可重入安全落盘：首次进入 `killAllProcesses()` + `event.preventDefault()` → 置 `quitPhase='flushing'` → 等 ~120ms（让被杀进程的 close 回调把状态写入排进队列）→ `flushAll()` → 再等 30ms → 再 `flushAll()`，整段以 **2s** 上限兜底 → `quitPhase='done'` 后 `app.quit()` 放行；再次进入 `before-quit` 直接放行（不会卡住、不会循环）。`window-all-closed → app.quit()` 同一路径生效 |
| P3-2 | README §10 的 QA E2E 用例数仍写 23 | 已改为「31 用例：30 通过 + 1 按条件跳过」，并同步检测时限表述（功能表 + §引擎检测）与本轮重打包后的实际产物大小 |
| P2-7（用户反馈） | 打开右侧 AI 对话框时批注徽标/脚注上标位置正常，收起后偏到目标文字下方 | 根因：面板开合只改变阅读区（`.doc-stage`/iframe）宽度，不触发 window resize；文字重排后锚点矩形已变，而 markers 状态仍持有旧坐标（文档总高度恰好不变或变化 <1px 阈值时，原有的 contentHeight 触发路径也不会重算）。修复：`ReaderView` 新增对 stage + iframe 的 `ResizeObserver`（双 rAF 等 iframe 内部重排稳定后再测量，"上次宽高"守卫防冗余/循环，cleanup 中 disconnect），回调合并去抖后调用 `recomputeOverlays()`，统一覆盖左栏折叠、右栏折叠、`maxLineWidth` 变更、窗口分屏等宽度变化来源；未改动锚点/TextIndex/批注数据逻辑。回归：新增 `tests/e2e/overlay-reflow.spec.ts` 2 用例（其一用「固定高度夹具」精确复现用户场景——修复前徽标偏离重排后锚点 402px、修复后贴合；另一用例覆盖脚注上标 + 侧边徽标在折叠/展开双向往返后仍贴着目标文本） |

> 遗留项：无未修复的 P1/P2；QA 的 `tests/qa/backfill.spec.ts:163` 断言的是修复前的「无去向反馈」旧行为，按主理人要求未修改 QA 测试，待 QA 更新断言后回归；另 QA 报告 §⑥ 列出的未验证风险（高 DPI、30 分钟内存、codex 登录后真实调用、原生目录选择框取消分支等）仍在，已如实写入「已知限制」。

---

*本 README 由工程师根据实际落地实现与真实测试结果编写；所有已知限制与偏差均已在 §1 / §8 / §10 如实列出。*
