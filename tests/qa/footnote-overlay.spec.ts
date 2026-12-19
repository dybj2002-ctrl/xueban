import { test, expect } from '@playwright/test';
import { enqueueQuestion, launchApp, makeFixtureLibrary, makeTmpDir, openDoc, seedData } from '../e2e/helpers';
import { mockTemplate, readData, safeRm } from './qaHelpers';
import type { Frame, Page } from '@playwright/test';

interface AFile {
  annotations: Array<{ id: string; questionId: string; form: string; number: number; docKey: string }>;
}
interface QFile {
  questions: Array<{ id: string; question: string }>;
}

async function hlInfo(frame: Frame): Promise<Record<string, number>> {
  return frame.evaluate(() => {
    const css = (window as unknown as { CSS?: { highlights?: Map<string, { size?: number }> } }).CSS;
    const out: Record<string, number> = {};
    if (!css?.highlights) return out;
    for (const [name, hl] of css.highlights.entries()) {
      out[name] = (hl as { size?: number }).size ?? -1;
    }
    return out;
  });
}

async function prepareFootnote(): Promise<{
  dataDir: string;
  libDir: string;
  app: Awaited<ReturnType<typeof launchApp>>['app'];
  page: Page;
  frame: Frame;
  qid: string;
}> {
  const dataDir = makeTmpDir('xueban-qa-fn-data-');
  const libDir = makeFixtureLibrary();
  seedData({ dataDir, libraryDir: libDir, customTemplate: mockTemplate('--delay 40 --chunks 2'), timeoutSec: 15 });
  const { app, page } = await launchApp({ dataDir });
  await page.locator('[data-testid="doc-item"]').first().waitFor({ timeout: 10_000 });
  const { frame } = await openDoc(page, '01-视频规格入门.html');
  await enqueueQuestion(page, frame, '成片做 6-8 秒、720p', '脚注浮层验证问题');
  await page.getByTestId('queue-send-all').click();
  await expect
    .poll(async () => page.locator('[data-testid^="answer-status-"]').first().getAttribute('data-status'), { timeout: 20_000 })
    .toBe('done');
  const qid = readData<QFile>(dataDir, 'questions.json').questions.find((q) => q.question === '脚注浮层验证问题')!.id;
  await page.locator(`[data-testid="answer-apply-footnote-${qid}"]`).click();
  await expect(page.getByTestId('footnote-marker-1')).toHaveCount(1, { timeout: 8000 });
  return { dataDir, libDir, app, page, frame, qid };
}

test.describe('QA · 脚注叠加层（AC-12）', () => {
  test('高亮真的注册到 CSS.highlights；悬浮 300ms 才出浮层；点击钉住；移除后上标与高亮同步消失', async () => {
    const ctx = await prepareFootnote();
    const { dataDir, libDir, app, page, frame } = ctx;
    try {
      // 选区高亮确实注册到子文档的 CSS.highlights（同时用截图在 visual.spec 核对视觉）
      await expect.poll(async () => (await hlInfo(frame))['xb-note'], { timeout: 5000 }).toBe(1);

      const marker = page.getByTestId('footnote-marker-1');
      await page.mouse.move(5, 5);
      // 悬浮 150ms 时不应出现（< 300ms 阈值）
      await marker.hover();
      await page.waitForTimeout(150);
      await expect(page.getByTestId('footnote-popover')).toHaveCount(0);
      // 300ms 后出现
      await expect(page.getByTestId('footnote-popover')).toBeVisible({ timeout: 2000 });
      await expect(page.getByTestId('footnote-popover-content')).toContainText('第 2/2 段');

      // 移出 → 关闭
      await page.mouse.move(5, 5);
      await expect(page.getByTestId('footnote-popover')).toHaveCount(0, { timeout: 3000 });

      // 点击钉住：鼠标移开后仍保持
      await marker.click();
      await expect(page.getByTestId('footnote-popover')).toBeVisible();
      await page.mouse.move(5, 5);
      await page.waitForTimeout(700);
      await expect(page.getByTestId('footnote-popover')).toBeVisible();

      // Esc 关闭
      await page.keyboard.press('Escape');
      await expect(page.getByTestId('footnote-popover')).toHaveCount(0);

      // 浮层内「移除」→ 上标 + 高亮 + 落盘记录同步消失
      await marker.click();
      await expect(page.getByTestId('footnote-popover')).toBeVisible();
      await page.getByTestId('footnote-popover-remove').click();
      await expect(page.getByTestId('footnote-popover')).toHaveCount(0);
      await expect(page.getByTestId('footnote-marker-1')).toHaveCount(0);
      await expect.poll(async () => (await hlInfo(frame))['xb-note'] ?? 0, { timeout: 5000 }).toBe(0);
      await expect
        .poll(() => readData<AFile>(dataDir, 'annotations.json').annotations.length, { timeout: 8000 })
        .toBe(0);
    } finally {
      await app.close();
      safeRm(dataDir);
      safeRm(libDir);
    }
  });

  test('用户刚在正文里点过（焦点在文档 iframe 内）时，按 Esc 是否能关闭脚注浮层（PRD §6.6）', async () => {
    const ctx = await prepareFootnote();
    const { dataDir, libDir, app, page } = ctx;
    try {
      // 用真实鼠标点击正文，让焦点进入沙箱 iframe 文档（这是用户划词/阅读后的真实状态）
      const box = await page.getByTestId('doc-frame').boundingBox();
      if (!box) throw new Error('doc-frame 无 boundingBox');
      await page.mouse.click(box.x + box.width / 2, box.y + 60);
      await page.waitForTimeout(200);
      const focused = await page.evaluate(() => {
        const el = document.activeElement as HTMLElement | null;
        return { tag: el?.tagName ?? '', isIframe: el?.tagName === 'IFRAME' };
      });
      // eslint-disable-next-line no-console
      console.log('[QA] activeElement after clicking inside document =', JSON.stringify(focused));
      expect(focused.isIframe).toBe(true);

      // 真实鼠标点击脚注上标（onMouseDown preventDefault → 焦点不会离开 iframe）
      const mk = await page.getByTestId('footnote-marker-1').boundingBox();
      if (!mk) throw new Error('marker 无 boundingBox');
      await page.mouse.click(mk.x + mk.width / 2, mk.y + mk.height / 2);
      await expect(page.getByTestId('footnote-popover')).toBeVisible();
      const afterClick = await page.evaluate(() => {
        const el = document.activeElement as HTMLElement | null;
        return { tag: el?.tagName ?? '', isIframe: el?.tagName === 'IFRAME' };
      });
      // eslint-disable-next-line no-console
      console.log('[QA] activeElement after clicking marker =', JSON.stringify(afterClick));

      await page.keyboard.press('Escape');
      await page.waitForTimeout(400);
      const stillOpen = await page.getByTestId('footnote-popover').count();
      // eslint-disable-next-line no-console
      console.log('[QA] popover count after Esc (focus in iframe) =', stillOpen);
      await expect(page.getByTestId('footnote-popover')).toHaveCount(0);
    } finally {
      await app.close();
      safeRm(dataDir);
      safeRm(libDir);
    }
  });

  test('焦点在 iframe 内时 Esc 也能关闭划词工具条（同一关闭栈）', async () => {
    const dataDir = makeTmpDir('xueban-qa-esc-tb-');
    const libDir = makeFixtureLibrary();
    seedData({ dataDir, libraryDir: libDir, customTemplate: mockTemplate('--delay 20 --chunks 1'), timeoutSec: 10 });
    const { app, page } = await launchApp({ dataDir });
    try {
      await page.locator('[data-testid="doc-item"]').first().waitFor({ timeout: 10_000 });
      const { frame } = await openDoc(page, '01-视频规格入门.html');
      // 真实点击正文让焦点进 iframe，再用程序化选区触发工具条（画词场景）
      const box = await page.getByTestId('doc-frame').boundingBox();
      await page.mouse.click(box!.x + box!.width / 2, box!.y + 60);
      await page.evaluate(() => {
        const el = document.querySelector('[data-testid="reader-scroll"]') as HTMLElement | null;
        if (el) el.scrollTop = 0;
      });
      await page.waitForTimeout(150);
      await frame.evaluate(() => {
        const root = document.getElementById('xb-doc-root') || document.body;
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
        let node: Node | null = null;
        let target: Text | null = null;
        let offset = 0;
        const needle = '成片做 6-8 秒、720p';
        while ((node = walker.nextNode())) {
          const t = node as Text;
          const idx = t.data.indexOf(needle);
          if (idx >= 0) {
            target = t;
            offset = idx;
            break;
          }
        }
        if (!target) throw new Error('未找到选区文本');
        const range = document.createRange();
        range.setStart(target, offset);
        range.setEnd(target, offset + needle.length);
        const sel = window.getSelection()!;
        sel.removeAllRanges();
        sel.addRange(range);
        document.dispatchEvent(new Event('selectionchange'));
      });
      await expect(page.getByTestId('selection-toolbar')).toBeVisible({ timeout: 5000 });
      // 焦点仍在 iframe（刚在正文里点过）
      const active = await page.evaluate(() => (document.activeElement as HTMLElement | null)?.tagName);
      // eslint-disable-next-line no-console
      console.log('[QA] activeElement before Esc (toolbar) =', active);
      await page.keyboard.press('Escape');
      await expect(page.getByTestId('selection-toolbar')).toHaveCount(0, { timeout: 3000 });
    } finally {
      await app.close();
      safeRm(dataDir);
      safeRm(libDir);
    }
  });
});
