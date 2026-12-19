// 自定义命令适配器：shell-quote 拆 argv（绝不经过 shell）；支持 {prompt} 占位（argv 级替换）或 stdin
import fs from 'node:fs';
import path from 'node:path';
import shellQuote from 'shell-quote';
import type { CustomTestResult, EngineConfigCustom, EngineStatus } from '../../shared/types';
import { createPlainTextParser } from '../../shared/parsers/plainTextParser';
import type { AgentEngine, AgentRunInput, AgentStreamEvent } from './agentEngine';
import { errorInfo, summarizeTail } from './agentEngine';
import { runProcess } from './processRunner';

const NAME = '自定义命令';

export function parseTemplate(template: string): { ok: true; argv: string[] } | { ok: false; message: string } {
  if (typeof template !== 'string' || !template.trim()) {
    return { ok: false, message: '未填写自定义命令模板' };
  }
  let parsed: ReturnType<typeof shellQuote.parse>;
  try {
    parsed = shellQuote.parse(template);
  } catch (e) {
    return { ok: false, message: `命令模板无法解析：${e instanceof Error ? e.message : String(e)}` };
  }
  const argv: string[] = [];
  for (const tok of parsed) {
    if (typeof tok !== 'string') {
      return { ok: false, message: '命令模板包含不支持的 shell 操作符（如管道/重定向），请写成简单的命令 + 参数' };
    }
    argv.push(tok);
  }
  if (argv.length === 0 || !argv[0].trim()) {
    return { ok: false, message: '未填写自定义命令模板' };
  }
  return { ok: true, argv };
}

export function findExecutable(cmd: string): string | null {
  if (!cmd) return null;
  if (cmd.includes('/') || cmd.includes('\\') || /^[a-zA-Z]:/.test(cmd)) {
    try {
      const st = fs.statSync(cmd);
      return st.isFile() ? cmd : null;
    } catch {
      return null;
    }
  }
  const pathEnv = process.env.PATH || process.env.Path || '';
  const exts =
    process.platform === 'win32'
      ? (process.env.PATHEXT || '.COM;.EXE;.BAT;.CMD')
          .split(';')
          .filter(Boolean)
      : [''];
  for (const rawDir of pathEnv.split(path.delimiter)) {
    const dir = rawDir.replace(/^"|"$/g, '').trim();
    if (!dir) continue;
    const candidates = process.platform === 'win32' ? exts.map((e) => path.join(dir, cmd.toLowerCase().endsWith(e.toLowerCase()) ? cmd : cmd + e)) : [path.join(dir, cmd)];
    for (const c of candidates) {
      try {
        if (fs.statSync(c).isFile()) return c;
      } catch {
        // continue
      }
    }
  }
  return null;
}

export interface ResolvedSpawn {
  cmd: string;
  args: string[];
  stdinText?: string;
}

export interface SpawnResolution {
  ok: boolean;
  spawn?: ResolvedSpawn;
  message?: string;
}

export function resolveCustomSpawn(cfg: EngineConfigCustom, prompt: string): SpawnResolution {
  const parsed = parseTemplate(cfg.commandTemplate);
  if (!parsed.ok) return { ok: false, message: parsed.message };
  const cmd = parsed.argv[0];
  let rest = parsed.argv.slice(1);
  let extra: string[] = [];
  if (cfg.extraArgs && cfg.extraArgs.trim()) {
    let extraParsed;
    try {
      extraParsed = shellQuote.parse(cfg.extraArgs);
    } catch (e) {
      return { ok: false, message: `附加参数无法解析：${e instanceof Error ? e.message : String(e)}` };
    }
    if (extraParsed.some((t) => typeof t !== 'string')) {
      return { ok: false, message: '附加参数包含不支持的 shell 操作符' };
    }
    extra = extraParsed as string[];
  }
  const hasPlaceholder = rest.some((t) => t.includes('{prompt}'));
  const useArg = hasPlaceholder || cfg.passPromptVia === 'arg';
  let stdinText: string | undefined = prompt;
  if (useArg) {
    if (hasPlaceholder) {
      rest = rest.map((t) => t.replace(/\{prompt\}/g, prompt));
    } else {
      rest = [...rest, prompt];
    }
    stdinText = undefined;
  }
  return { ok: true, spawn: { cmd, args: [...rest, ...extra], stdinText } };
}

export function createCustomEngine(getConfig: () => EngineConfigCustom): AgentEngine {
  return {
    id: 'custom',
    name: NAME,

    async detect(): Promise<EngineStatus> {
      const checkedAt = Date.now();
      const cfg = getConfig();
      if (!cfg) {
        return { id: 'custom', name: NAME, availability: 'error', message: '未配置自定义命令', checkedAt };
      }
      const parsed = parseTemplate(cfg.commandTemplate);
      if (!parsed.ok) {
        return { id: 'custom', name: NAME, availability: 'error', message: parsed.message, checkedAt };
      }
      const cmd = parsed.argv[0];
      if (!findExecutable(cmd)) {
        return { id: 'custom', name: NAME, availability: 'not-installed', message: `未找到命令：${cmd}`, checkedAt };
      }
      return { id: 'custom', name: NAME, availability: 'ready', message: '自定义命令已配置', checkedAt };
    },

    run(input: AgentRunInput, emit: (e: AgentStreamEvent) => void) {
      const cfg = input.customConfig;
      if (!cfg) {
        emit({ type: 'error', error: errorInfo('invalid-config', '未配置自定义命令') });
        return { cancel(): void {} };
      }
      const resolution = resolveCustomSpawn(cfg, input.prompt);
      if (!resolution.ok || !resolution.spawn) {
        emit({ type: 'error', error: errorInfo('invalid-config', `自定义命令无法解析：${resolution.message ?? '未知错误'}`) });
        return { cancel(): void {} };
      }
      const spawnSpec = resolution.spawn;
      const parser = createPlainTextParser();
      const handle = runProcess({
        cmd: spawnSpec.cmd,
        args: spawnSpec.args,
        cwd: input.cwd,
        stdinText: spawnSpec.stdinText,
        timeoutMs: Math.max(1, input.timeoutSec) * 1000,
      });
      handle.onStdout((chunk) => {
        const t = parser.push(chunk);
        if (t) emit({ type: 'text-delta', text: t });
      });
      void handle.done.then((res) => {
        if (res.spawnError) {
          if (res.spawnError.code === 'ENOENT') {
            emit({ type: 'error', error: errorInfo('not-installed', `未找到命令 ${spawnSpec.cmd}，请检查自定义命令模板与 PATH`) });
          } else {
            emit({ type: 'error', error: errorInfo('spawn-failed', `无法启动自定义命令：${res.spawnError.message}`) });
          }
          return;
        }
        if (res.timedOut) {
          emit({ type: 'error', error: errorInfo('timeout', `调用超时（${input.timeoutSec} 秒）已终止，可在设置中提高超时时间`) });
          return;
        }
        if (res.cancelled) {
          emit({ type: 'error', error: errorInfo('cancelled', '已取消') });
          return;
        }
        if (res.code !== 0) {
          const tail = summarizeTail(res.stderr);
          emit({
            type: 'error',
            error: errorInfo('exit-code', `自定义命令退出码 ${res.code}${tail ? `：${tail}` : ''}`, res.stderr),
          });
          return;
        }
        const text = parser.finalText();
        if (!text.trim()) {
          emit({ type: 'error', error: errorInfo('empty-output', '自定义命令没有返回任何内容') });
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

export function looksLikeInvalidTemplate(template: string): string | null {
  const parsed = parseTemplate(template);
  if (!parsed.ok) return parsed.message;
  return null;
}

/** 设置页「试运行一句」：用固定问题跑一次自定义命令（不进队列、不写库） */
export async function runCustomTest(
  cfg: EngineConfigCustom,
  options: { cwd?: string; timeoutSec?: number } = {},
): Promise<CustomTestResult> {
  const prompt = '请回答：1+1 等于几？';
  const resolution = resolveCustomSpawn(cfg, prompt);
  if (!resolution.ok || !resolution.spawn) {
    return { ok: false, output: '', error: errorInfo('invalid-config', `自定义命令无法解析：${resolution.message ?? '未知错误'}`) };
  }
  const spec = resolution.spawn;
  const handle = runProcess({
    cmd: spec.cmd,
    args: spec.args,
    cwd: options.cwd ?? process.cwd(),
    stdinText: spec.stdinText,
    timeoutMs: Math.min(15, Math.max(1, options.timeoutSec ?? 15)) * 1000,
  });
  const res = await handle.done;
  const output = res.stdout.trim().slice(0, 500);
  if (res.spawnError) {
    return { ok: false, output, error: errorInfo('not-installed', `无法启动自定义命令：${res.spawnError.message}`, res.stderr) };
  }
  if (res.timedOut) {
    return { ok: false, output, error: errorInfo('timeout', '试运行超时（15 秒）已终止') };
  }
  if (res.code !== 0) {
    return {
      ok: false,
      output,
      error: errorInfo('exit-code', `自定义命令退出码 ${res.code}${summarizeTail(res.stderr) ? `：${summarizeTail(res.stderr)}` : ''}`, res.stderr),
    };
  }
  if (!output) {
    return { ok: false, output: '', error: errorInfo('empty-output', '自定义命令没有返回任何内容') };
  }
  return { ok: true, output };
}
