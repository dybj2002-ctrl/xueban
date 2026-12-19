// 路径防护：禁止穿越 / 绝对路径 / 空字节 / 符号链接逃逸 / 目录，且目标必须是库内常规文件
import fs from 'node:fs/promises';
import path from 'node:path';

function norm(p: string): string {
  return process.platform === 'win32' ? p.toLowerCase() : p;
}

function isInside(root: string, target: string): boolean {
  const r = norm(root);
  const t = norm(target);
  if (t === r) return true;
  const sep = path.sep;
  const withSep = r.endsWith(sep) ? r : r + sep;
  return t.startsWith(withSep);
}

/** 解析相对资料库根的路径；合法返回真实绝对路径（文件存在且为常规文件），否则返回 null */
export async function resolveSafe(root: string, rel: string): Promise<string | null> {
  if (typeof root !== 'string' || typeof rel !== 'string') return null;
  if (!root.trim() || !rel.trim()) return null;
  if (rel.includes('\0') || root.includes('\0')) return null;
  const cleaned = rel.replace(/\\/g, '/');
  if (cleaned.startsWith('/') || cleaned.startsWith('//')) return null;
  if (/^[a-zA-Z]:/.test(cleaned)) return null;
  if (path.isAbsolute(cleaned)) return null;

  let realRoot: string;
  try {
    realRoot = await fs.realpath(root);
  } catch {
    return null;
  }

  const candidate = path.resolve(realRoot, cleaned);
  if (!isInside(realRoot, candidate)) return null;

  let real: string;
  try {
    real = await fs.realpath(candidate);
  } catch {
    return null;
  }
  if (!isInside(realRoot, real)) return null;
  if (norm(real) === norm(realRoot)) return null; // 目录根自身不是文件

  try {
    const st = await fs.stat(real);
    if (!st.isFile()) return null;
  } catch {
    return null;
  }
  return real;
}

/** 校验某个绝对路径是否位于目录内（用于静态资源服务，不走 relative 解析） */
export async function resolveSafeAbsolute(root: string, absPath: string): Promise<string | null> {
  if (typeof root !== 'string' || typeof absPath !== 'string') return null;
  if (absPath.includes('\0') || root.includes('\0')) return null;
  let realRoot: string;
  let real: string;
  try {
    realRoot = await fs.realpath(root);
    real = await fs.realpath(absPath);
  } catch {
    return null;
  }
  if (!isInside(realRoot, real)) return null;
  if (norm(real) === norm(realRoot)) return null;
  try {
    const st = await fs.stat(real);
    if (!st.isFile()) return null;
  } catch {
    return null;
  }
  return real;
}
