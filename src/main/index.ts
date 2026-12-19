// 主进程入口：env → store.load → 协议 → 安全 → 窗口 → IPC → 后台引擎检测
import { app, protocol } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { initEnv, getDataDir, isDev, sampleLibraryPath } from './env';
import { StateStore } from './store/stateStore';
import { flushAll } from './store/jsonFile';
import { LibraryService } from './services/libraryService';
import { DocService } from './services/docService';
import { QuestionService } from './services/questionService';
import { AnnotationService } from './services/annotationService';
import { createClaudeEngine } from './agents/claudeEngine';
import { createCodexEngine } from './agents/codexEngine';
import { createCustomEngine } from './agents/customEngine';
import { detectAll } from './agents/detect';
import { AgentRunner } from './agents/agentRunner';
import { killAllProcesses } from './agents/processRunner';
import type { AgentEngine } from './agents/agentEngine';
import { registerIpc } from './ipc';
import { registerAppProtocol } from './protocol/appProtocol';
import { registerAssetProtocol } from './protocol/assetProtocol';
import { applySecurity } from './security';
import { createMainWindow } from './window';
import { CH } from '../shared/ipc';
import { APP_NAME } from '../shared/constants';
import type { EngineStatus, ToastPayload } from '../shared/types';

// 自定义协议必须在 app ready 之前声明权限
// 受限环境 / CI（XUEBAN_DISABLE_GPU=1）：部分沙箱环境无法创建 GPU 子进程，需关闭硬件加速
if (process.env.XUEBAN_DISABLE_GPU === '1') {
  app.disableHardwareAcceleration();
  app.commandLine.appendSwitch('disable-gpu');
  app.commandLine.appendSwitch('in-process-gpu');
  app.commandLine.appendSwitch('disable-software-rasterizer');
  app.commandLine.appendSwitch('no-sandbox');
}

protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } },
  { scheme: 'xueban-asset', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } },
]);

// 尽早初始化数据目录（XUEBAN_DATA_DIR 覆盖 / userData）
let dataDir = '';
try {
  dataDir = initEnv();
} catch (e) {
  console.error('[main] initEnv failed', e);
}

let mainWindow: ReturnType<typeof createMainWindow> | null = null;

function emit(channel: string, payload: unknown): void {
  try {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send(channel, payload);
    }
  } catch {
    // ignore
  }
}

function log(msg: string): void {
  try {
    console.log(msg);
  } catch {
    // ignore
  }
}

async function bootstrap(): Promise<void> {
  if (!dataDir) dataDir = getDataDir();
  app.setAppUserModelId('com.xueban.app');
  const devMode = isDev();
  const devUrl = process.env['ELECTRON_RENDERER_URL'];

  const store = new StateStore(dataDir);
  store.setLogger(log);
  await store.load();
  store.setEmitter((patch) => emit(CH.evStatePatch, patch));

  const engines = new Map<string, AgentEngine>();
  engines.set('claude', createClaudeEngine());
  engines.set('codex', createCodexEngine());
  engines.set('custom', createCustomEngine(() => store.settings.engines.custom));

  const libraries = new LibraryService(store);
  libraries.setProgressHandler((libraryId, scanned) => {
    emit(CH.evScanProgress, { libraryId, scanned });
  });
  const docs = new DocService(store, libraries);
  const questions = new QuestionService(store);
  const annotations = new AnnotationService(store);

  const runner = new AgentRunner({
    store,
    questions,
    engines,
    emit,
    dataDir,
    existsDir: (p) => {
      try {
        return fs.existsSync(p) && fs.statSync(p).isDirectory();
      } catch {
        return false;
      }
    },
  });

  let detectInflight: Promise<EngineStatus[]> | null = null;
  const detect = (force = false): Promise<EngineStatus[]> => {
    if (!force && detectInflight) return detectInflight;
    const p = detectAll(Array.from(engines.values()), force)
      .then((list) => {
        store.setEngines(list);
        return list;
      })
      .finally(() => {
        if (detectInflight === p) detectInflight = null;
      });
    detectInflight = p;
    return p;
  };

  registerIpc({
    store,
    libraries,
    docs,
    questions,
    annotations,
    runner,
    engines,
    detect,
    dataDir,
    getWindow: () => mainWindow,
    sampleLibraryDir: () => sampleLibraryPath(),
  });

  // 构建产物固定为 out/main/index.js 与 out/renderer/（__dirname = out/main）
  const rendererDir = path.join(__dirname, '..', 'renderer');
  registerAppProtocol(rendererDir);
  registerAssetProtocol(store, log);

  mainWindow = createMainWindow({ isDevMode: devMode, devUrl });
  applySecurity(mainWindow, { isDevMode: devMode, devUrl, log });

  mainWindow.webContents.once('did-finish-load', () => {
    if (store.questions.some((q) => q.interrupted)) {
      const payload: ToastPayload = { level: 'warn', message: '上次发送被中断，已回到待发送' };
      emit(CH.evToast, payload);
    }
  });

  // 首启隐私提示由界面负责；检测在后台预热（不阻塞界面）
  void detect(false).catch((e) => log(`[detect] ${String(e)}`));
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.whenReady().then(bootstrap).catch((e) => {
    console.error(`[main] bootstrap failed: ${String(e)}`);
    app.quit();
  });
}

app.on('second-instance', () => {
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  }
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

// 退出前安全落盘：首次 before-quit 拦下退出 → 杀子进程 → 等队列写完（上限 2s 兜底）→ 再次 app.quit() 放行
// 再次进入 before-quit 时 quitPhase 已是 'done'，直接放行，不会卡住
type QuitPhase = 'idle' | 'flushing' | 'done';
let quitPhase: QuitPhase = 'idle';
const QUIT_FLUSH_CAP_MS = 2000;

function delay(ms: number): Promise<void> {
  return new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });
}

async function settleBeforeQuit(): Promise<void> {
  const work = (async (): Promise<void> => {
    // 被杀进程的 close 回调会引发状态写入（如 running → 已取消），稍等片刻再 flush，尽量把这些写入也带上
    await delay(120);
    await flushAll();
    // 再等一小会儿把延迟到达的补写刷掉
    await delay(30);
    await flushAll();
  })();
  await Promise.race([work.catch(() => undefined), delay(QUIT_FLUSH_CAP_MS)]);
}

app.on('before-quit', (event) => {
  if (quitPhase === 'done') return; // 已完成落盘 → 放行
  event.preventDefault();
  if (quitPhase === 'flushing') return; // 正在落盘 → 忽略重复触发
  quitPhase = 'flushing';
  killAllProcesses();
  void settleBeforeQuit()
    .catch(() => undefined)
    .then(() => {
      quitPhase = 'done';
      app.quit();
    });
});

app.on('activate', () => {
  if (mainWindow === null || mainWindow.isDestroyed()) {
    mainWindow = createMainWindow({ isDevMode: isDev(), devUrl: process.env['ELECTRON_RENDERER_URL'] });
    applySecurity(mainWindow, { isDevMode: isDev(), devUrl: process.env['ELECTRON_RENDERER_URL'], log });
  }
});

export { APP_NAME };
