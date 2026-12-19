/// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import {
  buildTextIndex,
  normalizeText,
  offsetsToRange,
  rangeToOffsets,
  pointToOffset,
  type TextIndex,
} from '../textIndex';

function makeIndex(html: string): TextIndex {
  document.body.innerHTML = `<div id="xb-doc-root">${html}</div>`;
  const root = document.getElementById('xb-doc-root') as Element;
  return buildTextIndex(document, root);
}

describe('textIndex', () => {
  it('块级元素之间插入单个分隔空格', () => {
    const idx = makeIndex('<p>foo</p><p>bar</p>');
    expect(idx.text).toBe('foo bar');
  });

  it('同一块内行内元素之间不额外插入空格', () => {
    const idx = makeIndex('<p>hello <b>world</b></p>');
    expect(idx.text).toBe('hello world');
  });

  it('折叠连续空白并去除零宽字符', () => {
    expect(normalizeText('a\u200b   b\n\tc')).toBe('a b c');
    const idx = makeIndex('<p>a   b\n c</p>');
    expect(idx.text).toBe('a b c');
  });

  it('跳过 script/style/noscript/svg', () => {
    const idx = makeIndex(
      '<p>正文</p><script>var secret = 1;</script><style>.x{color:red}</style><noscript>no</noscript><svg><text>svgtext</text></svg><p>结尾</p>',
    );
    expect(idx.text).toBe('正文 结尾');
    expect(idx.text).not.toContain('secret');
    expect(idx.text).not.toContain('svgtext');
  });

  it('rangeToOffsets 与 offsetsToRange 往返一致', () => {
    const idx = makeIndex('<p>你好世界 hello world</p>');
    const seg = idx.segments[0];
    const r = document.createRange();
    r.setStart(seg.node, 2);
    r.setEnd(seg.node, 6);
    const off = rangeToOffsets(idx, r);
    expect(off).not.toBeNull();
    expect(idx.text.slice(off!.start, off!.end)).toBe('世界 h');
    const r2 = offsetsToRange(idx, off!.start, off!.end);
    expect(r2).not.toBeNull();
    expect(r2!.toString()).toBe('世界 h');
  });

  it('跨段落选区得到含分隔空格的引文', () => {
    const idx = makeIndex('<p>alpha beta</p><p>gamma delta</p>');
    expect(idx.text).toBe('alpha beta gamma delta');
    const first = idx.segments[0].node;
    const second = idx.segments[1].node;
    const r = document.createRange();
    r.setStart(first, 6); // beta
    r.setEnd(second, 5); // gamma
    const off = rangeToOffsets(idx, r)!;
    expect(idx.text.slice(off.start, off.end)).toBe('beta gamma');
  });

  it('pointToOffset 支持元素容器边界', () => {
    const idx = makeIndex('<p>one</p><p>two</p>');
    const root = idx.rootEl;
    const firstP = root.firstElementChild as Element;
    // root 的子节点边界：指向第二个 <p> 之前 = 第一段之后（含分隔空格前的位置）
    const off = pointToOffset(idx, root, 1);
    expect(off).toBe(idx.segments[0].normEnd);
    // 第一段元素内部起点
    expect(pointToOffset(idx, firstP, 0)).toBe(0);
  });

  it('offsetsToRange 对空区间返回 null', () => {
    const idx = makeIndex('<p>abc</p>');
    expect(offsetsToRange(idx, 1, 1)).toBeNull();
    expect(offsetsToRange(idx, 2, 1)).toBeNull();
  });

  it('offsetsToRange 边界可映射到文本末尾', () => {
    const idx = makeIndex('<p>abc</p><p>def</p>');
    const range = offsetsToRange(idx, 0, idx.text.length)!;
    expect(range.toString()).toBe('abcdef');
  });
});
