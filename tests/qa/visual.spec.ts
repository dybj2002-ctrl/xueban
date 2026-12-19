import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from '../e2e/helpers';
import { enqueueQuestion, launchApp, makeFixtureLibrary, makeTmpDir, openDoc, seedData } from '../e2e/helpers';
import { mockTemplate, readData, safeRm } from './qaHelpers';

const SHOT_DIR = path.join(ROOT, 'docs', 'qa-screenshots');
fs.mkdirSync(SHOT_DIR, { recursive: true });

async function shot(page: import('@playwright/test').Page, name: string): Promise<void> {
  await page.screenshot({ path: path.join(SHOT_DIR, `${name}.png`), fullPage: false });
}

interface QFile {
  questions: Array<{ id: string; question: string }>;
}

test.describe('QA · 视觉走查截图', () => {
  test('浅色/深色/窄窗口/折叠右栏/脚注浮层/文末参考/批注栏/设置弹窗', async () => {
    const dataDir = makeTmpDir('xueban-qa-visual-data-');
    const libDir = makeFixtureLibrary();
    seedData({ dataDir, libraryDir: libDir, customTemplate: mockTemplate('--delay 40 --chunks 2'), timeoutSec: 15 });
    const { app, page } = await launchApp({ dataDir });
    try {
      await page.locator('[data-testid="doc-item"]').first().waitFor({ timeout: 10_000 });
      const { frame } = await openDoc(page, '01-视频规格入门.html');
      await expect(page.locator('#xb-doc-root')).toBeTruthy();

      // 准备 3 条问答：脚注 / 文末参考 / 侧边批注 各一
      await enqueueQuestion(page, frame, '成片做 6-8 秒、720p', '720p 在低采样下够用吗？');
      await enqueueQuestion(page, frame, 'Cycles 低采样', 'Cycles 低采样是什么意思？');
      // 等两条问题都落盘（writeJsonFile 异步）
      await expect
        .poll(
          () => {
            try {
              return readData<QFile>(dataDir, 'questions.json').questions.length;
            } catch {
              return 0;
            }
          },
          { timeout: 10_000 },
        )
        .toBe(2);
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
      await page.locator(`[data-testid="answer-apply-footnote-${q1}"]`).click();
      await expect(page.getByTestId('footnote-marker-1')).toHaveCount(1, { timeout: 15_000 });
      await page.locator(`[data-testid="answer-apply-reference-${q2}"]`).click();
      await expect(page.getByTestId('reference-section')).toBeVisible();

      await page.mouse.move(5, 5);
      await page.waitForTimeout(300);
      await shot(page, '01-light-main');

      // 脚注浮层（点击钉住）
      await page.getByTestId('footnote-marker-1').click();
      await expect(page.getByTestId('footnote-popover')).toBeVisible();
      await page.waitForTimeout(200);
      await shot(page, '02-footnote-popover');
      await page.keyboard.press('Escape');
      await expect(page.getByTestId('footnote-popover')).toHaveCount(0);

      // 文末参考区（滚到底）
      await page.evaluate(() => {
        const el = document.querySelector('[data-testid="reader-scroll"]');
        if (el) el.scrollTop = el.scrollHeight;
      });
      await page.waitForTimeout(400);
      await shot(page, '03-reference-section');

      // 侧边批注（把 q1 迁到 margin）
      await page.locator(`[data-testid="answer-apply-margin-${q1}"]`).click();
      await page.getByTestId('tab-annotation').click();
      await expect(page.locator('[data-testid^="annotation-card-"][data-ann-id]').first()).toBeVisible();
      await page.evaluate(() => {
        const el = document.querySelector('[data-testid="reader-scroll"]');
        if (el) el.scrollTop = 0;
      });
      await page.waitForTimeout(300);
      await shot(page, '04-annotation-tab');
      await page.getByTestId('tab-queue').click();

      // 深色
      await page.getByTestId('theme-toggle').click();
      await expect.poll(async () => page.evaluate(() => document.documentElement.dataset.theme)).toBe('dark');
      await page.waitForTimeout(400);
      await shot(page, '05-dark-main');
      // 深色 + 脚注浮层
      await page.getByTestId('footnote-marker-2').click().catch(() => {});
      await page.waitForTimeout(300);
      await shot(page, '06-dark-popover-or-marker');
      await page.keyboard.press('Escape');
      await page.getByTestId('theme-toggle').click();
      await expect.poll(async () => page.evaluate(() => document.documentElement.dataset.theme)).toBe('light');

      // 折叠右栏
      await page.getByTestId('panel-toggle-right').click();
      await expect(page.getByTestId('right-panel')).toHaveCount(0);
      await page.waitForTimeout(300);
      await shot(page, '07-right-collapsed');
      await page.getByTestId('panel-toggle-right').click();

      // 窄窗口（最小宽 1080）
      await app.evaluate(({ BrowserWindow }) => {
        const w = BrowserWindow.getAllWindows()[0];
        w.setSize(1080, 720);
      });
      await page.waitForTimeout(600);
      await shot(page, '08-narrow-window');
      await app.evaluate(({ BrowserWindow }) => {
        const w = BrowserWindow.getAllWindows()[0];
        w.setSize(1440, 920);
      });
      await page.waitForTimeout(400);

      // 设置弹窗
      await page.getByTestId('settings-open').click();
      await expect(page.getByTestId('settings-modal')).toBeVisible();
      await page.waitForTimeout(400);
      await shot(page, '09-settings-agent');
      await page.getByTestId('settings-tab-custom').click();
      await page.waitForTimeout(200);
      await shot(page, '10-settings-custom');
      await page.getByTestId('settings-tab-data').click();
      await page.waitForTimeout(200);
      await shot(page, '11-settings-data');
      await page.getByTestId('settings-close').click();

      // MD 文档（表格/代码块/任务列表）
      await openDoc(page, '02-渲染管线笔记.md');
      await page.waitForTimeout(800);
      await shot(page, '12-markdown-doc');

      safeRm(dataDir, { recursive: true, force: true });
      safeRm(libDir, { recursive: true, force: true });
    } finally {
      await app.close();
    }
  });

  test('空态与首次隐私提示', async () => {
    const dataDir = makeTmpDir('xueban-qa-empty-data-');
    seedData({ dataDir, customTemplate: mockTemplate('--delay 20 --chunks 1'), privacyAck: false });
    const { app, page } = await launchApp({ dataDir });
    try {
      await expect(page.getByTestId('privacy-notice-modal')).toBeVisible({ timeout: 10_000 });
      await page.waitForTimeout(300);
      await shot(page, '13-privacy-notice');
      await page.getByTestId('privacy-ack').click();
      await expect(page.getByTestId('onboarding-add-library')).toBeVisible();
      await page.waitForTimeout(300);
      await shot(page, '14-empty-onboarding');
      safeRm(dataDir, { recursive: true, force: true });
    } finally {
      await app.close();
    }
  });
});
