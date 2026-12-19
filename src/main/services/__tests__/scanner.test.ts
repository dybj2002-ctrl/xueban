import { afterAll, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { scanLibrary } from '../scanner';
import { makeDocKey } from '../hash';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'xueban-scan-'));

function write(rel: string, content: string): void {
  const abs = path.join(tmp, rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, content);
}

function hashTree(dir: string): string {
  const rows: string[] = [];
  const walk = (d: string): void => {
    for (const ent of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const abs = path.join(d, ent.name);
      if (ent.isDirectory()) {
        walk(abs);
      } else {
        const st = fs.statSync(abs);
        const hash = crypto.createHash('sha1').update(fs.readFileSync(abs)).digest('hex');
        rows.push(`${path.relative(dir, abs)}|${hash}|${st.mtimeMs}|${st.size}`);
      }
    }
  };
  walk(dir);
  return rows.join('\n');
}

// 构造测试目录
write('01-root.html', '<h1>root</h1>');
write('02-root.HTML', '<h1>upper</h1>');
write('03-notes.md', '# notes');
write('04-extra.markdown', '# extra');
write('ignore.txt', 'txt');
write('ignore.jpg', 'jpg');
write('ignore.pdf', 'pdf');
write('sub/a.html', '<p>a</p>');
write('sub/deep/b.md', '# b');
write('.hidden/hidden.html', '<p>hidden</p>');
write('.secret.md', '# secret');
write('node_modules/pkg/index.html', '<p>nm</p>');
write('.git/hook.md', '# git');
write('huge.html', 'x'.repeat(5 * 1024 * 1024 + 1));

let beforeHash = '';
beforeHash = hashTree(tmp);

afterAll(() => {
  try {
    fs.rmSync(tmp, { recursive: true, force: true });
  } catch {
    // ignore
  }
});

describe('scanner', () => {
  it('只列出 4 类支持后缀（大小写不敏感），跳过隐藏目录/node_modules/.git', async () => {
    const res = await scanLibrary(tmp, { libraryId: 'lib1' });
    const rels = res.docs.map((d) => d.relPath);
    expect(res.scanError).toBeUndefined();
    expect(rels).toEqual([
      'sub/deep/b.md',
      'sub/a.html',
      '01-root.html',
      '02-root.HTML',
      '03-notes.md',
      '04-extra.markdown',
    ]);
    expect(rels.some((r) => r.includes('ignore'))).toBe(false);
    expect(rels.some((r) => r.includes('node_modules'))).toBe(false);
    expect(rels.some((r) => r.includes('.git'))).toBe(false);
    expect(rels.some((r) => r.includes('hidden'))).toBe(false);
    expect(rels.some((r) => r.includes('secret'))).toBe(false);
    expect(rels.some((r) => r.includes('huge'))).toBe(false);
    expect(res.skippedTooLarge).toBe(1);
    expect(res.skippedUnsupported).toBeGreaterThanOrEqual(3);
    expect(res.truncated).toBe(false);

    const rootHtml = res.docs.find((d) => d.relPath === '01-root.html')!;
    expect(rootHtml.kind).toBe('html');
    expect(rootHtml.ext).toBe('html');
    expect(rootHtml.displayName).toBe('01-root');
    expect(rootHtml.dirRelPath).toBe('');
    expect(rootHtml.docKey).toBe(makeDocKey(tmp, '01-root.html'));
    const nested = res.docs.find((d) => d.relPath === 'sub/deep/b.md')!;
    expect(nested.kind).toBe('md');
    expect(nested.dirRelPath).toBe('sub/deep');
    expect(res.docs.find((d) => d.relPath === '02-root.HTML')!.kind).toBe('html');
    expect(res.docs.find((d) => d.relPath === '04-extra.markdown')!.kind).toBe('md');
  });

  it('扫描过程不写入资料库（文件哈希、mtime、文件列表前后一致）', () => {
    expect(hashTree(tmp)).toBe(beforeHash);
  });

  it('目录不存在时返回 scanError 而不抛异常', async () => {
    const res = await scanLibrary(path.join(tmp, 'does-not-exist'));
    expect(res.docs).toEqual([]);
    expect(res.scanError).toContain('目录不存在');
  });

  it('200+ 文件递归扫描完整且层级正确', async () => {
    const big = fs.mkdtempSync(path.join(os.tmpdir(), 'xueban-scan200-'));
    try {
      for (let i = 0; i < 205; i++) {
        const dir = i % 5 === 0 ? 'd1' : i % 3 === 0 ? 'd2/nested' : '';
        const abs = path.join(big, dir, `f-${String(i).padStart(3, '0')}.${i % 2 === 0 ? 'html' : 'md'}`);
        fs.mkdirSync(path.dirname(abs), { recursive: true });
        fs.writeFileSync(abs, `# doc ${i}`);
      }
      fs.writeFileSync(path.join(big, 'skip.png'), 'png');
      const res = await scanLibrary(big);
      expect(res.docs.length).toBe(205);
      expect(res.truncated).toBe(false);
      expect(res.skippedUnsupported).toBe(1);
      expect(res.docs.filter((d) => d.dirRelPath === 'd1').length).toBe(41);
      expect(new Set(res.docs.map((d) => d.docKey)).size).toBe(205);
      const top = fs.readdirSync(big);
      expect(top).toContain('d1');
      expect(top).toContain('d2');
      expect(top).toContain('skip.png');
      expect(top.filter((n) => n.endsWith('.html') || n.endsWith('.md')).length).toBeGreaterThan(50);
    } finally {
      fs.rmSync(big, { recursive: true, force: true });
    }
  });
});
