import { useEffect, useState, type CSSProperties } from 'react';
import { FolderOpen, Sparkles, BookOpen } from 'lucide-react';
import { PRIVACY_TEXT } from '@shared/constants';
import { wireEvents } from './api/eventWiring';
import { resolveEffectiveTheme } from './reader/readerTheme';
import { useAppStore } from './store/appStore';
import { TopBar } from './components/shell/TopBar';
import { LibraryPanel } from './components/library/LibraryPanel';
import { ReaderView } from './reader/ReaderView';
import { RightPanel } from './components/queue/RightPanel';
import { SettingsModal } from './components/settings/SettingsModal';
import { PrivacyNotice } from './components/common/PrivacyNotice';
import { ConfirmDialog, Toasts } from './components/common/Feedback';

function EmptyState(props: {
  icon: JSX.Element;
  title: string;
  description: string;
  children?: React.ReactNode;
}): JSX.Element {
  return (
    <div className="empty-state" data-testid="reader-empty">
      <div className="empty-icon">{props.icon}</div>
      <h2 className="empty-title">{props.title}</h2>
      <p className="empty-desc">{props.description}</p>
      {props.children}
    </div>
  );
}

export function App(): JSX.Element {
  const loaded = useAppStore((s) => s.loaded);
  const settings = useAppStore((s) => s.settings);
  const libraries = useAppStore((s) => s.libraries);
  const activeLibraryId = useAppStore((s) => s.activeLibraryId);
  const scans = useAppStore((s) => s.scans);
  const currentDoc = useAppStore((s) => s.currentDoc);
  const docHtml = useAppStore((s) => s.docHtml);
  const docLoading = useAppStore((s) => s.docLoading);
  const docError = useAppStore((s) => s.docError);
  const docTitle = useAppStore((s) => s.docTitle);
  const bootstrap = useAppStore((s) => s.bootstrap);
  const pickAndAddLibrary = useAppStore((s) => s.pickAndAddLibrary);
  const loadSampleLibrary = useAppStore((s) => s.loadSampleLibrary);
  const scanLibrary = useAppStore((s) => s.scanLibrary);

  const [systemDark, setSystemDark] = useState<boolean>(() => {
    try {
      return window.matchMedia('(prefers-color-scheme: dark)').matches;
    } catch {
      return false;
    }
  });

  useEffect(() => {
    const unwire = wireEvents();
    void bootstrap();
    return () => {
      unwire();
    };
  }, [bootstrap]);

  useEffect(() => {
    try {
      const mq = window.matchMedia('(prefers-color-scheme: dark)');
      const handler = (e: MediaQueryListEvent): void => setSystemDark(e.matches);
      mq.addEventListener('change', handler);
      return () => mq.removeEventListener('change', handler);
    } catch {
      return undefined;
    }
  }, []);

  useEffect(() => {
    if (!settings) return;
    const eff = resolveEffectiveTheme(settings.theme, systemDark);
    document.documentElement.dataset.theme = eff;
  }, [settings?.theme, systemDark, settings]);

  if (!loaded || !settings) {
    return (
      <div className="app-loading" data-testid="app-loading">
        <div className="brand-mark large">伴</div>
        <div>正在打开学伴…</div>
      </div>
    );
  }

  const activeLib = libraries.find((l) => l.id === activeLibraryId) ?? null;
  const scan = activeLibraryId ? scans[activeLibraryId] : undefined;

  const renderReader = (): JSX.Element => {
    if (currentDoc && docHtml) {
      return (
        <>
          {docTitle && (
            <div className="doc-header-bar" data-testid="doc-header-bar">
              <span className="doc-title" title={docTitle}>
                {docTitle}
              </span>
              {docLoading && <span className="doc-loading-tag">载入中…</span>}
            </div>
          )}
          <ReaderView key={currentDoc.docKey} />
        </>
      );
    }
    if (docLoading) {
      return (
        <div className="reader-loading" data-testid="reader-loading">
          正在载入文档…
        </div>
      );
    }
    if (libraries.length === 0) {
      return (
        <EmptyState
          icon={<BookOpen size={34} />}
          title="还没有学习目录"
          description="选择一个本地文件夹，开始你的学习空间。"
        >
          <div className="onboarding-actions">
            <button
              type="button"
              className="primary-btn big"
              data-testid="onboarding-add-library"
              onClick={() => void pickAndAddLibrary()}
            >
              <FolderOpen size={16} /> 添加学习目录
            </button>
            <button
              type="button"
              className="ghost-btn big"
              data-testid="onboarding-load-sample"
              onClick={() => void loadSampleLibrary()}
            >
              <Sparkles size={16} /> 加载示例资料库
            </button>
          </div>
          <p className="onboarding-privacy">{PRIVACY_TEXT}</p>
        </EmptyState>
      );
    }
    if (!activeLib) {
      return (
        <EmptyState
          icon={<FolderOpen size={34} />}
          title="请选择一个资料库"
          description="在顶部左侧的资料库下拉里选择最近目录，或添加新的学习目录。"
        >
          <div className="onboarding-actions">
            <button type="button" className="primary-btn" data-testid="onboarding-add-library" onClick={() => void pickAndAddLibrary()}>
              添加学习目录
            </button>
          </div>
        </EmptyState>
      );
    }
    if (!scan) {
      return (
        <div className="reader-loading" data-testid="reader-loading">
          正在扫描资料库「{activeLib.name}」…
        </div>
      );
    }
    if (scan.scanError) {
      return (
        <EmptyState
          icon={<FolderOpen size={34} />}
          title="目录不存在或无法访问"
          description={`「${activeLib.rootPath}」可能已被删除、改名或移动。请重新选择目录。`}
        >
          <div className="onboarding-actions">
            <button type="button" className="primary-btn" data-testid="reselect-library" onClick={() => void pickAndAddLibrary()}>
              重新选择目录
            </button>
            <button type="button" className="ghost-btn" onClick={() => void scanLibrary(activeLib.id)}>
              重新扫描
            </button>
          </div>
        </EmptyState>
      );
    }
    if (scan.docs.length === 0) {
      return (
        <EmptyState
          icon={<BookOpen size={34} />}
          title="这个目录下没有找到 HTML 或 Markdown 文件"
          description="支持 .html / .htm / .md / .markdown 四类文件（自动跳过 node_modules、.git 与隐藏目录）。"
        />
      );
    }
    return (
      <EmptyState
        icon={<BookOpen size={34} />}
        title="从左侧选择一篇文档开始阅读"
        description={`资料库「${activeLib.name}」共 ${scan.docs.length} 篇文档。选中正文文字即可划词复制或追问，问题可先攒进队列再统一发送。`}
      />
    );
  };

  // 供底部居中 toast 计算「阅读区中心」与最大宽度，避免遮挡右栏操作区
  const layoutVars = {
    '--xb-left-offset': settings.showLibraryPanel ? '260px' : '0px',
    '--xb-right-offset': settings.showRightPanel ? '360px' : '0px',
  } as CSSProperties;

  return (
    <div className="app" data-testid="app-shell" style={layoutVars}>
      <TopBar />
      <div className="app-body">
        {settings.showLibraryPanel && <LibraryPanel />}
        <main className="reader-pane">
          {currentDoc?.encodingFallback && (
            <div className="reader-warning" data-testid="encoding-warning">
              无法完全识别的文件编码（{currentDoc.encoding}），可能显示异常；已按容错方式读取。
            </div>
          )}
          {docError && (
            <div className="reader-warning error" data-testid="doc-error">
              {docError}
            </div>
          )}
          <div className="reader-content">{renderReader()}</div>
        </main>
        {settings.showRightPanel && <RightPanel />}
      </div>
      <SettingsModal />
      <PrivacyNotice />
      <ConfirmDialog />
      <Toasts />
    </div>
  );
}
