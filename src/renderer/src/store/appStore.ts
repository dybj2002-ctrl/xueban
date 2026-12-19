import { create } from 'zustand';
import type {
  AgentDeltaEvent,
  AgentStatusEvent,
  Annotation,
  AnnotationForm,
  AppSnapshot,
  ClearScope,
  DocPayload,
  DocReadingState,
  EngineStatus,
  Library,
  NewQuestionInput,
  QuestionItem,
  ScanResult,
  SessionState,
  Settings,
  StatePatch,
} from '@shared/types';
import { ANNOTATION_FORM_LABELS, NO_ENGINE_HINT } from '@shared/constants';
import { api, cleanErrorMessage } from '../api/bridge';
import { processHtml } from '../reader/htmlPipeline';
import { processMarkdown } from '../reader/mdPipeline';
import { buildEmbeddedHtml, stripEmbeddedHtml, rawHasEmbedMarkers } from '../reader/embedAnnotations';
import { buildDocHtml } from '../reader/docTemplate';
import { buildThemeVars, resolveEffectiveTheme, type EffectiveTheme } from '../reader/readerTheme';
import readerCss from '../reader/reader.css?raw';
import { useUiStore } from './uiStore';

export interface BuiltDoc {
  html: string;
  title: string;
}

export function docDirOf(relPath: string): string {
  const i = relPath.lastIndexOf('/');
  return i >= 0 ? relPath.slice(0, i) : '';
}

export function currentEffectiveTheme(theme: Settings['theme']): EffectiveTheme {
  let prefersDark = false;
  try {
    prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
  } catch {
    prefersDark = false;
  }
  return resolveEffectiveTheme(theme, prefersDark);
}

export function buildDocFromRaw(payload: DocPayload, settings: Settings): BuiltDoc {
  const docDir = docDirOf(payload.relPath);
  const ctx = { libraryId: payload.libraryId, docDir, displayName: payload.displayName };
  const processed = payload.kind === 'md' ? processMarkdown(payload.raw, ctx) : processHtml(payload.raw, ctx);
  const effective = currentEffectiveTheme(settings.theme);
  const html = buildDocHtml({
    kind: payload.kind,
    libraryId: payload.libraryId,
    docDir,
    title: processed.title || payload.displayName,
    themeVars: buildThemeVars(effective),
    readerCss,
    docStyles: processed.docStyles,
    bodyHtml: processed.bodyHtml,
    dark: effective === 'dark',
  });
  return { html, title: processed.title || payload.displayName };
}

interface AppState {
  loaded: boolean;
  appVersion: string;
  dataDir: string;
  settings: Settings;
  libraries: Library[];
  session: SessionState;
  reading: Record<string, DocReadingState>;
  questions: QuestionItem[];
  annotations: Annotation[];
  engines: EngineStatus[];
  scans: Record<string, ScanResult>;
  activeLibraryId: string | null;
  currentDoc: DocPayload | null;
  docTitle: string;
  docHtml: string | null;
  docLoading: boolean;
  docError: string | null;
  streaming: Record<string, string>;

  applySnapshot(s: AppSnapshot): void;
  applyPatch(p: StatePatch): void;
  upsertQuestionLocal(q: QuestionItem): void;
  removeQuestionLocal(id: string): void;
  upsertAnnotationLocal(a: Annotation): void;
  removeAnnotationLocal(id: string): void;
  onAgentDelta(ev: AgentDeltaEvent): void;
  onAgentStatus(ev: AgentStatusEvent): void;

  bootstrap(): Promise<void>;
  updateSettings(patch: Partial<Settings>): Promise<void>;
  scanLibrary(id: string): Promise<ScanResult | null>;
  addLibrary(rootPath: string): Promise<void>;
  pickAndAddLibrary(): Promise<void>;
  loadSampleLibrary(): Promise<void>;
  switchLibrary(id: string): Promise<void>;
  removeLibrary(id: string): Promise<void>;
  openDoc(libraryId: string, relPath: string): Promise<void>;
  closeDoc(): void;
  embedAnnotationsToDoc(silent?: boolean): Promise<void>;
  removeEmbedFromDoc(): Promise<void>;
  updateReadingScroll(docKey: string, scrollTop: number): void;
  hasReadyEngine(): boolean;

  addQuestion(input: NewQuestionInput): Promise<QuestionItem | null>;
  editQuestion(id: string, question: string): Promise<void>;
  deleteQuestion(id: string): Promise<void>;
  sendAll(): Promise<void>;
  sendOne(id: string): Promise<void>;
  retryQuestion(id: string): Promise<void>;
  cancelOne(id: string): Promise<void>;
  cancelAll(): Promise<void>;
  applyAnnotation(questionId: string, form: AnnotationForm): Promise<void>;
  removeAnnotation(id: string): Promise<void>;
  markStale(id: string, stale: boolean): Promise<void>;
  clearData(scope: ClearScope): Promise<void>;
  detectEngines(force?: boolean): Promise<void>;
}

export const useAppStore = create<AppState>((set, get) => ({
  loaded: false,
  appVersion: '',
  dataDir: '',
  settings: null as unknown as Settings,
  libraries: [],
  session: { recentLibraryIds: [], lastLibraryId: null, lastDocRelPath: null },
  reading: {},
  questions: [],
  annotations: [],
  engines: [],
  scans: {},
  activeLibraryId: null,
  currentDoc: null,
  docTitle: '',
  docHtml: null,
  docLoading: false,
  docError: null,
  streaming: {},

  applySnapshot(s) {
    set({
      appVersion: s.appVersion,
      dataDir: s.dataDir,
      settings: s.settings,
      libraries: s.libraries,
      session: s.session,
      reading: s.reading,
      questions: s.questions,
      annotations: s.annotations,
      engines: s.engines.length ? s.engines : get().engines,
      loaded: true,
    });
  },

  applyPatch(p) {
    switch (p.entity) {
      case 'settings':
        set({ settings: p.value });
        break;
      case 'libraries': {
        const cur = get().currentDoc;
        const curLibGone = !!cur && !p.libraries.some((l) => l.id === cur.libraryId);
        const active = p.session.lastLibraryId ?? p.libraries[0]?.id ?? null;
        set({
          libraries: p.libraries,
          session: p.session,
          activeLibraryId: p.libraries.some((l) => l.id === get().activeLibraryId) ? get().activeLibraryId : active,
          ...(curLibGone ? { currentDoc: null, docHtml: null, docTitle: '', docError: null } : {}),
        });
        break;
      }
      case 'question': {
        const exists = get().questions.some((q) => q.id === p.value.id);
        set({
          questions: exists
            ? get().questions.map((q) => (q.id === p.value.id ? p.value : q))
            : [...get().questions, p.value],
        });
        break;
      }
      case 'question-removed': {
        const streaming = { ...get().streaming };
        delete streaming[p.id];
        set({ questions: get().questions.filter((q) => q.id !== p.id), streaming });
        break;
      }
      case 'annotation': {
        const exists = get().annotations.some((a) => a.id === p.value.id);
        set({
          annotations: exists
            ? get().annotations.map((a) => (a.id === p.value.id ? p.value : a))
            : [...get().annotations, p.value],
        });
        break;
      }
      case 'annotation-removed':
        set({ annotations: get().annotations.filter((a) => a.id !== p.id) });
        break;
      case 'reading':
        set({ reading: { ...get().reading, [p.docKey]: p.value } });
        break;
      case 'engines':
        set({ engines: p.value });
        break;
      default:
        break;
    }
  },

  upsertQuestionLocal(q) {
    get().applyPatch({ entity: 'question', value: q });
  },

  removeQuestionLocal(id) {
    get().applyPatch({ entity: 'question-removed', id });
  },

  upsertAnnotationLocal(a) {
    get().applyPatch({ entity: 'annotation', value: a });
  },

  removeAnnotationLocal(id) {
    get().applyPatch({ entity: 'annotation-removed', id });
  },

  onAgentDelta(ev) {
    set((s) => ({
      streaming: { ...s.streaming, [ev.questionId]: (s.streaming[ev.questionId] ?? '') + ev.text },
    }));
  },

  onAgentStatus(ev) {
    set((s) => {
      const questions = s.questions.map((q) => {
        if (q.id !== ev.questionId) return q;
        if (ev.status === 'running') {
          return {
            ...q,
            status: 'running' as const,
            engineId: ev.engineId ?? q.engineId,
            engineName: ev.engineName ?? q.engineName,
            answer: undefined,
            error: undefined,
          };
        }
        if (ev.status === 'done') {
          const answer = q.answer ?? {
            text: ev.finalText ?? '',
            engineId: ev.engineId ?? q.engineId,
            engineName: ev.engineName ?? q.engineName ?? 'Agent',
            startedAt: ev.startedAt ?? Date.now(),
            finishedAt: ev.finishedAt ?? Date.now(),
            durationMs: ev.durationMs ?? 0,
          };
          return { ...q, status: 'done' as const, answer, error: undefined };
        }
        if (ev.status === 'error') {
          return { ...q, status: 'error' as const, error: ev.error, answer: undefined };
        }
        if (ev.status === 'cancelled') {
          return {
            ...q,
            status: 'cancelled' as const,
            error: ev.error ?? { kind: 'cancelled', message: '已取消' },
            answer: undefined,
          };
        }
        return q;
      });
      const streaming = { ...s.streaming };
      if (ev.status === 'running') streaming[ev.questionId] = '';
      else if (ev.status === 'done' || ev.status === 'error' || ev.status === 'cancelled') {
        delete streaming[ev.questionId];
      }
      return { questions, streaming };
    });
  },

  async bootstrap() {
    const ui = useUiStore.getState();
    try {
      const snap = await api.app.getSnapshot();
      get().applySnapshot(snap);
      set({ activeLibraryId: snap.session.lastLibraryId ?? snap.libraries[0]?.id ?? null });
      for (const w of snap.warnings) ui.toast('warn', w);
    } catch (e) {
      set({ loaded: true });
      ui.toast('error', cleanErrorMessage(e));
      return;
    }
    void get().detectEngines(false);
    const activeId = get().activeLibraryId;
    if (activeId) {
      const scan = await get().scanLibrary(activeId);
      const lastRel = get().session.lastDocRelPath;
      if (scan && lastRel && scan.docs.some((d) => d.relPath === lastRel)) {
        await get().openDoc(activeId, lastRel);
      }
    }
  },

  async updateSettings(patch) {
    try {
      const next = await api.settings.update(patch);
      set({ settings: next });
    } catch (e) {
      useUiStore.getState().toast('error', cleanErrorMessage(e));
    }
  },

  async scanLibrary(id) {
    try {
      const scan = await api.library.rescan(id);
      set((s) => ({ scans: { ...s.scans, [id]: scan } }));
      if (scan.scanError) {
        useUiStore.getState().toast('warn', `${scan.scanError}：请重新选择目录`);
      } else if (scan.truncated) {
        useUiStore.getState().toast('warn', `文件数量超过 ${5000} 个，仅显示前 5000 个`);
      }
      if (scan.skippedTooLarge > 0) {
        useUiStore.getState().toast('info', `有 ${scan.skippedTooLarge} 个文件超过 5MB，已跳过`);
      }
      return scan;
    } catch (e) {
      useUiStore.getState().toast('error', cleanErrorMessage(e));
      return null;
    }
  },

  async addLibrary(rootPath) {
    try {
      const res = await api.library.add(rootPath);
      set((s) => ({
        activeLibraryId: res.library.id,
        scans: { ...s.scans, [res.library.id]: res.scan },
        currentDoc: null,
        docHtml: null,
        docTitle: '',
      }));
      if (res.scan.scanError) {
        useUiStore.getState().toast('warn', `${res.scan.scanError}：请重新选择目录`);
      } else if (res.scan.docs.length === 0) {
        useUiStore.getState().toast('info', '这个目录下没有找到 HTML 或 Markdown 文件');
      } else {
        useUiStore.getState().toast('success', `已添加资料库「${res.library.name}」，共 ${res.scan.docs.length} 篇文档`);
      }
    } catch (e) {
      useUiStore.getState().toast('error', cleanErrorMessage(e));
    }
  },

  async pickAndAddLibrary() {
    try {
      const dir = await api.library.pickDirectory();
      if (!dir) return;
      await get().addLibrary(dir);
    } catch (e) {
      useUiStore.getState().toast('error', cleanErrorMessage(e));
    }
  },

  async loadSampleLibrary() {
    try {
      const res = await api.app.loadSampleLibrary();
      set((s) => ({
        activeLibraryId: res.library.id,
        scans: { ...s.scans, [res.library.id]: res.scan },
        currentDoc: null,
        docHtml: null,
        docTitle: '',
      }));
      useUiStore.getState().toast('success', `已加载示例资料库，共 ${res.scan.docs.length} 篇文档`);
    } catch (e) {
      useUiStore.getState().toast('error', cleanErrorMessage(e));
    }
  },

  async switchLibrary(id) {
    try {
      await api.library.activate(id);
      set({ activeLibraryId: id, currentDoc: null, docHtml: null, docTitle: '', docError: null });
      await get().scanLibrary(id);
    } catch (e) {
      useUiStore.getState().toast('error', cleanErrorMessage(e));
    }
  },

  async removeLibrary(id) {
    try {
      await api.library.remove(id);
      set((s) => {
        const scans = { ...s.scans };
        delete scans[id];
        const cur = s.currentDoc;
        return {
          scans,
          ...(cur && cur.libraryId === id ? { currentDoc: null, docHtml: null, docTitle: '' } : {}),
        };
      });
      const remaining = get().libraries;
      const nextActive = get().session.lastLibraryId ?? remaining[0]?.id ?? null;
      set({ activeLibraryId: nextActive });
      if (nextActive) await get().scanLibrary(nextActive);
      useUiStore.getState().toast('info', '已移除资料库（批注数据仍保留）');
    } catch (e) {
      useUiStore.getState().toast('error', cleanErrorMessage(e));
    }
  },

  async openDoc(libraryId, relPath) {
    set({ docLoading: true, docError: null });
    try {
      const payload = await api.doc.open(libraryId, relPath);
      const built = buildDocFromRaw(payload, get().settings);
      set((s) => ({
        currentDoc: payload,
        docTitle: built.title,
        docHtml: built.html,
        docLoading: false,
        docError: null,
        activeLibraryId: libraryId,
        reading: payload.reading ? { ...s.reading, [payload.docKey]: payload.reading } : s.reading,
      }));
    } catch (e) {
      const msg = cleanErrorMessage(e);
      set({ docLoading: false, docError: msg });
      useUiStore.getState().toast('error', msg);
    }
  },

  closeDoc() {
    set({ currentDoc: null, docHtml: null, docTitle: '', docError: null });
  },

  /** 把当前文档的批注写入原始 HTML 文件（角标 + hover 弹层 + 文末区块），写完重新加载 */
  async embedAnnotationsToDoc(silent = false) {
    const doc = get().currentDoc;
    const ui = useUiStore.getState();
    if (!doc) return;
    if (doc.kind !== 'html') {
      if (!silent) ui.toast('info', '目前只支持把批注写入 HTML 文档（Markdown 暂不支持）');
      return;
    }
    const anns = get().annotations.filter((a) => a.docKey === doc.docKey);
    try {
      let html: string;
      let applied: number;
      if (anns.length === 0) {
        // 应用内已无批注：写入 = 把文件里残留的批注标记清掉（幂等同步）
        if (!rawHasEmbedMarkers(doc.raw)) {
          if (!silent) ui.toast('info', '当前文档没有可写入的批注');
          return;
        }
        html = stripEmbeddedHtml(doc.raw);
        applied = 0;
      } else {
        const result = buildEmbeddedHtml(doc.raw, anns);
        applied = result.applied;
        if (result.applied === 0 && !rawHasEmbedMarkers(doc.raw)) {
          if (!silent) ui.toast('warn', '所有批注的原文位置都已失效，未写入任何标记');
          return;
        }
        html = result.applied === 0 ? stripEmbeddedHtml(doc.raw) : result.html;
      }
      await api.doc.embed({ libraryId: doc.libraryId, relPath: doc.relPath, html });
      await get().openDoc(doc.libraryId, doc.relPath);
      if (!silent) {
        if (applied === 0) ui.toast('success', '已同步原文档：移除了失效的批注标记');
        else ui.toast('success', `已写入原文档：${applied} 条批注（正文角标 + 文末「参考与备注」）`);
      }
    } catch (e) {
      if (!silent) ui.toast('error', `写入原文档失败：${cleanErrorMessage(e)}`);
    }
  },

  /** 从原始 HTML 文件移除全部学伴批注标记（角标 / 文末区块 / 样式） */
  async removeEmbedFromDoc() {
    const doc = get().currentDoc;
    const ui = useUiStore.getState();
    if (!doc || doc.kind !== 'html') return;
    if (!rawHasEmbedMarkers(doc.raw)) {
      ui.toast('info', '原文档中没有学伴批注标记');
      return;
    }
    try {
      const html = stripEmbeddedHtml(doc.raw);
      await api.doc.embed({ libraryId: doc.libraryId, relPath: doc.relPath, html });
      await get().openDoc(doc.libraryId, doc.relPath);
      ui.toast('success', '已从原文档移除全部批注标记与文末区块');
    } catch (e) {
      ui.toast('error', `从原文档移除失败：${cleanErrorMessage(e)}`);
    }
  },

  updateReadingScroll(docKey, scrollTop) {
    set((s) => {
      const prev = s.reading[docKey];
      if (!prev) return {};
      return { reading: { ...s.reading, [docKey]: { ...prev, scrollTop } } };
    });
    void api.doc.updateReading({ docKey, scrollTop }).catch(() => {});
  },

  hasReadyEngine() {
    const { engines, settings } = get();
    if (!settings) return false;
    const active = engines.find((e) => e.id === settings.activeEngineId);
    return !!active && active.availability === 'ready';
  },

  async addQuestion(input) {
    try {
      const item = await api.queue.add(input);
      get().upsertQuestionLocal(item);
      return item;
    } catch (e) {
      useUiStore.getState().toast('error', cleanErrorMessage(e));
      return null;
    }
  },

  async editQuestion(id, question) {
    try {
      const item = await api.queue.updateQuestion(id, question);
      get().upsertQuestionLocal(item);
    } catch (e) {
      useUiStore.getState().toast('error', cleanErrorMessage(e));
    }
  },

  async deleteQuestion(id) {
    try {
      await api.queue.remove(id);
      get().removeQuestionLocal(id);
    } catch (e) {
      useUiStore.getState().toast('error', cleanErrorMessage(e));
    }
  },

  async sendAll() {
    if (!get().hasReadyEngine()) {
      useUiStore.getState().toast('warn', NO_ENGINE_HINT);
      return;
    }
    try {
      await api.queue.sendAll();
    } catch (e) {
      useUiStore.getState().toast('error', cleanErrorMessage(e));
    }
  },

  async sendOne(id) {
    if (!get().hasReadyEngine()) {
      useUiStore.getState().toast('warn', NO_ENGINE_HINT);
      return;
    }
    try {
      await api.queue.sendOne(id);
    } catch (e) {
      useUiStore.getState().toast('error', cleanErrorMessage(e));
    }
  },

  async retryQuestion(id) {
    if (!get().hasReadyEngine()) {
      useUiStore.getState().toast('warn', NO_ENGINE_HINT);
      return;
    }
    try {
      await api.queue.retry(id);
    } catch (e) {
      useUiStore.getState().toast('error', cleanErrorMessage(e));
    }
  },

  async cancelOne(id) {
    try {
      await api.queue.cancelOne(id);
    } catch (e) {
      useUiStore.getState().toast('error', cleanErrorMessage(e));
    }
  },

  async cancelAll() {
    try {
      await api.queue.cancelAll();
    } catch (e) {
      useUiStore.getState().toast('error', cleanErrorMessage(e));
    }
  },

  async applyAnnotation(questionId, form) {
    const ui = useUiStore.getState();
    const prev = get().annotations.find((a) => a.questionId === questionId);
    const label = ANNOTATION_FORM_LABELS[form] ?? form;
    if (prev && prev.form === form) {
      // 再次点击已激活的回填方式 = 移除
      get().removeAnnotation(prev.id);
      return;
    }
    try {
      const ann = await api.annotation.apply(questionId, form);
      get().upsertAnnotationLocal(ann);
      // 去向反馈：跨文档回填时明确告知落在哪篇文档，并提供不打断阅读的「查看」入口
      const q = get().questions.find((x) => x.id === questionId);
      const cur = get().currentDoc;
      const crossDoc = !!q && !!cur && q.docKey !== cur.docKey;
      let message: string;
      if (prev) {
        message = crossDoc ? `已改为《${q.relPath}》的${label}` : `已改为${label}`;
      } else {
        message = crossDoc ? `已添加到《${q.relPath}》的${label}` : `已添加${label}`;
      }
      const action =
        crossDoc && q
          ? {
              label: '查看',
              onClick: () => {
                void useAppStore
                  .getState()
                  .openDoc(q.libraryId, q.relPath)
                  .then(() => {
                    const st = useAppStore.getState();
                    if (!st.currentDoc || st.currentDoc.docKey !== ann.docKey) return;
                    const ui2 = useUiStore.getState();
                    if (form === 'reference') {
                      // 文末参考：滚动到「参考与备注」中对应条目并展开
                      ui2.setFocusAnnotation(ann.id);
                    } else {
                      // 脚注：定位并闪烁原文选区；侧边批注：切到批注 Tab 并高亮卡片，同时定位原文
                      ui2.requestLocate(ann.id);
                      if (form === 'margin') {
                        const curSettings = st.settings;
                        if (!curSettings.showRightPanel) void st.updateSettings({ showRightPanel: true });
                        ui2.setRightTab('annotation');
                        ui2.setFocusAnnotation(ann.id);
                      }
                    }
                  });
              },
            }
          : undefined;
      ui.toast('success', message, action ? { action, durationMs: 5000 } : undefined);
    } catch (e) {
      ui.toast('error', cleanErrorMessage(e));
    }
  },

  async removeAnnotation(id) {
    try {
      const doc = get().currentDoc;
      const ann = get().annotations.find((a) => a.id === id);
      await api.annotation.remove(id);
      get().removeAnnotationLocal(id);
      useUiStore.getState().toast('info', '已移除批注');
      // 已写入原文档的批注：当前文档打开时自动重写文件，保持文件与应用一致
      if (
        doc &&
        doc.kind === 'html' &&
        ann &&
        ann.docKey === doc.docKey &&
        doc.raw.includes(`data-xb-ann="${id}"`)
      ) {
        void get().embedAnnotationsToDoc(true);
      }
    } catch (e) {
      useUiStore.getState().toast('error', cleanErrorMessage(e));
    }
  },

  async markStale(id, stale) {
    try {
      await api.annotation.markStale(id, stale);
    } catch {
      // 忽略：下次重算会再试
    }
  },

  async clearData(scope) {
    try {
      await api.app.clearData(scope);
      const snap = await api.app.getSnapshot();
      set({
        settings: snap.settings,
        libraries: snap.libraries,
        session: snap.session,
        reading: snap.reading,
        questions: snap.questions,
        annotations: snap.annotations,
        engines: snap.engines.length ? snap.engines : get().engines,
      });
      if (scope === 'all') {
        set({ activeLibraryId: null, scans: {}, currentDoc: null, docHtml: null, docTitle: '', streaming: {} });
      }
      useUiStore.getState().toast('success', '已清除所选数据');
    } catch (e) {
      useUiStore.getState().toast('error', cleanErrorMessage(e));
    }
  },

  async detectEngines(force = false) {
    try {
      const list = await api.agent.detect(force);
      set({ engines: list });
    } catch (e) {
      useUiStore.getState().toast('error', `检测引擎失败：${cleanErrorMessage(e)}`);
    }
  },
}));
