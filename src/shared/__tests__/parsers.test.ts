import { describe, expect, it } from 'vitest';
import { createClaudeStreamParser } from '../parsers/claudeStreamParser';
import { createCodexStreamParser } from '../parsers/codexStreamParser';
import { createPlainTextParser } from '../parsers/plainTextParser';
import { buildPrompt } from '../prompt';

const LINE = (obj: unknown): string => JSON.stringify(obj) + '\n';

describe('claudeStreamParser', () => {
  it('解析 text_delta 增量、忽略 thinking_delta 与未知事件', () => {
    const p = createClaudeStreamParser();
    const out1 = p.push(
      LINE({
        type: 'stream_event',
        event: { type: 'content_block_delta', delta: { type: 'thinking_delta', text: '我在思考…' } },
      }),
    );
    expect(out1).toBeNull();
    const out2 = p.push(
      LINE({
        type: 'stream_event',
        event: { type: 'content_block_delta', delta: { type: 'text_delta', text: '你好' } },
      }) +
        LINE({ type: 'system', subtype: 'init' }) +
        'not json at all\n',
    );
    expect(out2).toBe('你好');
    expect(p.sawDeltas).toBe(true);
    const out3 = p.push(
      LINE({
        type: 'stream_event',
        event: { type: 'content_block_delta', delta: { type: 'text_delta', text: '，世界' } },
      }),
    );
    expect(out3).toBe('，世界');
    expect(p.emittedText()).toBe('你好，世界');
  });

  it('跨 chunk 断行能够拼接完整 JSON 行', () => {
    const p = createClaudeStreamParser();
    const full = LINE({
      type: 'stream_event',
      event: { type: 'content_block_delta', delta: { type: 'text_delta', text: '跨行成功' } },
    });
    const mid = Math.floor(full.length / 2);
    expect(p.push(full.slice(0, mid))).toBeNull();
    expect(p.push(full.slice(mid))).toBe('跨行成功');
  });

  it('assistant 文本在无 delta 时按前缀去重输出', () => {
    const p = createClaudeStreamParser();
    const t1 = p.push(LINE({ type: 'assistant', message: { content: [{ type: 'text', text: 'Hello' }] } }));
    expect(t1).toBe('Hello');
    const t2 = p.push(LINE({ type: 'assistant', message: { content: [{ type: 'text', text: 'Hello world' }] } }));
    expect(t2).toBe(' world');
    const t3 = p.push(LINE({ type: 'assistant', message: { content: [{ type: 'text', text: 'Hello' }] } }));
    expect(t3).toBeNull();
    expect(p.emittedText()).toBe('Hello world');
  });

  it('result 事件为权威最终文本', () => {
    const p = createClaudeStreamParser();
    p.push(
      LINE({
        type: 'stream_event',
        event: { type: 'content_block_delta', delta: { type: 'text_delta', text: '部分' } },
      }) +
        LINE({ type: 'result', subtype: 'success', is_error: false, result: '最终权威答案' }),
    );
    const fin = p.finalResult();
    expect(fin).not.toBeNull();
    expect(fin!.isError).toBe(false);
    expect(fin!.text).toBe('最终权威答案');
  });

  it('result 错误事件被识别', () => {
    const p = createClaudeStreamParser();
    p.push(LINE({ type: 'result', subtype: 'error_during_execution', is_error: true, result: '出错了' }));
    const fin = p.finalResult();
    expect(fin!.isError).toBe(true);
    expect(fin!.errText).toBe('出错了');
    expect(fin!.subtype).toBe('error_during_execution');
  });

  it('没有 result 事件时 finalResult 返回 null', () => {
    const p = createClaudeStreamParser();
    p.push(
      LINE({
        type: 'stream_event',
        event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'x' } },
      }),
    );
    expect(p.finalResult()).toBeNull();
    expect(p.rawTail()).toContain('text_delta');
  });
});

describe('codexStreamParser', () => {
  it('解析 item.completed(agent_message) 并按 id 去重', () => {
    const p = createCodexStreamParser();
    const t = p.push(
      LINE({ type: 'thread.started' }) +
        LINE({ type: 'item.completed', item: { id: 'm1', type: 'agent_message', text: '答案一' } }) +
        LINE({ type: 'item.completed', item: { id: 'm1', type: 'agent_message', text: '答案一' } }) +
        LINE({ type: 'item.completed', item: { id: 'c1', type: 'command_execution', text: 'ignored' } }),
    );
    expect(t).toBe('答案一');
    expect(p.finalText()).toBe('答案一');
  });

  it('turn.completed 与 error / turn.failed 事件', () => {
    const p = createCodexStreamParser();
    p.push(LINE({ type: 'turn.completed' }));
    expect(p.completed()).toBe(true);
    expect(p.errorMessage()).toBeNull();
    const p2 = createCodexStreamParser();
    p2.push(LINE({ type: 'error', message: '模型不可用' }));
    expect(p2.errorMessage()).toBe('模型不可用');
    const p3 = createCodexStreamParser();
    p3.push(LINE({ type: 'turn.failed', error: { message: '超时' } }));
    expect(p3.errorMessage()).toBe('超时');
  });

  it('跨 chunk 断行与脏行跳过', () => {
    const p = createCodexStreamParser();
    const line = LINE({ type: 'item.completed', item: { id: 'a1', type: 'agent_message', text: '跨行' } });
    expect(p.push('garbage\n' + line.slice(0, 10))).toBeNull();
    expect(p.push(line.slice(10))).toBe('跨行');
  });
});

describe('plainTextParser', () => {
  it('原样累计 stdout 文本', () => {
    const p = createPlainTextParser();
    expect(p.push('abc')).toBe('abc');
    expect(p.push('def')).toBe('def');
    expect(p.finalText()).toBe('abcdef');
  });
});

describe('buildPrompt', () => {
  it('包含引文与问题，不包含上下文为空的行，不包含整篇文档', () => {
    const docFullText = '这是一篇非常长的文档内容，' + '很长的正文段落。'.repeat(100);
    const prompt = buildPrompt({
      quote: '成片做 6-8 秒、720p',
      question: '720p 在低采样下够用吗？',
      prefix: '',
      suffix: '',
    });
    expect(prompt).toContain('成片做 6-8 秒、720p');
    expect(prompt).toContain('720p 在低采样下够用吗？');
    expect(prompt).not.toContain(docFullText);
    expect(prompt).not.toContain('前文：');
    expect(prompt).not.toContain('后文：');
    expect(prompt.length).toBeLessThan(1000);
  });

  it('有前后文时包含上下文段', () => {
    const prompt = buildPrompt({
      quote: 'Cycles 低采样',
      question: '是什么意思？',
      prefix: '前一句',
      suffix: '后一句',
    });
    expect(prompt).toContain('前文：前一句');
    expect(prompt).toContain('后文：后一句');
  });
});
