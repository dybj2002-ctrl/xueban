import DOMPurify from 'dompurify';
import { mapToAsset, resolveRelFromRoot, rewriteUrl, type RewriteContext } from './rewriteUrls';

export interface PipelineContext {
  libraryId: string;
  docDir: string;
  displayName: string;
}

export interface ProcessedDoc {
  title: string;
  bodyHtml: string;
  docStyles: string;
  blocked: string[];
}

const DROP_TAGS = 'script,iframe,frame,frameset,object,embed,applet,base,noscript,template';
const FORM_CONTROLS = 'input,button,select,textarea';
const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'LINK', 'TITLE', 'META', 'HEAD']);

function collectTitle(dom: Document, displayName: string): string {
  const t = dom.querySelector('title')?.textContent ?? '';
  if (t.trim()) return t.replace(/\s+/g, ' ').trim().slice(0, 120);
  const h1 = dom.querySelector('h1')?.textContent ?? '';
  if (h1.trim()) return h1.replace(/\s+/g, ' ').trim().slice(0, 120);
  return displayName;
}

export function processHtml(raw: string, ctx: PipelineContext): ProcessedDoc {
  const parser = new DOMParser();
  const dom = parser.parseFromString(raw, 'text/html');
  const rewriteCtx: RewriteContext = { libraryId: ctx.libraryId, docDir: ctx.docDir };
  const blocked: string[] = [];

  const title = collectTitle(dom, ctx.displayName);

  // 1. 收集文档自带 <style> 与 <link rel=stylesheet>（后续统一注入子文档 head）
  const cssParts: string[] = [];
  dom.querySelectorAll('style').forEach((el) => {
    const txt = el.textContent || '';
    if (txt.trim()) cssParts.push(txt);
    el.remove();
  });
  dom.querySelectorAll('link').forEach((el) => {
    const rel = (el.getAttribute('rel') || '').toLowerCase();
    const href = el.getAttribute('href') || '';
    if (rel === 'stylesheet' && href) {
      const r = rewriteUrl(href, rewriteCtx);
      if (r.kind === 'proto' && r.value && r.value.startsWith('xueban-asset://')) {
        cssParts.unshift(`@import url("${r.value}");`);
      } else if (r.kind === 'keep' && r.value && !r.value.startsWith('#')) {
        const relFromRoot = resolveRelFromRoot(ctx.docDir, r.value);
        if (relFromRoot) cssParts.unshift(`@import url("${mapToAsset(ctx.libraryId, relFromRoot)}");`);
      }
    }
    el.remove();
  });

  // 2. 删除危险节点
  dom.querySelectorAll(DROP_TAGS).forEach((el) => el.remove());
  dom.querySelectorAll('meta').forEach((el) => el.remove());
  // form 去标签保留子节点
  dom.querySelectorAll('form').forEach((form) => {
    const parent = form.parentNode;
    if (!parent) {
      form.remove();
      return;
    }
    while (form.firstChild) parent.insertBefore(form.firstChild, form);
    parent.removeChild(form);
  });
  // 表单控件：移除（只读展示）
  dom.querySelectorAll(FORM_CONTROLS).forEach((el) => el.remove());

  // 3. 重写 URL 与链接标记
  const all = Array.from(dom.querySelectorAll('*'));
  for (const el of all) {
    const tag = el.tagName.toUpperCase();
    if (SKIP_TAGS.has(tag)) continue;
    for (const attr of ['src', 'poster']) {
      const rawVal = el.getAttribute(attr);
      if (rawVal === null) continue;
      const r = rewriteUrl(rawVal, rewriteCtx);
      if (r.kind === 'keep' && r.value) {
        el.setAttribute(attr, r.value);
      } else if (r.kind === 'proto' && r.value && r.value.startsWith('xueban-asset://')) {
        el.setAttribute(attr, r.value);
      } else {
        el.removeAttribute(attr);
        blocked.push(rawVal);
      }
    }
    const srcset = el.getAttribute('srcset');
    if (srcset !== null) {
      el.removeAttribute('srcset');
      blocked.push(srcset);
    }
    const xlink = el.getAttribute('xlink:href');
    if (xlink !== null) {
      const r = rewriteUrl(xlink, rewriteCtx);
      if (r.kind === 'proto' || r.kind === 'drop') el.removeAttribute('xlink:href');
    }
    if (tag === 'A') {
      const href = el.getAttribute('href');
      if (href === null) continue;
      const rawTrim = href.trim();
      const r = rewriteUrl(href, rewriteCtx);
      if (/^https?:\/\//i.test(rawTrim) || rawTrim.startsWith('//')) {
        el.setAttribute('data-xb-external', '1');
        el.setAttribute('rel', 'noopener noreferrer');
        el.removeAttribute('target');
      } else if (r.kind === 'keep' && !rawTrim.startsWith('#') && !/^data:/i.test(rawTrim)) {
        el.setAttribute('data-xb-internal', '1');
        el.removeAttribute('target');
      } else if (r.kind === 'proto' && r.value && r.value.startsWith('xueban-asset://')) {
        el.setAttribute('href', r.value);
        el.setAttribute('data-xb-internal', '1');
        el.removeAttribute('target');
      } else if (r.kind === 'keep') {
        el.removeAttribute('target');
      } else if (r.kind === 'drop') {
        el.removeAttribute('href');
      } else {
        el.removeAttribute('href');
      }
      el.removeAttribute('target');
    }
  }

  // 4. DOMPurify 白名单清洗
  const cleanBody = DOMPurify.sanitize(dom.body.innerHTML, {
    FORBID_TAGS: [
      'style',
      'link',
      'script',
      'iframe',
      'object',
      'embed',
      'form',
      'input',
      'button',
      'select',
      'textarea',
      'base',
      'meta',
      'noscript',
      'template',
      'frame',
      'frameset',
      'applet',
    ],
    FORBID_ATTR: ['target', 'srcdoc', 'formaction', 'action', 'ping'],
    ALLOW_DATA_ATTR: true,
    ALLOW_UNKNOWN_PROTOCOLS: false,
    // 已在前面完成 URL 重写：仅放行 相对路径 / http(s) / mailto / data:image / xueban-asset:
    ALLOWED_URI_REGEXP: /^(?:(?:(?:f|ht)tps?|mailto|tel|xueban-asset):|[^a-z]|[a-z+.\-]+(?:[^a-z+.\-:]|$))/i,
  });

  return {
    title,
    bodyHtml: cleanBody,
    docStyles: cssParts.join('\n'),
    blocked,
  };
}
