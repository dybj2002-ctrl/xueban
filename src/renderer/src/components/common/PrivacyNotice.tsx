// 首次启动隐私一次性提示（关闭后记住已读）
import { PRIVACY_TEXT } from '@shared/constants';
import { useAppStore } from '../../store/appStore';

export function PrivacyNotice(): JSX.Element | null {
  const loaded = useAppStore((s) => s.loaded);
  const settings = useAppStore((s) => s.settings);
  const updateSettings = useAppStore((s) => s.updateSettings);
  if (!loaded || !settings || settings.privacyNoticeAck) return null;

  return (
    <div className="modal-backdrop">
      <div className="privacy-modal" data-testid="privacy-notice-modal" role="dialog" aria-label="隐私说明">
        <h2>使用前请了解</h2>
        <p className="privacy-lead">{PRIVACY_TEXT}</p>
        <ul className="privacy-list">
          <li>应用不内置账号、不上传数据、不埋点；除调用本机 Agent CLI 外不发起任何网络请求。</li>
          <li>你的 HTML / Markdown 原文件始终只读，批注与队列保存在应用自己的数据目录。</li>
          <li>发送问题时只发送「原文摘录 + 你的问题」，不会发送整篇文档。</li>
        </ul>
        <div className="privacy-actions">
          <button
            type="button"
            className="primary-btn"
            data-testid="privacy-ack"
            onClick={() => void updateSettings({ privacyNoticeAck: true })}
          >
            我知道了
          </button>
        </div>
      </div>
    </div>
  );
}
