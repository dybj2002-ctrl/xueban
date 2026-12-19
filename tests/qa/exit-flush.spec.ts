import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { enqueueQuestion, launchApp, makeFixtureLibrary, makeTmpDir, openDoc, seedData } from '../e2e/helpers';
import { mockTemplate, readData, safeRm } from './qaHelpers';

interface QFile {
  nextSeq: number;
  questions: Array<{ id: string; question: string; status: string; seq: number; relPath: string }>;
}

/**
 * P3-1 回归：退出瞬间的落盘保证。
 * 手法：连发 3 条排队问题后**不做任何等待**立刻 app.close()，再检查 questions.json 与重启后的界面。
 * 修复前（round 2 高负载时观察到）会出现 3 条 → 2 条。
 */
test.describe('QA · 退出落盘（P3-1 回归）', () => {
  test('连发 3 条后立刻关闭应用：questions.json 全量落盘，重启后 3 条一致且无重复，关闭不卡住', async () => {
    const dataDir = makeTmpDir('xueban-qa-exit-');
    const libDir = makeFixtureLibrary();
    seedData({ dataDir, libraryDir: libDir, customTemplate: mockTemplate('--delay 20 --chunks 1'), timeoutSec: 10 });
    let { app, page } = await launchApp({ dataDir });
    try {
      await page.locator('[data-testid="doc-item"]').first().waitFor({ timeout: 10_000 });
      const { frame } = await openDoc(page, '01-视频规格入门.html');

      // 连发 3 条（不发送），最后一条入队完成后立即关窗——不给"等落盘"的时间
      await enqueueQuestion(page, frame, '成片做 6-8 秒、720p', '退出落盘-1');
      await enqueueQuestion(page, frame, 'Cycles 低采样', '退出落盘-2');
      await enqueueQuestion(page, frame, '成片做 6-8 秒、720p', '退出落盘-3');

      const t0 = Date.now();
      await app.close();
      const closeMs = Date.now() - t0;
      // eslint-disable-next-line no-console
      console.log('[QA] close() 耗时(ms) =', closeMs);

      // 关闭后立刻读盘：3 条必须在（before-quit 的 flushAll 已 await）
      const after = readData<QFile>(dataDir, 'questions.json');
      expect(after.questions).toHaveLength(3);
      expect(after.questions.map((q) => q.question).sort()).toEqual(['退出落盘-1', '退出落盘-2', '退出落盘-3'].sort());
      expect(after.questions.every((q) => q.status === 'queued')).toBe(true);
      expect(new Set(after.questions.map((q) => q.seq)).size).toBe(3);
      expect(after.nextSeq).toBeGreaterThan(3);

      // 关闭不应被拖慢到不可接受（实现里 2s 上限兜底 + 实际 ~150ms 落盘）
      expect(closeMs).toBeLessThan(6000);

      // 重启：界面 3 条一致、无重复、顺序按 seq
      const second = await launchApp({ dataDir });
      app = second.app;
      page = second.page;
      await page.waitForLoadState('domcontentloaded');
      await page.locator('[data-testid="doc-item"]').first().waitFor({ timeout: 15_000 });
      await expect(page.locator('[data-testid^="queue-item-"][data-question-id]')).toHaveCount(3);
      const texts = await page.locator('[data-testid="queue-item-question"]').allTextContents();
      expect(texts).toEqual(['退出落盘-1', '退出落盘-2', '退出落盘-3']);
      const idx = await page.locator('.qi-index').allTextContents();
      expect(idx).toEqual(['#1', '#2', '#3']);
      await expect(page.locator('[data-testid="queue-item-status"][data-status="queued"]')).toHaveCount(3);

      // 第二次关闭也正常（可重入，不卡住）
      const t1 = Date.now();
      await app.close();
      const closeMs2 = Date.now() - t1;
      // eslint-disable-next-line no-console
      console.log('[QA] 第二次 close() 耗时(ms) =', closeMs2);
      expect(closeMs2).toBeLessThan(6000);
    } finally {
      try {
        await app.close();
      } catch {
        // 已关闭
      }
      safeRm(dataDir);
      safeRm(libDir);
    }
  });

  test('无文档/仅设置变更时关闭：settings.json 落盘且退出不卡住', async () => {
    const dataDir = makeTmpDir('xueban-qa-exit2-');
    const libDir = makeFixtureLibrary();
    seedData({ dataDir, libraryDir: libDir, customTemplate: mockTemplate('--delay 20 --chunks 1'), timeoutSec: 30 });
    const { app, page } = await launchApp({ dataDir });
    try {
      await page.locator('[data-testid="doc-item"]').first().waitFor({ timeout: 10_000 });
      await page.getByTestId('settings-open').click();
      await expect(page.getByTestId('settings-modal')).toBeVisible();
      const timeout = page.getByTestId('timeout-input');
      await timeout.fill('77');
      await timeout.blur();
      // 不等待落盘，直接关窗
      const t0 = Date.now();
      await app.close();
      const closeMs = Date.now() - t0;
      // eslint-disable-next-line no-console
      console.log('[QA] close() 耗时(ms) =', closeMs);
      const settings = JSON.parse(fs.readFileSync(path.join(dataDir, 'settings.json'), 'utf8')) as {
        settings: { timeoutSec: number };
      };
      expect(settings.settings.timeoutSec).toBe(77);
      expect(closeMs).toBeLessThan(6000);
    } finally {
      try {
        await app.close();
      } catch {
        // 已关闭
      }
      safeRm(dataDir);
      safeRm(libDir);
    }
  });
});
