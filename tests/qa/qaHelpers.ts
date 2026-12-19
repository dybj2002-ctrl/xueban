// QA 测试辅助（复用工程师的 tests/e2e/helpers，仅补充 QA 专用动作；不改动原文件）
import { _electron as electron, type ElectronApplication, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from '../e2e/helpers';

export const QA_MOCK = path.join(ROOT, 'tests', 'qa', 'tools', 'qa-mock.mjs').replace(/\\/g, '/');
export const MOCK_AGENT = path.join(ROOT, 'tools', 'mock-agent.mjs').replace(/\\/g, '/');

export function qaTemplate(extra = '--delay 60 --chunks 2'): string {
  return `node "${QA_MOCK}" ${extra}`;
}

export function mockTemplate(extra = '--delay 60 --chunks 2'): string {
  return `node "${MOCK_AGENT}" ${extra}`;
}

/** 同步短暂休眠（用于 readData 的瞬时错误重试） */
function syncSleep(ms: number): void {
  try {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
  } catch {
    // ignore
  }
}

/**
 * 读取 dataDir 下的 JSON 文件（用于独立校验落盘结果，而不是只看 UI）。
 * 主进程用「tmp + rename」原子写，Windows 上 rename 覆盖瞬间目标可能短暂不可见，
 * 这里对 ENOENT / 解析失败做短暂重试，避免把瞬时状态误判为数据缺失。
 */
export function readData<T = unknown>(dataDir: string, file: string): T {
  const target = path.join(dataDir, file);
  let lastErr: unknown;
  for (let i = 0; i < 40; i++) {
    try {
      return JSON.parse(fs.readFileSync(target, 'utf8')) as T;
    } catch (e) {
      lastErr = e;
      syncSleep(30);
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
}

export function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

/** 启动打包产物（release/win-unpacked/学伴.exe） */
export async function launchPackaged(opts: {
  dataDir: string;
  exePath?: string;
}): Promise<{ app: ElectronApplication; page: Page }> {
  const exe = opts.exePath ?? path.join(ROOT, 'release', 'win-unpacked', '学伴.exe');
  const env: Record<string, string> = {
    ...(process.env as Record<string, string>),
    XUEBAN_DATA_DIR: opts.dataDir,
    XUEBAN_E2E: '1',
    XUEBAN_DISABLE_GPU: '1',
  };
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await electron.launch({
    executablePath: exe,
    args: [],
    env,
    timeout: 60_000,
  });
  const page = await app.firstWindow();
  await page.waitForLoadState('domcontentloaded');
  return { app, page };
}

/** 通过 IPC 层直接调用 window.xueban.library.add（绕过无法自动化的原生目录选择框） */
export async function ipcAddLibrary(page: Page, rootPath: string): Promise<{ ok: boolean; value?: unknown; error?: string }> {
  return page.evaluate(async (p) => {
    try {
      const res = await (window as unknown as { xueban: { library: { add: (r: string) => Promise<unknown> } } }).xueban.library.add(p);
      return { ok: true, value: res };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  }, rootPath);
}

/** 记录 toast 文案（用于验证「已改为…」「已添加…」等反馈是否存在） */
export async function toastTexts(page: Page): Promise<string[]> {
  return page.locator('[data-testid="toast"]').allTextContents();
}

/** 容忍 Windows 上 Electron 刚退出时仍占用文件（Dictionaries/*.bdic 等）的清理失败 */
export function safeRm(dir: string, ..._rest: unknown[]): void {
  for (let i = 0; i < 5; i++) {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
      return;
    } catch {
      // retry
    }
  }
}

/** 轮询等待某条问题落盘（主进程 writeJsonFile 是异步的，避免测试抢读） */
export async function waitQId(dataDir: string, question: string, timeoutMs = 10_000): Promise<string> {
  const deadline = Date.now() + timeoutMs;
  let last = '';
  while (Date.now() < deadline) {
    try {
      const f = JSON.parse(fs.readFileSync(path.join(dataDir, 'questions.json'), 'utf8')) as {
        questions: Array<{ id: string; question: string }>;
      };
      const hit = f.questions.find((q) => q.question === question);
      if (hit) return hit.id;
      last = `已加载 ${f.questions.length} 条，未匹配「${question}」`;
    } catch (e) {
      last = String(e);
    }
    await sleep(80);
  }
  throw new Error(`等待问题落盘超时：${question}（${last}）`);
}
