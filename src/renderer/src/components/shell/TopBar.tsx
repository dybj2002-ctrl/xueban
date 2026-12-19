// 顶部工具栏：资料库切换 / 文件名搜索 / 当前文档路径与上下篇 / 引擎徽标 / 字号 / 主题 / 设置 / 右栏折叠
import { useEffect, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Eraser,
  FolderPlus,
  Library,
  Monitor,
  Moon,
  NotebookPen,
  PanelLeft,
  PanelRight,
  Search,
  Settings,
  Sun,
  Trash2,
  X,
} from 'lucide-react';
import { NO_ENGINE_HINT } from '@shared/constants';
import { useAppStore, currentEffectiveTheme } from '../../store/appStore';
import { useUiStore } from '../../store/uiStore';

function engineBadgeInfo(
  engines: ReturnType<typeof useAppStore.getState>['engines'],
  activeId: string,
): { text: string; ok: boolean; title: string } {
  const s = engines.find((e) => e.id === activeId);
  if (!s) return { text: '检测引擎中…', ok: false, title: '尚未完成引擎检测，点击打开设置' };
  switch (s.availability) {
    case 'ready':
      return {
        text: `${activeId} ✓${s.version ? ` ${s.version}` : ''}`,
        ok: true,
        title: `${s.name} 可用${s.version ? ` · v${s.version}` : ''}（点击打开设置）`,
      };
    case 'not-installed':
      return { text: `${activeId} 未安装`, ok: false, title: `${s.name} 未安装：${s.message ?? ''}` };
    case 'not-logged-in':
      return {
        text: `${activeId} 未登录`,
        ok: false,
        title: `${s.name} 已安装但未登录：${s.message ?? '请先在终端登录'}`,
      };
    default:
      return { text: `${activeId} 检测失败`, ok: false, title: s.message ?? '检测失败' };
  }
}

export function TopBar(): JSX.Element {
  const settings = useAppStore((s) => s.settings);
  const libraries = useAppStore((s) => s.libraries);
  const session = useAppStore((s) => s.session);
  const engines = useAppStore((s) => s.engines);
  const currentDoc = useAppStore((s) => s.currentDoc);
  const activeLibraryId = useAppStore((s) => s.activeLibraryId);
  const updateSettings = useAppStore((s) => s.updateSettings);
  const openDoc = useAppStore((s) => s.openDoc);
  const switchLibrary = useAppStore((s) => s.switchLibrary);
  const removeLibrary = useAppStore((s) => s.removeLibrary);
  const pickAndAddLibrary = useAppStore((s) => s.pickAndAddLibrary);
  const loadSampleLibrary = useAppStore((s) => s.loadSampleLibrary);
  const embedAnnotationsToDoc = useAppStore((s) => s.embedAnnotationsToDoc);
  const removeEmbedFromDoc = useAppStore((s) => s.removeEmbedFromDoc);
  const annotationsAll = useAppStore((s) => s.annotations);

  const searchQuery = useUiStore((s) => s.searchQuery);
  const setSearchQuery = useUiStore((s) => s.setSearchQuery);
  const openSettings = useUiStore((s) => s.openSettings);

  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const onDown = (e: MouseEvent): void => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuOpen(false);
    };
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, [menuOpen]);

  const activeLib = libraries.find((l) => l.id === activeLibraryId) ?? null;
  const orderedLibs = [...libraries].sort((a, b) => {
    const ia = session.recentLibraryIds.indexOf(a.id);
    const ib = session.recentLibraryIds.indexOf(b.id);
    if (ia !== -1 || ib !== -1) {
      if (ia === -1) return 1;
      if (ib === -1) return -1;
      return ia - ib;
    }
    return (b.lastUsedAt || 0) - (a.lastUsedAt || 0);
  });
  const badge = engineBadgeInfo(engines, settings.activeEngineId);
  const scaleLevel = settings.fontScaleLevel;
  const isDarkEffective = currentEffectiveTheme(settings.theme) === 'dark';
  const isHtmlDoc = currentDoc?.kind === 'html';
  const docHasAnnotations = !!currentDoc && annotationsAll.some((a) => a.docKey === currentDoc.docKey);
  const docHasEmbedMarkers = !!currentDoc && currentDoc.kind === 'html' && currentDoc.raw.includes('data-xb-ann=');

  const changeFont = (delta: number): void => {
    const next = Math.min(5, Math.max(1, scaleLevel + delta)) as 1 | 2 | 3 | 4 | 5;
    if (next !== scaleLevel) void updateSettings({ fontScaleLevel: next });
  };

  const toggleTheme = (): void => {
    void updateSettings({ theme: isDarkEffective ? 'light' : 'dark' });
  };

  const renderThemeIcon = (): JSX.Element => {
    if (settings.theme === 'system') return <Monitor size={16} />;
    return isDarkEffective ? <Moon size={16} /> : <Sun size={16} />;
  };

  return (
    <header className="top-bar" data-testid="top-bar">
      <div className="tb-left">
        <button
          type="button"
          className="icon-btn"
          data-testid="panel-toggle-left"
          title={settings.showLibraryPanel ? '收起资料库栏' : '展开资料库栏'}
          onClick={() => void updateSettings({ showLibraryPanel: !settings.showLibraryPanel })}
        >
          <PanelLeft size={17} />
        </button>
        <div className="brand" title="学伴 Study Companion">
          <span className="brand-mark">伴</span>
          <span className="brand-name">学伴</span>
        </div>

        <div className="lib-switcher" ref={menuRef}>
          <button
            type="button"
            className="lib-switch-btn"
            data-testid="library-switcher"
            title="切换资料库 / 最近目录"
            onClick={() => setMenuOpen((v) => !v)}
          >
            <Library size={15} />
            <span className="lib-name">{activeLib ? activeLib.name : '未选择资料库'}</span>
            <ChevronDown size={14} />
          </button>
          {menuOpen && (
            <div className="lib-menu" data-testid="library-switcher-menu">
              <div className="lib-menu-title">最近目录（最多 8 个）</div>
              {orderedLibs.length === 0 && <div className="lib-menu-empty">还没有添加资料库</div>}
              {orderedLibs.map((lib) => (
                <div key={lib.id} className={`lib-menu-row${lib.id === activeLibraryId ? ' active' : ''}`}>
                  <button
                    type="button"
                    className="lib-menu-item"
                    data-testid={`library-switcher-item-${lib.id}`}
                    title={lib.rootPath}
                    onClick={() => {
                      setMenuOpen(false);
                      void switchLibrary(lib.id);
                    }}
                  >
                    <span className="lm-name">{lib.name}</span>
                    <span className="lm-path">{lib.rootPath}</span>
                  </button>
                  <button
                    type="button"
                    className="icon-btn small danger"
                    data-testid={`library-remove-${lib.id}`}
                    title="从列表移除（批注保留）"
                    onClick={(e) => {
                      e.stopPropagation();
                      void removeLibrary(lib.id);
                    }}
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              ))}
              <div className="lib-menu-foot">
                <button
                  type="button"
                  className="menu-action"
                  data-testid="library-add-menu"
                  onClick={() => {
                    setMenuOpen(false);
                    void pickAndAddLibrary();
                  }}
                >
                  <FolderPlus size={14} /> 添加目录…
                </button>
                <button
                  type="button"
                  className="menu-action"
                  data-testid="library-load-sample"
                  onClick={() => {
                    setMenuOpen(false);
                    void loadSampleLibrary();
                  }}
                >
                  加载示例资料库
                </button>
              </div>
            </div>
          )}
        </div>

        <button
          type="button"
          className="ghost-btn"
          data-testid="library-add"
          title="添加本地学习目录"
          onClick={() => void pickAndAddLibrary()}
        >
          <FolderPlus size={15} />
          <span>添加目录</span>
        </button>

        <div className="search-box">
          <Search size={14} className="search-icon" />
          <input
            type="text"
            className="search-input"
            data-testid="search-input"
            placeholder="搜索文件名…"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') setSearchQuery('');
            }}
          />
          {searchQuery && (
            <button
              type="button"
              className="icon-btn tiny"
              data-testid="search-clear"
              title="清除搜索"
              onClick={() => setSearchQuery('')}
            >
              <X size={13} />
            </button>
          )}
        </div>
      </div>

      <div className="tb-center">
        <button
          type="button"
          className="icon-btn"
          data-testid="prev-doc"
          title="同一目录内的上一篇"
          disabled={!currentDoc || !currentDoc.prevRelPath}
          onClick={() => {
            if (currentDoc && currentDoc.prevRelPath) void openDoc(currentDoc.libraryId, currentDoc.prevRelPath);
          }}
        >
          <ChevronLeft size={17} />
        </button>
        <div
          className="doc-path"
          data-testid="doc-path-label"
          title={currentDoc ? `${currentDoc.relPath} · ${currentDoc.title}` : '当前未打开文档'}
        >
          {currentDoc ? currentDoc.relPath : '未打开文档'}
        </div>
        <button
          type="button"
          className="icon-btn"
          data-testid="next-doc"
          title="同一目录内的下一篇"
          disabled={!currentDoc || !currentDoc.nextRelPath}
          onClick={() => {
            if (currentDoc && currentDoc.nextRelPath) void openDoc(currentDoc.libraryId, currentDoc.nextRelPath);
          }}
        >
          <ChevronRight size={17} />
        </button>

        {isHtmlDoc && (
          <button
            type="button"
            className="icon-btn"
            data-testid="embed-write"
            title={
              docHasAnnotations
                ? '把批注写入原文档：正文插入角标（悬停显示内容），全部内容汇总到文末「参考与备注」（原文件会修改）'
                : '当前文档还没有批注；写入选中文字的追问回答后，可把批注写入原文档'
            }
            onClick={() => void embedAnnotationsToDoc()}
          >
            <NotebookPen size={17} />
          </button>
        )}
        {isHtmlDoc && (
          <button
            type="button"
            className="icon-btn"
            data-testid="embed-remove"
            title={docHasEmbedMarkers ? '从原文档移除全部学伴批注标记（角标 / 文末区块）' : '原文档中没有批注标记'}
            disabled={!docHasEmbedMarkers}
            onClick={() => void removeEmbedFromDoc()}
          >
            <Eraser size={17} />
          </button>
        )}
      </div>

      <div className="tb-right">
        <button
          type="button"
          className={`engine-badge ${badge.ok ? 'ok' : 'bad'}`}
          data-testid="engine-badge"
          title={badge.ok ? badge.title : `${badge.title}${badge.title.includes('设置') ? '' : '（点击打开设置）'}`}
          onClick={() => openSettings('agent')}
        >
          <span className="badge-dot" />
          {badge.text}
        </button>
        {!badge.ok && (
          <span className="engine-badge-tip" title={NO_ENGINE_HINT}>
            !
          </span>
        )}

        <div className="font-ctrl" title={`正文字号档位 ${scaleLevel}/5`}>
          <button
            type="button"
            className="icon-btn"
            data-testid="font-decrease"
            title="减小正文字号"
            disabled={scaleLevel <= 1}
            onClick={() => changeFont(-1)}
          >
            A-
          </button>
          <span className="font-level">{scaleLevel}</span>
          <button
            type="button"
            className="icon-btn"
            data-testid="font-increase"
            title="增大正文字号"
            disabled={scaleLevel >= 5}
            onClick={() => changeFont(1)}
          >
            A+
          </button>
        </div>

        <button
          type="button"
          className="icon-btn"
          data-testid="theme-toggle"
          title={`切换主题（当前：${settings.theme === 'system' ? '跟随系统' : settings.theme === 'dark' ? '深色' : '浅色'}）`}
          onClick={toggleTheme}
        >
          {renderThemeIcon()}
        </button>

        <button
          type="button"
          className="icon-btn"
          data-testid="panel-toggle-right"
          title={settings.showRightPanel ? '收起右侧栏' : '展开右侧栏'}
          onClick={() => void updateSettings({ showRightPanel: !settings.showRightPanel })}
        >
          <PanelRight size={17} />
        </button>

        <button
          type="button"
          className="icon-btn"
          data-testid="settings-open"
          title="设置"
          onClick={() => openSettings()}
        >
          <Settings size={17} />
        </button>
      </div>
    </header>
  );
}
