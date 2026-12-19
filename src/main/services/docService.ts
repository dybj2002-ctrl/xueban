// 文档服务：读取（只读）、解码、指纹、标题、prev/next、阅读状态
import fs from 'node:fs/promises';
import path from 'node:path';
import type { DocPayload } from '../../shared/types';
import type { StateStore } from '../store/stateStore';
import type { LibraryService } from './libraryService';
import { resolveSafe } from '../protocol/pathGuard';
import { decodeBuffer } from './encoding';
import { makeDocKey, sha1Hex } from './hash';
import { stripExt } from './scanner';

const HTML_EXTS = new Set(['html', 'htm']);
const EMBED_MAX_BYTES = 20 * 1024 * 1024;

function stripTags(s: string): string {
  return s.replace(/<[^>]*>/g, ' ');
}

function decodeEntities(s: string): string {
  return s
    .replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&amp;/gi, '&');
}

export function extractTitle(text: string, isMd: boolean, displayName: string): string {
  if (isMd) {
    const m = /^#\s+(.+)$/m.exec(text.replace(/\r\n/g, '\n'));
    if (m && m[1].trim()) {
      return decodeEntities(stripTags(m[1])).replace(/\s+/g, ' ').trim().slice(0, 120);
    }
    return displayName;
  }
  const tm = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(text);
  if (tm) {
    const t = decodeEntities(stripTags(tm[1])).replace(/\s+/g, ' ').trim();
    if (t) return t.slice(0, 120);
  }
  const hm = /<h1[^>]*>([\s\S]*?)<\/h1>/i.exec(text);
  if (hm) {
    const t = decodeEntities(stripTags(hm[1])).replace(/\s+/g, ' ').trim();
    if (t) return t.slice(0, 120);
  }
  return displayName;
}

export class DocService {
  constructor(
    private readonly store: StateStore,
    private readonly libraries: LibraryService,
  ) {}

  async open(libraryId: string, relPath: string): Promise<DocPayload> {
    const lib = this.store.findLibrary(libraryId);
    if (!lib) throw new Error('资料库不存在，可能已被移除');
    const abs = await resolveSafe(lib.rootPath, relPath);
    if (!abs) throw new Error(`文档不存在或无法访问：${relPath}`);
    let buf: Buffer;
    let stat;
    try {
      buf = await fs.readFile(abs);
      stat = await fs.stat(abs);
    } catch {
      throw new Error(`读取文档失败：${relPath}`);
    }
    const decoded = decodeBuffer(buf);
    const fingerprint = sha1Hex(buf).slice(0, 16);
    const ext = path.extname(abs).slice(1).toLowerCase();
    const isMd = ext === 'md' || ext === 'markdown';
    const name = path.basename(abs);
    const displayName = stripExt(name);
    const trimmedRel = relPath.replace(/\\/g, '/').replace(/^\/+/, '');
    const title = extractTitle(decoded.text, isMd, displayName);

    let scan = this.libraries.getScan(libraryId);
    if (!scan) {
      try {
        scan = await this.libraries.rescan(libraryId);
      } catch {
        scan = undefined;
      }
    }
    const docs = scan?.docs ?? [];
    const current = docs.find((d) => d.relPath === trimmedRel);
    const docKey = current?.docKey ?? makeDocKey(lib.rootPath, trimmedRel);
    let prevRelPath: string | null = null;
    let nextRelPath: string | null = null;
    if (current) {
      const sameDir = docs.filter((d) => d.dirRelPath === current.dirRelPath);
      const idx = sameDir.findIndex((d) => d.relPath === current.relPath);
      if (idx > 0) prevRelPath = sameDir[idx - 1].relPath;
      if (idx >= 0 && idx < sameDir.length - 1) nextRelPath = sameDir[idx + 1].relPath;
    }

    const reading = this.store.setReading(docKey, { lastOpenedAt: Date.now() });
    this.libraries.markOpened(libraryId, trimmedRel);

    return {
      docKey,
      libraryId,
      relPath: trimmedRel,
      name,
      displayName,
      kind: isMd ? 'md' : 'html',
      ext,
      title,
      raw: decoded.text,
      encoding: decoded.encoding,
      encodingFallback: decoded.fallback,
      size: stat.size,
      mtimeMs: stat.mtimeMs,
      fingerprint,
      reading,
      prevRelPath,
      nextRelPath,
    };
  }

  /**
   * 批注写回 HTML 文档（用户显式操作，覆盖默认「原文件只读」策略）：
   * 路径防护 → 仅限 html/htm → 原内容滚动备份到 dataDir/embed-backups/<docKey>.html
   * → 临时文件 + rename 原子写入（失败退回直接覆盖）。
   */
  async writeHtml(
    libraryId: string,
    relPath: string,
    html: string,
  ): Promise<{ size: number; mtimeMs: number; fingerprint: string }> {
    const lib = this.store.findLibrary(libraryId);
    if (!lib) throw new Error('资料库不存在，可能已被移除');
    if (typeof html !== 'string' || html.trim().length === 0) throw new Error('写入内容为空');
    if (Buffer.byteLength(html, 'utf8') > EMBED_MAX_BYTES) throw new Error('写入内容过大（超过 20MB 上限）');
    const abs = await resolveSafe(lib.rootPath, relPath);
    if (!abs) throw new Error(`文档不存在或无法访问：${relPath}`);
    const ext = path.extname(abs).slice(1).toLowerCase();
    if (!HTML_EXTS.has(ext)) throw new Error('目前只支持把批注写入 HTML 文档');

    // 滚动备份（覆盖上一版）：放在应用数据目录，不往资料库目录新增文件
    try {
      const docKey = makeDocKey(lib.rootPath, relPath.replace(/\\/g, '/').replace(/^\/+/, ''));
      const backupDir = path.join(this.store.dataDir, 'embed-backups');
      await fs.mkdir(backupDir, { recursive: true });
      await fs.copyFile(abs, path.join(backupDir, `${docKey}.html`));
    } catch {
      // 备份失败不阻断写入
    }

    const buf = Buffer.from(html, 'utf8');
    const tmp = `${abs}.xb-tmp`;
    try {
      await fs.writeFile(tmp, buf);
      try {
        await fs.rename(tmp, abs);
      } catch {
        // Windows 上目标被占用等场景：退回直接覆盖
        await fs.writeFile(abs, buf);
        await fs.rm(tmp, { force: true });
      }
    } catch {
      try {
        await fs.rm(tmp, { force: true });
      } catch {
        // ignore
      }
      throw new Error(`写入文档失败：${relPath}`);
    }
    const stat = await fs.stat(abs);
    const content = await fs.readFile(abs);
    return { size: stat.size, mtimeMs: stat.mtimeMs, fingerprint: sha1Hex(content).slice(0, 16) };
  }
}
