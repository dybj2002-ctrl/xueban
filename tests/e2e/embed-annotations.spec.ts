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
 * 批注写入原文档（HTML）：
 * 1. 回填脚注 → 点「写入原文档」→ 原文件出现角标 sup[data-xb-ann] + 文末「参考与备注」区块；
 * 2. 应用内不再叠加浮层角标（无双标），hover 角标显示弹层；
 * 3. 重复写入幂等；删除批注后文件自动同步移除标记；
 * 4. Markdown 文档不提供写入入口。
 */
test('批注写入原文档：角标 + 文末区块 + 幂等 + 删除自动同步', async () => {
  const dataDir = makeTmpDir('xueban-embed-data-');
  const libDir = makeFixtureLibrary();
  const docPath = path.join(libDir, '01-视频规格入门.html');
  const rawBefore = fs.readFileSync(docPath, 'utf8');
  expect(rawBefore).not.toContain('data-xb-ann=');
  seedData({ dataDir, libraryDir: libDir, customTemplate: mockTemplate('--delay 20 --chunks 1'), timeoutSec: 10 });
  const { app, page } = await launchApp({ dataDir });
  const readDoc = (): string => fs.readFileSync(docPath, 'utf8');
  try {
    await page.locator('[data-testid="doc-item"]').first().waitFor({ timeout: 10_000 });
    const a = await openDoc(page, '01-视频规格入门.html');
    await expect(page.getByTestId('embed-write')).toBeVisible();

    // 提问 → 回答 → 回填脚注
    await enqueueQuestion(page, a.frame, '成片做 6-8 秒、720p', '批注写入原文档测试问题');
    await page.getByTestId('queue-send-all').click();
    await expect
      .poll(async () => page.locator('[data-testid^="answer-status-"]').first().getAttribute('data-status'), {
        timeout: 20_000,
      })
      .toBe('done');
    const qid = (
      JSON.parse(fs.readFileSync(path.join(dataDir, 'questions.json'), 'utf8')) as {
        questions: Array<{ id: string; question: string }>;
      }
    ).questions.find((q) => q.question === '批注写入原文档测试问题')!.id;
    await page.locator(`[data-testid="answer-apply-footnote-${qid}"]`).click();
    await expect(page.getByTestId('footnote-marker-1')).toHaveCount(1, { timeout: 5000 });

    // 写入原文档
    await page.getByTestId('embed-write').click();
    await expect
      .poll(async () => (readDoc().includes('data-xb-ann=') ? 'embedded' : 'pending'), { timeout: 15_000 })
      .toBe('embedded');
    const embedded = readDoc();
    expect((embedded.match(/data-xb-ann="/g) || []).length).toBe(1);
    expect(embedded).toContain('data-xb-ann-end');
    expect(embedded).toContain('参考与备注（学伴批注）');
    expect(embedded).toContain('问：批注写入原文档测试问题');
    expect(embedded).toContain('data-xb-ann-style');
    // 保留原文内容
    expect(embedded).toContain('成片做 6-8 秒、720p');

    // 应用内：文件角标存在、浮层角标消失（无双标）、hover 弹层可见
    await expect(page.getByTestId('doc-path-label')).toContainText('01-视频规格入门.html');
    await expect(a.frame.locator('sup[data-xb-ann]')).toHaveCount(1);
    await expect(page.getByTestId('footnote-marker-1')).toHaveCount(0, { timeout: 5000 });
    await a.frame.locator('sup[data-xb-ann]').hover();
    await expect
      .poll(
        async () =>
          await a.frame.evaluate(() => {
            const pop = document.querySelector('sup[data-xb-ann] .xb-ann-pop');
            return pop ? getComputedStyle(pop).display : 'none';
          }),
      )
      .toBe('block');

    // 重复写入幂等
    await page.getByTestId('embed-write').click();
    await expect
      .poll(async () => (readDoc().match(/data-xb-ann="/g) || []).length, { timeout: 15_000 })
      .toBe(1);

    // 删除批注 → 文件自动同步移除标记
    await page.locator(`[data-testid="answer-apply-footnote-${qid}"]`).click();
    await expect
      .poll(async () => (readDoc().includes('data-xb-ann=') ? 'stale' : 'clean'), { timeout: 15_000 })
      .toBe('clean');
    const cleaned = readDoc();
    expect(cleaned).not.toContain('data-xb-ann-end');
    expect(cleaned).not.toContain('参考与备注（学伴批注）');
    expect(cleaned).toContain('成片做 6-8 秒、720p');

    // 移除按钮在无标记时禁用
    await expect(page.getByTestId('embed-remove')).toBeDisabled();

    // Markdown 文档不提供写入入口
    await openDoc(page, '02-渲染管线笔记.md');
    await expect(page.getByTestId('embed-write')).toHaveCount(0);
    await expect(page.getByTestId('embed-remove')).toHaveCount(0);
  } finally {
    await app.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
    fs.rmSync(libDir, { recursive: true, force: true });
  }
});
