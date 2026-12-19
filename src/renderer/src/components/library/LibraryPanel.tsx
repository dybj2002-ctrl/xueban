// 左侧资料库面板：最近打开 / 目录树 / 平铺列表 / 文件名搜索过滤
import { useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, Clock, FileCode2, FileText, Folder, FolderOpen, List, RefreshCw } from 'lucide-react';
import type { DocEntry } from '@shared/types';
import { RECENT_DOC_MAX } from '@shared/constants';
import { useAppStore } from '../../store/appStore';
import { useUiStore } from '../../store/uiStore';

interface DirNode {
  name: string;
  path: string;
  dirs: Map<string, DirNode>;
  files: DocEntry[];
}

function buildTree(docs: DocEntry[]): DirNode {
  const root: DirNode = { name: '', path: '', dirs: new Map(), files: [] };
  for (const doc of docs) {
    const segs = doc.dirRelPath ? doc.dirRelPath.split('/') : [];
    let cur = root;
    let pathAcc = '';
    for (const seg of segs) {
      pathAcc = pathAcc ? `${pathAcc}/${seg}` : seg;
      let next = cur.dirs.get(seg);
      if (!next) {
        next = { name: seg, path: pathAcc, dirs: new Map(), files: [] };
        cur.dirs.set(seg, next);
      }
      cur = next;
    }
    cur.files.push(doc);
  }
  return root;
}

function DocItem({ doc, libraryId, currentDocKey }: { doc: DocEntry; libraryId: string; currentDocKey: string | null }): JSX.Element {
  const openDoc = useAppStore((s) => s.openDoc);
  const isCurrent = currentDocKey === doc.docKey;
  return (
    <button
      type="button"
      className={`doc-item${isCurrent ? ' current' : ''}`}
      data-testid="doc-item"
      data-doc-key={doc.docKey}
      data-relpath={doc.relPath}
      data-kind={doc.kind}
      aria-current={isCurrent ? 'page' : undefined}
      title={doc.relPath}
      onClick={() => void openDoc(libraryId, doc.relPath)}
    >
      {doc.kind === 'md' ? <FileText size={14} /> : <FileCode2 size={14} />}
      <span className="doc-item-name">{doc.displayName}</span>
      <span className="doc-item-ext">{doc.ext}</span>
    </button>
  );
}

function TreeBranch({
  node,
  depth,
  libraryId,
  currentDocKey,
  collapsed,
  toggleCollapsed,
}: {
  node: DirNode;
  depth: number;
  libraryId: string;
  currentDocKey: string | null;
  collapsed: Set<string>;
  toggleCollapsed: (path: string) => void;
}): JSX.Element {
  const dirs = Array.from(node.dirs.values()).sort((a, b) => a.name.localeCompare(b.name, 'zh-CN', { numeric: true }));
  const files = [...node.files].sort((a, b) => a.displayName.localeCompare(b.displayName, 'zh-CN', { numeric: true }));
  return (
    <>
      {dirs.map((dir) => {
        const isCollapsed = collapsed.has(dir.path);
        return (
          <div key={dir.path} className="tree-dir-wrap">
            <button
              type="button"
              className="tree-dir"
              data-testid="tree-dir"
              data-dir-path={dir.path}
              style={{ paddingLeft: 10 + depth * 14 }}
              title={dir.path}
              onClick={() => toggleCollapsed(dir.path)}
            >
              {isCollapsed ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
              {isCollapsed ? <Folder size={14} /> : <FolderOpen size={14} />}
              <span className="tree-dir-name">{dir.name}</span>
            </button>
            {!isCollapsed && (
              <div className="tree-dir-children">
                <TreeBranch
                  node={dir}
                  depth={depth + 1}
                  libraryId={libraryId}
                  currentDocKey={currentDocKey}
                  collapsed={collapsed}
                  toggleCollapsed={toggleCollapsed}
                />
              </div>
            )}
          </div>
        );
      })}
      {files.map((doc) => (
        <div key={doc.docKey} className="tree-file" style={{ paddingLeft: 14 + depth * 14 }}>
          <DocItem doc={doc} libraryId={libraryId} currentDocKey={currentDocKey} />
        </div>
      ))}
    </>
  );
}

export function LibraryPanel(): JSX.Element {
  const libraries = useAppStore((s) => s.libraries);
  const activeLibraryId = useAppStore((s) => s.activeLibraryId);
  const scans = useAppStore((s) => s.scans);
  const reading = useAppStore((s) => s.reading);
  const settings = useAppStore((s) => s.settings);
  const currentDoc = useAppStore((s) => s.currentDoc);
  const openDoc = useAppStore((s) => s.openDoc);
  const scanLibrary = useAppStore((s) => s.scanLibrary);
  const searchQuery = useUiStore((s) => s.searchQuery);
  const setSearchQuery = useUiStore((s) => s.setSearchQuery);

  const [view, setView] = useState<'tree' | 'flat'>('tree');
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [refreshing, setRefreshing] = useState(false);

  const lib = libraries.find((l) => l.id === activeLibraryId) ?? null;
  const scan = activeLibraryId ? scans[activeLibraryId] : undefined;
  const docs = scan?.docs ?? [];
  const currentDocKey = currentDoc?.docKey ?? null;
  const query = searchQuery.trim().toLowerCase();

  const filtered = useMemo(() => {
    if (!query) return docs;
    return docs.filter(
      (d) => d.displayName.toLowerCase().includes(query) || d.relPath.toLowerCase().includes(query),
    );
  }, [docs, query]);

  const recentDocs = useMemo(() => {
    if (!settings.recentEnabled) return [];
    return docs
      .filter((d) => (reading[d.docKey]?.lastOpenedAt ?? 0) > 0)
      .sort((a, b) => (reading[b.docKey]?.lastOpenedAt ?? 0) - (reading[a.docKey]?.lastOpenedAt ?? 0))
      .slice(0, RECENT_DOC_MAX);
  }, [docs, reading, settings.recentEnabled]);

  const tree = useMemo(() => buildTree(filtered), [filtered]);

  const toggleCollapsed = (path: string): void => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  };

  return (
    <aside className="library-panel" data-testid="library-panel">
      {!lib && (
        <div className="lp-hint">
          <p>还没有资料库。</p>
          <p className="lp-hint-sub">点击顶部「添加目录」或加载示例资料库开始。</p>
        </div>
      )}

      {lib && (
        <>
          <div className="lp-lib-head">
            <div className="lp-lib-name" title={lib.rootPath}>
              {lib.name}
            </div>
            <button
              type="button"
              className="icon-btn tiny"
              data-testid="library-rescan"
              title="重新扫描资料库"
              disabled={refreshing}
              onClick={() => {
                setRefreshing(true);
                void scanLibrary(lib.id).finally(() => setRefreshing(false));
              }}
            >
              <RefreshCw size={13} />
            </button>
          </div>

          {settings.recentEnabled && recentDocs.length > 0 && (
            <div className="recent-section" data-testid="recent-docs">
              <div className="lp-section-title">
                <Clock size={12} /> 最近打开
              </div>
              {recentDocs.map((doc) => (
                <button
                  key={doc.docKey}
                  type="button"
                  className={`recent-item${doc.docKey === currentDocKey ? ' current' : ''}`}
                  data-testid="recent-item"
                  data-doc-key={doc.docKey}
                  data-relpath={doc.relPath}
                  title={doc.relPath}
                  onClick={() => void openDoc(lib.id, doc.relPath)}
                >
                  <span className="recent-name">{doc.displayName}</span>
                  <span className="recent-dir">{doc.dirRelPath || '根目录'}</span>
                </button>
              ))}
            </div>
          )}

          <div className="lp-viewbar">
            <button
              type="button"
              className={`view-btn${view === 'tree' ? ' active' : ''}`}
              data-testid="view-toggle-tree"
              title="按目录树查看"
              onClick={() => setView('tree')}
            >
              <Folder size={13} /> 目录树
            </button>
            <button
              type="button"
              className={`view-btn${view === 'flat' ? ' active' : ''}`}
              data-testid="view-toggle-flat"
              title="平铺查看全部文件"
              onClick={() => setView('flat')}
            >
              <List size={13} /> 全部文件
            </button>
            <span className="lp-count" data-testid="doc-count">
              {query ? `${filtered.length}/${docs.length}` : `${docs.length}`}
            </span>
          </div>

          <div className="lp-list" data-testid="library-list">
            {!scan && <div className="lp-empty">正在扫描资料库…</div>}

            {scan && scan.scanError && (
              <div className="lp-empty warn" data-testid="scan-error">
                <div>{scan.scanError}</div>
                <div className="lp-empty-sub">请确认目录仍然存在，或通过「添加目录」重新选择。</div>
              </div>
            )}

            {scan && !scan.scanError && docs.length === 0 && (
              <div className="lp-empty" data-testid="library-empty">
                这个目录下没有找到 HTML 或 Markdown 文件（.html / .htm / .md / .markdown）。
              </div>
            )}

            {scan && !scan.scanError && docs.length > 0 && query && filtered.length === 0 && (
              <div className="lp-empty" data-testid="search-empty">
                <div>没有匹配“{searchQuery.trim()}”的文档</div>
                <button type="button" className="link-btn" data-testid="search-empty-clear" onClick={() => setSearchQuery('')}>
                  清除搜索
                </button>
              </div>
            )}

            {scan && !scan.scanError && filtered.length > 0 && (view === 'flat' || query) && (
              <div className="doc-flat-list" data-testid="doc-flat-list">
                {filtered.map((doc) => (
                  <div key={doc.docKey} className="flat-row">
                    <DocItem doc={doc} libraryId={lib.id} currentDocKey={currentDocKey} />
                    {doc.dirRelPath && <span className="flat-dir">{doc.dirRelPath}</span>}
                  </div>
                ))}
              </div>
            )}

            {scan && !scan.scanError && filtered.length > 0 && view === 'tree' && !query && (
              <div className="doc-tree" data-testid="doc-tree">
                <TreeBranch
                  node={tree}
                  depth={0}
                  libraryId={lib.id}
                  currentDocKey={currentDocKey}
                  collapsed={collapsed}
                  toggleCollapsed={toggleCollapsed}
                />
              </div>
            )}
          </div>
        </>
      )}
    </aside>
  );
}
