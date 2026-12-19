<div align="center">

# 📚 学伴 · Study Companion

**本地优先的桌面学习阅读器 —— 选中即问，问完就留在原文上。**

把你用 Agent 生成的一堆学习 HTML / Markdown，变成一个「能翻、能问、能记」的本地学习空间。

![Platform](https://img.shields.io/badge/platform-Windows%2010%2F11-blue)
![Electron](https://img.shields.io/badge/Electron-33-47848F?logo=electron&logoColor=white)
![React](https://img.shields.io/badge/React-18-61DAFB?logo=react&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178C6?logo=typescript&logoColor=white)
![Tests](https://img.shields.io/badge/tests-96%20unit%20%2B%2011%20E2E-brightgreen)

</div>

---

<p align="center">
  <img src="docs/qa-screenshots/qa2-02-light-main.png" alt="学伴主界面" width="920"/>
</p>

> 你在本地用 Claude / Codex 等工具生成了一堆学习页面，一个个开浏览器看很麻烦，看不懂的地方还得切出去问 AI。
> **学伴**把这两件事合成一件事：以目录为单位阅读，选中不懂的文字直接问，AI 的回答一键留在原文上。

---

## ✨ 核心特性

### 📖 目录式阅读
- 递归扫描本地目录（`.html / .htm / .md / .markdown`），目录树 / 平铺视图 / 文件名搜索
- HTML 在**沙箱 iframe** 中渲染：不执行文档脚本、不发起远程请求，但相对图片 / CSS / SVG 正常显示
- Markdown 支持 GFM 表格、代码高亮、任务列表、相对图片
- 字号 5 档缩放（不丢阅读位置）、浅色 / 深色 / 跟随系统主题
- **深色模式自动修正**：作者硬编码的浅色背景会被自动适配为深色主题（正文对比度实测 13.35:1）

<p align="center">
  <img src="docs/qa-screenshots/qa2-01-dark-fixed.png" alt="深色模式" width="760"/>
</p>

### 💬 划词追问（像豆包桌面版一样）
- 选中任意文字 → 浮出「**复制 / 追问**」工具条
- 追问气泡：引文预览 + 输入框，`✓` **加入队列但不发送**，`↑` 立即发送，`Ctrl+Enter` 快捷入队
- 换一段、换一篇文档继续选、继续攒——问题队列**跨段落、跨文档累积**

### 🚀 一次管理所有问题
- 右侧「提问队列」统一管理：编辑、删除、状态徽标（待发送 / 生成中 / 已完成 / 失败）
- 点「**全部发送**」逐条串行调用本机 Agent CLI，回答**流式**追加到各问题卡片下
- 支持停止全部、单条取消、失败重试、超时自动终止、退出前自动落盘

### 📝 三种回填，想留哪就留哪
AI 的回答卡片底部有三个按钮，**三选一互斥、可随时切换迁移（编号不变）**：

| 形式 | 原文中的样子 | 适合场景 |
|---|---|---|
| **脚注** | 选区末尾出现上角标 `[n]`，悬浮 300ms 或点击弹出备注浮层 | 不打断排版，随读随查 |
| **文末参考** | 文末「参考与备注」区块按序汇总 | 集中回顾、导出原文时保留 |
| **侧边批注** | 原文处显示 22px 带序号徽标，右侧栏有批注卡片 | 对照式精读、点击卡片回跳原文 |

<p align="center">
  <img src="docs/qa-screenshots/qa2-03-footnote-popover-light.png" alt="脚注浮层" width="760"/>
</p>

- **跨文档回填有明确反馈**：给另一篇文档的回答添加脚注时，提示会写明目标文档（如「已添加到《01-视频规格入门.html》的脚注」）并带「**查看**」按钮，点击才跳转定位，不打断当前阅读
- 锚点持久化：关闭重开、切换文档后角标、高亮、批注全部恢复；原文被外部修改时自动降级到「锚点已失效」分组，不误标不崩溃

### ✍️ 批注写回原文档（可选）
HTML 文档顶栏提供「**写入原文档**」：

- 正文只在批注位置插入角标 `[n]`（**纯 CSS hover 弹层，浏览器里无脚本也能用**），全部实质内容汇总到文末「参考与备注（学伴批注）」区块
- 写入幂等、写前自动备份、可一键「移除批注」还原；写入的节点对应用的锚点系统“隐形”，写回后继续划词、继续批注都不受影响
- 任何浏览器打开该 HTML 都能看到角标、hover 内容与文末区块——**分享给没有装学伴的人也能看**

### 🤖 接本机 Agent，不花钱在中间商
自动检测本机已安装的 Agent CLI，四态显示（可用 / 未安装 / 已安装未登录 / 检测失败）：

| 引擎 | 说明 |
|---|---|
| **Claude Code** | `claude -p` 流式 JSONL，自动忽略思考增量，支持指定模型 |
| **Codex** | `codex exec` 流式，未登录时正确引导、不发起调用 |
| **自定义命令** | 任意本地脚本 / 模型，命令模板 + `{prompt}` 占位或 stdin，不经 shell、安全隔离 |

内置 **离线 mock agent**（`tools/mock-agent.mjs`），断网零费用即可体验完整链路。

---

## 🚀 快速开始

### 环境要求

- Windows 10/11 x64
- Node.js ≥ 20、pnpm 11（`corepack enable` 或 `npm i -g pnpm`）
- 可选：本机已安装并登录的 `claude` / `codex` CLI

### 从源码运行

```bash
git clone https://github.com/dybj2002-ctrl/xueban.git
cd xueban
pnpm install          # 国内网络可加 ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/
pnpm dev              # 开发模式（Vite HMR + Electron）
```

### 打包免安装版

```bash
pnpm package          # 产出 release/win-unpacked/学伴.exe
```

### 首次启动

1. 首启会显示隐私说明（记住已读，仅一次）
2. 点「**加载示例资料库**」立即体验（内置 3 篇示例），或点「**添加学习目录**」选择你自己的 HTML/MD 文件夹
3. 选中正文 → 追问 → `✓` 入队 → 「全部发送」→ 挑一种回填方式

> 受限 / 虚拟化环境若启动失败（GPU process crashed），请用 `XUEBAN_DISABLE_GPU=1 pnpm dev`。

---

## 📖 使用指南

**主链路**：打开文档 → 选中文字 → 「追问」→ 输入问题 → `✓` 加入队列（不发送）→ 换段落 / 换文档继续攒 → 右侧「全部发送」→ 逐条流式出回答 → 回答卡片上选「添加到脚注 / 文末参考 / 侧边批注」。

**常用操作**：

| 操作 | 方式 |
|---|---|
| 加入队列不发送 | 划词 → 追问 → `✓` 或 `Ctrl+Enter` |
| 立即发送当前一条 | 划词 → 追问 → `↑` |
| 全部发送 / 停止 | 右侧队列 → 「全部发送」/「停止」 |
| 查看脚注备注 | 悬浮角标 300ms 或点击钉住，`Esc` / 点空白关闭 |
| 跳转批注原文 | 点击原文徽标或右栏批注卡片 |
| 切换回填形式 | 点另一种形式即迁移（编号不变），再点当前形式即移除 |
| 写回 / 还原 HTML | 顶栏「写入原文档」/「移除批注」（仅 HTML 文档显示） |

**常用环境变量**：

| 变量 | 作用 |
|---|---|
| `XUEBAN_DATA_DIR` | 覆盖应用数据目录（默认 `%APPDATA%/xueban`） |
| `XUEBAN_DISABLE_GPU=1` | 受限环境关闭硬件加速 |
| `ELECTRON_MIRROR=...` | pnpm install 时加速 Electron 下载 |

---

## 🔒 隐私与数据

- **应用自身零网络请求、零埋点**：主进程 `webRequest` 白名单只放行本地资源协议，其余一律取消；权限请求全拒
- 只发送「**引文 + 前后各 ≤30 字上下文 + 问题**」给所选 Agent，**不发送整篇文档**
- 资料库目录**只读**：批注、队列、设置全部存在应用数据目录的 5 个 JSON 文件中（原子写 + 损坏备份），原文绝不因批注被改写（「写入原文档」是你显式触发的例外，且带备份）
- 外链一律走系统浏览器；文档脚本、远程请求、`file://` 越权读取全部被隔离
- 删除资料库不丢批注；清除批注 / 清空队列 / 清空全部数据均有二次确认

---

## 🧪 测试与质量

```bash
pnpm typecheck   # 双 tsconfig 严格类型检查
pnpm test        # 96 个单元测试（约 12s）
pnpm test:e2e    # 11 个 Playwright + Electron E2E（mock agent，断网零费用）
pnpm package     # 打包
```

- E2E 覆盖：安全隔离（脚本 0 执行 / CSP / 远程请求全拒）、划词入队、跨文档队列、流式不串位、三种回填互斥迁移矩阵、重启恢复、**原文件哈希全程不变**、面板开合后浮层贴合、写回原文档全链路、故障分支（失败 / 空输出 / 挂起超时 / 无引擎）
- 独立 QA 验收报告：[`docs/QA_REPORT.md`](docs/QA_REPORT.md)（AC-01~16 逐条证据 + 31 个 QA 用例 + 修复回归记录）
- 更多开发细节（testid 约定、架构偏差记录、QA 修复历史）：[`docs/DEVELOPMENT.md`](docs/DEVELOPMENT.md)

---

## 🏗️ 架构速览

```
src/
├── shared/      # 类型契约、可见文本索引（TextIndex）、锚点三级降级、Agent 流式解析器
├── main/        # Electron 主进程：扫描/文档服务、JSON 持久化、安全协议(app:// + 资源协议)、
│                #   Agent 适配层(cross-spawn + stdin + 流式 + 超时杀树)、全部 IPC
├── preload/     # contextBridge 最小暴露面（无 ipcRenderer）
└── renderer/    # React：沙箱 iframe 阅读器、overlay 锚点定位、划词工具条/气泡、
                 #   队列/批注面板、设置（zustand × 2）
```

关键技术决策（详见 [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md)）：

- **统一沙箱 iframe**（`blob:` + `sandbox="allow-same-origin"`，无脚本）：HTML 与 Markdown 同一载体，文档 CSS 不污染外壳
- **只读锚点模型**：以「可见文本流」为唯一坐标系，绝不往文档 DOM 插节点；高亮用 CSS Custom Highlight API，角标/徽标为 overlay 绝对定位，锚点 = 引文 + 前后文 + 偏移 + 指纹，三级降级
- **Agent 调用单一通道**：prompt 只走 stdin / argv 占位，不经 shell，永不携带 `--dangerously-skip-permissions`
- **零原生依赖**：不用 SQLite / node-gyp，`pnpm install` 即可跑

---

## 🗺 路线图（P1）

- [ ] 合并发送：队列多个问题一次调用，按问题拆分回答
- [ ] 文档内 JS 执行显式开关（渲染依赖 JS 的图表页）
- [ ] 朗读（TTS）、文档大纲 TOC、正文全文搜索
- [ ] 回答「重新生成」（保留历史版本）、Markdown 批注导出
- [ ] 侧栏拖拽调宽、自定义 exe 图标与代码签名

## ⚠️ 已知限制

- 文档内脚本按安全设计**不执行**——依赖 JS 的图表页当前不渲染图表
- 「写入原文档」仅支持 HTML（Markdown 批注仍保存在应用数据中）
- 未签名、无自定义图标的免安装打包产物
- 完整清单见 [`docs/DEVELOPMENT.md`](docs/DEVELOPMENT.md)

---

## 🙏 致谢

交互灵感来自 [joeseesun/sip（细品）](https://github.com/joeseesun/sip)——一个优秀的播客/阅读 + 本机 Agent 追问应用。学伴未复用其代码，只借鉴了「本地资料 + 本机 Agent + 问答留痕」的产品思路，并聚焦「学习资料目录阅读 + 三种回填批注」这一细分场景。
