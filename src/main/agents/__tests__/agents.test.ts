import { afterAll, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { activeProcessCount, runProcess } from '../processRunner';
import { createCustomEngine, findExecutable, parseTemplate, resolveCustomSpawn } from '../customEngine';
import { AgentRunner } from '../agentRunner';
import { clearDetectCache, detectAll, isTransientStatus, PER_ENGINE_TIMEOUT } from '../detect';
import type { AgentEngine } from '../agentEngine';
import { StateStore } from '../../store/stateStore';
import { defaultSettings } from '../../store/defaults';
import { QuestionService } from '../../services/questionService';
import type { Anchor, EngineId, EngineStatus, QuestionItem } from '../../../shared/types';
import { CH } from '../../../shared/ipc';
import { flushAll } from '../../store/jsonFile';

const mockPath = path.join(process.cwd(), 'tools', 'mock-agent.mjs');
const mockPosix = mockPath.replace(/\\/g, '/');
const tmpDirs: string[] = [];

function mkTmp(prefix: string): string {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tmpDirs.push(d);
  return d;
}

function anchor(quote = '原文引文'): Anchor {
  return {
    quote,
    prefix: '前文',
    suffix: '后文',
    startOffset: 0,
    endOffset: quote.length,
    fingerprint: 'fp',
    createdAt: 1,
  };
}

afterAll(async () => {
  await flushAll();
  for (const d of tmpDirs) {
    try {
      fs.rmSync(d, { recursive: true, force: true });
    } catch {
      // ignore
    }
  }
});

describe('processRunner', () => {
  it('stdin 传 prompt，stdout 分段流式输出，退出码 0', async () => {
    const h = runProcess({
      cmd: process.execPath,
      args: [mockPath, '--delay', '15', '--chunks', '3'],
      cwd: process.cwd(),
      stdinText: '【原文片段】\n某段原文\n\n【用户的问题】\n测试问题甲',
      timeoutMs: 8000,
    });
    let streamed = '';
    h.onStdout((c) => {
      streamed += c;
    });
    const res = await h.done;
    expect(res.code).toBe(0);
    expect(res.timedOut).toBe(false);
    expect(res.cancelled).toBe(false);
    expect(res.stderr).toBe('');
    expect(streamed).toContain('第 1/3 段');
    expect(streamed).toContain('第 3/3 段');
    expect(res.stdout).toContain('测试问题甲');
    expect(res.stdout).toContain('某段原文');
    expect(activeProcessCount()).toBe(0);
  });

  it('--fail 返回非零退出码与 stderr', async () => {
    const h = runProcess({
      cmd: process.execPath,
      args: [mockPath, '--fail', '--chunks', '1', '--delay', '5'],
      cwd: process.cwd(),
      stdinText: '【用户的问题】\n失败测试',
      timeoutMs: 8000,
    });
    const res = await h.done;
    expect(res.code).toBe(1);
    expect(res.stderr).toContain('simulated failure');
  });

  it('超时会终止进程（--hang）', async () => {
    const h = runProcess({
      cmd: process.execPath,
      args: [mockPath, '--hang', '--chunks', '1', '--delay', '5'],
      cwd: process.cwd(),
      stdinText: '【用户的问题】\n挂起测试',
      timeoutMs: 600,
    });
    const res = await h.done;
    expect(res.timedOut).toBe(true);
    expect(res.stdout).toContain('第 1/1 段');
    expect(activeProcessCount()).toBe(0);
  });

  it('cancel 会终止进程并标记 cancelled', async () => {
    const h = runProcess({
      cmd: process.execPath,
      args: [mockPath, '--hang', '--chunks', '1', '--delay', '5'],
      cwd: process.cwd(),
      stdinText: '【问题】\n取消测试',
      timeoutMs: 30000,
    });
    setTimeout(() => h.cancel(), 150);
    const res = await h.done;
    expect(res.cancelled).toBe(true);
    expect(res.timedOut).toBe(false);
    expect(activeProcessCount()).toBe(0);
  });

  it('命令不存在时产生 spawnError（ENOENT）', async () => {
    const h = runProcess({
      cmd: 'xueban-definitely-not-exist-cmd',
      args: [],
      cwd: process.cwd(),
      stdinText: '',
      timeoutMs: 3000,
    });
    const res = await h.done;
    expect(res.spawnError).toBeDefined();
    expect(res.spawnError?.code).toBe('ENOENT');
  });
});

describe('customEngine', () => {
  it('模板解析：{prompt} 为 argv 级替换，绝不经过 shell', () => {
    const parsed = parseTemplate('node "my script.mjs" --delay 10');
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.argv).toEqual(['node', 'my script.mjs', '--delay', '10']);
    const pipe = parseTemplate('node a.mjs | cat');
    expect(pipe.ok).toBe(false);

    const r = resolveCustomSpawn(
      { commandTemplate: 'node agent.mjs --ask {prompt} --json', passPromptVia: 'stdin', extraArgs: '' },
      '问题内容; rm -rf /',
    );
    expect(r.ok).toBe(true);
    expect(r.spawn!.args).toEqual(['agent.mjs', '--ask', '问题内容; rm -rf /', '--json']);
    expect(r.spawn!.stdinText).toBeUndefined();

    const r2 = resolveCustomSpawn(
      { commandTemplate: 'node agent.mjs', passPromptVia: 'stdin', extraArgs: '--verbose' },
      '问题',
    );
    expect(r2.spawn!.args).toEqual(['agent.mjs', '--verbose']);
    expect(r2.spawn!.stdinText).toBe('问题');

    const r3 = resolveCustomSpawn({ commandTemplate: 'node agent.mjs', passPromptVia: 'arg', extraArgs: '' }, '问题');
    expect(r3.spawn!.args).toEqual(['agent.mjs', '问题']);
    expect(r3.spawn!.stdinText).toBeUndefined();
  });

  it('detect：空模板/未找到命令不崩溃', async () => {
    const empty = createCustomEngine(() => ({ commandTemplate: '', passPromptVia: 'stdin', extraArgs: '' }));
    const s1 = await empty.detect();
    expect(s1.availability).toBe('error');
    const missing = createCustomEngine(() => ({
      commandTemplate: 'xueban-not-exist-xyz --flag',
      passPromptVia: 'stdin',
      extraArgs: '',
    }));
    const s2 = await missing.detect();
    expect(s2.availability).toBe('not-installed');
    expect(findExecutable('xueban-not-exist-xyz')).toBeNull();
    const ok = createCustomEngine(() => ({
      commandTemplate: `node "${mockPosix}" --chunks 1 --delay 5`,
      passPromptVia: 'stdin',
      extraArgs: '',
    }));
    const s3 = await ok.detect();
    expect(s3.availability).toBe('ready');
  });
});

interface RunnerEnv {
  dir: string;
  store: StateStore;
  questions: QuestionService;
  runner: AgentRunner;
  events: Array<{ channel: string; payload: Record<string, unknown> }>;
  addQ: (q: string) => QuestionItem;
}

function makeRunner(template: string, timeoutSec = 5): RunnerEnv {
  const dir = mkTmp('xueban-runner-');
  const store = new StateStore(dir);
  store.settings = defaultSettings();
  store.settings.activeEngineId = 'custom';
  store.settings.engines.custom.commandTemplate = template;
  store.settings.engines.custom.passPromptVia = 'stdin';
  store.settings.timeoutSec = timeoutSec;
  store.libraries = [{ id: 'lib1', rootPath: path.join(dir, 'lib'), name: 'lib', addedAt: 1, lastUsedAt: 1 }];
  store.engines = [{ id: 'custom', name: '自定义命令', availability: 'ready', checkedAt: 1 }];
  const questions = new QuestionService(store);
  const engines = new Map<string, AgentEngine>();
  engines.set('custom', createCustomEngine(() => store.settings.engines.custom));
  const events: Array<{ channel: string; payload: Record<string, unknown> }> = [];
  const runner = new AgentRunner({
    store,
    questions,
    engines,
    emit: (channel, payload) => events.push({ channel, payload: payload as Record<string, unknown> }),
    dataDir: dir,
    existsDir: (p) => fs.existsSync(p),
  });
  const addQ = (q: string): QuestionItem =>
    questions.add({ libraryId: 'lib1', relPath: 'a.html', docKey: 'dk-test', anchor: anchor(), question: q });
  return { dir, store, questions, runner, events, addQ };
}

describe('agentRunner（串行执行器）', () => {
  it('3 条待发送严格串行完成，回答与各自引文/问题匹配不串位', async () => {
    const env = makeRunner(`node "${mockPosix}" --delay 25 --chunks 2`);
    const q1 = env.addQ('问题甲');
    const q2 = env.addQ('问题乙');
    const q3 = env.addQ('问题丙');
    env.runner.sendAll();
    await env.runner.waitIdle();
    const all = env.store.questions;
    expect(all.every((q) => q.status === 'done')).toBe(true);
    for (const [id, qtext] of [
      [q1.id, '问题甲'],
      [q2.id, '问题乙'],
      [q3.id, '问题丙'],
    ] as const) {
      const item = env.store.findQuestion(id)!;
      expect(item.answer).toBeDefined();
      expect(item.answer!.text).toContain(qtext);
      expect(item.answer!.text).toContain('原文引文');
      expect(item.answer!.engineName).toBe('自定义命令');
      expect(item.answer!.durationMs).toBeGreaterThanOrEqual(0);
    }
    // 串行顺序：每条 running → done 后才开始下一条
    const statuses = env.events
      .filter((e) => e.channel === CH.evAgentStatus)
      .map((e) => `${String(e.payload.questionId)}:${String(e.payload.status)}`);
    expect(statuses).toEqual([
      `${q1.id}:running`,
      `${q1.id}:done`,
      `${q2.id}:running`,
      `${q2.id}:done`,
      `${q3.id}:running`,
      `${q3.id}:done`,
    ]);
    // 有流式增量事件
    const deltas = env.events.filter((e) => e.channel === CH.evAgentDelta);
    expect(deltas.length).toBeGreaterThanOrEqual(3);
    const joined = deltas.map((d) => String(d.payload.text)).join('');
    expect(joined.length).toBeGreaterThan(0);
  });

  it('--fail → 失败卡片错误 kind=exit-code，后续条目继续执行', async () => {
    const env = makeRunner(`node "${mockPosix}" --delay 5 --chunks 1 --fail`);
    const q1 = env.addQ('失败问题');
    const q2 = env.addQ('第二条');
    env.runner.sendAll();
    await env.runner.waitIdle();
    const item = env.store.findQuestion(q1.id)!;
    expect(item.status).toBe('error');
    expect(item.error?.kind).toBe('exit-code');
    expect(item.error?.message).toContain('退出码 1');
    expect(item.answer).toBeUndefined();
    expect(env.store.findQuestion(q2.id)!.status).toBe('error');
  });

  it('--empty → 错误 kind=empty-output', async () => {
    const env = makeRunner(`node "${mockPosix}" --empty`);
    const q = env.addQ('空输出');
    env.runner.sendOne(q.id);
    await env.runner.waitIdle();
    const item = env.store.findQuestion(q.id)!;
    expect(item.status).toBe('error');
    expect(item.error?.kind).toBe('empty-output');
  });

  it('--hang + 超时 → kind=timeout 且无残留进程', async () => {
    const env = makeRunner(`node "${mockPosix}" --hang --delay 5 --chunks 1`, 1);
    const q = env.addQ('超时问题');
    env.runner.sendOne(q.id);
    await env.runner.waitIdle();
    const item = env.store.findQuestion(q.id)!;
    expect(item.status).toBe('error');
    expect(item.error?.kind).toBe('timeout');
    expect(item.error?.message).toContain('超时');
    expect(activeProcessCount()).toBe(0);
  });

  it('cancelAll：当前条 cancelled，剩余条保持 queued', async () => {
    const env = makeRunner(`node "${mockPosix}" --delay 500 --chunks 2`);
    const q1 = env.addQ('会被取消');
    const q2 = env.addQ('保持待发送');
    env.runner.sendAll();
    // 等第一条进入 running
    for (let i = 0; i < 60; i++) {
      if (env.store.findQuestion(q1.id)?.status === 'running') break;
      await new Promise((r) => setTimeout(r, 25));
    }
    expect(env.store.findQuestion(q1.id)!.status).toBe('running');
    await new Promise((r) => setTimeout(r, 120));
    env.runner.cancelAll();
    await env.runner.waitIdle();
    const first = env.store.findQuestion(q1.id)!;
    expect(first.status).toBe('cancelled');
    expect(first.error?.kind).toBe('cancelled');
    expect(first.answer).toBeUndefined();
    expect(env.store.findQuestion(q2.id)!.status).toBe('queued');
    expect(activeProcessCount()).toBe(0);
  });
});

// ── detectAll：瞬时失败（超时 / 异常）不写 30s 缓存，确定性结果缓存，并发复用 inflight ──
function fakeEngine(id: EngineId, detect: () => Promise<EngineStatus>): AgentEngine {
  return {
    id,
    name: id,
    detect,
    run: () => ({ cancel(): void {} }),
  };
}

function readyStatus(id: EngineId): EngineStatus {
  return { id, name: id, availability: 'ready', version: '9.9.9', checkedAt: Date.now() };
}

describe('detectAll（超时与缓存策略）', () => {
  it('默认单引擎硬上限 ≥10s（覆盖并行探测 7s + 调度开销）', () => {
    expect(PER_ENGINE_TIMEOUT).toBeGreaterThanOrEqual(10000);
    expect(PER_ENGINE_TIMEOUT).toBeLessThanOrEqual(12000);
  });

  it('单引擎探测超时 → 返回「检测超时」且不写缓存，下次调用重新探测', async () => {
    clearDetectCache();
    let calls = 0;
    const slow = fakeEngine('claude', () => {
      calls += 1;
      return new Promise<EngineStatus>(() => {});
    });
    const first = await detectAll([slow], false, { perEngineTimeoutMs: 60 });
    expect(first).toHaveLength(1);
    expect(first[0].availability).toBe('error');
    expect(first[0].message).toBe('检测超时');
    expect(isTransientStatus(first[0])).toBe(true);
    expect(calls).toBe(1);
    // 若走了 30s 缓存，这里不会再调用 detect
    const second = await detectAll([slow], false, { perEngineTimeoutMs: 60 });
    expect(second[0].availability).toBe('error');
    expect(second[0].message).toBe('检测超时');
    expect(calls).toBe(2);
  });

  it('detect 抛异常 → 「检测失败：…」属瞬时失败，同样不写缓存', async () => {
    clearDetectCache();
    let calls = 0;
    const boom = fakeEngine('codex', async () => {
      calls += 1;
      throw new Error('spawn boom');
    });
    const first = await detectAll([boom]);
    expect(first[0].availability).toBe('error');
    expect(first[0].message).toContain('检测失败：spawn boom');
    expect(isTransientStatus(first[0])).toBe(true);
    const second = await detectAll([boom]);
    expect(second[0].message).toContain('检测失败：spawn boom');
    expect(calls).toBe(2);
  });

  it('正常结果（ready）写入缓存：30s 内重复调用不重新探测', async () => {
    clearDetectCache();
    let calls = 0;
    const ok = fakeEngine('claude', async () => {
      calls += 1;
      return readyStatus('claude');
    });
    const first = await detectAll([ok]);
    const second = await detectAll([ok]);
    expect(first[0].availability).toBe('ready');
    expect(second[0].availability).toBe('ready');
    expect(calls).toBe(1);
    // force=true 绕过缓存
    await detectAll([ok], true);
    expect(calls).toBe(2);
  });

  it('确定性失败（未安装 / 未登录 / 自定义命令未填）仍走缓存', async () => {
    clearDetectCache();
    let calls = 0;
    const notLogged = fakeEngine('codex', async () => {
      calls += 1;
      return { id: 'codex', name: 'Codex', availability: 'not-logged-in', checkedAt: Date.now() };
    });
    const notInstalled = fakeEngine('claude', async () => ({
      id: 'claude',
      name: 'Claude Code',
      availability: 'not-installed',
      message: '未安装 claude（PATH 中未找到命令）',
      checkedAt: Date.now(),
    }));
    const customUnset = fakeEngine('custom', async () => ({
      id: 'custom',
      name: '自定义命令',
      availability: 'error',
      message: '未填写自定义命令模板',
      checkedAt: Date.now(),
    }));
    const first = await detectAll([notLogged, notInstalled, customUnset]);
    const second = await detectAll([notLogged, notInstalled, customUnset]);
    expect(first.map((s) => s.availability)).toEqual(['not-logged-in', 'not-installed', 'error']);
    expect(second.map((s) => s.availability)).toEqual(['not-logged-in', 'not-installed', 'error']);
    expect(calls).toBe(1);
    expect(isTransientStatus(first[2])).toBe(false);
  });

  it('瞬时失败与正常引擎混合：整体不写缓存，下次全部重新探测', async () => {
    clearDetectCache();
    let okCalls = 0;
    let slowCalls = 0;
    const ok = fakeEngine('claude', async () => {
      okCalls += 1;
      return readyStatus('claude');
    });
    const slow = fakeEngine('codex', () => {
      slowCalls += 1;
      return new Promise<EngineStatus>(() => {});
    });
    const first = await detectAll([ok, slow], false, { perEngineTimeoutMs: 60 });
    expect(first[0].availability).toBe('ready');
    expect(first[1].message).toBe('检测超时');
    const second = await detectAll([ok, slow], false, { perEngineTimeoutMs: 60 });
    expect(second[1].message).toBe('检测超时');
    expect(okCalls).toBe(2);
    expect(slowCalls).toBe(2);
  });

  it('并发调用复用同一批探测（inflight）', async () => {
    clearDetectCache();
    let calls = 0;
    const slowOk = fakeEngine('custom', async () => {
      calls += 1;
      await new Promise((r) => setTimeout(r, 50));
      return readyStatus('custom');
    });
    const [r1, r2] = await Promise.all([detectAll([slowOk]), detectAll([slowOk])]);
    expect(r1[0].availability).toBe('ready');
    expect(r2[0].availability).toBe('ready');
    expect(calls).toBe(1);
    clearDetectCache();
  });
});
