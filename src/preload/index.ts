// 唯一 preload：contextBridge 暴露 window.xueban（不暴露 ipcRenderer 本体）
import { contextBridge, ipcRenderer } from 'electron';
import { CH } from '../shared/ipc';
import type { XuebanApi } from '../shared/api';

function invoke<T>(channel: string, payload?: unknown): Promise<T> {
  return ipcRenderer.invoke(channel, payload) as Promise<T>;
}

function subscribe<T>(channel: string, cb: (payload: T) => void): () => void {
  const handler = (_event: unknown, payload: T): void => {
    cb(payload);
  };
  ipcRenderer.on(channel, handler);
  return () => {
    ipcRenderer.off(channel, handler);
  };
}

const api: XuebanApi = {
  app: {
    getSnapshot: () => invoke(CH.appGetSnapshot),
    clearData: (scope) => invoke(CH.appClearData, { scope }),
    loadSampleLibrary: () => invoke(CH.appLoadSampleLibrary),
  },
  library: {
    pickDirectory: () => invoke(CH.libraryPickDirectory),
    add: (rootPath) => invoke(CH.libraryAdd, { rootPath }),
    remove: (id) => invoke(CH.libraryRemove, { id }),
    rescan: (id) => invoke(CH.libraryRescan, { id }),
    activate: (id) => invoke(CH.libraryActivate, { id }),
  },
  doc: {
    open: (libraryId, relPath) => invoke(CH.docOpen, { libraryId, relPath }),
    updateReading: (p) => invoke(CH.docUpdateReading, p),
    embed: (p) => invoke(CH.docEmbed, p),
  },
  settings: {
    update: (patch) => invoke(CH.settingsUpdate, { patch }),
  },
  agent: {
    detect: (force) => invoke(CH.agentDetect, { force: !!force }),
    testCustom: (input) => invoke(CH.agentTestCustom, input),
  },
  queue: {
    add: (input) => invoke(CH.queueAdd, input),
    updateQuestion: (id, question) => invoke(CH.queueUpdateQuestion, { id, question }),
    remove: (id) => invoke(CH.queueDelete, { id }),
    clear: () => invoke(CH.queueClear),
    sendAll: () => invoke(CH.queueSendAll),
    sendOne: (id) => invoke(CH.queueSendOne, { id }),
    retry: (id) => invoke(CH.queueRetry, { id }),
    cancelOne: (id) => invoke(CH.queueCancelOne, { id }),
    cancelAll: () => invoke(CH.queueCancelAll),
  },
  annotation: {
    apply: (questionId, form) => invoke(CH.annotationApply, { questionId, form }),
    remove: (id) => invoke(CH.annotationRemove, { id }),
    markStale: (id, stale) => invoke(CH.annotationMarkStale, { id, stale }),
  },
  clipboard: {
    writeText: (text) => invoke(CH.clipboardWriteText, { text }),
  },
  shell: {
    openExternal: (url) => invoke(CH.shellOpenExternal, { url }),
  },
  events: {
    onStatePatch: (cb) => subscribe(CH.evStatePatch, cb),
    onAgentDelta: (cb) => subscribe(CH.evAgentDelta, cb),
    onAgentStatus: (cb) => subscribe(CH.evAgentStatus, cb),
    onScanProgress: (cb) => subscribe(CH.evScanProgress, cb),
    onToast: (cb) => subscribe(CH.evToast, cb),
  },
};

contextBridge.exposeInMainWorld('xueban', api);
