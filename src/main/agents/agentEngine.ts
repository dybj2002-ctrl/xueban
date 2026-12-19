import type { EngineConfigCustom, EngineId, EngineStatus, ErrorInfo } from '../../shared/types';

export interface AgentRunInput {
  questionId: string;
  prompt: string;
  model?: string;
  extraArgs: string[];
  timeoutSec: number;
  cwd: string;
  customConfig?: EngineConfigCustom;
}

export type AgentStreamEvent =
  | { type: 'text-delta'; text: string }
  | { type: 'done'; text: string }
  | { type: 'error'; error: ErrorInfo };

export interface AgentRunHandle {
  cancel(): void;
  readonly pid?: number;
}

export interface AgentEngine {
  readonly id: EngineId;
  readonly name: string;
  detect(): Promise<EngineStatus>;
  run(input: AgentRunInput, emit: (e: AgentStreamEvent) => void): AgentRunHandle;
}

export function detailTail(s: string | undefined | null, max = 800): string | undefined {
  if (!s) return undefined;
  const t = s.trim();
  if (!t) return undefined;
  return t.length > max ? t.slice(t.length - max) : t;
}

export function summarizeTail(s: string | undefined | null, max = 120): string {
  if (!s) return '';
  const lines = s
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const last = lines.length ? lines[lines.length - 1] : '';
  const t = last || s.trim();
  return t.length > max ? t.slice(0, max) + '…' : t;
}

export function errorInfo(kind: ErrorInfo['kind'], message: string, detail?: string | null): ErrorInfo {
  const info: ErrorInfo = { kind, message };
  const d = detailTail(detail, 800);
  if (d) info.detail = d;
  return info;
}
