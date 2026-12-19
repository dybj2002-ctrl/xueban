// claude CLI 适配器：claude -p --output-format stream-json --include-partial-messages --verbose
//   --no-session-persistence --tools "" [--model M] [...extraArgs]
// prompt 走 stdin；绝不携带 --dangerously-skip-permissions
import type { EngineStatus } from '../../shared/types';
import { createClaudeStreamParser } from '../../shared/parsers/claudeStreamParser';
import type { AgentEngine, AgentRunInput, AgentStreamEvent } from './agentEngine';
import { errorInfo, summarizeTail } from './agentEngine';
import { runProcess } from './processRunner';

const NAME = 'Claude Code';
/** 单次探测（--version / auth status）超时：高负载下实测可到 5~7s，放宽到 7s 避免误判 */
const PROBE_TIMEOUT = 7000;

function cwdOrFallback(cwd: string): string {
  return cwd;
}

async function quick(cmd: string, args: string[], timeoutMs: number): Promise<ReturnType<typeof runProcess>['done']> {
  const h = runProcess({ cmd, args, cwd: cwdOrFallback(process.cwd()), timeoutMs });
  return h.done;
}

export function createClaudeEngine(): AgentEngine {
  return {
    id: 'claude',
    name: NAME,

    async detect(): Promise<EngineStatus> {
      const checkedAt = Date.now();
      // 两次探测互不依赖：并行执行（串行时高负载下 5.4s + 6.7s 会超过单引擎上限，被误判为「检测超时」）
      const [vres, ares] = await Promise.all([
        quick('claude', ['--version'], PROBE_TIMEOUT),
        quick('claude', ['auth', 'status'], PROBE_TIMEOUT),
      ]);
      if (vres.spawnError) {
        const code = vres.spawnError.code;
        if (code === 'ENOENT') {
          return { id: 'claude', name: NAME, availability: 'not-installed', message: '未安装 claude（PATH 中未找到命令）', checkedAt };
        }
        return { id: 'claude', name: NAME, availability: 'error', message: `检测失败：${vres.spawnError.message}`, checkedAt };
      }
      if (vres.timedOut) {
        return { id: 'claude', name: NAME, availability: 'error', message: '检测超时', checkedAt };
      }
      const m = /(\d+\.\d+\.\d+)/.exec(vres.stdout) ?? /(\d+\.\d+\.\d+)/.exec(vres.stderr);
      const version = m ? m[1] : undefined;
      if (vres.code !== 0 && !version) {
        return {
          id: 'claude',
          name: NAME,
          availability: 'error',
          message: `claude --version 失败（退出码 ${vres.code}）：${summarizeTail(vres.stderr)}`,
          checkedAt,
        };
      }
      // 登录态检查（输出 JSON；只解析最后一段平衡的 JSON 对象，stderr 噪声不当失败）
      // ares 已在上方并行完成；若它超时/无输出则 loggedIn 为 null（按「可尝试调用」处理，调用失败时会有明确错误）
      let loggedIn: boolean | null = null;
      try {
        const txt = ares.stdout;
        const start = txt.indexOf('{');
        const end = txt.lastIndexOf('}');
        if (start >= 0 && end > start) {
          const parsed = JSON.parse(txt.slice(start, end + 1)) as Record<string, unknown>;
          if (typeof parsed.loggedIn === 'boolean') loggedIn = parsed.loggedIn;
          else if (typeof parsed.authenticated === 'boolean') loggedIn = parsed.authenticated;
        }
      } catch {
        loggedIn = null;
      }
      if (loggedIn === false) {
        return {
          id: 'claude',
          name: NAME,
          availability: 'not-logged-in',
          version,
          message: '已安装但未登录，请在终端完成 claude 登录',
          checkedAt,
        };
      }
      return { id: 'claude', name: NAME, availability: 'ready', version, checkedAt };
    },

    run(input: AgentRunInput, emit: (e: AgentStreamEvent) => void) {
      const args = [
        '-p',
        '--output-format',
        'stream-json',
        '--include-partial-messages',
        '--verbose',
        '--no-session-persistence',
        '--tools',
        '',
      ];
      if (input.model && input.model.trim()) args.push('--model', input.model.trim());
      const extra = input.extraArgs.filter((a) => !a.includes('dangerously-skip-permissions'));
      args.push(...extra);

      const parser = createClaudeStreamParser();
      const handle = runProcess({
        cmd: 'claude',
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
        const final = parser.finalResult();
        const emitted = parser.emittedText();
        if (res.spawnError) {
          const code = res.spawnError.code;
          if (code === 'ENOENT') {
            emit({ type: 'error', error: errorInfo('not-installed', '未找到命令 claude，请确认已安装并在 PATH 中') });
          } else {
            emit({ type: 'error', error: errorInfo('spawn-failed', `无法启动 claude 进程：${res.spawnError.message}`) });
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
        if (final?.isError) {
          const msg = `Agent 返回错误：${summarizeTail(final.errText) || final.subtype || '未知错误'}`;
          emit({ type: 'error', error: errorInfo('exit-code', msg, `${final.errText ?? ''}\n${res.stderr}`) });
          return;
        }
        if (res.code !== 0) {
          const tail = summarizeTail(res.stderr) || summarizeTail(final?.errText);
          emit({
            type: 'error',
            error: errorInfo('exit-code', `Agent 退出码 ${res.code}${tail ? `：${tail}` : ''}`, res.stderr || final?.errText),
          });
          return;
        }
        const rawFinal = final && typeof final.text === 'string' ? final.text : '';
        const text = rawFinal.trim() ? rawFinal : emitted;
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
