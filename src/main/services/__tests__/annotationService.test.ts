import { afterAll, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { StateStore } from '../../store/stateStore';
import { defaultSettings } from '../../store/defaults';
import { QuestionService } from '../questionService';
import { AnnotationService } from '../annotationService';
import type { Anchor, AnswerRecord } from '../../../shared/types';
import { flushAll } from '../../store/jsonFile';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'xueban-ann-'));

function makeAnchor(quote: string, start = 0): Anchor {
  return {
    quote,
    prefix: '',
    suffix: '',
    startOffset: start,
    endOffset: start + quote.length,
    fingerprint: 'fp',
    createdAt: 1,
  };
}

function makeEnv(): { store: StateStore; qs: QuestionService; as: AnnotationService } {
  const store = new StateStore(tmp);
  store.settings = defaultSettings();
  store.libraries = [{ id: 'lib1', rootPath: 'C:/study/lib', name: 'lib', addedAt: 1, lastUsedAt: 1 }];
  const qs = new QuestionService(store);
  const as = new AnnotationService(store);
  return { store, qs, as };
}

function addDoneQuestion(store: StateStore, qs: QuestionService, docKey: string, question: string): string {
  const item = qs.add({
    libraryId: 'lib1',
    relPath: 'a.html',
    docKey,
    anchor: makeAnchor(`引文-${question}`),
    question,
  });
  const answer: AnswerRecord = {
    text: `回答-${question}`,
    engineId: 'custom',
    engineName: '自定义命令',
    startedAt: 1,
    finishedAt: 2,
    durationMs: 1,
  };
  qs.setDone(item.id, answer);
  return item.id;
}

afterAll(() => {
  try {
    fs.rmSync(tmp, { recursive: true, force: true });
  } catch {
    // ignore
  }
});

describe('questionService + annotationService', () => {
  it('入队 seq 递增、字段完整、锚点固化', () => {
    const { qs } = makeEnv();
    const a = qs.add({ libraryId: 'lib1', relPath: 'a.html', docKey: 'dk1', anchor: makeAnchor('甲'), question: ' 问题一 ' });
    const b = qs.add({ libraryId: 'lib1', relPath: 'a.html', docKey: 'dk1', anchor: makeAnchor('乙'), question: '问题二' });
    expect(a.seq + 1).toBe(b.seq);
    expect(a.question).toBe('问题一');
    expect(a.status).toBe('queued');
    expect(a.anchor.quote).toBe('甲');
    expect(a.anchor.fingerprint).toBe('fp');
    expect(a.createdAt).toBeGreaterThan(0);
    expect(a.id).not.toBe(b.id);
  });

  it('空问题/空引文/未知资料库被拒绝', () => {
    const { qs } = makeEnv();
    expect(() => qs.add({ libraryId: 'lib1', relPath: 'a.html', docKey: 'd', anchor: makeAnchor('x'), question: '   ' })).toThrow();
    expect(() =>
      qs.add({ libraryId: 'lib1', relPath: 'a.html', docKey: 'd', anchor: { ...makeAnchor('x'), quote: '' }, question: 'q' }),
    ).toThrow();
    expect(() => qs.add({ libraryId: 'nope', relPath: 'a.html', docKey: 'd', anchor: makeAnchor('x'), question: 'q' })).toThrow();
  });

  it('编辑问题：queued 可改、running 拒绝、done 拒绝', () => {
    const { qs } = makeEnv();
    const item = qs.add({ libraryId: 'lib1', relPath: 'a.html', docKey: 'dk1', anchor: makeAnchor('甲'), question: '旧问题' });
    const updated = qs.updateQuestion(item.id, '新问题');
    expect(updated.question).toBe('新问题');
    qs.markRunning(item.id, 'custom', '自定义命令');
    expect(() => qs.updateQuestion(item.id, '再改')).toThrow();
    qs.setDone(item.id, { text: '答', engineId: 'custom', engineName: '自定义命令', startedAt: 1, finishedAt: 2, durationMs: 1 });
    expect(() => qs.updateQuestion(item.id, '完成后再改')).toThrow();
  });

  it('apply 同一 form 幂等：不新增、不改号', () => {
    const { store, qs, as } = makeEnv();
    const qid = addDoneQuestion(store, qs, 'dk-1', 'q1');
    const a1 = as.apply(qid, 'footnote');
    const a2 = as.apply(qid, 'footnote');
    expect(a1.id).toBe(a2.id);
    expect(a1.number).toBe(a2.number);
    expect(store.annotations.length).toBe(1);
    expect(a1.number).toBe(1);
    expect(store.reading['dk-1'].nextNoteNumber).toBe(2);
  });

  it('apply 换 form 为迁移：number 不变、只保留一条', () => {
    const { store, qs, as } = makeEnv();
    const qid = addDoneQuestion(store, qs, 'dk-2', 'q1');
    const a1 = as.apply(qid, 'footnote');
    const a2 = as.apply(qid, 'reference');
    expect(a2.id).toBe(a1.id);
    expect(a2.number).toBe(a1.number);
    expect(a2.form).toBe('reference');
    expect(store.annotations.length).toBe(1);
    const a3 = as.apply(qid, 'margin');
    expect(a3.form).toBe('margin');
    expect(a3.number).toBe(1);
    expect(store.annotations.length).toBe(1);
    expect(store.annotations[0].snapshot.answerText).toBe('回答-q1');
  });

  it('每文档序号递增且不回收（删除后不顺移）', () => {
    const { store, qs, as } = makeEnv();
    const q1 = addDoneQuestion(store, qs, 'dk-3', 'q1');
    const q2 = addDoneQuestion(store, qs, 'dk-3', 'q2');
    const q3 = addDoneQuestion(store, qs, 'dk-3', 'q3');
    const a1 = as.apply(q1, 'footnote');
    const a2 = as.apply(q2, 'reference');
    expect(a1.number).toBe(1);
    expect(a2.number).toBe(2);
    as.remove(a1.id);
    const a3 = as.apply(q3, 'footnote');
    expect(a3.number).toBe(3);
    // 另一篇文档独立编号
    const q4 = addDoneQuestion(store, qs, 'dk-4', 'q4');
    const a4 = as.apply(q4, 'margin');
    expect(a4.number).toBe(1);
  });

  it('回答为空时拒绝回填', () => {
    const { qs, as } = makeEnv();
    const item = qs.add({ libraryId: 'lib1', relPath: 'a.html', docKey: 'dk-x', anchor: makeAnchor('引'), question: '问' });
    expect(() => as.apply(item.id, 'footnote')).toThrow(/回答为空/);
    expect(() => as.apply('not-exist', 'footnote')).toThrow();
    expect(() => as.apply(item.id, 'bad' as never)).toThrow();
  });

  it('markStale 只在值变化时写入，移除后不再存在', () => {
    const { store, qs, as } = makeEnv();
    const qid = addDoneQuestion(store, qs, 'dk-5', 'q1');
    const a = as.apply(qid, 'footnote');
    as.markStale(a.id, false);
    expect(store.annotations[0].stale).toBe(false);
    as.markStale(a.id, true);
    expect(store.annotations[0].stale).toBe(true);
    as.remove(a.id);
    expect(store.annotations.length).toBe(0);
    as.remove(a.id); // 幂等
    expect(store.annotations.length).toBe(0);
  });

  it('删除队列条目不删除批注（快照自洽）', () => {
    const { store, qs, as } = makeEnv();
    const qid = addDoneQuestion(store, qs, 'dk-6', 'q1');
    as.apply(qid, 'reference');
    qs.remove(qid);
    expect(store.questions.length).toBe(0);
    expect(store.annotations.length).toBe(1);
    expect(store.annotations[0].snapshot.answerText).toBe('回答-q1');
  });

  it('状态迁移：失败 / 取消不保留半截答案 / 重试重置', () => {
    const { qs } = makeEnv();
    const item = qs.add({ libraryId: 'lib1', relPath: 'a.html', docKey: 'dk-7', anchor: makeAnchor('引'), question: '问' });
    qs.markRunning(item.id, 'custom', '自定义命令');
    const failed = qs.setFailure(item.id, { kind: 'exit-code', message: '退出码 1' });
    expect(failed!.status).toBe('error');
    expect(failed!.error?.kind).toBe('exit-code');
    expect(failed!.answer).toBeUndefined();
    const cancelled = qs.setFailure(item.id, { kind: 'cancelled', message: '已取消' });
    expect(cancelled!.status).toBe('cancelled');
    const retried = qs.resetForRetry(item.id);
    expect(retried.status).toBe('queued');
    expect(retried.error).toBeUndefined();
    expect(retried.answer).toBeUndefined();
    expect(retried.interrupted).toBe(false);
  });
});

describe('stateStore 崩溃恢复', () => {
  it('running → queued + interrupted；孤儿批注保留；session 过滤', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xueban-store-'));
    try {
      fs.writeFileSync(
        path.join(dir, 'questions.json'),
        JSON.stringify({
          version: 1,
          nextSeq: 5,
          questions: [
            {
              id: 'q-run',
              libraryId: 'lib1',
              relPath: 'a.html',
              docKey: 'dk',
              anchor: makeAnchor('引'),
              question: '运行中的问题',
              status: 'running',
              engineId: 'claude',
              seq: 2,
              createdAt: 1,
              sentAt: 123,
            },
            {
              id: 'q-queued',
              libraryId: 'lib1',
              relPath: 'a.html',
              docKey: 'dk',
              anchor: makeAnchor('引2'),
              question: '待发送',
              status: 'queued',
              engineId: 'claude',
              seq: 4,
              createdAt: 2,
            },
          ],
        }),
      );
      fs.writeFileSync(
        path.join(dir, 'annotations.json'),
        JSON.stringify({
          version: 1,
          annotations: [
            {
              id: 'ann-orphan',
              questionId: 'q-missing',
              libraryId: 'lib1',
              relPath: 'a.html',
              docKey: 'dk',
              anchor: makeAnchor('引'),
              form: 'footnote',
              number: 1,
              snapshot: { quote: '引', question: '问', answerText: '答' },
              createdAt: 1,
              updatedAt: 1,
            },
            {
              id: 'ann-bad',
              questionId: 'q-x',
              libraryId: 'lib1',
              relPath: 'a.html',
              docKey: 'dk',
              anchor: makeAnchor('引'),
              form: 'invalid-form',
              snapshot: { quote: '引', question: '', answerText: '' },
              createdAt: 1,
            },
          ],
        }),
      );
      fs.writeFileSync(
        path.join(dir, 'libraries.json'),
        JSON.stringify({
          version: 1,
          libraries: [{ id: 'lib1', rootPath: 'C:/lib', name: 'lib', addedAt: 1, lastUsedAt: 1 }],
          session: { recentLibraryIds: ['ghost', 'lib1', 'lib1'], lastLibraryId: 'ghost', lastDocRelPath: 'a.html' },
        }),
      );
      fs.writeFileSync(path.join(dir, 'settings.json'), '{ this is corrupted json');
      const store = new StateStore(dir);
      await store.load();
      const run = store.questions.find((q) => q.id === 'q-run')!;
      expect(run.status).toBe('queued');
      expect(run.interrupted).toBe(true);
      expect(run.sentAt).toBeUndefined();
      const queued = store.questions.find((q) => q.id === 'q-queued')!;
      expect(queued.interrupted).toBeUndefined();
      expect(store.nextSeq).toBe(5);
      // 孤儿批注保留 + 非法 form 修补
      expect(store.annotations.length).toBe(2);
      expect(store.annotations.find((a) => a.id === 'ann-orphan')!.form).toBe('footnote');
      const bad = store.annotations.find((a) => a.id === 'ann-bad')!;
      expect(bad.form).toBe('margin');
      expect(typeof bad.number).toBe('number');
      // session 过滤
      expect(store.session.recentLibraryIds).toEqual(['lib1']);
      expect(store.session.lastLibraryId).toBe('lib1');
      expect(store.session.lastDocRelPath).toBeNull();
      // settings 损坏 → 默认值 + 警告 + 备份
      expect(store.settings.timeoutSec).toBe(120);
      expect(store.warnings.some((w) => w.includes('settings.json'))).toBe(true);
      const backups = fs.readdirSync(path.join(dir, 'backups'));
      expect(backups.some((b) => b.startsWith('settings.json.'))).toBe(true);
    } finally {
      await flushAll();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('jsonFile 原子写与并发串行', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xueban-json-'));
    try {
      const { readJsonFile, writeJsonFile } = await import('../../store/jsonFile');
      const f = path.join(dir, 'x.json');
      await Promise.all([
        writeJsonFile(f, { v: 1 }),
        writeJsonFile(f, { v: 2 }),
        writeJsonFile(f, { v: 3 }),
      ]);
      const res = await readJsonFile(f, { v: 0 });
      expect(res.data.v).toBe(3);
      expect(res.corrupt).toBeUndefined();
      expect(fs.existsSync(f + '.tmp')).toBe(false);

      const bad = path.join(dir, 'bad.json');
      fs.writeFileSync(bad, '{{{ broken');
      const r2 = await readJsonFile(bad, { fallback: true }, dir);
      expect(r2.corrupt).toBe(true);
      expect(r2.data).toEqual({ fallback: true });
      expect(fs.readdirSync(path.join(dir, 'backups')).length).toBe(1);

      const missing = await readJsonFile(path.join(dir, 'missing.json'), { ok: 1 });
      expect(missing.data).toEqual({ ok: 1 });
      expect(missing.corrupt).toBeUndefined();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
