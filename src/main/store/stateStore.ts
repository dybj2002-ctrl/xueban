// 唯一数据写者：内存态 + 5 个 JSON 文件持久化 + 崩溃恢复（running→queued+interrupted）
import path from 'node:path';
import type {
  Annotation,
  AppSnapshot,
  DocReadingState,
  EngineStatus,
  Library,
  QuestionItem,
  SessionState,
  Settings,
  StatePatch,
} from '../../shared/types';
import { APP_VERSION, RECENT_LIBRARY_MAX, STATE_VERSION } from '../../shared/constants';
import { readJsonFile, writeJsonFile } from './jsonFile';
import { defaultSession, defaultSettings } from './defaults';
import { normalizeSettings } from '../services/settingsService';

interface SettingsFile {
  version: number;
  settings: Partial<Settings>;
}
interface LibrariesFile {
  version: number;
  libraries: Library[];
  session: Partial<SessionState>;
}
interface ReadingFile {
  version: number;
  docs: Record<string, DocReadingState>;
}
interface QuestionsFile {
  version: number;
  nextSeq: number;
  questions: QuestionItem[];
}
interface AnnotationsFile {
  version: number;
  annotations: Annotation[];
}

export class StateStore {
  readonly dataDir: string;
  settings: Settings = defaultSettings();
  session: SessionState = defaultSession();
  libraries: Library[] = [];
  reading: Record<string, DocReadingState> = {};
  questions: QuestionItem[] = [];
  nextSeq = 1;
  annotations: Annotation[] = [];
  engines: EngineStatus[] = [];
  warnings: string[] = [];
  readonly startedAt = Date.now();
  private emit: (patch: StatePatch) => void = () => {};
  private log: (msg: string) => void = () => {};

  constructor(dataDir: string) {
    this.dataDir = dataDir;
  }

  setEmitter(fn: (patch: StatePatch) => void): void {
    this.emit = fn;
  }

  setLogger(fn: (msg: string) => void): void {
    this.log = fn;
  }

  private file(name: string): string {
    return path.join(this.dataDir, name);
  }

  // ---------- 加载与自愈 ----------
  async load(): Promise<void> {
    const warnings: string[] = [];

    // settings
    const settingsRes = await readJsonFile<SettingsFile>(
      this.file('settings.json'),
      { version: STATE_VERSION, settings: {} },
      this.dataDir,
    );
    if (settingsRes.corrupt) warnings.push('数据文件 settings.json 已损坏，已备份并重置为默认设置');
    this.settings = normalizeSettings(settingsRes.data.settings ?? {}, defaultSettings());

    // libraries + session
    const libRes = await readJsonFile<LibrariesFile>(
      this.file('libraries.json'),
      { version: STATE_VERSION, libraries: [], session: {} },
      this.dataDir,
    );
    if (libRes.corrupt) warnings.push('数据文件 libraries.json 已损坏，已备份并重置');
    const rawLibs = Array.isArray(libRes.data.libraries) ? libRes.data.libraries : [];
    this.libraries = rawLibs.filter(
      (l) => l && typeof l.id === 'string' && typeof l.rootPath === 'string' && l.rootPath.length > 0,
    );
    const rawSession = (libRes.data.session ?? {}) as Partial<SessionState>;
    const libIds = new Set(this.libraries.map((l) => l.id));
    let recent = Array.isArray(rawSession.recentLibraryIds) ? rawSession.recentLibraryIds : [];
    recent = recent.filter((id, i) => typeof id === 'string' && libIds.has(id) && recent.indexOf(id) === i);
    recent = recent.slice(0, RECENT_LIBRARY_MAX);
    let lastLibraryId =
      typeof rawSession.lastLibraryId === 'string' && libIds.has(rawSession.lastLibraryId)
        ? rawSession.lastLibraryId
        : null;
    let lastDocRelPath = typeof rawSession.lastDocRelPath === 'string' ? rawSession.lastDocRelPath : null;
    if (!lastLibraryId) {
      lastDocRelPath = null;
      if (recent.length > 0) {
        lastLibraryId = recent[0];
      } else if (this.libraries.length > 0) {
        lastLibraryId = this.libraries[0].id;
        recent = [lastLibraryId];
      }
    }
    this.session = { recentLibraryIds: recent, lastLibraryId, lastDocRelPath };

    // reading
    const readingRes = await readJsonFile<ReadingFile>(
      this.file('reading.json'),
      { version: STATE_VERSION, docs: {} },
      this.dataDir,
    );
    if (readingRes.corrupt) warnings.push('数据文件 reading.json 已损坏，已备份并重置');
    const rawDocs = readingRes.data.docs && typeof readingRes.data.docs === 'object' ? readingRes.data.docs : {};
    const entries = Object.entries(rawDocs).filter(
      ([k, v]) => typeof k === 'string' && v && typeof v === 'object',
    );
    entries.sort((a, b) => (b[1].lastOpenedAt || 0) - (a[1].lastOpenedAt || 0));
    const kept = entries.slice(0, 2000);
    const reading: Record<string, DocReadingState> = {};
    for (const [key, v] of kept) {
      reading[key] = {
        docKey: key,
        lastOpenedAt: typeof v.lastOpenedAt === 'number' ? v.lastOpenedAt : 0,
        scrollTop: typeof v.scrollTop === 'number' && v.scrollTop >= 0 ? v.scrollTop : 0,
        nextNoteNumber: typeof v.nextNoteNumber === 'number' && v.nextNoteNumber >= 1 ? v.nextNoteNumber : 1,
      };
    }
    this.reading = reading;
    if (entries.length > 2000) await this.saveReading();

    // questions
    const qRes = await readJsonFile<QuestionsFile>(
      this.file('questions.json'),
      { version: STATE_VERSION, nextSeq: 1, questions: [] },
      this.dataDir,
    );
    if (qRes.corrupt) warnings.push('数据文件 questions.json 已损坏，已备份并重置');
    const rawQuestions = Array.isArray(qRes.data.questions) ? qRes.data.questions : [];
    let questionsChanged = false;
    const questions: QuestionItem[] = [];
    for (const q of rawQuestions) {
      if (!q || typeof q.id !== 'string' || !q.anchor) continue;
      const item: QuestionItem = {
        ...q,
        question: typeof q.question === 'string' ? q.question : '',
        status: q.status,
        seq: typeof q.seq === 'number' ? q.seq : questions.length + 1,
      };
      if (item.status === 'running') {
        item.status = 'queued';
        item.interrupted = true;
        delete item.sentAt;
        questionsChanged = true;
      }
      if (!['queued', 'running', 'done', 'error', 'cancelled'].includes(item.status)) {
        item.status = 'queued';
        questionsChanged = true;
      }
      questions.push(item);
    }
    this.questions = questions;
    const maxSeq = questions.reduce((m, q) => Math.max(m, q.seq || 0), 0);
    this.nextSeq = Math.max(typeof qRes.data.nextSeq === 'number' ? qRes.data.nextSeq : 1, maxSeq + 1, 1);
    if (questionsChanged) await this.saveQuestions();

    // annotations
    const annRes = await readJsonFile<AnnotationsFile>(
      this.file('annotations.json'),
      { version: STATE_VERSION, annotations: [] },
      this.dataDir,
    );
    if (annRes.corrupt) warnings.push('数据文件 annotations.json 已损坏，已备份并重置');
    const rawAnn = Array.isArray(annRes.data.annotations) ? annRes.data.annotations : [];
    let annChanged = false;
    const anns: Annotation[] = [];
    let maxNumber = rawAnn.reduce((m, a) => Math.max(m, a && typeof a.number === 'number' ? a.number : 0), 0);
    for (const a of rawAnn) {
      if (!a || typeof a.id !== 'string' || !a.anchor) continue;
      const item: Annotation = { ...a };
      if (!['footnote', 'reference', 'margin'].includes(item.form)) {
        item.form = 'margin';
        annChanged = true;
      }
      if (typeof item.number !== 'number' || !Number.isFinite(item.number) || item.number < 1) {
        item.number = maxNumber + 1;
        maxNumber = item.number;
        annChanged = true;
      }
      if (!item.snapshot || typeof item.snapshot !== 'object') {
        item.snapshot = { quote: item.anchor.quote || '', question: '', answerText: '' };
        annChanged = true;
      }
      if (typeof item.createdAt !== 'number') item.createdAt = Date.now();
      if (typeof item.updatedAt !== 'number') item.updatedAt = item.createdAt;
      anns.push(item);
    }
    this.annotations = anns;
    if (annChanged) await this.saveAnnotations();

    this.warnings = warnings;
    for (const w of warnings) this.log(`[store] ${w}`);
  }

  getSnapshot(): AppSnapshot {
    return {
      appVersion: APP_VERSION,
      dataDir: this.dataDir,
      startedAt: this.startedAt,
      settings: this.settings,
      session: this.session,
      libraries: this.libraries,
      reading: this.reading,
      questions: this.questions,
      annotations: this.annotations,
      engines: this.engines,
      warnings: this.warnings,
    };
  }

  // ---------- 落盘 ----------
  private async saveSettings(): Promise<void> {
    try {
      await writeJsonFile(this.file('settings.json'), { version: STATE_VERSION, settings: this.settings });
    } catch (e) {
      this.log(`[store] 写 settings.json 失败: ${String(e)}`);
    }
  }
  private async saveLibraries(): Promise<void> {
    try {
      await writeJsonFile(this.file('libraries.json'), {
        version: STATE_VERSION,
        libraries: this.libraries,
        session: this.session,
      });
    } catch (e) {
      this.log(`[store] 写 libraries.json 失败: ${String(e)}`);
    }
  }
  private async saveReading(): Promise<void> {
    try {
      await writeJsonFile(this.file('reading.json'), { version: STATE_VERSION, docs: this.reading });
    } catch (e) {
      this.log(`[store] 写 reading.json 失败: ${String(e)}`);
    }
  }
  private async saveQuestions(): Promise<void> {
    try {
      await writeJsonFile(this.file('questions.json'), {
        version: STATE_VERSION,
        nextSeq: this.nextSeq,
        questions: this.questions,
      });
    } catch (e) {
      this.log(`[store] 写 questions.json 失败: ${String(e)}`);
    }
  }
  private async saveAnnotations(): Promise<void> {
    try {
      await writeJsonFile(this.file('annotations.json'), {
        version: STATE_VERSION,
        annotations: this.annotations,
      });
    } catch (e) {
      this.log(`[store] 写 annotations.json 失败: ${String(e)}`);
    }
  }

  // ---------- 变更（同步更新内存 → 落盘 → 事件回流）----------
  setSettings(next: Settings): void {
    this.settings = next;
    void this.saveSettings();
    this.emit({ entity: 'settings', value: next });
  }

  setLibraries(libraries: Library[], session: SessionState): void {
    this.libraries = libraries;
    this.session = session;
    void this.saveLibraries();
    this.emit({ entity: 'libraries', libraries, session });
  }

  setReading(docKey: string, patch: Partial<DocReadingState>): DocReadingState {
    const prev = this.reading[docKey];
    const next: DocReadingState = {
      docKey,
      lastOpenedAt: prev?.lastOpenedAt ?? 0,
      scrollTop: prev?.scrollTop ?? 0,
      nextNoteNumber: prev?.nextNoteNumber ?? 1,
      ...patch,
    };
    if (!Number.isFinite(next.scrollTop) || next.scrollTop < 0) next.scrollTop = 0;
    if (!Number.isFinite(next.nextNoteNumber) || next.nextNoteNumber < 1) next.nextNoteNumber = 1;
    this.reading = { ...this.reading, [docKey]: next };
    void this.saveReading();
    this.emit({ entity: 'reading', docKey, value: next });
    return next;
  }

  putQuestion(item: QuestionItem): void {
    const idx = this.questions.findIndex((q) => q.id === item.id);
    if (idx >= 0) {
      const next = this.questions.slice();
      next[idx] = item;
      this.questions = next;
    } else {
      this.questions = [...this.questions, item];
    }
    void this.saveQuestions();
    this.emit({ entity: 'question', value: item });
  }

  removeQuestion(id: string): void {
    const before = this.questions.length;
    this.questions = this.questions.filter((q) => q.id !== id);
    if (this.questions.length !== before) {
      void this.saveQuestions();
      this.emit({ entity: 'question-removed', id });
    }
  }

  clearQuestions(): void {
    const ids = this.questions.map((q) => q.id);
    this.questions = [];
    void this.saveQuestions();
    for (const id of ids) this.emit({ entity: 'question-removed', id });
  }

  putAnnotation(item: Annotation): void {
    const idx = this.annotations.findIndex((a) => a.id === item.id);
    if (idx >= 0) {
      const next = this.annotations.slice();
      next[idx] = item;
      this.annotations = next;
    } else {
      this.annotations = [...this.annotations, item];
    }
    void this.saveAnnotations();
    this.emit({ entity: 'annotation', value: item });
  }

  removeAnnotation(id: string): void {
    const before = this.annotations.length;
    this.annotations = this.annotations.filter((a) => a.id !== id);
    if (this.annotations.length !== before) {
      void this.saveAnnotations();
      this.emit({ entity: 'annotation-removed', id });
    }
  }

  clearAnnotations(): void {
    const ids = this.annotations.map((a) => a.id);
    this.annotations = [];
    void this.saveAnnotations();
    for (const id of ids) this.emit({ entity: 'annotation-removed', id });
  }

  setEngines(list: EngineStatus[]): void {
    this.engines = list;
    this.emit({ entity: 'engines', value: list });
  }

  /** 清空全部业务数据（保留设置）：队列、批注、阅读记录、资料库列表 */
  clearAllData(): void {
    this.clearQuestions();
    this.clearAnnotations();
    this.reading = {};
    void this.saveReading();
    this.libraries = [];
    this.session = defaultSession();
    void this.saveLibraries();
    this.emit({ entity: 'libraries', libraries: [], session: this.session });
  }

  findLibrary(id: string): Library | undefined {
    return this.libraries.find((l) => l.id === id);
  }

  findQuestion(id: string): QuestionItem | undefined {
    return this.questions.find((q) => q.id === id);
  }
}
