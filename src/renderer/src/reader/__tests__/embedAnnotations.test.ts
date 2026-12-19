// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import type { Annotation } from '@shared/types';
import { buildTextIndex } from '@shared/textIndex';
import { buildEmbeddedHtml, stripEmbeddedHtml, rawHasEmbedMarkers } from '../embedAnnotations';

const RAW = [
  '<!DOCTYPE html>',
  '<html><head><title>测试文档</title><meta charset="gb2312"></head>',
  '<body>',
  '<h1>测试标题</h1>',
  '<p id="p1">第一段讲远程算力的堵漏法案与风险。</p>',
  '<p id="p2">第二段讲渲染管线与光栅化细节。</p>',
  '</body></html>',
].join('\n');

function docText(html: string): string {
  const dom = new DOMParser().parseFromString(html, 'text/html');
  return buildTextIndex(dom, dom.body).text;
}

function makeAnchor(html: string, quote: string): Annotation['anchor'] {
  const dom = new DOMParser().parseFromString(html, 'text/html');
  const text = buildTextIndex(dom, dom.body).text;
  const pos = text.indexOf(quote);
  if (pos < 0) throw new Error('quote not found: ' + quote);
  return {
    quote,
    prefix: text.slice(Math.max(0, pos - 30), pos),
    suffix: text.slice(pos + quote.length, pos + quote.length + 30),
    startOffset: pos,
    endOffset: pos + quote.length,
    fingerprint: 'fp0',
    createdAt: Date.now(),
  };
}

let seq = 0;
function makeAnn(html: string, quote: string, overrides: Partial<Annotation> = {}): Annotation {
  seq++;
  return {
    id: `ann-${seq}`,
    questionId: `q-${seq}`,
    libraryId: 'lib',
    relPath: '01-测试.html',
    docKey: 'd-test',
    anchor: makeAnchor(html, quote),
    form: 'footnote',
    number: seq,
    snapshot: {
      quote,
      question: `什么是「${quote}」？`,
      answerText: '回答要点：\n1. 定义与背景\n2. 具体机制\n\n补充说明 `code` 与 **强调**。',
    },
    createdAt: Date.now(),
    updatedAt: Date.now(),
    ...overrides,
  };
}

describe('buildEmbeddedHtml（批注写入原文档）', () => {
  it('插入角标 + 文末区块，且可见文本流与写入前完全一致', () => {
    const before = docText(RAW);
    const anns = [makeAnn(RAW, '远程算力的堵漏法案'), makeAnn(RAW, '渲染管线与光栅化', { form: 'margin' })];
    const result = buildEmbeddedHtml(RAW, anns);
    expect(result.applied).toBe(2);
    expect(result.skipped).toBe(0);
    expect(result.html).toContain('data-xb-ann=');
    expect(result.html).toContain('data-xb-ann-end');
    expect(result.html).toContain('参考与备注（学伴批注）');
    expect(result.html).toContain('<h2>参考与备注（学伴批注）</h2>');
    // 文本流不变（所有插入节点都带 data-xb-skip）
    expect(docText(result.html)).toBe(before);
  });

  it('角标带 data-xb-skip 且 hover 弹层包含问题与回答内容', () => {
    const ann = makeAnn(RAW, '远程算力的堵漏法案');
    const result = buildEmbeddedHtml(RAW, [ann]);
    expect(result.html).toMatch(/<sup class="xb-ann" data-xb-ann="ann-\d+" data-xb-skip=""/);
    expect(result.html).toContain('xb-ann-pop');
    expect(result.html).toContain('什么是「远程算力的堵漏法案」？');
    expect(result.html).toContain('<li>定义与背景</li>');
    expect(result.html).toContain('<strong>强调</strong>');
  });

  it('重复写入幂等：不产生重复角标与重复文末区块', () => {
    const anns = [makeAnn(RAW, '远程算力的堵漏法案'), makeAnn(RAW, '渲染管线与光栅化')];
    const first = buildEmbeddedHtml(RAW, anns);
    const second = buildEmbeddedHtml(first.html, anns);
    expect(second.applied).toBe(2);
    expect(second.skipped).toBe(0);
    expect((second.html.match(/data-xb-ann="ann-/g) || []).length).toBe(2);
    expect((second.html.match(/data-xb-ann-end/g) || []).length).toBe(1);
  });

  it('锚点失效的批注跳过并在结果中报告', () => {
    const ann = makeAnn(RAW, '远程算力的堵漏法案');
    ann.anchor.quote = '这句话原文里不存在';
    ann.anchor.startOffset = 99999;
    ann.anchor.endOffset = 100100;
    const result = buildEmbeddedHtml(RAW, [ann]);
    expect(result.applied).toBe(0);
    expect(result.skipped).toBe(1);
    expect(result.html).not.toContain('data-xb-ann=');
    expect(result.html).not.toContain('data-xb-ann-end');
  });

  it('确保 <meta charset="utf-8"> 且移除旧编码声明', () => {
    const ann = makeAnn(RAW, '远程算力的堵漏法案');
    const result = buildEmbeddedHtml(RAW, [ann]);
    expect(result.html).toMatch(/<meta charset="utf-8">/);
    expect(result.html).not.toContain('gb2312');
  });

  it('同一插入点多个角标左到右按编号升序', () => {
    const a1 = makeAnn(RAW, '堵漏法案', { number: 1 });
    const a2 = makeAnn(RAW, '堵漏法案', { number: 2 });
    const result = buildEmbeddedHtml(RAW, [a1, a2]);
    const nums = [...result.html.matchAll(/data-ann-num="(\d+)"/g)].map((x) => x[1]);
    expect(nums).toEqual(['1', '2']);
    expect(result.html.indexOf('data-ann-num="1"')).toBeLessThan(result.html.indexOf('data-ann-num="2"'));
  });

  it('stripEmbeddedHtml 移除全部批注痕迹并保留原文', () => {
    const anns = [makeAnn(RAW, '远程算力的堵漏法案'), makeAnn(RAW, '渲染管线与光栅化')];
    const embedded = buildEmbeddedHtml(RAW, anns);
    expect(rawHasEmbedMarkers(embedded.html)).toBe(true);
    const stripped = stripEmbeddedHtml(embedded.html);
    expect(stripped).not.toContain('data-xb-ann');
    expect(stripped).not.toContain('xb-ann-pop');
    expect(stripped).not.toContain('参考与备注（学伴批注）');
    expect(stripped).toContain('第一段讲远程算力的堵漏法案与风险。');
    expect(stripped).toContain('第二段讲渲染管线与光栅化细节。');
    expect(rawHasEmbedMarkers(stripped)).toBe(false);
  });

  it('文末区块条目按编号排序且每条含引文/问题/回答', () => {
    const a2 = makeAnn(RAW, '渲染管线与光栅化', { number: 2 });
    const a1 = makeAnn(RAW, '远程算力的堵漏法案', { number: 1 });
    const result = buildEmbeddedHtml(RAW, [a2, a1]);
    const endHtml = result.html.slice(result.html.indexOf('data-xb-ann-end'));
    const nums = [...endHtml.matchAll(/<span class="xb-ann-num">\[(\d+)\]<\/span>/g)].map((x) => x[1]);
    expect(nums).toEqual(['1', '2']);
    expect(endHtml).toContain('问：什么是「远程算力的堵漏法案」？');
    expect(endHtml).toContain('<li>具体机制</li>');
  });
});
