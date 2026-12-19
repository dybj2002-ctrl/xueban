// CSS Custom Highlight API 注册（零 DOM 修改）；高亮名与 reader.css 中 ::highlight() 对应

export const HL = {
  anchor: 'xb-anchor',
  queued: 'xb-queued',
  note: 'xb-note',
  flash: 'xb-flash',
  search: 'xb-search',
} as const;

interface HighlightCapableWindow extends Window {
  CSS?: { highlights?: Map<string, unknown> };
  Highlight?: new (...ranges: Range[]) => unknown;
}

export function setHighlight(doc: Document, name: string, ranges: Range[]): void {
  try {
    const w = doc.defaultView as HighlightCapableWindow | null;
    const css = w?.CSS;
    if (!css || !css.highlights) return; // 降级：静默跳过
    if (!ranges || ranges.length === 0) {
      css.highlights.delete(name);
      return;
    }
    const H = w?.Highlight ?? (globalThis as unknown as HighlightCapableWindow).Highlight;
    if (!H) return;
    const hl = new H(...ranges);
    css.highlights.set(name, hl);
  } catch {
    // 降级：不影响正文阅读
  }
}

export function clearAllHighlights(doc: Document): void {
  for (const name of Object.values(HL)) setHighlight(doc, name, []);
}
