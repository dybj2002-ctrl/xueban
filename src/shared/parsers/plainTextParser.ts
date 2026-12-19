// 自定义命令的原始文本流解析：stdout 原样即回答

export interface PlainTextParser {
  push(chunk: string): string | null;
  finalText(): string;
  rawTail(): string;
}

export function createPlainTextParser(): PlainTextParser {
  let text = '';
  let tail = '';
  return {
    push(chunk: string): string | null {
      if (!chunk) return null;
      text += chunk;
      tail = (tail + chunk).slice(-800);
      return chunk;
    },
    finalText(): string {
      return text;
    },
    rawTail(): string {
      return tail;
    },
  };
}
