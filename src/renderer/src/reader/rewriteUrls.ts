// URL 重写规则（ARCHITECTURE §5.3）——纯函数
export type RewriteKind = 'keep' | 'proto' | 'drop';

export interface RewriteContext {
  libraryId: string;
  docDir: string; // 文档所在目录相对路径（根为 ''）
}

export interface RewriteResult {
  kind: RewriteKind;
  value?: string;
}

export function encodeRelPath(rel: string): string {
  return rel
    .split('/')
    .filter((s) => s.length > 0)
    .map((s) => encodeURIComponent(s))
    .join('/');
}

export function mapToAsset(libraryId: string, relFromRoot: string): string {
  const encoded = encodeRelPath(relFromRoot);
  return `xueban-asset://${libraryId}/${encoded}`;
}

/** 将文档内相对路径（基于 docDir）解析为相对资料库根的路径；越出根返回 null */
export function resolveRelFromRoot(docDir: string, href: string): string | null {
  const clean = href.split('#')[0].split('?')[0];
  let decoded: string;
  try {
    decoded = decodeURIComponent(clean);
  } catch {
    decoded = clean;
  }
  const parts = decoded.startsWith('/') ? [] : docDir ? docDir.split('/').filter(Boolean) : [];
  for (const seg of decoded.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') {
      if (parts.length === 0) return null;
      parts.pop();
    } else {
      parts.push(seg);
    }
  }
  return parts.join('/');
}

export function rewriteUrl(raw: string, ctx: RewriteContext): RewriteResult {
  if (typeof raw !== 'string') return { kind: 'drop' };
  const v = raw.trim();
  if (!v) return { kind: 'drop' };
  if (v.startsWith('#')) return { kind: 'keep', value: v };
  if (/^data:/i.test(v)) {
    // 仅允许 data:image/... 作为内联图；其他 data: 一律丢弃
    if (/^data:image\//i.test(v)) return { kind: 'keep', value: v };
    return { kind: 'drop' };
  }
  if (/^https?:\/\//i.test(v) || v.startsWith('//')) return { kind: 'proto', value: v };
  if (/^(javascript|vbscript|file|blob|about|chrome|filesystem):/i.test(v)) return { kind: 'drop' };
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(v)) return { kind: 'drop' }; // 其他协议全部丢弃
  if (/^[a-zA-Z]:[\\/]/.test(v) || v.startsWith('\\\\')) return { kind: 'drop' }; // Windows 盘符 / UNC
  if (v.startsWith('/')) {
    const rel = resolveRelFromRoot('', v);
    if (rel === null) return { kind: 'drop' };
    return { kind: 'proto', value: mapToAsset(ctx.libraryId, rel) };
  }
  // 相对路径：原样保留（由 <base href="xueban-asset://..."> 解析，越界由主进程 pathGuard 拒绝）
  return { kind: 'keep', value: v };
}
