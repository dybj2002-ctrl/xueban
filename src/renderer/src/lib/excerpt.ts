// 文本摘录（按可视字符截断，超出加省略号）
export function excerpt(text: string, max = 80): string {
  const t = (text || '').replace(/\s+/g, ' ').trim();
  if (t.length <= max) return t;
  return t.slice(0, max) + '…';
}

/** 复制用清洗：收敛多余空白与换行 */
export function cleanCopyText(text: string): string {
  return (text || '')
    .replace(/\u00a0/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
