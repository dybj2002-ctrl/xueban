import { test, expect, type Frame, type Page } from '@playwright/test';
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
  selectTextInFrame,
} from './helpers';

/**
 * 浮层错位回归（用户报告：右侧 AI 对话面板开合后，批注徽标 / 脚注上标偏到目标文字下方）
 *
 * 根因：面板开合只改变阅读区（.doc-stage / iframe）宽度，不触发 window resize；
 * 文字重排后锚点矩形变化，markers 状态仍持有旧坐标。
 * 修复：父级对 stage + iframe 挂 ResizeObserver（双 rAF + 尺寸守卫）触发 recomputeOverlays。
 *
 * 核心断言：侧边批注徽标（margin-marker）与脚注上标（footnote-marker）在
 * 右栏折叠 / 再展开后仍紧贴锚点文本末尾右上角（垂直距离在容差内）。
 */

interface Rect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** 目标文本最后一个 client rect（iframe 文档坐标） */
async function anchorRectInFrame(frame: Frame, needle: string): Promise<Rect> {
  return frame.evaluate((text) => {
    const root = document.getElementById('xb-doc-root') || document.body;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let node: Node | null = null;
    while ((node = walker.nextNode())) {
      const t = node as Text;
      const idx = t.data.indexOf(text);
      if (idx >= 0) {
        const range = document.createRange();
        range.setStart(t, idx);
        range.setEnd(t, idx + text.length);
        const rects = range.getClientRects();
        for (let i = rects.length - 1; i >= 0; i--) {
          const r = rects[i];
          if (r.width > 0 || r.height > 0) {
            return { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
          }
        }
        const b = range.getBoundingClientRect();
        return { left: b.left, top: b.top, right: b.right, bottom: b.bottom };
      }
    }
    throw new Error('未找到目标文本: ' + text);
  }, needle);
}

/** iframe 元素在父视口中的位置（视觉缩放后）+ 当前缩放系数 */
async function iframeGeometry(page: Page): Promise<{ x: number; y: number; scale: number }> {
  const box = await page.locator('[data-testid="doc-frame"]').boundingBox();
  if (!box) throw new Error('doc-frame boundingBox 不可用');
  const innerWidth = await page
    .frames()
    .find((f) => f.url().startsWith('blob:'))!
    .evaluate(() => document.documentElement.clientWidth);
  const scale = box.width / innerWidth;
  return { x: box.x, y: box.y, scale };
}

/**
 * 断言某个 data-testid 标记紧贴目标文本末尾右上角（轮询收敛式）：
 * 标记垂直中心与文本末行 top 的距离 ≤ tol；标记左缘在文本末行右缘附近（±tol）。
 * 面板开合后的重算走 RO→双 rAF→recomputeOverlays，负载下可能延迟数百 ms，
 * 因此用 expect.poll 等待收敛；修复被禁用时距离恒定偏大（已实测 402px）永不收敛，仍会失败。
 */
async function expectMarkerNearText(
  page: Page,
  frame: Frame,
  markerTestId: string,
  needle: string,
  tol = 40,
): Promise<void> {
  await expect
    .poll(
      async () => {
        try {
          const geo = await iframeGeometry(page);
          const textRect = await anchorRectInFrame(frame, needle);
          const targetTop = geo.y + textRect.top * geo.scale;
          const mBox = await page.locator(`[data-testid="${markerTestId}"]`).boundingBox();
          if (!mBox) return Number.POSITIVE_INFINITY;
          return Math.abs(mBox.y + mBox.height / 2 - targetTop);
        } catch {
          return Number.POSITIVE_INFINITY;
        }
      },
      { timeout: 10_000, message: `${markerTestId} 垂直位置贴近目标文本（重算收敛）` },
    )
    .toBeLessThanOrEqual(tol);
  // 收敛后再做一次严格断言（垂直 + 水平），保留明确的证据值
  const geo = await iframeGeometry(page);
  const textRect = await anchorRectInFrame(frame, needle);
  const targetTop = geo.y + textRect.top * geo.scale;
  const targetRight = geo.x + textRect.right * geo.scale;
  const mBox = await page.locator(`[data-testid="${markerTestId}"]`).boundingBox();
  expect(mBox, `${markerTestId} 存在且有尺寸`).not.toBeNull();
  const m = mBox!;
  const centerY = m.y + m.height / 2;
  expect(Math.abs(centerY - targetTop), `${markerTestId} 垂直位置贴近目标文本`).toBeLessThanOrEqual(tol);
  expect(m.x, `${markerTestId} 水平位置贴近目标文本末尾`).toBeGreaterThanOrEqual(targetRight - tol);
}

/**
 * 「固定高度」回归夹具库：文档总高度恒定（固定高度容器 + overflow:hidden），
 * 面板开合只会让长段落重排、锚点行上下移动，而 contentHeight 不变 ——
 * 这正是用户报告的场景：旧实现（只依赖 contentHeight / window resize 触发重算）会留下旧坐标。
 */
function makeFixedHeightFixtureLibrary(): string {
  const dir = makeTmpDir('xueban-reflow-lib-');
  const filler = '渲染管线的每个环节都依赖上游规格的稳定输出，任何一处规格漂移都会被下游放大。'.repeat(35);
  const html = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8" /><title>固定高度夹具</title>
<style>body{margin:0;padding:24px;font-size:16px;line-height:1.8}</style></head>
<body>
<article>
  <h2>固定高度夹具：面板开合不改变文档总高度</h2>
  <div style="position:relative;height:2200px;overflow:hidden">
    <p style="margin:0">${filler}</p>
    <p style="margin:0">这一句是批注目标锚点文本。</p>
  </div>
</article>
</body></html>`;
  fs.writeFileSync(path.join(dir, '01-固定高度夹具.html'), html, 'utf8');
  return dir;
}

/** 入队（夹具版）：锚点在文档深处，先滚动阅读区到锚点附近再划词，保证工具条/气泡在视口内 */
async function enqueueAnchorInView(page: Page, frame: Frame, needle: string, question: string): Promise<void> {
  const geo = await iframeGeometry(page);
  const rect = await anchorRectInFrame(frame, needle);
  await page.evaluate((y) => {
    const el = document.querySelector('[data-testid="reader-scroll"]');
    if (el) el.scrollTop = Math.max(0, y - 220);
  }, geo.y + rect.top * geo.scale);
  await page.waitForTimeout(150);
  await selectTextInFrame(frame, needle);
  await page.locator('[data-testid="selection-toolbar"]').waitFor({ state: 'visible', timeout: 5000 });
  await page.locator('[data-testid="selection-ask"]').click();
  await page.locator('[data-testid="ask-bubble"]').waitFor({ state: 'visible', timeout: 5000 });
  await page.locator('[data-testid="ask-bubble-input"]').fill(question);
  await page.locator('[data-testid="ask-add-queue"]').click();
  await page.locator('[data-testid="ask-bubble"]').waitFor({ state: 'hidden', timeout: 5000 });
}

test('固定高度文档：右栏折叠后徽标仍贴着重排后的锚点文本（精确复现用户场景）', async () => {
  const dataDir = makeTmpDir('xueban-reflow-data-');
  const libDir = makeFixedHeightFixtureLibrary();
  seedData({ dataDir, libraryDir: libDir, customTemplate: mockTemplate('--delay 20 --chunks 1'), timeoutSec: 10 });
  const { app, page } = await launchApp({ dataDir });
  const ANCHOR = '这一句是批注目标锚点文本';
  try {
    await page.locator('[data-testid="doc-item"]').first().waitFor({ timeout: 10_000 });
    const a = await openDoc(page, '01-固定高度夹具.html');
    const frame = a.frame;

    await enqueueAnchorInView(page, frame, ANCHOR, '固定高度夹具问题');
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
    ).questions.find((q) => q.question === '固定高度夹具问题')!.id;
    await page.locator(`[data-testid="answer-apply-margin-${qid}"]`).click();
    await expect(page.getByTestId('margin-marker-1')).toBeVisible({ timeout: 8000 });

    // 初始：贴合
    await expectMarkerNearText(page, frame, 'margin-marker-1', ANCHOR);

    // ---- 核心回归：折叠右栏 → 宽度变化 → 段落重排（总高度不变）→ 徽标必须跟随 ----
    await page.getByTestId('panel-toggle-right').click();
    await page.waitForTimeout(300);
    await expectMarkerNearText(page, frame, 'margin-marker-1', ANCHOR);

    // ---- 再展开右栏 → 仍贴合 ----
    await page.getByTestId('panel-toggle-right').click();
    await page.waitForTimeout(300);
    await expectMarkerNearText(page, frame, 'margin-marker-1', ANCHOR);
  } finally {
    await app.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
    fs.rmSync(libDir, { recursive: true, force: true });
  }
});

test('面板开合后批注徽标与脚注上标仍贴着目标文本（ResizeObserver 兜底回归）', async () => {
  const dataDir = makeTmpDir('xueban-overlay-data-');
  const libDir = makeFixtureLibrary();
  seedData({ dataDir, libraryDir: libDir, customTemplate: mockTemplate('--delay 20 --chunks 1'), timeoutSec: 10 });
  const { app, page } = await launchApp({ dataDir });
  try {
    await page.locator('[data-testid="doc-item"]').first().waitFor({ timeout: 10_000 });
    const a = await openDoc(page, '01-视频规格入门.html');
    const frame = a.frame;

    // 两个问题：① 脚注形式 ② 侧边批注形式（覆盖两种浮层标记）
    await enqueueQuestion(page, frame, '成片做 6-8 秒、720p', '浮层回归-脚注');
    await enqueueQuestion(page, frame, '低采样指的是把最大采样数调小', '浮层回归-批注');
    await page.getByTestId('queue-send-all').click();
    await expect
      .poll(async () => page.locator('[data-testid^="answer-status-"]').first().getAttribute('data-status'), {
        timeout: 20_000,
      })
      .toBe('done');

    const qFile = JSON.parse(fs.readFileSync(path.join(dataDir, 'questions.json'), 'utf8')) as {
      questions: Array<{ id: string; question: string }>;
    };
    const qFootnote = qFile.questions.find((q) => q.question === '浮层回归-脚注')!.id;
    const qMargin = qFile.questions.find((q) => q.question === '浮层回归-批注')!.id;

    await page.locator(`[data-testid="answer-apply-footnote-${qFootnote}"]`).click();
    await page.locator(`[data-testid="answer-apply-margin-${qMargin}"]`).click();
    // 批注编号按文档内创建顺序：脚注批注为 1，侧边批注为 2
    const fnMarker = page.getByTestId('footnote-marker-1');
    const mgMarker = page.getByTestId('margin-marker-2');
    await expect(fnMarker).toBeVisible({ timeout: 8000 });
    await expect(mgMarker).toBeVisible({ timeout: 8000 });

    // 初始状态：两个标记都贴着目标文本
    await expectMarkerNearText(page, frame, 'footnote-marker-1', '成片做 6-8 秒、720p');
    await expectMarkerNearText(page, frame, 'margin-marker-2', '低采样指的是把最大采样数调小');

    // ---- 核心回归：折叠右栏 → 等 300ms+ → 标记仍贴着目标文本 ----
    await page.getByTestId('panel-toggle-right').click();
    await page.waitForTimeout(300);
    await expectMarkerNearText(page, frame, 'footnote-marker-1', '成片做 6-8 秒、720p');
    await expectMarkerNearText(page, frame, 'margin-marker-2', '低采样指的是把最大采样数调小');

    // ---- 再展开右栏 → 仍贴合 ----
    await page.getByTestId('panel-toggle-right').click();
    await page.waitForTimeout(300);
    await expectMarkerNearText(page, frame, 'footnote-marker-1', '成片做 6-8 秒、720p');
    await expectMarkerNearText(page, frame, 'margin-marker-2', '低采样指的是把最大采样数调小');
  } finally {
    await app.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
    fs.rmSync(libDir, { recursive: true, force: true });
  }
});
