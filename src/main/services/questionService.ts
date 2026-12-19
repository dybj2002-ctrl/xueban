// 提问队列服务：入队 / 编辑 / 删除 / 状态迁移（发送前锚点即固化）
import { randomUUID } from 'node:crypto';
import type { AnswerRecord, ErrorInfo, NewQuestionInput, QuestionItem, QuestionStatus } from '../../shared/types';
import type { StateStore } from '../store/stateStore';

export class QuestionService {
  constructor(private readonly store: StateStore) {}

  add(input: NewQuestionInput): QuestionItem {
    if (!input || typeof input !== 'object') throw new Error('无效的提问参数');
    const question = typeof input.question === 'string' ? input.question.trim() : '';
    if (!question) throw new Error('问题不能为空');
    const anchor = input.anchor;
    if (!anchor || typeof anchor.quote !== 'string' || !anchor.quote.trim()) {
      throw new Error('缺少引文锚点，无法加入队列');
    }
    if (typeof input.libraryId !== 'string' || typeof input.relPath !== 'string' || typeof input.docKey !== 'string') {
      throw new Error('缺少来源文档信息，无法加入队列');
    }
    if (!this.store.findLibrary(input.libraryId)) {
      throw new Error('来源资料库不存在，可能已被移除');
    }
    const now = Date.now();
    const item: QuestionItem = {
      id: randomUUID(),
      libraryId: input.libraryId,
      relPath: input.relPath,
      docKey: input.docKey,
      anchor: {
        quote: anchor.quote.trim(),
        prefix: typeof anchor.prefix === 'string' ? anchor.prefix : '',
        suffix: typeof anchor.suffix === 'string' ? anchor.suffix : '',
        startOffset: Number.isFinite(anchor.startOffset) ? anchor.startOffset : 0,
        endOffset: Number.isFinite(anchor.endOffset) ? anchor.endOffset : anchor.quote.length,
        fingerprint: typeof anchor.fingerprint === 'string' ? anchor.fingerprint : '',
        createdAt: Number.isFinite(anchor.createdAt) ? anchor.createdAt : now,
      },
      question,
      status: 'queued',
      engineId: this.store.settings.activeEngineId,
      seq: this.store.nextSeq++,
      createdAt: now,
    };
    this.store.putQuestion(item);
    return item;
  }

  updateQuestion(id: string, question: string): QuestionItem {
    const item = this.store.findQuestion(id);
    if (!item) throw new Error('提问条目不存在');
    const text = typeof question === 'string' ? question.trim() : '';
    if (!text) throw new Error('问题不能为空');
    if (item.status === 'running') throw new Error('回答生成中，暂时不能编辑问题');
    if (item.status === 'done') throw new Error('已回答的问题不能修改问题文本');
    const next: QuestionItem = { ...item, question: text };
    this.store.putQuestion(next);
    return next;
  }

  remove(id: string): void {
    this.store.removeQuestion(id);
  }

  clear(): void {
    this.store.clearQuestions();
  }

  setStatus(id: string, status: QuestionStatus, extra?: Partial<QuestionItem>): QuestionItem | undefined {
    const item = this.store.findQuestion(id);
    if (!item) return undefined;
    const next: QuestionItem = { ...item, ...extra, status };
    this.store.putQuestion(next);
    return next;
  }

  markRunning(id: string, engineId: string, engineName: string): QuestionItem | undefined {
    const now = Date.now();
    return this.setStatus(id, 'running', {
      engineId,
      engineName,
      sentAt: now,
      error: undefined,
      answer: undefined,
      interrupted: false,
    });
  }

  setDone(id: string, answer: AnswerRecord): QuestionItem | undefined {
    return this.setStatus(id, 'done', {
      answer,
      error: undefined,
      finishedAt: answer.finishedAt,
      interrupted: false,
    });
  }

  setFailure(id: string, error: ErrorInfo): QuestionItem | undefined {
    const status: QuestionStatus = error.kind === 'cancelled' ? 'cancelled' : 'error';
    const next: QuestionItem = {
      ...(this.store.findQuestion(id) as QuestionItem),
      status,
      error,
      finishedAt: Date.now(),
      answer: undefined,
    };
    // 取消不保留半截答案
    delete next.answer;
    this.store.putQuestion(next);
    return next;
  }

  resetForRetry(id: string): QuestionItem {
    const item = this.store.findQuestion(id);
    if (!item) throw new Error('提问条目不存在');
    const next: QuestionItem = { ...item, status: 'queued' };
    delete next.error;
    delete next.answer;
    delete next.sentAt;
    delete next.finishedAt;
    next.interrupted = false;
    this.store.putQuestion(next);
    return next;
  }

  setInterrupted(id: string): void {
    const item = this.store.findQuestion(id);
    if (!item) return;
    this.store.putQuestion({ ...item, status: 'queued', interrupted: true });
  }
}
