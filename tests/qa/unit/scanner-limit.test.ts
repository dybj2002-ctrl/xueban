import { afterAll, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { scanLibrary } from '../../../src/main/services/scanner';
import { MAX_FILES } from '../../../src/shared/constants';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'xueban-qa-scan5000-'));

afterAll(() => {
  try {
    fs.rmSync(tmp, { recursive: true, force: true });
  } catch {
    // ignore
  }
});

describe('QA · 扫描上限保护（P0-02 单库 5000 文件）', () => {
  it('超过 5000 个文件时截断并标记 truncated，不卡死', async () => {
    const n = MAX_FILES + 20;
    for (let i = 0; i < n; i++) {
      fs.writeFileSync(path.join(tmp, `f-${String(i).padStart(5, '0')}.md`), 'x');
    }
    const started = Date.now();
    const res = await scanLibrary(tmp);
    const elapsed = Date.now() - started;
    expect(res.docs.length).toBe(MAX_FILES);
    expect(res.truncated).toBe(true);
    expect(elapsed).toBeLessThan(60_000);
    // 只读：目录内文件数不变
    expect(fs.readdirSync(tmp).length).toBe(n);
  });
});
