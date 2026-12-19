// 渲染层唯一事件订阅入口：main 推送 → 分派到 store
import { api } from './bridge';
import { useAppStore } from '../store/appStore';
import { useUiStore } from '../store/uiStore';

let wired = false;
let offs: Array<() => void> = [];

export function wireEvents(): () => void {
  if (wired) return () => {};
  wired = true;
  offs = [
    api.events.onStatePatch((p) => {
      useAppStore.getState().applyPatch(p);
    }),
    api.events.onAgentDelta((p) => {
      useAppStore.getState().onAgentDelta(p);
    }),
    api.events.onAgentStatus((p) => {
      useAppStore.getState().onAgentStatus(p);
    }),
    api.events.onToast((p) => {
      useUiStore.getState().toast(p.level, p.message);
    }),
    api.events.onScanProgress(() => {
      // 扫描进度：用于状态提示（P0 可选），当前静默
    }),
  ];
  return () => {
    for (const off of offs) off();
    offs = [];
    wired = false;
  };
}
