import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import {
  enqueueQuestion,
  launchApp,
  makeFixtureLibrary,
  makeTmpDir,
  mockTemplate,
  openDoc,
  seedData,
} from './helpers';

/**
 * 跨文档回填「去向反馈」、toast 位置/数量策略、侧边批注标记交互（P2-2 / P2-3 / P2-4 回归）
 */
test('跨文档回填 toast 带目标文档与「查看」动作；toast 不遮右栏；批注徽标点击切换批注 Tab 并高亮卡片', async () => {
  const dataDir = makeTmpDir('xueban-cross-data-');
  const libDir = makeFixtureLibrary();
  seedData({ dataDir, libraryDir: libDir, customTemplate: mockTemplate('--delay 20 --chunks 1'), timeoutSec: 10 });
  const { app, page } = await launchApp({ dataDir });
  try {
    await page.locator('[data-testid="doc-item"]').first().waitFor({ timeout: 10_000 });
    const a = await openDoc(page, '01-视频规格入门.html');
    await enqueueQuestion(page, a.frame, '成片做 6-8 秒、720p', '跨文档反馈问题');
    await page.getByTestId('queue-send-all').click();
    await expect
      .poll(async () => page.locator('[data-testid^="answer-status-"]').first().getAttribute('data-status'), { timeout: 20_000 })
      .toBe('done');

    const qid = (
      JSON.parse(fs.readFileSync(path.join(dataDir, 'questions.json'), 'utf8')) as {
        questions: Array<{ id: string; question: string }>;
      }
    ).questions.find((q) => q.question === '跨文档反馈问题')!.id;

    // 切到 B 文档：在此对 A 的回答连续切换三种回填形式
    const b = await openDoc(page, '02-渲染管线笔记.md');
    void b;

    const toastOf = (text: string) => page.locator('[data-testid="toast"]').filter({ hasText: text }).first();

    // ① 新添加脚注（跨文档）
    await page.locator(`[data-testid="answer-apply-footnote-${qid}"]`).click();
    await expect(toastOf('已添加到《01-视频规格入门.html》的脚注')).toBeVisible();
    await expect(toastOf('已添加到《01-视频规格入门.html》的脚注').getByTestId('toast-action')).toHaveText('查看');
    // 不打断当前阅读：仍停留在 B
    await expect(page.getByTestId('doc-path-label')).toContainText('02-渲染管线笔记.md');

    // ② 迁移为文末参考（跨文档）
    await page.locator(`[data-testid="answer-apply-reference-${qid}"]`).click();
    await expect(toastOf('已改为《01-视频规格入门.html》的文末参考')).toBeVisible();

    // ③ 迁移为侧边批注（跨文档）；同时验证 toast 最多 3 条、且不覆盖右栏
    await page.locator(`[data-testid="answer-apply-margin-${qid}"]`).click();
    const marginToast = toastOf('已改为《01-视频规格入门.html》的侧边批注');
    await expect(marginToast).toBeVisible();
    await expect(page.locator('[data-testid="toast"]')).toHaveCount(3);
    const boxes = await page.evaluate(() => {
      const toastsEl = document.querySelector('[data-testid="toasts"]') as HTMLElement | null;
      const rp = document.querySelector('[data-testid="right-panel"]') as HTMLElement | null;
      const tr = toastsEl?.getBoundingClientRect();
      const rr = rp?.getBoundingClientRect();
      const vw = window.innerWidth;
      return {
        toastLeft: tr?.left ?? -1,
        toastRight: tr?.right ?? -1,
        toastTop: tr?.top ?? -1,
        toastBottom: tr?.bottom ?? -1,
        rpLeft: rr?.left ?? -1,
        vw,
        vh: window.innerHeight,
      };
    });
    // 底部居中于阅读区：完全位于右栏左侧、在视口内
    expect(boxes.toastRight).toBeLessThanOrEqual(boxes.rpLeft + 1);
    expect(boxes.toastLeft).toBeGreaterThanOrEqual(0);
    expect(boxes.toastBottom).toBeLessThanOrEqual(boxes.vh);
    expect(boxes.toastTop).toBeGreaterThan(0);

    // 点「查看」（侧边批注）→ 打开 A 文档 + 切到批注 Tab + 卡片高亮 + 批注徽标可见
    await marginToast.getByTestId('toast-action').click();
    await expect(page.getByTestId('doc-path-label')).toContainText('01-视频规格入门.html');
    await expect(page.getByTestId('tab-annotation')).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('[data-testid^="annotation-card-"][data-ann-id]')).toHaveCount(1);
    await expect(page.locator('[data-testid^="annotation-card-"][data-ann-id]').first()).toHaveClass(/flash/);
    const marker = page.getByTestId('margin-marker-1');
    await expect(marker).toBeVisible({ timeout: 8000 });
    await expect(marker).toHaveAttribute('title', '查看批注');
    await expect(marker).toContainText('1');
    const mBox = await marker.boundingBox();
    expect(mBox?.width ?? 0).toBeGreaterThanOrEqual(20);
    expect(mBox?.height ?? 0).toBeGreaterThanOrEqual(20);

    // 点击原文批注徽标：从队列 Tab 切回批注 Tab 并高亮卡片
    await page.getByTestId('tab-queue').click();
    await expect(page.getByTestId('annotation-tab')).toHaveCount(0);
    await marker.click();
    await expect(page.getByTestId('tab-annotation')).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('[data-testid^="annotation-card-"][data-ann-id]').first()).toHaveClass(/flash/, {
      timeout: 4000,
    });

    // 切到 B 后再改为文末参考（跨文档）→ toast 带目标文档 +「查看」→ 打开 A 并定位文末条目
    await openDoc(page, '02-渲染管线笔记.md');
    await page.getByTestId('tab-queue').click();
    await page.locator(`[data-testid="answer-apply-reference-${qid}"]`).click();
    const refToast = toastOf('已改为《01-视频规格入门.html》的文末参考');
    await expect(refToast).toBeVisible();
    await refToast.getByTestId('toast-action').click();
    await expect(page.getByTestId('doc-path-label')).toContainText('01-视频规格入门.html');
    await expect(page.getByTestId('reference-section')).toBeVisible({ timeout: 8000 });
    await expect(page.getByTestId('reference-item-1')).toContainText('跨文档反馈问题');
    await expect(page.getByTestId('reference-item-1')).toHaveClass(/flash/);
    await expect(page.getByTestId('reference-answer-1')).toBeVisible();

    // 同文档切换形式：文案简洁（不含文档名、无「查看」动作）
    await page.locator(`[data-testid="answer-apply-footnote-${qid}"]`).click();
    const simpleToast = toastOf('已改为脚注');
    await expect(simpleToast).toBeVisible();
    await expect(simpleToast.getByTestId('toast-action')).toHaveCount(0);
    await expect(page.getByTestId('footnote-marker-1')).toHaveCount(1, { timeout: 5000 });
  } finally {
    await app.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
    fs.rmSync(libDir, { recursive: true, force: true });
  }
});
