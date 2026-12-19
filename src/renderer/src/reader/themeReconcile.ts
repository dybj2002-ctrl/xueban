// 深色主题下的作者样式对比度修正（通用兜底）：
// 目标用户资料是 Agent 生成的 HTML，常带作者硬编码的浅色背景（body / 卡片 / 表头等）与深色文字。
// 本模块只在「深色主题」下为「现有元素」打上 data-xb-dark-surface / data-xb-dark-ink 属性，
// 由 reader.css 用 !important 覆盖为深色主题色；**绝不新增/删除/移动任何节点或文本**，因此不影响 TextIndex 与锚点偏移。
// 浅色主题下移除这些属性即可，完全不改变原文档表现。

const SKIP_TAGS = new Set([
  'SCRIPT',
  'STYLE',
  'LINK',
  'META',
  'TITLE',
  'BASE',
  'IMG',
  'SVG',
  'VIDEO',
  'CANVAS',
  'PICTURE',
  'SOURCE',
  'TRACK',
  'BR',
  'HR',
  'IFRAME',
  'OBJECT',
  'EMBED',
]);

interface Rgba {
  r: number;
  g: number;
  b: number;
  a: number;
}

function parseCssColor(s: string | null | undefined): Rgba | null {
  if (!s) return null;
  const m = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,\s/]+([\d.]+%?))?\s*\)$/i.exec(s.trim());
  if (!m) return null;
  let a = 1;
  if (m[4] !== undefined) {
    a = m[4].endsWith('%') ? Number(m[4].slice(0, -1)) / 100 : Number(m[4]);
  }
  const r = Number(m[1]);
  const g = Number(m[2]);
  const b = Number(m[3]);
  if (![r, g, b, a].every((n) => Number.isFinite(n))) return null;
  return { r, g, b, a };
}

/** 相对亮度（WCAG 2.1） */
export function relativeLuminance(c: { r: number; g: number; b: number }): number {
  const f = (v: number): number => {
    const x = v / 255;
    return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b);
}

/** 计算两色的 WCAG 对比度（用于自测断言） */
export function contrastRatio(fg: { r: number; g: number; b: number; a?: number }, bg: { r: number; g: number; b: number }): number {
  const a = fg.a ?? 1;
  const blended = {
    r: fg.r * a + bg.r * (1 - a),
    g: fg.g * a + bg.g * (1 - a),
    b: fg.b * a + bg.b * (1 - a),
  };
  const l1 = relativeLuminance(blended);
  const l2 = relativeLuminance(bg);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

const SURFACE_ATTR = 'data-xb-dark-surface';
const INK_ATTR = 'data-xb-dark-ink';

/** 对已加载的子文档做/撤销深色对比度修正（仅改现有元素的属性） */
export function reconcileDocTheme(doc: Document, dark: boolean): void {
  try {
    const win = doc.defaultView;
    if (!win) return;
    const nodes: Element[] = [];
    if (doc.documentElement) nodes.push(doc.documentElement);
    if (doc.body) nodes.push(doc.body);
    const els = doc.querySelectorAll('*');
    for (let i = 0; i < els.length; i++) nodes.push(els[i]);

    // 1) 先清除上次留下的修正属性（保证浅色切换与重复调用幂等）
    for (const el of nodes) {
      if (el.hasAttribute(SURFACE_ATTR)) el.removeAttribute(SURFACE_ATTR);
      if (el.hasAttribute(INK_ATTR)) el.removeAttribute(INK_ATTR);
    }
    if (!dark) return;

    // 2) 逐个现有元素检查计算样式（文档顺序 = 父在子前）
    for (const el of nodes) {
      const tag = el.tagName.toUpperCase();
      if (SKIP_TAGS.has(tag)) continue;
      if (el.closest && el.closest('svg')) continue;
      let cs: CSSStyleDeclaration;
      try {
        cs = win.getComputedStyle(el);
      } catch {
        continue;
      }
      if (!cs || cs.display === 'none') continue;

      // 作者浅色背景的块级/表格/卡片容器 → 换成深色表面（跳过带背景图的元素，避免破坏图片/渐变）
      const bg = parseCssColor(cs.backgroundColor);
      if (bg && bg.a > 0.2) {
        const display = cs.display;
        const isContainer = display !== 'inline' && display !== 'contents';
        const hasBgImage = cs.backgroundImage && cs.backgroundImage !== 'none';
        if (isContainer && !hasBgImage && relativeLuminance(bg) > 0.36) {
          el.setAttribute(SURFACE_ATTR, '1');
        }
      }

      // 作者写死的深色文字（在深色底上会看不清）→ 统一换回主题浅色文字
      const fg = parseCssColor(cs.color);
      if (fg && fg.a > 0.5 && relativeLuminance(fg) < 0.32) {
        el.setAttribute(INK_ATTR, '1');
      }
    }
  } catch {
    // 兜底：修正失败时保持文档原样（不破坏阅读/定位）
  }
}
