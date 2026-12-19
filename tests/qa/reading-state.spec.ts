import { test, expect } from '@playwright/test';
import { launchApp, makeFixtureLibrary, makeTmpDir, openDoc, seedData } from '../e2e/helpers';
import { mockTemplate, readData, safeRm, sleep } from './qaHelpers';

async function scrollTop(page: import('@playwright/test').Page): Promise<number> {
  return page.evaluate(() => document.querySelector('[data-testid="reader-scroll"]')?.scrollTop ?? 0);
}

test.describe('QA · 阅读状态（P0-05 / P0-08）', () => {
  test('最近打开按时间倒序；重开文档恢复滚动位置；A+/A- 不跳回顶部', async () => {
    const dataDir = makeTmpDir('xueban-qa-read-');
    const libDir = makeFixtureLibrary();
    seedData({ dataDir, libraryDir: libDir, customTemplate: mockTemplate('--delay 20 --chunks 1'), timeoutSec: 10 });
    const { app, page } = await launchApp({ dataDir });
    try {
      await page.locator('[data-testid="doc-item"]').first().waitFor({ timeout: 10_000 });

      await openDoc(page, '01-视频规格入门.html');
      // 先等内容撑开（可滚动），再设置滚动位置；否则 scrollTop 会被夹回 0
      await expect
        .poll(
          () =>
            page.evaluate(() => {
              const el = document.querySelector('[data-testid="reader-scroll"]') as HTMLElement | null;
              return el ? el.scrollHeight - el.clientHeight : 0;
            }),
          { timeout: 15_000 },
        )
        .toBeGreaterThan(600);
      // 滚动到 420 并等去抖上报（400ms）
      await page.evaluate(() => {
        const el = document.querySelector('[data-testid="reader-scroll"]') as HTMLElement | null;
        if (el) el.scrollTop = 420;
      });
      await sleep(900);
      const saved = await scrollTop(page);
      // eslint-disable-next-line no-console
      console.log('[QA] scroll after set =', saved);
      expect(saved).toBeGreaterThan(300);

      await openDoc(page, '02-渲染管线笔记.md');
      await sleep(500);
      // 最近打开列表：最近打开的在前
      const recent = await page.locator('[data-testid="recent-item"]').allTextContents();
      expect(recent.length).toBeGreaterThanOrEqual(2);
      expect(recent[0]).toContain('渲染管线笔记');

      // 回到第一篇：滚动位置恢复
      await openDoc(page, '01-视频规格入门.html');
      await expect.poll(async () => scrollTop(page), { timeout: 8000 }).toBeGreaterThan(300);
      const restored = await scrollTop(page);
      // eslint-disable-next-line no-console
      console.log('[QA] scroll saved =', saved, 'restored =', restored);
      expect(Math.abs(restored - saved)).toBeLessThan(80);

      // 字号 A+ 后不跳回顶部
      await page.getByTestId('font-increase').click();
      await sleep(300);
      const afterFont = await scrollTop(page);
      // eslint-disable-next-line no-console
      console.log('[QA] scroll after A+ =', afterFont);
      expect(afterFont).toBeGreaterThan(200);

      // 落盘：reading.json 记录 lastOpenedAt 与 scrollTop
      await expect
        .poll(
          () =>
            Object.keys(
              readData<{ docs: Record<string, { scrollTop: number; lastOpenedAt: number }> }>(dataDir, 'reading.json').docs,
            ).length,
          { timeout: 10_000 },
        )
        .toBeGreaterThanOrEqual(2);
      const reading = readData<{ docs: Record<string, { scrollTop: number; lastOpenedAt: number }> }>(dataDir, 'reading.json');
      const entries = Object.values(reading.docs);
      expect(entries.some((e) => e.scrollTop > 300)).toBe(true);
      expect(entries.every((e) => e.lastOpenedAt > 0)).toBe(true);
    } finally {
      await app.close();
      safeRm(dataDir);
      safeRm(libDir);
    }
  });
});
