import { describe, expect, it } from 'vitest';
import { answerMarkdownToHtml } from '../../../src/renderer/src/lib/answerMarkdown';
import { normalizeSettings } from '../../../src/main/services/settingsService';
import { defaultSettings } from '../../../src/main/store/defaults';

describe('QA · 回答正文渲染的安全性（P0-27 / §8.3 回答文本不得注入脚本）', () => {
  it('回答里的 <script> / onerror / javascript: 链接不会变成可执行 HTML', () => {
    const html = answerMarkdownToHtml(
      [
        '<script>alert(1)</script>',
        '<img src=x onerror="alert(2)">',
        '[点我](javascript:alert(3))',
        '[ok](https://example.com/a?b=1&c=2)',
        '**粗体** 和 `code`',
      ].join('\n'),
    );
    expect(html).not.toContain('<script');
    expect(html).not.toContain('onerror="alert');
    expect(html).not.toContain('<img');
    // javascript: 链接不会被渲染成可点击链接（保留为纯文本），也不会出现在 href / data-xb-link 中
    expect(html).not.toContain('href=');
    expect(html).not.toContain('data-xb-link="javascript');
    expect(html).toContain('[点我](javascript:alert(3))');
    // 允许的白名单元素仍在
    expect(html).toContain('<strong>粗体</strong>');
    expect(html).toContain('<code>code</code>');
    expect(html).toContain('data-xb-link="https://example.com/a?b=1&amp;c=2"');
    // 原始尖括号被转义
    expect(html).toContain('&lt;script&gt;');
  });

  it('代码块内容整体转义；裸链接只识别 http(s)', () => {
    const html = answerMarkdownToHtml('```\n<b>x</b>\n```\n见 https://a.example/x 以及 file:///c:/secret');
    expect(html).toContain('<pre class="ans-pre"><code>&lt;b&gt;x&lt;/b&gt;</code></pre>');
    expect(html).toContain('data-xb-link="https://a.example/x"');
    expect(html).not.toContain('data-xb-link="file:');
  });
});

describe('QA · 设置夹取（P0-24）', () => {
  const base = defaultSettings();

  it('timeoutSec 夹取到 15–600，非法值回落默认', () => {
    expect(normalizeSettings({ timeoutSec: 1 }, base).timeoutSec).toBe(15);
    expect(normalizeSettings({ timeoutSec: 0 }, base).timeoutSec).toBe(15);
    expect(normalizeSettings({ timeoutSec: -99 }, base).timeoutSec).toBe(15);
    expect(normalizeSettings({ timeoutSec: 9999 }, base).timeoutSec).toBe(600);
    expect(normalizeSettings({ timeoutSec: 600 }, base).timeoutSec).toBe(600);
    expect(normalizeSettings({ timeoutSec: 15 }, base).timeoutSec).toBe(15);
    expect(normalizeSettings({ timeoutSec: Number.NaN }, base).timeoutSec).toBe(120);
    expect(normalizeSettings({ timeoutSec: '30' as unknown as number }, base).timeoutSec).toBe(30);
  });

  it('并发固定为 1；未知引擎回落；行宽夹取 480–1200', () => {
    const s = normalizeSettings(
      {
        concurrency: 8 as unknown as number,
        activeEngineId: 'gpt-5' as unknown as 'claude',
        maxLineWidth: 99999,
        fontScaleLevel: 9 as unknown as 1,
      },
      base,
    );
    expect(s.concurrency).toBe(1);
    expect(s.activeEngineId).toBe('claude');
    expect(s.maxLineWidth).toBe(1200);
    // 字号档位先夹到 1–5，9 → 5（合法档位）
    expect(s.fontScaleLevel).toBe(5);
  });

  it('passPromptVia 只接受 stdin/arg', () => {
    const s = normalizeSettings(
      { engines: { ...base.engines, custom: { ...base.engines.custom, passPromptVia: 'weird' as unknown as 'stdin' } } },
      base,
    );
    expect(s.engines.custom.passPromptVia).toBe('stdin');
  });
});
