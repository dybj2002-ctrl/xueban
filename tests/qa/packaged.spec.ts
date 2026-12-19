import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from '../e2e/helpers';
import { makeTmpDir } from '../e2e/helpers';
import { launchPackaged, mockTemplate, readData, safeRm } from './qaHelpers';

const EXE = path.join(ROOT, 'release', 'win-unpacked', '学伴.exe');

test.describe('QA · 打包产物', () => {
  test.skip(!fs.existsSync(EXE), '未找到 release/win-unpacked/学伴.exe（请先 pnpm package）');

  test('打包版：加载示例库→打开文档→划词→mock 发送→脚注（asar 内 preload/renderer/示例库路径正常）', async () => {
    test.setTimeout(180_000);
    const dataDir = makeTmpDir('xueban-qa-pack-data-');
    // 打包版用到的 mock 脚本（repo 内绝对路径），设置先落盘
    const settings = {
      version: 1,
      settings: {
        activeEngineId: 'custom',
        engines: {
          claude: { model: '', extraArgs: '' },
          codex: { model: '', extraArgs: '' },
          custom: { commandTemplate: mockTemplate('--delay 60 --chunks 2'), passPromptVia: 'stdin', extraArgs: '' },
        },
        timeoutSec: 15,
        workDir: null,
        concurrency: 1,
        fontScaleLevel: 3,
        theme: 'light',
        maxLineWidth: 780,
        privacyNoticeAck: true,
        recentEnabled: true,
        showLibraryPanel: true,
        showRightPanel: true,
      },
    };
    fs.writeFileSync(path.join(dataDir, 'settings.json'), JSON.stringify(settings), 'utf8');

    const { app, page } = await launchPackaged({ dataDir });
    try {
      await expect(page.getByTestId('app-shell')).toBeVisible({ timeout: 20_000 });
      // 首次空态：加载内置示例资料库（resources/sample-library）
      await expect(page.getByTestId('onboarding-load-sample')).toBeVisible({ timeout: 20_000 });
      await page.getByTestId('onboarding-load-sample').click();
      await expect(page.locator('[data-testid="doc-item"]')).toHaveCount(3, { timeout: 20_000 });

      // 打开 HTML（打包后 blob iframe + 资源协议）
      await page.locator('[data-testid="doc-item"][data-relpath="01-视频规格入门.html"]').first().click();
      const frame = await (async () => {
        const deadline = Date.now() + 20_000;
        while (Date.now() < deadline) {
          const f = page.frames().find((x) => x.url().startsWith('blob:'));
          if (f) {
            try {
              const ok = await f.evaluate(() => !!document.getElementById('xb-doc-root'));
              if (ok) return f;
            } catch {
              // navigating
            }
          }
          await page.waitForTimeout(150);
        }
        throw new Error('打包版文档 iframe 未就绪');
      })();
      const imgOk = await expect
        .poll(
          async () =>
            frame.evaluate(() => {
              const imgs = Array.from(document.querySelectorAll('#xb-doc-root img')) as HTMLImageElement[];
              return imgs.some((i) => i.naturalWidth > 0);
            }),
          { timeout: 15_000 },
        )
        .toBe(true);
      expect(imgOk).toBeUndefined();

      // 划词 → 入队 → 发送 → 脚注
      await frame.evaluate(() => {
        const root = document.getElementById('xb-doc-root') || document.body;
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
        let node: Node | null = null;
        let target: Text | null = null;
        let offset = 0;
        while ((node = walker.nextNode())) {
          const t = node as Text;
          const idx = t.data.indexOf('成片做 6-8 秒、720p');
          if (idx >= 0) {
            target = t;
            offset = idx;
            break;
          }
        }
        if (!target) throw new Error('未找到选区文本');
        const range = document.createRange();
        range.setStart(target, offset);
        range.setEnd(target, offset + '成片做 6-8 秒、720p'.length);
        const sel = window.getSelection()!;
        sel.removeAllRanges();
        sel.addRange(range);
        document.dispatchEvent(new Event('selectionchange'));
      });
      await expect(page.getByTestId('selection-toolbar')).toBeVisible({ timeout: 8000 });
      await page.getByTestId('selection-ask').click();
      await page.getByTestId('ask-bubble-input').fill('打包版冒烟问题');
      await page.getByTestId('ask-add-queue').click();
      await expect(page.getByTestId('ask-bubble')).toBeHidden();
      await page.getByTestId('queue-send-all').click();
      await expect
        .poll(async () => page.locator('[data-testid^="answer-status-"]').first().getAttribute('data-status'), { timeout: 30_000 })
        .toBe('done');
      await page.locator('[data-testid^="answer-apply-footnote-"]').first().click();
      await expect(page.getByTestId('footnote-marker-1')).toHaveCount(1, { timeout: 10_000 });
      await expect
        .poll(
          () => {
            try {
              return readData<{ annotations: unknown[] }>(dataDir, 'annotations.json').annotations.length;
            } catch {
              return 0;
            }
          },
          { timeout: 15_000 },
        )
        .toBe(1);

    } finally {
      await app.close();
      safeRm(dataDir);
    }
  });
});
