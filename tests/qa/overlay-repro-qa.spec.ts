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
} from '../e2e/helpers';

/**
 * QA 独立回归：真实用户路径复现（不沿用工程师夹具/辅助函数几何实现）
 *
 * 用户操作序列：批注创建于「右栏开着」时 → 折叠右栏 → 展开右栏 → 折叠左栏 → 展开左栏 → 窗口缩放。
 * 每步后断言 footnote-marker / margin-marker 仍贴在锚点文本末行右上角（垂直中心距 ≤ 40px，水平不退到文本左侧）。
 *
 * 夹具采用固定高度容器（2000px + overflow:hidden）：面板开合只重排长段落、文档总高度恒定，
 * 禁用 ResizeObserver 修复时旧 contentHeight 兜底路径无法触发 → 坐标必然漂移（判别性）。
 */

interface Rect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

const ANCHOR_FOOTNOTE = '分布式追踪的采样策略决定了数据完整性';
const ANCHOR_MARGIN = '尾延迟分位数的统计口径必须与告警阈值对齐';

/** QA 自有夹具库（与工程师 fixed-height 夹具文本/布局不同） */
function makeQaFixtureLibrary(): string {
  const dir = makeTmpDir('xueban-qa-repro-lib-');
  const fillerA = '链路埋点在网关层注入请求标识，下游服务透传并在日志落盘，聚合层按时窗合并。'.repeat(30);
  const fillerB = '容量压测的结论需要区分稳态吞吐与突发峰值，两者对缓冲队列的要求截然不同。'.repeat(30);
  const html = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8" /><title>QA 复现夹具</title>
<style>body{margin:0;padding:26px;font-size:16px;line-height:1.9}</style></head>
<body>
<article>
  <h1>QA 复现夹具：观测性工程札记</h1>
  <div style="position:relative;height:3200px;overflow:hidden">
    <p style="margin:0">${fillerA}</p>
    <p style="margin:0">${ANCHOR_FOOTNOTE}，否则告警降噪无从谈起。</p>
    <p style="margin:0">${fillerB}</p>
    <p style="margin:0">${ANCHOR_MARGIN}，这一点在评审时被反复强调。</p>
  </div>
</article>
</body></html>`;
  fs.writeFileSync(path.join(dir, '01-QA复现夹具.html'), html, 'utf8');
  return dir;
}

/** iframe 内锚点文本末行 rect（iframe 文档坐标）——QA 自己实现，取整段中匹配行的最后一个 rect */
async function anchorLastLineRect(frame: Frame, needle: string): Promise<Rect> {
  return frame.evaluate((text) => {
    const root = document.getElementById('xb-doc-root') || document.body;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let node: Node | null = null;
    while ((node = walker.nextNode())) {
      const t = node as Text;
      const i = t.data.indexOf(text);
      if (i >= 0) {
        const range = document.createRange();
        range.setStart(t, i);
        range.setEnd(t, i + text.length);
        for (let k = range.getClientRects().length - 1; k >= 0; k--) {
          const r = range.getClientRects()[k];
          if (r.width > 0 || r.height > 0) return { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
        }
        const b = range.getBoundingClientRect();
        return { left: b.left, top: b.top, right: b.right, bottom: b.bottom };
      }
    }
    throw new Error('锚点文本未找到: ' + text);
  }, needle);
}

/** iframe 视觉几何（父视口坐标 + 缩放） */
async function frameGeo(page: Page): Promise<{ x: number; y: number; scale: number }> {
  const box = await page.locator('[data-testid="doc-frame"]').boundingBox();
  if (!box) throw new Error('doc-frame 无 boundingBox');
  const innerW = await page
    .frames()
    .find((f) => f.url().startsWith('blob:'))!
    .evaluate(() => document.documentElement.clientWidth);
  return { x: box.x, y: box.y, scale: box.width / innerW };
}

interface StepEvidence {
  step: string;
  marker: string;
  vDist: number;
  hOffset: number;
}

async function assertMarkerNearAnchor(
  page: Page,
  frame: Frame,
  step: string,
  markerTestId: string,
  needle: string,
  tol = 40,
  evidence: StepEvidence[] = [],
): Promise<void> {
  const geo = await frameGeo(page);
  const tr = await anchorLastLineRect(frame, needle);
  const targetTop = geo.y + tr.top * geo.scale;
  const targetRight = geo.x + tr.right * geo.scale;
  const mBox = await page.locator(`[data-testid="${markerTestId}"]`).boundingBox();
  expect(mBox, `${markerTestId} 可见且有尺寸`).not.toBeNull();
  const m = mBox!;
  const vDist = Math.abs(m.y + m.height / 2 - targetTop);
  const hOffset = m.x - targetRight;
  evidence.push({ step, marker: markerTestId, vDist: Math.round(vDist * 10) / 10, hOffset: Math.round(hOffset * 10) / 10 });
  expect(vDist, `${step}: ${markerTestId} 垂直中心距锚点末行 top ≤ ${tol}px（实测 ${vDist.toFixed(1)}px）`).toBeLessThanOrEqual(tol);
  expect(hOffset, `${step}: ${markerTestId} 左缘不低于锚点末行右缘 ${tol}px 以上`).toBeGreaterThanOrEqual(-tol);
}

/** 迭代滚动：测量锚点实际屏幕位置，逐步滚动到视口上部 1/3 处（不依赖对阅读管线排版的估算） */
async function scrollAnchorIntoView(page: Page, frame: Frame, needle: string): Promise<void> {
  for (let i = 0; i < 4; i++) {
    const geo = await frameGeo(page);
    const rect = await anchorLastLineRect(frame, needle);
    const screenY = geo.y + rect.top * geo.scale;
    const innerH = await page.evaluate(() => window.innerHeight);
    if (screenY > 120 && screenY < innerH - 180) return;
    const delta = Math.round(screenY - innerH / 3);
    await page.evaluate((dy) => {
      const el = document.querySelector('[data-testid="reader-scroll"]') as HTMLElement | null;
      if (el) el.scrollTop = Math.max(0, el.scrollTop + dy);
    }, delta);
    await page.waitForTimeout(150);
  }
  throw new Error('锚点未能滚动进视口: ' + needle);
}

/** 滚动到锚点附近再划词入队（锚点在固定高度容器深处，必须先滚进视口） */
async function enqueueInView(page: Page, frame: Frame, needle: string, question: string): Promise<void> {
  await scrollAnchorIntoView(page, frame, needle);
  await selectTextInFrame(frame, needle);
  await page.locator('[data-testid="selection-toolbar"]').waitFor({ state: 'visible', timeout: 8000 });
  const tb = await page.locator('[data-testid="selection-toolbar"]').boundingBox();
  console.log(`[QA调试] toolbar box=${JSON.stringify(tb)} needle=${needle.slice(0, 10)}`);
  await page.locator('[data-testid="selection-ask"]').click();
  await page.locator('[data-testid="ask-bubble"]').waitFor({ state: 'visible', timeout: 8000 });
  await page.locator('[data-testid="ask-bubble-input"]').fill(question);
  await page.locator('[data-testid="ask-add-queue"]').click();
  await page.locator('[data-testid="ask-bubble"]').waitFor({ state: 'hidden', timeout: 8000 });
}

test('QA 复现：右栏开着时建批注 → 折叠/展开右栏、折叠/展开左栏、窗口缩放，徽标全程贴锚点', async () => {
  const dataDir = makeTmpDir('xueban-qa-repro-data-');
  const libDir = makeQaFixtureLibrary();
  seedData({ dataDir, libraryDir: libDir, customTemplate: mockTemplate('--delay 20 --chunks 1'), timeoutSec: 10 });
  const { app, page } = await launchApp({ dataDir });
  const evidence: StepEvidence[] = [];
  try {
    await page.locator('[data-testid="doc-item"]').first().waitFor({ timeout: 10_000 });
    // 前置：确认右栏初始为打开状态（用户路径：批注创建于面板开着时）
    const rightPanelVisible = await page.locator('[data-testid="panel-toggle-right"]').isVisible();
    expect(rightPanelVisible, '右栏开关可见').toBe(true);

    const { frame } = await openDoc(page, '01-QA复现夹具.html');

    // ① 右栏开着时依次创建脚注批注与侧边批注
    await enqueueInView(page, frame, ANCHOR_FOOTNOTE, 'QA脚注问题');
    await enqueueInView(page, frame, ANCHOR_MARGIN, 'QA侧批问题');
    await page.getByTestId('queue-send-all').click();
    await expect
      .poll(async () => page.locator('[data-testid^="answer-status-"]').first().getAttribute('data-status'), {
        timeout: 20_000,
      })
      .toBe('done');
    const qs = JSON.parse(fs.readFileSync(path.join(dataDir, 'questions.json'), 'utf8')) as {
      questions: Array<{ id: string; question: string }>;
    };
    const qFoot = qs.questions.find((q) => q.question === 'QA脚注问题')!.id;
    const qMargin = qs.questions.find((q) => q.question === 'QA侧批问题')!.id;
    await page.locator(`[data-testid="answer-apply-footnote-${qFoot}"]`).click();
    await page.locator(`[data-testid="answer-apply-margin-${qMargin}"]`).click();
    await expect(page.getByTestId('footnote-marker-1')).toBeVisible({ timeout: 8000 });
    await expect(page.getByTestId('margin-marker-2')).toBeVisible({ timeout: 8000 });

    // ② 基线（右栏开着，刚建完批注）
    await assertMarkerNearAnchor(page, frame, '基线(右栏开)', 'footnote-marker-1', ANCHOR_FOOTNOTE, 40, evidence);
    await assertMarkerNearAnchor(page, frame, '基线(右栏开)', 'margin-marker-2', ANCHOR_MARGIN, 40, evidence);
    const beforeClose = await page.getByTestId('margin-marker-2').boundingBox();

    // ③ 精确用户路径：关闭右栏 → 等 300ms
    await page.getByTestId('panel-toggle-right').click();
    await page.waitForTimeout(300);
    await assertMarkerNearAnchor(page, frame, '折叠右栏', 'footnote-marker-1', ANCHOR_FOOTNOTE, 40, evidence);
    await assertMarkerNearAnchor(page, frame, '折叠右栏', 'margin-marker-2', ANCHOR_MARGIN, 40, evidence);
    const afterClose = await page.getByTestId('margin-marker-2').boundingBox();

    // ④ 重新展开右栏
    await page.getByTestId('panel-toggle-right').click();
    await page.waitForTimeout(300);
    await assertMarkerNearAnchor(page, frame, '展开右栏', 'footnote-marker-1', ANCHOR_FOOTNOTE, 40, evidence);
    await assertMarkerNearAnchor(page, frame, '展开右栏', 'margin-marker-2', ANCHOR_MARGIN, 40, evidence);

    // ⑤ 折叠左栏（阅读区再次变宽）
    await page.getByTestId('panel-toggle-left').click();
    await page.waitForTimeout(300);
    await assertMarkerNearAnchor(page, frame, '折叠左栏', 'footnote-marker-1', ANCHOR_FOOTNOTE, 40, evidence);
    await assertMarkerNearAnchor(page, frame, '折叠左栏', 'margin-marker-2', ANCHOR_MARGIN, 40, evidence);

    // ⑥ 重新展开左栏
    await page.getByTestId('panel-toggle-left').click();
    await page.waitForTimeout(300);
    await assertMarkerNearAnchor(page, frame, '展开左栏', 'footnote-marker-1', ANCHOR_FOOTNOTE, 40, evidence);
    await assertMarkerNearAnchor(page, frame, '展开左栏', 'margin-marker-2', ANCHOR_MARGIN, 40, evidence);

    // ⑦ 窗口缩放（BrowserWindow 尺寸变化触发 window resize + RO 双通道）
    await app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0];
      const [w, h] = win.getSize();
      win.setSize(w + 220, h - 80);
    });
    await page.waitForTimeout(400);
    await assertMarkerNearAnchor(page, frame, '窗口放大', 'footnote-marker-1', ANCHOR_FOOTNOTE, 40, evidence);
    await assertMarkerNearAnchor(page, frame, '窗口放大', 'margin-marker-2', ANCHOR_MARGIN, 40, evidence);
    await app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0];
      const [w, h] = win.getSize();
      win.setSize(w - 220, h + 80);
    });
    await page.waitForTimeout(400);
    await assertMarkerNearAnchor(page, frame, '窗口还原', 'footnote-marker-1', ANCHOR_FOOTNOTE, 40, evidence);
    await assertMarkerNearAnchor(page, frame, '窗口还原', 'margin-marker-2', ANCHOR_MARGIN, 40, evidence);

    // 判别性旁证：折叠右栏前后徽标坐标确实变了（跟随重排），而非静止巧合
    if (beforeClose && afterClose) {
      const movedX = Math.abs(afterClose.x - beforeClose.x);
      console.log(
        `[QA证据] 折叠右栏前 margin-marker-2 x=${beforeClose.x.toFixed(1)} → 折叠后 x=${afterClose.x.toFixed(1)}（位移 ${movedX.toFixed(1)}px）`,
      );
      expect(movedX, '折叠右栏后徽标水平位置必须实际移动（证明跟随重排而非巧合）').toBeGreaterThan(10);
    }

    console.log('[QA证据] 各步骤标记-锚点距离（vDist=垂直中心距锚点末行top; hOffset=标记左缘-文本右缘）:');
    for (const e of evidence) console.log(`  ${e.step} | ${e.marker} | vDist=${e.vDist}px | hOffset=${e.hOffset}px`);
  } finally {
    await app.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
    fs.rmSync(libDir, { recursive: true, force: true });
  }
});

// 复用 helpers 的常规流（非固定高度）也抽检一条：普通文档右栏开合
test('QA 抽检：常规文档（自然高度）右栏开合后脚注上标仍贴锚点', async () => {
  const dataDir = makeTmpDir('xueban-qa-normal-data-');
  const evidence: StepEvidence[] = [];
  // 复制 sample-library 到临时目录（不污染仓库；沿用 helpers 的复制实现）
  const libDir = makeFixtureLibrary();
  seedData({ dataDir, libraryDir: libDir, customTemplate: mockTemplate('--delay 20 --chunks 1'), timeoutSec: 10 });
  const { page, app } = await launchApp({ dataDir });
  try {
    await page.locator('[data-testid="doc-item"]').first().waitFor({ timeout: 10_000 });
    const { frame } = await openDoc(page, '01-视频规格入门.html');
    await enqueueQuestion(page, frame, '低采样指的是把最大采样数调小', 'QA常规文档脚注');
    await page.getByTestId('queue-send-all').click();
    await expect
      .poll(async () => page.locator('[data-testid^="answer-status-"]').first().getAttribute('data-status'), {
        timeout: 20_000,
      })
      .toBe('done');
    const qs = JSON.parse(fs.readFileSync(path.join(dataDir, 'questions.json'), 'utf8')) as {
      questions: Array<{ id: string; question: string }>;
    };
    const qid = qs.questions.find((q) => q.question === 'QA常规文档脚注')!.id;
    await page.locator(`[data-testid="answer-apply-footnote-${qid}"]`).click();
    await expect(page.getByTestId('footnote-marker-1')).toBeVisible({ timeout: 8000 });

    await assertMarkerNearAnchor(page, frame, '基线(右栏开)', 'footnote-marker-1', '低采样指的是把最大采样数调小', 40, evidence);
    await page.getByTestId('panel-toggle-right').click();
    await page.waitForTimeout(300);
    await assertMarkerNearAnchor(page, frame, '折叠右栏', 'footnote-marker-1', '低采样指的是把最大采样数调小', 40, evidence);
    await page.getByTestId('panel-toggle-right').click();
    await page.waitForTimeout(300);
    await assertMarkerNearAnchor(page, frame, '展开右栏', 'footnote-marker-1', '低采样指的是把最大采样数调小', 40, evidence);
    console.log('[QA证据-常规文档]', JSON.stringify(evidence));
  } finally {
    await app.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
    fs.rmSync(libDir, { recursive: true, force: true });
  }
});
