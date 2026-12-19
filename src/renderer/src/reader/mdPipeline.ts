import { unified } from 'unified';
import remarkParse from 'remark-parse';
import remarkGfm from 'remark-gfm';
import remarkRehype from 'remark-rehype';
import rehypeRaw from 'rehype-raw';
import rehypeSanitize, { defaultSchema } from 'rehype-sanitize';
import rehypeHighlight from 'rehype-highlight';
import rehypeStringify from 'rehype-stringify';
import { rewriteUrl } from './rewriteUrls';
import type { PipelineContext, ProcessedDoc } from './htmlPipeline';

// GFM 白名单：保留表格/任务列表/删除线/代码语言 class；脚本与事件处理器一律剥除
const MD_SCHEMA = {
  ...defaultSchema,
  tagNames: Array.from(
    new Set([
      ...(defaultSchema.tagNames ?? []),
      'input',
      'del',
      'img',
      'details',
      'summary',
      's',
      'kbd',
      'mark',
      'sup',
      'sub',
    ]),
  ),
  attributes: {
    ...defaultSchema.attributes,
    code: Array.from(new Set([...(defaultSchema.attributes?.code ?? []), ['className', /^language-./]])),
    input: [
      ['type', 'checkbox'],
      ['checked', true],
      ['disabled', true],
    ],
    a: Array.from(new Set([...(defaultSchema.attributes?.a ?? []), ['target'], ['rel']])),
    img: Array.from(new Set([...(defaultSchema.attributes?.img ?? []), ['src'], ['alt'], ['title']])),
  },
};

interface HastNode {
  type?: string;
  tagName?: string;
  properties?: Record<string, unknown>;
  children?: HastNode[];
  value?: string;
}

function walkElements(node: HastNode, fn: (el: HastNode) => void): void {
  if (node.type === 'element') fn(node);
  if (Array.isArray(node.children)) {
    for (const child of node.children) walkElements(child, fn);
  }
}

function rehypeAssetRewrite(ctx: PipelineContext) {
  const rewriteCtx = { libraryId: ctx.libraryId, docDir: ctx.docDir };
  return (tree: HastNode): void => {
    walkElements(tree, (el) => {
      const props = el.properties ?? (el.properties = {});
      if (el.tagName === 'img') {
        const src = typeof props.src === 'string' ? props.src : '';
        const r = rewriteUrl(src, rewriteCtx);
        if (r.kind === 'proto' && r.value && r.value.startsWith('xueban-asset://')) {
          props.src = r.value;
        } else if (r.kind === 'keep' && r.value) {
          props.src = r.value;
        } else {
          delete props.src;
        }
        delete props.srcSet;
        delete props.srcset;
      }
      if (el.tagName === 'a') {
        const href = typeof props.href === 'string' ? props.href : '';
        delete props.target;
        if (!href) return;
        const r = rewriteUrl(href, rewriteCtx);
        if (/^https?:\/\//i.test(href.trim()) || href.trim().startsWith('//')) {
          props['data-xb-external'] = '1';
          props.rel = ['noopener', 'noreferrer'];
        } else if (r.kind === 'keep' && !href.trim().startsWith('#')) {
          props['data-xb-internal'] = '1';
        } else if (r.kind === 'proto' && r.value && r.value.startsWith('xueban-asset://')) {
          props.href = r.value;
          props['data-xb-internal'] = '1';
        } else if (r.kind === 'drop') {
          delete props.href;
        }
      }
    });
  };
}

export function processMarkdown(raw: string, ctx: PipelineContext): ProcessedDoc {
  // 标题：首个一级标题 → 文件名
  const titleMatch = /^#\s+(.+)$/m.exec(raw.replace(/\r\n/g, '\n'));
  const title = titleMatch && titleMatch[1].trim() ? titleMatch[1].replace(/[*_`]/g, '').trim().slice(0, 120) : ctx.displayName;

  // 预处理：移除 Markdown 中的 <script> 块（纵深防御）
  const preprocessed = raw.replace(/<script[\s\S]*?<\/script>/gi, '');

  const file = unified()
    .use(remarkParse)
    .use(remarkGfm)
    .use(remarkRehype, { allowDangerousHtml: true })
    .use(rehypeRaw)
    .use(rehypeSanitize, MD_SCHEMA as unknown as Parameters<typeof rehypeSanitize>[0])
    .use(rehypeAssetRewrite, ctx)
    .use(rehypeHighlight, { detect: false })
    .use(rehypeStringify)
    .processSync(preprocessed);

  return {
    title,
    bodyHtml: String(file),
    docStyles: '',
    blocked: [],
  };
}
