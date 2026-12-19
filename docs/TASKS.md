# 学伴（Study Companion）实现任务清单

| 项 | 内容 |
|---|---|
| 文档版本 | v1.0 |
| 日期 | 2026-12-17 |
| 作者 | 高见远（架构师） |
| 上游 | `docs/ARCHITECTURE.md`（本文所有路径/类型/接口与该文档一致） |
| 任务数 | **13 个**（T01–T13），按实现顺序排列 |
| 总估时 | ≈ 19–21 人日（含自测，不含整改） |
| 关键路径 | T01 → T02 → T04 → T05 → T08 → T09 → T10 → T11 → T12 → T13 |

> **关于任务数的说明**：本清单按主理人（team-lead）第 10 条要求拆为 8–14 个可独立验收的任务，因此高于默认"≤5 个任务"的粗粒度上限。为兼容两种粒度，§4 给出 5 组聚合映射（可直接当 5 个里程碑用）。

> **工程师阅读顺序**：先读 `ARCHITECTURE.md` 的 §1.2（边界铁律）、§3（数据契约）、§7（锚点）、§8（Agent），再照本文逐条实现。**不要在 T01 就试图跑通全链路。**

---

## 1. 任务总览

| ID | 任务 | 依赖 | 估时 | 可并行 |
|---|---|---|---|---|
| T01 | 项目基础设施与可运行骨架 | — | 1.0 | — |
| T02 | 共享契约 + 持久化 Store + preload 桥 | T01 | 2.0 | — |
| T03 | 队列与批注服务（main：questionService / annotationService） | T02 | 1.5 | ✅ 组A |
| T04 | 资料库服务与递归扫描 | T02 | 1.5 | ✅ 组A |
| T05 | 文档服务、编码、路径防护、`app://` + `xueban-asset://` 协议 | T02, T04 | 2.0 | ✅ 组B |
| T06 | Agent 适配层（引擎/解析器/进程/串行执行器） | T02 | 2.0 | ✅ 组A |
| T07 | 可见文本索引与锚点引擎（shared 纯逻辑） | T02 | 1.5 | ✅ 组A |
| T08 | 文档载体与渲染管线（iframe + HTML/MD 管线 + 主题字号） | T05, T07 | 2.0 | — |
| T09 | 划词、工具条、追问气泡 | T03, T07, T08 | 1.5 | — |
| T10 | 队列面板、回答卡片、流式与错误 | T06, T09 | 2.0 | — |
| T11 | 回填与批注（脚注/文末/侧边 + 迁移） | T07, T08, T10 | 2.5 | — |
| T12 | 应用外壳：三栏 / 顶栏 / 目录树 / 设置 / 主题 / 快捷键 | T04, T06, T08, T09 | 2.0 | 与 T10/T11 并行 |
| T13 | E2E、夹具、打包与性能验证 | 全部 | 2.0 | — |

**并行建议**：T02 完成后立刻开 4 条线（T03 / T04 / T06 / T07）；T05 在 T04 后开始；T08 在 T05+T07 后开始。

---

## 2. 任务详情

### T01 项目基础设施与可运行骨架

**目标**：`pnpm dev` 能起窗口、`pnpm build` 能出产物、`pnpm test` 能跑（0 用例通过）、mock agent 能被 `node` 直接跑通、示例资料库就位。**不含任何业务逻辑。**

**涉及文件**（新建 24 个）：
```
package.json  .npmrc  .gitignore  README.md
electron.vite.config.ts  electron-builder.yml
tsconfig.json  tsconfig.node.json  tsconfig.web.json
vitest.config.ts  playwright.config.ts
src/renderer/index.html
src/main/index.ts  src/main/env.ts  src/main/window.ts
src/preload/index.ts
src/renderer/src/main.tsx  src/renderer/src/App.tsx  src/renderer/src/env.d.ts
tools/mock-agent.mjs
sample-library/01-视频规格入门.html
sample-library/02-渲染管线笔记.md
sample-library/02-素材与工具/03-素材清单.md
sample-library/assets/diagram.svg
```

**实现要点**
1. 依赖见 §3；`.npmrc` 写 `node-linker=hoisted`、`strict-peer-dependencies=false`。
2. `electron.vite.config.ts`：main/preload/renderer 三段；`preload.build.rollupOptions.output.format='cjs'`；renderer 加 `cspDevPlugin()`（`transformIndexHtml` 在 `command==='serve'` 时把 index.html 的 CSP meta 换成开发版，见 ARCHITECTURE §5.5）。
3. `src/renderer/index.html` 写**生产 CSP**（ARCHITECTURE §5.5 第一段，逐字照抄）。
4. `src/main/env.ts`：`getDataDir()`（`XUEBAN_DATA_DIR` 覆盖 + `app.setPath('userData', dir)`）、`isDev`、`isE2E`（`XUEBAN_E2E=1`）、`sampleLibraryPath()`、`mockAgentPath()`。
5. `src/main/window.ts`：`webPreferences: { preload, contextIsolation:true, nodeIntegration:false, sandbox:true, webviewTag:false, spellcheck:false }`，`show:false` + `ready-to-show`（E2E 下 `show:true`），`width:1440,height:920,minWidth:1080,minHeight:680`。
6. `src/renderer/src/App.tsx` 先只渲染一行占位文字（T12 会整体替换）。
7. `tools/mock-agent.mjs`：按 ARCHITECTURE §11.2 实现（`--delay/--chunks/--fail/--hang/--empty/--log`），零依赖、只读 stdin、写 stdout。
8. 示例资料库三篇文档必须**真能验**：`01-视频规格入门.html` 内嵌 `<style>`（改 body 背景/字体以验证不污染外壳）+ `<img src="./assets/diagram.svg">` + 一个 `<script>alert(1)</script>`（验隔离）+ 一个 `<a href="https://example.com">`（验外链）；`02-渲染管线笔记.md` 含 5×5 表格、```ts 代码块、`- [x]/- [ ]` 任务列表、相对图片；`03-素材清单.md` 放子目录里验证层级。

**验收要点**
- `pnpm i` 无原生编译（不出现 node-gyp）。
- `pnpm dev` 出现窗口且渲染进程控制台无 CSP 报错。
- `pnpm build` 产出 `out/main/index.js`、`out/preload/index.js`、`out/renderer/index.html`。
- `echo "问题" | node tools/mock-agent.mjs --delay 100 --chunks 2` 分段输出且退出码 0；加 `--fail` 退出码 1；加 `--empty` 无输出退出 0。

---

### T02 共享契约 + 持久化 Store + preload 桥

**目标**：把 ARCHITECTURE §3 的类型、§4 的持久化、§9 的 IPC 桥一次做对。这是全项目的类型源头，**必须第一个完成且不再大改**。

**涉及文件**（新建 19 个 / 修改 2 个）：
```
src/shared/types.ts          src/shared/constants.ts
src/shared/ipc.ts            src/shared/api.ts           src/shared/docKey.ts
src/shared/__tests__/docKey.test.ts
src/main/store/jsonFile.ts   src/main/store/defaults.ts  src/main/store/stateStore.ts
src/main/store/__tests__/jsonFile.test.ts
src/main/store/__tests__/stateStore.test.ts
src/main/services/settingsService.ts
src/main/security.ts
src/main/ipc/index.ts  src/main/ipc/appIpc.ts  src/main/ipc/settingsIpc.ts  src/main/ipc/systemIpc.ts
src/renderer/src/api/bridge.ts  src/renderer/src/api/eventWiring.ts
（修改）src/preload/index.ts  src/renderer/src/env.d.ts
```

**实现要点**
1. `types.ts` **逐字**照 ARCHITECTURE §3；`constants.ts` 放：`MAX_FILES=5000`、`MAX_FILE_BYTES=5*1024*1024`、`SKIP_DIRS=['node_modules','.git']`、`SUPPORTED_EXT`、`FONT_SCALES`、`TIMEOUT_MIN/MAX/DEFAULT`、`RECENT_LIBRARY_MAX=8`、`RECENT_DOC_MAX=10`、`STATE_VERSION=1`。
2. `jsonFile.ts`：`readJsonFile`（损坏 → `backups/<name>.<ts>.corrupt.json` + fallback）、`writeJsonFile`（tmp+fsync+rename）、按路径的串行写队列 + 50ms 合并 + `flushAll()`。
3. `stateStore.ts`：`load()`（含 §4.3 的 5 步修复逻辑）、`snapshot()`、`patch(StatePatch)` 广播、以及各实体的 upsert/remove；**任何变更都立刻落盘并 `ev:statePatch`**。
4. `settingsService.ts`：`update(patch)` 做浅合并 + 校验夹取（`timeoutSec` 夹到 15–600；`fontScaleLevel` 1–5；`theme` 枚举；`maxLineWidth` 480–1200；`activeEngineId` 必须存在）。
5. `security.ts`：按 ARCHITECTURE §5.6 实现（webRequest 白名单、`setPermissionRequestHandler` 全拒、`setWindowOpenHandler`、`will-navigate`）。
6. `preload/index.ts`：实现完整 `XuebanApi`（§9.2），事件订阅返回 unsubscribe，**不得暴露 `ipcRenderer`**。
7. `ipc/appIpc.ts`：`app:getSnapshot`、`app:clearData`、`app:loadSampleLibrary`（后者依赖 T04，先留 `throw new Error('TODO T04')` 亦可，但**必须在 T04 回来补齐**）。
8. `ipc/systemIpc.ts`：`clipboard:writeText`、`shell:openExternal`（只允许 `http/https/mailto`）。
9. `bridge.ts`：`export const api: XuebanApi = window.xueban`（带运行时存在性断言，缺则抛中文错误）。
10. `eventWiring.ts`：集中订阅 5 个事件 → 分派到 store（T02 先只处理 `settings/libraries/engines/toast`，其余分支后续任务追加）。

**验收要点**
- `pnpm test` 通过：docKey 稳定性、jsonFile 原子写与损坏备份、stateStore `running→queued+interrupted`、孤儿批注保留、recent 过滤。
- `app:getSnapshot` 返回 `AppSnapshot`（`libraries:[]`、`settings` 为默认值）。
- 手工删除 `settings.json` 内容为 `{{{` → 启动不崩，`warnings` 含损坏提示，`backups/` 出现文件。

---

### T03 队列与批注服务（main）

**目标**：PRD P0-11 / P0-12 / P0-20 / P0-21 的**服务端规则**全部落在 main，UI 只做展示。

**涉及文件**（新建 6 个 / 修改 1 个）：
```
src/main/services/questionService.ts
src/main/services/annotationService.ts
src/main/ipc/questionIpc.ts
src/main/ipc/annotationIpc.ts
src/main/services/__tests__/questionService.test.ts
src/main/services/__tests__/annotationService.test.ts
（修改）src/main/ipc/index.ts
```

**实现要点**
1. `questionService`：`add(NewQuestionInput)`（分配 `seq`、校验 `anchor.quote` 非空、`status='queued'`）、`updateQuestion`（仅非 running 允许）、`delete`、`clear`、`setStatus`、`setAnswer`、`setError`、`resetForRetry`、`markInterrupted`（重启恢复用）。
2. `annotationService.apply(questionId, form)` **严格按 ARCHITECTURE §7.6 的伪码**：幂等 / 迁移（`number` 不变）/ 新建时 `number = reading[docKey].nextNoteNumber++`（写 reading 并落盘）。
3. `annotationService` 需要**从 question 拷贝**：`anchor`、`snapshot{quote,question,answerText}`（answer 为空则拒绝回填，返回中文错误）。
4. `annotation:markStale` 只在值变化时落盘（避免写风暴）。
5. `queue:add` 返回 QuestionItem；若 `sendNow` → 调用 T06 的 `agentRunner.sendOne(id)`（T03 先只 `setStatus('queued')` 并在文件里留 `// TODO T06: runner.sendOne(id)`，T06 落地后补一行）。
6. 所有 handle 内 `try/catch` → 抛中文 Error（renderer 只显示 message）。

**验收要点**
- 单测：入队 3 条 → `seq` 递增；删除后重排（由 UI 位置体现，服务不重写 seq）；`apply` 同 form 幂等不新增；`apply` 换 form 不上改 number；`nextNoteNumber` 不回收；`answer` 为空时 `apply` 抛错。

---

### T04 资料库服务与递归扫描

**目标**：PRD P0-01 / P0-02 / P0-03(数据部分) / P0-05(数据部分)，AC-01 / AC-02。

**涉及文件**（新建 5 个 / 修改 1 个）：
```
src/main/services/libraryService.ts
src/main/services/scanner.ts
src/main/ipc/libraryIpc.ts
src/main/services/__tests__/scanner.test.ts
src/main/services/__tests__/libraryService.test.ts
（修改）src/main/ipc/index.ts（并在 appIpc 补 app:loadSampleLibrary）
```

**实现要点**
1. `scanner.scan(rootPath, { onProgress })`：`readdir(dir,{withFileTypes:true})` 递归；跳过 `node_modules/.git` 与 `.` 开头项；后缀（小写）`html|htm|md|markdown`；每个文件 `stat` 取 size/mtimeMs；`>5MB` 计入 `skippedTooLarge`；文件数到 5000 → `truncated=true` 并停止；每 200 个文件 `onProgress`；`docKey = makeDocKey(rootPath, relPath)`（用 node:crypto sha1）。
2. 排序：目录优先、同级按 `name` 的 `localeCompare('zh-CN', {numeric:true})`。
3. `libraryService`：`add(rootPath)`（去重：同 rootPath 已存在则返回已有库 + 重扫）、`remove(id)`（**只删 library 记录，不删批注**）、`rescan(id)`、`recentLibraryIds` 维护（≤8，去重，最近优先）、`lastLibraryId/lastDocRelPath` 写入 session。
4. **目录不存在**（`stat` 失败）：不抛异常 → 返回 `{ library, scan:{docs:[],truncated:false,...,scanError:'目录不存在或无法访问'} }`，UI 层提示并允许重新选择（P0-01 验收）。
5. **只读纪律**：本任务中除 `libraryService.add` 里的 `resolve/realpath` 外，**不得出现任何 `write*`/`mkdir` 调用**。

**验收要点**
- 单测：造 200 文件混合目录（含 `.jpg/.pdf/.txt`、子目录、`.hidden/`、`node_modules/`）→ 只出 4 类后缀、层级正确、`.hidden` 与 `node_modules` 内的 HTML 不出现。
- 单测：写一个 6MB 的 `.html` → 被计入 `skippedTooLarge` 且不在 `docs`。
- 单测：扫描前后 `hashTree(dir)` 完全一致（哈希 + mtime + 文件列表）。
- 手工：删掉库目录后 `rescan` 不崩溃并带 `scanError`。

---

### T05 文档服务、编码、路径防护与两个协议

**目标**：PRD P0-06 的服务端部分、P0-22、P0-27（网络白名单已 T02）、§8.3 的越权防护，AC-04。

**涉及文件**（新建 9 个 / 修改 3 个）：
```
src/main/services/docService.ts
src/main/services/encoding.ts
src/main/protocol/appProtocol.ts
src/main/protocol/assetProtocol.ts
src/main/protocol/pathGuard.ts
src/main/protocol/mime.ts
src/main/ipc/docIpc.ts
src/main/protocol/__tests__/pathGuard.test.ts
src/main/services/__tests__/docService.test.ts
（修改）src/main/index.ts（protocol.registerSchemesAsPrivileged + handle）
（修改）src/main/window.ts（生产 loadURL('app://xueban/index.html')）
（修改）src/main/ipc/index.ts
```

**实现要点**
1. `encoding.ts`：`decode(buf)` → `{text, encoding, fallback}`：① BOM（UTF-8/UTF-16LE/BE）；② 严格 `new TextDecoder('utf-8',{fatal:true})`；③ 失败 → 试 `utf-16le`（若含大量 `\0`）→ 再 `gb18030`；④ 全失败 → `utf-8` 非严格 + `fallback=true`。（Node 的 `TextDecoder` 支持 `gb18030`，无需额外依赖）
2. `docService.open(libraryId, relPath)`：`pathGuard.resolveSafe` → 读文件 → `decode` → `fingerprint = sha1(content).slice(0,16)` → `title`：`<title>` → 首个 `<h1>` → `displayName`（**HTML 用正则/DOMParser 都不行（main 无 DOM）→ 用轻量正则提取 `<title>(.*?)</title>` 与第一个 `<h1[^>]*>(.*?)</h1>` 并去标签、去实体基本项；MD 用 `/^#\s+(.+)$/m`**；失败则 `displayName`）→ 更新 `reading[docKey].lastOpenedAt`、`session.lastDocRelPath` → 计算同目录 `prevRelPath/nextRelPath`（按 T04 的排序）。
3. `pathGuard.resolveSafe(root, rel)` 严格按 ARCHITECTURE §5.4：空字节拒绝 / `path.resolve` 前缀校验 / `realpath` 后再校验 / 拒绝目录。
4. `assetProtocol`：按 §5.4 实现，`mime.isAllowed` 白名单，响应带 `Cache-Control:no-store`、`X-Content-Type-Options:nosniff`，403/404 不抛异常只记日志。
5. `appProtocol`：只服务 `out/renderer/**`，同样过 `pathGuard`（root = `out/renderer`）。
6. `registerSchemesAsPrivileged` 必须在 `app.whenReady()` **之前**（`main/index.ts` 顶层）。
7. `docIpc`：`doc:open`、`doc:updateReading`（`scrollTop` 去抖由 renderer 负责，main 只写）。

**验收要点**
- `pathGuard` 单测：`../../etc/passwd`、`../a`、`C:\Windows\win.ini`、`a/../b/../../c`、含 `\0`、库内符号链接指向库外、指向目录 → 全部 `null`/拒绝；正常相对路径 → 通过。
- 单测：写 GB18030 的 md 文件 → `open` 不抛异常且 `fallback=true`。
- 单测：`fingerprint` 在被修改后变化；`prev/next` 边界（首篇 prev=null）。
- E2E（T13 验）：`<img src="../../secret.txt">` 请求被 403 拒绝且界面不崩。

---

### T06 Agent 适配层

**目标**：PRD P0-13 / P0-14 / P0-15 / P0-23 / P0-24 / P0-25 的后端，AC-09 / AC-10 / AC-15 / AC-16②。

**涉及文件**（新建 20 个 / 修改 2 个）：
```
src/shared/prompt.ts
src/shared/parsers/claudeStreamParser.ts   src/shared/parsers/codexStreamParser.ts
src/shared/parsers/plainTextParser.ts
src/shared/__tests__/prompt.test.ts
src/shared/__tests__/claudeStreamParser.test.ts
src/shared/__tests__/codexStreamParser.test.ts
src/main/agents/agentEngine.ts    src/main/agents/processRunner.ts
src/main/agents/detect.ts         src/main/agents/claudeEngine.ts
src/main/agents/codexEngine.ts    src/main/agents/customEngine.ts
src/main/agents/agentRunner.ts    src/main/ipc/agentIpc.ts
src/main/agents/__tests__/{processRunner,customEngine,claudeEngine,codexEngine,agentRunner}.test.ts
（修改）src/main/ipc/index.ts；并在 T03 的 questionService 里补 `sendNow → runner.sendOne`
```

**实现要点**（全部照 ARCHITECTURE §8，不自行发挥）
1. `processRunner`：`cross-spawn`、`shell:false`、`windowsHide:true`、写 stdin、**stderr 只收集**、超时、`killTree`（Windows `taskkill /pid <pid> /T /F`）、`ProcessRegistry` 全局 Set（`before-quit` 兜底清理）。
2. `claudeEngine`：argv 见 §8.3；**过滤掉 `--dangerously-skip-permissions`**；解析器照事件表（thinking 忽略、assistant 去重、result 权威）。
3. `codexEngine`：argv 见 §8.4；`detect` 用 `codex login status` 判 `Not logged in`；`availability!=='ready'` 时 `run()` 直接 `emit error('not-logged-in')`（**不 spawn**）。
4. `customEngine`：`shell-quote.parse` → argv；`{prompt}` → argv 级替换；`passPromptVia==='stdin'` → 写 stdin；`plainTextParser` 直接按 chunk emit。
5. `detect.ts`：三引擎并行、每个 4s 超时、整体 5s、30s 缓存、`force` 绕过。
6. `agentRunner`：待办 FIFO + `sendOne` 插队首；`cancelAll` 后剩余保持 `queued`；`ev:agentDelta` 节流 ≤20/s；`done` 用 `finalText` 覆盖并写 `AnswerRecord`（含 `durationMs`）；`error` 走 §8.7 归类表（中文 message + `detail` 尾部 800 字）。
7. `agent:detect` 通道返回 `EngineStatus[]` 并 `ev:statePatch{entity:'engines'}`。

**验收要点**
- 单测（解析器）：喂真实抓到的 JSONL 片段（把本机 claude 的输出贴成 fixture）→ 增量文本正确、无重复、`thinking` 未混入、`result` 权威；跨 chunk 断行正确；脏行跳过。
- 单测（processRunner）：`node tools/mock-agent.mjs` → 收到 3 段；`--hang` + `timeoutMs:800` → `timedOut:true` 且进程已退出（`process.kill(pid,0)` 抛错）。
- 单测（agentRunner）：3 条 queued → 严格串行（mock 时间戳可验证）；`--fail` → `error.kind==='exit-code'`；`cancelAll` 后剩余仍 `queued`。
- 手工（连真实 CLI）：`claude` 可用 → 一条问题能拿到中文答案；`codex` 未登录 → 卡片提示"未登录"，**不出现进程残留**。

---

### T07 可见文本索引与锚点引擎

**目标**：PRD P0-11 的锚点结构、P0-21 的重定位与降级、§7.2 的全部算法。**纯逻辑，与 UI 无关，可 jsdom 单测。**

**涉及文件**（新建 4）：
```
src/shared/textIndex.ts
src/shared/anchor.ts
src/shared/__tests__/textIndex.test.ts
src/shared/__tests__/anchor.test.ts
```

**实现要点**
1. `buildTextIndex(rootDoc, rootEl)`：TreeWalker + `SKIP_SELECTOR` + 隐藏元素跳过 + 块级分隔空格 + `normText`；`segments` 带 `rawStart/rawLen/normStart/normEnd/hasSep`。
2. 映射函数全套，签名照 ARCHITECTURE §7.1；**注意 `quote` trim 后要回退 `startOffset`**（§7.2 末尾的括号提醒）。
3. `buildAnchor(index, range, fingerprint)`、`resolveAnchor(index, anchor)`（三级降级 + 打分 + 阈值，照 §7.3 逐条实现，**阈值写进常量并单测**）。
4. 性能约束：`getComputedStyle` 按父元素缓存；`indexOf` 循环允许重叠。

**验收要点**
- 单测覆盖：`<p>foo</p><p>bar</p>` → `text === 'foo bar'`；选中 `bar` 的 offsets 与 `rangeToOffsets` 往返一致；跨段落选区生成的 quote 含单个空格；`<script>/<style>` 内文本不进入索引。
- `resolveAnchor`：同指纹 exact 命中；把原句改 3 个字 → `fuzzy` 且 `startOffset` 更新；删掉整句 → `stale`；连续两处相同引文 → 用 prefix/suffix 选中正确那处（打分 tie-break）；短引文（2 字）只在上下文够强时接受。

---

### T08 文档载体与渲染管线（iframe + HTML/MD + 主题字号）

**目标**：PRD P0-06 / P0-07 / P0-08，AC-04 / AC-05。**本任务第一天先做一个 20 行验证 demo**：`blob:` + `sandbox="allow-same-origin"` 的 iframe 能否从父级拿到 `contentDocument`（ARCHITECTURE §14 R1）。验证通过再往下做；不通过立即上报（走 R1 兜底）。

**涉及文件**（新建 12 / 修改 1）：
```
src/renderer/src/reader/htmlPipeline.ts
src/renderer/src/reader/mdPipeline.ts
src/renderer/src/reader/rehypeAssetRewrite.ts
src/renderer/src/reader/rewriteUrls.ts
src/renderer/src/reader/docTemplate.ts
src/renderer/src/reader/reader.css
src/renderer/src/reader/readerTheme.ts
src/renderer/src/reader/DocFrame.tsx
src/renderer/src/reader/useDocFrame.ts
src/renderer/src/reader/__tests__/{htmlPipeline,mdPipeline,rewriteUrls}.test.ts
（修改）src/renderer/src/styles/tokens.css（在 T12 建，这里只用变量名约定；若 T12 未就绪，先内联默认值到 readerTheme）
```

**实现要点**
1. `rewriteUrls.ts`：实现 §5.3 规则表为纯函数 `rewriteUrl(raw, ctx) → {kind:'keep'|'proto'|'drop', value?}`；ctx 含 `libraryId/docDir/allowExternal`。
2. `htmlPipeline`：DOMParser → 提 title → 收 `<style>`/`<link>` → 删危险节点 → 重写 URL → `DOMPurify.sanitize` → 返回 `{title, headStyles, bodyHtml}`。
3. `mdPipeline`：unified 链（顺序照 §5.2）；`MD_SCHEMA` 显式放行 `code.className=/^language-./`、`input[type|checked|disabled]`。
4. `docTemplate.buildDocHtml({...})`：输出 §5.2 的模板（含 sub-doc CSP、`<base>`、三个 `<style>`）。
5. `useDocFrame`：创建/切换 `blob:` URL（切换时 revoke）、sandbox 属性、`onLoad` 后 `measure()`、`ResizeObserver`、图片 `load` 监听、`scale` 变化、`maxLineWidth` 变化、`scrollTop` 恢复与上报（400ms 去抖）、`innerToViewport/innerToOverlay` 暴露。
6. `DocFrame.tsx`：§5.7 的 DOM 结构（`reader-scroll` / `reader-column` / `doc-stage` / `doc-scale` / `iframe` / `overlay-layer` / `pinned-layer`），`data-testid="doc-frame"`、`reader-scroll`。
7. `reader.css`：正文排版（行高 1.75、标题层级、表格/代码块/任务列表/引用/图片 max-width、`pre{overflow-x:auto}`、`::highlight(xb-*)`、hljs token 颜色（用 CSS 变量）、`.xb-doc-root{...}`）。
8. 外链点击：`iframe.contentDocument.addEventListener('click', …)` 命中 `a[data-xb-external]` → `api.shell.openExternal`；一律 `preventDefault`。
9. 字号变化：记录视口顶部文本偏移 → 改 scale → 还原（§5.9）。

**验收要点**
- 单测：`<script>alert(1)</script>`、`<img onerror>`、`<iframe>`、`<meta http-equiv=refresh>` 全部不出现在输出；`<base href="xueban-asset://...">` 存在；CSP 文本含 `script-src 'none'`；外链带 `data-xb-external`；`http(s)` 图片 src 被删；相对图片保留。
- 单测：MD 表格/代码块/任务列表渲染正确，`language-ts` 保留，MD 中的 `<script>` 被剥。
- 手工/E2E：示例 HTML 打开后（a）无 alert（b）图片显示（c）文档的 `body` 背景色**不影响外壳**（d）点外链在系统浏览器打开、应用内不跳转。
- 手工：A+/A- 后正文字号可见变化，**滚动位置不回到顶部**。

---

### T09 划词、工具条、追问气泡

**目标**：PRD P0-09 / P0-10，AC-06 / AC-07。

**涉及文件**（新建 8 个 / 修改 1 个）：
```
src/renderer/src/components/selection/useSelectionCapture.ts
src/renderer/src/components/selection/SelectionToolbar.tsx
src/renderer/src/components/selection/AskBubble.tsx
src/renderer/src/reader/overlayMath.ts
src/renderer/src/lib/excerpt.ts
src/renderer/src/store/uiStore.ts
src/renderer/src/store/questionStore.ts
src/renderer/src/reader/__tests__/overlayMath.test.ts
（修改）src/renderer/src/reader/DocFrame.tsx（挂载浮层与 useSelectionCapture）
```

**实现要点**
1. `overlayMath.ts`：`innerToViewport/innerToOverlay/placeAboveOrBelow/placeBeside/clamp`（§5.7 §6.2 的公式）；**纯函数，先写单测**。
2. `useSelectionCapture`：订阅子文档 `selectionchange`（40ms 去抖）+ 父级 `keydown(Esc)` + 子文档 `mousedown` + `.reader-scroll` 的 `scroll`；产出 `{active, quote, anchor, rects, rawText}`；`quote/anchor` 必须由 `buildTextIndex`+`buildAnchor` 得到（**不能用 `selection.toString()` 当锚点**）；注册 `xb-anchor` 高亮。
3. `SelectionToolbar`：`selection-toolbar`，两个按钮 `selection-copy` / `selection-ask`；`onMouseDown preventDefault`；复制走 `api.clipboard.writeText(cleanedText)` + toast「已复制」。
4. `AskBubble`：`ask-bubble` / `ask-bubble-quote`（≤60 字）/ `ask-bubble-input`（自动增高）/ `ask-add-queue`（✓）/ `ask-send-now`（↑）/ `ask-bubble-close`；空输入双按钮 `disabled`；`Ctrl+Enter`=入队；`Esc`=关闭。
5. `questionStore.add(input)`：调 `api.queue.add` → 成功后清气泡、保留 `xb-queued` 高亮 + 渲染 `selection-pin-<qid>`（锚点气泡）。
6. 入队后视觉：`uiStore` 里保留 `lastEnqueued {questionId, rects}` 直到选区变化。
7. 悬浮浮层的指针：`.pinned-layer{position:fixed;inset:0;pointer-events:none}`，子元素 `pointer-events:auto`。

**验收要点**
- 单测：`placeAboveOrBelow` 顶部不足时翻到下方；`placeBeside` 右侧不足翻左并夹取；`innerToViewport` 公式。
- E2E：选中 20 字 → 150ms 内出现工具条；点复制 → 剪贴板内容等于选区（用 `api.clipboard` 读回或 main 侧断言）；`Esc` 关闭。
- E2E：气泡空输入时 ✓/↑ disabled；点 ✓ → 气泡关闭 + 队列多 1 条 `queued` + **mock.log 行数不变**（AC-07 的"未发生调用"）。

---

### T10 队列面板、回答卡片、流式与错误处理

**目标**：PRD P0-12 / P0-13 / P0-14 / P0-15 / P0-16（按钮部分）/ P0-26（禁用与提示），AC-08 / AC-09 / AC-10 / AC-16①。

**涉及文件**（新建 7 个 / 修改 1 个）：
```
src/renderer/src/components/queue/RightPanel.tsx
src/renderer/src/components/queue/QueueTab.tsx
src/renderer/src/components/queue/QuestionCard.tsx
src/renderer/src/components/queue/AnswerCard.tsx
src/renderer/src/components/queue/AnswerActions.tsx
src/renderer/src/components/queue/StatusBadge.tsx
src/renderer/src/lib/answerMarkdown.ts
（修改）src/renderer/src/store/questionStore.ts（追加流式与发送动作）
```

**实现要点**
1. `questionStore` 追加：`appendDelta(id,text)`（写 `streaming`，不改 `questions`）、`onAgentStatus`（done 用 `finalText` 覆盖、清 `streaming`）、`sendAll/sendOne/cancelOne/cancelAll/retry/remove/editQuestion/clear`。
2. `RightPanel`：`right-panel` + Tabs `tab-queue` / `tab-annotation`（`annotation-tab` 在 T11 填）；折叠按钮 `panel-toggle-right`。
3. `QueueTab`：列表按 `seq` 升序，显示**位置序号**（删除后重排）；`queue-count`；`queue-send-all`（无引擎或有 running 时 disabled）；`queue-stop-all`（仅 running 时显示）；`queue-empty` 空态文案照 PRD §6.4。
4. `QuestionCard`：`queue-item-<id>` + `data-status`；引文摘要把 `anchor.quote` 截断到 80 字（`excerpt.ts`）；来源文档显示 `relPath`（跨文档要能看懂归属，AC-08）；编辑（`queue-item-edit`，仅非 running）、删除（`queue-item-delete`）。
5. `AnswerCard`：`answer-status-<id>`（徽标：待发送/生成中/已完成/失败/已取消）、`answer-text-<id>`（用 `answerMarkdown` 渲染——受限 MD，**无原始 HTML、无图片**、链接走 `openExternal`）、`answer-meta-<id>`（引擎名 + 耗时）、`answer-cancel-<id>`、`answer-retry-<id>`、`answer-error-<id>` + `answer-error-detail-<id>`（可展开 `error.detail`）。
6. `AnswerActions`：`answer-copy-<id>` + 三个回填按钮（T11 接管点击逻辑，本任务先把按钮与 `data-testid` 建好，回调留 `onApply(form)` 参数）。
7. 无引擎：`RightPanel` 顶部提示条 + 「打开设置」按钮（`open-settings-from-hint`），`queue-send-all` / `ask-send-now` disabled（P0-26）。
8. 流式渲染性能：`answer-text` 用 `streaming[id] ?? answer.text`，增量更新不要触发整列重渲染（`React.memo` + 按 id 订阅）。

**验收要点**
- E2E：3 条 queued + mock（3 段 400ms）→ 串行（第 1 条 done 才见第 2 条 running）、`answer-text` 长度中途增长、三条回答与各自引文/问题匹配不串位。
- E2E：`--fail` → 错误卡片含中文原因 + `answer-retry-<id>` 可再跑；`--hang` + 超时 15s → 超时卡片且无残留进程。
- E2E：生成中点 `answer-cancel-<id>` → 立刻停止追加 + 状态"已取消"。
- 手工：切到另一篇文档后队列仍在（AC-08 跨文档累积）。

---

### T11 回填与批注（脚注 / 文末参考 / 侧边批注 + 迁移）

**目标**：PRD P0-16 / P0-17 / P0-18 / P0-19 / P0-20 / P0-21，AC-11 / AC-12 / AC-13 / AC-14。**这是最需要耐心的一条，请先读透 ARCHITECTURE §7。**

**涉及文件**（新建 9 / 修改 2）：
```
src/renderer/src/components/annotate/AnnotationLayer.tsx
src/renderer/src/components/annotate/FootnoteMarker.tsx
src/renderer/src/components/annotate/FootnotePopover.tsx
src/renderer/src/components/annotate/ReferenceSection.tsx
src/renderer/src/components/annotate/AnnotationTab.tsx
src/renderer/src/components/annotate/AnnotationCard.tsx
src/renderer/src/reader/highlightRegistry.ts
src/renderer/src/reader/useAnnotationOverlay.ts
src/renderer/src/store/annotationStore.ts
（修改）src/renderer/src/components/queue/AnswerActions.tsx（接 apply/remove）
（修改）src/renderer/src/reader/DocFrame.tsx（挂 AnnotationLayer 与 ReferenceSection）
```

**实现要点**
1. `highlightRegistry`：`setHighlight(iframeDoc, name, ranges)`（用子 realm 的 `Highlight` 构造器）、`flash(iframeDoc, range, ms)`、`clearAll(iframeDoc)`（切换文档前调用）。降级：无 `CSS.highlights` 时静默跳过。
2. `useAnnotationOverlay`：`resolveAll()` → `resolved: Record<annId,{status,range}>`；构建 `xb-note` 高亮（全部 exact/fuzzy 命中）；`computeMarkerLayouts`（§7.5 的实现，直接用 `innerToOverlay`）；触发源见 §7.5（load/图片字体 settle/ResizeObserver/scale/集合变化/resize），rAF 合并。
3. `FootnoteMarker`：`footnote-marker-<number>`，hover 300ms 开浮层、click 钉住、`onMouseLeave` 起 250ms 延迟关闭。
4. `FootnotePopover`：`footnote-popover` + `footnote-popover-content`（引文 + 问题 + 完整回答，`max-height:60vh;overflow:auto`）+ `footnote-popover-copy` + `footnote-popover-remove`；点外部/`Esc` 关闭。
5. `ReferenceSection`：仅当存在 `form==='reference'` 的批注时渲染；`reference-item-<n>`、`reference-toggle-<n>`（折叠回答）、`reference-item-copy-<n>`、`reference-item-remove-<n>`；顺序按 `createdAt` 升序；放在 `reader-column` 内、`doc-stage` 之后。
6. `AnnotationTab`：两个分组——`annotation-card-<id>`（`form==='margin' && !stale`）与 `annotation-stale-group`（`stale===true` 任意 form，显示"锚点已失效"）；卡片点击 → `annotationStore.locate(id)`（§7.7 的滚动 + 1.5s 闪烁）；`annotation-card-remove-<id>`。
7. `AnswerActions` 接线：`onApply(form)` → `api.annotation.apply(questionId, form)`；已有同 form → 按钮显示"已添加（可移除）"，点击 = `annotation.remove(id)`；切换 form → toast「已改为…」。**幂等与迁移规则全在 main（T03），renderer 不重复判断**，只根据 `annotations` 派生按钮态。
8. `annotationStore.onStatePatch`：`annotation/annotation-removed` → 更新并触发 overlay 重算；`stale` 变化时只在值变时调 `api.annotation.markStale`（防写风暴）。

**验收要点**
- E2E（AC-11 矩阵，逐步断言）：footnote 态 → `footnote-marker-1` 存在、`reference-section` 不存在、无 `annotation-card-*`；切 reference → marker 消失、`reference-item-1` 出现；切 margin → `reference-item-1` 消失、`annotation-card-*` 出现；切回 footnote → 卡片消失、`footnote-marker-1` 回归；全程无重复标记；同 form 再点无变化。
- E2E（AC-12）：hover 300ms → `footnote-popover-content` 含问题文本；click 钉住；`Esc` 关闭；`footnote-popover-remove` 后上标消失。
- E2E（AC-13）：重启后 `footnote-marker-1`、`annotation-card-*`、未发送队列均在，无重复。
- 单测：`annotationStore` 的派生逻辑（同一 questionId 只渲染一种形态）。
- E2E（AC-14）：外部改原文件对应句子 → 重开后 `annotation-stale-<id>` 出现、无崩溃、无错标。

---

### T12 应用外壳：三栏 / 顶栏 / 目录树 / 设置 / 主题 / 快捷键

**目标**：PRD P0-01(UI) / P0-03 / P0-04 / P0-05 / P0-08(UI) / P0-23(UI) / P0-24 / P0-27，AC-02 / AC-03 / AC-15 / AC-16③。**可与 T10/T11 并行开发。**

**涉及文件**（新建 24 个 / 修改 2 个）：
```
（修改）src/renderer/src/App.tsx
src/renderer/src/components/shell/AppShell.tsx  TopBar.tsx  EngineBadge.tsx
src/renderer/src/components/library/{LibraryPanel,DocTree,DocFlatList,RecentDocs,SearchBox}.tsx
src/renderer/src/components/settings/{SettingsModal,AgentSettings,CustomCommandSettings,ReadingSettings,DataPrivacySettings,PrivacyNotice}.tsx
src/renderer/src/components/common/{Modal,ConfirmDialog,Toasts,EmptyState,IconButton}.tsx
src/renderer/src/styles/{tokens.css,base.css,layout.css}
src/renderer/src/store/sessionStore.ts
src/renderer/src/lib/shortcuts.ts
（修改）src/renderer/src/api/eventWiring.ts（补齐 libraries/engines 分支）
```

**实现要点**
1. `App.tsx`：`getSnapshot` → 写 store → 若 `session.lastLibraryId` 存在 → 后台 `library.rescan` → 若 `lastDocRelPath` 存在 → `openDoc()`；`warnings` 非空 → toast 警告；`!privacyNoticeAck` → 弹 `PrivacyNotice`。
2. `AppShell`：CSS Grid 三栏；左右栏 `panelWidth` + 折叠（`display:none`），**所有 grid item 加 `min-width:0`**；折叠后无横向滚动条。
3. `LibraryPanel`：`recent-item`（≤10，按 `lastOpenedAt` 倒序，`session.recentEnabled=false` 时隐藏）+ `view-toggle-tree/flat` + `DocTree`（只渲染展开节点，collapsed 的子树不挂 DOM）+ `DocFlatList` + `SearchBox`（对 `displayName + relPath` 做 `toLowerCase().includes`，150ms 去抖，`search-empty` 空态 + `search-clear`）。
4. `TopBar`：资料库下拉（最近 8 + 「添加目录…」+ 移除）、当前文档相对路径（`title` 属性放全路径）+ `prev-doc`/`next-doc`、`EngineBadge`（点击 → 打开设置 Agent tab，不可用时红色 + tooltip）、`font-decrease`/`font-increase`、`theme-toggle`、`settings-open`。
5. `SettingsModal`：四组 tab 与全部字段/testid 照 ARCHITECTURE §10.6；`engine-detect-refresh` 调 `api.agent.detect(true)`；`custom-test-run` 需在 main 侧补一个「试运行」实现（若时间紧，可退化为"用当前设置跑一条固定问题并把前 200 字显示在 `custom-test-output`"，**但必须有**，PRD §6.5 要求）。
6. 主题：`tokens.css` 双主题；`data-theme` 写 `documentElement`；`theme==='system'` 监听 `matchMedia`；首屏无白闪（html 里预置 `data-theme="light"`）。
7. 快捷键：`Esc`（交给 uiStore 的关闭栈）、`Ctrl+Enter`、`Ctrl+/`。
8. 滚动恢复与 `doc:updateReading` 接线（`useDocFrame` 已在 T08 提供回调，这里只接 store）。
9. `PrivacyNotice`：文案照 PRD §6.4 原文 + `privacy-ack` 记住已读。

**验收要点**
- E2E（AC-01/AC-02/AC-03）：添加 200 文件目录 3s 内出树；只列 4 类后缀；重启回到上次库与上次文档；输入 3 字符 200ms 内过滤、无结果显示文案、清空恢复。
- E2E（AC-15）：设置页点重新检测 → 列出两引擎状态与版本号；切到 codex → 新回答卡片引擎名为 codex；把 mock 命令改成不存在的路径 → 检测显示"未安装"不崩。
- 手工：折叠右栏 → 无横向滚动条（125%/150% 缩放下同样）；主题切换即时生效无白闪。

---

### T13 E2E、夹具、打包与性能验证

**目标**：PRD §8.6 可测试性 + AC-01~AC-16 的自动化覆盖 + `pnpm package` 出可运行产物。

**涉及文件**（新建 3 / 修改 2）：
```
tests/e2e/helpers.ts
tests/e2e/app.spec.ts
tests/e2e/faults.spec.ts
（修改）electron-builder.yml（确认 extraResources 生效）
（修改）README.md（运行/测试/打包/已知限制）
```

**实现要点**
1. `helpers.ts`：`makeTmpDir()`、`seedSettings(dataDir, partial)`、`seedLibrary(dataDir, libraryDir)`、`hashTree(dir)`、`launchApp({dataDir})`（`_electron.launch`，失败时自动回退 `connectOverCDP`）、`frame(page)`（`frameLocator('[data-testid="doc-frame"]')`）、`selectText(page, "...")`（用 `frame.evaluate` 造 Range，比 dblclick 稳）。
2. `app.spec.ts`：主链路（ARCHITECTURE §11.3 的 10 步）+ AC-01/02/03/06/07/08/09/11/12/13 断言 + `hashTree` 前后一致。
3. `faults.spec.ts`：`--fail` / `--hang`（超时 15s，可 seed 成 5s 但需 ≥15 的夹取下限 → **夹取下限是 15s，所以该用例耗时 15s，允许**）/ `--empty` / 无引擎禁用 / 断网（断言 blocked 日志为空）。
4. 打包：`pnpm package` 后 `release/win-unpacked/学伴.exe` 能启动、能加载 `sample-library`（`resources/sample-library`）、能用 mock 跑通一条链路。
5. 性能抽测（自测记录填进 README）：500 文件扫描、500KB HTML 打开、50 条批注恢复的耗时，写入 `README.md` 的"性能实测"小节。

**验收要点**
- `pnpm test:e2e` 全绿（含失败用例的预期失败分支）。
- `pnpm package` 产物可独立启动，`sample-library` 一键加载可用。
- `git status` 干净：测试**不产生**任何落在资料库目录内的文件。

---

## 3. 依赖清单（`package.json`）

```jsonc
// dependencies
"react": "^18.3.1", "react-dom": "^18.3.1",
"zustand": "^5.0.2",
"dompurify": "^3.2.2",
"unified": "^11.0.5", "remark-parse": "^11.0.0", "remark-gfm": "^4.0.0",
"remark-rehype": "^11.1.1", "rehype-raw": "^7.0.0", "rehype-sanitize": "^6.0.0",
"rehype-highlight": "^7.0.1", "rehype-stringify": "^10.0.1",
"cross-spawn": "^7.0.3", "shell-quote": "^1.8.1",
"lucide-react": "^0.462.0"

// devDependencies
"electron": "^33.2.0", "electron-vite": "^2.3.0", "electron-builder": "^25.1.8",
"vite": "^5.4.11", "@vitejs/plugin-react": "^4.3.4", "typescript": "^5.6.3",
"@types/node": "^22.10.1", "@types/react": "^18.3.12", "@types/react-dom": "^18.3.1",
"@types/cross-spawn": "^6.0.6", "@types/shell-quote": "^1.7.5",
"vitest": "^2.1.8", "jsdom": "^25.0.1", "@playwright/test": "^1.49.0"
```
> 注：`@types/dompurify` 不需要（dompurify 3.x 自带类型）。**零原生依赖**（无 node-gyp、无 electron-rebuild）。

---

## 4. 5 组聚合映射（兼容粗粒度里程碑）

| 聚合组 | 包含任务 | 里程碑定义 |
|---|---|---|
| G1 基础设施 | T01 | 能起窗口、能跑测试、mock 可用 |
| G2 数据与能力层（main） | T02, T03, T04, T05, T06 | 全部后端能力可经由 IPC 调用并有单测 |
| G3 锚点与阅读 | T07, T08 | 文档能看、锚点能算 |
| G4 交互与留痕（renderer） | T09, T10, T11, T12 | 全链路可手工走通（划词→入队→发送→回填→重启） |
| G5 验收与交付 | T13 | AC 全绿、可打包 |

---

## 5. 全局约定（所有任务共同遵守）

1. **路径**：`src/shared` 不得 import `electron` 或任何 `node:*` 模块（`docKey.ts` 保持纯函数，sha1 由调用方以 `HashHex` 注入，见 ARCHITECTURE §3；`main` 侧用 `node:crypto` 包一个 `hashHex` 传下去）。
2. **中文**：所有界面文案、错误 message、日志注释用中文；错误必须"可读原因 + 下一步建议"。
3. **只读**：任何代码不得对 `library.rootPath` 下路径调用 `write/mkdir/rename/unlink`。
4. **prompt 安全**：文档内容、用户问题**永不**进入 shell 字符串；不进 `extraArgs`；只走 stdin 或 argv 占位符替换。
5. **禁止参数**：代码里若出现 `--dangerously-skip-permissions` 视为缺陷。
6. **不引重型 UI 框架**（MUI/AntD/Tailwind 均不引入）；图标只用 `lucide-react`。
7. **`data-testid` 必须与 ARCHITECTURE §10.1/§10.6 一致**；新增测试点需在 PR 说明里补一行。
8. **每个模块先写导出签名再写实现**：T02 定稿的类型是全队的接口契约，任何变更必须先在团队里同步（改动 `types.ts` 的人负责通知）。
9. 提交信息用中文，格式 `T0x: 做了什么`。

---

## 6. 需要主理人/工程师留意的三点

1. **T08 第一天的 20 行验证（ARCHITECTURE §14 R1）**是全局唯一的"可能推翻设计"的风险点，必须在动手做管线之前验掉；不通过立刻上报，走兜底方案（HTML 走 iframe、MD 走主 DOM）。
2. **T11 是本项目最难的任务**（overlay 坐标 + 三维互斥 + 降级）。建议 T11 先做"脚注 + 迁移"，再补"文末参考"，最后"侧边批注 + 定位闪烁"，每一步都能单独交验。
3. **时间紧时的可裁项**（严格按 PRD §10.3，且不影响主链路）：① P0-05 的滚动位置恢复（保留最近打开列表）；② 深色主题（保留字号 + 浅色）；③ P0-19 的"点卡片滚回原文"（保留批注卡展示）。**绝不可裁**：P0-01/02/06/07 → 09/10/12/13/14 → 17/18/19/21 → 23/25/27。
