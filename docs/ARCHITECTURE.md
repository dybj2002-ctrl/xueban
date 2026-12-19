# 学伴（Study Companion / xueban）系统架构设计

| 项 | 内容 |
|---|---|
| 文档版本 | v1.0（对应 PRD v1.0 / 研发 v0.1 MVP） |
| 日期 | 2026-12-17 |
| 作者 | 高见远（架构师） |
| 输入 | `docs/PRD.md`（P0-01~P0-27、AC-01~AC-16、Q1–Q8 已拍板） |
| 目标平台 | Windows 10/11 x64（代码不写死平台，但只为 Windows 验收） |
| 技术栈 | Electron + React 18 + TypeScript + Vite（electron-vite）+ pnpm |
| 应用标识 | 产品名 `学伴`；包名/协议/标识 `xueban`；数据目录 `%APPDATA%/xueban` |
| 任务分解 | 见 `docs/TASKS.md`（12 个有序任务） |
| 图 | `docs/diagrams/class-diagram.mermaid`、`docs/diagrams/sequence-diagram.mermaid` |

> 阅读顺序建议：§1 架构总览 → §2 决策表 → §3 数据契约 → §7 锚点引擎 → §8 Agent 适配层 → §9 IPC。  
> 第 5、7、8 章是实现风险最高的部分，工程师请优先读透再动手。

---

## 1. 架构总览

### 1.1 技术选型与理由

| 决策点 | 选择 | 理由 / 被否决选项 |
|---|---|---|
| 桌面壳 | **Electron 33+**（Chromium 130） | 本机**无 Rust/cargo**，Tauri 不可用；Electron 自带 Chromium，与 PRD 的 Web 技术栈一致；`CSS Custom Highlight API` 在 Chromium 130 可用（锚点方案的关键依赖） |
| 构建 | **electron-vite 2**（main / preload / renderer 三段式） | 官方推荐结构，`pnpm dev` 一条命令起 HMR + 主进程热重启；比裸 Vite + esbuild 少一半胶水。否决：自组装 esbuild 脚本（维护成本高） |
| 包管理 | **pnpm 11** + `.npmrc: node-linker=hoisted` | hoisted 布局让 electron-builder 打包更稳（避免 pnpm 符号链接被打包器漏拷） |
| 渲染层 | **React 18 + TypeScript + 少量 zustand** | 不引 MUI/Tailwind：本项目是自绘的「暖纸阅读器」，手写 CSS 变量 + 三栏布局比穿透组件库主题更快更轻。图标用 `lucide-react`。否决：MUI（体积/主题穿糖成本） |
| 文档载体 | **沙箱子 iframe（`blob:` URL + `sandbox="allow-same-origin"`）** | 见 §5.1，样式零污染 + 脚本零执行 + 父级可读 `contentDocument`（选区/锚点/高亮都能做）。否决方案见 §5.1 对比表 |
| 持久化 | **应用数据目录下的 5 个 JSON 文件**（原子写） | 零原生依赖（SQLite 需要 node-gyp/better-sqlite3，Windows 上有编译风险）；单库 1000 条批注完全够用；2026 年数据量（≤ 数 MB）读写 < 30ms。**否决 SQLite**：见 §4.4 |
| Agent 调用 | 子进程 + **stdin 传 prompt** + `cross-spawn` | 本机 `claude`/`codex` 是 `AppData/Roaming/npm/*.cmd` shim，`child_process.spawn(..., {shell:false})` 直呼会 ENOENT；`cross-spawn` 能解析 shim。→ §8 |
| 进程隔离 | `contextIsolation: true` / `nodeIntegration: false` / `sandbox: true` | preload 只用 `contextBridge` + `ipcRenderer`，不碰 Node API |
| 生产页面来源 | 自定义协议 **`app://xueban/`**（非 `file://`） | `file://` 下 blob iframe 的 origin 是 opaque，父级拿不到 `contentDocument`；自定义协议 origin 稳定、CSP `'self'` 才有意义 |
| 测试 | Vitest（单测）+ Playwright `_electron`（E2E）+ mock agent | 见 §11；全流程断网零费用 |

### 1.2 进程模型与模块边界

```
┌───────────────────────────── main 进程（Node 全能力，唯一数据写者） ─────────────────────────────┐
│ env.ts(数据目录/示例库路径)  security.ts(网络白名单/权限/导航拦截)                                │
│ protocol/: appProtocol(app://)  assetProtocol(xueban-asset://)  pathGuard  mime                  │
│ store/:     jsonFile(原子写/损坏备份)  stateStore(Settings/Session/Library/Reading/Questions/Ann) │
│ services/:  libraryService  scanner  docService  encoding  questionService  annotationService     │
│             settingsService                                                                       │
│ agents/:    agentEngine(接口)  claudeEngine  codexEngine  customEngine  detect                    │
│             processRunner(cross-spawn/killTree/超时)  agentRunner(串行执行器)                     │
│ ipc/:       appIpc libraryIpc docIpc questionIpc annotationIpc settingsIpc agentIpc systemIpc      │
└───────────────────────────────────────── ①②③ ───────────────────────────────────────────────────┘
     ① invoke/handle（请求-应答）   ② webContents.send（事件流）   ③ xueban-asset:// 协议（只读静态资源）
┌────────────── preload（沙箱化，仅 contextBridge + ipcRenderer） ──────────────┐
│ 暴露 window.xueban : XuebanApi（§9.2），事件订阅均返回 unsubscribe               │
└───────────────────────────────────────────────────────────────────────────────┘
┌─────────────────── renderer（React，无 Node 能力，唯一数据读者/视图计算者） ──────────────────┐
│ store/:  sessionStore settings+libraries+currentDoc  questionStore  annotationStore  uiStore     │
│ reader/: DocFrame(iframe 宿主) htmlPipeline mdPipeline rewriteUrls docTemplate                   │
│          reader.css(注入文档) highlightRegistry overlayMath useAnnotationOverlay                 │
│ components/: shell/ library/ selection/ queue/ annotate/ settings/ common/                        │
│ lib/: answerMarkdown(受限MD) excerpt shortcuts                                                    │
└──────────────────────────────────────────────────────────────────────────────────────────────────┘
┌──────────── 文档子 frame（blob: + sandbox="allow-same-origin"，无脚本、无网络） ────────────┐
│ srcdoc 等价 HTML：<base xueban-asset://…> + reader.css + 文档自身 <style> + 正文 DOM          │
└───────────────────────────────────────────────────────────────────────────────────────────────┘
```

**边界铁律**（工程师请当硬约束）：

1. **main 是唯一数据写者**。renderer 不改磁盘、不持有权威状态；一切变更走 `invoke`，变更结果经 `ev:statePatch` 回流。→ 解决"双写不一致"与崩溃丢数据（P0-21）。
2. **renderer 不做文件 IO、不做子进程**。只做 DOM、锚点、渲染、视图状态。
3. **文档内容永不出现在命令行里**（prompt 走 stdin / argv 数组），也永不参与路径拼接（走 `pathGuard`）。
4. **资料库目录只读**：`fs` 写入只发生在 `dataDir`；对 `library.rootPath` 只允许 `readdir/stat/readFile/realpath`。P0-22 由 `pathGuard` + 代码评审保证。
5. **UI 不改文档 DOM**：脚注上标、队列锚点、高亮全部是叠加层（§7.5）——这是锚点方案成立的前提。

### 1.3 目录结构（完整文件清单）

> 相对工作区根目录。`★` = 有实质逻辑、需单测的核心模块。

```
package.json              .npmrc      .gitignore      README.md
electron.vite.config.ts   electron-builder.yml
tsconfig.json             tsconfig.node.json          tsconfig.web.json
vitest.config.ts          playwright.config.ts
docs/PRD.md               docs/ARCHITECTURE.md        docs/TASKS.md
docs/diagrams/class-diagram.mermaid
docs/diagrams/sequence-diagram.mermaid
tools/mock-agent.mjs                                  （零依赖 node 脚本，E2E 用）
sample-library/01-视频规格入门.html                     （内嵌 <style>，引 ./assets/diagram.svg）
sample-library/02-渲染管线笔记.md                       （GFM 表格/代码/任务列表/相对图片）
sample-library/02-素材与工具/03-素材清单.md             （嵌套子目录）
sample-library/assets/diagram.svg

src/shared/                                           （main / preload / renderer 共用，纯 TS，无副作用）
  types.ts            ★ 全部数据契约（§3）
  constants.ts        ★ 上限、默认值、主题枚举、字号档位、通道无关常量
  ipc.ts              ★ IPC 通道常量 + 各通道 payload 类型
  api.ts              ★ XuebanApi 接口（preload 实现 / renderer 消费的类型来源）
  docKey.ts           ★ docKey 生成与归一化
  textIndex.ts        ★ 可见文本索引（§7.1）
  anchor.ts           ★ 锚点生成 / 解析 / 打分（§7.2-7.3）
  prompt.ts           ★ 提问 prompt 构造（§8.8）
  parsers/claudeStreamParser.ts  ★ claude stream-json 行解析（§8.3）
  parsers/codexStreamParser.ts   ★ codex --json 行解析（§8.4）
  parsers/plainTextParser.ts     ★ 自定义命令的原始文本流解析
  __tests__/{docKey,textIndex,anchor,prompt,claudeStreamParser,codexStreamParser}.test.ts

src/main/
  index.ts            ★ 启动编排：env → security → protocol → store.load → window → ipc
  env.ts              ★ dataDir（XUEBAN_DATA_DIR 覆盖 + app.setPath('userData')）、isDev/isE2E、sampleLibraryPath
  window.ts              BrowserWindow 工厂（webPreferences、show-on-ready、尺寸、background）
  security.ts         ★ 权限拒绝、webRequest 白名单、windowOpenHandler、will-navigate 拦截
  store/jsonFile.ts   ★ 原子写(tmp+rename)、损坏备份、串行写队列
  store/defaults.ts     默认 Settings / 空快照
  store/stateStore.ts ★ 五类实体的读/改/落盘 + 崩溃恢复（running→queued）
  store/__tests__/{jsonFile,stateStore}.test.ts
  services/libraryService.ts   ★ add/remove/rescan/recents（含不存在目录提示）
  services/scanner.ts          ★ 递归扫描、过滤、上限、进度
  services/docService.ts       ★ 读文件/解码/指纹/标题/prev-next/阅读状态
  services/encoding.ts         ★ UTF-8 → UTF-16LE/BOM → GB18030 兜底解码
  services/questionService.ts  ★ 队列入队/编辑/删除/清空/序号/状态迁移
  services/annotationService.ts★ 回填/迁移/移除/每文档序号/stale 标记
  services/settingsService.ts  ★ 设置校验与夹取（超时 15–600 等）
  services/__tests__/{scanner,docService,questionService,annotationService}.test.ts
  protocol/appProtocol.ts      ★ app:// 生产静态资源
  protocol/assetProtocol.ts    ★ xueban-asset:// 只读静态资源
  protocol/pathGuard.ts        ★ 路径穿越/符号链接逃逸/空字节防护
  protocol/mime.ts              扩展名 → content-type 白名单
  protocol/__tests__/pathGuard.test.ts
  agents/agentEngine.ts        ★ AgentEngine 接口 + AgentRunInput/AgentStreamEvent 类型
  agents/processRunner.ts      ★ cross-spawn + stdin + 超时 + killTree
  agents/detect.ts             ★ 引擎探测（版本 + 登录态）、5s 超时、缓存
  agents/claudeEngine.ts       ★ claude 适配器
  agents/codexEngine.ts        ★ codex 适配器（未登录不调用）
  agents/customEngine.ts       ★ 自定义命令适配器（shell-quote 拆 argv）
  agents/agentRunner.ts        ★ 串行执行器（并发 1）、取消、重试、状态落盘
  agents/__tests__/{processRunner,customEngine,claudeEngine,codexEngine,agentRunner}.test.ts
  ipc/index.ts                 ★ registerAllIpc(deps)
  ipc/{app,library,doc,question,annotation,settings,agent,system}Ipc.ts
src/preload/index.ts           ★ contextBridge 暴露 window.xueban（唯一 preload 文件）

src/renderer/index.html        （CSP meta + #root）
src/renderer/src/
  main.tsx  App.tsx            ★ 根组件：快照装载 + 恢复上次库/文档
  env.d.ts                     （window.xueban 全局声明）
  styles/tokens.css            ★ 主题 CSS 变量（明/暗）
  styles/base.css.layout.css   （reset + 三栏布局）
  api/bridge.ts                ★ 类型化 window.xueban 访问器
  api/eventWiring.ts           ★ 把 IPC 事件灌进 store（唯一订阅点）
  store/sessionStore.ts        ★ settings/libraries/currentDoc/scroll
  store/questionStore.ts       ★ 队列 + 流式回答
  store/annotationStore.ts     ★ 批注 + 解析结果缓存
  store/uiStore.ts             ★ 面板折叠/浮层/toast/弹窗
  reader/DocFrame.tsx          ★ iframe 宿主 + 叠加层容器
  reader/useDocFrame.ts        ★ 载入/缩放/高度/滚动/坐标
  reader/htmlPipeline.ts       ★ HTML → 安全文档 DOM → buildDocHtml
  reader/mdPipeline.ts         ★ MD → 字符串 → buildDocHtml
  reader/rehypeAssetRewrite.ts   remark/rehype 资源改写插件
  reader/rewriteUrls.ts        ★ URL 重写（相对保留 / 绝对阻断 / 根路径映射）
  reader/docTemplate.ts        ★ 子文档 HTML 模板（base/CSP/样式注入）
  reader/reader.css            ★ 注入子文档的阅读样式（含 ::highlight）
  reader/readerTheme.ts        ★ 主题/字号 → CSS 变量字符串（主文档与子文档共用）
  reader/highlightRegistry.ts  ★ CSS.highlights 注册/清理/闪烁
  reader/overlayMath.ts        ★ 坐标换算与浮层定位（纯函数，可单测）
  reader/useAnnotationOverlay.ts ★ 解析锚点 → markers/highlights 布局
  reader/__tests__/{htmlPipeline,mdPipeline,rewriteUrls,overlayMath}.test.ts
  components/shell/{AppShell,TopBar,EngineBadge}.tsx
  components/library/{LibraryPanel,DocTree,DocFlatList,RecentDocs,SearchBox}.tsx
  components/selection/{useSelectionCapture.ts,SelectionToolbar.tsx,AskBubble.tsx}
  components/queue/{RightPanel,QueueTab,QuestionCard,AnswerCard,AnswerActions,StatusBadge}.tsx
  components/annotate/{AnnotationLayer,FootnoteMarker,FootnotePopover,ReferenceSection,AnnotationTab,AnnotationCard}.tsx
  components/settings/{SettingsModal,AgentSettings,CustomCommandSettings,ReadingSettings,DataPrivacySettings,PrivacyNotice}.tsx
  components/common/{Modal,ConfirmDialog,Toasts,EmptyState,IconButton}.tsx
  lib/{answerMarkdown.ts,excerpt.ts,shortcuts.ts}

tests/e2e/{app.spec.ts,helpers.ts}
```

**文件总数：154 个**
- 配置 / 文档 / 工具 / 示例：21（根配置 11、docs 5、tools 1、sample-library 4）
- 源码：108（`src/shared` 11、`src/main` 34、`src/preload` 1、`src/renderer` 62，含 `index.html`）
- 测试：25（`shared` 6、`main` 12、`renderer/reader` 4、`tests/e2e` 3）

> 单文件普遍在 60~250 行，组件类文件多数 < 150 行；`src/main` 的 34 个源码文件里有 8 个是 10~30 行的 ipc 转发薄层。

---

## 2. 关键架构决策（ADR 摘要）

| # | 决策 | 结论 | 主要代价 / 兜底 |
|---|---|---|---|
| ADR-01 | 文档载体 | 统一走 **sandbox iframe**（HTML 与 MD 都用同一个iframe） | 坐标要换算（§5.7 / §7.5）；兜底：换算失败时脚注退化为「不显示上标、备注仍在右栏失效组可读」 |
| ADR-02 | 主 DOM 不插入任何文档内容 | 高亮用 `CSS Custom Highlight API`；上标用 overlay 绝对定位 | 无 DOM 改动 → 文本偏移永远稳定，锚点不会自伤 |
| ADR-03 | 可见文本流作为唯一坐标系 | 锚点 = `quote + prefix(30) + suffix(30) + start/endOffset + fingerprint` | 三层降级匹配，失配不误标（§7.3） |
| ADR-04 | 持久化 = 5 个 JSON + 原子写 | 不用 SQLite | 数据量大时先按 docKey 分片（§4.4 已留口） |
| ADR-05 | main 为唯一写者，renderer 只读镜像 | 所有写经 `invoke` | 多一次 IPC 往返（<1ms） |
| ADR-06 | prompt 只走 stdin / argv 数组 | 绝不拼 shell 命令行、绝不注入文档内容到 shell | 自定义命令 `{prompt}` 占位符也是 argv 级替换 |
| ADR-07 | 引擎统一为 `AgentEngine` 四件套 | 所有 AI 能力单通道 → mock 可跑全链路（P0-25/§8.6） | codex 未登录时直接引导，不发起调用 |
| ADR-08 | 生产页面走 `app://` 而非 `file://` | 稳定 origin，blob iframe 才可控 | 多一个 15 行的协议注册 |
| ADR-09 | 字号缩放用 `transform: scale` 而不是 CSS `zoom` | 坐标换算确定可验证（§5.7）；`zoom` 的 `getClientRects` 语义跨版本可变 | 需 spacer 高度（模板已处理） |
| ADR-10 | 批注用 snapshot 冗余存储 | 删除队列条目不丢批注内容 | 数据略冗余（可接受） |
| ADR-11 | 批注与资料库解耦：按 `docKey`（根路径+相对路径哈希）归属 | 删库保留批注，重新添加同目录批注自动回归（Q8） | docKey 与磁盘路径绑定；换盘符视为新文档（标注为降级） |
| ADR-12 | 文档内脚本一律不执行，且**连 `<script>` 节点都删掉** | 三重保险：DOMPurify + 子文档 CSP + sandbox | 图表类页面不可用（PRD 已确认 P1 再开开关） |

---

## 3. 共享数据契约（`src/shared/types.ts` 完整草案）

```ts
// ============ 基础 ============
export type DocKind = 'html' | 'md';
export type EngineId = string;            // 'claude' | 'codex' | 'custom'
export type AnnotationForm = 'footnote' | 'reference' | 'margin';

// ============ 资料库 ============
export interface Library {
  id: string;             // uuid v4
  rootPath: string;       // 绝对路径，保留盘符原样
  name: string;           // basename
  addedAt: number;        // epoch ms
  lastUsedAt: number;
}

export interface DocEntry {                 // 扫描结果（不落盘，按库重算）
  docKey: string;
  relPath: string;                          // 相对资料库根，'/' 分隔
  dirRelPath: string;                       // 所在目录相对路径，根为 ''
  name: string;                             // '01-规格说明.html'
  displayName: string;                      // '01-规格说明'
  kind: DocKind;
  ext: string;                              // 'html'|'htm'|'md'|'markdown'
  size: number;
  mtimeMs: number;
}

export interface ScanResult {
  libraryId: string;
  docs: DocEntry[];
  truncated: boolean;            // 命中 5000 文件上限
  skippedTooLarge: number;       // >5MB
  skippedUnsupported: number;
  durationMs: number;
}

export interface DocReadingState {           // 按 docKey
  docKey: string;
  lastOpenedAt: number;
  scrollTop: number;
  nextNoteNumber: number;        // 脚注/文末参考共用的下一个序号（不回收）
}

export interface DocPayload {                // doc:open 的返回值
  docKey: string; libraryId: string; relPath: string; name: string; displayName: string;
  kind: DocKind; ext: string;
  title: string;
  raw: string;                   // 已解码的原始文本
  encoding: string;              // 'utf-8' | 'utf-16le' | 'gb18030' ...
  encodingFallback: boolean;     // true → 界面提示「可能显示异常」
  size: number; mtimeMs: number; fingerprint: string;
  reading: DocReadingState | null;
  prevRelPath: string | null; nextRelPath: string | null;
}

// ============ 锚点 ============
export interface Anchor {
  quote: string;        // 归一化引文（空白折叠）
  prefix: string;       // 引文前 ≤30 字
  suffix: string;       // 引文后 ≤30 字
  startOffset: number;  // 可见文本流偏移
  endOffset: number;
  fingerprint: string;  // 采集时刻的文档指纹
  createdAt: number;
}

// ============ 提问与回答 ============
export type QuestionStatus = 'queued' | 'running' | 'done' | 'error' | 'cancelled';

export type EngineErrorKind =
  | 'not-installed' | 'not-logged-in' | 'timeout' | 'cancelled'
  | 'exit-code' | 'empty-output' | 'spawn-failed' | 'invalid-config' | 'unknown';

export interface ErrorInfo {
  kind: EngineErrorKind;
  message: string;      // 中文可读摘要（界面直接显示）
  detail?: string;      // 原始错误尾部（≤800 字，可展开）
}

export interface AnswerRecord {
  text: string;
  engineId: EngineId; engineName: string; modelSnapshot?: string;
  startedAt: number; finishedAt: number; durationMs: number;
}

export interface QuestionItem {
  id: string;
  libraryId: string; relPath: string; docKey: string;
  anchor: Anchor;
  question: string;
  status: QuestionStatus;
  engineId: EngineId; engineName?: string;
  answer?: AnswerRecord;
  error?: ErrorInfo;
  interrupted?: boolean;      // 崩溃恢复时置 true（「上次发送被中断」）
  seq: number;                // 单调创建序号（稳定排序；显示序号用列表位置）
  createdAt: number; sentAt?: number; finishedAt?: number;
}

// ============ 批注 ============
export interface AnnotationSnapshot { quote: string; question: string; answerText: string; }

export interface Annotation {
  id: string;
  questionId: string;         // 一条回答最多一条批注（P0-20）
  libraryId: string; relPath: string; docKey: string;
  anchor: Anchor;
  form: AnnotationForm;
  number: number;             // 每文档递增；脚注与文末参考共用（PRD 假设 #4）
  snapshot: AnnotationSnapshot;
  stale?: boolean;            // 锚点失效（P0-21 降级）
  createdAt: number; updatedAt: number;
}

// ============ 引擎 ============
export type EngineAvailability = 'ready' | 'not-installed' | 'not-logged-in' | 'error';

export interface EngineStatus {
  id: EngineId; name: string;       // 'claude' | 'Claude Code'
  availability: EngineAvailability;
  version?: string; message?: string; checkedAt: number;
}

export interface EngineConfigClaude { model: string; extraArgs: string; }
export interface EngineConfigCodex  { model: string; extraArgs: string; }
export interface EngineConfigCustom {
  commandTemplate: string;              // 如 'node tools/mock-agent.mjs --delay 500'
  passPromptVia: 'stdin' | 'arg';       // 模板含 {prompt} 时自动按 arg 处理
  extraArgs: string;
}

// ============ 设置与会话 ============
export interface Settings {
  activeEngineId: EngineId;
  engines: { claude: EngineConfigClaude; codex: EngineConfigCodex; custom: EngineConfigCustom };
  timeoutSec: number;            // 默认 120，夹取 15..600
  workDir: string | null;        // null → dataDir（不默认用资料库根，PRD 假设 #16）
  concurrency: 1;                // P0 固定 1（字段保留，UI 置灰）
  fontScaleLevel: 1 | 2 | 3 | 4 | 5;   // 0.9 / 1.0 / 1.08 / 1.18 / 1.30，默认 3
  theme: 'light' | 'dark' | 'system';
  maxLineWidth: number;          // 默认 780
  privacyNoticeAck: boolean;
  recentEnabled: boolean;        // 最近打开记录开关（P0-05）
  showLibraryPanel: boolean; showRightPanel: boolean;
}

export interface SessionState {
  recentLibraryIds: string[];    // ≤8
  lastLibraryId: string | null;
  lastDocRelPath: string | null;
}

// ============ 快照与事件 ============
export interface AppSnapshot {
  appVersion: string; dataDir: string; startedAt: number;
  settings: Settings; session: SessionState; libraries: Library[];
  reading: Record<string, DocReadingState>;     // docKey → state
  questions: QuestionItem[];
  annotations: Annotation[];
  engines: EngineStatus[];
  warnings: string[];            // 启动告警（数据文件损坏等）
}

export type StatePatch =
  | { entity: 'settings'; value: Settings }
  | { entity: 'libraries'; libraries: Library[]; session: SessionState }
  | { entity: 'question'; value: QuestionItem }
  | { entity: 'question-removed'; id: string }
  | { entity: 'annotation'; value: Annotation }
  | { entity: 'annotation-removed'; id: string }
  | { entity: 'reading'; docKey: string; value: DocReadingState }
  | { entity: 'engines'; value: EngineStatus[] };

export interface AgentDeltaEvent { questionId: string; text: string; seq: number; }
export interface AgentStatusEvent {
  questionId: string; status: QuestionStatus;
  engineId?: EngineId; engineName?: string;
  finalText?: string;            // done 时的权威全文（覆盖增量拼接结果）
  durationMs?: number; startedAt?: number; finishedAt?: number;
  error?: ErrorInfo;
}
export interface ScanProgressEvent { libraryId: string; scanned: number; total?: number; }
export interface ToastPayload { level: 'info' | 'success' | 'warn' | 'error'; message: string; }

// ============ 入参 ============
export interface NewQuestionInput {
  libraryId: string; relPath: string; docKey: string;
  anchor: Anchor; question: string;
  sendNow?: boolean;             // ↑ 立即发送
}
export type ClearScope = 'annotations' | 'queue' | 'all';
```

**docKey 规则**（`src/shared/docKey.ts`）：

```ts
export type HashHex = (input: string) => string;      // 由调用方注入（main 用 node:crypto sha1）

export function normalizeRoot(p: string): string {          // C:\Study\x → c:/study/x
  return p.replace(/\\/g, '/').replace(/\/+$/,'').toLowerCase();
}
export function makeDocKey(rootPath: string, relPath: string, hash: HashHex): string {
  return 'd' + hash(`${normalizeRoot(rootPath)}:${relPath}`).slice(0, 16);
}
```
> `src/shared/docKey.ts` 保持**零 Node 依赖**（renderer 也能 import）：hash 函数由调用方传。main 侧 `libraryService`/`scanner` 用 `createHash('sha1').update(s).digest('hex')` 包一个 `hashHex` 传进来。
- docKey **只由「库根 + 相对路径」决定**，与 `library.id` 无关 → 删库/重新添加同目录，批注自动回归（Q8）。
- Windows 大小写不敏感：路径整体小写后哈希，避免 `D:\Study` 与 `d:\study` 生成两个 key。

---

## 4. 持久化设计

### 4.1 文件布局（全部在 `dataDir`）

```
<dataDir>/                       # 默认 app.getPath('userData')；XUEBAN_DATA_DIR 或 XUEBAN_E2E 时改为临时目录
  settings.json      { "version":1, "settings": Settings }
  libraries.json     { "version":1, "libraries": Library[], "session": SessionState }
  reading.json       { "version":1, "docs": { [docKey]: DocReadingState } }
  questions.json     { "version":1, "nextSeq": number, "questions": QuestionItem[] }
  annotations.json   { "version":1, "annotations": Annotation[] }
  backups/           # 损坏文件备份 <name>.<epoch>.corrupt.json
```

- `env.ts` 在 `app.whenReady()` 之前：若 `process.env.XUEBAN_DATA_DIR` 存在 → `app.setPath('userData', dir)` 且 `dataDir = dir`（Chromium 缓存/IndexedDB 也一起隔离，测试互不污染）。
- `XUEBAN_E2E=1` 时额外：`show:true` 立即显示、禁用动画、跳过首启引导弹窗（不跳过逻辑校验）。

### 4.2 原子写与损坏恢复（`store/jsonFile.ts`）

```ts
export async function readJsonFile<T>(path: string, fallback: T): Promise<{ data: T; corrupt?: boolean }> {
  try {
    const txt = await fs.readFile(path, 'utf8');
    return { data: JSON.parse(txt) as T };
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return { data: fallback };
    await backupCorrupt(path);                 // → backups/<name>.<ts>.corrupt.json（尽力而为）
    return { data: fallback, corrupt: true };  // 调用方把告警塞进 AppSnapshot.warnings
  }
}

// 写：同目录 tmp → fsync → rename（Windows 上 rename 可原子覆盖目标）
export async function writeJsonFile(path: string, data: unknown): Promise<void> {
  const tmp = path + '.tmp';
  const fd = await fs.open(tmp, 'w');
  try { await fd.writeFile(JSON.stringify(data)); await fd.sync(); } finally { await fd.close(); }
  await fs.rename(tmp, path);
}
```
- **写队列**：每文件一条串行 Promise 链（`pending = pending.then(()=>write())`），并做 50ms 合并（同一文件短时间多次变更只落最后一次），但**关键时机强制 flush**：入队、发送状态变化、回答完成/失败、回填/迁移/移除、设置变更、退出前（`will-quit` 同步等待 flush 完成，最长 500ms）。
- 单次写入 < 5ms（≈1000 条批注的 JSON 约 400KB），满足 PRD「立即落盘」。

### 4.3 崩溃恢复（`store/stateStore.ts: load()`）

1. 读 5 个文件；损坏 → 备份 + 空值 + `warnings.push('数据文件 xxx 已损坏，已备份为 …')`（**绝不阻止启动**）。
2. 遍历 questions：`status === 'running'` → 改 `status='queued'`、`interrupted=true`、`sentAt=undefined`（P0 重启恢复 + 「上次发送被中断」提示）。
3. 校验不一致数据：批注的 `questionId` 指向不存在的问题（用户删了队列）→ **保留批注**（snapshot 自洽）；批注 `form` 非法、`number` 缺失 → 修补为 `margin` / `max(number)+1`。
4. `reading.docs` 记录数 > 2000 → 按 `lastOpenedAt` 保留最新 2000 条（防无限增长）。
5. `session.recentLibraryIds` 里已不存在的 library → 过滤；`lastLibraryId` 不存在 → `lastDocRelPath=null`，启动后显示空态/「目录不存在」。

### 4.4 为什么不用 SQLite（并在什么情况下改主意）

- 需求数据量：单库 1000 条批注 ≈ 400KB JSON，读取 5~15ms，写入 5ms → 远低于 PRD 的 800ms/恢复预算。
- 风险：`better-sqlite3` 需要 node-gyp + VS Build Tools（本机未验证），Electron ABI 需要 `electron-rebuild`，是 Windows 上最常见的"装不上"事故点。
- 改主意的条件 & 预留口：若单库批注 > 2 万条，`stateStore` 的读写接口不变，可把 `annotations.json` 拆成 `annotations/<docKey>.json` 分片（`jsonFile` 已是按路径读写的通用层）——**无需改任何上层代码**。

---

## 5. 文档加载与安全渲染

### 5.1 载体方案对比与结论

| 维度 | A) DOMPurify 清洗后插入主 DOM + 样式作用域化 | B) sandbox iframe（**采用**） |
|---|---|---|
| 文档 CSS 是否污染外壳 | 需用 PostCSS 重写全部选择器（`body{}`、`*{}`、`:root{}`、`@media`、`@font-face`、`position:fixed` 仍可能覆盖/遮挡应用 UI）——**理论上可做，实际上总会漏** | **绝对隔离**（独立 document），零成本 |
| 脚本执行 | 靠清洗（DOMPurify 很稳，但任何 `dangerouslySetInnerHTML` 都要求 100% 正确） | 双重阻断：`sandbox` 无 `allow-scripts` + 子文档 CSP `script-src 'none'` + 已删除 `<script>` 节点 |
| 外链导航 | 需事件拦截 | iframe 无 `allow-top-navigation` / 无 `allow-popups`，天然跳不出去（仍需拦截避免 iframe 自身导航） |
| 相对图片/CSS/字体 | 需自定义协议 + 改写 | 同（`<base href="xueban-asset://…">`） |
| 父级能否读 `contentDocument` | 可以 | **可以**（`blob:` 继承父级 origin + `allow-same-origin`），见下 |
| 选区 / 高亮 / 上标 | 直接可用 | 需一次坐标换算（§5.7），`CSS.highlights` 注册在子 window |
| 高度自适应 | 天然 | 需 `scrollHeight` 回填 + ResizeObserver |
| 成本 | 低 | 中（局部封装在 `DocFrame`） |

**结论：B（iframe）**。理由：把"CSS 不污染 + 脚本不执行 + 导航不逃逸"三件事从"靠代码纪律"变成"靠浏览器机制"。代价（坐标换算）被完全封装在 `useDocFrame` + `overlayMath` 两个文件里，且换算数学是纯函数、可单测。

**具体形态（三条硬性细节）**：

```ts
const blob = new Blob([docHtml], { type: 'text/html' });
const url  = URL.createObjectURL(blob);
iframe.setAttribute('sandbox', 'allow-same-origin');  // ← 只有这一个 flag！必须写在 src 之前
iframe.setAttribute('referrerpolicy', 'no-referrer');
iframe.src = url;                                     // 切换文档时 revokeObjectURL 旧的
```
- **为什么用 `blob:` 而不是 `srcdoc`**：`srcdoc` 的 `frame-src` CSP 判定在各版本行为不一致（有被父级 CSP 拦掉的风险）；`blob:` 在 `frame-src 'self' blob:` 下确定放行，且 origin 继承父级（配合 `app://xueban` 生产源）。
- **为什么用 `sandbox="allow-same-origin"` 而不是不加 sandbox**：不加则 `contentDocument` 可读但脚本可执行；加了 `allow-scripts` 则会拿到 `allow-same-origin + allow-scripts` 这一被浏览器警告的"可自救"组合。我们只要 `allow-same-origin`：**无脚本**（`allow-scripts` 缺席）但**父级可读 DOM**。
- 子文档自身再叠一层 `<meta http-equiv="Content-Security-Policy">`（§5.5），即使 sandbox 属性被误改也不会执行脚本。

### 5.2 组装管线

**HTML（`reader/htmlPipeline.ts`）**

```
raw(string)
 ├─ 1. new DOMParser().parseFromString(raw,'text/html')      // 不执行脚本、不加载资源（inert document）
 ├─ 2. title = <title> 文本 || 首个 <h1> 文本 || displayName
 ├─ 3. collectHeadStyles(dom)
 │       · 所有 <style> 元素（head+body 都收）的 textContent
 │       · <link rel="stylesheet" href>  → rewriteUrl() 后保留（指向 xueban-asset://）
 │       · 从 body 里移除这些 <style>/<link>（统一挪进 <head>）
 ├─ 4. stripDangerous(dom)：删除以下节点整棵
 │       script / iframe / frame / frameset / object / embed / applet / base / meta(http-equiv=refresh)
 │       link(rel = preload|prefetch|dns-prefetch|preconnect|modulepreload|icon|manifest)
 │       form  → 保留子节点，去标签（避免误提交）；input/button/select/textarea 只保留 disabled 展示
 │       template / noscript  → 删除（noscript 内容在有脚本环境下无意义）
 ├─ 5. rewriteUrls(dom, ctx)：§5.3 规则表（img/src、srcset、svg image、link/href、a/href、video/audio/source 删）
 ├─ 6. bodyHtml = DOMPurify.sanitize(dom.body.innerHTML, SANITIZE_CONFIG)
 │       · 白名单标签（DOMPurify 默认 + style 已单独处理，FORBID_TAGS: ['style','link','form','input'...]）
 │       · FORBID_ATTR: ['srcset'? 保留但已重写]、'target'
 │       · ALLOW_DATA_ATTR: true，ALLOW_UNKNOWN_PROTOCOLS: false
 └─ 7. buildDocHtml({ kind:'html', title, docDir, headStyles, bodyHtml, themeVars })
```

**Markdown（`reader/mdPipeline.ts`）**：`unified` 处理器链，产出字符串后同样进 `buildDocHtml`。

```ts
unified()
  .use(remarkParse)
  .use(remarkGfm)
  .use(remarkRehype, { allowDangerousHtml: true })     // MD 里的原始 HTML 先落地
  .use(rehypeRaw)                                      // 再解析成节点
  .use(rehypeSanitize, MD_SCHEMA)                      // 白名单（关键：允许 code 的 language-* class / input checkbox）
  .use(rehypeAssetRewrite, { libraryId, docDir })      // 相对 src 保留，绝对 src 删除
  .use(rehypeHighlight, { detect: false })             // 只在 Sanitize 之后加 class，避免被洗掉
  .use(rehypeStringify)
  .processSync(raw).toString()
```
- `MD_SCHEMA` 必须显式允许：`code` 的 `className: /^language-./`、`input`（`type=checkbox|disabled|checked`）、`a[href]`、`img[src|alt|title]`、`table/thead/tbody/tr/th/td`、`del`、以及 `rehype-raw` 产生的标签走同一套白名单（= 用 `defaultSchema` 扩展，**不放行 `style`/`class` 到任意标签**）。
- 任务列表勾选状态只读（`disabled`）：`remark-gfm` 会产出 `<input type=checkbox disabled>`。
- 代码块横向滚动由 `reader.css` 处理：`pre { overflow-x:auto } pre code { white-space:pre }`。

**`buildDocHtml` 产出的子文档模板（`reader/docTemplate.ts`）**

```html
<!doctype html><html lang="zh-CN" data-xb-kind="{{kind}}"><head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="{{docCsp}}">
<meta name="referrer" content="no-referrer">
<base href="xueban-asset://{{libraryId}}/{{docDirUrlEncoded}}">
<style id="xb-theme">{{themeVars}}</style>
<style id="xb-reader">{{readerCss}}</style>
<style id="xb-doc-style">{{headStyles}}</style>   <!-- MD 时为空；HTML 时是文档自身样式，放最后让作者样式优先 -->
</head>
<body class="xb-doc xb-kind-{{kind}}">
<div id="xb-doc-root" class="xb-doc-root">{{bodyHtml}}</div>
<div id="xb-doc-end"></div>
</body></html>
```

### 5.3 URL 重写规则表（`reader/rewriteUrls.ts`）

| 出现位置 | 输入 | 输出 | 说明 |
|---|---|---|---|
| `img/src`、`img/srcset`、`source/src`、`video/audio` 的 `src` | 相对路径 `./img/a.png`、`../x.png` | **原样保留** | 由 `<base>` 解析到 `xueban-asset://libId/docDir/…` |
| 同上 | `/img/a.png`（根绝对） | `xueban-asset://{{libraryId}}/img/a.png` | 映射到资料库根 |
| 同上 | `http(s)://…`、`//…`、`data:` | **删除该属性**（不请求）+ 记入 `blockedRemote[]` | 满足"不发起远程请求"；`data:` 保留（内联图，无网络） |
| 同上 | `file://`、`C:\…`、`\\server\…` | 删除 | 防止读任意本地文件 |
| `a/href` | `http(s)://`、`mailto:`、`//…` | 保留，加 `data-xb-external="1"` | 点击由父级拦截 → `shell.openExternal` |
| `a/href` | 相对路径（同库文档） | 保留 `data-xb-internal="1"` | **P0 可选加分**：若目标在同库且是 html/md → 应用内打开；否则忽略（见 §5.8） |
| `a/href` | `javascript:`、`data:`、其他 | 删除 `href` | — |
| 任意属性 | `srcdoc`、`formaction`、`xlink:href` 的脚本协议 | 删除 | DOMPurify 兜底 |
| `<link rel=stylesheet href>` | 相对路径 | 保留 | 由 `<base>` 解析；`style-src` 已放行 `xueban-asset:` |

### 5.4 自定义协议

**`app://`（生产页面）** — 必须在 `app.whenReady()` **之前**声明权限：

```ts
protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } },
  { scheme: 'xueban-asset', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } },
]);
// ready 之后：
protocol.handle('app', (req) => { /* out/renderer 下的静态文件，pathGuard 校验 */ });
```
生产：`win.loadURL('app://xueban/index.html')`；开发：`win.loadURL('http://localhost:5173')`（electron-vite 提供 `ELECTRON_RENDERER_URL`）。
> `standard: true` 是必需的：只有 standard scheme 才有 host 与标准的相对 URL 解析（`<base href>` 靠它工作）。

**`xueban-asset://`（文档资源）** — `protocol/assetProtocol.ts`：

```ts
protocol.handle('xueban-asset', async (request) => {
  const url = new URL(request.url);            // xueban-asset://<libraryId>/<relPath>
  const libraryId = url.hostname;              // → 小写化的 uuid，安全
  const library = libraryService.find(libraryId);
  if (!library) return new Response('', { status: 404 });
  const rel = decodeURIComponent(url.pathname).replace(/^\/+/, '');
  const abs = await pathGuard.resolveSafe(library.rootPath, rel);   // null = 拒绝
  if (!abs) { log('asset blocked', rel); return new Response('', { status: 403 }); }
  if (!mime.isAllowed(abs)) return new Response('', { status: 403 });
  return net.fetch(pathToFileURL(abs).toString(), { bypassCustomProtocolHandlers: true });
});
```
- **`pathGuard.resolveSafe(root, rel)`**：① 含 `\0` → 拒；② `path.resolve(root, rel)` 后必须 `startsWith(realRootOf(root) + path.sep)`（防 `..` 与 `../`）；③ `fs.realpath()` 后再做一次前缀校验（防符号链接逃逸）；④ 拒绝目录、拒绝非常规文件。→ 单测覆盖：`../../etc/passwd`、`C:\Windows\...`、`a/../../b`、符号链接指向库外、空字节。
- **`mime.isAllowed`** 白名单：`.png .jpg .jpeg .gif .webp .avif .svg .bmp .ico .css .woff .woff2 .ttf .otf .eot .json?(否)`；**明确拒绝 `.html/.htm/.js/.mjs/.ts/.exe`**（纵深防御：即便 CSP 被绕，也拿不到可执行内容）。SVG 允许（会以 `image/svg+xml` 提供，作为 `<img>` 加载时不执行脚本；作为 `<link>`/`object` 不可能因为被删）。
- 响应头附加 `Cache-Control: no-store`（文件可能被外部编辑）与 `X-Content-Type-Options: nosniff`。

### 5.5 CSP

**主文档（`src/renderer/index.html` meta）— 生产**：

```
default-src 'none';
script-src 'self';
style-src 'self' 'unsafe-inline';
img-src 'self' data: xueban-asset:;
font-src 'self' data:;
connect-src 'self';
frame-src 'self' blob:;
worker-src 'none';
object-src 'none';
media-src 'none';
base-uri 'none';
form-action 'none';
```
**开发**（由 `electron.vite.config.ts` 里一个 `transformIndexHtml` 插件在 `command==='serve'` 时替换 meta）追加：
`script-src 'self' 'unsafe-inline' 'unsafe-eval'`（Vite/React Refresh 需要）、`connect-src 'self' ws://localhost:* http://localhost:*`、`style-src 'self' 'unsafe-inline'`。

**子文档（`docCsp`，写进 blob HTML 的 meta）**：

```
default-src 'none';
img-src xueban-asset: data:;
style-src 'unsafe-inline' xueban-asset:;
font-src xueban-asset: data:;
script-src 'none';
connect-src 'none';
frame-src 'none';
object-src 'none';
media-src 'none';
form-action 'none';
base-uri xueban-asset:;
```
> 子文档还会叠加父文档 CSP（srcdoc/blob 继承）+ `sandbox`。三层任一层生效即达成 P0-06。

### 5.6 主进程侧的网络白名单（`security.ts`）

```ts
session.defaultSession.webRequest.onBeforeRequest((d, cb) => cb({ cancel: !isAllowedUrl(d.url) }));
// isAllowedUrl: app:// / xueban-asset:// / blob: / data: / devtools: / (dev) http://localhost:5173 + ws://localhost:5173
// 其余（含所有 https://）一律 cancel 并写日志 acc.log
session.defaultSession.setPermissionRequestHandler((_wc, _perm, cb) => cb(false));  // 剪贴板读/通知/媒体… 全拒
win.webContents.setWindowOpenHandler(({ url }) => { if (isHttp(url)) shell.openExternal(url); return { action:'deny' }; });
win.webContents.on('will-navigate', (e, url) => { if (url !== currentAppUrl) { e.preventDefault(); } });
```
→ 满足 P0-27「应用自身不发起网络请求、不埋点」；`crashReporter` 不启动。断网下除问答外全部功能可用。

### 5.7 字号缩放与坐标换算（关键数学）

**为什么不用 CSS `zoom`**：`zoom` 下 `Range.getClientRects()` 返回的是缩前还是缩后坐标，Chromium 各版本行为曾经变过（125 前后实现重写），我们无法在本机之外保证。→ 改用 **`transform: scale()`**，语义确定：**transform 不影响布局，只在合成阶段缩放**，因此

- iframe 内部一切测量（`getClientRects`、`scrollHeight`）都在**未缩放坐标系**；
- 视觉位置 = `父级元素矩形 + 内部坐标 × scale`。

**DOM 结构（`DocFrame.tsx`）**：

```
<article class="reader-scroll" ref={scrollRef}>            // 唯一滚动容器（overflow-y:auto）
  └ <div class="reader-column" style="max-width:{{maxLineWidth}}px;margin:0 auto">
      ├ <div class="doc-stage" style="height:{{contentHeight*scale}}px; position:relative">
      │   ├ <div class="doc-scale" style="width:{{stageWidth/scale}}px; transform:scale({{scale}}); transform-origin:top left">
      │   │     <iframe ref={iframeRef} height={{contentHeight}} width="100%" />
      │   ├ <div class="overlay-layer" style="position:absolute;inset:0;pointer-events:none">
      │   │     {脚注上标 / 批注标记 / 队列气泡锚点 / 闪烁提示}
      │   ├ <div class="pinned-layer" style="position:fixed;inset:0;pointer-events:none">
      │   │     {划词工具条 / 追问气泡 / 脚注备注浮层}   ← fixed，用视口坐标
      └ <section class="reference-section">…文末参考…</section>   ← 普通文档流，不缩放
```

**换算公式（`reader/overlayMath.ts`，纯函数）**：

```ts
export interface Pt { x: number; y: number }
/** 子文档内部坐标 → 父级视口坐标（给 fixed 浮层用） */
export function innerToViewport(iframeRect: DOMRect, scale: number, p: Pt): Pt {
  return { x: iframeRect.left + p.x * scale, y: iframeRect.top + p.y * scale };
}
/** 子文档内部坐标 → overlay-layer 的局部坐标（给绝对定位的上标用） */
export function innerToOverlay(iframeRect: DOMRect, stageRect: DOMRect, scale: number, p: Pt): Pt {
  return { x: iframeRect.left - stageRect.left + p.x * scale,
           y: iframeRect.top  - stageRect.top  + p.y * scale };
}
```
- `overlay-layer` 在 `doc-stage` 内，`doc-stage` 高度 = `contentHeight*scale` → **滚动时 overlay 坐标自动跟随，无需在 scroll 事件里重算标记**。
- `scale` 变化只重算布局与高度，不重建 iframe（保滚动锚点，见 §5.9）。
- 高 DPI（125%/150%）：`DOMRect` 是 CSS px，`devicePixelRatio` 自动由合成器处理 → 我们的公式与 DPI 无关。

**高度回填**：
```ts
const measure = () => setContentHeight(Math.max(200, doc.documentElement.scrollHeight));
// 触发：iframe load / ResizeObserver(doc.documentElement) / 全部 <img> load / document.fonts.ready / scale 变化
```
`ResizeObserver` 观察子文档根元素即可覆盖图片延迟撑高的情况（需加 100ms rAF 去抖）。

### 5.8 文档内相对链接（P0 可选加分，明确做法）

- 点击 `a[data-xb-internal]`：解析目标路径 → 若 `ext ∈ {html,htm,md,markdown}` 且文件存在 → 调 `doc.open` 打开（同库内导航）；否则忽略并 toast「链接目标不在资料库内」。
- 不改 `window.location`（sandbox 也无此能力）。→ 15 行代码，写在第 10 章 Reader 交互里；若排期紧可留到 P1（属于"可选加分"，不影响任何 AC）。

### 5.9 滚动位置恢复

- 滚动容器 `.reader-scroll` 的 `scrollTop` 存在 `reading[docKey].scrollTop`（渲染层滚动 400ms 去抖上报）。
- 重开文档：等 `contentHeight` 稳定（连续两帧不变）后 `scrollTop = clamp(saved, 0, max)`。
- **字号变化时**（PRD P0-08「不跳回顶部」）：缩放前记录视口顶部对应的可见文本偏移 `topOffset`（用笔迹索引：取首个 rect.top ≥ 0 的块），缩放后重新定位该偏移到视口顶部。兜底：`newScrollTop = oldScrollTop * newScale/oldScale`。

---

## 6. 划词与追问队列

### 6.1 选区捕获状态机（`useSelectionCapture.ts`）

```
idle ──(子文档 selectionchange，去抖 40ms)──> 读取 selection
  ├ 折叠 / 长度 0 / 纯空白 → idle（并隐藏工具条）
  └ 有效 → selected { range(clone), rawText, quote(归一化), anchor(offset+prefix/suffix), rects(内部坐标) }
selected ──(mouseup 且距上次 keyup>0)──> toolbarVisible=true，注册 xb-anchor 高亮（父级不再依赖原生选区外观）
selected ──(点工具条/气泡)──> pin=true（工具条保留，选区视觉由 xb-anchor 维持）
any ──(Esc / 点空白 / 子文档 mousedown / 滚动超过 40px / 选区折叠)──> idle + 清除 xb-anchor
```
- **监听位置**：`iframe.contentDocument.addEventListener('selectionchange')`（父级 JS 直接挂到子文档，同源可用）；父级 `window.addEventListener('keydown')` 处理 Esc；`.reader-scroll` 的 `scroll` 处理滚动隐藏。
- **绝不信任 `selection.toString()` 作为锚点来源**：`quote` 一律由「可见文本索引」切片得到（§7.1-7.2），保证"写入"与"复算"用同一算法。
- 复制按钮：`navigator.clipboard` 在窗口失焦（焦点在 iframe）时会抛，**统一走 `window.xueban.clipboard.writeText`**（→ main `clipboard.writeText`）。文本清洗：`text.replace(/\u00a0/g,' ').replace(/[ \t]+/g,' ').replace(/\n{3,}/g,'\n\n').trim()`。成功后 toast「已复制」。

### 6.2 浮层定位（`overlayMath.ts`）

```ts
export function placeAboveOrBelow(anchor: DOMRect, size: Size, vp: Size, gap = 8): { left: number; top: number; placement: 'above' | 'below' }
  // 上方优先：top = anchor.top - size.h - gap；若 top < 8 → 翻到下方并加三角朝上
  // left 居中于选区，夹取到 [8, vp.w - size.w - 8]
export function placeBeside(anchorEnd: DOMRect, size: Size, vp: Size, gap = 12): { left: number; top: number; side: 'right' | 'left' }
```
- 工具条：`placeAboveOrBelow(selectionBoundsInViewport, …)`；气泡：`placeBeside(lastLineRectInViewport, …)`，不够宽则放左侧，都不够则贴右边界并与选区垂直对齐。
- 锚点 `anchor` 坐标传递：父级用 `innerToViewport(iframeRect, scale, p)`；`iframeRect` 每次浮层出现/`resize`/`scroll` 重新取一次（`getBoundingClientRect()` 本身已含滚动与缩放）。

### 6.3 工具条 / 气泡交互（P0-09 / P0-10）

| 元素 | `data-testid` | 行为 |
|---|---|---|
| 工具条 | `selection-toolbar` | 两个按钮：`selection-copy`（复制）、`selection-ask`（追问）。**不带朗读**（Q1） |
| 气泡 | `ask-bubble` | 顶部 `ask-bubble-quote`（引文预览 ≤60 字，超出 `…`）；输入框 `ask-bubble-input`（textarea 自动增高，最多 6 行）；`ask-add-queue`（✓）、`ask-send-now`（↑）、`ask-bubble-close`（×） |
| 禁用规则 | — | 输入 trim 后为空 → ✓ 与 ↑ 均 `disabled`（P0-10） |
| 键盘 | — | `Ctrl+Enter` = ✓（入队，不发送）；`Esc` = 关闭气泡并清空草稿；`Enter` 换行 |
| 关闭后 | `selection-pin-<questionId>` | 入队后：气泡关闭、选区保留 `xb-queued` 淡色高亮 + 悬浮小锚点（气泡形），队列新增一条 `queued` |

> 关键实现细节：所有浮层按钮 `onMouseDown={e => e.preventDefault()}`，避免焦点/选区被抢走导致选区内高亮闪断。

### 6.4 入队 / 发送 / 取消 状态机（`questionStore` + main `questionService`/`agentRunner`）

```
            queue:add(sendNow=false)                queue:sendAll / sendOne
  (无) ──────────────────────────> queued ──────────────────────────> running
                                      ↑                                  │
                    cancelAll（未开始）│                    ┌─────────────┼────────────┐
                                      │                    │             │            │
                                  cancelled <──────────────┘         done          error
                                      │  (cancelOne/kill)              │             │
                                      └── retry ──────────────────────>│             │
                                                                     done          error
```
- `sendAll`：取 `status==='queued'` 的全部条目按 `seq` 升序，交给 `AgentRunner` 的待办列表（FIFO）。`sendOne`：若空闲立即执行，否则插到待办**队首**。
- 并发固定 1（`settings.concurrency` 保留字段，UI 置灰，PRD 假设 #17）。
- `cancelAll`：置 `abortAll` → 杀掉当前子进程（`killTree`）→ 当前条目 `cancelled`，其余待办**保持 `queued`**（PRD P0-13「后续条回到待发送」）。
- `cancelOne`：只对 `running` 的那条有效 → `killTree` → `cancelled`（保留已流出的部分文本到 `answer.text` 以便查看？**不写 answer**，只留 `error.kind='cancelled'`，界面显示"已取消"+ 保留**增量文本仅用于当次展示**，落盘不留半截答案，避免"半截答案被当答案"）。→ 简化：取消时 `answer` 不落盘，`status='cancelled'`，卡片显示「已取消」+ 重试按钮。
- 重试 `retry`：`status→queued`，清 `error`/`answer`/`sentAt`/`finishedAt`/`interrupted`，然后按 `sendOne` 处理（沿用同一条目与同一 anchor，PRD P0-15）。
- 无可用引擎（§8.6）时：`sendAll/sendOne` 直接拒绝并 emit toast + 卡片 `error.not-installed`，UI 在发送前就 disable 按钮。

### 6.5 流式增量与去重

- main 侧：解析器回调 → `emit('ev:agentDelta', {questionId, text, seq})`（`seq` 递增，用于渲染端兜序）。
- renderer：`questionStore.appendDelta(id, text)` 累加 `streamingText`（**不写进 `QuestionItem.answer`**，只作展示态）。
- 结束时 `ev:agentStatus{status:'done', finalText}` → 用 `finalText` **覆盖** 增量拼接结果（权威值）→ 消除解析器可能的重复/漏字（详见 §8.3 去重策略）。
- 失败：`ev:agentStatus{status:'error', error}` → 丢 `streamingText`，展示错误卡片。

### 6.6 重启恢复

- `status==='running'`（main 加载时置 `queued` + `interrupted=true`）→ 界面队列顶部出现一次性提示条「上次发送被中断，已回到待发送」（`toast` + 卡片角标 `data-testid="queue-interrupted-badge"`）。
- `queued` 条目原样恢复；`done` 条目恢复 `answer` 全文；`cancelled`/`error` 保留状态可重试。

---

## 7. 锚点与回填渲染引擎（核心难点）

### 7.1 可见文本索引（`src/shared/textIndex.ts`）

**定义**：文档 `#xb-doc-root` 内、**按 DOM 顺序**收集所有可见文本节点的文本，拼成一条「可见文本流」；这是全系统唯一的坐标系。

```ts
export interface TextSegment {
  node: Text;            // 文本节点
  rawStart: number;      // 在 raw 流中的起点
  rawLen: number;
  normStart: number;     // 在归一化文本 text 中的起点
  normEnd: number;
  hasSep: boolean;       // 该段前是否插入了一个块级分隔空格
  rawText: string;       // node.data 快照
  normText: string;      // (hasSep?' ':'') + 折叠后的文本
}
export interface TextIndex {
  rootEl: Element; rootDoc: Document;
  text: string;          // 归一化可见文本（唯一匹配对象）
  segments: TextSegment[];
  byNode: Map<Text, TextSegment>;
  rawLength: number;
}

const SKIP_SELECTOR = 'script,style,noscript,template,title,svg defs,[data-xb-skip]';
export function buildTextIndex(rootDoc: Document, rootEl: Element): TextIndex
```
**构建算法（伪码）**：

```
walker = rootDoc.createTreeWalker(rootEl, SHOW_TEXT, accept)
accept(node):
  if (!node.data) REJECT
  if (node.parentElement && node.parentElement.closest(SKIP_SELECTOR)) REJECT
  if (getComputedStyle(node.parentElement).display === 'none' || visibility==='hidden') REJECT
  ACCEPT
norm = (s) => s.replace(/\s+/g, ' ')          // 折叠所有空白（含 \n \t \u00a0）
for node in walker:
   raw = node.data
   blockId = nearestBlockAncestor(node)        // p div li td th h1..h6 blockquote pre section article tr
   needSep = blockId !== lastBlockId && prevExists
   normText = (needSep ? ' ' : '') + norm(raw)
   seg = { node, rawStart, rawLen: raw.length, rawText: raw, hasSep: needSep, normText,
           normStart, normEnd: normStart + normText.length }
   text += normText
```
- **块级分隔空格**：跨 `<p>`/`<li>`/`<td>` 的选区会得到 `…结尾 开头…`，与浏览器 `selection.toString()` 折叠空白后的结果一致（便于人眼核对与调试）。
- **映射函数（懒计算，不预存大数组）**：

```ts
/** 归一化偏移（段内）→ raw 偏移（段内） */
export function normToRawInSeg(seg: TextSegment, i: number): number   // i 落在 sep 上 → 0
export function rawToNormInSeg(seg: TextSegment, r: number): number
export function segIndexAt(index: TextIndex, normOffset: number): number  // 二分 normStart
/** normOffset → DOM 点；sep 上的偏移映射到该段 node 的 offset 0 */
export function offsetToPoint(index: TextIndex, normOffset: number): { node: Text; offset: number } | null
/** (container, offset) → normOffset；container 为元素时按"该边界之前的全部文本"计算 */
export function pointToOffset(index: TextIndex, container: Node, offset: number): number | null
export function rangeToOffsets(index: TextIndex, range: Range): { start: number; end: number } | null
export function offsetsToRange(index: TextIndex, start: number, end: number): Range | null
```
- `pointToOffset` 对元素型 container 的处理：遍历段列表，找第一个"起点不早于该边界"的段（用 `Range.comparePoint` 逐段判定，常见路径是 container 为文本节点直接命中 `byNode`）。
- `offsetsToRange`：为每段算 `rawFrom/rawTo`，`range.setStart(first.node, first.rawFrom); range.setEnd(last.node, last.rawTo)`。**跨段时自动覆盖整段**，这是可行且精确的（段内偏移精确，段间归零）。
- 性能：500KB 文档 ≈ 3~8k 文本节点，构建 < 15ms；`SKIP_SELECTOR` + `getComputedStyle` 只对父元素调一次，注意**缓存 `getComputedStyle` 结果**（同父元素只查一次）。

### 7.2 生成锚点

```ts
export function normalizeText(s: string): string;   // \s+→' '，trim，去零宽字符 \u200b\ufeff
export function buildAnchor(index: TextIndex, range: Range, fingerprint: string): Anchor | null {
  const off = rangeToOffsets(index, range); if (!off) return null;
  const start = off.start, end = Math.min(off.end, index.text.length);
  if (end <= start) return null;
  return {
    quote:  index.text.slice(start, end).trim(),
    prefix: index.text.slice(Math.max(0, start - 30), start),
    suffix: index.text.slice(end, Math.min(index.text.length, end + 30)),
    startOffset: start, endOffset: end,
    fingerprint, createdAt: Date.now(),
  };
}
```
- `quote`/`prefix`/`suffix` 全部来自 `index.text`（已归一化）→ **写读同源**，不会因渲染差异失配。
- 括号：`startOffset` 指向 `quote` 起点（`quote` 已 trim，故 `startOffset` 需按 trim 量回退：`start += leadingSpacesCount`）。

### 7.3 解析（重定位）算法

```ts
export type ResolveStatus = 'exact' | 'fuzzy' | 'stale';
export interface AnchorResolution { status: ResolveStatus; range: Range | null; score: number; }

export function resolveAnchor(index: TextIndex, anchor: Anchor): AnchorResolution
```
**三级降级，绝不允许"跳到别的段落"**：

1. **exact**（同指纹 + 位置直取）
   `offsetsToRange(startOffset, endOffset)` → 验证 `index.text.slice(startOffset, endOffset).trim() === anchor.quote`；再算上下文分（可选，仅用于日志）。
   命中 → `{status:'exact', score:100}`。
2. **fuzzy**（文件变了，或偏移失效）
   在 `index.text` 中遍历所有 `anchor.quote` 出现位置（`indexOf` 循环，含重叠）。
   对每个候选 `[p, p+qlen)` 打分：
   ```
   score = lcsSuffix(index.text.slice(max(0,p-30), p), anchor.prefix)
         + lcsPrefix(index.text.slice(p+qlen, p+qlen+30), anchor.suffix)
   ```
   排序规则：`score` 高者优先；同分取 `|p - startOffset|` 最小者。
   接受条件（防止误标）：
   - `anchor.quote.length >= 6`：`接受 if (候选数===1) or (score >= 8) or (score>=4 且 |p-startOffset| <= 40)`
   - `anchor.quote.length < 6`（短引文，误标风险高）：**必须** `score >= 10` 才接受（否则 stale）。
   → 接受则 `{status:'fuzzy', score}`，并同时返回最佳分数以便上报。
3. **stale**
   无候选 / 全部不达阈值 → `{status:'stale', range:null, score:0}`；调用方把 `annotation.stale=true` 落盘（只在值变化时写一次），界面显示「原文可能已修改，这条备注无法精确定位到原句；内容仍可在侧栏查看」。

> 全部函数是纯 DOM 操作（无布局 API），可在 jsdom 里完整单测（见 §11.1）。

### 7.4 高亮：CSS Custom Highlight API

```ts
// reader/highlightRegistry.ts
export const HL = { anchor:'xb-anchor', queued:'xb-queued', note:'xb-note', flash:'xb-flash', search:'xb-search' } as const;

export function setHighlight(iframeDoc: Document, name: string, ranges: Range[]): void {
  const w = iframeDoc.defaultView as any;
  if (!w.CSS?.highlights) return;                      // 降级：不报错，仅无高亮
  const H = w.Highlight ?? (globalThis as any).Highlight;   // 实例必须来自子 realm
  if (!ranges.length) { w.CSS.highlights.delete(name); return; }
  w.CSS.highlights.set(name, new (H as any)(...ranges));
}
```
- 样式写在注入子文档的 `reader.css` 里（`::highlight()` 必须在被绘制 document 的样式表中）：

```css
::highlight(xb-note)   { background-color: rgba(255, 214, 102, .42); }
::highlight(xb-queued) { background-color: rgba(120, 170, 255, .30); }
::highlight(xb-anchor) { background-color: rgba(120, 170, 255, .35); }
::highlight(xb-flash)  { background-color: rgba(255, 120, 120, .45); }
@media (prefers-color-scheme: dark) { … 相应加深 … }
```
- **零 DOM 修改**（这是 ADR-02 的核心）：文本流从头到尾不变 → 任何高亮/闪烁/上标都不会影响 `startOffset`。
- 多个 highlight 可叠加同一 range（Chromium 支持），优先级按注册顺序。`xb-flash` 用于"点批注卡跳回原文"（1.5s 后 `delete`）。
- **降级**：若 `CSS.highlights` 不可用（本机不会发生），高亮全部跳过，脚注上标仍显示（靠 overlay），仅失去"选区淡色高亮"。

### 7.5 脚注上标：overlay 定位（为什么不在文档里插 `<sup>`）

| 方案 | 结论 |
|---|---|
| 在文档文本节点里 `splitText` 插入 `<sup>[1]</sup>` | **否决**：① 直接改变文本流 → 之后所有 offset 偏移 → 锚点自伤（自己插的上标会污染引文匹配）；② 需在每次增删批注后重建 TextIndex，代价高且易错；③ 一个上标插错就破坏全文匹配 |
| **overlay：父级 `position:absolute` 元素 + `Range.getClientRects()` 定位** | **采用**：不动文档 DOM，TextIndex 永远稳定；样式完全由我们控制（暖纸风）；hover/click 逻辑在 React 里写 |

**定位接口**：

```ts
export interface MarkerLayout {
  id: string; form: AnnotationForm | 'queued'; number: number;
  x: number; y: number;          // overlay-layer 局部坐标（= 上标右下角对齐点）
  stale?: boolean;
}
export function computeMarkerLayouts(
  iframeRect: DOMRect, stageRect: DOMRect, scale: number,
  items: Array<{ id: string; form: string; number: number; range: Range }>
): MarkerLayout[] {
  return items.map(({ id, form, number, range }) => {
    const rects = range.getClientRects();                    // 内部坐标
    const last  = rects.length ? rects[rects.length - 1] : range.getBoundingClientRect();
    const p = innerToOverlay(iframeRect, stageRect, scale, { x: last.right, y: last.top });
    return { id, form, number, x: p.x + 1, y: p.y - 2 };
  });
}
```
- 上标 DOM：`<button class="fn-marker" data-testid="footnote-marker-{{number}}" style="transform:translate({{x}}px,{{y}}px)">[{{number}}]</button>`，`vertical-align` 效果用 `translateY(-0.4em)` 的 CSS。
- **重算触发**（`useAnnotationOverlay`）：文档载入完成 / 图片与字体 settle / `ResizeObserver`(子文档 `documentElement`) / `scale` 变化 / 批注集合变化 / 窗口 resize。全部经 `requestAnimationFrame` 合并，同一帧只算一次。**不在 scroll 上重算**（overlay 跟着 flow 走）。
- 悬浮 300ms 打开浮层、点击钉住（Q2）：`onMouseEnter` 起点 timer(300ms) → `FootnotePopover`（`data-testid="footnote-popover"`，fixed 定位，可用 `placeBeside` 贴在上标右侧，空间不足翻左；内容 `max-height:60vh; overflow:auto`）。点外部/`Esc`/移出 200ms 后关闭。内含「复制」「移除」。
  > 悬浮离开上标 → 鼠标要能移到浮层里：浮层有 250ms 的关闭延迟，且 `pointer-events:auto`。
- 批注标记（`form==='margin'`）：同机制，渲染为小圆点 `margin-marker-{{number}}`（颜色区分，无 `[n]`），点它 → 打开同一浮层（P0-19「原文对应位置显示批注标记」）。
- 队列气泡锚点（`queued` 条目）：`selection-pin-{{questionId}}`，一个 8px 气泡图标，点击 → 聚焦右栏该条目。

### 7.6 三种回填的渲染与互斥迁移

| form | 渲染位置 | 组件 | testid | 依据 |
|---|---|---|---|---|
| `footnote` | overlay 上标 `[n]` + 悬浮/点击备注浮层 + 范围高亮 | `FootnoteMarker` / `FootnotePopover` | `footnote-marker-<n>`、`footnote-popover` | P0-17 |
| `reference` | 阅读区正文之后的 React 区块「参考与备注」 | `ReferenceSection` | `reference-section`、`reference-item-<n>` | P0-18 |
| `margin` | 右栏「批注」Tab 卡片 + 原文 overlay 标记 | `AnnotationTab`/`AnnotationCard` + overlay | `annotation-card-<id>`、`margin-marker-<n>` | P0-19 |

- **互斥（P0-20）**：`annotationService.apply(questionId, form)`：
  ```
  existing = find(a => a.questionId === questionId)
  if existing && existing.form === form  → 幂等返回（不新增、不改号）
  if existing && existing.form !== form  → existing.form = form; updatedAt = now  // 迁移，number 不变
  if !existing                            → 新建，number = reading[docKey].nextNoteNumber++（原子自增并落盘）
  ```
  迁移时 toast「已改为文末参考 / 已改为侧边批注」。界面按钮态由 `existing.form` 推导（`已添加（可移除）`）。
- **序号规则**（PRD 假设 #3/#4）：每文档独立、从 1 起、**不回收**（删除后不顺移，靠 `nextNoteNumber` 单调）；脚注与文末参考**共用**同一序列（互斥迁移天然一致）。
- **移除**：`annotation:remove` → 删除记录。脚注上标/高亮/文末条目/右栏卡片由 store 派生，随之消失（无残留）。
- **stale 降级展示**（AC-14）：`AnnotationTab` 分两组：
  1. `本文批注`：`form === 'margin'` 且 `!stale`（正常卡片）。
  2. `锚点已失效`：`stale === true`（**任何 form**，含 footnote/reference）→ 只读卡片，显示「锚点已失效」+ 完整 snapshot，提供复制/移除。
  说明：正常文档上这组为空 → 不违反 P0-17「脚注不进右栏批注」；仅锚点失效时作为降级阅读入口（PRD AC-14 明确要求"备注内容仍可在侧栏查看"）。
- **文末参考区块**：仅有 `form==='reference'` 的条目时渲染；按 `createdAt` 升序；每条：`[n]`、引文摘录（≤80 字，`lib/excerpt.ts`）、问题、回答（折叠，默认收起，`<details>` 或受控折叠）、时间、复制、移除。**运行时叠加**，不写原文件（P0-22）。

### 7.7 交互：点批注卡回跳原文（P0-19）

```ts
// annotationStore.locate(annotationId)
const res = resolveAnchor(index, ann.anchor);
if (res.status === 'stale' || !res.range) { toast('该备注无法定位到原文'); return; }
setHighlight(doc, HL.flash, [res.range]);
const r = res.range.getBoundingClientRect();           // 内部坐标
const vpY = innerToViewport(iframeRect, scale, {x:r.left, y:r.top}).y;
scrollContainer.scrollTo({ top: scrollTop + (vpY - containerRect.top) - containerRect.height * 0.35, behavior:'smooth' });
setTimeout(() => setHighlight(doc, HL.flash, []), 1500);
```

### 7.8 性能预算（对照 PRD §8.2）

| 动作 | 预算 | 方案 |
|---|---|---|
| 打开 500KB HTML | ≤800ms 可见 | main 读文件 15ms → 管线 60~120ms（DOMPurify 是主要开销）→ blob 载入 120ms → TextIndex 15ms → 解析 n 条批注 O(quote 出现次数) |
| 恢复 50 条批注 | ≤800ms | exact 命中 O(1)；fuzzy 为 `indexOf` 扫描（`index.text` 长度 ~300KB，50 条 × 1 扫描 ≈ 15ms） |
| 1000 条批注 | — | `annotations.json` 读取后按 `docKey` 建 `Map`，只在文档打开时过滤本文档（O(n) 一次） |
| 划词工具条 | ≤150ms | selectionchange 去抖 40ms + 纯同步计算 |
| TextIndex 缓存 | — | 每次文档载入构建一次，存在 ref 里（不随 React 重渲染重建） |

---

## 8. Agent 适配层

### 8.1 接口（`src/main/agents/agentEngine.ts`）

```ts
export interface AgentRunInput {
  questionId: string;
  prompt: string;              // 完整 prompt 文本（§8.8）→ 走 stdin 或 argv
  model?: string;              // 来自 settings.engines[engine].model
  extraArgs: string[];         // 已由 shell-quote 拆好的 argv 片段（settings 自由文本）
  timeoutSec: number;
  cwd: string;                 // settings.workDir ?? dataDir
}
export type AgentStreamEvent =
  | { type: 'text-delta'; text: string }
  | { type: 'done'; text: string }
  | { type: 'error'; error: ErrorInfo };

export interface AgentRunHandle { cancel(): void; readonly pid?: number; }

export interface AgentEngine {
  readonly id: EngineId;
  readonly name: string;                 // 'Claude Code' / 'Codex' / '自定义命令'
  detect(): Promise<EngineStatus>;
  run(input: AgentRunInput, emit: (e: AgentStreamEvent) => void): AgentRunHandle;
}
```

### 8.2 进程运行器（`agents/processRunner.ts`）

```ts
import spawn from 'cross-spawn';
export interface ProcSpec { cmd: string; args: string[]; cwd: string; stdinText?: string; timeoutMs: number; env?: NodeJS.ProcessEnv }
export interface ProcHandle {
  pid?: number; cancel(): void;
  done: Promise<{ code: number | null; signal: string | null; stdout: string; stderr: string; timedOut: boolean; spawnError?: NodeJS.ErrnoException }>;
  onStdout(cb: (chunk: string) => void): void;
}
```
要点：
1. **`cross-spawn`**（解析 Windows `.cmd` shim），`{ shell: false, windowsHide: true, cwd }`。**永不**把 prompt 拼进命令行字符串。
2. 写 `child.stdin.end(stdinText ?? '')`（大文本分块写 + `drain` 处理背压）。
3. **stderr 只收集不判定失败**（本机 claude 会打印大量 `NODE_EXTRA_CA_CERTS` 自签证书警告，非致命）。
4. **超时**：`setTimeout(timeoutMs)` → `cancel()` 并置 `timedOut=true`。
5. **`cancel()` / `killTree()`**：Windows → `spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'])`；POSIX → `child.kill('SIGKILL')`。**幂等**（多次调用安全，已退出则 no-op）。
6. `spawn` 的 `error` 事件（`ENOENT`/`EACCES`）→ `spawnError`，走错误归类（`not-installed` / `invalid-config`）。
7. 应用退出时（`before-quit`）兜底 `killTree` 所有活进程（`ProcessRegistry` 用 `Set` 跟踪）。

### 8.3 claude 适配器（`claudeEngine.ts`）

**命令**（实测可用）：
```ts
args = ['-p',
        '--output-format','stream-json',
        '--include-partial-messages',
        '--verbose',
        '--no-session-persistence',
        '--tools','',                     // 空字符串：禁用工具，避免任何副作用
        ...(model ? ['--model', model] : []),
        ...extraArgs];                    // 用户附加（argv 数组，不经 shell）
cmd = 'claude';  stdin = prompt;
```
**绝不允许** `--dangerously-skip-permissions`（代码里直接过滤掉该 flag）。

**解析器（`src/shared/parsers/claudeStreamParser.ts`，纯函数、可单测）**：

```ts
export interface ClaudeParser {
  push(chunk: string): string | null;   // 返回本次新增文本（无新文本返回 null）
  finalResult(): { text: string; isError: boolean; subtype?: string; errText?: string } | null;
  sawDeltas: boolean;
  rawTail(): string;                    // 最后 800 字，用于错误 detail
}
export function createClaudeStreamParser(): ClaudeParser
```
逐行处理（跨 chunk 缓冲残行）；每行 `JSON.parse` 失败或未知 `type` → **静默跳过**；再按事件表：

| 事件 | 处理 |
|---|---|
| `{type:'stream_event', event:{type:'content_block_delta', delta:{type:'text_delta', text}}}` | `emitText(text)`，`sawDeltas=true` |
| `delta.type === 'thinking_delta'` | **忽略**（思考内容不入答案） |
| `{type:'assistant', message:{content:[{type:'text',text}]}}` | 仅当 `!sawDeltas` 时用：与已发文本做**前缀去重**（`text.startsWith(sent)` → 只发剩余部分；`sent.startsWith(text)` → 跳过） |
| `{type:'result', subtype:'success', is_error, result}` | `finalText = result`；`is_error` → 错误 |
| `{type:'result', subtype:'error_*'}` / `is_error:true` | 错误（`errText = result` 或 `errors`） |
| `{type:'system'|'hook'|...}`、其他未知 | 跳过 |

> **去重/权威性策略**：增量只用于"边生成边显示"；结束时一律以 `result` 文本为准（`ev:agentStatus.finalText` 覆盖），因此即使 thinking/assistant/result 混杂也不会出现重复拼接。

**检测**：`claude --version` → 正则 `/(\d+\.\d+\.\d+)/` 取版本；`claude auth status` → stdout **取最后一个平衡的 JSON 对象**解析（`{"loggedIn":true,...}`）；`loggedIn !== true` → `availability:'not-logged-in'`（附中文 guided 文案）。**stderr 噪声不当失败**，只看退出码与 stdout 的 JSON。

### 8.4 codex 适配器（`codexEngine.ts`）

**命令**：
```ts
args = ['exec','--skip-git-repo-check','--sandbox','read-only','--json','--color','never',
        ...(model ? ['-m', model] : []), ...extraArgs, '-'];
cmd = 'codex'; stdin = prompt;
```
**解析器（`codexStreamParser.ts`）**：

| 事件 | 处理 |
|---|---|
| `{type:'thread.started'|'turn.started'}` | 忽略 |
| `{type:'item.completed', item:{type:'agent_message', id?, text}}` | 若 `id` 已消费则跳过；否则 `emitText(text)`（codex 无 token 级流式，一次性出全文，仍算"增量"） |
| `{type:'item.started'|'item.updated'}` | 忽略（含命令执行等） |
| `{type:'turn.completed'}` | `done`（用累计文本） |
| `{type:'error', message}` / `{type:'turn.failed', error}` | 错误 |
| 其他 | 跳过 |

**检测**：`codex --version` 取 `0.174.0`；`codex login status` → stdout 含 `Not logged in`（大小写不敏感）→ `availability:'not-logged-in'`。**未登录时不尝试调用**，直接给出中文引导：「Codex 尚未登录。请在终端运行 `codex login`，或切换到 claude / 自定义命令。」（P0-23 / P0-26）

### 8.5 自定义命令适配器（`customEngine.ts`）

```ts
// settings.engines.custom: { commandTemplate, passPromptVia, extraArgs }
const argv = shellQuote.parse(commandTemplate);   // → 数组，绝不经过 shell
const useArg = argv.some(a => a.includes('{prompt}')) || passPromptVia === 'arg';
const cmd = argv[0]; let args = argv.slice(1);
if (useArg) args = args.map(a => a.replaceAll('{prompt}', prompt));     // argv 级替换
else        args = [...args, ...extraArgsRaw];                          // prompt 走 stdin
// 扩展名无关：cmd 可能是 'node'、'python'、'.bat'、绝对路径；cross-spawn 处理
```
- 错误模板（未填、`shell-quote` 解析抛错、`argv[0]` 无法解析）→ `availability:'error'` + 中文 message；不崩溃。
- **测试按钮**（设置页「试运行一句」）：用固定 prompt「请回答：1+1 等于几？」跑一次，只展示前 200 字输出与错误（不进队列、不写库）。
- `--delay / --fail / --hang` 由 mock 脚本自己解析（`tools/mock-agent.mjs`），架构层不感知。

### 8.6 检测、缓存与状态语义

```ts
// agents/detect.ts
export async function detectAll(force = false): Promise<EngineStatus[]>
```
- 三引擎并行 `Promise.allSettled`，**整体 5 秒上限**（每个 `Promise.race` 4s 超时 → 超时给 `availability:'error', message:'检测超时'`）。P0-23「5 秒内返回，不阻塞界面」。
- 缓存：结果存内存 30s（`force=true` 绕过）；窗口就绪后后台预热一次；`engine:detect` 返回后 `ev:statePatch{entity:'engines'}` 推给界面。
- 四态严格区分（PRD 要求）：`ready` / `not-installed`（ENOENT）/ `not-logged-in` / `error`。UI 文案：
  - `not-installed`：「未安装」（+ 建议文案）
  - `not-logged-in`：「已安装 vX · 未登录」+ 引导（codex）
  - `ready`：「可用 · vX」
  - `error`：「检测失败：<原因>」
- **无可用引擎**（`!statuses.some(s=>s.availability==='ready')`）：允许浏览/划词/复制/入队；`queue-send-all` 与 `ask-send-now` **disabled** + 提示条「未检测到可用的本机 Agent，请先安装 claude 或 codex，或在设置中使用自定义命令」+「打开设置」。P0-26。

### 8.7 错误归类表（`ErrorInfo`）

| kind | 触发 | 中文摘要（示例） | 建议 |
|---|---|---|---|
| `not-installed` | spawn `ENOENT` | 「未找到命令 claude，请确认已安装并在 PATH 中」 | 打开设置 |
| `not-logged-in` | 检测/调用返回未登录 | 「claude 未登录，请先在终端执行 claude 登录」 | 打开设置 |
| `invalid-config` | 自定义命令模板解析失败 / argv[0] 缺失 | 「自定义命令无法解析：<原因>」 | 检查命令模板 |
| `timeout` | 超过 `timeoutSec` | 「调用超时（120 秒）已终止，可在设置中提高超时时间」 | 提高超时 / 重试 |
| `cancelled` | 用户取消 | 「已取消」 | 重试 |
| `exit-code` | 非零退出 | 「Agent 退出码 1：<stderr 尾部摘要>」 | 重试 / 检查模型参数 |
| `empty-output` | 退出码 0 但无文本 | 「Agent 没有返回任何内容」 | 重试 |
| `spawn-failed` | `EACCES` 等 | 「无法启动 Agent 进程：<errno>」 | 检查权限 |
| `unknown` | 其他 | 「调用失败：<消息>」 | 重试 |

`detail` 存**原始 stderr/stdout 尾部 ≤800 字**（卡片上可展开，`data-testid="answer-error-detail-<id>"`）。

### 8.8 prompt 构造（`src/shared/prompt.ts`）

```ts
export function buildPrompt(input: { question: string; quote: string; prefix?: string; suffix?: string; docTitle?: string }): string
```
产出**单条文本**（所有引擎一致，不依赖各 CLI 的 system-prompt 参数，降低适配差异）：

```
你是「学伴」阅读器里的学习助手。用户正在阅读一篇学习资料，选中了其中一段并提出了问题。
回答要求：使用简体中文；直接回答问题，不要寒暄、不要重复问题、不要输出一级标题；
尽量简短（一般不超过 300 字），必要时可用短列表；可以引用原文但不需重复整段；不确定就直说不确定。

【原文片段】
{{quote}}

【上下文（仅用于理解，不要复述）】
前文：{{prefix}}
后文：{{suffix}}

【用户的问题】
{{question}}
```
- **只发引文 + 问题**（+ 各 30 字上下文），**不发整篇文档**（Q7 / §9.1 假设 #7）。`quote` 已归一化。
- `prefix/suffix` 为空则省略该段。`docTitle` 仅在 title 非空时加一行「【文档】」——可选，且仅文件标题不含隐私（PRD 允许"系统提示+引文+问题"，标题属可选，**默认不加**，保持一致性与最小化）。
- 已单测：断言 prompt 不含整篇文档、长度上限、空字段省略。

### 8.9 串行执行器（`agentRunner.ts`）

```ts
class AgentRunner {
  constructor(deps: { engines: Map<EngineId, AgentEngine>; store; settings; emit: EmitFn; log }) {}
  sendAll(): void            // 取所有 queued（seq 升序）入待办
  sendOne(id: string): void  // 空闲即跑，忙则插到待办队首
  retry(id: string): void
  cancelOne(id: string): void
  cancelAll(): void          // abortAll + 杀当前进程；剩余保持 queued
  private pump(): Promise<void>   // 串行循环：while (todo.length && !abortAll) { await runOne(todo.shift()) }
}
```
`runOne(id)` 步骤：
1. `questionService.setStatus(id,'running')` + `sentAt=now` → 落盘 → `ev:statePatch` + `ev:agentStatus`。
2. `engine = engines.get(settings.activeEngineId)`；若 `availability !== 'ready'` → `error` 卡片 + `not-installed/not-logged-in`（**不发起调用**）。
3. `engine.run({prompt, model, extraArgs, timeoutSec, cwd}, emit)`；`emit('text-delta')` → `ev:agentDelta`（**节流到 ≤20 次/秒**，防止 IPC 洪泛；小片段合并）。
4. 结束：`done` → 写 `answer{text,durationMs,engineId,engineName,modelSnapshot}` + `status='done'` → 落盘 → `ev:agentStatus{finalText}`；`error` → 写 `error` + `status='error'`（timeout/cancelled 分别归类）。
5. `finally`：从 `ProcessRegistry` 移除句柄，继续下一条。

---

## 9. IPC 与 preload API

### 9.1 通道清单（`src/shared/ipc.ts`）

| 通道 | 方向 | 入参 | 出参 | 用途 |
|---|---|---|---|---|
| `app:getSnapshot` | invoke | — | `AppSnapshot` | 启动装载 |
| `app:clearData` | invoke | `{scope: ClearScope}` | `void` | 设置页清除（二次确认在 UI） |
| `app:loadSampleLibrary` | invoke | — | `{library, docs}` | 一键加载示例库 |
| `library:pickDirectory` | invoke | — | `string \| null` | 系统目录选择框 |
| `library:add` | invoke | `{rootPath}` | `{library, scan: ScanResult}` | 添加资料库 |
| `library:remove` | invoke | `{id}` | `void` | 移除（批注保留） |
| `library:rescan` | invoke | `{id}` | `ScanResult` | 重扫 |
| `library:openExternalPath`? | — | — | — | 不需要（P0 不做"在文件夹中显示"） |
| `doc:open` | invoke | `{libraryId, relPath}` | `DocPayload` | 读文档 |
| `doc:updateReading` | invoke | `{docKey, scrollTop?, lastOpenedAt?}` | `DocReadingState` | 阅读位置/最近打开 |
| `settings:update` | invoke | `Partial<Settings>`（浅合并 + 校验夹取） | `Settings` | 设置变更 |
| `agent:detect` | invoke | `{force?}` | `EngineStatus[]` | 检测引擎 |
| `queue:add` | invoke | `NewQuestionInput` | `QuestionItem` | 入队（`sendNow` 时随后触发执行） |
| `queue:updateQuestion` | invoke | `{id, question}` | `QuestionItem` | 编辑问题文本（仅 queued/error/cancelled 可编辑） |
| `queue:delete` | invoke | `{id}` | `void` | 删除条目（批注保留） |
| `queue:clear` | invoke | `{}` | `void` | 清空队列（不做二次确认，UI 侧确认） |
| `queue:sendAll` | invoke | — | `void` | 全部发送（串行） |
| `queue:sendOne` | invoke | `{id}` | `void` | ↑ 立即发送 |
| `queue:retry` | invoke | `{id}` | `void` | 重试 |
| `queue:cancelOne` | invoke | `{id}` | `void` | 取消单条 |
| `queue:cancelAll` | invoke | — | `void` | 停止全部 |
| `annotation:apply` | invoke | `{questionId, form}` | `Annotation` | 回填/迁移（幂等） |
| `annotation:remove` | invoke | `{id}` | `void` | 移除 |
| `annotation:markStale` | invoke | `{id, stale}` | `void` | 锚点失效上报 |
| `clipboard:writeText` | invoke | `{text}` | `void` | 复制（避免失焦/非安全上下文） |
| `shell:openExternal` | invoke | `{url}` | `void` | 外链走系统浏览器（仅 http/https/mailto） |
| `window:toggleDevTools`? | — | — | — | 不做（仅 dev 快捷键） |
| `ev:statePatch` | main→renderer | `StatePatch` | — | 状态回流 |
| `ev:agentDelta` | main→renderer | `AgentDeltaEvent` | — | 流式增量 |
| `ev:agentStatus` | main→renderer | `AgentStatusEvent` | — | 状态/权威全文/错误 |
| `ev:scanProgress` | main→renderer | `ScanProgressEvent` | — | 扫描进度 |
| `ev:toast` | main→renderer | `ToastPayload` | — | 后端提示（如"上次发送被中断"） |

统一错误约定：`ipcMain.handle` 内抛出的 Error 由 Electron 转成 rejected promise；renderer 侧 `bridge.ts` 捕获后 `uiStore.toast(level:'error', message)`，**不向用户抛原生错误栈**。

### 9.2 `window.xueban`（`src/shared/api.ts`）

```ts
export interface XuebanApi {
  app: { getSnapshot(): Promise<AppSnapshot>; clearData(scope: ClearScope): Promise<void>;
         loadSampleLibrary(): Promise<{ library: Library; scan: ScanResult }> };
  library: { pickDirectory(): Promise<string | null>; add(rootPath: string): Promise<{ library: Library; scan: ScanResult }>;
             remove(id: string): Promise<void>; rescan(id: string): Promise<ScanResult> };
  doc: { open(libraryId: string, relPath: string): Promise<DocPayload>;
         updateReading(p: { docKey: string; scrollTop?: number; lastOpenedAt?: number }): Promise<DocReadingState> };
  settings: { update(patch: Partial<Settings>): Promise<Settings> };
  agent: { detect(force?: boolean): Promise<EngineStatus[]> };
  queue: { add(input: NewQuestionInput): Promise<QuestionItem>; updateQuestion(id: string, question: string): Promise<QuestionItem>;
           remove(id: string): Promise<void>; clear(): Promise<void>;
           sendAll(): Promise<void>; sendOne(id: string): Promise<void>; retry(id: string): Promise<void>;
           cancelOne(id: string): Promise<void>; cancelAll(): Promise<void> };
  annotation: { apply(questionId: string, form: AnnotationForm): Promise<Annotation>;
                remove(id: string): Promise<void>; markStale(id: string, stale: boolean): Promise<void> };
  clipboard: { writeText(text: string): Promise<void> };
  shell: { openExternal(url: string): Promise<void> };
  events: {
    onStatePatch(cb: (p: StatePatch) => void): () => void;
    onAgentDelta(cb: (p: AgentDeltaEvent) => void): () => void;
    onAgentStatus(cb: (p: AgentStatusEvent) => void): () => void;
    onScanProgress(cb: (p: ScanProgressEvent) => void): () => void;
    onToast(cb: (p: ToastPayload) => void): () => void;
  };
}
```
preload 实现要点：`ipcRenderer.invoke(IPC.X, payload)`；事件订阅用 `const h = (_e, p) => cb(p); ipcRenderer.on(ch, h); return () => ipcRenderer.off(ch, h)`。**不暴露 `ipcRenderer` 本体**。

---

## 10. 渲染进程架构

### 10.1 组件树

```
App                                  （启动：getSnapshot → 恢复会话 → 订阅事件）
├ PrivacyNotice  (若 !settings.privacyNoticeAck)              data-testid: privacy-notice-modal / privacy-ack
├ AppShell                         data-testid: app-shell
│ ├ TopBar                         data-testid: top-bar
│ │ ├ LibrarySwitcher  (最近 8 个 + 管理)     library-switcher / library-add / library-switcher-item-<id>
│ │ ├ SearchBox        (文件名+路径过滤)      search-input / search-clear / search-empty
│ │ ├ DocCrumb         (相对路径 + 上/下一篇)  doc-path-label / prev-doc / next-doc
│ │ ├ EngineBadge      (claude ✓)             engine-badge / engine-badge-menu
│ │ └ FontControl / ThemeToggle / SettingsButton / RightPanelToggle
│ │                                     font-decrease / font-increase / theme-toggle / settings-open / panel-toggle-right
│ ├ LibraryPanel (左, 260px, 可折叠)   library-panel / panel-toggle-left
│ │ ├ RecentDocs                       recent-item (data-doc-key)
│ │ ├ ViewToggle (树/平铺)              view-toggle-tree / view-toggle-flat
│ │ └ DocTree | DocFlatList            doc-tree / doc-item (data-doc-key, data-relpath, aria-current) / tree-dir
│ ├ ReaderPane
│ │ ├ EmptyState (无文档/无目录)        reader-empty / onboarding-add-library / onboarding-load-sample
│ │ ├ DocFrame                          doc-frame (iframe) / reader-scroll
│ │ │ ├ OverlayLayer                    footnote-marker-<n> / margin-marker-<n> / selection-pin-<qid> / queue-pin-<qid>
│ │ │ ├ PinnedLayer (fixed)             selection-toolbar(+selection-copy, selection-ask) / ask-bubble(+…)
│ │ │ └ FootnotePopover                 footnote-popover / footnote-popover-content / footnote-popover-copy / footnote-popover-remove
│ │ └ ReferenceSection (文末)           reference-section / reference-item-<n> / reference-toggle-<n> / reference-item-copy-<n> / reference-item-remove-<n>
│ └ RightPanel (右, 360px, 可折叠)      right-panel
│   ├ Tabs                              tab-queue / tab-annotation
│   ├ QueueTab                          queue-list / queue-count / queue-send-all / queue-stop-all / queue-empty
│   │ └ QuestionCard (×n)               queue-item-<id> / queue-item-quote / queue-item-question /
│   │   │                               queue-item-status / queue-item-edit / queue-item-delete / queue-interrupted-badge
│   │   └ AnswerCard                    answer-text-<id> / answer-status-<id> / answer-meta-<id> /
│   │                                   answer-retry-<id> / answer-cancel-<id> / answer-error-<id> / answer-error-detail-<id>
│   │     └ AnswerActions               answer-copy-<id> / answer-apply-footnote-<id> / answer-apply-reference-<id> /
│   │                                   answer-apply-margin-<id> / answer-remove-<id>
│   └ AnnotationTab                     annotation-tab / annotation-empty / annotation-stale-group
│     └ AnnotationCard (×n)             annotation-card-<id> / annotation-card-remove-<id> / annotation-stale-<id>
├ SettingsModal                     settings-modal / settings-tab-{agent|custom|reading|data} / …（见 §10.6 表）
├ ConfirmDialog                     confirm-dialog / confirm-ok / confirm-cancel
└ Toasts                            toast (data-level)
```

### 10.2 状态管理（zustand，4 个 store）

| store | 内容 | 说明 |
|---|---|---|
`sessionStore` | `settings, libraries, session, reading, currentDoc{payload,html,index,iframeReady,contentHeight}, engines, loading, warnings` | `openDoc()` 串起 doc:open → 管线 → DocFrame 装载 → buildTextIndex → 触发 overlay 重算。**TextIndex 存 ref 不是 state**（避免触发重渲染）
`questionStore` | `questions: QuestionItem[]`, `streaming: Record<id,string>`, `sendingAll: boolean` | `appendDelta` 只写 `streaming`；`onAgentStatus` 写入 `questions` 并清 `streaming`
`annotationStore` | `annotations: Annotation[]`, `resolved: Record<annId, {status, range}>` | `resolved` 在文档切换/重算时刷新；`resolveAll(index)` |
`uiStore` | `selection {active, quote, anchor, rects, toolbarVisible, bubbleOpen, draft}`, `panel 折叠`, `activeTab`, `modals`, `toasts`, `popoverAnnId`, `flashId` | 浮层状态集中，避免组件间传参 |

- 事件唯一入口 `api/eventWiring.ts`：`onStatePatch` → 分派到对应 store；`onAgentDelta/Status` → questionStore；`onToast` → uiStore。
- **乐观更新策略**：入队/回填不自造本地记录，一律等 `invoke` 返回或 `statePatch`（保证与落盘一致；延迟 < 10ms，用户无感）。

### 10.3 主题与字号（CSS 变量）

`styles/tokens.css`：
```css
:root[data-theme="light"]{
  --xb-paper:#fbf7ef; --xb-paper-2:#fffdf8; --xb-ink:#2b2620; --xb-ink-muted:#7a6f60;
  --xb-line:#e6dccb; --xb-accent:#b4622d; --xb-accent-soft:#f2dfd0;
  --xb-hl-note:rgba(255,214,102,.42); --xb-hl-anchor:rgba(120,170,255,.30); --xb-hl-flash:rgba(255,120,120,.45);
  --xb-font-ui:"Segoe UI","Microsoft YaHei UI",system-ui,sans-serif;
  --xb-font-read:"Noto Serif SC","Source Han Serif SC",Georgia,"Songti SC",serif;
  --xb-font-mono:"JetBrains Mono",Consolas,monospace;
  --xb-lh:1.75;
}
:root[data-theme="dark"]{ /* 对应深色值，对比度 ≥4.5:1 */ }
```
- 主题解析：`theme==='system'` → `matchMedia('(prefers-color-scheme: dark)')`，监听变化；写到 `document.documentElement.dataset.theme`。
- **子文档共享主题**：`readerTheme.ts: buildThemeVars(theme, palette)` 输出同一套变量的 `:root{…}` 字符串，注入 `<style id="xb-theme">`；主题切换时**不重建 iframe**，只 `iframe.contentDocument.getElementById('xb-theme').textContent = 新字符串`。
- 字号：`FONT_SCALES = {1:0.9, 2:1.0, 3:1.08, 4:1.18, 5:1.3}`（`constants.ts`），默认 3。UI 侧字号用 `--xb-ui-scale` 同步缩放少量（正文只在子文档里缩，外壳不变）。
- 正文行宽：`maxLineWidth`（默认 780）作用在 `.reader-column`。

### 10.4 键盘快捷键（`lib/shortcuts.ts`）

| 键 | 作用域 | 行为 |
|---|---|---|
`Esc` | 全局 | 依次关闭：脚注浮层 → 气泡 → 工具条（并清空草稿） |
`Ctrl+Enter` | 气泡内 | 加入队列（= ✓） |
`Ctrl+/` | 全局 | 折叠/展开右栏（可选，按钮为主） |
`Ctrl+O` | 全局 | 添加资料库（可选加分） |

### 10.5 布局与折叠

- `AppShell` 用 CSS Grid：`grid-template-columns: auto 1fr auto`；左右栏宽度由 store 的 `panelWidth`（默认 260/360）→ 折叠时宽度 0 且 `display:none`。
- 折叠后中栏自适应：`.reader-column { max-width: maxLineWidth; margin: 0 auto }`，**保证不出现横向滚动条**（`min-width:0` 在 grid item 上必须有，这是最常见的横向滚动来源）。
- 骨架先渲染、内容后填，避免"白屏闪烁"；主题在 `index.html` 的 inline `data-theme` 预设（默认 light），首屏无白闪（P0-08）。

### 10.6 设置页字段（与 PRD §6.5 对应）

| Tab | 字段 / testid |
|---|---|
| Agent 引擎 | `engine-option-claude` / `engine-option-codex` / `engine-option-custom`（单选）；`engine-status-claude` / `engine-status-codex`（可用·版本号 / 未安装 / 已安装未登录）；`engine-detect-refresh`；`engine-model-input`；`engine-extraargs-input`；`timeout-input`（15–600）；`workdir-input`；并发字段 disabled |
| 自定义命令 | `custom-template-input`；`custom-stdin-toggle`；`custom-test-run`；`custom-test-output` |
| 阅读 | `font-scale-select`、`theme-select`、`maxwidth-input`、`recent-enabled-toggle` |
| 数据与隐私 | `data-dir-label`；`data-clear-annotations` / `data-clear-queue` / `data-clear-all`（+ 二次确认）；`privacy-text`（PRD 原文）；`app-version` |

### 10.7 空态与文案映射（直接取 PRD §6.4 原文）

`EmptyState` 组件接收 `{icon, title, description, action?}`；文案逐条照抄 PRD §6.4 六条 + 锚点失效文案。

### 10.8 data-testid 命名规范

- 全小写、`-` 分隔；`<区域>-<元素>[-<稳定 id>]`。
- 稳定 id 用**语义 id**（`questionId`/`annotationId`/`docKey`/`number`），**不用列表下标**（下标会随搜索/删除变化）。
- 列表行同时给数据属性便于复杂查询：`data-testid="doc-item" data-doc-key data-relpath`、`data-testid="queue-item-<id>" data-status="<status>"`。
- 命名总表见 §10.1 组件树注释 + §10.6。

---

## 11. 测试策略

### 11.1 Vitest 单测（`vitest.config.ts`，默认 node 环境，DOM 用例用 `/// @vitest-environment jsdom` 头）

| 文件 | 覆盖点 |
|---|---|
`shared/__tests__/docKey.test.ts` | 归一化（大小写/反斜杠/尾斜杠）；同路径稳定；不同路径不同 |
`shared/__tests__/textIndex.test.ts` | 空白折叠；块级分隔；`rangeToOffsets`/`offsetsToRange` 往返；跨段选区；跳过 `script/style/[data-xb-skip]` |
`shared/__tests__/anchor.test.ts` | 生成→解析 exact；改文本后 fuzzy 命中且 `startOffset` 变化；删句子后 stale；短引文误标防护（阈值）；打分与 tie-break |
`shared/__tests__/claudeStreamParser.test.ts` | text_delta 增量；thinking_delta 忽略；assistant 去重（无 delta 时）；result 权威；跨 chunk 断行；脏行/未知事件跳过；错误 subtype |
`shared/__tests__/codexStreamParser.test.ts` | item.completed(agent_message)；重复 id 去重；turn.completed；error 事件；乱序/未知跳过 |
`shared/__tests__/prompt.test.ts` | 含引文与问题、不含全文、空 prefix/suffix 省略 |
`main/store/__tests__/jsonFile.test.ts` | 原子写（无 tmp 残留）；坏 JSON → 备份 + fallback；并发写序列化 |
`main/store/__tests__/stateStore.test.ts` | 加载恢复；`running→queued+interrupted`；批注孤儿保留；recent 过滤 |
`main/services/__tests__/scanner.test.ts` | 递归 + 后缀过滤（大小写不敏感）+ 跳过 `node_modules/.git/.hidden` + 200 文件 + 5000/5MB 上限 + 不写入（mtime/哈希前后一致） |
`main/services/__tests__/docService.test.ts` | 编码回退（写 GB18030 临时文件 → 不抛异常）；标题提取顺序（title→h1→文件名）；fingerprint 稳定；prev/next 顺序 |
`main/services/__tests__/{questionService,annotationService}.test.ts` | 入队/编辑/删除；发送前锚点固化；apply 幂等；迁移不改号；序号不回收；clear 范围 |
`main/protocol/__tests__/pathGuard.test.ts` | `..`、绝对路径、符号链接逃逸、空字节、拒绝目录 |
`main/agents/__tests__/processRunner.test.ts` | 真实跑 `node tools/mock-agent.mjs`：stdin 传递、chunk 输出、超时 kill（15s 改 1s）、cancel killTree、非零退出码、ENOENT 归类 |
`main/agents/__tests__/{customEngine,agentRunner}.test.ts` | 模板解析（含 `{prompt}`）；mock `--fail` → `exit-code`；`--hang` → `timeout`；串行不并发（用 mock 输出时间戳断言）；cancelAll 后剩余保持 queued |
`renderer/__tests__/htmlPipeline.test.ts` | `<script>`/`onerror`/`iframe`/`meta refresh` 被删；`<base>` 生成；CSP 文本存在；外链标记 `data-xb-external`；远程 img 被剥；相对 img 保留 |
`renderer/__tests__/mdPipeline.test.ts` | 表格/代码块/任务列表渲染；MD 内 `<script>` 被剥；`language-ts` class 保留；相对图片 |
`renderer/__tests__/{rewriteUrls,overlayMath}.test.ts` | 规则表逐行；`innerToViewport/innerToOverlay`；`placeAboveOrBelow` 翻转边界；`placeBeside` 左右贴边 |

> 说明：jsdom **不实现** `Range.getClientRects`/`CSS.highlights` → 这些逻辑集中在 `overlayMath.ts`/`highlightRegistry.ts` 并**只做纯函数单测**，DOM 布局行为交给 E2E 验证。

### 11.2 mock agent（`tools/mock-agent.mjs`）

```js
#!/usr/bin/env node
// 零依赖。读 stdin 全量 prompt；按 --delay 分段输出；支持故障场景。
//   node tools/mock-agent.mjs [--delay 500] [--chunks 3] [--fail] [--hang] [--empty]
//   [--log c:/tmp/mock.log]   每次调用把 prompt 追加一行到日志（供 AC-07 断言"未发生调用"）
//   [--marker <id>]           输出里带上 marker，便于断言"回答与问题匹配不串位"
// --fail  → 输出一段后 exit 1
// --hang  → 打印一段后 sleep 600s（验证超时/取消与进程被杀）
// --empty → 直接 exit 0，不输出
const argv = process.argv.slice(2);
const num = (k, d) => { const i = argv.indexOf(k); return i >= 0 ? Number(argv[i+1]) : d; };
const flag = (k) => argv.includes(k);
let prompt = ''; for await (const c of process.stdin) prompt += c;
if (flag('--log')) appendFileSync(log, JSON.stringify({ t: Date.now(), prompt }) + '\n');
if (flag('--empty')) process.exit(0);
const chunks = num('--chunks', 3), delay = num('--delay', 400);
const marker = num('--marker', '') ;   // 由模板传入可识别 id
...
process.stdout.write(`第 ${i+1} 段：…（回显问题摘要：${prompt.slice(-40)}）\n`); await sleep(delay);
if (flag('--fail')) process.exit(1);
if (flag('--hang')) await sleep(600000);
```
- **默认无 `--delay` 时 400ms/段 × 3 段**，满足 AC-09"可见中途文本".
- 模板示例（设置页/测试夹具写进 `settings.json`）：
  `node F:/AI-workspace/新字/tools/mock-agent.mjs --delay 400 --chunks 3`（`passPromptVia:'stdin'`）。

### 11.3 Playwright E2E（`playwright.config.ts` + `tests/e2e/app.spec.ts`）

```ts
const app = await _electron.launch({
  args: [path.join(__dirname, '../../out/main/index.js')],
  env: { ...process.env, XUEBAN_DATA_DIR: tmpDir, XUEBAN_E2E: '1' },
});
const page = await app.firstWindow();
```
- **环境隔离**：每个 spec 用 `fs.mkdtemp` 造 `dataDir` 与 `libraryDir`；`helpers.ts` 提供 `seedSettings(dataDir, {...})`（在启动前写 `settings.json` 指向 mock agent + 超时 15s）与 `seedLibrary(dataDir, libraryDir)`。
- **主链路 spec（对应 AC-07~AC-13）**：
  1. 启动 →（seed 好的库已在）→ 右栏空态。
  2. 点 `doc-item` 打开 HTML 示例 → `doc-frame` 可见。
  3. 在 iframe 内划词：`page.frameLocator('[data-testid="doc-frame"]')` 里 `dblclick` 一段文本（或 `evaluate` 手动 `Selection`）→ `selection-toolbar` 出现。
  4. `selection-ask` → `ask-bubble` → 输入 → `ask-add-queue` → `queue-item-*` 出现（status queued）→ 断言 `mock.log` **行数未增加**（AC-07）。
  5. 切到 MD 文档再入队 1 条（AC-08 跨文档）。
  6. `queue-send-all` → 逐条 `answer-status` 变 running → done，中途断言 `answer-text` 长度递增（AC-09 流式）。
  7. `answer-apply-footnote-*` → `footnote-marker-1` 出现、`reference-section` 不存在、`annotation-card-*` 不存在（AC-11 ①）。
  8. 依次点 `answer-apply-reference-*` / `answer-apply-margin-*` / 再点回 footnote，每步断言"只有一种形态"（AC-11 全矩阵）。
  9. hover `footnote-marker-1` 300ms → `footnote-popover-content` 含问题文本（AC-12）。
  10. `app.close()` 再 launch（同 `dataDir`）→ 断言 `footnote-marker-1`、`annotation-card-*`、`queue-item-*` 仍在（AC-13）。
- **故障 spec（AC-10/16）**：`--fail` → 错误卡片 + `answer-retry-*`；`--hang` + 超时 15s → 超时卡片 + 进程被 kill；引擎全不可用（seed 时把 template 设为不存在命令）→ `queue-send-all` disabled + 提示 + `settings-open`。
- **注入失败兜底**：若 `_electron.launch` 在本机不稳定，退路是 `pnpm build` 后用 `electron` 直接跑并配 `--remote-debugging-port=9222` 让 Playwright `connectOverCDP` 接管（写在 `helpers.ts` 的 `launchApp()` 里做一次自动回退）。

### 11.4 手工/脚本验证清单

- 原文件不被修改（AC-01/AC-11/AC-22）：`helpers.hashTree(libraryDir)` 在流程前后比对（哈希 + mtime + 文件列表）→ 断言完全一致。
- 断网验证（AC-16③）：E2E 里额外断言 `security.ts` 的 blocked 日志为空（除 dev ws）。

---

## 12. 构建、运行与打包

### 12.1 `package.json` scripts

```json
{
  "dev": "electron-vite dev",
  "build": "tsc -p tsconfig.node.json --noEmit && tsc -p tsconfig.web.json --noEmit && electron-vite build",
  "start": "electron-vite preview",
  "test": "vitest run",
  "test:watch": "vitest",
  "test:e2e": "pnpm build && playwright test",
  "package": "pnpm build && electron-builder --win --dir",
  "package:zip": "pnpm build && electron-builder --win zip",
  "package:nsis": "pnpm build && electron-builder --win nsis"
}
```
- `main` 字段 → `out/main/index.js`（electron-vite 产物）。
- `electron.vite.config.ts`：`main: { build.rollupOptions.external: ['electron'] }`、`preload: { build.rollupOptions.output.format: 'cjs' }`（**sandbox preload 必须 CJS**）、`renderer: { plugins: [react(), cspDevPlugin()] }`。
- **Windows 注意**：`pnpm dev` 用 `electron-vite dev`（内部 spawn electron），若遇到路径含中文/空格的目录问题，用 `--outDir out` 且工程目录已在本机验证可跑（`F:/AI-workspace/新字` 含中文，建议 README 里注明"如 dev 启动失败请使用 ASCII 路径"）。**零原生依赖**：全部依赖都是纯 JS/TS，不需要 node-gyp / electron-rebuild。

### 12.2 `electron-builder.yml`

```yaml
appId: com.xueban.app
productName: 学伴
directories: { output: release, buildResources: build }
files: [ "out/**", "package.json" ]
extraResources:
  - { from: "sample-library", to: "sample-library" }
  - { from: "tools/mock-agent.mjs", to: "tools/mock-agent.mjs" }
win:
  target: [ { target: dir, arch: [x64] }, { target: zip, arch: [x64] } ]   # nsis 可选
  artifactName: "学伴-${version}-${arch}.${ext}"
asar: true
```
- 运行时路径解析（`env.ts`）：`app.isPackaged ? path.join(process.resourcesPath,'sample-library') : path.join(app.getAppPath(),'sample-library')`；同理 `mock-agent.mjs`。
- `app.setAppUserModelId('com.xueban.app')`。

### 12.3 常见坑清单（写给工程师）

1. `claude`/`codex` 是 `.cmd` shim → **必须 `cross-spawn`**；`shell:false` 直呼 `claude` 会 ENOENT。
2. claude 会把 `NODE_EXTRA_CA_CERTS` 警告写到 stderr → **不判定失败**。
3. `sandbox` 属性必须在设置 `src` **之前**；否则首个文档可能未生效。
4. 切换文档时 `URL.revokeObjectURL(prev)`，否则内存泄漏（30 分钟阅读要求无泄漏）。
5. 卸载/隐藏 iframe 前先清空 `CSS.highlights` 与所有 Range 引用（避免持有已销毁 document 的引用）。
6. `iframe.contentDocument` 在 `load` 事件后才可用 → 所有测量都在 `onLoad` 之后。
7. grid item 记得 `min-width:0`，否则长代码块会撑出横向滚动条（AC-09/折叠侧栏）。
8. IPC 回调里不要直接改 React state 引用；`appendDelta` 用不可变更新且节流。

---

## 13. 需求覆盖矩阵（P0 → 设计章节 → 任务）

| P0 | 设计章节 | 任务 |
|---|---|---|
| P0-01 目录/最近目录/启动恢复 | §4.1 §4.3 §10.7 | T04 T12 |
| P0-02 递归扫描/过滤/上限/只读 | §5.4（只读铁律）§4.4、`scanner.ts` | T04 |
| P0-03 目录树/平铺/高亮 | §10.1 | T12 |
| P0-04 文件名搜索 | §10.1 | T12 |
| P0-05 最近打开/滚动恢复 | §4.1 `DocReadingState` §5.9 | T04 T08 T12 |
| P0-06 HTML 隔离渲染 | §5.1–5.6 | T05 T08 |
| P0-07 Markdown 渲染 | §5.2 | T08 |
| P0-08 字号/主题/行宽/上下篇 | §5.7 §10.3 | T08 T12 |
| P0-09 划词工具条 | §6.1–6.3 | T09 |
| P0-10 追问气泡 | §6.3 | T09 |
| P0-11 提问条目结构 | §3 `QuestionItem/Anchor` | T02 T07 T09 |
| P0-12 队列累积/编辑/删除/跨文档 | §6.4 §10.1 | T03 T10 |
| P0-13 全部发送（串行） | §8.9 | T06 T10 |
| P0-14 回答卡片+流式 | §6.5 §10.2 | T10 |
| P0-15 错误/超时/重试 | §8.7 | T06 T10 |
| P0-16 回答卡片操作 | §7.6 | T11 |
| P0-17 脚注上标 | §7.5 | T11 |
| P0-18 文末参考 | §7.6 | T11 |
| P0-19 侧边批注 | §7.6 §7.7 | T11 |
| P0-20 互斥/迁移 | §7.6 | T03 T11 |
| P0-21 持久化恢复/降级 | §7.3 §4.3 | T02 T11 |
| P0-22 不改原文件 | §1.2 铁律4 §5.4 | T04 T05 T13 |
| P0-23 引擎检测/四态 | §8.6 | T06 T12 |
| P0-24 引擎选择/参数/超时 | §3 `Settings` §8 | T02 T06 T12 |
| P0-25 自定义命令/Mock | §8.5 §11.2 | T06 T13 |
| P0-26 无引擎引导 | §8.6 §10.7 | T10 T12 |
| P0-27 隐私/零上传 | §5.5 §5.6 §10.6 | T02 T05 T12 |

---

## 14. 风险登记与兜底

| # | 风险 | 概率 | 影响 | 兜底 |
|---|---|---|---|---|
| R1 | `blob:` iframe 的 `contentDocument` 在本机 Electron 版本上因 origin 策略不可访问 | 低 | 高（阻塞主链路） | ① 生产用 `app://`（ADR-08）避免 `file://` opaque origin；② 若仍失败，降级为「同窗口内 `CSSStyleSheet` 隔离 + `adoptedStyleSheets` 只作用于自身 style 元素」的思路不可靠 → 直接退到**主 DOM + iframe 双轨**：HTML 用 iframe（坐标换算）、MD 用主 DOM（React 渲染）。`DocFrame` 已按"载体无关接口"（`mount/ measure/ getIndex/ toViewport`）封装，切换成本约 1 人日。**T08 第一天必须先用 20 行 demo 验证此点** |
| R2 | claude 输出格式在用户机器的小版本变化 | 中 | 中 | 解析器全程容错跳过未知事件；`result` 为权威；`--output-format stream-json` 已实测 2.1.337 可用；`sawDeltas` 决定是否回退 `assistant` 文本；最坏情况"只在结束时出现全文"仍满足功能 |
| R3 | codex 长期未登录 | 高（现状） | 低 | UI 明确四态 + 引导；E2E 用 mock 走 custom 引擎；`codexEngine` 的解析器仍有 JSONL 夹具单测，等用户登录即可用 |
| R4 | `taskkill` 对 `node .cmd` 子进程树无效导致残留 | 中 | 中 | `taskkill /T /F` + 记录 pid 复查（`pgrep` 类检查省略）；E2E 在 `--hang` 用例后检查 `process.kill(pid,0)` 抛错（已退出） |
| R5 | DOMPurify 保留 `<style>` 但我们需要先收集再删除 —— 顺序错了会样式丢失 | 中 | 低 | `htmlPipeline` 单测断言"内嵌 `<style>` 的页面渲染后 `<style id="xb-doc-style">` 含原样式文本" |
| R6 | 中文/空格路径导致 `pnpm dev` 或打包路径错误 | 中 | 中 | README 注明；`env.ts` 全部用 `path.join`/`fileURLToPath`，不对路径做字符串拼接 |
| R7 | 5MB 大 HTML 导致 TextIndex 构建 + DOMPurify 超预算（>800ms） | 中 | 中 | 大文档先显示骨架（P0-08 允许"正文可见"延迟）；`DOMPurify` 之后再做 TextIndex；必要时用 `requestIdleCallback` 分片（保留接口） |
| R8 | 1000+ 批注时 `annotationStore.resolveAll` 慢 | 低 | 低 | exact 命中 O(1)；fuzzy 才扫描；按 docKey 预过滤；超 2000 条可切分片（§4.4） |
| R9 | Playwright `_electron.launch` 在 Windows + 中文路径不稳 | 中 | 中 | README + `helpers.launchApp()` 自动回退 `connectOverCDP`；E2E 也可用 ASCII 临时目录跑 |
| R10 | 字号 `transform:scale` 后子文档内原生滚动条/选区拖拽体验略糙 | 低 | 低 | 已知可接受（无内部滚动条，因为 iframe 高度=内容高度）；如用户在 5 档（1.3×）下觉得文字模糊，改用 `scale` 的整数倍优化或退回 `font-size` 调整（仅影响 `readerTheme`/`useDocFrame`） |

---

## 15. 未决项与假设（工程可直接按此实现）

1. **不改公开的 PRD 假设**（§10.1 全部采纳）：只发引文+问题；旁挂保存；三选一互斥；序号每文档递增不回收；脚注与文末参考共用序号；不执行文档脚本；无 TTS。
2. **未明确但需拍板的细则（本文已拍）**：
   - 队列"显示序号" = 列表当前位置（删除后重排，PRD P0-12 要求）；`seq` 只用于稳定排序。
   - 取消不保存半截回答（`answer` 不落盘），界面显示「已取消」。
   - 删除队列条目**不删除**其批注（批注带 snapshot 自洽）；反之移除批注不影响队列条目。
   - 删除资料库**保留**批注（按 docKey），重新添加同目录批注自动回归（Q8）。
   - 最近打开 10 条（`recentEnabled=false` 时为空）；最近目录 8 个。
   - `reference` 表单条回答折叠默认**收起**（避免文末过长）。
3. **明确不做（P0 之外）**：TTS、导出 HTML、TOC、全文搜索、书签、多标签、导入导出批注、执行文档 JS、`--dangerously-skip-permissions`、内嵌浏览器。
4. **向后兼容**：所有 JSON 带 `version` 字段；后续加字段用可选属性 + `defaults` 合并，不做破坏性迁移。
