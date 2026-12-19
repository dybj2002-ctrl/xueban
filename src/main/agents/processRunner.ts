// 子进程运行器：cross-spawn（解析 Windows .cmd shim）、prompt 只走 stdin、超时/取消 killTree
import crossSpawn from 'cross-spawn';
import { spawnSync } from 'node:child_process';

export interface ProcSpec {
  cmd: string;
  args: string[];
  cwd: string;
  stdinText?: string;
  timeoutMs: number;
  env?: NodeJS.ProcessEnv;
}

export interface ProcResult {
  code: number | null;
  signal: string | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  cancelled: boolean;
  spawnError?: NodeJS.ErrnoException;
}

export interface ProcHandle {
  readonly pid?: number;
  cancel(): void;
  done: Promise<ProcResult>;
  onStdout(cb: (chunk: string) => void): void;
  onStderr(cb: (chunk: string) => void): void;
}

const active = new Set<ProcHandle>();
const STDERR_CAP = 8000;

export function activeProcessCount(): number {
  return active.size;
}

export function killAllProcesses(): void {
  for (const h of Array.from(active)) {
    try {
      h.cancel();
    } catch {
      // ignore
    }
  }
}

function killChild(child: ReturnType<typeof crossSpawn>): void {
  const pid = child.pid;
  if (pid) {
    if (process.platform === 'win32') {
      try {
        spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
      } catch {
        // ignore
      }
    } else {
      try {
        child.kill('SIGKILL');
      } catch {
        // ignore
      }
    }
  }
  try {
    child.kill();
  } catch {
    // ignore
  }
}

export function runProcess(spec: ProcSpec): ProcHandle {
  let child: ReturnType<typeof crossSpawn> | null = null;
  let stdout = '';
  let stderr = '';
  let settled = false;
  let timedOut = false;
  let cancelled = false;
  let spawnError: NodeJS.ErrnoException | undefined;
  let timer: NodeJS.Timeout | null = null;
  let fallbackTimer: NodeJS.Timeout | null = null;
  let stdoutCb: ((c: string) => void) | null = null;
  let stderrCb: ((c: string) => void) | null = null;

  let resolveDone!: (r: ProcResult) => void;
  const done = new Promise<ProcResult>((resolve) => {
    resolveDone = resolve;
  });

  const clearTimers = (): void => {
    if (timer) clearTimeout(timer);
    if (fallbackTimer) clearTimeout(fallbackTimer);
    timer = null;
    fallbackTimer = null;
  };

  const finalize = (code: number | null, signal: string | null): void => {
    if (settled) return;
    settled = true;
    clearTimers();
    active.delete(handle);
    resolveDone({ code, signal, stdout, stderr, timedOut, cancelled, spawnError });
  };

  const armFallback = (): void => {
    if (fallbackTimer) clearTimeout(fallbackTimer);
    fallbackTimer = setTimeout(() => {
      finalize(null, null);
    }, 1500);
  };

  const handle: ProcHandle = {
    get pid(): number | undefined {
      return child?.pid;
    },
    cancel(): void {
      if (settled) return;
      cancelled = true;
      if (child) {
        killChild(child);
        armFallback();
      } else {
        finalize(null, null);
      }
    },
    done,
    onStdout(cb: (chunk: string) => void): void {
      stdoutCb = cb;
    },
    onStderr(cb: (chunk: string) => void): void {
      stderrCb = cb;
    },
  };

  try {
    child = crossSpawn(spec.cmd, spec.args, {
      cwd: spec.cwd,
      shell: false,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
      env: spec.env ? { ...process.env, ...spec.env } : process.env,
    });
  } catch (e) {
    spawnError = e as NodeJS.ErrnoException;
    finalize(null, null);
    return handle;
  }

  active.add(handle);

  child.on('error', (err) => {
    spawnError = err as NodeJS.ErrnoException;
    finalize(null, null);
  });

  child.stdout?.setEncoding('utf8');
  child.stdout?.on('data', (chunk: string) => {
    stdout += chunk;
    stdoutCb?.(chunk);
  });

  child.stderr?.setEncoding('utf8');
  child.stderr?.on('data', (chunk: string) => {
    stderr += chunk;
    if (stderr.length > STDERR_CAP) stderr = stderr.slice(stderr.length - STDERR_CAP);
    stderrCb?.(chunk);
  });

  child.on('close', (code, signal) => {
    finalize(code, signal);
  });

  // 写入 stdin（prompt 只走 stdin，不进命令行）；忽略 EPIPE
  try {
    child.stdin?.on('error', () => {});
    if (spec.stdinText !== undefined && spec.stdinText !== null) {
      child.stdin?.write(spec.stdinText, 'utf8');
    }
    child.stdin?.end();
  } catch {
    // ignore
  }

  timer = setTimeout(() => {
    if (settled) return;
    timedOut = true;
    if (child) {
      killChild(child);
      armFallback();
    } else {
      finalize(null, null);
    }
  }, Math.max(1, spec.timeoutMs));

  return handle;
}
