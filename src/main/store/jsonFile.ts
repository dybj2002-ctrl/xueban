// 应用数据目录下的 JSON 持久化：原子写（tmp + fsync + rename）、损坏备份、按路径串行写队列 + 合并
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';

export interface ReadResult<T> {
  data: T;
  corrupt?: boolean;
}

export function backupCorruptSync(filePath: string, dataDir: string): string | null {
  try {
    if (!fsSync.existsSync(filePath)) return null;
    const backupDir = path.join(dataDir, 'backups');
    fsSync.mkdirSync(backupDir, { recursive: true });
    const name = path.basename(filePath);
    const target = path.join(backupDir, `${name}.${Date.now()}.corrupt.json`);
    fsSync.copyFileSync(filePath, target);
    return target;
  } catch {
    return null;
  }
}

export async function readJsonFile<T>(filePath: string, fallback: T, dataDir?: string): Promise<ReadResult<T>> {
  let txt: string;
  try {
    txt = await fs.readFile(filePath, 'utf8');
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return { data: fallback };
    // 读取失败也按损坏处理（不阻塞启动）
    if (dataDir) backupCorruptSync(filePath, dataDir);
    return { data: fallback, corrupt: true };
  }
  try {
    const parsed = JSON.parse(txt) as T;
    if (parsed === null || typeof parsed !== 'object') throw new Error('not-object');
    return { data: parsed };
  } catch {
    if (dataDir) backupCorruptSync(filePath, dataDir);
    return { data: fallback, corrupt: true };
  }
}

async function atomicWrite(filePath: string, data: unknown): Promise<void> {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  const tmp = filePath + '.tmp';
  const content = JSON.stringify(data, null, 2);
  const fd = await fs.open(tmp, 'w');
  try {
    await fd.writeFile(content, 'utf8');
    await fd.sync();
  } finally {
    await fd.close();
  }
  await fs.rename(tmp, filePath);
}

interface QueueState {
  pendingData?: unknown;
  hasPending: boolean;
  running: boolean;
  waiters: Array<{ resolve: () => void; reject: (e: unknown) => void }>;
  timer?: NodeJS.Timeout;
}

const queues = new Map<string, QueueState>();

function getQueue(filePath: string): QueueState {
  let q = queues.get(filePath);
  if (!q) {
    q = { hasPending: false, running: false, waiters: [] };
    queues.set(filePath, q);
  }
  return q;
}

async function drain(filePath: string, q: QueueState): Promise<void> {
  if (q.running) return;
  q.running = true;
  try {
    while (q.hasPending) {
      const data = q.pendingData;
      q.hasPending = false;
      q.pendingData = undefined;
      const waiters = q.waiters.splice(0);
      try {
        await atomicWrite(filePath, data);
        waiters.forEach((w) => w.resolve());
      } catch (e) {
        waiters.forEach((w) => w.reject(e));
      }
    }
  } finally {
    q.running = false;
    if (q.hasPending) void drain(filePath, q);
  }
}

/** 立即排队写入：同一文件串行；50ms 内的连续调用合并为最后一次（关键时机调用返回的 Promise 即本次落盘） */
export function writeJsonFile(filePath: string, data: unknown): Promise<void> {
  const q = getQueue(filePath);
  q.pendingData = data;
  q.hasPending = true;
  return new Promise<void>((resolve, reject) => {
    q.waiters.push({ resolve, reject });
    if (!q.running) {
      void drain(filePath, q);
    }
  });
}

/** 等待所有队列落盘（退出前调用） */
export async function flushAll(): Promise<void> {
  const entries = Array.from(queues.entries());
  await Promise.all(
    entries.map(async ([filePath, q]) => {
      while (q.hasPending || q.running) {
        if (!q.running && q.hasPending) await drain(filePath, q);
        else await new Promise((r) => setTimeout(r, 5));
      }
    }),
  );
}
