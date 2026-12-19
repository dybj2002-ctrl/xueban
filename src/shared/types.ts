// 学伴共享数据契约（main / preload / renderer 共用，纯 TS，无任何运行时副作用）

export type DocKind = 'html' | 'md';
export type EngineId = string; // 'claude' | 'codex' | 'custom'
export type AnnotationForm = 'footnote' | 'reference' | 'margin';

// ============ 资料库 ============
export interface Library {
  id: string;
  rootPath: string;
  name: string;
  addedAt: number;
  lastUsedAt: number;
}

export interface DocEntry {
  docKey: string;
  relPath: string; // 相对资料库根，'/' 分隔
  dirRelPath: string; // 所在目录相对路径，根为 ''
  name: string; // '01-规格说明.html'
  displayName: string; // '01-规格说明'
  kind: DocKind;
  ext: string; // 'html' | 'htm' | 'md' | 'markdown'
  size: number;
  mtimeMs: number;
}

export interface ScanResult {
  libraryId: string;
  docs: DocEntry[];
  truncated: boolean;
  skippedTooLarge: number;
  skippedUnsupported: number;
  durationMs: number;
  scanError?: string;
}

export interface DocReadingState {
  docKey: string;
  lastOpenedAt: number;
  scrollTop: number;
  nextNoteNumber: number;
}

export interface DocPayload {
  docKey: string;
  libraryId: string;
  relPath: string;
  name: string;
  displayName: string;
  kind: DocKind;
  ext: string;
  title: string;
  raw: string;
  encoding: string;
  encodingFallback: boolean;
  size: number;
  mtimeMs: number;
  fingerprint: string;
  reading: DocReadingState | null;
  prevRelPath: string | null;
  nextRelPath: string | null;
}

// ============ 锚点 ============
export interface Anchor {
  quote: string;
  prefix: string;
  suffix: string;
  startOffset: number;
  endOffset: number;
  fingerprint: string;
  createdAt: number;
}

// ============ 提问与回答 ============
export type QuestionStatus = 'queued' | 'running' | 'done' | 'error' | 'cancelled';

export type EngineErrorKind =
  | 'not-installed'
  | 'not-logged-in'
  | 'timeout'
  | 'cancelled'
  | 'exit-code'
  | 'empty-output'
  | 'spawn-failed'
  | 'invalid-config'
  | 'unknown';

export interface ErrorInfo {
  kind: EngineErrorKind;
  message: string;
  detail?: string;
}

export interface AnswerRecord {
  text: string;
  engineId: EngineId;
  engineName: string;
  modelSnapshot?: string;
  startedAt: number;
  finishedAt: number;
  durationMs: number;
}

export interface QuestionItem {
  id: string;
  libraryId: string;
  relPath: string;
  docKey: string;
  anchor: Anchor;
  question: string;
  status: QuestionStatus;
  engineId: EngineId;
  engineName?: string;
  answer?: AnswerRecord;
  error?: ErrorInfo;
  interrupted?: boolean;
  seq: number;
  createdAt: number;
  sentAt?: number;
  finishedAt?: number;
}

// ============ 批注 ============
export interface AnnotationSnapshot {
  quote: string;
  question: string;
  answerText: string;
}

export interface Annotation {
  id: string;
  questionId: string;
  libraryId: string;
  relPath: string;
  docKey: string;
  anchor: Anchor;
  form: AnnotationForm;
  number: number;
  snapshot: AnnotationSnapshot;
  stale?: boolean;
  createdAt: number;
  updatedAt: number;
}

// ============ 引擎 ============
export type EngineAvailability = 'ready' | 'not-installed' | 'not-logged-in' | 'error';

export interface EngineStatus {
  id: EngineId;
  name: string;
  availability: EngineAvailability;
  version?: string;
  message?: string;
  checkedAt: number;
}

export interface EngineConfigClaude {
  model: string;
  extraArgs: string;
}
export interface EngineConfigCodex {
  model: string;
  extraArgs: string;
}
export interface EngineConfigCustom {
  commandTemplate: string;
  passPromptVia: 'stdin' | 'arg';
  extraArgs: string;
}

// ============ 设置与会话 ============
export interface Settings {
  activeEngineId: EngineId;
  engines: { claude: EngineConfigClaude; codex: EngineConfigCodex; custom: EngineConfigCustom };
  timeoutSec: number;
  workDir: string | null;
  concurrency: 1;
  fontScaleLevel: 1 | 2 | 3 | 4 | 5;
  theme: 'light' | 'dark' | 'system';
  maxLineWidth: number;
  privacyNoticeAck: boolean;
  recentEnabled: boolean;
  showLibraryPanel: boolean;
  showRightPanel: boolean;
}

export interface SessionState {
  recentLibraryIds: string[];
  lastLibraryId: string | null;
  lastDocRelPath: string | null;
}

// ============ 快照与事件 ============
export interface AppSnapshot {
  appVersion: string;
  dataDir: string;
  startedAt: number;
  settings: Settings;
  session: SessionState;
  libraries: Library[];
  reading: Record<string, DocReadingState>;
  questions: QuestionItem[];
  annotations: Annotation[];
  engines: EngineStatus[];
  warnings: string[];
}

export type StatePatch =
  | { entity: 'settings'; value: Settings }
  | { entity: 'libraries'; libraries: Library[]; session: SessionState }
  | { entity: 'question'; value: QuestionItem }
  | { entity: 'question-removed'; id: string }
  | { entity: 'annotation'; value: Annotation }
  | { entity: 'annotation-removed'; id: string }
  | { entity: 'reading'; docKey: string; value: DocReadingState }
  | { entity: 'engines'; value: EngineStatus[] };

export interface AgentDeltaEvent {
  questionId: string;
  text: string;
  seq: number;
}

export interface AgentStatusEvent {
  questionId: string;
  status: QuestionStatus;
  engineId?: EngineId;
  engineName?: string;
  finalText?: string;
  durationMs?: number;
  startedAt?: number;
  finishedAt?: number;
  error?: ErrorInfo;
}

export interface ScanProgressEvent {
  libraryId: string;
  scanned: number;
  total?: number;
}

export interface ToastPayload {
  level: 'info' | 'success' | 'warn' | 'error';
  message: string;
}

// ============ 入参 ============
export interface NewQuestionInput {
  libraryId: string;
  relPath: string;
  docKey: string;
  anchor: Anchor;
  question: string;
  sendNow?: boolean;
}

export type ClearScope = 'annotations' | 'queue' | 'all';

export interface CustomTestResult {
  ok: boolean;
  output: string;
  error?: ErrorInfo;
}

export interface AddLibraryResult {
  library: Library;
  scan: ScanResult;
}

export interface DocUpdateReadingInput {
  docKey: string;
  scrollTop?: number;
  lastOpenedAt?: number;
}
