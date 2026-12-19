import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import {
  countLogLines,
  enqueueQuestion,
  launchApp,
  makeFixtureLibrary,
  makeTmpDir,
  openDoc,
  seedData,
} from '../e2e/helpers';
import { mockTemplate, qaTemplate, readData, safeRm } from './qaHelpers';

interface QFile {
  questions: Array<{ id: string; question: string; status: string; answer?: { text: string }; error?: { kind: string } }>;
}

function qByText(dataDir: string, text: string): { id: string; status: string; answer?: { text: string } } {
  const f = readData<QFile>(dataDir, 'questions.json');
  const hit = f.questions.find((q) => q.question === text);
  if (!hit) throw new Error(`未找到问题：${text}`);
  return hit;
}

/** 轮询等待某条问题的落盘状态满足条件（避免抢读异步写入） */
async function waitQStatus(
  dataDir: string,
  text: string,
  expect: (q: { id: string; status: string; answer?: { text: string } }) => boolean,
  timeoutMs = 10_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  let last = '';
  while (Date.now() < deadline) {
    try {
      const q = qByText(dataDir, text);
      if (expect(q)) return;
      last = `status=${q.status}`;
    } catch (e) {
      last = String(e);
    }
    await new Promise((r) => setTimeout(r, 80));
  }
  throw new Error(`等待状态超时：${text}（${last}）`);
}

test.describe('QA · 流式 / 取消 / 重试', () => {
  test('AC-09 回答确实「增量」出现（多次采样长度单调递增，非结束后一次性出现）', async () => {
    const dataDir = makeTmpDir('xueban-qa-stream-data-');
    const libDir = makeFixtureLibrary();
    // 4 段 × 450ms ≈ 1.35s 的流式输出
    seedData({ dataDir, libraryDir: libDir, customTemplate: mockTemplate('--delay 450 --chunks 4'), timeoutSec: 20 });
    const { app, page } = await launchApp({ dataDir });
    try {
      await page.locator('[data-testid="doc-item"]').first().waitFor({ timeout: 10_000 });
      const { frame } = await openDoc(page, '01-视频规格入门.html');
      await enqueueQuestion(page, frame, '成片做 6-8 秒、720p', '流式增量验证');
      await waitQStatus(dataDir, '流式增量验证', () => true);
      const qid = qByText(dataDir, '流式增量验证').id;
      const box = page.locator(`[data-testid="answer-text-${qid}"]`);

      await page.getByTestId('queue-send-all').click();
      const samples: number[] = [];
      const deadline = Date.now() + 20_000;
      let finalText = '';
      while (Date.now() < deadline) {
        let len = 0;
        try {
          len = ((await box.textContent()) ?? '').length;
        } catch {
          len = 0;
        }
        if (len > 0) samples.push(len);
        const st = await page.locator(`[data-testid="answer-status-${qid}"]`).getAttribute('data-status');
        if (st === 'done') {
          finalText = (await box.textContent()) ?? '';
          break;
        }
        await page.waitForTimeout(80);
      }
      const distinct = Array.from(new Set(samples)).sort((a, b) => a - b);
      // eslint-disable-next-line no-console
      console.log('[QA] stream sample lengths =', JSON.stringify(distinct), 'final =', finalText.length);
      // 关键断言：观察到 ≥3 个不同长度，且至少 2 个是「未完成」的中间态（严格小于最终长度）→ 真的是增量而非一次性出现
      expect(distinct.length, `采样序列=${JSON.stringify(distinct)}`).toBeGreaterThanOrEqual(3);
      const intermediate = distinct.filter((n) => n < finalText.length);
      expect(intermediate.length, `中间态=${JSON.stringify(intermediate)}`).toBeGreaterThanOrEqual(2);
      expect(intermediate[0]).toBeLessThan(finalText.length / 2);
      expect(finalText).toContain('第 4/4 段');
      await waitQStatus(dataDir, '流式增量验证', (q) => q.status === 'done');
    } finally {
      await app.close();
      safeRm(dataDir);
      safeRm(libDir);
    }
  });

  test('AC-10 取消后立即停止且不落半截答案；重试沿用同一条目并成功', async () => {
    const dataDir = makeTmpDir('xueban-qa-cancel-data-');
    const libDir = makeFixtureLibrary();
    const logFile = path.join(dataDir, 'qa.log').replace(/\\/g, '/');
    const stateFile = path.join(dataDir, 'qa-state.json').replace(/\\/g, '/');
    // 第 1 次调用：输出后挂起（模拟卡死）；第 2 次调用：正常返回
    seedData({
      dataDir,
      libraryDir: libDir,
      customTemplate: qaTemplate(`--state "${stateFile}" --hang-calls 1 --delay 50 --chunks 2 --log "${logFile}"`),
      timeoutSec: 60,
    });
    const { app, page } = await launchApp({ dataDir });
    try {
      await page.locator('[data-testid="doc-item"]').first().waitFor({ timeout: 10_000 });
      const { frame } = await openDoc(page, '01-视频规格入门.html');
      await enqueueQuestion(page, frame, '成片做 6-8 秒、720p', '取消与重试');
      await waitQStatus(dataDir, '取消与重试', () => true);
      const qid = qByText(dataDir, '取消与重试').id;

      await page.getByTestId('queue-send-all').click();
      await expect
        .poll(async () => page.locator(`[data-testid="answer-status-${qid}"]`).getAttribute('data-status'), { timeout: 10_000 })
        .toBe('running');
      // 等流式内容出现后再取消（验证「取消时已有部分输出」）
      await expect.poll(async () => ((await page.locator(`[data-testid="answer-text-${qid}"]`).textContent()) ?? '').length, {
        timeout: 8000,
      }).toBeGreaterThan(0);

      const cancelBtn = page.locator(`[data-testid="answer-cancel-${qid}"]`);
      await expect(cancelBtn).toBeVisible();
      await cancelBtn.click();
      await expect
        .poll(async () => page.locator(`[data-testid="answer-status-${qid}"]`).getAttribute('data-status'), { timeout: 10_000 })
        .toBe('cancelled');

      // 取消后：不留半截回答（UI 无 answer-text，落盘 answer 为空），错误卡片与重试按钮可见
      await expect(page.locator(`[data-testid="answer-text-${qid}"]`)).toHaveCount(0);
      await expect(page.locator(`[data-testid="answer-error-${qid}"]`)).toContainText('已取消');
      await expect(page.locator(`[data-testid="answer-retry-${qid}"]`)).toBeVisible();
      await expect.poll(async () => !!qByText(dataDir, '取消与重试').answer, { timeout: 5000 }).toBe(false);

      // 重试：同一条目（数量不变），第 2 次调用成功
      await page.locator(`[data-testid="answer-retry-${qid}"]`).click();
      await expect
        .poll(async () => page.locator(`[data-testid="answer-status-${qid}"]`).getAttribute('data-status'), { timeout: 20_000 })
        .toBe('done');
      await expect(page.locator(`[data-testid="answer-text-${qid}"]`)).toContainText('第2次调用');
      await expect(page.locator('[data-testid^="queue-item-"][data-question-id]')).toHaveCount(1);
      expect(countLogLines(logFile)).toBe(2);
    } finally {
      await app.close();
      safeRm(dataDir);
      safeRm(libDir);
    }
  });

  test('AC-10 停止全部：当前条已取消、后续条回到待发送且可继续发送', async () => {
    const dataDir = makeTmpDir('xueban-qa-stopall-data-');
    const libDir = makeFixtureLibrary();
    const stateFile = path.join(dataDir, 'qa-state.json').replace(/\\/g, '/');
    seedData({
      dataDir,
      libraryDir: libDir,
      customTemplate: qaTemplate(`--state "${stateFile}" --hang-calls 1 --delay 30 --chunks 1`),
      timeoutSec: 60,
    });
    const { app, page } = await launchApp({ dataDir });
    try {
      await page.locator('[data-testid="doc-item"]').first().waitFor({ timeout: 10_000 });
      const { frame } = await openDoc(page, '01-视频规格入门.html');
      await enqueueQuestion(page, frame, '成片做 6-8 秒、720p', '停止全部-1');
      await enqueueQuestion(page, frame, 'Cycles 低采样', '停止全部-2');
      await waitQStatus(dataDir, '停止全部-1', () => true);
      await waitQStatus(dataDir, '停止全部-2', () => true);
      const q1 = qByText(dataDir, '停止全部-1').id;
      const q2 = qByText(dataDir, '停止全部-2').id;

      await page.getByTestId('queue-send-all').click();
      await expect
        .poll(async () => page.locator(`[data-testid="answer-status-${q1}"]`).getAttribute('data-status'), { timeout: 10_000 })
        .toBe('running');
      await page.getByTestId('queue-stop-all').click();
      await expect
        .poll(async () => page.locator(`[data-testid="answer-status-${q1}"]`).getAttribute('data-status'), { timeout: 10_000 })
        .toBe('cancelled');
      // 后续条保持待发送
      await expect(page.locator(`[data-testid="answer-status-${q2}"]`)).toHaveAttribute('data-status', 'queued');
      await waitQStatus(dataDir, '停止全部-2', (q) => q.status === 'queued');

      // 再点全部发送 → 第 2 条（第 2 次调用）正常完成
      await page.getByTestId('queue-send-all').click();
      await expect
        .poll(async () => page.locator(`[data-testid="answer-status-${q2}"]`).getAttribute('data-status'), { timeout: 20_000 })
        .toBe('done');
      await expect(page.locator(`[data-testid="answer-text-${q2}"]`)).toContainText('第2次调用');
    } finally {
      await app.close();
      safeRm(dataDir);
      safeRm(libDir);
    }
  });
});
