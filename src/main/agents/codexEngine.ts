// codex CLI 适配器：codex exec --skip-git-repo-check --sandbox read-only --json --color never [-m M] [...extra] -
// prompt 走 stdin；未登录时检测为 not-logged-in 且不发起调用
import type { EngineStatus } from '../../shared/types';
import { createCodexStreamParser } from '../../shared/parsers/codexStreamParser';
import type { AgentEngine, AgentRunInput, AgentStreamEvent } from './agentEngine';
import { errorInfo, summarizeTail } from './agentEngine';
import { runProcess } from './processRunner';

const NAME = 'Codex';
/** 单次探测（--version / login status）超时：高负载下放宽到 7s，且两次探测并行 */
const PROBE_TIMEOUT = 7000;

async function quick(cmd: string, args: string[], timeoutMs: number): Promise<ReturnType<typeof runProcess>['done']> {
  const h = runProcess({ cmd, args, cwd: process.cwd(), timeoutMs });
  return h.done;
}

export function createCodexEngine(): AgentEngine {
  return {
    id: 'codex',
    name: NAME,

    async detect(): Promise<EngineStatus> {
      const checkedAt = Date.now();
      // 两次探测互不依赖：并行执行，避免高负载下串行耗时叠加超过单引擎上限
      const [vres, lres] = await Promise.all([
        quick('codex', ['--version'], PROBE_TIMEOUT),
        quick('codex', ['login', 'status'], PROBE_TIMEOUT),
      ]);
      if (vres.spawnError) {
        if (vres.spawnError.code === 'ENOENT') {
          return { id: 'codex', name: NAME, availability: 'not-installed', message: '未安装 codex（PATH 中未找到命令）', checkedAt };
        }
        return { id: 'codex', name: NAME, availability: 'error', message: `检测失败：${vres.spawnError.message}`, checkedAt };
      }
      if (vres.timedOut) return { id: 'codex', name: NAME, availability: 'error', message: '检测超时', checkedAt };
      const m = /(\d+\.\d+\.\d+)/.exec(vres.stdout) ?? /(\d+\.\d+\.\d+)/.exec(vres.stderr);
      const version = m ? m[1] : undefined;
      if (vres.code !== 0 && !version) {
        return {
          id: 'codex',
          name: NAME,
          availability: 'error',
          message: `codex --version 失败（退出码 ${vres.code}）`,
          checkedAt,
        };
      }
      const out = `${lres.stdout}\n${lres.stderr}`;
      if (/not\s+logged\s+in/i.test(out) || (lres.code !== 0 && lres.code !== null)) {
        return {
          id: 'codex',
          name: NAME,
          availability: 'not-logged-in',
          version,
          message: '已安装但未登录，请在终端运行 codex login',
          checkedAt,
        };
      }
      return { id: 'codex', name: NAME, availability: 'ready', version, checkedAt };
    },

    run(input: AgentRunInput, emit: (e: AgentStreamEvent) => void) {
      const args = ['exec', '--skip-git-repo-check', '--sandbox', 'read-only', '--json', '--color', 'never'];
      if (input.model && input.model.trim()) args.push('-m', input.model.trim());
      const extra = input.extraArgs.filter((a) => !a.includes('dangerously-skip-permissions'));
      args.push(...extra, '-');

      const parser = createCodexStreamParser();
      const handle = runProcess({
        cmd: 'codex',
        args,
        cwd: input.cwd,
        stdinText: input.prompt,
        timeoutMs: Math.max(1, input.timeoutSec) * 1000,
      });
      handle.onStdout((chunk) => {
        const t = parser.push(chunk);
        if (t) emit({ type: 'text-delta', text: t });
      });

      void handle.done.then((res) => {
        if (res.spawnError) {
          if (res.spawnError.code === 'ENOENT') {
            emit({ type: 'error', error: errorInfo('not-installed', '未找到命令 codex，请确认已安装并在 PATH 中') });
          } else {
            emit({ type: 'error', error: errorInfo('spawn-failed', `无法启动 codex 进程：${res.spawnError.message}`) });
          }
          return;
        }
        if (res.timedOut) {
          emit({
            type: 'error',
            error: errorInfo('timeout', `调用超时（${input.timeoutSec} 秒）已终止，可在设置中提高超时时间`),
          });
          return;
        }
        if (res.cancelled) {
          emit({ type: 'error', error: errorInfo('cancelled', '已取消') });
          return;
        }
        const parserErr = parser.errorMessage();
        if (parserErr) {
          emit({ type: 'error', error: errorInfo('exit-code', `Agent 返回错误：${summarizeTail(parserErr)}`, parserErr) });
          return;
        }
        if (res.code !== 0) {
          const tail = summarizeTail(res.stderr);
          emit({
            type: 'error',
            error: errorInfo('exit-code', `Agent 退出码 ${res.code}${tail ? `：${tail}` : ''}`, res.stderr),
          });
          return;
        }
        const text = parser.finalText();
        if (!text.trim()) {
          emit({ type: 'error', error: errorInfo('empty-output', 'Agent 没有返回任何内容') });
          return;
        }
        emit({ type: 'done', text });
      });

      return {
        get pid() {
          return handle.pid;
        },
        cancel(): void {
          handle.cancel();
        },
      };
    },
  };
}
