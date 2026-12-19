// 引擎探测（claude / codex / custom）+ 30s 缓存 + 单引擎 12s 硬上限
// 设计要点：
// - 各引擎内部两次探测（版本 + 登录态）并行执行、单次 7s 超时（见 claudeEngine / codexEngine）
//   → 正常负载下 5s 内返回；缓慢/重载时最坏由 PER_ENGINE_TIMEOUT 兜底（约 10~12s）
// - 超时、抛异常属于「瞬时失败」：结果照常返回给界面，但**不写入** 30s 缓存（同时丢弃旧缓存），
//   下一次调用会重新探测；「未安装 / 未登录 / 自定义命令未填」等确定性结果仍走 30s 缓存
// - inflight 保持并发复用：同一时刻只跑一个探测批次
import type { EngineStatus } from '../../shared/types';
import { ENGINE_NAMES } from '../../shared/constants';
import type { AgentEngine } from './agentEngine';

interface Cache {
  at: number;
  list: EngineStatus[];
}
let cache: Cache | null = null;
let inflight: Promise<EngineStatus[]> | null = null;
const CACHE_TTL = 30_000;
/** 单引擎整体硬上限（含其内部全部探测）；正常负载下探测并行，一般 5s 内完成 */
export const PER_ENGINE_TIMEOUT = 12_000;

/** 瞬时失败（超时 / 异常）的文案前缀；这类结果不缓存 */
const TRANSIENT_MESSAGE = /^(检测超时|检测失败)/;

export interface DetectOptions {
  /** 覆盖单引擎硬上限（毫秒）。仅供单元测试缩短等待，生产调用不传。 */
  perEngineTimeoutMs?: number;
}

/** 判断某个引擎状态是否属于瞬时失败（超时 / 抛异常），瞬时失败不写入缓存 */
export function isTransientStatus(status: EngineStatus): boolean {
  return status.availability === 'error' && TRANSIENT_MESSAGE.test(status.message ?? '');
}

function errorStatus(id: string, name: string, message: string): EngineStatus {
  return { id, name, availability: 'error', message, checkedAt: Date.now() };
}

interface Settled {
  status: EngineStatus;
  transient: boolean;
}

export async function detectAll(
  engines: AgentEngine[],
  force = false,
  options: DetectOptions = {},
): Promise<EngineStatus[]> {
  if (!force && cache && Date.now() - cache.at < CACHE_TTL) return cache.list;
  if (!force && inflight) return inflight;
  const perEngineTimeout = Math.max(1, options.perEngineTimeoutMs ?? PER_ENGINE_TIMEOUT);
  const run = (async (): Promise<EngineStatus[]> => {
    const settled = await Promise.all(
      engines.map(async (engine): Promise<Settled> => {
        let timer: NodeJS.Timeout | null = null;
        let timerFired = false;
        try {
          const timeout = new Promise<EngineStatus>((resolve) => {
            timer = setTimeout(() => {
              timerFired = true;
              resolve(errorStatus(engine.id, engine.name, '检测超时'));
            }, perEngineTimeout);
          });
          const status = await Promise.race([engine.detect(), timeout]);
          return { status, transient: timerFired || isTransientStatus(status) };
        } catch (e) {
          const msg = e instanceof Error ? e.message : String(e);
          return { status: errorStatus(engine.id, engine.name, `检测失败：${msg}`), transient: true };
        } finally {
          if (timer) clearTimeout(timer);
        }
      }),
    );
    const list = engines.map((engine, index) => {
      const found = settled[index]?.status;
      return (
        found ?? {
          id: engine.id,
          name: ENGINE_NAMES[engine.id] ?? engine.name,
          availability: 'error' as const,
          message: '检测失败',
          checkedAt: Date.now(),
        }
      );
    });
    // 只要有一个引擎是瞬时失败，本次结果就不进缓存（下次调用重新探测，避免用户被 30s 陈旧错误挡住）
    if (settled.some((s) => s.transient)) {
      cache = null;
    } else {
      cache = { at: Date.now(), list };
    }
    return list;
  })();
  inflight = run;
  try {
    return await run;
  } finally {
    if (inflight === run) inflight = null;
  }
}

export function clearDetectCache(): void {
  cache = null;
}
