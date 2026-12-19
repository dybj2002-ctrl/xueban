/// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { buildTextIndex, offsetsToRange, rangeToOffsets, type TextIndex } from '../textIndex';
import { buildAnchor, resolveAnchor } from '../anchor';

function makeIndex(html: string): TextIndex {
  document.body.innerHTML = `<div id="xb-doc-root">${html}</div>`;
  const root = document.getElementById('xb-doc-root') as Element;
  return buildTextIndex(document, root);
}

function anchorAt(idx: TextIndex, quote: string, occurrence = 0, fp = 'fp-1') {
  let pos = -1;
  let from = 0;
  for (let i = 0; i <= occurrence; i++) {
    pos = idx.text.indexOf(quote, from);
    from = pos + 1;
  }
  expect(pos).toBeGreaterThanOrEqual(0);
  const range = offsetsToRange(idx, pos, pos + quote.length)!;
  const anchor = buildAnchor(idx, range, fp);
  expect(anchor).not.toBeNull();
  return anchor!;
}

describe('anchor', () => {
  it('buildAnchor 生成引文、前后文与偏移（trim 后偏移回退）', () => {
    const idx = makeIndex('<p>前面的话：Cycles 低采样 是渲染参数。</p>');
    const anchor = anchorAt(idx, 'Cycles 低采样');
    expect(anchor.quote).toBe('Cycles 低采样');
    expect(anchor.prefix.endsWith('前面的话：')).toBe(true);
    expect(anchor.suffix.startsWith(' 是渲染参数')).toBe(true);
    expect(idx.text.slice(anchor.startOffset, anchor.endOffset)).toBe(anchor.quote);
  });

  it('同文档 exact 命中', () => {
    const idx = makeIndex('<p>开头 Cycles 低采样 是指采样数很低。</p>');
    const anchor = anchorAt(idx, 'Cycles 低采样');
    const res = resolveAnchor(idx, anchor);
    expect(res.status).toBe('exact');
    expect(res.range?.toString()).toBe('Cycles 低采样');
  });

  it('前文插入内容导致偏移变化 → fuzzy 命中且 startOffset 更新', () => {
    const idx1 = makeIndex('<p>开头 Cycles 低采样 是指采样数很低。</p>');
    const anchor = anchorAt(idx1, 'Cycles 低采样');
    const idx2 = makeIndex('<p>新增了一段说明文字。开头 Cycles 低采样 是指采样数很低。</p>');
    const res = resolveAnchor(idx2, anchor);
    expect(res.status).toBe('fuzzy');
    expect(res.range?.toString()).toBe('Cycles 低采样');
    const newPos = idx2.text.indexOf('Cycles 低采样');
    expect(newPos).not.toBe(anchor.startOffset);
    expect(idx2.text.slice(anchor.startOffset, anchor.endOffset)).not.toBe(anchor.quote);
  });

  it('原句被删除 → stale', () => {
    const idx1 = makeIndex('<p>这一段包含目标句子 目标引文在这里 用于测试。另外一段。</p>');
    const anchor = anchorAt(idx1, '目标引文在这里');
    const idx2 = makeIndex('<p>这一段已经完全改写，目标内容被删除了。另外一段。</p>');
    const res = resolveAnchor(idx2, anchor);
    expect(res.status).toBe('stale');
    expect(res.range).toBeNull();
  });

  it('两处相同引文时按上下文打分选中原来的那一处', () => {
    const html = '<p>第一处：苹果 是一种常见的水果。</p><p>第二处：苹果 是一种常见的水果。</p>';
    const idx1 = makeIndex(html);
    const anchor = anchorAt(idx1, '苹果 是一种常见的水果', 1);
    // 前面插入文字，使偏移失效；两处候选都仍在
    const html2 = '<p>导语：先看两个例子。</p><p>第一处：苹果 是一种常见的水果。</p><p>第二处：苹果 是一种常见的水果。</p>';
    const idx2 = makeIndex(html2);
    const res = resolveAnchor(idx2, anchor);
    expect(res.status).toBe('fuzzy');
    expect(res.range?.toString()).toBe('苹果 是一种常见的水果');
    // 选中的应是第二处（"第二处：" 后面的那个），而不是第一处
    const secondPos = idx2.text.indexOf('第二处：') + '第二处：'.length;
    const firstPos = idx2.text.indexOf('第一处：') + '第一处：'.length;
    expect(res.range).not.toBeNull();
    const r = res.range as Range;
    const off = rangeToOffsets(idx2, r)!;
    expect(off.start).toBe(secondPos);
    expect(off.start).not.toBe(firstPos);
    expect(res.score).toBeGreaterThan(0);
  });

  it('短引文（<6 字）无上下文时拒绝误标（stale）', () => {
    const idx = makeIndex('<p>这里有一个词组 苹果 出现在这里，以及另一个 苹果 也出现在别处。</p>');
    const manualAnchor = {
      quote: '苹果',
      prefix: '',
      suffix: '',
      startOffset: 0,
      endOffset: 2,
      fingerprint: 'fp',
      createdAt: 1,
    };
    const res = resolveAnchor(idx, manualAnchor);
    expect(res.status).toBe('stale');
  });

  it('短引文在强上下文支持下可 fuzzy 定位', () => {
    const html = '<p>甲乙丙丁戊己庚辛 苹果 子丑寅卯辰巳午未申酉。</p>';
    const idx1 = makeIndex(html);
    const anchor = anchorAt(idx1, '苹果');
    expect(anchor.prefix.length).toBeGreaterThan(0);
    expect(anchor.suffix.length).toBeGreaterThan(0);
    const idx2 = makeIndex(`<p>前置说明。甲乙丙丁戊己庚辛 苹果 子丑寅卯辰巳午未申酉。</p>`);
    const res = resolveAnchor(idx2, anchor);
    expect(res.status).toBe('fuzzy');
    expect(res.range?.toString()).toBe('苹果');
  });

  it('引文为空时 buildAnchor 返回 null', () => {
    const idx = makeIndex('<p>   </p>');
    const range = offsetsToRange(idx, 0, 1);
    const anchor = buildAnchor(idx, range ?? document.createRange(), 'fp');
    expect(anchor).toBeNull();
  });
});
