import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  enqueueQuestion,
  launchApp,
  makeFixtureLibrary,
  makeTmpDir,
  openDoc,
  seedData,
} from '../e2e/helpers';
import { QA_MOCK, mockTemplate, readData, safeRm } from './qaHelpers';

interface SFile {
  settings: {
    activeEngineId: string;
    timeoutSec: number;
    engines: { custom: { commandTemplate: string; passPromptVia: string } };
  };
}
interface QFile {
  questions: Array<{ id: string; question: string; status: string; engineId?: string; engineName?: string; error?: { kind: string; message: string } }>;
}

function settingsOf(dataDir: string): SFile['settings'] {
  return readData<SFile>(dataDir, 'settings.json').settings;
}

test.describe('QA · 设置与引擎', () => {
  test('超时夹取 15–600 并落盘；自定义模板含引号/空格可解析；试运行真的调用；改坏模板后重新检测为未安装且不崩', async () => {
    const dataDir = makeTmpDir('xueban-qa-set-data-');
    const libDir = makeFixtureLibrary();
    seedData({ dataDir, libraryDir: libDir, customTemplate: mockTemplate('--delay 20 --chunks 1'), timeoutSec: 30 });
    const { app, page } = await launchApp({ dataDir });
    try {
      await page.locator('[data-testid="doc-item"]').first().waitFor({ timeout: 10_000 });
      await openDoc(page, '01-视频规格入门.html');
      await page.getByTestId('settings-open').click();
      await expect(page.getByTestId('settings-modal')).toBeVisible();

      // ---- 超时夹取 ----
      const timeout = page.getByTestId('timeout-input');
      await timeout.fill('5');
      await timeout.blur();
      // toast 仅停留约 2.2s：先断言 toast，再轮询落盘（避免高负载下 toast 已消失）
      await expect(page.locator('[data-testid="toast"]').filter({ hasText: /已调整为 15 秒/ }).first()).toBeVisible({
        timeout: 4000,
      });
      await expect.poll(() => settingsOf(dataDir).timeoutSec, { timeout: 10_000 }).toBe(15);
      await timeout.fill('9999');
      await timeout.blur();
      await expect.poll(() => settingsOf(dataDir).timeoutSec, { timeout: 5000 }).toBe(600);
      await timeout.fill('45');
      await timeout.blur();
      await expect.poll(() => settingsOf(dataDir).timeoutSec, { timeout: 5000 }).toBe(45);

      // ---- 自定义命令模板：路径带空格 + 带引号的参数 ----
      const spaceDir = fs.mkdtempSync(path.join(os.tmpdir(), 'xueban qa tools '));
      const spacedMock = path.join(spaceDir, 'my mock agent.mjs');
      fs.copyFileSync(QA_MOCK, spacedMock);
      const stateFile = path.join(dataDir, 'test-run-state.json').replace(/\\/g, '/');
      const template = `node "${spacedMock.replace(/\\/g, '/')}" --state "${stateFile}" --chunks 1 --delay 10 --marker "带 空格 的 参数"`;
      await page.getByTestId('settings-tab-custom').click();
      await page.getByTestId('custom-template-input').fill(template);
      await page.getByTestId('custom-template-input').blur();
      await expect.poll(() => settingsOf(dataDir).engines.custom.commandTemplate, { timeout: 5000 }).toBe(template);

      await page.getByTestId('custom-test-run').click();
      await expect(page.getByTestId('custom-test-output')).toContainText('输出：', { timeout: 15_000 });
      await expect(page.getByTestId('custom-test-output')).toContainText('第1次调用');
      // 试运行真的调用了脚本（计数器文件被写）
      expect(fs.existsSync(stateFile)).toBe(true);
      expect(JSON.parse(fs.readFileSync(stateFile, 'utf8')).count).toBe(1);

      // ---- 改坏模板：重新检测显示未安装，不崩溃，发送被禁用 ----
      await page.getByTestId('custom-template-input').fill('"C:/no such dir/nope.exe" --x');
      await page.getByTestId('custom-template-input').blur();
      await page.getByTestId('settings-tab-agent').click();
      await page.getByTestId('engine-detect-refresh').click();
      await expect(page.getByTestId('engine-status-custom')).toContainText('未安装', { timeout: 12_000 });
      await page.getByTestId('settings-close').click();
      await expect(page.getByTestId('settings-modal')).toHaveCount(0);
      // 应用仍可用：文档还在、发送按钮禁用并有引导
      await expect(page.getByTestId('doc-frame')).toBeVisible();
      await expect(page.getByTestId('queue-send-all')).toBeDisabled();
      await expect(page.getByTestId('no-engine-hint')).toBeVisible();
      await expect(page.getByTestId('engine-badge')).toHaveClass(/bad/);
      safeRm(spaceDir, { recursive: true, force: true });
      safeRm(dataDir, { recursive: true, force: true });
      safeRm(libDir, { recursive: true, force: true });
    } finally {
      await app.close();
    }
  });

  test('切换引擎生效：切到 codex（未登录）后新提问走 codex，不 spawn、中文引导、UI 四态正确', async () => {
    const dataDir = makeTmpDir('xueban-qa-switch-data-');
    const libDir = makeFixtureLibrary();
    seedData({ dataDir, libraryDir: libDir, customTemplate: mockTemplate('--delay 20 --chunks 1'), timeoutSec: 20 });
    const { app, page } = await launchApp({ dataDir });
    try {
      await page.locator('[data-testid="doc-item"]').first().waitFor({ timeout: 10_000 });
      const { frame } = await openDoc(page, '01-视频规格入门.html');
      await enqueueQuestion(page, frame, '成片做 6-8 秒、720p', '切引擎后的问题');

      await page.getByTestId('settings-open').click();
      await expect(page.getByTestId('settings-modal')).toBeVisible();
      await page.getByTestId('engine-option-codex').check();
      await expect.poll(() => settingsOf(dataDir).activeEngineId, { timeout: 10_000 }).toBe('codex');
      const codexStatus = page.getByTestId('engine-status-codex');
      // detectAll 单引擎总超时 4.5s，而 claude 检测需要串行 spawn 两次（--version + auth status，各最多 4s）。
      // 受限/高负载环境下会被判为「检测失败：检测超时」（见 QA 报告 P2-6，非本次回归）。
      // 最多重试 3 次「重新检测」；仍超时则跳过本用例并写明原因，不把环境问题伪装成通过。
      let settled = '';
      for (let i = 0; i < 3; i++) {
        await page.waitForTimeout(1200);
        settled = (await codexStatus.textContent()) ?? '';
        if (settled.includes('未登录')) break;
        if (settled.includes('检测超时')) {
          // eslint-disable-next-line no-console
          console.log(`[QA][warn] 第 ${i + 1} 次检测超时（高负载）→ 重新检测`);
          await page.getByTestId('engine-detect-refresh').click();
        }
      }
      if (!settled.includes('未登录')) {
        test.skip(true, `环境过载导致引擎检测超时（当前状态：${settled}），无法建立「codex 已安装未登录」前置条件；见 QA_REPORT P2-6`);
      }
      await page.getByTestId('settings-close').click();

      // 顶部徽标反映新引擎（不可用 → 红色 + 未登录）
      await expect(page.getByTestId('engine-badge')).toContainText('codex');
      await expect(page.getByTestId('engine-badge')).toHaveClass(/bad/);
      // UI 四态：发送按钮禁用、队列仍显示待发送、回答区尚无内容
      await expect(page.getByTestId('queue-send-all')).toBeDisabled();
      await expect(page.getByTestId('no-engine-hint')).toBeVisible();
      await expect(page.locator('[data-testid="queue-item-status"][data-status="queued"]')).toHaveCount(1);
      await expect(page.locator('[data-testid^="answer-text-"]')).toHaveCount(0);

      // 绕过 UI 禁用，直接走 IPC 触发发送：应「不 spawn」并给出中文 not-logged-in 错误
      await page.evaluate(async () => {
        const api = (window as unknown as { xueban: { queue: { sendAll: () => Promise<void> } } }).xueban;
        await api.queue.sendAll();
      });
      const qf = readData<QFile>(dataDir, 'questions.json');
      const q = qf.questions.find((x) => x.question === '切引擎后的问题')!;
      await expect
        .poll(
          async () => {
            const cur = readData<QFile>(dataDir, 'questions.json').questions.find((x) => x.question === '切引擎后的问题')!;
            return cur.status;
          },
          { timeout: 15_000 },
        )
        .toBe('error');
      const done = readData<QFile>(dataDir, 'questions.json').questions.find((x) => x.question === '切引擎后的问题')!;
      expect(done.engineId).toBe('codex');
      expect(done.error?.kind).toBe('not-logged-in');
      expect(done.error?.message).toMatch(/未登录/);
      expect(q.id).toBe(done.id);

      // 失败卡片有中文原因与重试按钮
      await expect(page.locator(`[data-testid="answer-error-${q.id}"]`)).toContainText(/未登录/);
      await expect(page.locator(`[data-testid="answer-retry-${q.id}"]`)).toBeVisible();
      // 无残留 answer
      expect(done.status).toBe('error');

      safeRm(dataDir, { recursive: true, force: true });
      safeRm(libDir, { recursive: true, force: true });
    } finally {
      await app.close();
    }
  });
});
