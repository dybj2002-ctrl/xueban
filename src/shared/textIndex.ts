// 可见文本索引：文档 #xb-doc-root 内按 DOM 顺序收集全部可见文本，拼成唯一坐标系。
// 纯 DOM 操作（无布局 API），可在 jsdom 单测；main 不直接使用（renderer 构建索引）。

export interface TextSegment {
  node: Text;
  rawStart: number;
  rawLen: number;
  normStart: number;
  normEnd: number;
  hasSep: boolean;
  rawText: string;
  normText: string; // (hasSep ? ' ' : '') + 折叠后的 rawText
}

export interface TextIndex {
  rootDoc: Document;
  rootEl: Element;
  text: string;
  segments: TextSegment[];
  byNode: Map<Text, TextSegment>;
  rawLength: number;
}

const SKIP_SELECTOR = 'script,style,noscript,template,title,svg,[data-xb-skip]';
const BLOCK_SELECTOR =
  'p,div,li,td,th,h1,h2,h3,h4,h5,h6,blockquote,pre,section,article,tr,ul,ol,table,figure,figcaption,hr,details,summary,dt,dd';

const ZERO_WIDTH_RE = /[\u200b\u200c\u200d\ufeff]/g;

function collapseRaw(raw: string): string {
  return raw.replace(ZERO_WIDTH_RE, '').replace(/\s+/g, ' ');
}

/** 归一化文本：去零宽字符、空白折叠为单空格、去首尾空白 */
export function normalizeText(s: string): string {
  return collapseRaw(s).trim();
}

function nearestBlock(node: Node, rootEl: Element): Element {
  let el: Element | null = node.parentElement;
  while (el && el !== rootEl) {
    if (el.matches(BLOCK_SELECTOR)) return el;
    el = el.parentElement;
  }
  return rootEl;
}

export function buildTextIndex(rootDoc: Document, rootEl: Element): TextIndex {
  const segments: TextSegment[] = [];
  const byNode = new Map<Text, TextSegment>();
  let text = '';
  let rawLength = 0;
  let lastBlock: Element | null = null;
  const styleCache = new Map<Element, boolean>();
  const win = rootDoc.defaultView;

  const isHidden = (el: Element | null): boolean => {
    if (!el) return false;
    const cached = styleCache.get(el);
    if (cached !== undefined) return cached;
    let hidden = false;
    if (win) {
      try {
        const cs = win.getComputedStyle(el);
        hidden = cs.display === 'none' || cs.visibility === 'hidden';
      } catch {
        hidden = false;
      }
    }
    styleCache.set(el, hidden);
    return hidden;
  };

  const walker = rootDoc.createTreeWalker(rootEl, NodeFilter.SHOW_TEXT, {
    acceptNode(node: Node): number {
      const t = node as Text;
      if (!t.data || t.data.length === 0) return NodeFilter.FILTER_REJECT;
      const parent = t.parentElement;
      if (!parent) return NodeFilter.FILTER_REJECT;
      if (parent.closest(SKIP_SELECTOR)) return NodeFilter.FILTER_REJECT;
      // 检查祖先链上是否有隐藏元素
      let cur: Element | null = parent;
      while (cur && cur !== rootEl) {
        if (isHidden(cur)) return NodeFilter.FILTER_REJECT;
        cur = cur.parentElement;
      }
      return NodeFilter.FILTER_ACCEPT;
    },
  });

  let node: Node | null = walker.nextNode();
  while (node) {
    const t = node as Text;
    const raw = t.data;
    const collapsed = collapseRaw(raw);
    if (collapsed.trim() !== '') {
      const block = nearestBlock(t, rootEl);
      const hasSep = segments.length > 0 && block !== lastBlock;
      const normText = (hasSep ? ' ' : '') + collapsed;
      const seg: TextSegment = {
        node: t,
        rawStart: rawLength,
        rawLen: raw.length,
        normStart: text.length,
        normEnd: text.length + normText.length,
        hasSep,
        rawText: raw,
        normText,
      };
      segments.push(seg);
      byNode.set(t, seg);
      text += normText;
      rawLength += raw.length;
      lastBlock = block;
    } else {
      rawLength += raw.length;
    }
    node = walker.nextNode();
  }

  return { rootDoc, rootEl, text, segments, byNode, rawLength };
}

interface SegmentMaps {
  r2n: number[];
  n2r: number[];
  collapseLen: number;
}

const mapCache = new WeakMap<TextSegment, SegmentMaps>();

function getMaps(seg: TextSegment): SegmentMaps {
  const cached = mapCache.get(seg);
  if (cached) return cached;
  const raw = seg.rawText;
  const r2n = new Array<number>(raw.length + 1).fill(0);
  const outChars: number[] = [];
  let out = 0;
  let i = 0;
  r2n[0] = 0;
  while (i < raw.length) {
    const ch = raw[i];
    if (/\s/.test(ch)) {
      let j = i + 1;
      while (j < raw.length && /\s/.test(raw[j])) j++;
      // r2n[i] 已由上一轮写好（run 之前）
      outChars.push(i);
      out++;
      for (let k = i + 1; k <= j; k++) r2n[k] = out;
      i = j;
    } else {
      outChars.push(i);
      out++;
      r2n[i + 1] = out;
      i++;
    }
  }
  const n2r = outChars.slice();
  n2r.push(raw.length);
  const maps: SegmentMaps = { r2n, n2r, collapseLen: outChars.length };
  mapCache.set(seg, maps);
  return maps;
}

/** 归一化偏移（段内，含 sep 偏移）→ raw 偏移（段内） */
export function normToRawInSeg(seg: TextSegment, i: number): number {
  const maps = getMaps(seg);
  const local = i - (seg.hasSep ? 1 : 0);
  if (local <= 0) return 0;
  if (local >= maps.collapseLen) return seg.rawText.length;
  return maps.n2r[local];
}

/** raw 偏移（段内）→ 归一化偏移（段内） */
export function rawToNormInSeg(seg: TextSegment, r: number): number {
  const maps = getMaps(seg);
  const rr = Math.max(0, Math.min(r, seg.rawText.length));
  return maps.r2n[rr] + (seg.hasSep ? 1 : 0);
}

/** 找到包含给定归一化偏移的段下标（二分 normStart） */
export function segIndexAt(index: TextIndex, normOffset: number): number {
  const segs = index.segments;
  if (segs.length === 0) return -1;
  let lo = 0;
  let hi = segs.length - 1;
  let ans = 0;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (segs[mid].normStart <= normOffset) {
      ans = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return ans;
}

export interface TextPoint {
  node: Text;
  offset: number;
}

/** normOffset → DOM 点 */
export function offsetToPoint(index: TextIndex, normOffset: number): TextPoint | null {
  const segs = index.segments;
  if (segs.length === 0) return null;
  const off = Math.max(0, Math.min(normOffset, index.text.length));
  if (off === index.text.length) {
    const last = segs[segs.length - 1];
    return { node: last.node, offset: last.rawText.length };
  }
  const si = segIndexAt(index, off);
  const seg = segs[si];
  if (off < seg.normStart) return { node: seg.node, offset: 0 };
  const local = Math.min(off - seg.normStart, seg.normText.length);
  return { node: seg.node, offset: normToRawInSeg(seg, local) };
}

/** (container, offset) → normOffset */
export function pointToOffset(index: TextIndex, container: Node, offset: number): number | null {
  if (index.segments.length === 0) return null;
  if (container.nodeType === 3) {
    const seg = index.byNode.get(container as Text);
    if (!seg) return null;
    const rawOff = Math.max(0, Math.min(offset, seg.rawText.length));
    return seg.normStart + rawToNormInSeg(seg, rawOff);
  }
  if (container.nodeType === 1) {
    // 校验 container 在 root 内
    if (container !== index.rootEl && !index.rootEl.contains(container)) return null;
    const doc = index.rootDoc;
    for (const seg of index.segments) {
      const range = doc.createRange();
      range.selectNodeContents(seg.node);
      let cmp = 0;
      try {
        cmp = range.comparePoint(container, offset);
      } catch {
        cmp = 0;
      }
      if (cmp <= 0) return seg.normStart;
    }
    return index.text.length;
  }
  return null;
}

export function rangeToOffsets(index: TextIndex, range: Range): { start: number; end: number } | null {
  const start = pointToOffset(index, range.startContainer, range.startOffset);
  const end = pointToOffset(index, range.endContainer, range.endOffset);
  if (start === null || end === null) return null;
  if (start === end) return { start, end };
  return start < end ? { start, end } : { start: end, end: start };
}

export function offsetsToRange(index: TextIndex, start: number, end: number): Range | null {
  if (end <= start) return null;
  const s = Math.max(0, Math.min(start, index.text.length));
  const e = Math.max(0, Math.min(end, index.text.length));
  if (e <= s) return null;
  const sp = offsetToPoint(index, s);
  const ep = offsetToPoint(index, e);
  if (!sp || !ep) return null;
  try {
    const range = index.rootDoc.createRange();
    range.setStart(sp.node, sp.offset);
    range.setEnd(ep.node, ep.offset);
    return range;
  } catch {
    return null;
  }
}
