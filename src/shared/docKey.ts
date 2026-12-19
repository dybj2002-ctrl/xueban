// docKey 规则：只由「资料库根路径（归一化小写） + 相对路径」决定，与 library.id 无关。
// 本文件保持零 Node 依赖（渲染层也可 import），哈希函数由调用方注入。

export type HashHex = (input: string) => string;

/** 归一化根路径：反斜杠→斜杠、去尾斜杠、小写（Windows 大小写不敏感）。 */
export function normalizeRoot(p: string): string {
  return p.replace(/\\/g, '/').replace(/\/+$/g, '').toLowerCase();
}

/** 归一化相对路径：反斜杠→斜杠、去开头 ./ 与 /、折叠重复斜杠。 */
export function normalizeRelPath(p: string): string {
  return p
    .replace(/\\/g, '/')
    .replace(/^\.\/+/, '')
    .replace(/^\/+/, '')
    .replace(/\/{2,}/g, '/');
}

export function makeDocKey(rootPath: string, relPath: string, hash: HashHex): string {
  return 'd' + hash(`${normalizeRoot(rootPath)}:${normalizeRelPath(relPath)}`).slice(0, 16);
}
