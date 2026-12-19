import type { Settings } from '../../shared/types';
import {
  ENGINE_IDS,
  FONT_SCALE_KEYS,
  MAX_LINE_WIDTH_MAX,
  MAX_LINE_WIDTH_MIN,
  TIMEOUT_MAX,
  TIMEOUT_MIN,
  TIMEOUT_DEFAULT,
} from '../../shared/constants';

function str(v: unknown, fallback = ''): string {
  return typeof v === 'string' ? v : fallback;
}

function bool(v: unknown, fallback: boolean): boolean {
  return typeof v === 'boolean' ? v : fallback;
}

function clampInt(v: unknown, min: number, max: number, fallback: number): number {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

/** 深浅合并 + 校验夹取（timeout 15–600；fontScale 1–5；行宽 480–1200；枚举校验） */
export function normalizeSettings(patch: Partial<Settings> | undefined | null, base: Settings): Settings {
  const p = patch && typeof patch === 'object' ? patch : {};
  const baseEngines = base.engines;
  const pEngines = (p.engines && typeof p.engines === 'object' ? p.engines : {}) as Partial<Settings['engines']>;
  const pClaude = (pEngines.claude && typeof pEngines.claude === 'object' ? pEngines.claude : {}) as Partial<
    Settings['engines']['claude']
  >;
  const pCodex = (pEngines.codex && typeof pEngines.codex === 'object' ? pEngines.codex : {}) as Partial<
    Settings['engines']['codex']
  >;
  const pCustom = (pEngines.custom && typeof pEngines.custom === 'object' ? pEngines.custom : {}) as Partial<
    Settings['engines']['custom']
  >;

  const activeEngineId =
    typeof p.activeEngineId === 'string' && ENGINE_IDS.includes(p.activeEngineId)
      ? p.activeEngineId
      : base.activeEngineId && ENGINE_IDS.includes(base.activeEngineId)
        ? base.activeEngineId
        : 'claude';

  const fontLevelRaw = clampInt(
    p.fontScaleLevel !== undefined ? p.fontScaleLevel : base.fontScaleLevel,
    1,
    5,
    3,
  ) as Settings['fontScaleLevel'];
  const fontScaleLevel = (FONT_SCALE_KEYS as readonly number[]).includes(fontLevelRaw)
    ? fontLevelRaw
    : 3;

  const themeRaw = p.theme !== undefined ? p.theme : base.theme;
  const theme: Settings['theme'] = themeRaw === 'dark' || themeRaw === 'system' || themeRaw === 'light' ? themeRaw : 'light';

  let workDir: string | null;
  if (p.workDir !== undefined) {
    workDir = typeof p.workDir === 'string' && p.workDir.trim() ? p.workDir.trim() : null;
  } else {
    workDir = base.workDir ?? null;
  }

  const passRaw = pCustom.passPromptVia !== undefined ? pCustom.passPromptVia : baseEngines.custom.passPromptVia;

  return {
    activeEngineId,
    engines: {
      claude: {
        model: str(pClaude.model, baseEngines.claude.model),
        extraArgs: str(pClaude.extraArgs, baseEngines.claude.extraArgs),
      },
      codex: {
        model: str(pCodex.model, baseEngines.codex.model),
        extraArgs: str(pCodex.extraArgs, baseEngines.codex.extraArgs),
      },
      custom: {
        commandTemplate: str(pCustom.commandTemplate, baseEngines.custom.commandTemplate),
        passPromptVia: passRaw === 'arg' ? 'arg' : 'stdin',
        extraArgs: str(pCustom.extraArgs, baseEngines.custom.extraArgs),
      },
    },
    timeoutSec: clampInt(p.timeoutSec !== undefined ? p.timeoutSec : base.timeoutSec, TIMEOUT_MIN, TIMEOUT_MAX, TIMEOUT_DEFAULT),
    workDir,
    concurrency: 1,
    fontScaleLevel,
    theme,
    maxLineWidth: clampInt(
      p.maxLineWidth !== undefined ? p.maxLineWidth : base.maxLineWidth,
      MAX_LINE_WIDTH_MIN,
      MAX_LINE_WIDTH_MAX,
      780,
    ),
    privacyNoticeAck: bool(p.privacyNoticeAck, base.privacyNoticeAck),
    recentEnabled: bool(p.recentEnabled, base.recentEnabled),
    showLibraryPanel: bool(p.showLibraryPanel, base.showLibraryPanel),
    showRightPanel: bool(p.showRightPanel, base.showRightPanel),
  };
}
