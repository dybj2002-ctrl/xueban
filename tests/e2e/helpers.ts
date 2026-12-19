import { _electron as electron, type ElectronApplication, type Frame, type Page } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

export const ROOT = path.resolve(__dirname, '../..');
export const MOCK_AGENT = path.join(ROOT, 'tools', 'mock-agent.mjs').replace(/\\/g, '/');

export function makeTmpDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

export function makeFixtureLibrary(): string {
  const dir = makeTmpDir('xueban-lib-');
  const src = path.join(ROOT, 'sample-library');
  const copyDir = (from: string, to: string): void => {
    fs.mkdirSync(to, { recursive: true });
    for (const ent of fs.readdirSync(from, { withFileTypes: true })) {
      const f = path.join(from, ent.name);
      const t = path.join(to, ent.name);
      if (ent.isDirectory()) copyDir(f, t);
      else fs.copyFileSync(f, t);
    }
  };
  copyDir(src, dir);
  return dir;
}

export interface SeedOptions {
  dataDir: string;
  libraryDir?: string;
  customTemplate?: string;
  activeEngineId?: string;
  timeoutSec?: number;
  privacyAck?: boolean;
}

export function mockTemplate(extra = '--delay 200 --chunks 2'): string {
  return `node "${MOCK_AGENT}" ${extra}`;
}

export function seedData(opts: SeedOptions): void {
  fs.mkdirSync(opts.dataDir, { recursive: true });
  const settings = {
    activeEngineId: opts.activeEngineId ?? 'custom',
    engines: {
      claude: { model: '', extraArgs: '' },
      codex: { model: '', extraArgs: '' },
      custom: {
        commandTemplate: opts.customTemplate ?? mockTemplate(),
        passPromptVia: 'stdin',
        extraArgs: '',
      },
    },
    timeoutSec: opts.timeoutSec ?? 10,
    workDir: null,
    concurrency: 1,
    fontScaleLevel: 3,
    theme: 'light',
    maxLineWidth: 780,
    privacyNoticeAck: opts.privacyAck ?? true,
    recentEnabled: true,
    showLibraryPanel: true,
    showRightPanel: true,
  };
  fs.writeFileSync(path.join(opts.dataDir, 'settings.json'), JSON.stringify({ version: 1, settings }));
  if (opts.libraryDir) {
    const lib = {
      id: '11111111-1111-4111-8111-111111111111',
      rootPath: opts.libraryDir,
      name: path.basename(opts.libraryDir),
      addedAt: Date.now(),
      lastUsedAt: Date.now(),
    };
    fs.writeFileSync(
      path.join(opts.dataDir, 'libraries.json'),
      JSON.stringify({
        version: 1,
        libraries: [lib],
        session: { recentLibraryIds: [lib.id], lastLibraryId: lib.id, lastDocRelPath: null },
      }),
    );
  }
}

export async function launchApp(opts: {
  dataDir: string;
  env?: Record<string, string>;
}): Promise<{ app: ElectronApplication; page: Page }> {
  const env: Record<string, string> = {
    ...(process.env as Record<string, string>),
    XUEBAN_DATA_DIR: opts.dataDir,
    XUEBAN_E2E: '1',
    XUEBAN_DISABLE_GPU: '1',
    ...(opts.env ?? {}),
  };
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await electron.launch({
    executablePath: path.join(ROOT, 'node_modules', 'electron', 'dist', 'electron.exe'),
    args: [ROOT],
    cwd: ROOT,
    env,
    timeout: 60_000,
  });
  const page = await app.firstWindow();
  await page.waitForLoadState('domcontentloaded');
  return { app, page };
}

/** 等待文档 blob iframe 加载完成并返回其 Frame */
export async function waitForDocFrame(page: Page, previousUrl?: string): Promise<Frame> {
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    const frame = page.frames().find((f) => f.url().startsWith('blob:') && f.url() !== previousUrl);
    if (frame) {
      try {
        const ready = await frame.evaluate(() => !!document.getElementById('xb-doc-root'));
        if (ready) return frame;
      } catch {
        // frame navigating
      }
    }
    await page.waitForTimeout(100);
  }
  throw new Error('文档 iframe（blob:）未在 15 秒内就绪');
}

/** 在当前文档 frame 中选中包含指定文本的文本节点（不依赖鼠标坐标） */
export async function selectTextInFrame(frame: Frame, text: string): Promise<void> {
  await frame.evaluate((needle) => {
    const root = document.getElementById('xb-doc-root') || document.body;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let node: Node | null = null;
    let target: Text | null = null;
    let offset = 0;
    while ((node = walker.nextNode())) {
      const t = node as Text;
      const idx = t.data.indexOf(needle);
      if (idx >= 0) {
        target = t;
        offset = idx;
        break;
      }
    }
    if (!target) throw new Error('未找到要选中的文本: ' + needle);
    const range = document.createRange();
    range.setStart(target, offset);
    range.setEnd(target, offset + needle.length);
    const sel = window.getSelection();
    if (!sel) throw new Error('no selection');
    sel.removeAllRanges();
    sel.addRange(range);
    document.dispatchEvent(new Event('selectionchange'));
  }, text);
}

export function hashTree(dir: string): string {
  const rows: string[] = [];
  const walk = (d: string): void => {
    for (const ent of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const abs = path.join(d, ent.name);
      if (ent.isDirectory()) walk(abs);
      else {
        const st = fs.statSync(abs);
        const hash = crypto.createHash('sha1').update(fs.readFileSync(abs)).digest('hex');
        rows.push(`${path.relative(dir, abs)}|${hash}|${st.mtimeMs}|${st.size}`);
      }
    }
  };
  walk(dir);
  return rows.join('\n');
}

export function countLogLines(logFile: string): number {
  try {
    return fs.readFileSync(logFile, 'utf8').split('\n').filter(Boolean).length;
  } catch {
    return 0;
  }
}

/** 入队一条问题：在给定 frame 中选中文本 → 追问 → 输入 → 加入队列（不发送） */
export async function enqueueQuestion(page: Page, frame: Frame, text: string, question: string): Promise<void> {
  // 先把阅读区滚回顶部，避免程序化选区触发的滚动把刚出现的工具条隐藏
  await page.evaluate(() => {
    const el = document.querySelector('[data-testid="reader-scroll"]');
    if (el) el.scrollTop = 0;
  });
  await page.waitForTimeout(120);
  await selectTextInFrame(frame, text);
  await page.locator('[data-testid="selection-toolbar"]').waitFor({ state: 'visible', timeout: 5000 });
  await page.locator('[data-testid="selection-ask"]').click();
  await page.locator('[data-testid="ask-bubble"]').waitFor({ state: 'visible', timeout: 5000 });
  await page.locator('[data-testid="ask-bubble-input"]').fill(question);
  await page.locator('[data-testid="ask-add-queue"]').click();
  await page.locator('[data-testid="ask-bubble"]').waitFor({ state: 'hidden', timeout: 5000 });
}

export async function openDoc(page: Page, relPath: string): Promise<{ frame: Frame; url: string }> {
  const before = page.frames().find((f) => f.url().startsWith('blob:'))?.url();
  const item = page.locator(`[data-testid="doc-item"][data-relpath="${relPath}"]`).first();
  await item.click();
  const frame = await waitForDocFrame(page, before);
  return { frame, url: frame.url() };
}
