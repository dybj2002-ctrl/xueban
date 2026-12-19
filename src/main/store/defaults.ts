import type { SessionState, Settings } from '../../shared/types';
import { DEFAULT_SETTINGS } from '../../shared/constants';

export function defaultSettings(): Settings {
  return JSON.parse(JSON.stringify(DEFAULT_SETTINGS)) as Settings;
}

export function defaultSession(): SessionState {
  return { recentLibraryIds: [], lastLibraryId: null, lastDocRelPath: null };
}
