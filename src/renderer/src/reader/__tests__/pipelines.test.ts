/// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { processHtml } from '../htmlPipeline';
import { processMarkdown } from '../mdPipeline';
import { buildDocHtml, buildBaseHref } from '../docTemplate';

const ctx = { libraryId: 'lib-1', docDir: '', displayName: '示例文档' };

describe('htmlPipeline', () => {
  it('删除脚本/事件处理器/iframe/meta refresh，提取标题与样式', () => {
    const raw = `<!doctype html><html><head><title>测试 &amp; 标题</title>
      <style>body { background: #f3efe6; } .hero { color: red; }</style>
      <link rel="stylesheet" href="./theme.css">
      </head><body>
      <h1>正文标题</h1>
      <p onclick="alert(1)">段落一</p>
      <script>alert('XSS')</script>
      <iframe src="https://evil.example.com"></iframe>
      <meta http-equiv="refresh" content="0;url=https://evil.example.com">
      <img src="./assets/diagram.svg" alt="示意图" onerror="alert(2)">
      <img src="https://remote.example.com/track.png" alt="远程图">
      <img src="data:image/png;base64,iVBORw0KGgo=" alt="内联图">
      <a href="https://example.com/page">外链</a>
      <a href="./02-notes.md">内链</a>
      <a href="javascript:alert(1)">危险链</a>
      <form action="https://evil.example.com"><input name="x"></form>
      </body></html>`;
    const res = processHtml(raw, ctx);
    expect(res.title).toBe('测试 & 标题');
    expect(res.docStyles).toContain('background: #f3efe6');
    expect(res.docStyles).toContain('@import url("xueban-asset://lib-1/theme.css")');
    expect(res.bodyHtml).not.toContain('<script');
    expect(res.bodyHtml).not.toContain('onclick');
    expect(res.bodyHtml).not.toContain('onerror');
    expect(res.bodyHtml).not.toContain('<iframe');
    expect(res.bodyHtml).not.toContain('http-equiv');
    expect(res.bodyHtml).not.toContain('remote.example.com');
    expect(res.bodyHtml).not.toContain('javascript:');
    expect(res.bodyHtml).not.toContain('<form');
    expect(res.bodyHtml).not.toContain('<input');
    expect(res.blocked.some((b) => b.includes('remote.example.com'))).toBe(true);
    // 相对图片与 data: 内联图保留；外链打标记
    expect(res.bodyHtml).toMatch(/<img[^>]+src="\.\/assets\/diagram\.svg"/);
    expect(res.bodyHtml).toContain('data:image/png;base64');
    expect(res.bodyHtml).toMatch(/data-xb-external="1"/);
    expect(res.bodyHtml).toMatch(/data-xb-internal="1"/);
    expect(res.bodyHtml).not.toContain('target=');
  });

  it('绝对根路径 /img/a.png 映射到 xueban-asset 协议', () => {
    const res = processHtml('<body><img src="/img/a.png"><a href="/sub/b.html">b</a></body>', ctx);
    expect(res.bodyHtml).toContain('xueban-asset://lib-1/img/a.png');
    expect(res.bodyHtml).toContain('data-xb-internal="1"');
  });

  it('没有 title 时回退到 h1，再回退到文件名', () => {
    expect(processHtml('<body><h1>只有 H1</h1></body>', { ...ctx, displayName: '文件名' }).title).toBe('只有 H1');
    expect(processHtml('<body><p>没有标题</p></body>', { ...ctx, displayName: '文件名' }).title).toBe('文件名');
  });
});

describe('mdPipeline', () => {
  const md = `# 渲染管线笔记

| 列一 | 列二 | 列三 | 列四 | 列五 |
| --- | --- | --- | --- | --- |
| a | b | c | d | e |
| 1 | 2 | 3 | 4 | 5 |

\`\`\`ts
const x: number = 42;
function greet(name: string): string { return 'hi ' + name; }
\`\`\`

- [x] 已完成任务
- [ ] 未完成任务

~~删除线~~

![示意图](./assets/diagram.svg)
![远程图](https://remote.example.com/x.png)

<script>alert('MD-XSS')</script>
<img src="x" onerror="alert('MD-XSS-2')" />
<div style="color:red" onclick="alert(3)">普通 div</div>
`;

  it('渲染 GFM 表格 / ts 代码块高亮 / 任务列表 / 删除线', () => {
    const res = processMarkdown(md, ctx);
    expect(res.title).toBe('渲染管线笔记');
    const html = res.bodyHtml;
    expect(html).toContain('<table>');
    expect((html.match(/<th>/g) ?? []).length).toBe(5);
    expect(html).toContain('language-ts');
    expect(html).toMatch(/hljs-/);
    expect(html).toContain('type="checkbox"');
    expect(html).toMatch(/checked/);
    expect(html).toContain('disabled');
    expect(html).toContain('<del>');
  });

  it('清洗原始 HTML 脚本/事件处理器/远程图片，保留相对图片', () => {
    const res = processMarkdown(md, ctx);
    const html = res.bodyHtml;
    expect(html).not.toContain('<script');
    expect(html).not.toContain('MD-XSS');
    expect(html).not.toContain('onerror');
    expect(html).not.toContain('onclick');
    expect(html).not.toContain('remote.example.com');
    expect(html).not.toContain('style="color:red"');
    expect(html).toMatch(/<img[^>]+src="\.\/assets\/diagram\.svg"/);
    expect(html).toContain('普通 div');
  });

  it('外链标记 data-xb-external，内链标记 data-xb-internal', () => {
    const res = processMarkdown('[外链](https://example.com/a) 与 [内链](./other.md)', ctx);
    expect(res.bodyHtml).toContain('data-xb-external="1"');
    expect(res.bodyHtml).toContain('data-xb-internal="1"');
    expect(res.bodyHtml).not.toContain(' target=');
  });

  it('没有 H1 时标题回退到文件名', () => {
    const res = processMarkdown('正文没有标题', { ...ctx, displayName: '文件名' });
    expect(res.title).toBe('文件名');
  });
});

describe('docTemplate', () => {
  it('包含 CSP、base、三个 style 区块且转义 </style>', () => {
    const html = buildDocHtml({
      kind: 'html',
      libraryId: 'lib-9',
      docDir: '02-素材 与工具',
      title: '标题',
      themeVars: ':root{--xb-paper:#fff}',
      readerCss: '.xb-doc-root{padding:0}',
      docStyles: 'body{background:red}</style><script>alert(1)</script>',
      bodyHtml: '<p>正文</p>',
      dark: true,
    });
    expect(html).toContain("script-src 'none'");
    expect(html).toContain('data-xb-dark="1"');
    expect(html).toContain("connect-src 'none'");
    expect(html).toContain("default-src 'none'");
    expect(html).toContain(`<base href="${buildBaseHref('lib-9', '02-素材 与工具')}">`);
    expect(html).toContain('xueban-asset://lib-9/02-%E7%B4%A0%E6%9D%90%20%E4%B8%8E%E5%B7%A5%E5%85%B7/');
    expect(html).toContain('<style id="xb-theme">');
    expect(html).toContain('<style id="xb-reader">');
    expect(html).toContain('<style id="xb-doc-style">');
    expect(html).toContain('<\\/style>');
    expect(html).not.toContain('</style><script');
    expect(html).toContain('id="xb-doc-root"');
    expect(html).toContain('<p>正文</p>');
  });
});
