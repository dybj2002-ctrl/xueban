// 回答正文的受限 Markdown → 安全 HTML（先整体转义，再生成固定白名单标签；不支持原始 HTML 与图片）

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatInline(escaped: string): string {
  let out = escaped;
  // `code`
  out = out.replace(/`([^`\n]+)`/g, '<code>$1</code>');
  // **bold**
  out = out.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
  // [text](https://url)
  out = out.replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, (_m, label: string, url: string) => {
    return `<a data-xb-link="${url}" role="link" class="ans-link">${label}</a>`;
  });
  // 裸链接 https://...
  out = out.replace(/(^|\s)(https?:\/\/[^\s<]+)/g, (_m, pre: string, url: string) => {
    return `${pre}<a data-xb-link="${url}" role="link" class="ans-link">${url}</a>`;
  });
  return out;
}

export function answerMarkdownToHtml(text: string): string {
  const src = (text || '').replace(/\r\n/g, '\n');
  if (!src.trim()) return '';
  const lines = src.split('\n');
  const html: string[] = [];
  let i = 0;
  let listType: 'ul' | 'ol' | null = null;

  const closeList = (): void => {
    if (listType) {
      html.push(`</${listType}>`);
      listType = null;
    }
  };

  while (i < lines.length) {
    const line = lines[i];
    const fence = /^```([\w+-]*)\s*$/.exec(line.trim());
    if (fence) {
      closeList();
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !/^```\s*$/.test(lines[i].trim())) {
        codeLines.push(lines[i]);
        i++;
      }
      i++; // skip closing fence
      html.push(`<pre class="ans-pre"><code>${escapeHtml(codeLines.join('\n'))}</code></pre>`);
      continue;
    }
    const trimmed = line.trim();
    if (!trimmed) {
      closeList();
      i++;
      continue;
    }
    const ulMatch = /^[-*+]\s+(.*)$/.exec(trimmed);
    const olMatch = /^\d+[.、]\s+(.*)$/.exec(trimmed);
    if (ulMatch || olMatch) {
      const want: 'ul' | 'ol' = ulMatch ? 'ul' : 'ol';
      if (listType !== want) {
        closeList();
        html.push(`<${want}>`);
        listType = want;
      }
      const content = ulMatch ? ulMatch[1] : (olMatch as RegExpExecArray)[1];
      html.push(`<li>${formatInline(escapeHtml(content))}</li>`);
      i++;
      continue;
    }
    closeList();
    const headingMatch = /^(#{1,6})\s+(.*)$/.exec(trimmed);
    if (headingMatch) {
      html.push(`<p class="ans-heading">${formatInline(escapeHtml(headingMatch[2]))}</p>`);
      i++;
      continue;
    }
    // 连续普通行合并为段落
    const paraLines: string[] = [trimmed];
    i++;
    while (
      i < lines.length &&
      lines[i].trim() &&
      !/^```/.test(lines[i].trim()) &&
      !/^[-*+]\s+/.test(lines[i].trim()) &&
      !/^\d+[.、]\s+/.test(lines[i].trim())
    ) {
      paraLines.push(lines[i].trim());
      i++;
    }
    html.push(`<p>${formatInline(escapeHtml(paraLines.join('\n'))).replace(/\n/g, '<br>')}</p>`);
  }
  closeList();
  return html.join('');
}

/**
 * 行内版回答渲染（用于写入原文档的角标 hover 弹层）：
 * 弹层位于正文段落内部的 <sup> 里，HTML 解析不允许块级标签（p/ol/pre 等）出现在
 * 段落内——它们会把原段落拆开，破坏文档结构。因此列表转 • 前缀、代码围栏转行内
 * code、换行转 <br>，只输出短语内容（phrasing content）。
 */
export function answerMarkdownToInlineHtml(text: string): string {
  const src = (text || '').replace(/\r\n/g, '\n');
  if (!src.trim()) return '';
  const lines = src.split('\n');
  const out: string[] = [];
  let inFence = false;
  let fenceBuf: string[] = [];
  const flushFence = (): void => {
    if (fenceBuf.length) {
      out.push(`<code>${escapeHtml(fenceBuf.join('\n'))}</code>`);
      fenceBuf = [];
    }
  };
  for (const line of lines) {
    const t = line.trim();
    if (/^```/.test(t)) {
      if (inFence) {
        inFence = false;
        flushFence();
      } else {
        inFence = true;
      }
      continue;
    }
    if (inFence) {
      fenceBuf.push(line);
      continue;
    }
    if (!t) continue;
    const bullet = /^([-*+]|\d+[.、])\s+(.*)$/.exec(t);
    const content = bullet ? `• ${bullet[2]}` : t;
    out.push(formatInline(escapeHtml(content)));
  }
  if (inFence) flushFence();
  return out.join('<br>');
}
