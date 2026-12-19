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
  waitForDocFrame,
} from './helpers';

test.describe('学伴故障与降级 E2E', () => {
  test('mock --fail：错误卡片中文原因 + 可展开详情 + 重试', async () => {
    const dataDir = makeTmpDir('xueban-fail-data-');
    const libDir = makeFixtureLibrary();
    seedData({ dataDir, libraryDir: libDir, customTemplate: mockTemplate('--fail --delay 5 --chunks 1'), timeoutSec: 10 });
    const { app, page } = await launchApp({ dataDir });
    try {
      await page.locator('[data-testid="doc-item"]').first().waitFor({ timeout: 10_000 });
      const { frame } = await openDoc(page, '01-视频规格入门.html');
      const before = page.frames().find((f) => f.url().startsWith('blob:'))?.url();
      void before;
      await enqueueQuestion(page, frame, '成片做 6-8 秒、720p', '失败测试问题');
      await page.getByTestId('queue-send-all').click();
      await expect
        .poll(async () => page.locator('[data-testid^="answer-status-"]').first().getAttribute('data-status'), { timeout: 10_000 })
        .toBe('error');
      const err = page.locator('[data-testid^="answer-error-"]').first();
      await expect(err).toBeVisible();
      await expect(err).toContainText('退出码 1');
      await page.locator('[data-testid^="answer-detail-toggle-"]').first().click();
      await expect(page.locator('[data-testid^="answer-error-detail-"]').first()).toContainText('simulated failure');
      // 重试仍在同一条目上（数量不变）并再次失败
      const retry = page.locator('[data-testid^="answer-retry-"]').first();
      await retry.click();
      await page.waitForTimeout(300);
      await expect
        .poll(async () => page.locator('[data-testid^="answer-status-"]').first().getAttribute('data-status'), { timeout: 10_000 })
        .toBe('error');
      await expect(page.locator('[data-testid^="queue-item-"][data-question-id]')).toHaveCount(1);
    } finally {
      await app.close();
      fs.rmSync(dataDir, { recursive: true, force: true });
      fs.rmSync(libDir, { recursive: true, force: true });
    }
  });

  test('mock --empty：空输出错误提示', async () => {
    const dataDir = makeTmpDir('xueban-empty-data-');
    const libDir = makeFixtureLibrary();
    seedData({ dataDir, libraryDir: libDir, customTemplate: mockTemplate('--empty'), timeoutSec: 10 });
    const { app, page } = await launchApp({ dataDir });
    try {
      await page.locator('[data-testid="doc-item"]').first().waitFor({ timeout: 10_000 });
      const { frame } = await openDoc(page, '01-视频规格入门.html');
      await enqueueQuestion(page, frame, 'Cycles 低采样', '空输出测试');
      await page.getByTestId('queue-send-all').click();
      await expect
        .poll(async () => page.locator('[data-testid^="answer-status-"]').first().getAttribute('data-status'), { timeout: 10_000 })
        .toBe('error');
      await expect(page.locator('[data-testid^="answer-error-"]').first()).toContainText('没有返回任何内容');
    } finally {
      await app.close();
      fs.rmSync(dataDir, { recursive: true, force: true });
      fs.rmSync(libDir, { recursive: true, force: true });
    }
  });

  test('mock --hang + 超时 15s：超时终止并给出原因，应用仍可交互', async () => {
    test.setTimeout(90_000);
    const dataDir = makeTmpDir('xueban-hang-data-');
    const libDir = makeFixtureLibrary();
    seedData({ dataDir, libraryDir: libDir, customTemplate: mockTemplate('--hang --delay 5 --chunks 1'), timeoutSec: 15 });
    const { app, page } = await launchApp({ dataDir });
    try {
      await page.locator('[data-testid="doc-item"]').first().waitFor({ timeout: 10_000 });
      const { frame } = await openDoc(page, '01-视频规格入门.html');
      await enqueueQuestion(page, frame, 'Cycles 低采样', '超时测试');
      await page.getByTestId('queue-send-all').click();
      await expect
        .poll(async () => page.locator('[data-testid^="answer-status-"]').first().getAttribute('data-status'), { timeout: 8000 })
        .toBe('running');
      // 生成中可取消按钮可见
      await expect(page.locator('[data-testid^="answer-cancel-"]').first()).toBeVisible();
      await expect
        .poll(async () => page.locator('[data-testid^="answer-status-"]').first().getAttribute('data-status'), { timeout: 25_000 })
        .toBe('error');
      const err = page.locator('[data-testid^="answer-error-"]').first();
      await expect(err).toContainText('超时');
      // 取消/失败后应用仍能切换文档
      const md = await openDoc(page, '02-渲染管线笔记.md');
      expect(md.url).toContain('blob:');
    } finally {
      await app.close();
      fs.rmSync(dataDir, { recursive: true, force: true });
      fs.rmSync(libDir, { recursive: true, force: true });
    }
  });

  test('无可用引擎：允许阅读/划词/入队，但禁用发送并引导打开设置', async () => {
    const dataDir = makeTmpDir('xueban-noengine-data-');
    const libDir = makeFixtureLibrary();
    seedData({ dataDir, libraryDir: libDir, customTemplate: '' });
    const { app, page } = await launchApp({ dataDir });
    try {
      await page.locator('[data-testid="doc-item"]').first().waitFor({ timeout: 10_000 });
      // 等待检测完成：自定义命令显示 未填写/检测失败，徽标变红
      await expect(page.getByTestId('engine-badge')).toHaveClass(/bad/, { timeout: 10_000 });
      await expect(page.getByTestId('no-engine-hint')).toBeVisible();
      await expect(page.getByTestId('no-engine-hint')).toContainText('未检测到可用的本机 Agent');
      await expect(page.getByTestId('queue-send-all')).toBeDisabled();
      const { frame } = await openDoc(page, '01-视频规格入门.html');
      // 划词仍可用
      await page.locator('[data-testid="selection-toolbar"]').waitFor({ state: 'hidden' });
      const { selectTextInFrame } = await import('./helpers');
      await selectTextInFrame(frame, '成片做 6-8 秒、720p');
      await expect(page.getByTestId('selection-toolbar')).toBeVisible({ timeout: 5000 });
      await page.getByTestId('selection-ask').click();
      await expect(page.getByTestId('ask-bubble')).toBeVisible();
      await expect(page.getByTestId('ask-bubble-no-engine')).toBeVisible();
      await page.getByTestId('ask-bubble-input').fill('无引擎时能入队吗？');
      await expect(page.getByTestId('ask-send-now')).toBeDisabled();
      await expect(page.getByTestId('ask-add-queue')).toBeEnabled();
      await page.getByTestId('ask-add-queue').click();
      await expect(page.locator('[data-testid^="queue-item-"][data-question-id]')).toHaveCount(1);
      await expect(page.getByTestId('queue-send-all')).toBeDisabled();
      // 引导打开设置
      await page.getByTestId('open-settings-from-hint').click();
      await expect(page.getByTestId('settings-modal')).toBeVisible();
      await expect(page.getByTestId('engine-status-custom')).toContainText(/检测失败|未填写|未配置/);
      await page.getByTestId('settings-close').click();
      await expect(page.getByTestId('settings-modal')).toHaveCount(0);
    } finally {
      await app.close();
      fs.rmSync(dataDir, { recursive: true, force: true });
      fs.rmSync(libDir, { recursive: true, force: true });
    }
  });

  test('AC-14 锚点失效降级：改写原文后重启，批注标为已失效且内容仍可读', async () => {
    const dataDir = makeTmpDir('xueban-stale-data-');
    const libDir = makeFixtureLibrary();
    seedData({ dataDir, libraryDir: libDir, customTemplate: mockTemplate('--delay 20 --chunks 2'), timeoutSec: 10 });
    let app = (await launchApp({ dataDir })).app;
    let page = await app.firstWindow();
    await page.waitForLoadState('domcontentloaded');
    try {
      await page.locator('[data-testid="doc-item"]').first().waitFor({ timeout: 10_000 });
      const { frame } = await openDoc(page, '01-视频规格入门.html');
      await enqueueQuestion(page, frame, '成片做 6-8 秒、720p', '失效锚点测试问题');
      await page.getByTestId('queue-send-all').click();
      await expect
        .poll(async () => page.locator('[data-testid^="answer-status-"]').first().getAttribute('data-status'), { timeout: 15_000 })
        .toBe('done');
      await page.locator('[data-testid^="answer-apply-footnote-"]').first().click();
      await expect(page.getByTestId('footnote-marker-1')).toBeVisible({ timeout: 5000 });
      await app.close();

      // 外部修改原文对应句子（用应用外的方式）
      const file = path.join(libDir, '01-视频规格入门.html');
      const orig = fs.readFileSync(file, 'utf8');
      const modified = orig.replace(/成片做 6-8 秒、720p/g, '成片改成了另外一段完全不同的描述');
      expect(modified).not.toBe(orig);
      fs.writeFileSync(file, modified, 'utf8');

      // 重启并手动打开同一文档
      app = (await launchApp({ dataDir })).app;
      page = await app.firstWindow();
      await page.waitForLoadState('domcontentloaded');
      await page.locator('[data-testid="doc-item"]').first().waitFor({ timeout: 10_000 });
      // 自动恢复的文档可能已打开；确保打开 01
      const blobFrame = page.frames().find((f) => f.url().startsWith('blob:'));
      if (!blobFrame) {
        await openDoc(page, '01-视频规格入门.html');
      }
      await waitForDocFrame(page);
      // 不显示脚注上标（不误标）
      await page.waitForTimeout(800);
      await expect(page.getByTestId('footnote-marker-1')).toHaveCount(0);
      // 右栏批注出现「锚点已失效」分组，内容仍可读
      await page.getByTestId('tab-annotation').click();
      await expect(page.getByTestId('annotation-stale-group')).toBeVisible({ timeout: 8000 });
      await expect(page.locator('[data-testid^="annotation-stale-"][data-ann-id]').first()).toContainText('锚点已失效');
      await expect(page.locator('[data-testid^="annotation-stale-"][data-ann-id]').first()).toContainText('失效锚点测试问题');
      await expect(page.locator('[data-testid^="annotation-stale-"][data-ann-id]').first()).toContainText('第 2/2 段');
      // 应用未崩溃，可正常切文档
      await page.getByTestId('tab-queue').click();
      const md = await openDoc(page, '02-渲染管线笔记.md');
      expect(md.frame.url()).toContain('blob:');
    } finally {
      await app.close();
      fs.rmSync(dataDir, { recursive: true, force: true });
      fs.rmSync(libDir, { recursive: true, force: true });
    }
  });

  test('首次启动：加载示例资料库 + 设置弹窗 + 隐私提示', async () => {
    const dataDir = makeTmpDir('xueban-first-data-');
    seedData({ dataDir, customTemplate: mockTemplate('--delay 20 --chunks 1'), privacyAck: false });
    const { app, page } = await launchApp({ dataDir });
    try {
      // 隐私提示（一次性）
      await expect(page.getByTestId('privacy-notice-modal')).toBeVisible({ timeout: 10_000 });
      await page.getByTestId('privacy-ack').click();
      await expect(page.getByTestId('privacy-notice-modal')).toHaveCount(0);
      // 空态：加载示例资料库
      await expect(page.getByTestId('onboarding-load-sample')).toBeVisible();
      await page.getByTestId('onboarding-load-sample').click();
      await expect(page.locator('[data-testid="doc-item"]')).toHaveCount(3, { timeout: 10000 });
      // 设置弹窗
      await page.getByTestId('settings-open').click();
      await expect(page.getByTestId('settings-modal')).toBeVisible();
      await expect(page.getByTestId('engine-status-custom')).toContainText('可用', { timeout: 10000 });
      await page.getByTestId('engine-detect-refresh').click();
      // 修改超时 → 校验夹取并持久化
      const timeout = page.getByTestId('timeout-input');
      await timeout.fill('30');
      await timeout.blur();
      await expect.poll(async () => {
        const txt = fs.readFileSync(path.join(dataDir, 'settings.json'), 'utf8');
        return JSON.parse(txt).settings.timeoutSec as number;
      }).toBe(30);
      // 自定义命令试运行
      await page.getByTestId('settings-tab-custom').click();
      await page.getByTestId('custom-test-run').click();
      await expect(page.getByTestId('custom-test-output')).toContainText('输出', { timeout: 10000 });
      // 数据与隐私 tab
      await page.getByTestId('settings-tab-data').click();
      await expect(page.getByTestId('privacy-text')).toContainText('本应用不收集、不上传任何数据');
      await expect(page.getByTestId('data-dir-label')).toHaveText(dataDir);
      await expect(page.getByTestId('app-version')).toContainText('学伴 v');
      // 清除队列（无数据时也安全）通过二次确认
      await page.getByTestId('data-clear-queue').click();
      await expect(page.getByTestId('confirm-dialog')).toBeVisible();
      await page.getByTestId('confirm-cancel').click();
      await expect(page.getByTestId('confirm-dialog')).toHaveCount(0);
      await page.getByTestId('settings-close').click();
      // 最近目录下拉可切换
      await page.getByTestId('library-switcher').click();
      await expect(page.getByTestId('library-switcher-menu')).toBeVisible();
      await page.getByTestId('library-switcher').click();
    } finally {
      await app.close();
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
  });
});
