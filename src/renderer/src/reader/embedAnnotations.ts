// 批注写入原文档（HTML）：正文只插入角标 sup（hover 弹出内容，纯 CSS 无脚本），
// 全部实质内容汇总到文末区块。基于原始 HTML 解析定位，不依赖应用内的清洗 DOM。
// 关键不变量：所有插入节点都带 data-xb-skip / data-xb-ann，TextIndex 会跳过它们，
// 因此写入前后的可见文本流完全一致，已有锚点偏移保持稳定。
import type { Annotation } from '@shared/types';
import { buildTextIndex } from '@shared/textIndex';
import { resolveAnchor } from '@shared/anchor';
import { answerMarkdownToHtml, answerMarkdownToInlineHtml } from '../lib/answerMarkdown';

export const ANN_MARKER_SEL = 'sup[data-xb-ann]';
export const ANN_END_SEL = '[data-xb-ann-end]';
export const ANN_STYLE_SEL = 'style[data-xb-ann-style]';
export const ANN_ARTIFACT_SEL = `${ANN_MARKER_SEL},${ANN_END_SEL},${ANN_STYLE_SEL}`;

export interface EmbedBuildResult {
  html: string;
  /** 成功插入角标的批注数 */
  applied: number;
  /** 锚点失效、未能插入的批注数 */
  skipped: number;
}

function truncate(s: string, n: number): string {
  return s.length > n ? s.slice(0, n) + '…' : s;
}

function hasEmbedMarkers(raw: string): boolean {
  return raw.includes('data-xb-ann=') || raw.includes('data-xb-ann-end') || raw.includes('data-xb-ann-style');
}

/** 原始 HTML 中是否含有学伴批注标记（轻量字符串判断） */
export function rawHasEmbedMarkers(raw: string): boolean {
  return hasEmbedMarkers(raw);
}

function makeEl(doc: Document, tag: string, className?: string): HTMLElement {
  const el = doc.createElement(tag);
  if (className) el.className = className;
  return el;
}

/** 构建角标 sup（含 hover 弹层） */
function buildMarker(doc: Document, ann: Annotation): HTMLElement {
  const sup = doc.createElement('sup');
  sup.className = 'xb-ann';
  sup.setAttribute('data-xb-ann', ann.id);
  sup.setAttribute('data-xb-skip', '');
  sup.setAttribute('data-ann-num', String(ann.number));
  sup.appendChild(doc.createTextNode(`[${ann.number}]`));

  const pop = makeEl(doc, 'span', 'xb-ann-pop');
  pop.setAttribute('data-xb-skip', '');
  const q = makeEl(doc, 'span', 'xb-ann-q');
  q.textContent = `问：${truncate(ann.snapshot.question, 120)}`;
  pop.appendChild(q);
  const quote = makeEl(doc, 'span', 'xb-ann-quote');
  quote.textContent = `原文：${truncate(ann.snapshot.quote, 80)}`;
  pop.appendChild(quote);
  const a = makeEl(doc, 'span', 'xb-ann-a');
  // 弹层位于段落内的 <sup> 里：必须只含短语内容（行内版渲染），否则块级标签会把原段落拆开
  a.innerHTML = answerMarkdownToInlineHtml(ann.snapshot.answerText);
  pop.appendChild(a);
  sup.appendChild(pop);
  return sup;
}

/** 构建文末「参考与备注」区块（按编号排序，全部实质内容都在这里） */
function buildEndSection(doc: Document, anns: Annotation[]): HTMLElement {
  const section = makeEl(doc, 'section', 'xb-ann-end');
  section.setAttribute('data-xb-ann-end', '');
  section.setAttribute('data-xb-skip', '');
  const h = makeEl(doc, 'h2');
  h.textContent = '参考与备注（学伴批注）';
  section.appendChild(h);
  const sorted = [...anns].sort((a, b) => a.number - b.number);
  for (const ann of sorted) {
    const item = makeEl(doc, 'div', 'xb-ann-item');
    item.setAttribute('data-ann-id', ann.id);
    const head = makeEl(doc, 'div', 'xb-ann-item-head');
    const num = makeEl(doc, 'span', 'xb-ann-num');
    num.textContent = `[${ann.number}]`;
    head.appendChild(num);
    const quote = makeEl(doc, 'span', 'xb-ann-quote');
    quote.textContent = truncate(ann.snapshot.quote, 80);
    head.appendChild(quote);
    item.appendChild(head);
    const q = makeEl(doc, 'div', 'xb-ann-q');
    q.textContent = `问：${ann.snapshot.question}`;
    item.appendChild(q);
    const a = makeEl(doc, 'div', 'xb-ann-a');
    a.innerHTML = answerMarkdownToHtml(ann.snapshot.answerText);
    item.appendChild(a);
    section.appendChild(item);
  }
  return section;
}

/** 写入文件的角标 / 文末区块样式（纯 CSS，无脚本；hover 弹层在浏览器与应用内都可显示） */
const ANN_STYLE_TEXT = `
.xb-ann{position:relative;cursor:pointer;color:#b4622d;font-weight:600;font-size:.72em;margin:0 2px;font-style:normal;}
.xb-ann .xb-ann-pop{display:none;position:absolute;bottom:1.6em;left:0;width:min(440px,72vw);max-height:300px;overflow:auto;background:#fffdf8;color:#2b2620;border:1px solid #d8d0c0;border-radius:10px;box-shadow:0 8px 28px rgba(0,0,0,.25);padding:12px 14px;font-size:13px;line-height:1.7;font-weight:400;letter-spacing:normal;text-align:left;z-index:2147483646;}
.xb-ann:hover .xb-ann-pop,.xb-ann:focus-within .xb-ann-pop{display:block;}
.xb-ann .xb-ann-q{color:#8a6d3b;margin-bottom:4px;display:block;}
.xb-ann .xb-ann-quote{color:#6b6252;font-size:12px;display:block;margin-bottom:6px;}
.xb-ann .xb-ann-a{display:block;}
.xb-ann .xb-ann-a code{background:#f3efe6;padding:1px 4px;border-radius:3px;font-size:12px;white-space:pre-wrap;}
.xb-ann-end{margin:40px 0 12px;padding:18px 22px;border-top:2px solid #b9ad97;font-size:14px;line-height:1.75;}
.xb-ann-end h2{font-size:1.1em;margin:0 0 12px;color:#4a4030;}
.xb-ann-item{margin:12px 0;padding-bottom:10px;border-bottom:1px dashed #d8d0c0;}
.xb-ann-item:last-child{border-bottom:none;}
.xb-ann-item-head{margin-bottom:4px;}
.xb-ann-num{font-weight:700;color:#b4622d;margin-right:6px;}
.xb-ann .xb-ann-quote,.xb-ann-item .xb-ann-quote{color:#6b6252;}
.xb-ann-item .xb-ann-q{color:#8a6d3b;margin:4px 0;}
.xb-ann-item .xb-ann-a p{margin:.35em 0;}
.xb-ann-item .xb-ann-a pre{background:#f3efe6;padding:8px;border-radius:6px;overflow:auto;}
.xb-ann-item .xb-ann-a code{background:#f3efe6;padding:1px 4px;border-radius:3px;}
@media (prefers-color-scheme: dark){
  .xb-ann .xb-ann-pop{background:#211e1a;color:#e9e2d6;border-color:#4a4438;}
  .xb-ann .xb-ann-a pre,.xb-ann .xb-ann-a code{background:#2e2a24;}
  .xb-ann-end{border-top-color:#5a5244;}
  .xb-ann-end h2{color:#cfc6b4;}
  .xb-ann-item{border-bottom-color:#4a4438;}
}`;

/** 移除全部学伴批注痕迹（角标、文末区块、样式块） */
export function stripEmbeddedHtml(raw: string): string {
  const dom = new DOMParser().parseFromString(raw, 'text/html');
  dom.querySelectorAll(ANN_ARTIFACT_SEL).forEach((el) => el.remove());
  return '<!DOCTYPE html>\n' + dom.documentElement.outerHTML;
}

/**
 * 把批注写入原始 HTML：
 * 1. 先剥离既有批注节点（幂等，可重复写入）；
 * 2. 对每条批注在「原始文档文本流」上解析锚点并插入角标（从文末往前插，避免同点序号倒序）；
 * 3. 在 body 末尾追加「参考与备注」区块与样式块；
 * 4. 确保 <meta charset="utf-8">（写回统一为 UTF-8）。
 * 所有插入节点带 data-xb-skip / data-xb-ann，不改变可见文本流与锚点偏移。
 */
export function buildEmbeddedHtml(raw: string, annotations: Annotation[]): EmbedBuildResult {
  const dom = new DOMParser().parseFromString(raw, 'text/html');
  const body = dom.body;
  if (!body) return { html: raw, applied: 0, skipped: annotations.length };

  // 1. 幂等剥离
  dom.querySelectorAll(ANN_ARTIFACT_SEL).forEach((el) => el.remove());

  // 2. 逐条解析锚点（每次重建索引：data-xb-skip 节点不进入文本流，偏移恒定）
  type Plan = { ann: Annotation; container: Node; offset: number };
  const plans: Plan[] = [];
  let skipped = 0;
  for (const ann of annotations) {
    const idx = buildTextIndex(dom, body);
    const res = resolveAnchor(idx, ann.anchor);
    if (res.status === 'stale' || !res.range) {
      skipped++;
      continue;
    }
    const range = res.range;
    range.collapse(false); // 折叠到选区末尾
    plans.push({ ann, container: range.startContainer, offset: range.startOffset });
  }

  // 同一插入点会叠加多个角标：Range.insertNode 总是把新节点插到该点已有节点之前，
  // 因此「按文档位置从后往前」插入，同一插入点按编号降序插入——最终左到右即为编号升序。
  const ordered = [...plans].sort((a, b) => {
    if (a.container === b.container) {
      if (a.offset === b.offset) return b.ann.number - a.ann.number;
      return b.offset - a.offset;
    }
    const pos = a.container.compareDocumentPosition(b.container);
    const aBefore = (pos & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
    return aBefore ? 1 : -1; // 文档位置靠后的先插
  });
  for (const plan of ordered) {
    const sup = buildMarker(dom, plan.ann);
    try {
      const range = dom.createRange();
      range.setStart(plan.container, Math.min(plan.offset, textLen(plan.container)));
      range.collapse(true);
      range.insertNode(sup);
    } catch {
      skipped++;
      continue;
    }
  }

  // 以实际插入 DOM 的角标为准统计（与索引偏移无关）
  const insertedIds = new Set(
    Array.from(dom.querySelectorAll(ANN_MARKER_SEL)).map((el) => el.getAttribute('data-xb-ann')),
  );
  const insertedAnns = annotations.filter((a) => insertedIds.has(a.id));

  // 3. 文末区块 + 样式（仅当有成功插入的批注时）
  if (insertedAnns.length > 0) {
    body.appendChild(buildEndSection(dom, insertedAnns));
    const styleEl = dom.createElement('style');
    styleEl.setAttribute('data-xb-ann-style', '');
    styleEl.textContent = ANN_STYLE_TEXT;
    const head = dom.head ?? dom.documentElement;
    head.appendChild(styleEl);
  }

  // 4. 统一 UTF-8：移除旧 charset 声明，插入标准 meta
  dom.querySelectorAll('meta[charset], meta[http-equiv]').forEach((el) => {
    const equiv = (el.getAttribute('http-equiv') || '').toLowerCase();
    if (el.hasAttribute('charset') || equiv === 'content-type') el.remove();
  });
  const meta = dom.createElement('meta');
  meta.setAttribute('charset', 'utf-8');
  if (dom.head) dom.head.insertBefore(meta, dom.head.firstChild);
  else dom.documentElement.insertBefore(meta, dom.body);

  return { html: '<!DOCTYPE html>\n' + dom.documentElement.outerHTML, applied: insertedAnns.length, skipped };
}

function textLen(node: Node): number {
  return node.nodeType === 3 ? (node as Text).data.length : (node as Element).childNodes.length;
}
