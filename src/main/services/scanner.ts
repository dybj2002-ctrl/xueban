// 资料库递归扫描：4 类后缀（大小写不敏感）、跳过 node_modules/.git/隐藏项、5000 文件与 5MB 上限
import fs from 'node:fs/promises';
import path from 'node:path';
import type { DocEntry, DocKind, ScanResult } from '../../shared/types';
import { MAX_FILES, MAX_FILE_BYTES, SKIP_DIRS, SUPPORTED_EXT } from '../../shared/constants';
import { makeDocKey } from './hash';

export interface ScanOptions {
  libraryId?: string;
  onProgress?: (scanned: number) => void;
}

export function stripExt(name: string): string {
  const idx = name.lastIndexOf('.');
  return idx > 0 ? name.slice(0, idx) : name;
}

function compareRelPath(a: string, b: string): number {
  const as = a.split('/');
  const bs = b.split('/');
  const len = Math.min(as.length, bs.length);
  for (let i = 0; i < len; i++) {
    if (as[i] !== bs[i]) {
      const aIsFile = i === as.length - 1;
      const bIsFile = i === bs.length - 1;
      if (aIsFile !== bIsFile) return aIsFile ? 1 : -1; // 目录优先
      return as[i].localeCompare(bs[i], 'zh-CN', { numeric: true });
    }
  }
  return as.length - bs.length;
}

export async function scanLibrary(rootPath: string, opts: ScanOptions = {}): Promise<ScanResult> {
  const started = Date.now();
  const docs: DocEntry[] = [];
  let truncated = false;
  let skippedTooLarge = 0;
  let skippedUnsupported = 0;
  let scanError: string | undefined;

  try {
    const st = await fs.stat(rootPath);
    if (!st.isDirectory()) {
      scanError = '目录不存在或无法访问';
    }
  } catch {
    scanError = '目录不存在或无法访问';
  }

  if (scanError) {
    return {
      libraryId: opts.libraryId ?? '',
      docs: [],
      truncated: false,
      skippedTooLarge: 0,
      skippedUnsupported: 0,
      durationMs: Date.now() - started,
      scanError,
    };
  }

  async function walk(dirAbs: string, relDir: string): Promise<void> {
    let entries;
    try {
      entries = await fs.readdir(dirAbs, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of entries) {
      if (docs.length >= MAX_FILES) {
        truncated = true;
        return;
      }
      const name = ent.name;
      if (name.startsWith('.')) continue; // 隐藏目录/文件
      const rel = relDir ? `${relDir}/${name}` : name;
      const abs = path.join(dirAbs, name);
      let isDir = ent.isDirectory();
      let isFile = ent.isFile();
      if (ent.isSymbolicLink()) {
        try {
          const lst = await fs.stat(abs);
          isDir = lst.isDirectory();
          isFile = lst.isFile();
        } catch {
          continue;
        }
      }
      if (isDir) {
        if (SKIP_DIRS.includes(name.toLowerCase())) continue;
        await walk(abs, rel);
        if (truncated) return;
        continue;
      }
      if (!isFile) continue;
      const ext = path.extname(name).slice(1).toLowerCase();
      const kind: DocKind | undefined = SUPPORTED_EXT[ext];
      if (!kind) {
        skippedUnsupported++;
        continue;
      }
      let fst;
      try {
        fst = await fs.stat(abs);
      } catch {
        continue;
      }
      if (fst.size > MAX_FILE_BYTES) {
        skippedTooLarge++;
        continue;
      }
      if (docs.length >= MAX_FILES) {
        truncated = true;
        return;
      }
      docs.push({
        docKey: makeDocKey(rootPath, rel),
        relPath: rel,
        dirRelPath: relDir,
        name,
        displayName: stripExt(name),
        kind,
        ext,
        size: fst.size,
        mtimeMs: fst.mtimeMs,
      });
      if (docs.length % 200 === 0) opts.onProgress?.(docs.length);
    }
  }

  await walk(rootPath, '');
  docs.sort((a, b) => compareRelPath(a.relPath, b.relPath));

  return {
    libraryId: opts.libraryId ?? '',
    docs,
    truncated,
    skippedTooLarge,
    skippedUnsupported,
    durationMs: Date.now() - started,
  };
}
