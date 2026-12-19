import { create } from 'zustand';
import type { ToastPayload } from '@shared/types';

export interface ToastAction {
  label: string;
  onClick: () => void;
}

export interface ToastItem {
  id: number;
  level: ToastPayload['level'];
  message: string;
  action?: ToastAction;
}

export interface ToastOptions {
  action?: ToastAction;
  durationMs?: number;
}

export interface ConfirmState {
  title: string;
  message: string;
  confirmLabel?: string;
  onConfirm: () => void;
}

export type SettingsTab = 'agent' | 'custom' | 'reading' | 'data';

interface UiState {
  rightTab: 'queue' | 'annotation';
  settingsOpen: boolean;
  settingsTab: SettingsTab;
  toasts: ToastItem[];
  confirm: ConfirmState | null;
  locateRequest: { id: string; nonce: number } | null;
  focusQuestionId: string | null;
  focusAnnotationId: string | null;
  searchQuery: string;
  setRightTab(tab: 'queue' | 'annotation'): void;
  setSearchQuery(q: string): void;
  openSettings(tab?: SettingsTab): void;
  closeSettings(): void;
  toast(level: ToastPayload['level'], message: string, options?: ToastOptions): void;
  dismissToast(id: number): void;
  askConfirm(confirm: ConfirmState): void;
  closeConfirm(): void;
  requestLocate(id: string): void;
  setFocusQuestion(id: string | null): void;
  setFocusAnnotation(id: string | null): void;
}

let toastSeq = 1;
let locateNonce = 0;
/** 每个 toast 自己的自动关闭计时器（同文案复用 id 时重置；被挤出时清理） */
const toastTimers = new Map<number, number>();

/** 最多同时 3 条；默认停留约 2.2s（错误/带动作约 5s） */
const MAX_TOASTS = 3;
const TTL_DEFAULT = 2200;
const TTL_LONG = 5000;

export const useUiStore = create<UiState>((set, get) => ({
  rightTab: 'queue',
  settingsOpen: false,
  settingsTab: 'agent',
  toasts: [],
  confirm: null,
  locateRequest: null,
  focusQuestionId: null,
  focusAnnotationId: null,
  searchQuery: '',

  setRightTab(tab) {
    set({ rightTab: tab });
  },

  setSearchQuery(q) {
    set({ searchQuery: q });
  },

  openSettings(tab) {
    set({ settingsOpen: true, settingsTab: tab ?? get().settingsTab });
  },

  closeSettings() {
    set({ settingsOpen: false });
  },

  toast(level, message, options) {
    const action = options?.action;
    const ttl = options?.durationMs ?? (level === 'error' || action ? TTL_LONG : TTL_DEFAULT);
    // 同文案去重并重置计时（复用 id，更新 level/action，移到列表末尾）
    const existing = get().toasts.find((t) => t.message === message);
    const id = existing ? existing.id : toastSeq++;
    if (existing) {
      const prevTimer = toastTimers.get(id);
      if (prevTimer) window.clearTimeout(prevTimer);
      toastTimers.delete(id);
    }
    const item: ToastItem = { id, level, message, ...(action ? { action } : {}) };
    set((s) => {
      const rest = s.toasts.filter((t) => t.id !== id);
      const next = [...rest, item];
      while (next.length > MAX_TOASTS) {
        const dropped = next.shift();
        if (dropped) {
          const dt = toastTimers.get(dropped.id);
          if (dt) window.clearTimeout(dt);
          toastTimers.delete(dropped.id);
        }
      }
      return { toasts: next };
    });
    const timer = window.setTimeout(() => {
      toastTimers.delete(id);
      get().dismissToast(id);
    }, ttl);
    toastTimers.set(id, timer);
  },

  dismissToast(id) {
    const timer = toastTimers.get(id);
    if (timer) window.clearTimeout(timer);
    toastTimers.delete(id);
    set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
  },

  askConfirm(confirm) {
    set({ confirm });
  },

  closeConfirm() {
    set({ confirm: null });
  },

  requestLocate(id) {
    locateNonce += 1;
    set({ locateRequest: { id, nonce: locateNonce } });
  },

  setFocusQuestion(id) {
    set({ focusQuestionId: id });
  },

  setFocusAnnotation(id) {
    set({ focusAnnotationId: id });
  },
}));
