import { test, expect } from '@playwright/test';
import { enqueueQuestion, launchApp, makeFixtureLibrary, makeTmpDir, openDoc, seedData } from '../e2e/helpers';
import { readData, safeRm } from './qaHelpers';

// 受控的真实 Claude 冒烟：仅 1 次极短调用；默认不跑（避免费用/不稳定）。
// 运行方式：XUEBAN_REAL_CLAUDE=1 npx playwright test tests/qa/real-claude.spec.ts --config tests/qa/playwright.qa.config.ts
const ENABLED = process.env.XUEBAN_REAL_CLAUDE === '1';

interface QFile {
  questions: Array<{
    id: string;
    status: string;
    engineId?: string;
    engineName?: string;
    answer?: { text: string; durationMs: number; engineName: string };
    error?: { kind: string; message: string };
  }>;
}

test.describe('QA · 真实引擎冒烟（受控，1 次调用）', () => {
  test.skip(!ENABLED, '未设置 XUEBAN_REAL_CLAUDE=1，跳过真实 Claude 调用');

  test('真实 claude：检测→入队→发送→流式→落盘→回填脚注', async () => {
    test.setTimeout(180_000);
    const dataDir = makeTmpDir('xueban-qa-claude-data-');
    const libDir = makeFixtureLibrary();
    seedData({
      dataDir,
      libraryDir: libDir,
      activeEngineId: 'claude',
      customTemplate: '',
      timeoutSec: 90,
    });
    const { app, page } = await launchApp({ dataDir });
    try {
      await page.locator('[data-testid="doc-item"]').first().waitFor({ timeout: 10_000 });
      // 检测：真实 claude 应为可用（含版本号）
      await expect(page.getByTestId('engine-badge')).toContainText('claude', { timeout: 20_000 });
      await expect
        .poll(async () => (await page.getByTestId('engine-badge').getAttribute('class')) ?? '', { timeout: 20_000 })
        .toContain('ok');
      const badge = await page.getByTestId('engine-badge').textContent();
      const badgeCls = await page.getByTestId('engine-badge').getAttribute('class');
      // eslint-disable-next-line no-console
      console.log('[QA] engine badge =', badge, '| class =', badgeCls);

      const { frame } = await openDoc(page, '01-视频规格入门.html');
      await enqueueQuestion(page, frame, '成片做 6-8 秒、720p', '请用一句话解释什么是哈希，回答控制在30字内');
      await page.getByTestId('queue-send-all').click();

      // 生成中 → 完成（真实模型耗时不定，给足 120s）
      const qid = readData<QFile>(dataDir, 'questions.json').questions[0].id;
      await expect
        .poll(async () => page.locator(`[data-testid="answer-status-${qid}"]`).getAttribute('data-status'), {
          timeout: 120_000,
          intervals: [500],
        })
        .toBe('done');

      const q = readData<QFile>(dataDir, 'questions.json').questions[0];
      // eslint-disable-next-line no-console
      console.log('[QA] claude answer =', JSON.stringify(q.answer?.text ?? '').slice(0, 300));
      // eslint-disable-next-line no-console
      console.log('[QA] durationMs =', q.answer?.durationMs, 'engineName =', q.engineName);
      expect(q.status).toBe('done');
      expect(q.engineId).toBe('claude');
      expect(q.answer?.text.trim().length).toBeGreaterThan(0);
      await expect(page.locator(`[data-testid="answer-text-${qid}"]`)).toContainText(
        (q.answer?.text ?? '').trim().slice(0, 8),
      );
      await expect(page.locator(`[data-testid="answer-meta-${qid}"]`)).toContainText(/Claude|claude/);

      // 回填脚注并验证落盘
      await page.locator(`[data-testid="answer-apply-footnote-${qid}"]`).click();
      await expect(page.getByTestId('footnote-marker-1')).toHaveCount(1, { timeout: 10_000 });
      const anns = readData<{ annotations: Array<{ form: string; snapshot: { answerText: string } }> }>(
        dataDir,
        'annotations.json',
      ).annotations;
      expect(anns).toHaveLength(1);
      expect(anns[0].snapshot.answerText.trim().length).toBeGreaterThan(0);
    } finally {
      await app.close();
      safeRm(dataDir);
      safeRm(libDir);
    }
  });
});
