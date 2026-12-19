// 资料库服务：添加/移除/重扫/最近目录/最近文档（只读用户目录）
import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { AddLibraryResult, Library, ScanResult, SessionState } from '../../shared/types';
import { RECENT_LIBRARY_MAX } from '../../shared/constants';
import { normalizeRoot } from '../../shared/docKey';
import type { StateStore } from '../store/stateStore';
import { scanLibrary } from './scanner';

export class LibraryService {
  private scans = new Map<string, ScanResult>();
  private onProgress?: (libraryId: string, scanned: number) => void;

  constructor(private readonly store: StateStore) {}

  setProgressHandler(fn: (libraryId: string, scanned: number) => void): void {
    this.onProgress = fn;
  }

  getScan(libraryId: string): ScanResult | undefined {
    return this.scans.get(libraryId);
  }

  getDocs(libraryId: string) {
    return this.scans.get(libraryId)?.docs ?? [];
  }

  private async scanFor(lib: Library): Promise<ScanResult> {
    const scan = await scanLibrary(lib.rootPath, {
      libraryId: lib.id,
      onProgress: (n) => this.onProgress?.(lib.id, n),
    });
    this.scans.set(lib.id, scan);
    return scan;
  }

  async add(rootPath: string): Promise<AddLibraryResult> {
    if (typeof rootPath !== 'string' || !rootPath.trim()) throw new Error('未选择目录');
    const abs = path.resolve(rootPath.trim());
    let st;
    try {
      st = await fs.stat(abs);
    } catch {
      throw new Error(`目录不存在或无法访问：${abs}`);
    }
    if (!st.isDirectory()) throw new Error(`所选路径不是文件夹：${abs}`);

    const normRoot = normalizeRoot(abs);
    const existing = this.store.libraries.find((l) => normalizeRoot(l.rootPath) === normRoot);
    const now = Date.now();
    let library: Library;
    if (existing) {
      library = { ...existing, lastUsedAt: now };
    } else {
      library = {
        id: randomUUID().toLowerCase(),
        rootPath: abs,
        name: path.basename(abs) || abs,
        addedAt: now,
        lastUsedAt: now,
      };
    }
    const libraries = existing
      ? this.store.libraries.map((l) => (l.id === library.id ? library : l))
      : [...this.store.libraries, library];

    const session: SessionState = {
      recentLibraryIds: [library.id, ...this.store.session.recentLibraryIds.filter((id) => id !== library.id)].slice(
        0,
        RECENT_LIBRARY_MAX,
      ),
      lastLibraryId: library.id,
      lastDocRelPath: this.store.session.lastLibraryId === library.id ? this.store.session.lastDocRelPath : null,
    };
    this.store.setLibraries(libraries, session);
    const scan = await this.scanFor(library);
    return { library, scan };
  }

  async rescan(id: string): Promise<ScanResult> {
    const lib = this.store.findLibrary(id);
    if (!lib) throw new Error('资料库不存在，可能已被移除');
    return this.scanFor(lib);
  }

  remove(id: string): void {
    const lib = this.store.findLibrary(id);
    if (!lib) return;
    const libraries = this.store.libraries.filter((l) => l.id !== id);
    const recent = this.store.session.recentLibraryIds.filter((x) => x !== id);
    let lastLibraryId = this.store.session.lastLibraryId;
    let lastDocRelPath = this.store.session.lastDocRelPath;
    if (lastLibraryId === id) {
      lastLibraryId = recent[0] ?? null;
      lastDocRelPath = null;
    }
    this.store.setLibraries(libraries, { recentLibraryIds: recent, lastLibraryId, lastDocRelPath });
    this.scans.delete(id);
  }

  /** 切换到某个资料库（最近目录置顶、记录 lastLibraryId） */
  activate(id: string): Library {
    const lib = this.store.findLibrary(id);
    if (!lib) throw new Error('资料库不存在，可能已被移除');
    const now = Date.now();
    const updated = { ...lib, lastUsedAt: now };
    const libraries = this.store.libraries.map((l) => (l.id === id ? updated : l));
    const recent = [id, ...this.store.session.recentLibraryIds.filter((x) => x !== id)].slice(0, RECENT_LIBRARY_MAX);
    const lastDocRelPath = this.store.session.lastLibraryId === id ? this.store.session.lastDocRelPath : null;
    this.store.setLibraries(libraries, { recentLibraryIds: recent, lastLibraryId: id, lastDocRelPath });
    return updated;
  }

  /** 打开文档后更新会话与库最近使用时间（不触发扫描） */
  markOpened(libraryId: string, relPath: string): void {
    const lib = this.store.findLibrary(libraryId);
    if (!lib) return;
    const session: SessionState = {
      recentLibraryIds: [
        libraryId,
        ...this.store.session.recentLibraryIds.filter((x) => x !== libraryId),
      ].slice(0, RECENT_LIBRARY_MAX),
      lastLibraryId: libraryId,
      lastDocRelPath: relPath,
    };
    if (this.store.session.lastLibraryId !== libraryId || this.store.session.lastDocRelPath !== relPath) {
      this.store.setLibraries(this.store.libraries, session);
    }
  }
}
