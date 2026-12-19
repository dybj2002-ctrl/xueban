import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import {
  countLogLines,
  enqueueQuestion,
  hashTree,
  launchApp,
  makeFixtureLibrary,
  makeTmpDir,
  openDoc,
  seedData,
} from '../e2e/helpers';
import { mockTemplate, readData, safeRm } from './qaHelpers';

interface QFile {
  questions: Array<{ id: string; question: string; status: string; seq: number; docKey: string; relPath: string }>;
}
interface AFile {
  annotations: Array<{ id: string; questionId: string; form: string; number: number; docKey: string; stale?: boolean }>;
}

async function qIdByText(dataDir: string, text: string): Promise<string> {
  // 主进程落盘是异步的：轮询等待，避免抢读导致偶发失败
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    try {
      const hit = readData<QFile>(dataDir, 'questions.json').questions.find((q) => q.question === text);
      if (hit) return hit.id;
    } catch {
      // 文件可能正被原子替换
    }
    await new Promise((r) => setTimeout(r, 80));
  }
  throw new Error(`未找到问题：${text}`);
}


/** 轮询 annotations.json，直到 (questionId, form, number) 三元组等于期望（避免抢读异步写入） */
async function expectAnns(dataDir: string, want: Array<[string, string, number]>): Promise<void> {
  const sorted = [...want].sort((a, b) => String(a[0] + a[1]).localeCompare(String(b[0] + b[1])));
  await expect
    .poll(
      () => {
        try {
          return readData<AFile>(dataDir, 'annotations.json')
            .annotations.map((a) => [a.questionId, a.form, a.number] as [string, string, number])
            .sort((a, b) => String(a[0] + a[1]).localeCompare(String(b[0] + b[1])));
        } catch {
          // 首次写盘前文件还不存在 → 视为空
          return [] as Array<[string, string, number]>;
        }
      },
      { timeout: 10_000 },
    )
    .toEqual(sorted);
}

test.describe('QA · 回填矩阵与跨文档', () => {
  test('多回答混合回填：脚注/文末/侧边互斥迁移、编号顺序、删一条不迁移', async () => {
    const dataDir = makeTmpDir('xueban-qa-mix-data-');
    const libDir = makeFixtureLibrary();
    const logFile = path.join(dataDir, 'mock.log').replace(/\\/g, '/');
    seedData({
      dataDir,
      libraryDir: libDir,
      customTemplate: mockTemplate(`--delay 60 --chunks 2 --log "${logFile}"`),
      timeoutSec: 10,
    });
    const beforeHash = hashTree(libDir);
    const { app, page } = await launchApp({ dataDir });
    try {
      await page.locator('[data-testid="doc-item"]').first().waitFor({ timeout: 10_000 });
      const { frame } = await openDoc(page, '01-视频规格入门.html');

      await enqueueQuestion(page, frame, '成片做 6-8 秒、720p', 'Q1：720p 在低采样下够用吗？');
      await enqueueQuestion(page, frame, 'Cycles 低采样', 'Q2：Cycles 低采样是什么意思？');
      await expect(page.locator('[data-testid^="queue-item-"][data-question-id]')).toHaveCount(2);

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
      expect(countLogLines(logFile)).toBe(2);

      const q1 = await qIdByText(dataDir, 'Q1：720p 在低采样下够用吗？');
      const q2 = await qIdByText(dataDir, 'Q2：Cycles 低采样是什么意思？');
      const fn1 = page.locator(`[data-testid="answer-apply-footnote-${q1}"]`);
      const ref1 = page.locator(`[data-testid="answer-apply-reference-${q1}"]`);
      const mg1 = page.locator(`[data-testid="answer-apply-margin-${q1}"]`);
      const fn2 = page.locator(`[data-testid="answer-apply-footnote-${q2}"]`);
      const ref2 = page.locator(`[data-testid="answer-apply-reference-${q2}"]`);

      // ---- 步骤 1：Q1 → 脚注，Q2 → 文末参考（两条同时存在、形式不同）----
      await fn1.click();
      await expect(page.getByTestId('footnote-marker-1')).toHaveCount(1, { timeout: 8000 });
      await expect(page.getByTestId('reference-section')).toHaveCount(0);

      await ref2.click();
      await expect(page.getByTestId('reference-section')).toBeVisible();
      await expect(page.locator('[data-testid^="reference-item-"][data-ann-id]')).toHaveCount(1);
      await expect(page.getByTestId('reference-item-2')).toHaveCount(1);
      await expect(page.getByTestId('reference-quote-2')).toContainText('Cycles 低采样');
      // 互斥：Q1 仍是脚注，未被 Q2 的参考「带走」；Q2 不产生脚注上标
      await expect(page.getByTestId('footnote-marker-1')).toHaveCount(1);
      await expect(page.getByTestId('footnote-marker-2')).toHaveCount(0);
      await expect(page.locator('[data-testid^="answer-apply-footnote-"]').nth(1)).toHaveAttribute('data-active', '0');
      await expect(ref2).toHaveAttribute('data-active', '1');

      // 右栏「批注」只放 margin，不应出现这两条
      await page.getByTestId('tab-annotation').click();
      await expect(page.locator('[data-testid^="annotation-card-"][data-ann-id]')).toHaveCount(0);
      await page.getByTestId('tab-queue').click();

      // 落盘校验（不看 UI，直接看数据；轮询等待异步落盘）
      await expectAnns(dataDir, [
        [q1, 'footnote', 1],
        [q2, 'reference', 2],
      ]);

      // ---- 步骤 2：Q1 迁移到侧边批注；Q2 的参考条目不受影响 ----
      await mg1.click();
      await expect(page.getByTestId('footnote-marker-1')).toHaveCount(0);
      await expect(page.getByTestId('reference-item-2')).toHaveCount(1);
      await expect(page.locator('[data-testid^="toast"]').filter({ hasText: /已改为侧边批注/ }).first()).toBeVisible({
        timeout: 5000,
      });
      await page.getByTestId('tab-annotation').click();
      await expect(page.locator('[data-testid^="annotation-card-"][data-ann-id]')).toHaveCount(1);
      await expect(page.locator('[data-testid^="annotation-card-"][data-ann-id]').first()).toContainText('Q1：720p');
      await page.getByTestId('tab-queue').click();

      // ---- 步骤 3：Q1 迁回脚注，编号不变（仍为 1）；侧栏卡片消失 ----
      await fn1.click();
      await expect(page.getByTestId('footnote-marker-1')).toHaveCount(1);
      await expect(page.getByTestId('footnote-marker-2')).toHaveCount(0);
      await page.getByTestId('tab-annotation').click();
      await expect(page.locator('[data-testid^="annotation-card-"][data-ann-id]')).toHaveCount(0);
      await page.getByTestId('tab-queue').click();
      await expect(page.getByTestId('reference-item-2')).toHaveCount(1);
      await expectAnns(dataDir, [
        [q1, 'footnote', 1],
        [q2, 'reference', 2],
      ]);

      // ---- 步骤 4：移除 Q2 的文末条目 → Q1 的脚注不迁移、编号不变 ----
      await page.getByTestId('reference-item-remove-2').click();
      await expect(page.getByTestId('reference-section')).toHaveCount(0);
      await expect(page.getByTestId('footnote-marker-1')).toHaveCount(1);
      await expect(page.getByTestId('footnote-marker-2')).toHaveCount(0);
      await expectAnns(dataDir, [[q1, 'footnote', 1]]);
      await expect(ref2).toHaveAttribute('data-active', '0');

      // ---- 步骤 5：重复点同一形式 = 幂等不叠加；再点 = 移除 ----
      await fn1.click();
      await expect(page.getByTestId('footnote-marker-1')).toHaveCount(0);
      await fn1.click();
      // 移除后重新添加 = 新批注；序号单调自增不回收（本用例已用到 1、2，故新序号为 3）
      await expect
        .poll(
          () => {
            try {
              return readData<AFile>(dataDir, 'annotations.json').annotations[0]?.number ?? 0;
            } catch {
              return 0;
            }
          },
          { timeout: 8000 },
        )
        .toBe(3);
      await expect(page.locator('[data-testid^="footnote-marker-"]')).toHaveCount(1, { timeout: 8000 });
      await expect(page.getByTestId('footnote-marker-3')).toHaveCount(1);
      await expect(page.getByTestId('footnote-marker-1')).toHaveCount(0);
      await expect(page.getByTestId('footnote-marker-2')).toHaveCount(0);

      // 全程原文件未被改写
      expect(hashTree(libDir)).toBe(beforeHash);
    } finally {
      await app.close();
      safeRm(dataDir);
      safeRm(libDir);
    }
  });

  test('跨文档回填（修复后新行为）：toast 标明目标文档 + 「查看」回跳定位，且不自动跳转', async () => {
    const dataDir = makeTmpDir('xueban-qa-cross-data-');
    const libDir = makeFixtureLibrary();
    seedData({
      dataDir,
      libraryDir: libDir,
      customTemplate: mockTemplate('--delay 50 --chunks 2'),
      timeoutSec: 10,
    });
    const { app, page } = await launchApp({ dataDir });
    try {
      await page.locator('[data-testid="doc-item"]').first().waitFor({ timeout: 10_000 });
      const { frame } = await openDoc(page, '01-视频规格入门.html');
      await enqueueQuestion(page, frame, '成片做 6-8 秒、720p', '跨文档回填问题');
      await page.getByTestId('queue-send-all').click();
      await expect
        .poll(async () => page.locator('[data-testid^="answer-status-"]').first().getAttribute('data-status'), { timeout: 20_000 })
        .toBe('done');

      // 切到另一篇文档（MD）
      await openDoc(page, '02-渲染管线笔记.md');
      await expect(page.getByTestId('doc-path-label')).toContainText('02-渲染管线笔记.md');

      const qid = await qIdByText(dataDir, '跨文档回填问题');
      // 回答卡片标明来源文档
      await expect(page.getByTestId('queue-item-source')).toContainText('01-视频规格入门.html');

      // 在 B 文档上，对 A 文档的回答点「添加到脚注」
      await page.locator(`[data-testid="answer-apply-footnote-${qid}"]`).click();
      await expect(page.locator(`[data-testid="answer-apply-footnote-${qid}"]`)).toHaveAttribute('data-active', '1');

      // —— 先校验 toast（带 action 的 toast 只停留约 5s，必须最先断言）——
      const toast = page.locator('[data-testid="toast"]').filter({ hasText: '01-视频规格入门.html' });
      await expect(toast).toBeVisible({ timeout: 4000 });
      await expect(toast).toContainText('已添加到《01-视频规格入门.html》的脚注');
      const action = toast.getByTestId('toast-action');
      await expect(action).toBeVisible();
      await expect(action).toHaveText('查看');

      // —— 不自动跳转：当前仍是 B 文档，且当前页无上标 ——
      await expect(page.getByTestId('doc-path-label')).toContainText('02-渲染管线笔记.md');
      await expect(page.locator('[data-testid^="footnote-marker-"]')).toHaveCount(0);
      await expect(page.getByTestId('reference-section')).toHaveCount(0);

      // —— 点「查看」：打开 A 文档并定位到脚注 ——
      await action.click();
      await expect(page.getByTestId('doc-path-label')).toContainText('01-视频规格入门.html', { timeout: 15_000 });
      await expect(page.getByTestId('footnote-marker-1')).toHaveCount(1, { timeout: 15_000 });

      // —— 落盘校验：数据确实写到了 A 文档（轮询，避免抢读异步写入）——
      await expectAnns(dataDir, [[qid, 'footnote', 1]]);
      const ann = readData<AFile>(dataDir, 'annotations.json').annotations[0];
      const qDoc = readData<QFile>(dataDir, 'questions.json').questions.find((x) => x.id === qid)!;
      expect(ann.docKey).toBe(qDoc.docKey);
      expect(qDoc.relPath).toBe('01-视频规格入门.html');

      // 定位时闪烁高亮确实注册（xb-flash 曾出现）
      const flashSeen = await page
        .frames()
        .find((f) => f.url().startsWith('blob:'))!
        .evaluate(() => {
          const css = (window as unknown as { CSS?: { highlights?: Map<string, unknown> } }).CSS;
          return !!css?.highlights?.has('xb-flash');
        })
        .catch(() => false);
      // 闪烁 1.5s 可能已结束，仅作记录不强制
      // eslint-disable-next-line no-console
      console.log('[QA] flash highlight visible right after 查看 =', flashSeen);
    } finally {
      await app.close();
      safeRm(dataDir);
      safeRm(libDir);
    }
  });

  test('跨文档多形式切换：toast 文案随形式变化且同文案去重（≤3 条、不叠爆）', async () => {
    const dataDir = makeTmpDir('xueban-qa-cross2-data-');
    const libDir = makeFixtureLibrary();
    seedData({ dataDir, libraryDir: libDir, customTemplate: mockTemplate('--delay 40 --chunks 1'), timeoutSec: 10 });
    const { app, page } = await launchApp({ dataDir });
    try {
      await page.locator('[data-testid="doc-item"]').first().waitFor({ timeout: 10_000 });
      const { frame } = await openDoc(page, '01-视频规格入门.html');
      await enqueueQuestion(page, frame, '成片做 6-8 秒、720p', '跨文档多形式问题');
      await page.getByTestId('queue-send-all').click();
      await expect
        .poll(async () => page.locator('[data-testid^="answer-status-"]').first().getAttribute('data-status'), { timeout: 20_000 })
        .toBe('done');
      await openDoc(page, '02-渲染管线笔记.md');
      const qid = await qIdByText(dataDir, '跨文档多形式问题');

      // 脚注 → 文末参考 → 侧边批注，连续三次迁移
      await page.locator(`[data-testid="answer-apply-footnote-${qid}"]`).click();
      await expect(page.locator('[data-testid="toast"]').filter({ hasText: '已添加到《01-视频规格入门.html》的脚注' })).toBeVisible({
        timeout: 5000,
      });
      await page.locator(`[data-testid="answer-apply-reference-${qid}"]`).click();
      await expect(page.locator('[data-testid="toast"]').filter({ hasText: '已改为《01-视频规格入门.html》的文末参考' })).toBeVisible({
        timeout: 5000,
      });
      await page.locator(`[data-testid="answer-apply-margin-${qid}"]`).click();
      await expect(page.locator('[data-testid="toast"]').filter({ hasText: '已改为《01-视频规格入门.html》的侧边批注' })).toBeVisible({
        timeout: 5000,
      });

      // 同时存在的 toast 数 ≤ 3，且文案不重复（同文案复用同一 id）
      const texts = await page.locator('[data-testid="toast"] .toast-msg').allTextContents();
      expect(texts.length).toBeLessThanOrEqual(3);
      expect(new Set(texts).size).toBe(texts.length);
      // eslint-disable-next-line no-console
      console.log('[QA] cross-doc toasts =', JSON.stringify(texts));

      // 只保留最后一次：annotations.json 只 1 条且 form=margin
      await expectAnns(dataDir, [[qid, 'margin', 1]]);
      const anns = readData<AFile>(dataDir, 'annotations.json').annotations;

      // 侧边批注「查看」→ 打开 A 文档 + 切到批注 Tab + 卡片闪烁
      const action = page.locator('[data-testid="toast"]').filter({ hasText: '侧边批注' }).getByTestId('toast-action');
      await action.click();
      await expect(page.getByTestId('doc-path-label')).toContainText('01-视频规格入门.html', { timeout: 10_000 });
      await expect(page.getByTestId('annotation-card-' + anns[0].id)).toBeVisible({ timeout: 8000 });
      await expect(page.locator(`[data-testid="annotation-card-${anns[0].id}"]`)).toHaveClass(/flash/, { timeout: 3000 });
    } finally {
      await app.close();
      safeRm(dataDir);
      safeRm(libDir);
    }
  });

  test('同文档回填保持简洁文案（不含书名号文档名、无「查看」按钮）', async () => {
    const dataDir = makeTmpDir('xueban-qa-samedoc-data-');
    const libDir = makeFixtureLibrary();
    seedData({ dataDir, libraryDir: libDir, customTemplate: mockTemplate('--delay 40 --chunks 1'), timeoutSec: 10 });
    const { app, page } = await launchApp({ dataDir });
    try {
      await page.locator('[data-testid="doc-item"]').first().waitFor({ timeout: 10_000 });
      const { frame } = await openDoc(page, '01-视频规格入门.html');
      await enqueueQuestion(page, frame, '成片做 6-8 秒、720p', '同文档回填问题');
      await page.getByTestId('queue-send-all').click();
      await expect
        .poll(async () => page.locator('[data-testid^="answer-status-"]').first().getAttribute('data-status'), { timeout: 20_000 })
        .toBe('done');
      const qid = await qIdByText(dataDir, '同文档回填问题');
      await page.locator(`[data-testid="answer-apply-footnote-${qid}"]`).click();
      const toast = page.locator('[data-testid="toast"]').filter({ hasText: '已添加脚注' });
      await expect(toast).toBeVisible({ timeout: 5000 });
      await expect(toast).not.toContainText('《');
      await expect(toast.getByTestId('toast-action')).toHaveCount(0);
    } finally {
      await app.close();
      safeRm(dataDir);
      safeRm(libDir);
    }
  });

  test('双文档队列：重启后顺序/来源/状态恢复且不重复', async () => {
    const dataDir = makeTmpDir('xueban-qa-queue-data-');
    const libDir = makeFixtureLibrary();
    seedData({ dataDir, libraryDir: libDir, customTemplate: mockTemplate('--delay 40 --chunks 1'), timeoutSec: 10 });
    let { app, page } = await launchApp({ dataDir });
    try {
      await page.locator('[data-testid="doc-item"]').first().waitFor({ timeout: 10_000 });
      const d1 = await openDoc(page, '01-视频规格入门.html');
      await enqueueQuestion(page, d1.frame, '成片做 6-8 秒、720p', 'A-1 问题');
      await enqueueQuestion(page, d1.frame, 'Cycles 低采样', 'A-2 问题');
      const d2 = await openDoc(page, '02-渲染管线笔记.md');
      await enqueueQuestion(page, d2.frame, '降噪', 'B-1 问题');
      await expect(page.locator('[data-testid^="queue-item-"][data-question-id]')).toHaveCount(3);
      // 退出前确认 3 条已落盘（主进程写盘是异步的；before-quit 的 flushAll 未被 await，
      // 详见 QA 报告 P3-1：退出瞬间的最后一次写入有极小概率丢失）
      await expect
        .poll(
          () => {
            try {
              return readData<QFile>(dataDir, 'questions.json').questions.length;
            } catch {
              return 0;
            }
          },
          { timeout: 15_000 },
        )
        .toBe(3);

      await app.close();
      const second = await launchApp({ dataDir });
      app = second.app;
      page = second.page;
      await page.waitForLoadState('domcontentloaded');
      await page.locator('[data-testid="doc-item"]').first().waitFor({ timeout: 10_000 });

      // 3 条都在、都是待发送、序号 1..3 连续、来源正确
      await expect(page.locator('[data-testid^="queue-item-"][data-question-id]')).toHaveCount(3);
      await expect(page.locator('[data-testid="queue-item-status"][data-status="queued"]')).toHaveCount(3);
      const texts = await page.locator('[data-testid="queue-item-question"]').allTextContents();
      expect(texts).toEqual(['A-1 问题', 'A-2 问题', 'B-1 问题']);
      const sources = await page.locator('[data-testid="queue-item-source"]').allTextContents();
      expect(sources[0]).toContain('01-视频规格入门.html');
      expect(sources[1]).toContain('01-视频规格入门.html');
      expect(sources[2]).toContain('02-渲染管线笔记.md');
      const idx = await page.locator('.qi-index').allTextContents();
      expect(idx).toEqual(['#1', '#2', '#3']);
      // 落盘文件里也没有重复条目
      const qf = readData<QFile>(dataDir, 'questions.json');
      expect(qf.questions).toHaveLength(3);
      expect(new Set(qf.questions.map((q) => q.seq)).size).toBe(3);
    } finally {
      await app.close();
      safeRm(dataDir);
      safeRm(libDir);
    }
  });
});
