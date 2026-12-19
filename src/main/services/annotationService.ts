// 回填服务：三种形式三选一互斥；同 form 幂等；换 form 迁移（number 不变）；每文档序号不回收
import { randomUUID } from 'node:crypto';
import type { Annotation, AnnotationForm } from '../../shared/types';
import type { StateStore } from '../store/stateStore';

const FORMS: AnnotationForm[] = ['footnote', 'reference', 'margin'];

export class AnnotationService {
  constructor(private readonly store: StateStore) {}

  apply(questionId: string, form: AnnotationForm): Annotation {
    if (!FORMS.includes(form)) throw new Error('不支持的回填方式');
    const q = this.store.findQuestion(questionId);
    if (!q) throw new Error('提问条目不存在，无法回填');
    const answerText = q.answer?.text ?? '';
    if (!answerText.trim()) throw new Error('回答为空，无法回填');

    const existing = this.store.annotations.find((a) => a.questionId === questionId);
    if (existing) {
      if (existing.form === form) {
        // 幂等：不新增、不改号、不写盘
        return existing;
      }
      const migrated: Annotation = {
        ...existing,
        form,
        updatedAt: Date.now(),
        snapshot: {
          quote: q.anchor.quote,
          question: q.question,
          answerText,
        },
      };
      this.store.putAnnotation(migrated);
      return migrated;
    }

    const reading = this.store.reading[q.docKey];
    const maxExisting = this.store.annotations
      .filter((a) => a.docKey === q.docKey)
      .reduce((m, a) => Math.max(m, a.number || 0), 0);
    const number = Math.max(reading?.nextNoteNumber ?? 1, maxExisting + 1);
    // 序号单调自增不回收
    this.store.setReading(q.docKey, { nextNoteNumber: number + 1 });

    const now = Date.now();
    const annotation: Annotation = {
      id: randomUUID(),
      questionId,
      libraryId: q.libraryId,
      relPath: q.relPath,
      docKey: q.docKey,
      anchor: { ...q.anchor },
      form,
      number,
      snapshot: {
        quote: q.anchor.quote,
        question: q.question,
        answerText,
      },
      stale: false,
      createdAt: now,
      updatedAt: now,
    };
    this.store.putAnnotation(annotation);
    return annotation;
  }

  remove(id: string): void {
    const exists = this.store.annotations.some((a) => a.id === id);
    if (!exists) return;
    this.store.removeAnnotation(id);
  }

  markStale(id: string, stale: boolean): void {
    const a = this.store.annotations.find((x) => x.id === id);
    if (!a) return;
    if (!!a.stale === !!stale) return; // 仅值变化时落盘
    this.store.putAnnotation({ ...a, stale: !!stale });
  }
}
