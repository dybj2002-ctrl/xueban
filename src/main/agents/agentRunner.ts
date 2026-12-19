// 串行执行器：并发固定 1；待办 FIFO；sendOne 插队首；cancelAll 后剩余保持 queued
import shellQuote from 'shell-quote';
import type { AnswerRecord, EngineStatus, ErrorInfo, QuestionItem } from '../../shared/types';
import { CH } from '../../shared/ipc';
import { ENGINE_NAMES } from '../../shared/constants';
import { buildPrompt } from '../../shared/prompt';
import type { StateStore } from '../store/stateStore';
import type { QuestionService } from '../services/questionService';
import type { AgentEngine, AgentRunHandle } from './agentEngine';
import { errorInfo } from './agentEngine';

export type EmitChannel = (channel: string, payload: unknown) => void;

export interface RunnerDeps {
  store: StateStore;
  questions: QuestionService;
  engines: Map<string, AgentEngine>;
  emit: EmitChannel;
  dataDir: string;
  existsDir?: (p: string) => boolean;
}

export function parseExtraArgs(text: string): string[] {
  if (!text || !text.trim()) return [];
  try {
    const parsed = shellQuote.parse(text);
    return parsed.filter((t): t is string => typeof t === 'string');
  } catch {
    return [];
  }
}

export class AgentRunner {
  private todo: string[] = [];
  private pumping = false;
  private runningId: string | null = null;
  private currentHandle: AgentRunHandle | null = null;
  private abortAll = false;
  private deltaSeq = 0;

  constructor(private readonly deps: RunnerDeps) {}

  isBusy(): boolean {
    return this.pumping || this.runningId !== null;
  }

  /** 全部发送：把所有 queued 按 seq 升序加入待办 */
  sendAll(): void {
    const queued = this.deps.store.questions
      .filter((q) => q.status === 'queued')
      .sort((a, b) => a.seq - b.seq)
      .map((q) => q.id);
    // 保留当前 todo 中仍为 queued 的（顺序按 seq），避免重复
    const next: string[] = [];
    for (const id of queued) {
      if (id !== this.runningId && !next.includes(id)) next.push(id);
    }
    this.todo = next;
    this.abortAll = false;
    void this.pump();
  }

  /** 单条发送（↑ 立即发送 / 重试）：空闲即跑，忙则插到待办队首 */
  sendOne(id: string): void {
    const q = this.deps.store.findQuestion(id);
    if (!q) return;
    if (q.status !== 'queued') return;
    if (id === this.runningId) return;
    this.todo = [id, ...this.todo.filter((x) => x !== id)];
    this.abortAll = false;
    void this.pump();
  }

  retry(id: string): void {
    try {
      this.deps.questions.resetForRetry(id);
    } catch {
      return;
    }
    this.sendOne(id);
  }

  cancelOne(id: string): void {
    if (this.runningId === id && this.currentHandle) {
      this.currentHandle.cancel();
    }
  }

  cancelAll(): void {
    this.abortAll = true;
    this.todo = [];
    if (this.currentHandle) {
      this.currentHandle.cancel();
    }
  }

  private async pump(): Promise<void> {
    if (this.pumping) return;
    this.pumping = true;
    try {
      while (this.todo.length > 0) {
        if (this.abortAll) break;
        const id = this.todo.shift() as string;
        const q = this.deps.store.findQuestion(id);
        if (!q || q.status !== 'queued') continue;
        await this.runOne(id);
      }
    } finally {
      this.pumping = false;
      if (this.abortAll) this.abortAll = false;
    }
  }

  private fail(id: string, error: ErrorInfo): void {
    const q = this.deps.store.findQuestion(id);
    if (!q) return;
    const next = this.deps.questions.setFailure(id, error);
    if (!next) return;
    this.deps.emit(CH.evAgentStatus, {
      questionId: id,
      status: error.kind === 'cancelled' ? 'cancelled' : 'error',
      engineId: next.engineId,
      engineName: next.engineName,
      error,
    });
  }

  private async runOne(id: string): Promise<void> {
    const q0 = this.deps.store.findQuestion(id);
    if (!q0 || q0.status !== 'queued') return;
    const settings = this.deps.store.settings;
    const engineId = settings.activeEngineId;
    const engine = this.deps.engines.get(engineId);
    const engineName = engine?.name ?? ENGINE_NAMES[engineId] ?? engineId;
    const startedAt = Date.now();

    this.runningId = id;
    this.deps.questions.markRunning(id, engineId, engineName);
    this.deps.emit(CH.evAgentStatus, {
      questionId: id,
      status: 'running',
      engineId,
      engineName,
      startedAt,
    });

    try {
      if (!engine) {
        this.fail(id, errorInfo('invalid-config', `未知的引擎：${engineId}，请到设置中选择引擎`));
        return;
      }
      const status: EngineStatus | undefined = this.deps.store.engines.find((e) => e.id === engineId);
      if (!status || status.availability !== 'ready') {
        if (status?.availability === 'not-logged-in') {
          this.fail(id, errorInfo('not-logged-in', status.message || `${engineName} 未登录，请先在终端完成登录`));
        } else if (status?.availability === 'not-installed') {
          this.fail(id, errorInfo('not-installed', status.message || `未找到命令 ${engineId}，请确认已安装并在 PATH 中`));
        } else {
          this.fail(id, errorInfo('invalid-config', status?.message || `引擎 ${engineName} 当前不可用，请在设置中重新检测`));
        }
        return;
      }

      const prompt = buildPrompt({
        question: q0.question,
        quote: q0.anchor.quote,
        prefix: q0.anchor.prefix,
        suffix: q0.anchor.suffix,
      });

      let model: string | undefined;
      let extraArgs: string[] = [];
      if (engineId === 'claude') {
        model = settings.engines.claude.model.trim() || undefined;
        extraArgs = parseExtraArgs(settings.engines.claude.extraArgs);
      } else if (engineId === 'codex') {
        model = settings.engines.codex.model.trim() || undefined;
        extraArgs = parseExtraArgs(settings.engines.codex.extraArgs);
      }

      let cwd = settings.workDir && settings.workDir.trim() ? settings.workDir.trim() : this.deps.dataDir;
      if (this.deps.existsDir && !this.deps.existsDir(cwd)) cwd = this.deps.dataDir;

      let settled = false;
      let resolveFinished!: (r: { kind: 'done'; text: string } | { kind: 'error'; error: ErrorInfo }) => void;
      const finished = new Promise<{ kind: 'done'; text: string } | { kind: 'error'; error: ErrorInfo }>((resolve) => {
        resolveFinished = resolve;
      });
      const settle = (r: { kind: 'done'; text: string } | { kind: 'error'; error: ErrorInfo }): void => {
        if (settled) return;
        settled = true;
        resolveFinished(r);
      };

      let pendingDelta = '';
      let lastEmitAt = 0;
      let flushTimer: NodeJS.Timeout | null = null;
      const flush = (): void => {
        if (flushTimer) {
          clearTimeout(flushTimer);
          flushTimer = null;
        }
        if (!pendingDelta) return;
        const text = pendingDelta;
        pendingDelta = '';
        lastEmitAt = Date.now();
        this.deltaSeq += 1;
        this.deps.emit(CH.evAgentDelta, { questionId: id, text, seq: this.deltaSeq });
      };
      const emitDelta = (text: string): void => {
        pendingDelta += text;
        const now = Date.now();
        if (now - lastEmitAt >= 50) {
          flush();
        } else if (!flushTimer) {
          flushTimer = setTimeout(flush, 50);
        }
      };

      try {
        const handle = engine.run(
          {
            questionId: id,
            prompt,
            model,
            extraArgs,
            timeoutSec: settings.timeoutSec,
            cwd,
            customConfig: engineId === 'custom' ? settings.engines.custom : undefined,
          },
          (ev) => {
            if (settled) return;
            if (ev.type === 'text-delta') {
              emitDelta(ev.text);
            } else if (ev.type === 'done') {
              settle({ kind: 'done', text: ev.text });
            } else if (ev.type === 'error') {
              settle({ kind: 'error', error: ev.error });
            }
          },
        );
        this.currentHandle = handle;
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        settle({ kind: 'error', error: errorInfo('unknown', `调用失败：${msg}`) });
      }

      const result = await finished;
      settled = true;
      if (flushTimer) {
        clearTimeout(flushTimer);
        flushTimer = null;
      }
      flush();

      if (result.kind === 'done') {
        const finishedAt = Date.now();
        const durationMs = Math.max(0, finishedAt - startedAt);
        if (!result.text.trim()) {
          this.fail(id, errorInfo('empty-output', 'Agent 没有返回任何内容'));
          return;
        }
        const answer: AnswerRecord = {
          text: result.text,
          engineId,
          engineName,
          modelSnapshot: model,
          startedAt,
          finishedAt,
          durationMs,
        };
        this.deps.questions.setDone(id, answer);
        this.deps.emit(CH.evAgentStatus, {
          questionId: id,
          status: 'done',
          engineId,
          engineName,
          finalText: result.text,
          durationMs,
          startedAt,
          finishedAt,
        });
      } else {
        this.fail(id, result.error);
      }
    } finally {
      this.currentHandle = null;
      this.runningId = null;
    }
  }

  /** 供测试/退出使用：等待当前队列空闲 */
  async waitIdle(): Promise<void> {
    // 等待正在进行的 pump 与当前任务结束
    const deadline = Date.now() + 60_000;
    while ((this.pumping || this.runningId !== null) && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 10));
    }
  }
}

export type { QuestionItem };
