import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, enqueueQuestion, launchApp, makeFixtureLibrary, makeTmpDir, openDoc, seedData } from '../e2e/helpers';
import { mockTemplate, readData, safeRm } from './qaHelpers';

const SHOT_DIR = path.join(ROOT, 'docs', 'qa-screenshots');
fs.mkdirSync(SHOT_DIR, { recursive: true });

async function shot(page: import('@playwright/test').Page, name: string): Promise<void> {
  await page.screenshot({ path: path.join(SHOT_DIR, `${name}.png`), fullPage: false });
}

interface QFile {
  questions: Array<{ id: string; question: string }>;
}

test.describe('QA · 第 2 轮回归截图', () => {
  test('修复后浅色/深色/表格/浮层/跨文档 toast/3 条 toast/徽标/窄窗/折叠', async () => {
    const dataDir = makeTmpDir('xueban-qa-visual2-');
    const libDir = makeFixtureLibrary();
    seedData({ dataDir, libraryDir: libDir, customTemplate: mockTemplate('--delay 40 --chunks 2'), timeoutSec: 15 });
    const { app, page } = await launchApp({ dataDir });
    try {
      await page.locator('[data-testid="doc-item"]').first().waitFor({ timeout: 10_000 });
      const { frame } = await openDoc(page, '01-视频规格入门.html');
      await enqueueQuestion(page, frame, '成片做 6-8 秒、720p', '720p 在低采样下够用吗？');
      await enqueueQuestion(page, frame, 'Cycles 低采样', 'Cycles 低采样是什么意思？');
      const qf = readData<QFile>(dataDir, 'questions.json');
      const q1 = qf.questions.find((q) => q.question.includes('720p'))!.id;
      const q2 = qf.questions.find((q) => q.question.includes('Cycles'))!.id;
      await page.getByTestId('queue-send-all').click();
      await expect
        .poll(
          async () =>
            page
              .locator('[data-testid^="answer-status-"][data-status]')
              .evaluateAll((els) => els.map((e) => e.getAttribute('data-status')).filter((s) => s === 'done').length),
          { timeout: 25_000 },
        )
        .toBe(2);

      // q1 → 侧边批注（新 22px 徽标）；q2 → 脚注
      await page.locator(`[data-testid="answer-apply-margin-${q1}"]`).click();
      await expect(page.getByTestId('margin-marker-1')).toHaveCount(1, { timeout: 15_000 });
      await page.locator(`[data-testid="answer-apply-footnote-${q2}"]`).click();
      await expect(page.getByTestId('footnote-marker-2')).toHaveCount(1, { timeout: 15_000 });
      await page.mouse.move(5, 5);
      await page.waitForTimeout(2600); // 等 toast 自动消失
      await shot(page, 'qa2-02-light-main');

      // 脚注浮层（浅色）
      await page.getByTestId('footnote-marker-2').click();
      await expect(page.getByTestId('footnote-popover')).toBeVisible();
      await page.waitForTimeout(200);
      await shot(page, 'qa2-03-footnote-popover-light');
      await page.keyboard.press('Escape');

      // 深色：首页 + 表格区 + 浮层
      await page.getByTestId('theme-toggle').click();
      await expect.poll(async () => page.evaluate(() => document.documentElement.dataset.theme)).toBe('dark');
      await page.waitForTimeout(400);
      await shot(page, 'qa2-05-dark-main');
      await page.getByTestId('footnote-marker-2').click();
      await expect(page.getByTestId('footnote-popover')).toBeVisible();
      await page.waitForTimeout(200);
      await shot(page, 'qa2-06-dark-popover');
      await page.keyboard.press('Escape');
      await page.evaluate(() => {
        const el = document.querySelector('[data-testid="reader-scroll"]') as HTMLElement | null;
        if (el) el.scrollTop = el.scrollHeight;
      });
      await page.waitForTimeout(500);
      await shot(page, 'qa2-07-dark-table');
      await page.evaluate(() => {
        const el = document.querySelector('[data-testid="reader-scroll"]') as HTMLElement | null;
        if (el) el.scrollTop = 0;
      });
      await page.getByTestId('theme-toggle').click();
      await expect.poll(async () => page.evaluate(() => document.documentElement.dataset.theme)).toBe('light');
      await page.waitForTimeout(300);

      // 跨文档 toast（当前在 MD 文档，对 doc01 的回答操作）
      await openDoc(page, '02-渲染管线笔记.md');
      await page.locator(`[data-testid="answer-apply-footnote-${q1}"]`).click();
      const toast = page.locator('[data-testid="toast"]').filter({ hasText: '01-视频规格入门.html' });
      await expect(toast).toBeVisible({ timeout: 15_000 });
      await page.waitForTimeout(150);
      await shot(page, 'qa2-08-crossdoc-toast');

      // 3 条 toast 同屏（验证不遮右栏）
      await page.locator(`[data-testid="answer-apply-reference-${q1}"]`).click();
      await page.locator(`[data-testid="answer-copy-${q1}"]`).click();
      await expect(page.locator('[data-testid="toast"]')).toHaveCount(3, { timeout: 15_000 });
      await page.waitForTimeout(150);
      await shot(page, 'qa2-09-three-toasts');

      // 把 q1 迁回侧边批注，再回 doc01 看徽标（浅色）
      await page.locator(`[data-testid="answer-apply-margin-${q1}"]`).click();
      await expect
        .poll(async () => readData<{ annotations: Array<{ form: string }> }>(dataDir, 'annotations.json').annotations.some((a) => a.form === 'margin'), { timeout: 15_000 })
        .toBe(true);
      await openDoc(page, '01-视频规格入门.html');
      await expect(page.getByTestId('margin-marker-1')).toHaveCount(1, { timeout: 15_000 });
      await page.waitForTimeout(2600);
      await shot(page, 'qa2-04-margin-badge-light');

      // 徽标深色
      await page.getByTestId('theme-toggle').click();
      await expect.poll(async () => page.evaluate(() => document.documentElement.dataset.theme)).toBe('dark');
      await page.waitForTimeout(400);
      await shot(page, 'qa2-10-margin-badge-dark');
      await page.getByTestId('theme-toggle').click();
      await expect.poll(async () => page.evaluate(() => document.documentElement.dataset.theme)).toBe('light');
      await page.waitForTimeout(300);

      // 窄窗口
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1080, 720));
      await page.waitForTimeout(700);
      await shot(page, 'qa2-11-narrow-window');
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1440, 920));
      await page.waitForTimeout(500);

      // 右栏折叠
      await page.getByTestId('panel-toggle-right').click();
      await expect(page.getByTestId('right-panel')).toHaveCount(0);
      await page.waitForTimeout(300);
      await shot(page, 'qa2-12-right-collapsed');
      await page.getByTestId('panel-toggle-right').click();
    } finally {
      await app.close();
      safeRm(dataDir);
      safeRm(libDir);
    }
  });
});
