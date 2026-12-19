import { describe, expect, it } from 'vitest';
import { clearDetectCache, detectAll, isTransientStatus, PER_ENGINE_TIMEOUT } from '../../../src/main/agents/detect';
import type { AgentEngine } from '../../../src/main/agents/agentEngine';
import type { EngineId, EngineStatus } from '../../../src/shared/types';

/** QA 侧独立验证 P2-6 的缓存策略（不照抄工程师用例，重点覆盖「旧缓存被清」这条链路） */
function fakeEngine(id: EngineId, run: () => Promise<EngineStatus>): AgentEngine {
  return {
    id,
    name: String(id),
    detect: run,
    run: () => ({ cancel(): void {} }),
  } as unknown as AgentEngine;
}

const ready = (id: EngineId): EngineStatus => ({
  id,
  name: String(id),
  availability: 'ready',
  version: '0.0.1',
  checkedAt: Date.now(),
});

describe('QA · 检测缓存策略（P2-6）', () => {
  it('单引擎硬上限 ≥ 10s，且两个 CLI 探测已并行（源码级核对）', async () => {
    expect(PER_ENGINE_TIMEOUT).toBeGreaterThanOrEqual(10_000);
    // 两个内置引擎的 detect 都用 Promise.all 并行，不再串行累加
    const fs = await import('node:fs');
    const path = await import('node:path');
    for (const f of ['claudeEngine.ts', 'codexEngine.ts']) {
      const src = fs.readFileSync(path.resolve(__dirname, '../../../src/main/agents', f), 'utf8');
      const detectBody = src.slice(src.indexOf('async detect'));
      expect(detectBody, `${f} 探测应并行`).toContain('Promise.all');
      expect(src).toMatch(/const PROBE_TIMEOUT = \d+/);
      const m = /const PROBE_TIMEOUT = (\d+)/.exec(src);
      expect(Number(m?.[1] ?? 0)).toBeGreaterThanOrEqual(6000);
    }
  });

  it('瞬时失败会「清掉旧缓存」：force 探测超时后，后续非 force 调用必须重新探测（不吃旧缓存）', async () => {
    clearDetectCache();
    let okCalls = 0;
    const ok = fakeEngine('claude', async () => {
      okCalls += 1;
      return ready('claude');
    });
    // 1) 先建立确定性缓存
    const first = await detectAll([ok]);
    expect(first[0].availability).toBe('ready');
    expect(okCalls).toBe(1);
    // 2) 未强制时命中缓存，不再探测
    await detectAll([ok]);
    expect(okCalls).toBe(1);

    // 3) 强制探测（模拟用户点「重新检测」），此时另一个引擎超时 → 应清空旧缓存
    let slowCalls = 0;
    const slow = fakeEngine('codex', () => {
      slowCalls += 1;
      return new Promise<EngineStatus>(() => {});
    });
    const forced = await detectAll([ok, slow], true, { perEngineTimeoutMs: 50 });
    expect(forced[1].availability).toBe('error');
    expect(forced[1].message).toBe('检测超时');
    expect(isTransientStatus(forced[1])).toBe(true);
    expect(okCalls).toBe(2);
    expect(slowCalls).toBe(1);

    // 4) 关键：非 force 调用不得再返回步骤 1 的旧缓存 → 必须重新探测两个引擎
    const after = await detectAll([ok, slow], false, { perEngineTimeoutMs: 50 });
    expect(slowCalls).toBe(2);
    expect(okCalls).toBe(3);
    expect(after[1].message).toBe('检测超时');
  });

  it('确定性结果仍走 30s 缓存（未安装/未登录不重复 spawn）', async () => {
    clearDetectCache();
    let calls = 0;
    const eng = fakeEngine('codex', async () => {
      calls += 1;
      return {
        id: 'codex',
        name: 'Codex',
        availability: 'not-logged-in',
        version: '1.0.0',
        message: '已安装但未登录',
        checkedAt: Date.now(),
      } as EngineStatus;
    });
    await detectAll([eng]);
    await detectAll([eng]);
    await detectAll([eng]);
    expect(calls).toBe(1);
    // force 绕过缓存
    await detectAll([eng], true);
    expect(calls).toBe(2);
  });

  it('inflight 复用：并发两次 detectAll 只跑一批', async () => {
    clearDetectCache();
    let calls = 0;
    const slowish = fakeEngine('claude', async () => {
      calls += 1;
      await new Promise((r) => setTimeout(r, 80));
      return ready('claude');
    });
    const [a, b] = await Promise.all([detectAll([slowish]), detectAll([slowish])]);
    expect(a[0].availability).toBe('ready');
    expect(b[0].availability).toBe('ready');
    expect(calls).toBe(1);
  });
});
