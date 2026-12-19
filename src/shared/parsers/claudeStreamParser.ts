// claude -p --output-format stream-json 事件流解析（纯函数、可单测）
// 事件表（ARCHITECTURE §8.3）：
//  - stream_event/content_block_delta/text_delta  → 增量文本
//  - stream_event/content_block_delta/thinking_delta → 忽略
//  - assistant.message.content[].text → 仅当未见过 delta 时使用（前缀去重）
//  - result(success) → 最终权威文本；result(error_*) / is_error → 错误

export interface ClaudeFinalResult {
  text: string;
  isError: boolean;
  subtype?: string;
  errText?: string;
}

export interface ClaudeParser {
  /** 喂入 stdout 文本块，返回本次新增的可展示文本（无新增返回 null） */
  push(chunk: string): string | null;
  /** 权威最终结果（未出现 result 事件时返回 null） */
  finalResult(): ClaudeFinalResult | null;
  readonly sawDeltas: boolean;
  /** 原始输出尾部（错误 detail 用） */
  rawTail(): string;
  /** 目前已流出的全部文本 */
  emittedText(): string;
}

interface StreamEventObj {
  type?: string;
  event?: {
    type?: string;
    delta?: { type?: string; text?: string };
  };
  message?: { content?: Array<{ type?: string; text?: string }> };
  subtype?: string;
  is_error?: boolean;
  result?: unknown;
  errors?: unknown;
}

export function createClaudeStreamParser(): ClaudeParser {
  let buffer = '';
  let raw = '';
  let emitted = '';
  let sawDeltas = false;
  let finalResultValue: ClaudeFinalResult | null = null;

  function handleLine(line: string, out: { text: string }): void {
    const trimmed = line.trim();
    if (!trimmed) return;
    let obj: StreamEventObj;
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      if (!parsed || typeof parsed !== 'object') return;
      obj = parsed as StreamEventObj;
    } catch {
      return; // 脏行静默跳过
    }
    const type = obj.type;
    if (type === 'stream_event') {
      const ev = obj.event;
      if (ev && ev.type === 'content_block_delta' && ev.delta) {
        if (ev.delta.type === 'text_delta' && typeof ev.delta.text === 'string') {
          sawDeltas = true;
          emitted += ev.delta.text;
          out.text += ev.delta.text;
        }
        // thinking_delta / input_json_delta 等一律忽略
      }
      return;
    }
    if (type === 'assistant') {
      if (sawDeltas) return;
      const content = obj.message?.content;
      if (!Array.isArray(content)) return;
      const text = content
        .filter((b) => b && b.type === 'text' && typeof b.text === 'string')
        .map((b) => b.text as string)
        .join('');
      if (!text) return;
      if (emitted.startsWith(text)) return;
      if (text.startsWith(emitted)) {
        const extra = text.slice(emitted.length);
        emitted = text;
        if (extra) out.text += extra;
        return;
      }
      emitted += text;
      out.text += text;
      return;
    }
    if (type === 'result') {
      const subtype = typeof obj.subtype === 'string' ? obj.subtype : undefined;
      const resultText =
        typeof obj.result === 'string'
          ? obj.result
          : Array.isArray(obj.errors)
            ? obj.errors.map((e) => (typeof e === 'string' ? e : JSON.stringify(e))).join('\n')
            : '';
      const isError = obj.is_error === true || (!!subtype && subtype.startsWith('error'));
      if (isError) {
        finalResultValue = {
          text: resultText || emitted,
          isError: true,
          subtype,
          errText: resultText || subtype || 'unknown error',
        };
      } else {
        finalResultValue = {
          text: typeof obj.result === 'string' ? obj.result : resultText || emitted,
          isError: false,
          subtype,
        };
      }
      return;
    }
    // system / hook / 其他未知事件：跳过
  }

  return {
    push(chunk: string): string | null {
      if (!chunk) return null;
      raw += chunk;
      if (raw.length > 4000) raw = raw.slice(raw.length - 4000);
      buffer += chunk;
      const out = { text: '' };
      let idx = buffer.indexOf('\n');
      while (idx >= 0) {
        const line = buffer.slice(0, idx);
        buffer = buffer.slice(idx + 1);
        handleLine(line, out);
        idx = buffer.indexOf('\n');
      }
      return out.text || null;
    },
    finalResult(): ClaudeFinalResult | null {
      // 行缓冲区里残留的最后一行（无换行结尾）也处理一次
      if (buffer.trim()) {
        const out = { text: '' };
        handleLine(buffer, out);
        buffer = '';
      }
      return finalResultValue;
    },
    get sawDeltas(): boolean {
      return sawDeltas;
    },
    rawTail(): string {
      return raw.slice(-800);
    },
    emittedText(): string {
      return emitted;
    },
  };
}
