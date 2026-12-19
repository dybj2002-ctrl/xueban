import { describe, expect, it, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { resolveSafe } from '../pathGuard';

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'xueban-pg-'));
const libRoot = path.join(tmpRoot, 'lib');
const outside = path.join(tmpRoot, 'secret.txt');

function setup(): void {
  fs.mkdirSync(path.join(libRoot, 'sub'), { recursive: true });
  fs.writeFileSync(path.join(libRoot, 'a.txt'), 'a');
  fs.writeFileSync(path.join(libRoot, 'sub', 'b.css'), 'b');
  fs.writeFileSync(outside, 'secret');
}
setup();

afterAll(() => {
  try {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  } catch {
    // ignore
  }
});

describe('pathGuard.resolveSafe', () => {
  it('合法相对路径返回真实文件路径', async () => {
    const p = await resolveSafe(libRoot, 'a.txt');
    expect(p).not.toBeNull();
    expect(p!.toLowerCase().endsWith('a.txt')).toBe(true);
    const p2 = await resolveSafe(libRoot, 'sub/b.css');
    expect(p2).not.toBeNull();
  });

  it('拒绝 ../ 路径穿越与绝对路径', async () => {
    expect(await resolveSafe(libRoot, '../secret.txt')).toBeNull();
    expect(await resolveSafe(libRoot, 'sub/../../secret.txt')).toBeNull();
    expect(await resolveSafe(libRoot, outside)).toBeNull();
    expect(await resolveSafe(libRoot, 'C:\\Windows\\win.ini')).toBeNull();
    expect(await resolveSafe(libRoot, '/etc/passwd')).toBeNull();
  });

  it('拒绝空字节与空路径', async () => {
    expect(await resolveSafe(libRoot, 'a.txt\0.png')).toBeNull();
    expect(await resolveSafe(libRoot, '')).toBeNull();
    expect(await resolveSafe(libRoot, 'a.txt')).not.toBeNull();
  });

  it('拒绝目录与不存在的文件', async () => {
    expect(await resolveSafe(libRoot, '.')).toBeNull();
    expect(await resolveSafe(libRoot, 'sub')).toBeNull();
    expect(await resolveSafe(libRoot, 'sub/../a.txt')).not.toBeNull();
    expect(await resolveSafe(libRoot, 'no-such-file.png')).toBeNull();
  });

  it('拒绝符号链接指向库外（若系统允许创建符号链接）', async () => {
    const link = path.join(libRoot, 'link-out.txt');
    let created = false;
    try {
      fs.symlinkSync(outside, link, 'file');
      created = true;
    } catch {
      created = false;
    }
    if (!created) return; // Windows 无权限时跳过
    expect(await resolveSafe(libRoot, 'link-out.txt')).toBeNull();
  });

  it('根目录不存在时返回 null 不抛错', async () => {
    expect(await resolveSafe(path.join(tmpRoot, 'nope'), 'a.txt')).toBeNull();
  });
});
