# 学伴（Study Companion）独立验收报告

| 项 | 内容 |
|---|---|
| 报告人 | 严过关（QA Engineer，独立验收） |
| 日期 | 2026-12-17 |
| 被测版本 | v0.1.0（`out/` 构建产物 + `release/win-unpacked/学伴.exe`） |
| 环境 | Windows 11 x64 受限桌面会话，Node 22，`XUEBAN_DISABLE_GPU=1`，本机 `claude 2.1.337`（已登录）、`codex 0.174.0`（未登录） |
| 结论 | **有条件通过**：主链路、真实 Claude 链路、三选一回填矩阵、安全隔离、打包产物均成立；发现 **1 个 P1 + 4 个 P2**，建议修复 P1 后发版 |

---

## ① 结论与路由判定

**路由判定：Engineer（Alex）**

- 主链路（导入 → 渲染 → 划词 → 入队 → 串行发送流式 → 三种回填互斥迁移 → 重启恢复 → 原文件只读）**实测成立**，工程师声称的 81 单测 / 7 E2E / build / typecheck / 打包产物均可复现。
- **真实 Claude 引擎链路成立**（1 次受控真实调用成功：检测 → stdin prompt → 流式 → 落盘 → 回填脚注）。
- 但存在 1 个 **P1 视觉/可用性缺陷（深色模式正文不可读）** 与 3 个 P2 行为/UX 缺口（Esc 在 iframe 焦点下失效、跨文档回填无去向反馈、toast 遮挡按钮），需要工程师修复；另有 1 个 P2 文档偏差。
- 未发现 P0 阻断、数据丢失、原文件被写入、脚本执行、越权读取或外发网络请求。

> 说明：缺陷均**未修改 `src/` 生产代码**，仅以独立测试与截图固化证据。

---

## ② 实跑命令与结果（真实数字）

| 命令 | 结果 | 耗时 | 备注 |
|---|---|---|---|
| `pnpm test` | **10 files / 81 tests passed** | 12.5s | 与工程师声称一致 |
| `pnpm typecheck` | 通过（node + web 两份 tsconfig 零错误） | ~20s | |
| `pnpm build` | 通过（main 121KB / preload 3.7KB / renderer 1.56MB） | ~8s | |
| `pnpm test:e2e`（`XUEBAN_DISABLE_GPU=1`） | **7 passed** | 2m09s（其中 app.spec 1.1m） | 与声称数量一致，**耗时与 README 的「约 52s / app.spec 约 11.5s」不符**（见 P2-5） |
| `npx vitest run --config tests/qa/vitest.qa.config.ts` | **2 files / 6 tests passed** | 20.3s | QA 新增单测 |
| `npx playwright test --config tests/qa/playwright.qa.config.ts` | **23 tests：20 passed / 2 failed / 1 skipped** | 2.3m | 2 个 failed = 2 个真实缺陷（P1-1、P2-1）；skipped = 真实 Claude（需 `XUEBAN_REAL_CLAUDE=1`） |
| `XUEBAN_REAL_CLAUDE=1 npx playwright test tests/qa/real-claude.spec.ts --config tests/qa/playwright.qa.config.ts` | 断言全部通过（仅收尾清理 EBUSY，已修） | 12.1s（模型 8.2s） | 见 ③-A |
| 打包产物 `release/win-unpacked/学伴.exe` | 可启动并跑完「加载示例库→打开 HTML→划词→mock 发送→脚注」 | 3.1s | 目录实测 **305MB**（README 写约 268MB） |

### 真实 Claude 冒烟（1 次受控调用，未进默认套件）

```
[QA] engine badge = claude ✓ 2.1.337 | class = engine-badge ok
[QA] claude answer = "哈希是将任意数据通过算法转换为固定长度的字符串的\"数据指纹\"。"
[QA] durationMs = 8208 engineName = Claude Code
```

- 验证点：应用真实 spawn 本机 `claude`、prompt 经 **stdin** 传入、流式文本出现在 UI、`questions.json` 落盘 `status=done/engineId=claude/durationMs`、回填脚注后 `annotations.json` 有快照、`footnote-marker-1` 出现。
- 未加入默认套件：`test.skip(!process.env.XUEBAN_REAL_CLAUDE)`。
- 全程只发生 **1 次**有效真实调用（首次运行在发送前因测试断言写法问题中止，未触达模型）。

### Codex 未登录路径

- 设置页：`Codex：已安装 v0.174.0 · 未登录`；顶部徽标 `codex` 变红。
- 切到 codex 后：发送按钮禁用 + 无引擎引导；绕过 UI 直接 `queue.sendAll()` → 条目 `status=error`、`engineId=codex`、`error.kind=not-logged-in`、中文提示「未登录…」、**无子进程 spawn**、失败卡片有「重试」。四态（徽标红 / 按钮禁用 / 队列仍待发送 / 回答区无内容）均正确。

---

## ③ AC-01 ~ AC-16 逐条证据

> 证据位置：`tests/qa/*.spec.ts`（QA 独立）、`tests/e2e/*.spec.ts`（工程师，已逐条审阅断言有效性）、`docs/qa-screenshots/*.png`。

| AC | 结论 | 独立证据 |
|---|---|---|
| AC-01 目录导入与扫描 | ✅ 通过 | `tests/qa/library-ac01.spec.ts:23`：200 文件混合目录，`docs.length=200`、仅 `htm/html/md`、`skippedUnsupported=3`、子目录层级正确、`scan.durationMs<3000`、`hashTree` 前后一致；`tests/qa/unit/scanner-limit.test.ts`：5020 文件 → 截断 5000 + `truncated=true`（12.5s 不卡死）。原生目录选择框无法自动化 → 改走 IPC `library.add`（同一 `LibraryService`）+ 代码审查 `dialog.showOpenDialog` |
| AC-02 重启记住资料库/最近目录 | ✅ 通过 | `library-ac01.spec.ts:179`：两库下拉切换 → 树切换 → `libraries.json.session.lastLibraryId` 落盘 → 切回；`app.spec`：重启恢复上次文档；`faults.spec`：重启后 3 篇文档 |
| AC-03 文件名搜索过滤 | ✅ 通过 | `library-ac01.spec.ts:144`：200 文件下输入 `f-19` → 命中 10 条，**实测 86–103ms**（PRD ≤200ms）；无匹配显示空态；清空恢复 200 条 |
| AC-04 HTML 安全隔离渲染 | ✅ 通过 | `security.spec.ts:38`：恶意文档（`<script>`、`onerror`、`<iframe>`、远程 img/link）→ `window.__pwned` 为 null、`scripts=0`、`iframes=0`、`onerror` 属性 0、CSP `script-src 'none'`/`frame-src 'none'`、本地 svg `naturalWidth>0`、越界/远程图片 `naturalWidth=0`；外链点击 → `shell.openExternal` 被调用且**应用内 URL 未变**；`window.open` 被拒且不新开窗口。截图 `12-markdown-doc.png`/`03` 可见相对图片 |
| AC-05 Markdown GFM | ✅ 通过 | `app.spec`：1 个 table / 5 个 `th` / `code.language-ts` / hljs 高亮 >0 / 任务列表 ≥4 且勾选 ≥2 / `scripts=0` / MD 内嵌 `<script>` 文本未出现 / 相对图片加载；截图 `12-markdown-doc.png` 目视确认表格与代码高亮 |
| AC-06 划词工具条与复制 | ⚠️ 通过（时延未测） | `app.spec`：工具条出现、复制内容与**系统剪贴板**一致（`clipboard.readText()`）、Esc 关闭；`faults.spec`：无引擎时划词仍可用。**150ms 阈值未自动测量**（自动化往返开销使阈值断言不可靠）。**注意 P2-1**：焦点在 iframe 内时 Esc 不生效 |
| AC-07 气泡与「入队不发送」 | ✅ 通过 | `app.spec`：空输入双按钮禁用、引文预览、`✓` 后气泡关闭 + 队列 1 条「待发送」+ `mock.log` 行数 **0**（未发生调用）+ `selection-pin-*` 渲染；`backfill.spec` 亦以 `countLogLines(logFile)` 复核 |
| AC-08 跨段落/跨文档累积 | ✅ 通过 | `backfill.spec.ts:228`：A 文档 2 条 + B 文档 1 条 → 3 条、序号 `#1/#2/#3`、来源标注分别正确、重启后顺序/状态/来源不变且 `questions.json` 无重复 |
| AC-09 全部发送与流式 | ✅ 通过 | `streaming-cancel.spec.ts:27`：4 段×450ms，采样长度 **`[45,90,135,180]`**，≥3 个中间态且首个 < 最终一半 → 确认是增量而非一次性；`app.spec`：串行（第 1 条生成中时第 2 条仍待发送）、回答与问题不串位、引擎名与耗时 |
| AC-10 失败/超时/取消/重试 | ✅ 通过 | `streaming-cancel.spec.ts:76`：取消后 `answer` 不落盘、UI 无 `answer-text`、错误卡片「已取消」、点重试第 2 次调用成功且条目数不变（`qa-mock --state` 计数）；`:132`：停止全部 → 当前条 cancelled、后续保持 `queued`、可继续发送；`faults.spec`：`--fail`（退出码 1 + 可展开详情 + 重试）、`--empty`、`--hang` + 15s 超时终止 |
| AC-11 三种回填互斥迁移 + 原文件不变 | ✅ 通过 | `backfill.spec.ts:31`：Q1 脚注[1] + Q2 文末[2] 并存 → 右栏无这两条 → Q1 迁侧边（脚注消失、Q2 参考不受影响、toast「已改为侧边批注」）→ Q1 迁回脚注（**编号仍为 1**）→ 删 Q2 文末（Q1 不迁移、编号不变）→ 再点同一形式 = 移除、重新添加得**新序号 3（不回收）**；每步同时校验 `annotations.json`；`hashTree` 全程不变 |
| AC-12 悬浮查看脚注 | ✅ 通过（Esc 例外） | `footnote-overlay.spec.ts:51`：`CSS.highlights` 含 `xb-note`=1（不是"只注册不绘制"，截图 `08` 可见黄色高亮）；hover **150ms 时未出现**、300ms 后出现；移出关闭；点击钉住后移开鼠标仍保持；Esc 关闭（焦点在按钮时）；浮层内移除 → 上标 + `xb-note` + `annotations.json` 同步消失。**例外：P2-1** |
| AC-13 重启恢复 | ✅ 通过 | `app.spec`：重启后 `footnote-marker-2` 可见且仅 1 个、3 条队列（1 待发送 + 2 已完成）、切 MD 后侧栏卡片 + 批注标记恢复、点卡片定位无「失效」提示；`backfill.spec.ts:228`：3 条**未发送**队列重启保持 |
| AC-14 锚点失效降级 | ✅ 通过 | `faults.spec:143`：外部改写原句 → 重启 → 不出现上标（不误标）、右栏「锚点已失效」分组可读（含问题与引文）、不崩溃、可切文档。补充说明：stale 条目只在右栏「批注」分组呈现，文末参考只含 `form=reference` 的条目（与 AC-14「侧栏与文末参考」措辞略有差异，见 P3 备注） |
| AC-15 引擎检测与切换 | ✅ 通过 | `settings-engine.spec.ts:96`（见上）；设置页实测 `Claude Code 可用 · v2.1.337` / `Codex 已安装 v0.174.0 · 未登录` / `自定义命令 可用`（截图 `09-settings-agent.png`）；改坏模板后「重新检测」→ `未安装` 且不崩、发送禁用 |
| AC-16 无引擎引导 + Mock + 隐私 | ✅ 通过 | `faults.spec:103`（无引擎：可读/划词/入队、发送禁用、`open-settings-from-hint` 跳设置、气泡内 `ask-bubble-no-engine`）；`settings-engine.spec.ts:31`（模板含**引号+空格路径**可解析、试运行**真的调用**脚本（计数器文件被写）、`timeoutSec` 夹取 15/600 并落盘）；`security.spec.ts:251`（renderer fetch/img 全部被拒、主进程无外联放行）；截图 `13-privacy-notice.png` / `14-empty-onboarding.png`（空态与隐私文案与 PRD §6.4 一致） |

### 额外覆盖的 P0 项（非 AC 但属 P0）

| 需求 | 结论 | 证据 |
|---|---|---|
| P0-05 最近打开 + 滚动位置恢复 | ✅ | `reading-state.spec.ts`：滚动 420 → 切文档 → 切回 **恢复 420**；最近打开倒序；`reading.json` 有 `scrollTop/lastOpenedAt` |
| P0-08 A+/A- 不跳回顶部 | ✅ | 同上：A+ 后 `scrollTop` 420 → 458.7（按比例换算，未归零） |
| P0-02 5000 文件上限 | ✅ | `tests/qa/unit/scanner-limit.test.ts`（截断 + 只读） |
| P0-24 超时 15–600 夹取 | ✅ | `settings-engine.spec.ts:31`（5→15 且 toast 提示、9999→600、45 生效，全部落盘 `settings.json`） |
| P0-22 原文件只读 | ✅ | `backfill.spec.ts` / `library-ac01.spec.ts` / `security.spec.ts` 三处 `hashTree` 与 `readdirSync` 复核；资料库目录无新增/临时文件 |
| P0-25 自定义命令不经 shell | ✅（代码审查 + 行为） | `parseTemplate` 遇管道/重定向直接报错；`shell:false`；带引号/空格路径与 `{prompt}` 场景实测可用 |

---

## ④ 缺陷清单

### P1（严重，建议修复后发版）

#### P1-1 深色模式下「作者样式硬编码浅色背景」的 HTML 文档正文几乎不可读（对比度 1.12:1）

- **复现**：打开 `sample-library/01-视频规格入门.html`（作者 CSS：`body{background:#f3efe6}`）→ 点主题切换进入深色。
- **期望**：正文对比度 ≥ 4.5:1（PRD §8.5）。
- **实际**：正文 `color` 变为 `rgb(233,226,214)`（浅色），背景仍是作者的 `rgb(243,239,230)`（浅米）→ **对比度 1.12:1**，文字几乎看不见；外壳/右栏/浮层均正常。Markdown 文档（无作者背景）对比度 **12.3:1**，正常。
- **根因**：`src/renderer/src/reader/docTemplate.ts` 中 `<style id="xb-reader">` 注入在 `<style id="xb-doc-style">`（作者样式）**之前**，且 `reader.css` 未对 `html/body` 背景做 `!important` 覆盖；深色主题只改 `--xb-ink`（文字色），背景仍由作者 CSS 决定。
- **影响面**：目标用户的资料正是「Agent 生成的 HTML 页面」，几乎都带硬编码浅色背景 → **深色模式对主场景不可用**（PRD §8.5「浅色/深色对比度满足长时阅读」未达成）。
- **证据**：`docs/qa-screenshots/05-dark-main.png`、`06-dark-popover-or-marker.png`、`15-dark-contrast-issue.png`；测试 `tests/qa/theme-contrast.spec.ts`（`light=13.06` / `dark=1.12`）。
- **建议修复**：深色时对文档根强制底色（如 `html,body{background:var(--xb-paper)!important}`，或在 `documentElement[data-xb-dark="1"]` 下给 `.xb-doc-root` 铺不透明底色），或把 reader CSS 注入到作者样式之后；浅色模式保持现状即可。

### P2（一般）

#### P2-1 焦点在文档 iframe 内时，`Esc` 无法关闭脚注浮层（也无法关闭划词工具条）

- **复现**：鼠标点正文（焦点进入沙箱 iframe，这是划词/阅读后的常态）→ 点击脚注上标（浮层打开）→ 按 `Esc`。
- **期望**：PRD §6.6「`Esc` 关闭浮层（工具条/气泡/备注浮层）」。
- **实际**：浮层不关闭。实测 `document.activeElement` 仍是 `IFRAME`（上标按钮 `onMouseDown` 被 `preventDefault`，不夺焦点），父窗口的 `keydown` 监听收不到 iframe 内按键；应用也未在子文档上注册 `keydown`。
- **缓解**：点击文档其它位置（iframe 的 `mousedown` 会 `clearSelection` + 关浮层）或点击浮层外区域可关闭。
- **证据**：`tests/qa/footnote-overlay.spec.ts:98`（失败）；日志 `activeElement after clicking marker = {"tag":"IFRAME"}` / `popover count after Esc = 1`。
- **建议修复**：在 `handleIframeLoad` 里对子文档 `doc.addEventListener('keydown', ...)` 注册 Escape 处理（与现有 click/mousedown 监听同一路径），或把 Esc 监听同时挂到 `iframe.contentWindow`。

#### P2-2 跨文档回填缺少「去向」反馈（核心场景）

- **复现**：文档 A 攒 1 条并回答完成 → 打开文档 B → 在右栏对 A 的回答点「添加到脚注」。
- **期望**：用户能明确知道备注落在哪篇文档，或有「去看看」入口（跨文档攒问题是 PRD 场景 2/7 的核心）。
- **实际**：仅弹出通用 toast「已添加脚注」（**不含文档名**）、按钮变「已添加（可移除）」，**当前页无任何变化、不跳转、无提示条**；切回 A 才看到 `[1]`。回答卡片上有「来源：01-视频规格入门.html」小字（信息存在但未被 toast 复用）。
- **证据**：`tests/qa/backfill.spec.ts:163`（断言：数据写到了 A 文档、当前页无上标、未跳转、toast 不含目标文档名）。
- **建议**：toast 文案带目标文档名 + 「查看」动作；或当 `annotation.docKey !== currentDoc.docKey` 时给出可点击的提示条。

#### P2-3 多个 toast 竖排堆叠，遮挡右栏回答卡片的回填按钮

- **证据**：`docs/qa-screenshots/01-light-main.png`、`04-annotation-tab.png`（连续回填 2–3 条时右下角堆叠，压住「复制/添加到…」按钮区）。
- **影响**：短时间内连续回填时按钮被遮挡（toast 数秒后自动消失，非阻断）。
- **建议**：限制同时显示 1–2 条、或把 toast 移到不与右栏操作区重叠的位置。

#### P2-4 侧边批注的正文标记是约 8px 小圆点，辨识度低

- **证据**：`docs/qa-screenshots/04-annotation-tab.png`（「720p」后的绿色小点）。
- **说明**：PRD P0-19「原文对应位置显示批注标记」形式上满足，但视觉上很容易漏看；建议改为与脚注一致的小角标或加大尺寸。

#### P2-5 文档（README / 测试记录）与实际不符

1. README §6 称 `app.spec` 主链路约 **11.5s**、E2E 全量约 **52s**；本机实测 `app.spec` **1.1m**、全量 **2m09s**（受限会话 + `XUEBAN_DISABLE_GPU=1`）。数量（7 passed）一致，耗时描述偏乐观。
2. README §6 称 E2E 覆盖「最近打开（≤10）与滚动位置恢复」；`tests/e2e/app.spec.ts` 中**没有**相应断言（已由 `tests/qa/reading-state.spec.ts` 补齐并验证通过）。
3. README §3 称打包产物约 **268MB**；实测 `release/win-unpacked` **305MB**。
4. README §6 称 E2E 验证「悬浮 300ms 浮层」；工程师用例实际只 `hover()` 后等 3s 内可见，**未验证 300ms 阈值**（QA 已补）。

### P3 / 备注（不计缺陷）

- `release/win-unpacked/debug.log` 每次启动追加 Chromium `registration_protocol_win.cc CreateFile 0x2` 日志（Chromium 自身噪声，无害）。
- `stale` 批注只在右栏「锚点已失效」分组展示；文末参考仅含 `form=reference` 且未排除 stale（若一条 reference 失效，会同时出现在文末参考与右栏 stale 分组）——与 AC-14「侧栏与文末参考」措辞可再对齐。
- 引擎检测有 30s 缓存；修改自定义模板时会自动 `detect(true)`（实测正常），但**只改 `passPromptVia`/`extraArgs` 不触发重新检测**（不影响可用性）。
- `resource` 协议在 `net.fetch` 侧对 `file://` 返回 200（主进程自身能力，非应用路径）；渲染进程 `file://` 读取被 CSP + 沙箱 + webRequest 三重拦住（实测 rejected）。

---

## ⑤ 新增测试与截图清单

### QA 独立测试（不改动工程师原有断言）

| 文件 | 用例数 | 覆盖 |
|---|---|---|
| `tests/qa/backfill.spec.ts` | 3 | 多回答混合回填/编号顺序/互斥/删一条不迁移；跨文档回填；双文档未发送队列重启 |
| `tests/qa/streaming-cancel.spec.ts` | 3 | 流式增量采样证据；取消→无半截答案→重试成功；停止全部→后续保持待发送 |
| `tests/qa/footnote-overlay.spec.ts` | 2 | 高亮注册 + 300ms 阈值 + 钉住 + 移除同步；**Esc 焦点缺陷复现** |
| `tests/qa/settings-engine.spec.ts` | 2 | 超时夹取落盘、引号/空格模板、试运行真调用、改坏模板检测；切引擎生效 + codex 不 spawn |
| `tests/qa/library-ac01.spec.ts` | 4 | AC-01 200 文件；重复添加/不存在/中文空格路径/rescan/remove；AC-03 搜索；AC-02 两库切换 |
| `tests/qa/reading-state.spec.ts` | 1 | 最近打开倒序、滚动位置恢复、A+ 不跳顶 |
| `tests/qa/security.spec.ts` | 2 | webPreferences/preload 暴露面、脚本不执行、远程请求、asset 穿越/MIME、外链与 window.open、零外联 |
| `tests/qa/theme-contrast.spec.ts` | 2 | **深色对比度缺陷复现**（1.12:1）+ MD 深色正常（12.3:1） |
| `tests/qa/visual.spec.ts` | 2 | 15 张走查截图 |
| `tests/qa/packaged.spec.ts` | 1 | 打包版全链路（示例库 → 文档 → 划词 → mock 发送 → 脚注） |
| `tests/qa/real-claude.spec.ts` | 1（默认 skip） | 真实 Claude 受控冒烟 |
| `tests/qa/unit/answer-and-settings.test.ts` | 5 | 回答正文 XSS、设置夹取、并发固定 1 |
| `tests/qa/unit/scanner-limit.test.ts` | 1 | 5000 文件上限 |
| 辅助 | — | `tests/qa/qaHelpers.ts`、`tests/qa/tools/qa-mock.mjs`（有状态 mock：第 N 次失败/挂起）、`tests/qa/{playwright,vitest}.qa.config.ts` |

运行方式：

```bash
# QA 单测
npx vitest run --config tests/qa/vitest.qa.config.ts
# QA E2E（含打包产物、截图；真实 Claude 默认 skip）
XUEBAN_DISABLE_GPU=1 npx playwright test --config tests/qa/playwright.qa.config.ts
# 真实 Claude 冒烟（仅 1 次调用，按需手动执行）
XUEBAN_DISABLE_GPU=1 XUEBAN_REAL_CLAUDE=1 npx playwright test tests/qa/real-claude.spec.ts --config tests/qa/playwright.qa.config.ts
```

### 截图（`docs/qa-screenshots/`）

`01-light-main`（浅色主界面）、`02-footnote-popover`（脚注浮层）、`03-reference-section`（文末参考）、`04-annotation-tab`（侧栏批注）、`05-dark-main` / `06-dark-popover-or-marker`（**深色缺陷**）、`07-right-collapsed`（右栏折叠无横向滚动）、`08-narrow-window`（1080×720）、`09-settings-agent` / `10-settings-custom` / `11-settings-data`、`12-markdown-doc`（GFM 表格/代码块）、`13-privacy-notice`、`14-empty-onboarding`、`15-dark-contrast-issue`（缺陷特写）、`16-dark-markdown-ok`（MD 深色正常）。

### 视觉走查结论

- 未发现文字截断/重叠/错位；无横向滚动条（折叠右栏、1080 窄窗口均复核）；无默认 Electron 丑框（自绘控件风格统一）；字号层级与间距正常。
- 已知观感问题：toast 堆叠遮挡按钮（P2-3）、侧边批注标记过小（P2-4）、深色下正文不可读（P1-1）。
- 浅色主界面：暖纸色 + 琥珀强调色，对比度良好（正文 13.06:1）。

---

## ⑥ 未验证 / 遗留风险

1. **原生目录选择框**（`dialog.showOpenDialog`）无法自动化：只验证了 IPC 层与错误分支；取消选择、权限拒绝等 OS 层行为未实测。
2. **高 DPI（125%/150%）** 布局与浮层偏移未验证（PRD §8.1）。
3. **长时阅读 30 分钟内存泄漏** 未测（PRD §8.2）。
4. **性能指标仅抽测**：200 文件扫描（<3s）、搜索（86–103ms）、滚动恢复已测；「打开 500KB HTML ≤800ms」「恢复 50 条批注 ≤800ms」未严格计时。
5. **断网物理验证** 未做：以「本地 mock 引擎 + renderer 无外联」近似（CSP + webRequest 双重拦截已验证）。
6. **codex 登录后的真实调用**未验证（本机未登录）；仅验证「不 spawn + 中文引导」，解析器仅有单测。
7. **真实 claude 只跑了 1 次极短问答**：长回答、真实超时/取消时的进程树 kill、`thinking_delta` 大量输出等路径未用真实引擎验证（进程 kill 仅用 mock 验证）。
8. **打包产物**仅在本机（有 Node/claude 环境）验证，未在干净机器验证；`win.signAndEditExecutable:false` 导致 exe 无自定义图标/版本资源（README 已声明）。
9. **锚点**：`textIndex` 对复杂页面（表格内选区、跨块选区、emoji/组合字符）的偏移映射只有单测覆盖，真实复杂页面未穷举。
10. **文档内同库链接跳转**（`data-xb-internal`）仅代码审查，未做 E2E 断言。
11. 侧栏拖拽调宽、无边框标题栏属 P1/未做（README 已声明，符合 PRD 允许范围）。

---

## ⑦ README 与 PRD 一致性核对

| README 声明 | 核对结果 |
|---|---|
| 81 单测 / 10 文件全过 | ✅ 一致（12.5s） |
| typecheck / build 通过 | ✅ 一致 |
| E2E 7 passed | ✅ 数量一致；**耗时描述偏乐观**（P2-5.1） |
| E2E 覆盖「最近打开 + 滚动位置恢复」 | ❌ 工程师 E2E 中无该断言（P2-5.2，QA 已补） |
| E2E 验证「悬浮 300ms」 | ⚠️ 仅 `hover()` + 3s 内可见，未验阈值（P2-5.4） |
| `claude 2.1.337` 可用、`codex` 未登录 | ✅ 一致，且**真实调用成功**（README 未声称做过真实调用，属超出预期） |
| 打包产物 `学伴.exe` 可启动加载示例库 | ✅ 一致；体积 305MB vs 268MB（P2-5.3） |
| 不携带 `--dangerously-skip-permissions` | ✅ 代码 grep 仅出现在注释与 `filter` 过滤语句中，无实际使用 |
| prompt 只走 stdin/argv，不经 shell | ✅ 代码审查 + 引号/空格模板实测 |
| 资料库只读、数据 5 个 JSON 存 dataDir | ✅ 三处哈希校验 + 目录无新增文件 |
| 零网络请求、权限全拒、外链走系统浏览器 | ✅ 实测（CSP 先拦 + webRequest 兜底 + `setWindowOpenHandler` 拒绝并转 `openExternal`） |
| 三选一互斥、迁移不改号、序号不回收 | ✅ 实测（1/2 保持，重新添加得 3） |
| 锚点失效降级到「锚点已失效」分组 | ✅ 实测；措辞与 AC-14 略有差异（P3） |
| 已知限制（codex 未登录、无脚本执行、不调用真实引擎做自动化、拖拽调宽未做） | ✅ 描述准确、无隐瞒 |
| 与 PRD §4.2 范围边界（不做朗读/TTS、导出、TOC、正文搜索等） | ✅ 一致，README 已如实列为 P1/未实现 |
| **README 未提及的缺陷** | ❌ 深色模式正文不可读（P1-1）与 Esc 焦点问题（P2-1）未在「已知限制」中披露，应补充或修复 |

---

---

# 第 2 轮回归（修复验证）

> 触发：工程师修复了第 1 轮的 P1-1 与 P2-1~P2-5，并重打包 `release/win-unpacked/学伴.exe`（`学伴.exe` 188,614,144 字节、`app.asar` 38,629,612 字节、整目录 319,352,978 字节，时间戳 2026-12-17 18:21）。
> 本轮只改 `tests/qa/**`、`docs/qa-screenshots/**` 与本报告；**未改动任何 `src/` 生产代码**。

## ① 缺陷关闭情况（逐项独立验证）

| 问题 | 工程师修复 | QA 独立验证（用例 / 数据 / 截图） | 状态 |
|---|---|---|---|
| **P1-1** 深色模式作者浅色背景正文不可读（1.12:1） | `themeReconcile.ts`（只给现有元素打 `data-xb-dark-surface` / `data-xb-dark-ink`，不增删节点）+ `docTemplate` 写 `data-xb-dark` + `reader.css` 深色 `!important` | `tests/qa/theme-contrast.spec.ts`（4 用例）：深色正文 **1.12 → 13.35**、**表头 12.30**、MD 深色 13.35；**逐元素扫描 26 个承载文本元素全部达标（`worst = []`）**；浅色 13.06 未回归；节点数/文本/`elCount` 深浅切换前后完全一致，切换后无残留属性；深色下划词入队仍正常。截图 `qa2-01/05/07/13/14`，`fix-*` 佐证 | ✅ 已关闭 |
| **P2-1** iframe 内焦点按 Esc 关不掉浮层/工具条 | `ReaderView` 在 `contentDocument` 注册 keydown，与父级共用同一个 `escapeHandlerRef` 关闭栈，切文档清理 | `footnote-overlay.spec.ts:100` 原复现步骤重跑：`activeElement=IFRAME`、`popover count after Esc = 0`；新增 `:142` 工具条同路径 Esc 关闭。两条均通过 | ✅ 已关闭 |
| **P2-2** 跨文档回填无去向反馈 | `uiStore` toast 支持 `action`（`toast-action`）；`appStore.applyAnnotation` 跨文档文案「已添加到《<文档>》的脚注 / 已改为《…》的…」+「查看」，同文档保持简洁文案；不自动跳转 | `backfill.spec.ts` 改写为 3 条新用例：①toast 文案精确匹配 + `toast-action`「查看」→ 点击后打开目标文档、`footnote-marker-1` 出现、`xb-flash` 高亮注册；且点前**未跳转**、当前页无上标；②脚注→文末→侧边连续迁移，3 条文案逐条精确（`已添加到《…》的脚注` / `已改为《…》的文末参考` / `已改为《…》的侧边批注`），同屏 ≤3 条且无重复；「查看」→ 切批注 Tab、卡片 `flash`；③同文档仍为「已添加脚注」、无书名号、无 `toast-action` | ✅ 已关闭 |
| **P2-3** toast 堆右下遮挡右栏按钮 | `.toasts` 固定阅读区底部居中（`--xb-left-offset/--xb-right-offset` 自适应）、≤3 条、同文案去重、默认 2.2s / 带 action 或 error 5s、容器 `pointer-events:none` | 新增 `toast-marker.spec.ts`：3 条同屏时逐个矩形 `right ≤ 右栏.left`（实测 toast 右边 640.75 / 右栏左边 906）、`left ≥ 左栏.right`、均在视口内；第 4 条不同文案被挤出仍为 3 条；同文案不增加（`已复制` 只 1 条）。截图 `qa2-09-three-toasts.png` 目视确认 | ✅ 已关闭 |
| **P2-4** 侧边批注标记 8px 圆点难辨认 | `.margin-marker` 改 22px 青绿圆形徽标 + 序号，`title="查看批注"`，点击切右栏批注 Tab 并滚动/高亮卡片 | `toast-marker.spec.ts:99`：实测 boundingBox **22×22**、含 `data-ann-id`、`title` 含「查看批注」、文本为序号；徽标位于文档区域内；点击后 `tab-annotation[aria-selected=true]`、卡片可见且带 `flash` class、不误开脚注浮层。截图 `qa2-04`（浅）/`qa2-10`（深）目视清晰 | ✅ 已关闭 |
| **P2-5** README 与事实不符 | 已校准耗时/大小/覆盖边界/已知限制 | 复核一致（详见 ③）；**仍有一处小偏差**：README §10 写「QA E2E（23 用例）」，本轮新增后实际为 **31 个**（见 P3-2） | ⚠️ 基本关闭（1 处计数待更新） |

## ② 本轮实跑数字

| 命令 | 结果 | 说明 |
|---|---|---|
| `npx vitest run --config tests/qa/vitest.qa.config.ts` | **2 files / 6 tests passed** | 15.8s（`scanner-limit` 9.7s） |
| `npx playwright test --config tests/qa/playwright.qa.config.ts` | **31 个：30 passed / 0 failed / 1 skipped（2.8m）** | 唯一 skip 为 `real-claude.spec.ts:23`（按设计需 `XUEBAN_REAL_CLAUDE=1`，本轮未再花钱调用真实 claude）。含打包产物、安全、深色对比度、toast/徽标、跨文档、视觉走查 |
| `pnpm test`（复核工程师声称） | **10 files / 81 tests passed**（11.8s） | 与工程师声称一致 |
| `pnpm test:e2e`（复核工程师声称） | **8 passed**（59.9s，含新增 `tests/e2e/crossdoc-feedback.spec.ts`） | 与工程师声称（8 passed / 58.6s）一致 |
| `tests/qa/packaged.spec.ts`（针对新产物） | 通过 | 加载示例库 → 打开 HTML → 相对 SVG → 划词 → mock 发送 → 脚注，`annotations.json` 落盘；在新 `学伴.exe`（18:22）上执行 |

> **环境说明（重要）**：本轮中途验收机负载显著升高（同一套全量用例从 2.3m 涨到 11~13m，单条 3s 的用例涨到 20~47s；`claude --version` 实测 4.4~5.8s、`claude auth status` 6.3~6.7s）。**负载回落后复跑：31 个用例 30 通过 / 0 失败 / 1 skip（2.8m）**。为排除「环境抖动被误读为产品缺陷 / 被悄悄放过」，我做了三件事：①在 QA 自己的 `playwright.qa.config.ts` 把 `expect.timeout` 由 15s 放宽到 30s（**只放宽等待上限，不改任何断言**）；②把"动作后立即同步读 JSON"的断言全部改为 `expect.poll`，并让 `readData()` 对 Windows 原子 rename 瞬间的 ENOENT 做短暂重试；③凡遇引擎检测超时，先在用例内重试 3 次「重新检测」，仍超时则**显式 skip 并写明原因**，不伪装成通过（见 P2-6）。

## ③ 本轮新增/修改的 QA 测试

| 文件 | 变更 |
|---|---|
| `tests/qa/backfill.spec.ts` | 跨文档用例改为验证新行为（toast 含书号 + 「查看」）；新增「跨文档多形式切换文案与去重」「同文档简洁文案」；`qIdByText`、`expectAnns` 改为轮询等待落盘；重启用例在退出前确认 3 条落盘 |
| `tests/qa/theme-contrast.spec.ts` | 新增「逐元素扫描（含表头/卡片/标签）+ 浅色未回归（表头 12.3、正文 13.06）」「深色修正不改变文本/节点数/锚点偏移」；截图改名 `qa2-13/14` |
| `tests/qa/toast-marker.spec.ts`（新） | toast 几何（不越视口/不压左右栏、≤3 条、去重）+ 22px 徽标尺寸/属性/点击切 Tab 并 flash |
| `tests/qa/footnote-overlay.spec.ts` | 原 Esc 用例（现通过）+ 新增「iframe 焦点下 Esc 关闭划词工具条」；注解清除断言改轮询 |
| `tests/qa/visual2.spec.ts`（新） | 第 2 轮回归截图 12 张（`qa2-*`） |
| `tests/qa/playwright.qa.config.ts` | `timeout 240s→300s`、`expect 15s→30s`（仅放宽等待上限） |
| `tests/qa/qaHelpers.ts` | `readData` 增加瞬时 ENOENT/解析失败重试；新增 `waitQId`；`safeRm` 容忍 Windows 句柄占用 |
| `tests/qa/settings-engine.spec.ts`、`library-ac01.spec.ts`、`packaged.spec.ts`、`reading-state.spec.ts`、`streaming-cancel.spec.ts`、`visual.spec.ts`、`toast-marker.spec.ts` | 抗抖动加固：JSON 断言改轮询、先断言短 TTL toast 再读文件、滚动前等正文撑开、AC-02 改用 IPC 返回的库 id、检测超时重试 3 次后仍超时则**显式 skip 并写明原因**（本轮高负载窗口触发过，干净运行中未触发） |

**未改动**：工程师 `tests/e2e/**`、`playwright.config.ts`、`vitest.config.ts`、`src/**`。

## ④ 本轮残余问题（新发现，均非本次修复引入）

### P2-6（新）引擎检测预算偏紧：`claude` 需串行 spawn 两次，4.5s 总超时在高负载/慢机上必然误判「检测超时」
- **证据（本轮实测）**：`claude --version` 4.43s / 5.45s / 5.76s；`claude auth status` 6.34s / 6.64s / 6.68s（连续三次）。`detect.ts` 的 `PER_ENGINE_TIMEOUT = 4500ms` 是**按引擎整体**计时，而 `claudeEngine.detect()` 内部**串行**执行两次 `quick()`（`--version` 与 `auth status`，各自 4000ms）→ 合计 12s 级别的真实耗时，必然先被 4.5s 外层 race 判成「检测失败：检测超时」。
- **现象**：设置页 `Claude Code/Codex：检测失败：检测超时`，顶部徽标变红，`全部发送` 被禁用；本轮多次全量运行中出现（`settings-engine.spec.ts` 用例因此 3 次重试仍超时而 skip）。手动点「重新检测」在负载下降后恢复。
- **影响**：慢机/杀毒扫描/首次冷启动（node 首次加载 CLI）时，用户可能看到"引擎不可用"并无法发送，需自己发现要点「重新检测」；4.5s 的结果还会被 `detectAll` 缓存 30s。
- **建议**（三选一或组合）：①`PER_ENGINE_TIMEOUT` 提到 10–12s；②`claude` 的 `--version` 与 `auth status` 并行（或先 `auth status` 再取版本）；③超时结果不写入 30s 缓存，或 UI 明确标注"可重试"。
- 说明：这解释了第 1 轮「检测 5 秒内返回」的目标与真实 CLI 延迟之间的矛盾；属**既有设计**，非本轮修复引入。负载回落后同一用例正常显示「Codex 已安装 v0.174.0 · 未登录」并通过（最终干净运行中该用例为 passed）。

### P3-1（新）退出瞬间的最后一次写入可能来不及落盘
- 证据：`main/index.ts` 的 `before-quit` 里 `void flushAll()`（未 await），`app.quit()` 不会等它。本轮全量运行中曾出现「重启后队列 3 条→2 条」：入队 3 条后立刻 `app.close()`，`questions.json` 的第 3 次写入仍在队列中。
- 影响：极小概率丢失退出前 0~几十毫秒内的最后一次状态变更（如刚入队/刚改设置/刚回填）。UI 已显示成功但重启后回退。
- 建议：`app.on('before-quit', e => { e.preventDefault(); await flushAll(); app.quit(); })`（加一次性标记避免递归）。
- QA 侧处理：`backfill.spec.ts` 重启用例在 `app.close()` 前显式等 3 条落盘；不掩盖该窗口。

### P3-2（文档）README §10 写「QA E2E（23 用例）」
- 本轮新增后实际 **31 个**（`backfill 5 + footnote-overlay 3 + library 4 + packaged 1 + reading-state 1 + real-claude 1(skip) + security 2 + settings 2 + streaming 3 + theme 4 + toast-marker 2 + visual 2 + visual2 1`）。建议下次改文档时同步；不影响功能。

### P3-3（观察，非缺陷）
- 深色模式下**图片（含内嵌 SVG）保持自身配色**（`SKIP_TAGS` 含 `SVG`）→ 示例的 `diagram.svg` 仍是奶油底。这是图片的正确处理方式（图内对比度正常），仅提示"深色阅读时图片偏亮"属观感取舍。
- 3 条 toast 同屏时会短暂遮住正文中下部（已验证不遮左右栏）；带 action 的 toast 停留 5s，连续回填时略占视线，属可接受权衡。

## ⑤ 本轮结论与路由判定

- **P1 缺陷已全部关闭**（P1-1 深色对比度 1.12 → 13.35，逐元素扫描 0 例外）。
- **P2-1~P2-4 已关闭**并有独立证据；**P2-5 基本关闭**（1 处计数待同步）。
- 新发现 **1 个 P2（引擎检测预算）+ 2 个 P3（退出落盘窗口、README 计数）**，均不影响 v0.1 主链路的正确性，但 P2-6 建议在下一小版本处理（慢机会影响"开箱即用"体验）。
- 未发现新的 P0/P1、数据丢失（除 P3-1 的毫秒级窗口）、原文件写入、脚本执行、越权或外联。

**最终路由判定：NoOne（可交付）** — 第 1 轮 P1/P2 全部验证关闭；遗留项为 P2-6 + 2 个 P3，均为既有/文档级，可在后续迭代处理，不阻塞本次交付。若主理人希望把 P2-6 一并修掉，则路由 Engineer（工作量很小：超时预算 + 缓存策略）。

---

*本报告由 QA 基于独立编写并实跑的测试与截图生成；第 2 轮只修改了 `tests/qa/**`、`docs/qa-screenshots/**` 与本报告，未修改任何 `src/` 生产代码。*
