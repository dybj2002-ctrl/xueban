import type { XuebanApi } from '@shared/api';

function getApi(): XuebanApi {
  const api = (window as unknown as { xueban?: XuebanApi }).xueban;
  if (!api) {
    throw new Error('学伴桥接不可用：preload 未成功加载，请重启应用');
  }
  return api;
}

export const api: XuebanApi = getApi();

/** 从 Electron IPC 错误信息中提取可读中文摘要 */
export function cleanErrorMessage(e: unknown): string {
  const raw = e instanceof Error ? e.message : String(e ?? '未知错误');
  let msg = raw;
  const idx = msg.lastIndexOf('Error: ');
  if (idx >= 0) msg = msg.slice(idx + 'Error: '.length);
  msg = msg.replace(/^Error invoking remote method '[^']+':\s*/i, '');
  return msg.trim() || '操作失败';
}
