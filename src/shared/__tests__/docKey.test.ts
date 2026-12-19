import { describe, expect, it } from 'vitest';
import { makeDocKey, normalizeRelPath, normalizeRoot } from '../docKey';

const fakeHash = (s: string): string => {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return h.toString(16).padStart(8, '0').repeat(5);
};

describe('docKey', () => {
  it('normalizeRoot 统一大小写/斜杠/尾斜杠', () => {
    expect(normalizeRoot('C:\\Study\\Video\\')).toBe('c:/study/video');
    expect(normalizeRoot('c:/study/video///')).toBe('c:/study/video');
  });

  it('normalizeRelPath 统一斜杠并去掉前导 ./', () => {
    expect(normalizeRelPath('.\\sub//a.md')).toBe('sub/a.md');
    expect(normalizeRelPath('./a/b.html')).toBe('a/b.html');
  });

  it('同一路径（大小写/斜杠不同）生成同一 docKey', () => {
    const a = makeDocKey('C:\\Study\\Lib', 'sub/a.md', fakeHash);
    const b = makeDocKey('c:/study/lib/', 'sub\\a.md', fakeHash);
    expect(a).toBe(b);
    expect(a.startsWith('d')).toBe(true);
    expect(a.length).toBe(17);
  });

  it('不同路径生成不同 docKey', () => {
    const a = makeDocKey('C:/study/a', 'x.md', fakeHash);
    const b = makeDocKey('C:/study/b', 'x.md', fakeHash);
    const c = makeDocKey('C:/study/a', 'y.md', fakeHash);
    expect(a).not.toBe(b);
    expect(a).not.toBe(c);
  });
});
