import type { Settings, EngineId } from './types';

export const APP_NAME = '学伴';
export const APP_VERSION = '0.1.0';
export const STATE_VERSION = 1;

export const MAX_FILES = 5000;
export const MAX_FILE_BYTES = 5 * 1024 * 1024;
export const SKIP_DIRS = ['node_modules', '.git'];
export const SUPPORTED_EXT: Record<string, 'html' | 'md'> = {
  html: 'html',
  htm: 'html',
  md: 'md',
  markdown: 'md',
};

export const FONT_SCALES: Record<1 | 2 | 3 | 4 | 5, number> = {
  1: 0.9,
  2: 1.0,
  3: 1.08,
  4: 1.18,
  5: 1.3,
};
export const FONT_SCALE_KEYS = [1, 2, 3, 4, 5] as const;

export const TIMEOUT_MIN = 15;
export const TIMEOUT_MAX = 600;
export const TIMEOUT_DEFAULT = 120;

export const RECENT_LIBRARY_MAX = 8;
export const RECENT_DOC_MAX = 10;

export const MAX_LINE_WIDTH_MIN = 480;
export const MAX_LINE_WIDTH_MAX = 1200;
export const MAX_LINE_WIDTH_DEFAULT = 780;

export const ENGINE_IDS: EngineId[] = ['claude', 'codex', 'custom'];
export const ENGINE_NAMES: Record<string, string> = {
  claude: 'Claude Code',
  codex: 'Codex',
  custom: '自定义命令',
};

export const ANNOTATION_FORM_LABELS: Record<string, string> = {
  footnote: '脚注',
  reference: '文末参考',
  margin: '侧边批注',
};

export const DEFAULT_SETTINGS: Settings = {
  activeEngineId: 'claude',
  engines: {
    claude: { model: '', extraArgs: '' },
    codex: { model: '', extraArgs: '' },
    custom: { commandTemplate: '', passPromptVia: 'stdin', extraArgs: '' },
  },
  timeoutSec: TIMEOUT_DEFAULT,
  workDir: null,
  concurrency: 1,
  fontScaleLevel: 3,
  theme: 'light',
  maxLineWidth: MAX_LINE_WIDTH_DEFAULT,
  privacyNoticeAck: false,
  recentEnabled: true,
  showLibraryPanel: true,
  showRightPanel: true,
};

export const PRIVACY_TEXT =
  '你的问题与所选原文摘录会被发送到你所选的本机 Agent，并由其背后的模型服务商处理；本应用不收集、不上传任何数据，不需要账号。';

export const NO_ENGINE_HINT =
  '未检测到可用的本机 Agent。请先安装 claude 或 codex，或在设置中使用自定义命令。';

// 子文档（iframe 内）CSP：禁止一切脚本/网络/嵌套，仅允许本地资料库资源
export const DOC_CSP = [
  "default-src 'none'",
  "img-src xueban-asset: data:",
  "style-src 'unsafe-inline' xueban-asset:",
  "font-src xueban-asset: data:",
  "script-src 'none'",
  "connect-src 'none'",
  "frame-src 'none'",
  "object-src 'none'",
  "media-src 'none'",
  "form-action 'none'",
  "base-uri xueban-asset:",
].join('; ');
