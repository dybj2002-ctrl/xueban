import type {
  AppSnapshot,
  ClearScope,
  DocPayload,
  DocReadingState,
  DocUpdateReadingInput,
  EngineStatus,
  NewQuestionInput,
  QuestionItem,
  Annotation,
  AnnotationForm,
  Settings,
  StatePatch,
  AgentDeltaEvent,
  AgentStatusEvent,
  Library,
  ScanProgressEvent,
  ToastPayload,
  ScanResult,
  AddLibraryResult,
  CustomTestResult,
} from './types';

export interface CustomTestInput {
  commandTemplate: string;
  passPromptVia: 'stdin' | 'arg';
  extraArgs?: string;
  timeoutSec?: number;
}

/** 批注写入原文档入参（html 为 renderer 基于原始文档生成的完整新内容） */
export interface DocEmbedInput {
  libraryId: string;
  relPath: string;
  html: string;
}

export interface DocEmbedResult {
  size: number;
  mtimeMs: number;
  /** 写入后文件内容指纹（sha1 前 16 位） */
  fingerprint: string;
}

export interface XuebanApi {
  app: {
    getSnapshot(): Promise<AppSnapshot>;
    clearData(scope: ClearScope): Promise<void>;
    loadSampleLibrary(): Promise<AddLibraryResult>;
  };
  library: {
    pickDirectory(): Promise<string | null>;
    add(rootPath: string): Promise<AddLibraryResult>;
    remove(id: string): Promise<void>;
    rescan(id: string): Promise<ScanResult>;
    activate(id: string): Promise<Library>;
  };
  doc: {
    open(libraryId: string, relPath: string): Promise<DocPayload>;
    updateReading(p: DocUpdateReadingInput): Promise<DocReadingState>;
    embed(p: DocEmbedInput): Promise<DocEmbedResult>;
  };
  settings: {
    update(patch: Partial<Settings>): Promise<Settings>;
  };
  agent: {
    detect(force?: boolean): Promise<EngineStatus[]>;
    testCustom(input: CustomTestInput): Promise<CustomTestResult>;
  };
  queue: {
    add(input: NewQuestionInput): Promise<QuestionItem>;
    updateQuestion(id: string, question: string): Promise<QuestionItem>;
    remove(id: string): Promise<void>;
    clear(): Promise<void>;
    sendAll(): Promise<void>;
    sendOne(id: string): Promise<void>;
    retry(id: string): Promise<void>;
    cancelOne(id: string): Promise<void>;
    cancelAll(): Promise<void>;
  };
  annotation: {
    apply(questionId: string, form: AnnotationForm): Promise<Annotation>;
    remove(id: string): Promise<void>;
    markStale(id: string, stale: boolean): Promise<void>;
  };
  clipboard: {
    writeText(text: string): Promise<void>;
  };
  shell: {
    openExternal(url: string): Promise<void>;
  };
  events: {
    onStatePatch(cb: (p: StatePatch) => void): () => void;
    onAgentDelta(cb: (p: AgentDeltaEvent) => void): () => void;
    onAgentStatus(cb: (p: AgentStatusEvent) => void): () => void;
    onScanProgress(cb: (p: ScanProgressEvent) => void): () => void;
    onToast(cb: (p: ToastPayload) => void): () => void;
  };
}
