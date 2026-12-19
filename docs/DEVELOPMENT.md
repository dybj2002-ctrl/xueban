# 开发与工程细节

> 本文档承接 README，收录面向贡献者 / 维护者的工程细节：功能范围明细、打包说明、测试覆盖明细、`data-testid` 约定、实现说明与偏差记录、QA 修复历史。产品介绍见根目录 [README](../README.md)。

---

## 1. 功能范围明细（P0，PRD-01 ~ P0-27）

| 模块 | 已实现能力 |
|---|---|
| 资料库 | 添加本地目录（系统目录选择框）、最近 8 个目录下拉切换与移除、一键加载示例资料库、递归扫描（4 类后缀、大小写不敏感、跳过 `node_modules/.git`/隐藏目录、5000 文件 / 5MB 上限）、目录树 / 平铺视图、文件名+相对路径搜索过滤、最近打开（≤10）与滚动位置恢复、目录不存在提示 |
| 阅读器 | HTML 在**沙箱 iframe（`blob:` + `sandbox="allow-same-origin"`，无脚本）** 内渲染，作者 `<style>` 不污染外壳、相对图片/CSS/SVG 可加载、外链走系统浏览器、文档内链接可在应用内打开同库文档；Markdown 走 **GFM** 管线（表格、代码块高亮+横向滚动、任务列表、删除线、相对图片、原始 HTML 清洗）；字号 5 档（缩放保持阅读位置）、主题浅色/深色/跟随系统、正文最大宽度、同目录上一篇/下一篇 |
| 划词与追问 | 选中文字弹「复制 / 追问」工具条；复制走主进程剪贴板；追问气泡（引文预览 ≤60 字、多行输入、`✓` 入队、`↑` 立即发送、`×` 关闭，空输入双按钮禁用、`Ctrl+Enter` = 入队、`Esc` 关闭）；入队后选区浅色高亮 + 气泡形锚点 |
| 队列与回答 | 跨段落/跨文档累积队列、编辑问题、删除、序号重排；全部发送（串行、流式增量、停止全部、单条取消、失败重试）；状态徽标（待发送/生成中/已完成/失败/已取消）、引擎名与耗时；错误中文原因 + 可展开原始详情；中断恢复（`running → queued + interrupted`） |
| 回填与批注 | 脚注上标 `[n]`（overlay 定位，不修改文档 DOM）+ 悬浮 300ms / 点击钉住备注浮层 + 移除；文末「参考与备注」仅汇总 reference 条目（可折叠、复制、移除）；侧边批注在原文处显示 **22px 带序号青绿色圆形徽标**（悬浮查看备注；点击切到右侧「批注」Tab 并滚动/高亮对应卡片）；右侧「批注」页签只展示当前文档 margin 条目，点击卡片滚动回原文并闪烁 1.5 秒；同一回答三选一互斥、换形式即迁移（编号不变）、重复点击幂等/可移除；**跨文档回填时 toast 明确写出目标文档名并提供「查看」按钮**（点击打开目标文档并定位，不自动跳转、不打断当前阅读）；每文档独立序号递增不回收；锚点失效（原文被改）自动降级到「锚点已失效」分组，内容仍可读、不误标 |
| 批注写入原文档 | HTML 文档的顶栏提供「写入原文档」（仅 HTML 显示）与「移除批注」按钮：正文只在批注位置插入角标 `[n]`（hover 弹出问题/回答，纯 CSS 无脚本），全部实质内容汇总到文末「参考与备注（学伴批注）」区块；写入幂等、写前自动在应用数据目录 `embed-backups/<docKey>.html` 保留上一版备份；应用内识别文件里已有的角标并停用对应浮层（避免双标），锚点不受影响（插入节点全部带 `data-xb-skip`，可见文本流不变）；删除应用内批注且该文档已写入时会自动重写文件同步移除；写入统一转存为 UTF-8（自动补 `<meta charset="utf-8">`）；文件用任何浏览器打开都能看到角标、hover 内容与文末区块 |
| 深色模式对比度 | 深色主题下自动修正作者硬编码的浅色背景：`html/body` 强制深色纸底，作者浅色背景的块级/表格/卡片容器（`data-xb-dark-surface`）与作者写死的深色文字（`data-xb-dark-ink`）统一改为深色主题对应色；仅给**现有元素**加属性（不增删/移动节点，不影响锚点偏移），浅色主题下完全不生效。示例 HTML 实测深色正文对比度 **13.35:1**、表头 **12.3:1**（修复前正文 1.12:1） |
| Agent | 自动检测 `claude` / `codex` / 自定义命令（可用·版本 / 未安装 / 已安装未登录 / 检测失败；正常负载下 5 秒内返回，缓慢/重载时最坏约 7–12 秒）；单选切换引擎；模型、附加参数、超时（15–600s）、工作目录；自定义命令模板（`{prompt}` 占位或 stdin、`shell-quote` 拆 argv、**不经 shell**）；设置页「试运行一句」；无可用引擎时禁用发送并引导打开设置 |
| 隐私与数据 | 首次启动隐私提示（记住已读）；设置页固定隐私说明；应用自身零网络请求（`webRequest` 白名单）、零埋点、权限全拒；资料库只读；清除批注 / 清空队列 / 清空全部数据（二次确认） |

### 未实现 / 留待 P1

- 朗读（TTS）、导出带批注 HTML（已由「写入原文档」替代实现）、文档大纲 TOC、批注总览/全局搜索、正文全文搜索
- 重新生成（保留历史版本）、并发 >1、批量重试失败项、书签/已读、学习单元、导入导出批注
- **文档内脚本执行**（P0 明确禁止；P1 再提供显式开关）→ 依赖 JS 的图表类页面当前不渲染图表
- 多标签 / 多窗口、两侧栏拖拽调宽（仅支持折叠）
- 无内置 API Key、不直连模型 HTTP 接口（只调用本机 CLI）

### 已知限制（完整清单）

- **批注写入原文档**：仅支持 HTML 文档（Markdown 不提供写入入口，批注仍保存在应用数据中）；写入会**真实修改原文件**（这是该功能的用途），改写前自动备份到应用数据目录 `embed-backups/<docKey>.html`（滚动保留上一版），也可用「移除批注」按钮把文件恢复为无标记状态；写入统一转存 UTF-8；若原文件被 agent 重新生成，文件里的标记会丢失（应用内批注数据仍在，点「写入原文档」即可重新写入）；在**未打开**的文档里删除批注不会立即改写其文件，下次打开该文档点「写入原文档」同步。
- 本机 `codex` **已安装但未登录**：应用会正确显示「已安装 · 未登录」并引导登录，**不会发起调用**；登录后同一适配器即可使用（解析器已有单测）。codex 登录后的真实调用未验证。
- 应用内不执行文档脚本（P0 安全约束）；依赖 JS 的图表类页面当前不渲染图表。
- 自动化测试默认不调用真实 `claude`/`codex`（避免费用与不稳定）；真实 `claude` 仅做过 QA 的 1 次受控短问答冒烟（`tests/qa/real-claude.spec.ts`，默认 skip），长回答/真实超时/取消未用真实引擎穷举。
- 回答正文按受限 Markdown 展示（纯文本 + 粗体/行内代码/列表/代码块/安全链接），不渲染图片与原始 HTML。
- 拖拽调宽两侧栏未实现（PRD 允许 P1 只做折叠）；无边框自定义标题栏未做。
- 打包产物为未签名版本：`win.signAndEditExecutable: false`，无自定义 exe 图标/版本资源/代码签名。
- **深色模式作者样式修正的边界**：自动覆盖针对「作者浅色背景的块级/表格/卡片容器 + 作者写死的深色文字」；带背景图（`background-image`）的元素与图片/SVG 不参与背景替换（避免破坏图片/渐变），纯内联元素上的作者浅色背景不做改色；如作者用极特殊的混色（如浅底+浅色文字本就低对比）仍可能出现局部低对比。
- `stale` 批注只在右栏「锚点已失效」分组展示；若一条 `reference` 失效，会同时出现在文末参考（带「锚点已失效」标记）与右栏 stale 分组。
- 未验证项：高 DPI（125%/150%）布局与浮层偏移、30 分钟长时阅读内存、原生目录选择框自动化的取消/拒绝分支、50 条批注恢复计时、codex 登录后真实调用（详见 `docs/QA_REPORT.md` §⑥）。

---

## 2. 打包说明（实测）

`pnpm package` = `pnpm build` + `node tools/run-package.mjs`（electron-builder 先输出到临时目录 `.package-tmp-*`，再把 `win-unpacked` 同步到 `release/win-unpacked`；若目标文件被宿主进程占用则原地覆盖 `app.asar`，避免清理旧 `release/` 失败；同步后自动清理临时目录——受管环境里 Node 的 `fs.rmSync` 被批量删除保护拒绝时退回系统命令删除，并顺带清理已退出进程遗留的 `.package-tmp-*`）。已在本机成功产出 `release/win-unpacked/学伴.exe`（**约 305MB**，77 个文件合计 **319,353,587 字节**，其中 `学伴.exe` 188,614,144 字节、`resources/app.asar` 38,630,881 字节，另含 `resources/sample-library/`、`resources/tools/mock-agent.mjs`、`locales/`；运行时还会生成 `debug.log`）。独立启动产物验证通过：隐私提示 → 一键加载示例资料库（3 篇）→ 打开 HTML → 相对 SVG 图片正常显示，`app://xueban/index.html` 正常；QA `tests/qa/packaged.spec.ts` 亦在重建后的产物上通过。

`electron-builder.yml` 中设置了 `win.signAndEditExecutable: false`（未配置代码签名证书时跳过签名与 exe 资源改写；同时规避非管理员 Windows 环境解压 `winCodeSign` 内 macOS 符号链接失败的问题）。若需要自定义 exe 图标/版本资源或签名，可在具备符号链接权限（开发者模式/管理员）的机器上去掉该字段并配置证书。

首次打包时 electron-builder 可能需下载 Electron 发行包，可设置 `ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/`（以及 `ELECTRON_BUILDER_BINARIES_MIRROR=https://npmmirror.com/mirrors/electron-builder-binaries/`）。

### 环境变量（完整）

| 变量 | 作用 |
|---|---|
| `XUEBAN_DATA_DIR` | 覆盖应用数据目录（默认 `%APPDATA%/xueban`）；E2E 用临时目录隔离 |
| `XUEBAN_E2E=1` | E2E 模式（立即显示窗口、跳过非必要动效） |
| `XUEBAN_DISABLE_GPU=1` | 受限/虚拟化/沙箱环境中若 Electron GPU 子进程无法启动，关闭硬件加速与 GPU（含 `--no-sandbox`），仅用于此类环境/CI |
| `XUEBAN_REAL_CLAUDE=1` | 启用真实 Claude 受控冒烟用例（仅 1 次调用，默认 skip） |
| `ELECTRON_RUN_AS_NODE` | 若从 IDE/宿主继承了该变量，`tools/run-electron-vite.mjs` 与 E2E 助手会自动清除它 |

> `pnpm dev` / `pnpm start` 通过 `tools/run-electron-vite.mjs` 启动，会自动剔除可能导致 Electron 以 Node 模式运行的 `ELECTRON_RUN_AS_NODE`。

---

## 3. 测试覆盖明细

### 单元测试（Vitest）— **96 passed / 11 files**

覆盖：`docKey`、可见文本索引与偏移映射、锚点生成/三级降级/fuzzy 打分与短引文防护、claude/codex 流式解析器与 prompt 构造、路径防护（含符号链接逃逸）、扫描器（200+ 文件、隐藏目录、5MB 上限、只读哈希前后一致）、问题/批注服务（幂等、迁移不改号、序号不回收、空回答拒绝）、stateStore 崩溃恢复（running→queued+interrupted、孤儿批注保留、损坏备份、session 过滤）、processRunner（stdin、分段输出、超时 kill、取消、ENOENT）、customEngine（模板解析/占位符/detect）、detectAll（超时/异常的瞬时失败不写 30s 缓存且下次重新探测、确定性结果命中缓存、`force` 绕过、并发复用 `inflight`、`PER_ENGINE_TIMEOUT` 10–12s）、agentRunner（严格串行、失败继续、空输出、超时、cancelAll 剩余保持 queued）、HTML/MD 管线与文档模板（脚本/事件/远程资源清洗、GFM、CSP）、overlayMath（坐标换算、flip、夹取）、批注写入原文档（插入角标 + 文末区块、可见文本流不变、幂等、锚点失效跳过、编码统一 UTF-8、同点多角标编号升序、strip 反向移除）。

> `vitest.config.ts` 使用 `pool: 'forks' + singleFork: true`，避免多 worker 并发写同一个 Vitest 临时文件在 Windows 受限环境触发 EPERM。

### E2E（Playwright + Electron，11 passed）

耗时说明（本机实测，随环境浮动）：`pnpm test` 约 **12.5s**；`pnpm test:e2e` 约 **1.2–2m09s**（含构建）。覆盖边界：最近打开、滚动位置恢复、悬浮 **300ms 阈值**、原生 Esc 焦点、真实 Claude 等由 **QA 独立用例**验证（`tests/qa/`），不在 `tests/e2e/` 断言范围内。

- `tests/e2e/app.spec.ts`（主链路）：自动加载种子资料库 → 目录树 3 篇 / 搜索过滤空态 / 平铺视图 → 打开 HTML（脚本 0 个、CSP 生效、相对 SVG 图片加载成功、作者样式不污染外壳）→ 划词工具条 / 复制（剪贴板回环探测式断言：宿主环境拦截剪贴板时自动跳过并标注）/ Esc → 追问气泡（空输入禁用、引文预览、`✓` 入队且 mock.log 行数 0、队列锚点）→ 切 MD 验证 5×5 表格、`ts` 代码高亮、任务列表勾选、MD 脚本被清洗、相对图片 → 跨文档累积队列 → 全部发送（串行、生成中/待发送、流式非空、回答与问题对应不串位、引擎名与耗时）→ 跨文档回填脚注（toast 含目标文档名 +「查看」动作 → 点击后打开目标文档并闪烁定位）→ 文末参考 / 侧边批注 / 回跳闪烁 / 迁移回脚注（数量与状态矩阵逐步断言、无重复标记）→ 批注徽标点击切批注 Tab 并高亮卡片 → 移除后重新添加序号不回收 → 再积攒一条未发送队列 → 字号/主题切换（深色下作者浅色背景的正文与表头对比度 ≥4.5 断言）→ 折叠右栏无横向滚动 → **原文哈希+mtime+文件列表全程不变** → 重启后恢复上次文档、脚注 `[2]`、3 条队列（1 待发送 + 2 已完成）、切 MD 后侧边批注卡片与批注标记、点击卡片定位无错误提示。
- `tests/e2e/crossdoc-feedback.spec.ts`：当前读 B、对 A 的回答连续切换脚注→文末参考→侧边批注：三条 toast 分别含目标文档名与「查看」；toast 数量 ≤3 且整体位于阅读区底部；点「查看」打开 A 并切到批注 Tab、卡片高亮、批注徽标（22px、含序号）可见；点击原文徽标切回批注 Tab 并高亮卡片；同文档迁移 toast 文案简洁且无「查看」。
- `tests/e2e/faults.spec.ts`（6 用例）：`--fail` 错误卡片 + 中文原因 + 展开详情 + 重试；`--empty` 空输出提示；`--hang` + 超时 15s 自动终止并给出超时原因、期间可取消、失败后仍可切文档；无可用引擎时徽标变红、发送禁用、划词/入队仍可用、引导打开设置；AC-14 外部改写原文后重启 → 脚注不误标、右栏「锚点已失效」分组仍可读、切文档正常；首次启动隐私提示 → 加载示例资料库 → 设置弹窗（自定义命令可用、重新检测、改超时持久化、试运行输出、数据目录/版本/隐私文案、清除队列二次确认）。
- `tests/e2e/embed-annotations.spec.ts`：回填脚注 → 点「写入原文档」→ 原文件出现 `sup[data-xb-ann]` 角标 + 文末「参考与备注」区块 + 样式块且保留原文内容 → 应用内浮层角标消失（无双标）、hover 文件角标弹层可见 → 重复写入幂等 → 删除应用内批注 → 文件自动同步移除全部标记 → 「移除批注」按钮在无标记时禁用 → Markdown 文档不显示写入入口。
- `tests/e2e/overlay-reflow.spec.ts`（2 用例）：面板开合后批注徽标与脚注上标仍贴着目标文本（含**固定高度文档**判别性用例——文档总高度恒定、contentHeight 兜底路径失效，只有 ResizeObserver 修复能通过；修复禁用时偏差 402px 永不收敛）。
- E2E 不调用真实 `claude`/`codex`（统一使用 `tools/mock-agent.mjs` + 自定义命令引擎），也不点击外链；外链仅断言已带 `data-xb-external` 与 CSP，且应用内有 `setWindowOpenHandler`/`will-navigate` 拦截（走 `shell.openExternal`）。

### 手工验证记录

- **R1（沙箱 iframe 可行性）**：用 `r1-demo/main.cjs` 在 `app://xueban` 页面内创建 `blob:` iframe + `sandbox="allow-same-origin"`（无 `allow-scripts`），验证结果 `result.json`：`hasDoc: true`、`hasHighlightAPI: true`、`hlOk: true`（在子 window 的 `CSS.highlights` 注册成功）、`origin/frameOrigin: app://xueban`。**R1 成立，按架构方案 B 实现**；后续在真实文档中同样验证了父级读取 `contentDocument`、`selectionchange`、`CSS.highlights`、`getClientRects` 全部可用。实现中发现并修正：父页面 CSP 的 `base-uri 'none'` 会**继承到 blob 子文档**并拦截 `<base href="xueban-asset://…">`（导致相对图片失效）。已把父 CSP 与开发 CSP 改为 `base-uri 'self' xueban-asset:`，子文档 CSP 仍为 `base-uri xueban-asset:`。
- **真实引擎检测**（本机）：UI 显示 `claude ✓ 2.1.337`；设置页：`Claude Code：可用 · v2.1.337`、`Codex：已安装 v0.174.0 · 未登录`、`自定义命令：检测失败：未填写自定义命令模板`；点「重新检测」结果一致。
- **开发模式**：`XUEBAN_DISABLE_GPU=1 pnpm dev` 成功启动 Vite 开发服务（5173 返回 200）与 Electron 窗口；3 篇示例文档、文档 iframe、相对图片加载、真实 claude 检测均正常。
- **构建**：`pnpm build` 通过（tsc node + tsc web 零错误）。

### 性能抽测（开发机，仅记录）

| 项 | 结果 |
|---|---|
| 扫描 205 个文件（含子目录、混合后缀） | 约 0.8s |
| 打开示例 HTML + 构建 TextIndex + 叠加层 | 首屏 < 1s |
| 96 条单测总耗时（11 文件） | 约 11–13s |
| E2E 全量（build + 11 用例） | 约 1.2–2m09s（随环境浮动） |
| 打包（含 build） | 约 35s；产物约 305MB |
| 写入节流 | 流式增量约 50ms 合批上报；滚动位置 400ms 去抖上报 |

---

## 4. `data-testid` 约定（供 QA 自动化）

- 外壳：`app-shell`、`top-bar`、`library-panel`、`right-panel`、`library-switcher`、`library-switcher-item-<id>`、`library-add`、`library-add-menu`、`library-load-sample`、`search-input`、`search-clear`、`search-empty`、`doc-path-label`、`prev-doc`、`next-doc`、`embed-write`、`embed-remove`、`engine-badge`、`font-decrease`/`font-increase`、`theme-toggle`、`settings-open`、`panel-toggle-left`/`panel-toggle-right`、`doc-tree`、`tree-dir`、`doc-item`（`data-doc-key` / `data-relpath` / `aria-current="page"`）、`doc-flat-list`、`recent-item`、`view-toggle-tree`/`view-toggle-flat`
- 空态/引导：`reader-empty`、`onboarding-add-library`、`onboarding-load-sample`、`library-empty`、`scan-error`、`encoding-warning`、`doc-error`
- 阅读器：`doc-frame`（iframe）、`reader-scroll`、`selection-toolbar`、`selection-copy`、`selection-ask`、`ask-bubble`、`ask-bubble-quote`、`ask-bubble-input`、`ask-add-queue`、`ask-send-now`、`ask-bubble-close`、`ask-bubble-no-engine`
- 叠加层：`footnote-marker-<n>`、`margin-marker-<n>`、`selection-pin-<questionId>`、`footnote-popover`、`footnote-popover-content`、`footnote-popover-copy`、`footnote-popover-remove`
- 队列/回答：`queue-tab`、`queue-count`、`queue-send-all`、`queue-stop-all`、`queue-empty`、`queue-list`、`queue-item-<questionId>`（`data-status`）、`queue-item-quote`、`queue-item-question`、`queue-item-status`、`queue-item-source`、`queue-item-edit`、`queue-item-delete`、`queue-interrupted-badge`、`answer-card-<id>`、`answer-status-<id>`（`data-status`）、`answer-text-<id>`、`answer-meta-<id>`、`answer-cancel-<id>`、`answer-retry-<id>`、`answer-error-<id>`、`answer-detail-toggle-<id>`（展开/收起详情）、`answer-error-detail-<id>`（原始详情内容）、`answer-copy-<id>`、`answer-apply-footnote-<questionId>`、`answer-apply-reference-<questionId>`、`answer-apply-margin-<questionId>`（同时带 `data-action="footnote|reference|margin"`、`data-question-id`、`data-active="1|0"`）
- 批注：`tab-queue`、`tab-annotation`、`annotation-tab`、`annotation-empty`、`annotation-card-<annotationId>`（带 `data-ann-id`）、`annotation-card-copy-<id>`、`annotation-card-remove-<id>`、`annotation-stale-group`、`annotation-stale-<id>`（带 `data-ann-id`）、`annotation-stale-copy-<id>`、`annotation-stale-remove-<id>`、`reference-section`、`reference-item-<n>`、`reference-quote-<n>`、`reference-toggle-<n>`、`reference-answer-<n>`、`reference-item-copy-<n>`、`reference-item-remove-<n>`
- 设置：`settings-modal`、`settings-close`、`settings-tab-agent|custom|reading|data`、`engine-option-claude|codex|custom`、`engine-status-claude|codex|custom`、`engine-detect-refresh`、`engine-model-input`、`engine-extraargs-input`、`timeout-input`、`workdir-input`、`engine-concurrency-input`、`custom-template-input`、`custom-stdin-toggle`、`custom-extraargs-input`、`custom-test-run`、`custom-test-output`、`font-scale-select`、`theme-select`、`maxwidth-input`、`recent-enabled-toggle`、`data-dir-label`、`data-clear-annotations`、`data-clear-queue`、`data-clear-all`、`privacy-text`、`app-version`
- 其他：`privacy-notice-modal`、`privacy-ack`、`confirm-dialog`、`confirm-ok`、`confirm-cancel`、`toast`（`data-level`）、`toast-action`、`app-loading`

> 多回答场景下，回填按钮使用 **`<动作>-<questionId>`** 命名（如 `answer-apply-footnote-<questionId>`），并同时提供 `data-action` / `data-question-id` / `data-active` 便于稳定选择；错误详情展开按钮为 `answer-detail-toggle-<id>`（避免与 `answer-error-detail-<id>` 前缀冲突）。

---

## 5. 实现说明与架构偏差记录

- **载体方案（R1 结论）**：统一采用 `blob:` + `sandbox="allow-same-origin"` 的 iframe（HTML 与 MD 同一载体），`DocFrame` 封装坐标换算（`transform: scale()` 字号缩放 + `overlayMath`），高亮使用子 window 的 `CSS Custom Highlight API`（`xb-anchor` / `xb-queued` / `xb-note` / `xb-flash`），脚注上标/批注标记/队列锚点为父级 overlay 绝对定位，**不往文档 DOM 插入任何节点**（保持文本偏移稳定）。文档 DOM 中仅由父级挂载事件监听（点击外链/内链、mousedown、selectionchange）。
- **文件组织**：按「务实优先」对架构 154 文件蓝图做了合并：main 侧按职责合并为 `services/*`、`store/*`、`protocol/*`、`agents/*`、`ipc/index.ts`；renderer 侧 `ReaderView.tsx` 承载阅读载体 + 叠加层 + 划词工具条/气泡/浮层/文末参考，`RightPanel.tsx` 聚合队列/回答卡片/批注页签，`SettingsModal.tsx` 聚合四个设置分区。功能与 `data-testid` 契约保持完整。
- **状态管理**：`zustand` 两个 store（`appStore` 业务数据 + `uiStore` 浮层/toast/页签等）；事件唯一入口 `api/eventWiring.ts`；main 是唯一数据写者，所有变更经 `invoke` 落盘后通过 `ev:statePatch` 回流；乐观更新仅用于回传结果的即时回显（同样会收到 patch）。
- **持久化**：5 个 JSON 文件 + 原子写 + 写队列合并 + 损坏备份；不使用 SQLite。
- **依赖**：未引 MUI/Tailwind/AntD；图标 `lucide-react`；无原生依赖。
- **prompt 安全**：prompt 只走 stdin 或 argv 级 `{prompt}` 替换；`--dangerously-skip-permissions` 在 claude/codex 适配器中过滤；代码中无该参数的实际使用。
- **取消语义**：取消不保存半截回答；取消/失败条目可重试并沿用原锚点；`cancelAll` 后剩余条目保持 `queued`。
- **删除语义**：删除队列条目/清空队列不删除批注（批注带 snapshot 自洽）；移除批注不影响队列；删除资料库保留批注（按 docKey 归属）。
- **序号规则**：每文档独立从 1 递增、不回收；脚注与文末参考共用同一序列；迁移不改号。
- **锚点失效**：解析时 `exact → fuzzy → stale`；stale 由渲染层上报 `annotation:markStale`（仅值变化时落盘），右栏「批注」页出现独立「锚点已失效」分组（任意 form 的 stale 条目），正常条目仍只在对应形式中展示。
- **浮层重算**：`ReaderView` 对 stage + iframe 挂 `ResizeObserver`（双 rAF 等 iframe 内部重排稳定后再测量，「上次宽高」守卫防冗余/循环），统一覆盖左/右栏折叠、`maxLineWidth` 变更、窗口分屏等宽度变化来源；字号 scale 走 effect 依赖。
- **脚本/工具**：`tools/mock-agent.mjs`（零依赖 mock）、`tools/run-electron-vite.mjs`（清理 `ELECTRON_RUN_AS_NODE` 的启动包装）、`tools/run-package.mjs`（临时目录 + 原地覆盖打包）、`r1-demo/`（R1 验证 demo，已 gitignore）。
- **开发 CSP**：`electron.vite.config.ts` 中 `cspDevPlugin` 在 serve 阶段把 `index.html` 的 CSP meta 替换为开发版（放宽 inline/eval/ws），生产仍为严格 CSP。

---

## 6. QA 修复历史

### 第 1 轮验收修复（P1×1 + P2×4 + 文档）

| 编号 | 修复内容 | 主要改动 / 验证 |
|---|---|---|
| P1-1 | 深色模式下作者硬编码浅色背景导致正文不可读 | `docTemplate.ts` 首屏写入 `data-xb-dark`；`reader.css` 深色强制 `html/body` 纸底与墨色；新增 `themeReconcile.ts`（仅给现有元素打 `data-xb-dark-surface` / `data-xb-dark-ink`，不增删节点、浅色不生效）。QA `theme-contrast.spec.ts`：深色正文对比度 **1.12 → 13.35**（表头 12.3），2 用例通过；`app.spec.ts` 增加正文/表头 ≥4.5 断言 |
| P2-1 | 焦点在文档 iframe 内时 `Esc` 关不掉浮层/工具条 | `ReaderView.handleIframeLoad` 在子文档注册 `keydown`（与 click/mousedown 同生命周期清理），与父级窗口共用 `escapeHandlerRef` 关闭栈。QA 用例通过（`activeElement=IFRAME`、popover count 0） |
| P2-2 | 跨文档回填无去向反馈 | `uiStore` toast 支持 `action`（`data-testid="toast-action"`，约 5s 停留）；`appStore.applyAnnotation` 文案含目标文档名，跨文档附带「查看」：打开目标文档并按形式定位，**不自动跳转**；同文档保持简洁文案。`tests/e2e/crossdoc-feedback.spec.ts` 覆盖全部路径 |
| P2-3 | toast 堆在右下角遮挡右栏按钮 | `.toasts` 改为固定在**阅读区底部居中**（随左右栏折叠自适应），最多同时 3 条（超出丢最旧）、同文案去重并重置计时、默认约 2.2s / 带动作或错误约 5s；容器 `pointer-events:none`，仅 toast/按钮可点 |
| P2-4 | 侧边批注标记过小（约 8px）难辨认 | `.margin-marker` 改为 **22px 青绿色圆形徽标 + 白色序号**（主题描边、阴影、hover 放大 1.16×），仍由 overlay 绝对定位；点击切到右侧「批注」Tab、滚动并高亮对应卡片 |
| P2-5 | README 与事实不一致 | 已更新耗时、打包大小、覆盖边界、已知限制 |

### 第 2 轮回归修复（P2×1 + P3×2）

| 编号 | 修复内容 | 主要改动 / 验证 |
|---|---|---|
| P2-6 | 高负载下 `claude` 检测被误判「检测超时」，徽标变红、发送禁用，且错误被缓存 30s | 两次探测（`--version` + 登录态）改为 `Promise.all` **并行**，单次超时 7s；`PER_ENGINE_TIMEOUT` 4500 → **12000**；**瞬时失败（超时 / 抛异常）不写 30 秒缓存**（并丢弃旧缓存），确定性结果仍缓存；`inflight` 并发复用保留。单测新增 7 例。实测：正常负载下 claude 两探测并行总耗时 **1.27s**（修复前串行 + 4.5s 上限在高负载时必超） |
| P3-1 | 退出瞬间最后一次写入可能丢失（入队 3 条立刻关窗，重启只剩 2 条） | `before-quit` 改为可重入安全落盘：`killAllProcesses()` + `preventDefault()` → 等 ~120ms（让被杀进程的 close 回调把状态写入排进队列）→ `flushAll()` → 再等 30ms → 再 `flushAll()`，整段以 **2s** 上限兜底 → `quitPhase='done'` 后 `app.quit()` 放行。实测：连发 3 条后立刻 `app.close()` → `questions.json` 3 条全为 `queued`；重启后界面恢复 3 条；第二次 close 耗时 362ms，无挂起 |
| P3-2 | README QA 用例计数与实际不符 | 已同步修正 |

### 第 3 轮：用户反馈修复（P2-7）

| 编号 | 修复内容 | 主要改动 / 验证 |
|---|---|---|
| P2-7 | 打开右侧 AI 对话框时批注徽标/脚注上标位置正常，收起后偏到目标文字下方 | 根因：面板开合只改变阅读区宽度、不触发 window resize；文字重排后锚点矩形已变，而 markers 状态仍持有旧坐标（文档总高度恰好不变时 contentHeight 触发路径也失效）。修复：`ReaderView` 新增对 stage + iframe 的 `ResizeObserver`（双 rAF + 上次宽高守卫 + cleanup disconnect），合并去抖后调用 `recomputeOverlays()`；未改动锚点/TextIndex/批注数据逻辑。回归：新增 `tests/e2e/overlay-reflow.spec.ts` 2 用例（固定高度夹具判别性用例——修复前徽标偏离重排后锚点 402px、修复后贴合）；QA 独立复现：修复后标记与批注文字的垂直偏差全程 ≤2.6px |

### 第 4 轮：批注写入原文档 + QA 回归适配

- 新增「批注写入原文档」功能（`embedAnnotations.ts` + `doc:embed` / `doc:stripEmbed` IPC + TopBar 按钮），单测 +8、E2E +1 全绿。
- QA 回归适配：主链路剪贴板断言改为回环探测式（宿主安全环境拦截被测应用剪贴板时自动跳过并标注）；浮层回归用例改轮询收敛式（修复被禁用时永不通过，未削弱断言力）。

> QA 报告全文见 [`docs/QA_REPORT.md`](QA_REPORT.md)（含 AC-01~16 逐条证据、QA 用例复跑命令、遗留风险登记）。
