// 右侧栏：提问队列（流式回答 / 错误重试 / 回填按钮）与批注（侧边批注 + 锚点失效降级组）
import { useEffect, useMemo, useState } from 'react';
import type { Annotation, AnnotationForm, QuestionItem, QuestionStatus } from '@shared/types';
import { ANNOTATION_FORM_LABELS, NO_ENGINE_HINT } from '@shared/constants';
import { excerpt, cleanCopyText } from '../../lib/excerpt';
import { answerMarkdownToHtml } from '../../lib/answerMarkdown';
import { api } from '../../api/bridge';
import { useAppStore } from '../../store/appStore';
import { useUiStore } from '../../store/uiStore';

function statusText(status: QuestionStatus): string {
  switch (status) {
    case 'queued':
      return '待发送';
    case 'running':
      return '生成中';
    case 'done':
      return '已完成';
    case 'error':
      return '失败';
    case 'cancelled':
      return '已取消';
    default:
      return status;
  }
}

function StatusBadge({ qid, status }: { qid: string; status: QuestionStatus }): JSX.Element {
  return (
    <span className={`status-badge st-${status}`} data-testid={`answer-status-${qid}`} data-status={status}>
      {statusText(status)}
    </span>
  );
}

function AnswerActions({ q }: { q: QuestionItem }): JSX.Element {
  const annotations = useAppStore((s) => s.annotations);
  const applyAnnotation = useAppStore((s) => s.applyAnnotation);
  const toast = useUiStore((s) => s.toast);
  const active = annotations.find((a) => a.questionId === q.id);
  const forms: Array<{ form: AnnotationForm; testid: string; label: string }> = [
    { form: 'footnote', testid: `answer-apply-footnote-${q.id}`, label: '添加到脚注' },
    { form: 'reference', testid: `answer-apply-reference-${q.id}`, label: '添加到文末参考' },
    { form: 'margin', testid: `answer-apply-margin-${q.id}`, label: '添加到侧边批注' },
  ];
  return (
    <div className="answer-actions" data-testid={`answer-actions-${q.id}`}>
      <button
        type="button"
        className="act-btn"
        data-testid={`answer-copy-${q.id}`}
        onClick={() => {
          const text = q.answer?.text ?? '';
          void api.clipboard
            .writeText(cleanCopyText(text))
            .then(() => toast('success', '已复制'))
            .catch(() => toast('error', '复制失败'));
        }}
      >
        复制
      </button>
      {forms.map(({ form, testid, label }) => {
        const isActive = active?.form === form;
        return (
          <button
            key={form}
            type="button"
            className={`act-btn apply${isActive ? ' active' : ''}`}
            data-testid={testid}
            data-action={form}
            data-question-id={q.id}
            data-active={isActive ? '1' : '0'}
            title={isActive ? `点击移除${ANNOTATION_FORM_LABELS[form]}` : label}
            onClick={() => void applyAnnotation(q.id, form)}
          >
            {isActive ? '已添加（可移除）' : label}
          </button>
        );
      })}
    </div>
  );
}

function QuestionCard({ q, index }: { q: QuestionItem; index: number }): JSX.Element {
  const streaming = useAppStore((s) => s.streaming[q.id]);
  const editQuestion = useAppStore((s) => s.editQuestion);
  const deleteQuestion = useAppStore((s) => s.deleteQuestion);
  const retryQuestion = useAppStore((s) => s.retryQuestion);
  const cancelOne = useAppStore((s) => s.cancelOne);
  const [editing, setEditing] = useState(false);
  const [editText, setEditText] = useState(q.question);
  const [showDetail, setShowDetail] = useState(false);
  const [flash, setFlash] = useState(false);
  const focusId = useUiStore((s) => s.focusQuestionId);

  useEffect(() => {
    if (focusId === q.id) {
      setFlash(true);
      const t = window.setTimeout(() => setFlash(false), 1600);
      return () => window.clearTimeout(t);
    }
    return undefined;
  }, [focusId, q.id]);

  const canEdit = q.status === 'queued' || q.status === 'error' || q.status === 'cancelled';
  const text = streaming ?? q.answer?.text ?? '';
  const showAnswer = q.status === 'running' || q.status === 'done' || !!text;
  const engineName = q.answer?.engineName ?? q.engineName ?? '';
  const durationText = q.answer ? `${(q.answer.durationMs / 1000).toFixed(1)} 秒` : '';

  return (
    <div
      className={`question-card${flash ? ' flash' : ''}`}
      data-testid={`queue-item-${q.id}`}
      data-status={q.status}
      data-question-id={q.id}
    >
      <div className="qi-head">
        <span className="qi-index">#{index}</span>
        <span className={`status-badge st-${q.status}`} data-testid="queue-item-status" data-status={q.status}>
          {statusText(q.status)}
        </span>
        {q.interrupted && (
          <span className="badge-warn" data-testid="queue-interrupted-badge">
            上次发送被中断
          </span>
        )}
        <span className="qi-spacer" />
        {canEdit && !editing && (
          <button
            type="button"
            className="mini-btn"
            data-testid="queue-item-edit"
            title="编辑问题文本"
            onClick={() => {
              setEditText(q.question);
              setEditing(true);
            }}
          >
            编辑
          </button>
        )}
        <button
          type="button"
          className="mini-btn danger"
          data-testid="queue-item-delete"
          title={q.status === 'running' ? '生成中，暂不可删除' : '删除该提问'}
          disabled={q.status === 'running'}
          onClick={() => void deleteQuestion(q.id)}
        >
          删除
        </button>
      </div>

      <div className="qi-quote" data-testid="queue-item-quote" title={q.anchor.quote}>
        「{excerpt(q.anchor.quote, 80)}」
      </div>

      {editing ? (
        <div className="qi-edit">
          <textarea
            data-testid="queue-item-edit-input"
            value={editText}
            rows={2}
            onChange={(e) => setEditText(e.target.value)}
          />
          <div className="qi-edit-actions">
            <button
              type="button"
              className="mini-btn primary"
              data-testid="queue-item-edit-save"
              disabled={!editText.trim()}
              onClick={() => {
                void editQuestion(q.id, editText).then(() => setEditing(false));
              }}
            >
              保存
            </button>
            <button type="button" className="mini-btn" onClick={() => setEditing(false)}>
              取消
            </button>
          </div>
        </div>
      ) : (
        <div className="qi-question" data-testid="queue-item-question">
          {q.question}
        </div>
      )}

      <div className="qi-source" data-testid="queue-item-source" title={`${q.relPath}（${q.docKey}）`}>
        来源：{q.relPath}
      </div>

      <div className="answer-card" data-testid={`answer-card-${q.id}`}>
        <div className="answer-head">
          <StatusBadge qid={q.id} status={q.status} />
          <span className="answer-meta" data-testid={`answer-meta-${q.id}`}>
            {q.status === 'running'
              ? `${engineName || 'Agent'} 正在生成…`
              : q.status === 'done'
                ? `${engineName}${durationText ? ` · 用时 ${durationText}` : ''}`
                : q.status === 'queued'
                  ? '未发送 · 等待加入发送队列'
                  : ''}
          </span>
          {q.status === 'running' && (
            <button
              type="button"
              className="mini-btn danger"
              data-testid={`answer-cancel-${q.id}`}
              onClick={() => void cancelOne(q.id)}
            >
              取消
            </button>
          )}
        </div>

        {showAnswer && (
          <div
            className={`answer-text ans-body${q.status === 'running' ? ' streaming' : ''}`}
            data-testid={`answer-text-${q.id}`}
            dangerouslySetInnerHTML={{ __html: answerMarkdownToHtml(text) }}
            onClick={(e) => {
              const t = e.target as HTMLElement;
              if (t && typeof t.closest === 'function') {
                const link = t.closest('a[data-xb-link]');
                if (link) {
                  e.preventDefault();
                  const url = link.getAttribute('data-xb-link') || '';
                  if (/^https?:\/\//i.test(url)) void api.shell.openExternal(url).catch(() => {});
                }
              }
            }}
          />
        )}

        {(q.status === 'error' || q.status === 'cancelled') && (
          <div className="answer-error" data-testid={`answer-error-${q.id}`}>
            <div className="err-msg">{q.error?.message || (q.status === 'cancelled' ? '已取消' : '调用失败')}</div>
            <div className="err-actions">
              <button
                type="button"
                className="mini-btn primary"
                data-testid={`answer-retry-${q.id}`}
                onClick={() => void retryQuestion(q.id)}
              >
                重试
              </button>
              {q.error?.detail && (
                <button
                  type="button"
                  className="mini-btn"
                  data-testid={`answer-detail-toggle-${q.id}`}
                  onClick={() => setShowDetail((v) => !v)}
                >
                  {showDetail ? '收起详情' : '展开详情'}
                </button>
              )}
            </div>
            {q.error?.detail && showDetail && (
              <pre className="err-detail" data-testid={`answer-error-detail-${q.id}`}>
                {q.error.detail}
              </pre>
            )}
          </div>
        )}

        {q.status === 'done' && q.answer && <AnswerActions q={q} />}
      </div>
    </div>
  );
}

function QueueTab(): JSX.Element {
  const questions = useAppStore((s) => s.questions);
  const engines = useAppStore((s) => s.engines);
  const settings = useAppStore((s) => s.settings);
  const sendAll = useAppStore((s) => s.sendAll);
  const cancelAll = useAppStore((s) => s.cancelAll);
  const openSettings = useUiStore((s) => s.openSettings);
  const focusId = useUiStore((s) => s.focusQuestionId);

  const sorted = useMemo(() => [...questions].sort((a, b) => a.seq - b.seq), [questions]);
  const queuedCount = questions.filter((q) => q.status === 'queued').length;
  const running = questions.some((q) => q.status === 'running');
  const hasReady = !!engines.find((e) => e.id === settings?.activeEngineId && e.availability === 'ready');

  useEffect(() => {
    if (!focusId) return;
    const el = document.querySelector(`[data-testid="queue-item-${focusId}"]`);
    if (el && typeof el.scrollIntoView === 'function') el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    const t = window.setTimeout(() => useUiStore.getState().setFocusQuestion(null), 2000);
    return () => window.clearTimeout(t);
  }, [focusId]);

  return (
    <div className="queue-tab" data-testid="queue-tab">
      <div className="rp-toolbar">
        <span className="rp-count" data-testid="queue-count">
          共 {questions.length} 条 · 待发送 {queuedCount}
        </span>
        <button
          type="button"
          className="primary-btn"
          data-testid="queue-send-all"
          disabled={!hasReady || queuedCount === 0 || running}
          title={
            !hasReady
              ? NO_ENGINE_HINT
              : queuedCount === 0
                ? '队列中没有待发送的问题'
                : running
                  ? '正在发送中'
                  : '按顺序逐条发送队列中的问题'
          }
          onClick={() => void sendAll()}
        >
          全部发送
        </button>
        {running && (
          <button
            type="button"
            className="danger-btn"
            data-testid="queue-stop-all"
            title="停止当前生成，其余条目回到待发送"
            onClick={() => void cancelAll()}
          >
            停止
          </button>
        )}
      </div>

      {!hasReady && (
        <div className="engine-hint" data-testid="no-engine-hint">
          <span>{NO_ENGINE_HINT}</span>
          <button
            type="button"
            className="link-btn"
            data-testid="open-settings-from-hint"
            onClick={() => openSettings('agent')}
          >
            打开设置
          </button>
        </div>
      )}

      {sorted.length === 0 ? (
        <div className="rp-empty" data-testid="queue-empty">
          暂无提问。选中正文文字即可提问，也可以按住 Ctrl+Enter 快速加入队列。
        </div>
      ) : (
        <div className="queue-list" data-testid="queue-list">
          {sorted.map((q, i) => (
            <QuestionCard key={q.id} q={q} index={i + 1} />
          ))}
        </div>
      )}
    </div>
  );
}

function AnnotationCardItem({ ann }: { ann: Annotation }): JSX.Element {
  const removeAnnotation = useAppStore((s) => s.removeAnnotation);
  const requestLocate = useUiStore((s) => s.requestLocate);
  const toast = useUiStore((s) => s.toast);
  const focusAnnotationId = useUiStore((s) => s.focusAnnotationId);
  const [flash, setFlash] = useState(false);
  const stale = !!ann.stale;

  // 点击原文批注标记 / toast「查看」后：滚动到卡片并短暂高亮
  useEffect(() => {
    if (focusAnnotationId !== ann.id) return undefined;
    setFlash(true);
    const scrollT = window.setTimeout(() => {
      const el = document.querySelector(
        `[data-testid="annotation-card-${ann.id}"], [data-testid="annotation-stale-${ann.id}"]`,
      );
      if (el && typeof el.scrollIntoView === 'function') el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }, 80);
    const clearT = window.setTimeout(() => setFlash(false), 1800);
    return () => {
      window.clearTimeout(scrollT);
      window.clearTimeout(clearT);
    };
  }, [focusAnnotationId, ann.id]);

  const cardTestId = stale ? `annotation-stale-${ann.id}` : `annotation-card-${ann.id}`;
  return (
    <div
      className={`annotation-card${stale ? ' stale' : ''}${flash ? ' flash' : ''}`}
      data-testid={cardTestId}
      data-ann-id={ann.id}
      role="button"
      tabIndex={0}
      title={stale ? '锚点已失效：无法精确定位到原句' : '点击定位回原文'}
      onClick={() => {
        if (!stale) requestLocate(ann.id);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && !stale) requestLocate(ann.id);
      }}
    >
      <div className="ac-head">
        <span className="ac-num">[{ann.number}]</span>
        {stale && <span className="tag-stale">锚点已失效</span>}
        <span className="ac-spacer" />
        <button
          type="button"
          className="mini-btn"
          data-testid={stale ? `annotation-stale-copy-${ann.id}` : `annotation-card-copy-${ann.id}`}
          onClick={(e) => {
            e.stopPropagation();
            void api.clipboard
              .writeText(cleanCopyText(ann.snapshot.answerText))
              .then(() => toast('success', '已复制'))
              .catch(() => toast('error', '复制失败'));
          }}
        >
          复制
        </button>
        <button
          type="button"
          className="mini-btn danger"
          data-testid={stale ? `annotation-stale-remove-${ann.id}` : `annotation-card-remove-${ann.id}`}
          onClick={(e) => {
            e.stopPropagation();
            void removeAnnotation(ann.id);
          }}
        >
          移除
        </button>
      </div>
      <div className="ac-quote">「{excerpt(ann.snapshot.quote, 80)}」</div>
      <div className="ac-question">{ann.snapshot.question}</div>
      <div
        className="ac-answer ans-body"
        dangerouslySetInnerHTML={{ __html: answerMarkdownToHtml(ann.snapshot.answerText) }}
      />
      <div className="ac-time">{new Date(ann.createdAt).toLocaleString('zh-CN', { hour12: false })}</div>
    </div>
  );
}

function AnnotationTab(): JSX.Element {
  const currentDoc = useAppStore((s) => s.currentDoc);
  const annotationsAll = useAppStore((s) => s.annotations);
  const focusAnnotationId = useUiStore((s) => s.focusAnnotationId);
  const current = useMemo(
    () => annotationsAll.filter((a) => a.docKey === currentDoc?.docKey),
    [annotationsAll, currentDoc?.docKey],
  );
  const cards = current.filter((a) => a.form === 'margin' && !a.stale).sort((a, b) => a.createdAt - b.createdAt);
  const staleList = current.filter((a) => a.stale).sort((a, b) => a.createdAt - b.createdAt);

  useEffect(() => {
    if (!focusAnnotationId) return undefined;
    const t = window.setTimeout(() => {
      if (useUiStore.getState().focusAnnotationId === focusAnnotationId) useUiStore.getState().setFocusAnnotation(null);
    }, 2200);
    return () => window.clearTimeout(t);
  }, [focusAnnotationId]);

  if (!currentDoc) {
    return (
      <div className="rp-empty" data-testid="annotation-empty">
        打开一篇文档后，可在「批注」页查看侧边批注。
      </div>
    );
  }
  if (cards.length === 0 && staleList.length === 0) {
    return (
      <div className="rp-empty" data-testid="annotation-empty">
        暂无批注。回答卡片上点「添加到…」即可留在这篇文章里。
      </div>
    );
  }
  return (
    <div className="annotation-tab" data-testid="annotation-tab">
      {cards.length > 0 && (
        <div className="annotation-list">
          {cards.map((a) => (
            <AnnotationCardItem key={a.id} ann={a} />
          ))}
        </div>
      )}
      {staleList.length > 0 && (
        <div className="annotation-stale-group" data-testid="annotation-stale-group">
          <div className="stale-title">锚点已失效</div>
          <div className="stale-hint">原文可能已修改，这些备注无法精确定位到原句；内容仍可在此查看。</div>
          {staleList.map((a) => (
            <AnnotationCardItem key={a.id} ann={a} />
          ))}
        </div>
      )}
    </div>
  );
}

export function RightPanel(): JSX.Element {
  const tab = useUiStore((s) => s.rightTab);
  const setTab = useUiStore((s) => s.setRightTab);
  const questions = useAppStore((s) => s.questions);
  const annotations = useAppStore((s) => s.annotations);
  const currentDoc = useAppStore((s) => s.currentDoc);
  const queuedCount = questions.filter((q) => q.status === 'queued').length;
  const marginCount = annotations.filter(
    (a) => a.docKey === currentDoc?.docKey && a.form === 'margin' && !a.stale,
  ).length;

  return (
    <aside className="right-panel" data-testid="right-panel">
      <div className="rp-tabs" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'queue'}
          className={`rp-tab${tab === 'queue' ? ' active' : ''}`}
          data-testid="tab-queue"
          onClick={() => setTab('queue')}
        >
          提问队列
          <span className="tab-count">{queuedCount}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'annotation'}
          className={`rp-tab${tab === 'annotation' ? ' active' : ''}`}
          data-testid="tab-annotation"
          onClick={() => setTab('annotation')}
        >
          批注
          <span className="tab-count">{marginCount}</span>
        </button>
      </div>
      <div className="rp-body">{tab === 'queue' ? <QueueTab /> : <AnnotationTab />}</div>
    </aside>
  );
}
