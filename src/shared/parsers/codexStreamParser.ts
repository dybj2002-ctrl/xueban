// codex exec --json 事件流解析（纯函数、可单测）
// 事件表（ARCHITECTURE §8.4）：
//  - item.completed{item.type:'agent_message', id?, text} → 输出文本（按 id 去重）
//  - turn.completed → 正常结束
//  - error{message} / turn.failed{error} → 错误
//  - 其他事件（thread.started / turn.started / item.started / item.updated …）忽略

export interface CodexParser {
  push(chunk: string): string | null;
  finalText(): string;
  errorMessage(): string | null;
  completed(): boolean;
  rawTail(): string;
}

interface CodexEvent {
  type?: string;
  item?: { type?: string; id?: string; text?: string };
  message?: unknown;
  error?: { message?: string } | string;
}

export function createCodexStreamParser(): CodexParser {
  let buffer = '';
  let raw = '';
  let emitted = '';
  let err: string | null = null;
  let done = false;
  const seenIds = new Set<string>();

  function handleLine(line: string, out: { text: string }): void {
    const trimmed = line.trim();
    if (!trimmed) return;
    let obj: CodexEvent;
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      if (!parsed || typeof parsed !== 'object') return;
      obj = parsed as CodexEvent;
    } catch {
      return;
    }
    if (obj.type === 'item.completed') {
      const item = obj.item;
      if (item && item.type === 'agent_message' && typeof item.text === 'string') {
        if (item.id) {
          if (seenIds.has(item.id)) return;
          seenIds.add(item.id);
        }
        if (item.text) {
          emitted += item.text;
          out.text += item.text;
        }
      }
      return;
    }
    if (obj.type === 'turn.completed') {
      done = true;
      return;
    }
    if (obj.type === 'error') {
      err = typeof obj.message === 'string' ? obj.message : JSON.stringify(obj.message ?? obj);
      return;
    }
    if (obj.type === 'turn.failed') {
      const e = obj.error;
      err = typeof e === 'string' ? e : e && typeof e.message === 'string' ? e.message : JSON.stringify(e ?? obj);
      return;
    }
    // 其他忽略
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
    finalText(): string {
      if (buffer.trim()) {
        const out = { text: '' };
        handleLine(buffer, out);
        buffer = '';
      }
      return emitted;
    },
    errorMessage(): string | null {
      return err;
    },
    completed(): boolean {
      return done;
    },
    rawTail(): string {
      return raw.slice(-800);
    },
  };
}
