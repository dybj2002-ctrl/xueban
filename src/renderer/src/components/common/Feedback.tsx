// 二次确认对话框 + Toast 列表
import { useUiStore } from '../../store/uiStore';

export function ConfirmDialog(): JSX.Element | null {
  const confirm = useUiStore((s) => s.confirm);
  const closeConfirm = useUiStore((s) => s.closeConfirm);
  if (!confirm) return null;
  return (
    <div
      className="modal-backdrop confirm-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) closeConfirm();
      }}
    >
      <div className="confirm-dialog" data-testid="confirm-dialog" role="alertdialog" aria-label={confirm.title}>
        <h3>{confirm.title}</h3>
        <p>{confirm.message}</p>
        <div className="confirm-actions">
          <button type="button" className="ghost-btn" data-testid="confirm-cancel" onClick={closeConfirm}>
            取消
          </button>
          <button
            type="button"
            className="danger-btn"
            data-testid="confirm-ok"
            onClick={() => {
              const fn = confirm.onConfirm;
              closeConfirm();
              fn();
            }}
          >
            {confirm.confirmLabel ?? '确认'}
          </button>
        </div>
      </div>
    </div>
  );
}

export function Toasts(): JSX.Element {
  const toasts = useUiStore((s) => s.toasts);
  const dismissToast = useUiStore((s) => s.dismissToast);
  return (
    <div className="toasts" data-testid="toasts" aria-live="polite">
      {toasts.map((t) => (
        <div
          key={t.id}
          className={`toast toast-${t.level}${t.action ? ' has-action' : ''}`}
          data-testid="toast"
          data-level={t.level}
          title="点击关闭"
          onClick={() => dismissToast(t.id)}
        >
          <span className="toast-msg">{t.message}</span>
          {t.action && (
            <button
              type="button"
              className="toast-action"
              data-testid="toast-action"
              onClick={(e) => {
                e.stopPropagation();
                const fn = t.action?.onClick;
                dismissToast(t.id);
                fn?.();
              }}
            >
              {t.action.label}
            </button>
          )}
        </div>
      ))}
    </div>
  );
}
