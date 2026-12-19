// 提问 prompt 构造（单条文本，所有引擎一致；只发引文 + 前后文 + 问题，绝不发整篇文档）

export interface PromptInput {
  question: string;
  quote: string;
  prefix?: string;
  suffix?: string;
  docTitle?: string;
}

export function buildPrompt(input: PromptInput): string {
  const question = (input.question || '').trim();
  const quote = (input.quote || '').trim();
  const prefix = (input.prefix || '').trim();
  const suffix = (input.suffix || '').trim();
  const lines: string[] = [];
  lines.push('你是「学伴」阅读器里的学习助手。用户正在阅读一篇学习资料，选中了其中一段并提出了问题。');
  lines.push('回答要求：使用简体中文；直接回答问题，不要寒暄、不要重复问题、不要输出一级标题；');
  lines.push('尽量简短（一般不超过 300 字），必要时可用短列表；可以引用原文但不需重复整段；不确定就直说不确定。');
  lines.push('');
  if (input.docTitle && input.docTitle.trim()) {
    lines.push(`【文档】${input.docTitle.trim()}`);
  }
  lines.push('【原文片段】');
  lines.push(quote);
  lines.push('');
  if (prefix || suffix) {
    lines.push('【上下文（仅用于理解，不要复述）】');
    if (prefix) lines.push(`前文：${prefix}`);
    if (suffix) lines.push(`后文：${suffix}`);
    lines.push('');
  }
  lines.push('【用户的问题】');
  lines.push(question);
  return lines.join('\n');
}
