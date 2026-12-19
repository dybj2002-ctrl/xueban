import { test, expect } from '@playwright/test';
import { enqueueQuestion, launchApp, makeFixtureLibrary, makeTmpDir, openDoc, seedData } from '../e2e/helpers';
import { mockTemplate, readData, safeRm, waitQId } from './qaHelpers';

interface QFile {
  questions: Array<{ id: string; question: string }>;
}
interface AFile {
  annotations: Array<{ id: string; form: string; number: number }>;
}

async function prepare(): Promise<{
  dataDir: string;
  libDir: string;
  app: Awaited<ReturnType<typeof launchApp>>['app'];
  page: import('@playwright/test').Page;
  qid: string;
}> {
  const dataDir = makeTmpDir('xueban-qa-toast-');
  const libDir = makeFixtureLibrary();
  seedData({ dataDir, libraryDir: libDir, customTemplate: mockTemplate('--delay 30 --chunks 1'), timeoutSec: 15 });
  const { app, page } = await launchApp({ dataDir });
  await page.locator('[data-testid="doc-item"]').first().waitFor({ timeout: 10_000 });
  const { frame } = await openDoc(page, '01-视频规格入门.html');
  await enqueueQuestion(page, frame, '成片做 6-8 秒、720p', 'toast 与徽标验证');
  await page.getByTestId('queue-send-all').click();
  await expect
    .poll(async () => page.locator('[data-testid^="answer-status-"]').first().getAttribute('data-status'), { timeout: 20_000 })
    .toBe('done');
  const qid = await waitQId(dataDir, 'toast 与徽标验证');
  return { dataDir, libDir, app, page, qid };
}

test.describe('QA · toast 层与批注标记（第 2 轮回归）', () => {
  test('3 条 toast 同屏不与右栏相交、不超出视口、最多 3 条、同文案去重', async () => {
    const { dataDir, libDir, app, page, qid } = await prepare();
    try {
      const apply = (form: string): Promise<void> => page.locator(`[data-testid="answer-apply-${form}-${qid}"]`).click();
      // 连续三次迁移 → 3 条不同文案
      await apply('footnote');
      await apply('reference');
      await apply('margin');
      await expect(page.locator('[data-testid="toast"]')).toHaveCount(3, { timeout: 5000 });

      const geo = await page.evaluate(() => {
        const r = (el: Element | null): { l: number; t: number; r: number; b: number } | null => {
          if (!el) return null;
          const b = el.getBoundingClientRect();
          return { l: b.left, t: b.top, r: b.right, b: b.bottom };
        };
        const toasts = Array.from(document.querySelectorAll('[data-testid="toast"]')).map((el) => r(el));
        return {
          toasts,
          container: r(document.querySelector('[data-testid="toasts"]')),
          rightPanel: r(document.querySelector('[data-testid="right-panel"]')),
          leftPanel: r(document.querySelector('[data-testid="library-panel"]')),
          vw: window.innerWidth,
          vh: window.innerHeight,
        };
      });
      // eslint-disable-next-line no-console
      console.log('[QA] toast geometry =', JSON.stringify(geo));
      for (const t of geo.toasts) {
        expect(t).not.toBeNull();
        const b = t!;
        // 不出视口
        expect(b.l).toBeGreaterThanOrEqual(0);
        expect(b.r).toBeLessThanOrEqual(geo.vw);
        expect(b.b).toBeLessThanOrEqual(geo.vh);
        // 不与右栏相交（横向）
        expect(b.r).toBeLessThanOrEqual(geo.rightPanel!.l + 1);
        // 不与左栏相交
        expect(b.l).toBeGreaterThanOrEqual(geo.leftPanel!.r - 1);
      }

      // 第 4 条不同文案 → 仍只保留 3 条（最早一条被挤出）
      await page.locator(`[data-testid="answer-copy-${qid}"]`).click();
      await expect
        .poll(async () => page.locator('[data-testid="toast"]').count(), { timeout: 5000 })
        .toBeLessThanOrEqual(3);
      const msgs = await page.locator('[data-testid="toast"] .toast-msg').allTextContents();
      expect(msgs.length).toBe(3);
      expect(new Set(msgs).size).toBe(3);

      // 同文案去重：再点一次复制（已有「已复制」）→ 数量不增加
      const beforeCount = msgs.length;
      await page.locator(`[data-testid="answer-copy-${qid}"]`).click();
      await page.waitForTimeout(300);
      const afterMsgs = await page.locator('[data-testid="toast"] .toast-msg').allTextContents();
      expect(afterMsgs.filter((m) => m === '已复制').length).toBe(1);
      expect(afterMsgs.length).toBeLessThanOrEqual(beforeCount);
    } finally {
      await app.close();
      safeRm(dataDir);
      safeRm(libDir);
    }
  });

  test('侧边批注标记：≥20px 可点击徽标，含 data-ann-id / title；点击切到批注 Tab 并高亮卡片', async () => {
    const { dataDir, libDir, app, page, qid } = await prepare();
    try {
      await page.locator(`[data-testid="answer-apply-margin-${qid}"]`).click();
      const marker = page.getByTestId('margin-marker-1');
      await expect(marker).toHaveCount(1, { timeout: 8000 });
      const box = await marker.boundingBox();
      // eslint-disable-next-line no-console
      console.log('[QA] margin marker box =', JSON.stringify(box));
      expect(box!.width).toBeGreaterThanOrEqual(20);
      expect(box!.height).toBeGreaterThanOrEqual(20);
      await expect
        .poll(
          () => {
            try {
              return readData<AFile>(dataDir, 'annotations.json').annotations.length;
            } catch {
              return 0;
            }
          },
          { timeout: 10_000 },
        )
        .toBe(1);
      const ann = readData<AFile>(dataDir, 'annotations.json').annotations[0];
      await expect(marker).toHaveAttribute('data-ann-id', ann.id);
      await expect(marker).toHaveAttribute('title', /查看批注/);
      await expect(marker).toHaveText(String(ann.number));

      // 徽标在文档正文区域内（不在窗口外）
      const stage = await page.getByTestId('doc-frame').boundingBox();
      expect(box!.x).toBeGreaterThanOrEqual(stage!.x - 2);
      expect(box!.y).toBeGreaterThanOrEqual(stage!.y - 2);

      // 点击徽标：右栏切到批注 Tab + 卡片可见并闪烁
      await page.getByTestId('tab-queue').click();
      await marker.click();
      await expect(page.getByTestId('tab-annotation')).toHaveAttribute('aria-selected', 'true');
      const card = page.locator(`[data-testid="annotation-card-${ann.id}"]`);
      await expect(card).toBeVisible({ timeout: 5000 });
      await expect(card).toHaveClass(/flash/, { timeout: 3000 });
      // 徽标点击不应打开脚注浮层（避免与 hover 冲突）
      await expect(page.getByTestId('footnote-popover')).toHaveCount(0);
    } finally {
      await app.close();
      safeRm(dataDir);
      safeRm(libDir);
    }
  });
});
