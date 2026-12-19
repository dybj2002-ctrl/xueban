// 主题解析与子文档主题 CSS 变量（主文档 tokens.css 与子文档共用同一套色板）

export type EffectiveTheme = 'light' | 'dark';

export function resolveEffectiveTheme(theme: 'light' | 'dark' | 'system', systemPrefersDark: boolean): EffectiveTheme {
  if (theme === 'system') return systemPrefersDark ? 'dark' : 'light';
  return theme;
}

const LIGHT = {
  paper: '#fbf7ef',
  paper2: '#fffdf8',
  ink: '#2b2620',
  inkMuted: '#7a6f60',
  line: '#e6dccb',
  accent: '#b4622d',
  accentSoft: '#f2dfd0',
  codeBg: '#f4efe4',
  tableHead: '#f0e7d8',
  hlNote: 'rgba(255, 214, 102, 0.42)',
  hlQueued: 'rgba(120, 170, 255, 0.30)',
  hlAnchor: 'rgba(120, 170, 255, 0.35)',
  hlFlash: 'rgba(255, 120, 120, 0.45)',
};

const DARK = {
  paper: '#1d1b18',
  paper2: '#25221e',
  ink: '#e9e2d6',
  inkMuted: '#a89d8c',
  line: '#3a352e',
  accent: '#e08a52',
  accentSoft: '#3b2c22',
  codeBg: '#171512',
  tableHead: '#2c2823',
  hlNote: 'rgba(255, 214, 102, 0.30)',
  hlQueued: 'rgba(120, 170, 255, 0.28)',
  hlAnchor: 'rgba(120, 170, 255, 0.34)',
  hlFlash: 'rgba(255, 120, 120, 0.40)',
};

export function paletteFor(effective: EffectiveTheme): typeof LIGHT {
  return effective === 'dark' ? DARK : LIGHT;
}

export function buildThemeVars(effective: EffectiveTheme): string {
  const p = paletteFor(effective);
  return [
    ':root{',
    `--xb-paper:${p.paper};`,
    `--xb-paper-2:${p.paper2};`,
    `--xb-ink:${p.ink};`,
    `--xb-ink-muted:${p.inkMuted};`,
    `--xb-line:${p.line};`,
    `--xb-accent:${p.accent};`,
    `--xb-accent-soft:${p.accentSoft};`,
    `--xb-code-bg:${p.codeBg};`,
    `--xb-table-head:${p.tableHead};`,
    `--xb-hl-note:${p.hlNote};`,
    `--xb-hl-queued:${p.hlQueued};`,
    `--xb-hl-anchor:${p.hlAnchor};`,
    `--xb-hl-flash:${p.hlFlash};`,
    '--xb-font-read:"Noto Serif SC","Source Han Serif SC",Georgia,"Songti SC",serif;',
    '--xb-font-mono:"JetBrains Mono",Consolas,"Courier New",monospace;',
    `color-scheme:${effective};`,
    '}',
  ].join('');
}
