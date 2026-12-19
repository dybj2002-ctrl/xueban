// 子文档模板：CSP + <base> + 主题变量 + 阅读样式 + 作者样式 + 正文
import { DOC_CSP } from '../../../shared/constants';

export interface DocTemplateInput {
  kind: 'html' | 'md';
  libraryId: string;
  docDir: string;
  title: string;
  themeVars: string;
  readerCss: string;
  docStyles: string;
  bodyHtml: string;
  /** 首屏是否为深色主题（决定 html[data-xb-dark]，避免深色首帧被作者浅色背景盖住） */
  dark?: boolean;
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function encodeDocDirUrl(docDir: string): string {
  return docDir
    .split('/')
    .filter(Boolean)
    .map((seg) => encodeURIComponent(seg))
    .join('/');
}

export function buildBaseHref(libraryId: string, docDir: string): string {
  const dir = encodeDocDirUrl(docDir);
  return `xueban-asset://${libraryId}/${dir ? dir + '/' : ''}`;
}

export function buildDocHtml(input: DocTemplateInput): string {
  const safeStyles = (input.docStyles || '').replace(/<\/style/gi, '<\\/style');
  const baseHref = buildBaseHref(input.libraryId, input.docDir);
  return [
    '<!doctype html>',
    `<html lang="zh-CN" data-xb-kind="${input.kind}" data-xb-dark="${input.dark ? '1' : '0'}">`,
    '<head>',
    '<meta charset="utf-8">',
    `<meta http-equiv="Content-Security-Policy" content="${DOC_CSP}">`,
    '<meta name="referrer" content="no-referrer">',
    `<base href="${escapeHtml(baseHref)}">`,
    `<title>${escapeHtml(input.title || '')}</title>`,
    `<style id="xb-theme">${input.themeVars}</style>`,
    `<style id="xb-reader">${input.readerCss}</style>`,
    `<style id="xb-doc-style">${safeStyles}</style>`,
    '</head>',
    `<body class="xb-doc xb-kind-${input.kind}">`,
    `<div id="xb-doc-root" class="xb-doc-root">${input.bodyHtml}</div>`,
    '<div id="xb-doc-end"></div>',
    '</body>',
    '</html>',
  ].join('\n');
}
