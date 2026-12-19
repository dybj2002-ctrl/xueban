// 全部 IPC 通道注册（main 是唯一数据写者）
import { BrowserWindow, clipboard, dialog, ipcMain, shell } from 'electron';
import fs from 'node:fs';
import { CH } from '../../shared/ipc';
import type {
  AnnotationForm,
  ClearScope,
  DocUpdateReadingInput,
  EngineStatus,
  NewQuestionInput,
} from '../../shared/types';
import type { PartialSettingsInput } from './types-ipc';
import type { StateStore } from '../store/stateStore';
import type { LibraryService } from '../services/libraryService';
import type { DocService } from '../services/docService';
import type { QuestionService } from '../services/questionService';
import type { AnnotationService } from '../services/annotationService';
import type { AgentRunner } from '../agents/agentRunner';
import type { AgentEngine } from '../agents/agentEngine';
import { normalizeSettings } from '../services/settingsService';
import { runCustomTest } from '../agents/customEngine';

export interface AppContext {
  store: StateStore;
  libraries: LibraryService;
  docs: DocService;
  questions: QuestionService;
  annotations: AnnotationService;
  runner: AgentRunner;
  engines: Map<string, AgentEngine>;
  detect: (force?: boolean) => Promise<EngineStatus[]>;
  dataDir: string;
  getWindow: () => BrowserWindow | null;
  sampleLibraryDir: () => string;
}

function asRecord(payload: unknown): Record<string, unknown> {
  return payload && typeof payload === 'object' ? (payload as Record<string, unknown>) : {};
}

function fail(e: unknown): never {
  if (e instanceof Error) throw new Error(e.message || '操作失败');
  throw new Error(String(e) || '操作失败');
}

export function registerIpc(ctx: AppContext): void {
  // ---------- app ----------
  ipcMain.handle(CH.appGetSnapshot, () => {
    try {
      return ctx.store.getSnapshot();
    } catch (e) {
      fail(e);
    }
  });

  ipcMain.handle(CH.appClearData, async (_ev, payload) => {
    try {
      const { scope } = asRecord(payload) as { scope?: ClearScope };
      if (scope === 'annotations') ctx.store.clearAnnotations();
      else if (scope === 'queue') ctx.store.clearQuestions();
      else if (scope === 'all') ctx.store.clearAllData();
      else throw new Error('未知的清除范围');
    } catch (e) {
      fail(e);
    }
  });

  ipcMain.handle(CH.appLoadSampleLibrary, async () => {
    try {
      const dir = ctx.sampleLibraryDir();
      if (!fs.existsSync(dir)) throw new Error('示例资料库不存在，请检查安装目录');
      return await ctx.libraries.add(dir);
    } catch (e) {
      fail(e);
    }
  });

  // ---------- library ----------
  ipcMain.handle(CH.libraryPickDirectory, async () => {
    try {
      const win = ctx.getWindow();
      const result = win
        ? await dialog.showOpenDialog(win, { title: '选择学习资料目录', properties: ['openDirectory'] })
        : await dialog.showOpenDialog({ title: '选择学习资料目录', properties: ['openDirectory'] });
      if (result.canceled || !result.filePaths.length) return null;
      return result.filePaths[0];
    } catch (e) {
      fail(e);
    }
  });

  ipcMain.handle(CH.libraryAdd, async (_ev, payload) => {
    try {
      const { rootPath } = asRecord(payload) as { rootPath?: string };
      if (!rootPath || typeof rootPath !== 'string') throw new Error('未选择目录');
      return await ctx.libraries.add(rootPath);
    } catch (e) {
      fail(e);
    }
  });

  ipcMain.handle(CH.libraryRemove, async (_ev, payload) => {
    try {
      const { id } = asRecord(payload) as { id?: string };
      if (!id) throw new Error('缺少资料库标识');
      ctx.libraries.remove(id);
    } catch (e) {
      fail(e);
    }
  });

  ipcMain.handle(CH.libraryRescan, async (_ev, payload) => {
    try {
      const { id } = asRecord(payload) as { id?: string };
      if (!id) throw new Error('缺少资料库标识');
      return await ctx.libraries.rescan(id);
    } catch (e) {
      fail(e);
    }
  });

  ipcMain.handle(CH.libraryActivate, async (_ev, payload) => {
    try {
      const { id } = asRecord(payload) as { id?: string };
      if (!id) throw new Error('缺少资料库标识');
      return ctx.libraries.activate(id);
    } catch (e) {
      fail(e);
    }
  });

  // ---------- doc ----------
  ipcMain.handle(CH.docOpen, async (_ev, payload) => {
    try {
      const { libraryId, relPath } = asRecord(payload) as { libraryId?: string; relPath?: string };
      if (!libraryId || !relPath) throw new Error('缺少文档信息');
      return await ctx.docs.open(libraryId, relPath);
    } catch (e) {
      fail(e);
    }
  });

  ipcMain.handle(CH.docUpdateReading, async (_ev, payload) => {
    try {
      const p = asRecord(payload) as unknown as DocUpdateReadingInput;
      if (!p.docKey || typeof p.docKey !== 'string') throw new Error('缺少文档标识');
      const patch: { scrollTop?: number; lastOpenedAt?: number } = {};
      if (typeof p.scrollTop === 'number' && Number.isFinite(p.scrollTop)) {
        patch.scrollTop = Math.max(0, p.scrollTop);
      }
      if (typeof p.lastOpenedAt === 'number' && Number.isFinite(p.lastOpenedAt)) {
        patch.lastOpenedAt = p.lastOpenedAt;
      }
      return ctx.store.setReading(p.docKey, patch);
    } catch (e) {
      fail(e);
    }
  });

  // 批注写入原文档（用户显式操作）：renderer 基于「原始文件」生成完整新 HTML，
  // main 只做路径防护 / 限 HTML / 原子写入 + 滚动备份，不解析文档内容。
  ipcMain.handle(CH.docEmbed, async (_ev, payload) => {
    try {
      const p = asRecord(payload) as { libraryId?: string; relPath?: string; html?: string };
      if (!p.libraryId || !p.relPath || typeof p.html !== 'string') throw new Error('缺少写入参数');
      return await ctx.docs.writeHtml(p.libraryId, p.relPath, p.html);
    } catch (e) {
      fail(e);
    }
  });

  // ---------- settings ----------
  ipcMain.handle(CH.settingsUpdate, async (_ev, payload) => {
    try {
      const { patch } = asRecord(payload) as { patch?: PartialSettingsInput };
      const next = normalizeSettings(patch ?? {}, ctx.store.settings);
      ctx.store.setSettings(next);
      // 引擎相关配置变更后自动重新检测（不阻塞返回）
      if (patch && (patch.engines || patch.activeEngineId !== undefined)) {
        void ctx.detect(true).catch(() => {});
      }
      return next;
    } catch (e) {
      fail(e);
    }
  });

  // ---------- agent ----------
  ipcMain.handle(CH.agentDetect, async (_ev, payload) => {
    try {
      const { force } = asRecord(payload) as { force?: boolean };
      return await ctx.detect(!!force);
    } catch (e) {
      fail(e);
    }
  });

  ipcMain.handle(CH.agentTestCustom, async (_ev, payload) => {
    try {
      const p = asRecord(payload) as {
        commandTemplate?: string;
        passPromptVia?: 'stdin' | 'arg';
        extraArgs?: string;
      };
      const cfg = {
        commandTemplate: typeof p.commandTemplate === 'string' ? p.commandTemplate : ctx.store.settings.engines.custom.commandTemplate,
        passPromptVia: p.passPromptVia === 'arg' ? ('arg' as const) : ('stdin' as const),
        extraArgs: typeof p.extraArgs === 'string' ? p.extraArgs : ctx.store.settings.engines.custom.extraArgs,
      };
      const cwd = ctx.store.settings.workDir && fs.existsSync(ctx.store.settings.workDir) ? ctx.store.settings.workDir : ctx.dataDir;
      return await runCustomTest(cfg, { cwd, timeoutSec: 15 });
    } catch (e) {
      fail(e);
    }
  });

  // ---------- queue ----------
  ipcMain.handle(CH.queueAdd, async (_ev, payload) => {
    try {
      const input = asRecord(payload) as unknown as NewQuestionInput;
      const item = ctx.questions.add(input);
      if (input.sendNow) ctx.runner.sendOne(item.id);
      return item;
    } catch (e) {
      fail(e);
    }
  });

  ipcMain.handle(CH.queueUpdateQuestion, async (_ev, payload) => {
    try {
      const { id, question } = asRecord(payload) as { id?: string; question?: string };
      if (!id) throw new Error('缺少提问条目标识');
      return ctx.questions.updateQuestion(id, question ?? '');
    } catch (e) {
      fail(e);
    }
  });

  ipcMain.handle(CH.queueDelete, async (_ev, payload) => {
    try {
      const { id } = asRecord(payload) as { id?: string };
      if (!id) throw new Error('缺少提问条目标识');
      ctx.questions.remove(id);
    } catch (e) {
      fail(e);
    }
  });

  ipcMain.handle(CH.queueClear, async () => {
    try {
      ctx.questions.clear();
    } catch (e) {
      fail(e);
    }
  });

  ipcMain.handle(CH.queueSendAll, async () => {
    try {
      ctx.runner.sendAll();
    } catch (e) {
      fail(e);
    }
  });

  ipcMain.handle(CH.queueSendOne, async (_ev, payload) => {
    try {
      const { id } = asRecord(payload) as { id?: string };
      if (!id) throw new Error('缺少提问条目标识');
      ctx.runner.sendOne(id);
    } catch (e) {
      fail(e);
    }
  });

  ipcMain.handle(CH.queueRetry, async (_ev, payload) => {
    try {
      const { id } = asRecord(payload) as { id?: string };
      if (!id) throw new Error('缺少提问条目标识');
      ctx.runner.retry(id);
    } catch (e) {
      fail(e);
    }
  });

  ipcMain.handle(CH.queueCancelOne, async (_ev, payload) => {
    try {
      const { id } = asRecord(payload) as { id?: string };
      if (!id) throw new Error('缺少提问条目标识');
      ctx.runner.cancelOne(id);
    } catch (e) {
      fail(e);
    }
  });

  ipcMain.handle(CH.queueCancelAll, async () => {
    try {
      ctx.runner.cancelAll();
    } catch (e) {
      fail(e);
    }
  });

  // ---------- annotation ----------
  ipcMain.handle(CH.annotationApply, async (_ev, payload) => {
    try {
      const { questionId, form } = asRecord(payload) as { questionId?: string; form?: AnnotationForm };
      if (!questionId) throw new Error('缺少提问条目标识');
      if (!form) throw new Error('缺少回填方式');
      return ctx.annotations.apply(questionId, form);
    } catch (e) {
      fail(e);
    }
  });

  ipcMain.handle(CH.annotationRemove, async (_ev, payload) => {
    try {
      const { id } = asRecord(payload) as { id?: string };
      if (!id) throw new Error('缺少批注标识');
      ctx.annotations.remove(id);
    } catch (e) {
      fail(e);
    }
  });

  ipcMain.handle(CH.annotationMarkStale, async (_ev, payload) => {
    try {
      const { id, stale } = asRecord(payload) as { id?: string; stale?: boolean };
      if (!id) throw new Error('缺少批注标识');
      ctx.annotations.markStale(id, !!stale);
    } catch (e) {
      fail(e);
    }
  });

  // ---------- system ----------
  ipcMain.handle(CH.clipboardWriteText, async (_ev, payload) => {
    try {
      const { text } = asRecord(payload) as { text?: string };
      clipboard.writeText(typeof text === 'string' ? text : '');
    } catch (e) {
      fail(e);
    }
  });

  ipcMain.handle(CH.shellOpenExternal, async (_ev, payload) => {
    try {
      const { url } = asRecord(payload) as { url?: string };
      if (!url || typeof url !== 'string') throw new Error('缺少链接地址');
      if (!/^(https?:\/\/|mailto:)/i.test(url)) throw new Error('只允许打开 http/https/mailto 链接');
      await shell.openExternal(url);
    } catch (e) {
      fail(e);
    }
  });
}
