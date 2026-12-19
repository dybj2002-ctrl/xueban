// 锚点生成与三级降级解析（exact → fuzzy → stale），绝不误标到别的段落。
import type { Anchor } from './types';
import { TextIndex, rangeToOffsets, offsetsToRange, normalizeText } from './textIndex';

export type ResolveStatus = 'exact' | 'fuzzy' | 'stale';

export interface AnchorResolution {
  status: ResolveStatus;
  range: Range | null;
  score: number;
}

export const ANCHOR_CONTEXT_LEN = 30;

/** 短引文阈值（< ANCHOR_SHORT_LEN 字）必须更强上下文才接受 */
export const ANCHOR_SHORT_LEN = 6;
export const ANCHOR_SCORE_STRONG = 8;
export const ANCHOR_SCORE_WEAK = 4;
export const ANCHOR_SHORT_SCORE = 10;
export const ANCHOR_NEAR_DISTANCE = 40;

/** 由可见文本索引 + 选区 Range 生成锚点（写读同源） */
export function buildAnchor(index: TextIndex, range: Range, fingerprint: string): Anchor | null {
  const off = rangeToOffsets(index, range);
  if (!off) return null;
  let start = Math.max(0, Math.min(off.start, index.text.length));
  let end = Math.max(0, Math.min(off.end, index.text.length));
  if (end <= start) return null;
  const raw = index.text.slice(start, end);
  const leading = raw.length - raw.replace(/^ +/, '').length;
  let quote = raw.trim();
  if (!quote) return null;
  start += leading;
  end = start + quote.length;
  quote = index.text.slice(start, end);
  return {
    quote,
    prefix: index.text.slice(Math.max(0, start - ANCHOR_CONTEXT_LEN), start),
    suffix: index.text.slice(end, Math.min(index.text.length, end + ANCHOR_CONTEXT_LEN)),
    startOffset: start,
    endOffset: end,
    fingerprint,
    createdAt: Date.now(),
  };
}

export function lcsPrefix(a: string, b: string): number {
  let n = 0;
  const len = Math.min(a.length, b.length);
  while (n < len && a[n] === b[n]) n++;
  return n;
}

export function lcsSuffix(a: string, b: string): number {
  let n = 0;
  const len = Math.min(a.length, b.length);
  while (n < len && a[a.length - 1 - n] === b[b.length - 1 - n]) n++;
  return n;
}

interface Candidate {
  pos: number;
  score: number;
  distance: number;
}

function findAll(haystack: string, needle: string): number[] {
  const out: number[] = [];
  if (!needle) return out;
  let from = 0;
  while (from <= haystack.length - needle.length) {
    const p = haystack.indexOf(needle, from);
    if (p < 0) break;
    out.push(p);
    from = p + 1; // 允许重叠
  }
  return out;
}

/** 三级降级重定位：exact（同位置直取）→ fuzzy（引文+上下文打分）→ stale */
export function resolveAnchor(index: TextIndex, anchor: Anchor): AnchorResolution {
  const text = index.text;
  const quote = anchor.quote;

  // ---------- 1. exact ----------
  if (
    quote.length > 0 &&
    anchor.startOffset >= 0 &&
    anchor.endOffset > anchor.startOffset &&
    anchor.endOffset <= text.length &&
    text.slice(anchor.startOffset, anchor.endOffset) === quote
  ) {
    const range = offsetsToRange(index, anchor.startOffset, anchor.endOffset);
    if (range) {
      // 上下文分（仅诊断，不影响 exact 判定）
      const pre = text.slice(Math.max(0, anchor.startOffset - ANCHOR_CONTEXT_LEN), anchor.startOffset);
      const suf = text.slice(anchor.endOffset, Math.min(text.length, anchor.endOffset + ANCHOR_CONTEXT_LEN));
      const ctxScore = lcsSuffix(pre, anchor.prefix) + lcsPrefix(suf, anchor.suffix);
      return { status: 'exact', range, score: 100 + Math.min(ctxScore, 0) };
    }
  }

  // ---------- 2. fuzzy ----------
  if (!quote) return { status: 'stale', range: null, score: 0 };
  const positions = findAll(text, quote);
  if (positions.length === 0) return { status: 'stale', range: null, score: 0 };

  const candidates: Candidate[] = positions.map((p) => {
    const before = text.slice(Math.max(0, p - ANCHOR_CONTEXT_LEN), p);
    const after = text.slice(p + quote.length, Math.min(text.length, p + quote.length + ANCHOR_CONTEXT_LEN));
    const score = lcsSuffix(before, anchor.prefix) + lcsPrefix(after, anchor.suffix);
    return { pos: p, score, distance: Math.abs(p - anchor.startOffset) };
  });
  candidates.sort((a, b) => (b.score !== a.score ? b.score - a.score : a.distance - b.distance));

  const best = candidates[0];
  let accept = false;
  if (quote.length >= ANCHOR_SHORT_LEN) {
    if (positions.length === 1) accept = true;
    else if (
      best.score >= ANCHOR_SCORE_STRONG ||
      (best.score >= ANCHOR_SCORE_WEAK && best.distance <= ANCHOR_NEAR_DISTANCE)
    ) {
      accept = true;
    }
  } else {
    // 短引文误标风险高：必须有强上下文
    accept = best.score >= ANCHOR_SHORT_SCORE;
  }
  if (!accept) return { status: 'stale', range: null, score: 0 };

  const range = offsetsToRange(index, best.pos, best.pos + quote.length);
  if (!range) return { status: 'stale', range: null, score: 0 };
  return { status: 'fuzzy', range, score: best.score };
}
