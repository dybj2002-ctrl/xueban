import { test, expect } from '@playwright/test';
import { enqueueQuestion, launchApp, makeFixtureLibrary, makeTmpDir, openDoc, seedData } from '../e2e/helpers';
import { mockTemplate, safeRm } from './qaHelpers';
import type { Frame } from '@playwright/test';

/** 计算子文档内正文的实际前景色 / 背景色（向上回溯直到不透明）与对比度（WCAG 2.1） */
async function measure(frame: Frame, stageBg: string): Promise<{
  color: string;
  bg: string;
  ratio: number;
}> {
  return frame.evaluate((fallbackBg: string) => {
    const parse = (s: string): [number, number, number, number] => {
      const m = /rgba?\(([^)]+)\)/.exec(s);
      if (!m) return [0, 0, 0, 0];
      const p = m[1].split(',').map((x) => Number(x.trim()));
      return [p[0], p[1], p[2], p.length > 3 ? p[3] : 1];
    };
    const lum = (c: [number, number, number]): number => {
      const f = (v: number): number => {
        const x = v / 255;
        return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4);
      };
      return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]);
    };
    const blend = (fg: [number, number, number, number], bg: [number, number, number]): [number, number, number] => [
      fg[0] * fg[3] + bg[0] * (1 - fg[3]),
      fg[1] * fg[3] + bg[1] * (1 - fg[3]),
      fg[2] * fg[3] + bg[2] * (1 - fg[3]),
    ];
    const p = document.querySelector('#xb-doc-root p') as HTMLElement | null;
    const el = p ?? document.body;
    const colorStr = getComputedStyle(el).color;
    // 回溯背景（含 iframe 文档自身的 html/body）；最终以父级 .doc-stage 的纸色为底
    let bg: [number, number, number] = (() => {
      const c = parse(fallbackBg);
      return [c[0], c[1], c[2]];
    })();
    const chain: Element[] = [];
    let cur: Element | null = el;
    while (cur) {
      chain.push(cur);
      cur = cur.parentElement;
    }
    // 父窗口 .doc-stage 的背景作为最底层兜底（iframe 背景透明时可见）
    const stage = document.querySelector('iframe');
    void stage;
    for (let i = chain.length - 1; i >= 0; i--) {
      const cs = getComputedStyle(chain[i]);
      const c = parse(cs.backgroundColor);
      if (c[3] > 0) bg = blend(c, bg);
    }
    const fgRaw = parse(colorStr);
    const fg: [number, number, number] = blend(fgRaw, bg);
    const L1 = lum(fg);
    const L2 = lum(bg);
    const ratio = (Math.max(L1, L2) + 0.05) / (Math.min(L1, L2) + 0.05);
    return { color: colorStr, bg: `rgb(${bg.map((x) => Math.round(x)).join(',')})`, ratio: Math.round(ratio * 100) / 100 };
  }, stageBg);
}

async function stageBgOf(page: import('@playwright/test').Page): Promise<string> {
  return page.evaluate(() => {
    const el = document.querySelector('.doc-stage');
    return el ? getComputedStyle(el).backgroundColor : 'rgb(255,255,255)';
  });
}


/** 逐元素扫描：找出所有「直接承载文本」的元素里对比度不达标者（含作者卡片/表头/标签） */
async function sweep(frame: Frame, stageBg: string): Promise<{
  checked: number;
  worst: Array<{ tag: string; text: string; ratio: number; color: string; bg: string }>;
}> {
  return frame.evaluate((fallbackBg: string) => {
    const parse = (s: string): [number, number, number, number] => {
      const m = /rgba?\(([^)]+)\)/.exec(s);
      if (!m) return [0, 0, 0, 0];
      const p = m[1].split(',').map((x) => Number(x.trim()));
      return [p[0], p[1], p[2], p.length > 3 ? p[3] : 1];
    };
    const lum = (c: number[]): number => {
      const f = (v: number): number => {
        const x = v / 255;
        return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4);
      };
      return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]);
    };
    const blend = (fg: number[], bg: number[]): number[] => [
      fg[0] * fg[3] + bg[0] * (1 - fg[3]),
      fg[1] * fg[3] + bg[1] * (1 - fg[3]),
      fg[2] * fg[3] + bg[2] * (1 - fg[3]),
    ];
    const base = parse(fallbackBg);
    const baseRgb = [base[0], base[1], base[2]];
    const root = document.getElementById('xb-doc-root') ?? document.body;
    const els = Array.from(root.querySelectorAll('*')) as HTMLElement[];
    const worst: Array<{ tag: string; text: string; ratio: number; color: string; bg: string }> = [];
    let checked = 0;
    for (const el of els) {
      // 只看直接含非空文本节点的元素
      const own = Array.from(el.childNodes)
        .filter((n) => n.nodeType === 3)
        .map((n) => (n.textContent ?? '').trim())
        .join(' ')
        .trim();
      if (!own) continue;
      const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0) continue;
      const rect = el.getBoundingClientRect();
      if (rect.width < 1 || rect.height < 1) continue;
      // 向上回溯背景
      let bg = baseRgb.slice();
      const chain: HTMLElement[] = [];
      let cur: HTMLElement | null = el;
      while (cur) {
        chain.push(cur);
        cur = cur.parentElement;
      }
      for (let i = chain.length - 1; i >= 0; i--) {
        const c = parse(getComputedStyle(chain[i]).backgroundColor);
        if (c[3] > 0) bg = blend(c, bg);
      }
      const fgRaw = parse(cs.color);
      const fg = blend(fgRaw, bg);
      const L1 = lum(fg);
      const L2 = lum(bg);
      const ratio = (Math.max(L1, L2) + 0.05) / (Math.min(L1, L2) + 0.05);
      const fontSize = Number.parseFloat(cs.fontSize) || 16;
      const bold = Number(cs.fontWeight) >= 700;
      const large = fontSize >= 24 || (bold && fontSize >= 18.66);
      const need = large ? 3 : 4.5;
      checked++;
      if (ratio < need) {
        worst.push({
          tag: el.tagName.toLowerCase() + (el.className ? '.' + String(el.className).split(' ')[0] : ''),
          text: own.slice(0, 24),
          ratio: Math.round(ratio * 100) / 100,
          color: cs.color,
          bg: `rgb(${bg.map((x) => Math.round(x)).join(',')})`,
        });
      }
    }
    worst.sort((a, b) => a.ratio - b.ratio);
    return { checked, worst: worst.slice(0, 12) };
  }, stageBg);
}

test.describe('QA · 深色模式可读性（PRD §8.5 正文对比 ≥ 4.5:1）', () => {
  test('深色模式下正文与背景对比度 ≥ 4.5（作者样式硬编码浅色背景的文档）', async () => {
    const dataDir = makeTmpDir('xueban-qa-contrast-');
    const libDir = makeFixtureLibrary();
    seedData({ dataDir, libraryDir: libDir, customTemplate: mockTemplate('--delay 20 --chunks 1'), timeoutSec: 10 });
    const { app, page } = await launchApp({ dataDir });
    try {
      await page.locator('[data-testid="doc-item"]').first().waitFor({ timeout: 10_000 });
      const { frame } = await openDoc(page, '01-视频规格入门.html');
      const light = await measure(frame, await stageBgOf(page));
      // eslint-disable-next-line no-console
      console.log('[QA] light contrast =', JSON.stringify(light));
      expect(light.ratio).toBeGreaterThanOrEqual(4.5);

      await page.getByTestId('theme-toggle').click();
      await expect.poll(async () => page.evaluate(() => document.documentElement.dataset.theme)).toBe('dark');
      await page.waitForTimeout(500);
      const stageBg = await stageBgOf(page);
      const dark = await measure(frame, stageBg);
      // eslint-disable-next-line no-console
      console.log('[QA] dark contrast =', JSON.stringify(dark), 'stageBg =', stageBg);
      await page.screenshot({ path: 'docs/qa-screenshots/qa2-13-dark-contrast-fixed.png' });
      expect(dark.ratio).toBeGreaterThanOrEqual(4.5);
    } finally {
      await app.close();
      safeRm(dataDir);
      safeRm(libDir);
    }
  });

  test('深色模式下 Markdown 文档（无作者背景）对比度正常', async () => {
    const dataDir = makeTmpDir('xueban-qa-contrast-md-');
    const libDir = makeFixtureLibrary();
    seedData({ dataDir, libraryDir: libDir, customTemplate: mockTemplate('--delay 20 --chunks 1'), timeoutSec: 10 });
    const { app, page } = await launchApp({ dataDir });
    try {
      await page.locator('[data-testid="doc-item"]').first().waitFor({ timeout: 10_000 });
      const { frame } = await openDoc(page, '02-渲染管线笔记.md');
      await page.getByTestId('theme-toggle').click();
      await expect.poll(async () => page.evaluate(() => document.documentElement.dataset.theme)).toBe('dark');
      await page.waitForTimeout(500);
      const dark = await measure(frame, await stageBgOf(page));
      // eslint-disable-next-line no-console
      console.log('[QA] md dark contrast =', JSON.stringify(dark));
      await page.screenshot({ path: 'docs/qa-screenshots/qa2-14-dark-markdown-fixed.png' });
      expect(dark.ratio).toBeGreaterThanOrEqual(4.5);
    } finally {
      await app.close();
      safeRm(dataDir);
      safeRm(libDir);
    }
  });

  test('深色模式逐元素扫描：所有承载文本的元素对比度达标（含表头/卡片/标签），且浅色未回归', async () => {
    const dataDir = makeTmpDir('xueban-qa-sweep-');
    const libDir = makeFixtureLibrary();
    seedData({ dataDir, libraryDir: libDir, customTemplate: mockTemplate('--delay 20 --chunks 1'), timeoutSec: 10 });
    const { app, page } = await launchApp({ dataDir });
    try {
      await page.locator('[data-testid="doc-item"]').first().waitFor({ timeout: 10_000 });
      const { frame } = await openDoc(page, '01-视频规格入门.html');

      const lightSweep = await sweep(frame, await stageBgOf(page));
      // eslint-disable-next-line no-console
      console.log('[QA] light sweep checked =', lightSweep.checked, 'worst =', JSON.stringify(lightSweep.worst));
      // 浅色下唯一低于 AA 的是「强调色链接」（accent #b4622d on 奶油底 ≈ 3.87:1，属既存 P2，非本次回归）；
      // 其余文本元素必须全部 ≥4.5
      const lightNonLink = lightSweep.worst.filter((w) => !w.tag.startsWith('a'));
      expect(lightNonLink, JSON.stringify(lightNonLink)).toEqual([]);
      for (const w of lightSweep.worst) expect(w.ratio).toBeGreaterThanOrEqual(3.5);
      const lightBody = await measure(frame, await stageBgOf(page));

      await page.getByTestId('theme-toggle').click();
      await expect.poll(async () => page.evaluate(() => document.documentElement.dataset.theme)).toBe('dark');
      await page.waitForTimeout(500);

      const darkSweep = await sweep(frame, await stageBgOf(page));
      // eslint-disable-next-line no-console
      console.log('[QA] dark sweep checked =', darkSweep.checked, 'worst =', JSON.stringify(darkSweep.worst));
      expect(darkSweep.checked).toBeGreaterThan(10);
      expect(darkSweep.worst, JSON.stringify(darkSweep.worst)).toEqual([]);
      const darkBody = await measure(frame, await stageBgOf(page));
      expect(darkBody.ratio).toBeGreaterThanOrEqual(4.5);
      // 表头（作者样式 #ece2d0）必须也被修正
      const thRatio = await frame.evaluate((fallbackBg: string) => {
        const parse = (s: string): number[] => {
          const m = /rgba?\(([^)]+)\)/.exec(s);
          if (!m) return [0, 0, 0, 0];
          const p = m[1].split(',').map((x) => Number(x.trim()));
          return [p[0], p[1], p[2], p.length > 3 ? p[3] : 1];
        };
        const lum = (c: number[]): number => {
          const f = (v: number): number => {
            const x = v / 255;
            return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4);
          };
          return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]);
        };
        const blend = (fg: number[], bg: number[]): number[] => [
          fg[0] * fg[3] + bg[0] * (1 - fg[3]),
          fg[1] * fg[3] + bg[1] * (1 - fg[3]),
          fg[2] * fg[3] + bg[2] * (1 - fg[3]),
        ];
        const th = document.querySelector('#xb-doc-root th') as HTMLElement | null;
        if (!th) return -1;
        const base = parse(fallbackBg);
        let bg = [base[0], base[1], base[2]];
        const chain: HTMLElement[] = [];
        let cur: HTMLElement | null = th;
        while (cur) {
          chain.push(cur);
          cur = cur.parentElement;
        }
        for (let i = chain.length - 1; i >= 0; i--) {
          const c = parse(getComputedStyle(chain[i]).backgroundColor);
          if (c[3] > 0) bg = blend(c, bg);
        }
        const fg = blend(parse(getComputedStyle(th).color), bg);
        const L1 = lum(fg);
        const L2 = lum(bg);
        return Math.round(((Math.max(L1, L2) + 0.05) / (Math.min(L1, L2) + 0.05)) * 100) / 100;
      }, await stageBgOf(page));
      // eslint-disable-next-line no-console
      console.log('[QA] dark th contrast =', thRatio, 'body =', JSON.stringify(darkBody), 'light body =', JSON.stringify(lightBody));
      expect(thRatio).toBeGreaterThanOrEqual(4.5);

      // 浅色未回归：浅色正文对比与修复前一致（13.06）
      expect(lightBody.ratio).toBeGreaterThanOrEqual(13);
      await page.screenshot({ path: 'docs/qa-screenshots/qa2-01-dark-fixed.png' });
    } finally {
      await app.close();
      safeRm(dataDir);
      safeRm(libDir);
    }
  });

  test('深色修正不改变文档文本/节点数/锚点偏移（回填脚注与选区仍正常）', async () => {
    const dataDir = makeTmpDir('xueban-qa-invariant-');
    const libDir = makeFixtureLibrary();
    seedData({ dataDir, libraryDir: libDir, customTemplate: mockTemplate('--delay 20 --chunks 1'), timeoutSec: 10 });
    const { app, page } = await launchApp({ dataDir });
    try {
      await page.locator('[data-testid="doc-item"]').first().waitFor({ timeout: 10_000 });
      const { frame } = await openDoc(page, '01-视频规格入门.html');
      const snapshot = async (): Promise<{ text: string; nodes: number; elCount: number }> =>
        frame.evaluate(() => {
          const root = document.getElementById('xb-doc-root')!;
          const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
          let n = 0;
          while (walker.nextNode()) n++;
          return { text: root.textContent ?? '', nodes: n, elCount: root.querySelectorAll('*').length };
        });
      const before = await snapshot();
      await page.getByTestId('theme-toggle').click();
      await expect.poll(async () => page.evaluate(() => document.documentElement.dataset.theme)).toBe('dark');
      await page.waitForTimeout(400);
      const dark = await snapshot();
      expect(dark.text).toBe(before.text);
      expect(dark.nodes).toBe(before.nodes);
      expect(dark.elCount).toBe(before.elCount);
      // 深色下划词/入队仍然可用（TextIndex 偏移未被破坏）
      const opened = await enqueueQuestion(page, frame, '成片做 6-8 秒、720p', '深色下入队');
      void opened;
      await expect(page.locator('[data-testid^="queue-item-"][data-question-id]')).toHaveCount(1);
      // 切回浅色后文本仍一致（属性被清除，DOM 未残留）
      await page.getByTestId('theme-toggle').click();
      await expect.poll(async () => page.evaluate(() => document.documentElement.dataset.theme)).toBe('light');
      await page.waitForTimeout(400);
      const light2 = await snapshot();
      expect(light2.text).toBe(before.text);
      expect(light2.nodes).toBe(before.nodes);
      expect(light2.elCount).toBe(before.elCount);
      const attrs = await frame.evaluate(() => document.querySelectorAll('[data-xb-dark-surface],[data-xb-dark-ink]').length);
      expect(attrs).toBe(0);
    } finally {
      await app.close();
      safeRm(dataDir);
      safeRm(libDir);
    }
  });
});
