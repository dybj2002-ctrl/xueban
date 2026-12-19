// 设置弹窗：Agent 引擎 / 自定义命令 / 阅读 / 数据与隐私
import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import type { ClearScope, EngineConfigCustom, EngineStatus, Settings } from '@shared/types';
import { PRIVACY_TEXT, TIMEOUT_MAX, TIMEOUT_MIN } from '@shared/constants';
import { api, cleanErrorMessage } from '../../api/bridge';
import { useAppStore } from '../../store/appStore';
import { useUiStore, type SettingsTab } from '../../store/uiStore';

function engineStatusText(s: EngineStatus | undefined): string {
  if (!s) return '检测中…';
  switch (s.availability) {
    case 'ready':
      return `可用${s.version ? ` · v${s.version}` : ''}`;
    case 'not-installed':
      return '未安装';
    case 'not-logged-in':
      return `已安装${s.version ? ` v${s.version}` : ''} · 未登录`;
    default:
      return `检测失败：${s.message ?? '未知原因'}`;
  }
}

function statusClass(s: EngineStatus | undefined): string {
  if (!s) return 'pending';
  if (s.availability === 'ready') return 'ok';
  return 'bad';
}

const TABS: Array<{ id: SettingsTab; label: string }> = [
  { id: 'agent', label: 'Agent 引擎' },
  { id: 'custom', label: '自定义命令' },
  { id: 'reading', label: '阅读' },
  { id: 'data', label: '数据与隐私' },
];

export function SettingsModal(): JSX.Element | null {
  const open = useUiStore((s) => s.settingsOpen);
  const tab = useUiStore((s) => s.settingsTab);
  const close = useUiStore((s) => s.closeSettings);
  const askConfirm = useUiStore((s) => s.askConfirm);
  const toast = useUiStore((s) => s.toast);

  const settings = useAppStore((s) => s.settings);
  const engines = useAppStore((s) => s.engines);
  const dataDir = useAppStore((s) => s.dataDir);
  const appVersion = useAppStore((s) => s.appVersion);
  const updateSettings = useAppStore((s) => s.updateSettings);
  const detectEngines = useAppStore((s) => s.detectEngines);
  const clearData = useAppStore((s) => s.clearData);

  const activeId = settings?.activeEngineId ?? 'claude';
  const [modelInput, setModelInput] = useState('');
  const [extraInput, setExtraInput] = useState('');
  const [timeoutInput, setTimeoutInput] = useState('');
  const [workdirInput, setWorkdirInput] = useState('');
  const [customTemplate, setCustomTemplate] = useState('');
  const [customExtra, setCustomExtra] = useState('');
  const [passVia, setPassVia] = useState<'stdin' | 'arg'>('stdin');
  const [testOutput, setTestOutput] = useState('');
  const [testing, setTesting] = useState(false);
  const [detecting, setDetecting] = useState(false);
  const [maxWidthInput, setMaxWidthInput] = useState('');
  const [fontInput, setFontInput] = useState<number>(3);
  const [themeInput, setThemeInput] = useState<Settings['theme']>('light');

  useEffect(() => {
    if (!settings) return;
    const a = settings.activeEngineId;
    setModelInput(a === 'claude' ? settings.engines.claude.model : a === 'codex' ? settings.engines.codex.model : '');
    setExtraInput(a === 'claude' ? settings.engines.claude.extraArgs : a === 'codex' ? settings.engines.codex.extraArgs : '');
    setTimeoutInput(String(settings.timeoutSec));
    setWorkdirInput(settings.workDir ?? '');
    setCustomTemplate(settings.engines.custom.commandTemplate);
    setCustomExtra(settings.engines.custom.extraArgs);
    setPassVia(settings.engines.custom.passPromptVia);
    setMaxWidthInput(String(settings.maxLineWidth));
    setFontInput(settings.fontScaleLevel);
    setThemeInput(settings.theme);
  }, [open, activeId, settings]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') close();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, close]);

  if (!open || !settings) return null;

  const setTab = (t: SettingsTab): void => useUiStore.setState({ settingsTab: t });

  const commitModel = (): void => {
    const v = modelInput.trim();
    if (activeId === 'claude') {
      if (settings.engines.claude.model === v) return;
      void updateSettings({ engines: { ...settings.engines, claude: { ...settings.engines.claude, model: v } } });
    } else if (activeId === 'codex') {
      if (settings.engines.codex.model === v) return;
      void updateSettings({ engines: { ...settings.engines, codex: { ...settings.engines.codex, model: v } } });
    }
  };

  const commitExtra = (): void => {
    const v = extraInput.trim();
    if (activeId === 'claude') {
      if (settings.engines.claude.extraArgs === v) return;
      void updateSettings({ engines: { ...settings.engines, claude: { ...settings.engines.claude, extraArgs: v } } });
    } else if (activeId === 'codex') {
      if (settings.engines.codex.extraArgs === v) return;
      void updateSettings({ engines: { ...settings.engines, codex: { ...settings.engines.codex, extraArgs: v } } });
    }
  };

  const commitTimeout = (): void => {
    const n = Number(timeoutInput);
    if (!Number.isFinite(n)) {
      toast('warn', `超时时间需要是 ${TIMEOUT_MIN}–${TIMEOUT_MAX} 之间的数字`);
      setTimeoutInput(String(settings.timeoutSec));
      return;
    }
    const clamped = Math.min(TIMEOUT_MAX, Math.max(TIMEOUT_MIN, Math.round(n)));
    if (clamped !== n) toast('info', `超时时间已调整为 ${clamped} 秒（允许范围 ${TIMEOUT_MIN}–${TIMEOUT_MAX}）`);
    if (clamped === settings.timeoutSec) {
      setTimeoutInput(String(clamped));
      return;
    }
    void updateSettings({ timeoutSec: clamped });
  };

  const commitWorkdir = (): void => {
    const v = workdirInput.trim();
    const next = v ? v : null;
    if (next === (settings.workDir ?? null)) return;
    void updateSettings({ workDir: next });
  };

  const commitCustom = (patch: Partial<EngineConfigCustom>): void => {
    void updateSettings({ engines: { ...settings.engines, custom: { ...settings.engines.custom, ...patch } } });
  };

  const commitMaxWidth = (): void => {
    const n = Number(maxWidthInput);
    if (!Number.isFinite(n)) {
      toast('warn', '正文最大宽度需要是数字（480–1200）');
      setMaxWidthInput(String(settings.maxLineWidth));
      return;
    }
    void updateSettings({ maxLineWidth: Math.round(n) });
  };

  const runTest = async (): Promise<void> => {
    setTesting(true);
    setTestOutput('试运行中…');
    try {
      const res = await api.agent.testCustom({
        commandTemplate: customTemplate,
        passPromptVia: passVia,
        extraArgs: customExtra,
      });
      if (res.ok) {
        setTestOutput(`输出：${res.output.slice(0, 200)}`);
      } else {
        const lines = [`失败：${res.error?.message ?? '未知错误'}`];
        if (res.output) lines.push(`部分输出：${res.output.slice(0, 200)}`);
        if (res.error?.detail) lines.push(`详情：${res.error.detail.slice(0, 300)}`);
        setTestOutput(lines.join('\n'));
      }
    } catch (e) {
      setTestOutput(`失败：${cleanErrorMessage(e)}`);
    } finally {
      setTesting(false);
    }
  };

  const refreshDetect = async (): Promise<void> => {
    setDetecting(true);
    try {
      await detectEngines(true);
    } finally {
      setDetecting(false);
    }
  };

  const confirmClear = (scope: ClearScope, title: string, message: string): void => {
    askConfirm({
      title,
      message,
      confirmLabel: '确认清除',
      onConfirm: () => {
        void clearData(scope);
      },
    });
  };

  const statusOf = (id: string): EngineStatus | undefined => engines.find((e) => e.id === id);

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <div className="settings-modal" data-testid="settings-modal" role="dialog" aria-label="设置">
        <div className="settings-head">
          <h2>设置</h2>
          <button type="button" className="icon-btn" data-testid="settings-close" title="关闭设置" onClick={close}>
            <X size={17} />
          </button>
        </div>
        <div className="settings-tabs" role="tablist">
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={tab === t.id}
              className={`settings-tab${tab === t.id ? ' active' : ''}`}
              data-testid={`settings-tab-${t.id}`}
              onClick={() => setTab(t.id)}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="settings-body">
          {tab === 'agent' && (
            <div className="settings-section">
              <div className="field-group">
                <div className="field-label">当前引擎（单选）</div>
                <div className="radio-row">
                  {(
                    [
                      { id: 'claude', label: 'Claude Code' },
                      { id: 'codex', label: 'Codex' },
                      { id: 'custom', label: '自定义命令' },
                    ] as const
                  ).map((opt) => (
                    <label key={opt.id} className={`radio-chip${activeId === opt.id ? ' active' : ''}`}>
                      <input
                        type="radio"
                        name="active-engine"
                        data-testid={`engine-option-${opt.id}`}
                        checked={activeId === opt.id}
                        onChange={() => void updateSettings({ activeEngineId: opt.id })}
                      />
                      <span>{opt.label}</span>
                    </label>
                  ))}
                </div>
              </div>

              <div className="field-group">
                <div className="field-label-row">
                  <span className="field-label">引擎检测状态</span>
                  <button
                    type="button"
                    className="mini-btn"
                    data-testid="engine-detect-refresh"
                    disabled={detecting}
                    onClick={() => void refreshDetect()}
                  >
                    {detecting ? '检测中…' : '重新检测'}
                  </button>
                </div>
                <div className="status-list">
                  <div className="status-row">
                    <span className="status-name">Claude Code</span>
                    <span
                      className={`status-val ${statusClass(statusOf('claude'))}`}
                      data-testid="engine-status-claude"
                      title={statusOf('claude')?.message ?? ''}
                    >
                      {engineStatusText(statusOf('claude'))}
                    </span>
                  </div>
                  <div className="status-row">
                    <span className="status-name">Codex</span>
                    <span
                      className={`status-val ${statusClass(statusOf('codex'))}`}
                      data-testid="engine-status-codex"
                      title={statusOf('codex')?.message ?? ''}
                    >
                      {engineStatusText(statusOf('codex'))}
                    </span>
                  </div>
                  <div className="status-row">
                    <span className="status-name">自定义命令</span>
                    <span
                      className={`status-val ${statusClass(statusOf('custom'))}`}
                      data-testid="engine-status-custom"
                      title={statusOf('custom')?.message ?? ''}
                    >
                      {engineStatusText(statusOf('custom'))}
                    </span>
                  </div>
                </div>
              </div>

              <div className="field-group">
                <label className="field-label" htmlFor="engine-model-input">
                  模型（可选，留空使用 CLI 默认模型）
                </label>
                <input
                  id="engine-model-input"
                  type="text"
                  className="text-input"
                  data-testid="engine-model-input"
                  placeholder={activeId === 'custom' ? '自定义命令无需填写模型' : '例如 claude-sonnet-4-5 / gpt-5'}
                  value={modelInput}
                  disabled={activeId === 'custom'}
                  onChange={(e) => setModelInput(e.target.value)}
                  onBlur={commitModel}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                  }}
                />
              </div>

              <div className="field-group">
                <label className="field-label" htmlFor="engine-extraargs-input">
                  附加参数（可选，按空格拆分为参数）
                </label>
                <input
                  id="engine-extraargs-input"
                  type="text"
                  className="text-input"
                  data-testid="engine-extraargs-input"
                  placeholder="例如 --max-turns 1"
                  value={extraInput}
                  disabled={activeId === 'custom'}
                  onChange={(e) => setExtraInput(e.target.value)}
                  onBlur={commitExtra}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                  }}
                />
              </div>

              <div className="field-grid">
                <div className="field-group">
                  <label className="field-label" htmlFor="timeout-input">
                    单次超时（秒，{TIMEOUT_MIN}–{TIMEOUT_MAX}）
                  </label>
                  <input
                    id="timeout-input"
                    type="number"
                    min={TIMEOUT_MIN}
                    max={TIMEOUT_MAX}
                    className="text-input"
                    data-testid="timeout-input"
                    value={timeoutInput}
                    onChange={(e) => setTimeoutInput(e.target.value)}
                    onBlur={commitTimeout}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                    }}
                  />
                </div>
                <div className="field-group">
                  <label className="field-label" htmlFor="workdir-input">
                    工作目录（留空 = 应用数据目录）
                  </label>
                  <input
                    id="workdir-input"
                    type="text"
                    className="text-input"
                    data-testid="workdir-input"
                    placeholder={dataDir}
                    value={workdirInput}
                    onChange={(e) => setWorkdirInput(e.target.value)}
                    onBlur={commitWorkdir}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                    }}
                  />
                </div>
                <div className="field-group">
                  <label className="field-label" htmlFor="engine-concurrency-input">
                    并发数（P0 固定为 1，不可调）
                  </label>
                  <input
                    id="engine-concurrency-input"
                    type="number"
                    className="text-input"
                    data-testid="engine-concurrency-input"
                    value={1}
                    disabled
                    readOnly
                  />
                </div>
              </div>

              <div className="field-hint">
                提示：调用本机 Agent 时只发送「原文摘录 + 你的问题」，不会发送整篇文档；prompt 通过 stdin 或参数数组传递，不经过 shell。
              </div>
            </div>
          )}

          {tab === 'custom' && (
            <div className="settings-section">
              <div className="field-group">
                <label className="field-label" htmlFor="custom-template-input">
                  命令模板（不含 shell 管道/重定向）
                </label>
                <input
                  id="custom-template-input"
                  type="text"
                  className="text-input mono"
                  data-testid="custom-template-input"
                  placeholder="例如 node tools/mock-agent.mjs --delay 400 --chunks 3"
                  value={customTemplate}
                  onChange={(e) => setCustomTemplate(e.target.value)}
                  onBlur={() => {
                    if (customTemplate !== settings.engines.custom.commandTemplate) {
                      commitCustom({ commandTemplate: customTemplate });
                    }
                  }}
                />
                <div className="field-hint">
                  示例（离线 mock）：node tools/mock-agent.mjs --delay 400 --chunks 3；也可用 <code>{'{prompt}'}</code> 作为参数占位符。
                </div>
              </div>

              <div className="field-group">
                <label className="checkbox-row">
                  <input
                    type="checkbox"
                    data-testid="custom-stdin-toggle"
                    checked={passVia === 'stdin'}
                    onChange={(e) => {
                      const next = e.target.checked ? 'stdin' : 'arg';
                      setPassVia(next);
                      commitCustom({ passPromptVia: next });
                    }}
                  />
                  <span>通过 stdin 传递问题（取消勾选则用参数方式传递；模板含 {'{prompt}'} 时自动使用参数占位）</span>
                </label>
              </div>

              <div className="field-group">
                <label className="field-label" htmlFor="custom-extraargs-input">
                  附加参数（可选）
                </label>
                <input
                  id="custom-extraargs-input"
                  type="text"
                  className="text-input mono"
                  data-testid="custom-extraargs-input"
                  placeholder="例如 --verbose"
                  value={customExtra}
                  onChange={(e) => setCustomExtra(e.target.value)}
                  onBlur={() => {
                    if (customExtra !== settings.engines.custom.extraArgs) commitCustom({ extraArgs: customExtra });
                  }}
                />
              </div>

              <div className="field-group">
                <button
                  type="button"
                  className="primary-btn"
                  data-testid="custom-test-run"
                  disabled={testing}
                  onClick={() => void runTest()}
                >
                  {testing ? '试运行中…' : '试运行一句'}
                </button>
                <pre className="test-output" data-testid="custom-test-output">
                  {testOutput || '点击「试运行一句」用固定问题测试当前自定义命令（不会写入队列与数据）。'}
                </pre>
              </div>
            </div>
          )}

          {tab === 'reading' && (
            <div className="settings-section">
              <div className="field-grid">
                <div className="field-group">
                  <label className="field-label" htmlFor="font-scale-select">
                    正文字号档位
                  </label>
                  <select
                    id="font-scale-select"
                    className="select-input"
                    data-testid="font-scale-select"
                    value={fontInput}
                    onChange={(e) => {
                      const v = Number(e.target.value) as 1 | 2 | 3 | 4 | 5;
                      setFontInput(v);
                      void updateSettings({ fontScaleLevel: v });
                    }}
                  >
                    <option value={1}>1 档 · 最小</option>
                    <option value={2}>2 档 · 较小</option>
                    <option value={3}>3 档 · 标准</option>
                    <option value={4}>4 档 · 较大</option>
                    <option value={5}>5 档 · 最大</option>
                  </select>
                </div>
                <div className="field-group">
                  <label className="field-label" htmlFor="theme-select">
                    主题
                  </label>
                  <select
                    id="theme-select"
                    className="select-input"
                    data-testid="theme-select"
                    value={themeInput}
                    onChange={(e) => {
                      const v = e.target.value as Settings['theme'];
                      setThemeInput(v);
                      void updateSettings({ theme: v });
                    }}
                  >
                    <option value="light">浅色（暖纸）</option>
                    <option value="dark">深色</option>
                    <option value="system">跟随系统</option>
                  </select>
                </div>
              </div>
              <div className="field-group">
                <label className="field-label" htmlFor="maxwidth-input">
                  正文最大宽度（480–1200，默认 780）
                </label>
                <input
                  id="maxwidth-input"
                  type="number"
                  min={480}
                  max={1200}
                  className="text-input"
                  data-testid="maxwidth-input"
                  value={maxWidthInput}
                  onChange={(e) => setMaxWidthInput(e.target.value)}
                  onBlur={commitMaxWidth}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                  }}
                />
              </div>
              <div className="field-group">
                <label className="checkbox-row">
                  <input
                    type="checkbox"
                    data-testid="recent-enabled-toggle"
                    checked={settings.recentEnabled}
                    onChange={(e) => void updateSettings({ recentEnabled: e.target.checked })}
                  />
                  <span>在左栏显示「最近打开」记录（最多 10 条）</span>
                </label>
              </div>
            </div>
          )}

          {tab === 'data' && (
            <div className="settings-section">
              <div className="field-group">
                <div className="field-label">数据保存位置</div>
                <code className="code-block" data-testid="data-dir-label">
                  {dataDir}
                </code>
                <div className="field-hint">
                  批注、提问队列、回答、阅读位置与设置全部保存在应用数据目录的 JSON 文件中；你的资料库目录只读，不会被写入任何文件。
                </div>
              </div>

              <div className="field-group">
                <div className="field-label">清除数据（不可恢复）</div>
                <div className="btn-row">
                  <button
                    type="button"
                    className="ghost-btn danger"
                    data-testid="data-clear-annotations"
                    onClick={() =>
                      confirmClear(
                        'annotations',
                        '清除全部批注？',
                        '将删除所有文档上的脚注、文末参考与侧边批注，且不可恢复。原文件不受影响，提问队列与回答保留。',
                      )
                    }
                  >
                    清除全部批注
                  </button>
                  <button
                    type="button"
                    className="ghost-btn danger"
                    data-testid="data-clear-queue"
                    onClick={() =>
                      confirmClear(
                        'queue',
                        '清空提问队列？',
                        '将删除所有提问与已有回答（含未发送条目），且不可恢复。已写入原文的批注（快照）仍会保留。',
                      )
                    }
                  >
                    清空提问队列
                  </button>
                  <button
                    type="button"
                    className="ghost-btn danger"
                    data-testid="data-clear-all"
                    onClick={() =>
                      confirmClear(
                        'all',
                        '清空全部数据？',
                        '将删除全部批注、提问队列、回答、阅读记录与资料库列表（保留引擎等设置），且不可恢复。你的原始 HTML/MD 文件不会被删除。',
                      )
                    }
                  >
                    清空全部数据
                  </button>
                </div>
              </div>

              <div className="field-group">
                <div className="field-label">隐私说明</div>
                <div className="privacy-box">
                  <p data-testid="privacy-text">{PRIVACY_TEXT}</p>
                  <p>
                    应用自身不发起任何网络请求、不埋点、不收集数据；只有在你主动点击发送时，才会通过本机已安装的 Agent CLI
                    把「原文摘录 + 问题」交给所选引擎处理。
                  </p>
                </div>
              </div>

              <div className="field-group">
                <div className="field-label">版本</div>
                <span className="version-label" data-testid="app-version">
                  学伴 v{appVersion}
                </span>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
