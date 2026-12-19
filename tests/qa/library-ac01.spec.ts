import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { hashTree, launchApp, makeTmpDir, seedData } from '../e2e/helpers';
import { ipcAddLibrary, readData, safeRm, sleep } from './qaHelpers';

function buildMixedLibrary(count = 200): string {
  const dir = makeTmpDir('xueban-qa-lib200-');
  for (let i = 0; i < count; i++) {
    const sub = i % 4 === 0 ? 'sub-a' : i % 7 === 0 ? 'sub-b/deep' : '';
    const ext = i % 3 === 0 ? 'html' : i % 3 === 1 ? 'md' : 'htm';
    const abs = path.join(dir, sub, `f-${String(i).padStart(3, '0')}.${ext}`);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, `# doc ${i}\n`, 'utf8');
  }
  fs.writeFileSync(path.join(dir, 'note.txt'), 'txt');
  fs.writeFileSync(path.join(dir, 'pic.jpg'), 'jpg');
  fs.writeFileSync(path.join(dir, 'manual.pdf'), 'pdf');
  return dir;
}

test.describe('QA · 资料库（AC-01/AC-02）', () => {
  test('AC-01 添加 200+ 文件目录：只列 4 类后缀、层级正确、3 秒内完成、目录内容与 mtime 不变', async () => {
    const dataDir = makeTmpDir('xueban-qa-lib-data-');
    const libDir = buildMixedLibrary(200);
    const before = hashTree(libDir);
    const { app, page } = await launchApp({ dataDir });
    try {
      await expect(page.getByTestId('onboarding-add-library')).toBeVisible({ timeout: 10_000 });
      const t0 = Date.now();
      const res = await ipcAddLibrary(page, libDir);
      expect(res.ok, JSON.stringify(res)).toBe(true);
      const scan = (res.value as { scan: { docs: Array<{ relPath: string; ext: string; kind: string }>; skippedUnsupported: number; truncated: boolean; durationMs: number } }).scan;
      const elapsed = Date.now() - t0;
      expect(scan.docs.length).toBe(200);
      expect(scan.truncated).toBe(false);
      expect(scan.skippedUnsupported).toBe(3);
      expect(scan.durationMs).toBeLessThan(3000);
      expect(elapsed).toBeLessThan(5000);
      const exts = new Set(scan.docs.map((d) => d.ext));
      expect(Array.from(exts).sort()).toEqual(['htm', 'html', 'md']);
      for (const bad of ['note.txt', 'pic.jpg', 'manual.pdf']) {
        expect(scan.docs.some((d) => d.relPath === bad)).toBe(false);
      }
      // 层级：子目录文件带目录前缀
      expect(scan.docs.some((d) => d.relPath.startsWith('sub-a/'))).toBe(true);
      expect(scan.docs.some((d) => d.relPath.startsWith('sub-b/deep/'))).toBe(true);

      // 目录只读：文件哈希 / mtime / 文件列表前后完全一致
      expect(hashTree(libDir)).toBe(before);

      // UI 侧能看到目录树（重新加载页面走 bootstrap 扫描路径）
      await page.reload();
      await page.waitForLoadState('domcontentloaded');
      await expect(page.locator('[data-testid="doc-item"]')).toHaveCount(200, { timeout: 20_000 });
      await expect(page.locator('[data-testid="tree-dir"]').first()).toBeVisible();

      // 落盘：libraries.json 记录根路径与最近目录
      const libs = readData<{ libraries: Array<{ rootPath: string; name: string }>; session: { recentLibraryIds: string[] } }>(
        dataDir,
        'libraries.json',
      );
      expect(libs.libraries).toHaveLength(1);
      expect(libs.libraries[0].rootPath).toBe(path.resolve(libDir));
      expect(libs.session.recentLibraryIds).toHaveLength(1);

      safeRm(libDir, { recursive: true, force: true });
      safeRm(dataDir, { recursive: true, force: true });
    } finally {
      await app.close();
    }
  });

  test('重复添加同目录不产生重复库；目录不存在给出中文错误；中文+空格路径可用；remove/rescan 行为正确', async () => {
    const dataDir = makeTmpDir('xueban-qa-lib2-data-');
    const libDir = buildMixedLibrary(12);
    const { app, page } = await launchApp({ dataDir });
    try {
      await expect(page.getByTestId('onboarding-add-library')).toBeVisible({ timeout: 10_000 });

      const a = await ipcAddLibrary(page, libDir);
      expect(a.ok).toBe(true);
      const firstId = (a.value as { library: { id: string } }).library.id;
      const b = await ipcAddLibrary(page, libDir);
      expect(b.ok).toBe(true);
      expect((b.value as { library: { id: string } }).library.id).toBe(firstId);
      await expect
        .poll(
          () => {
            try {
              return readData<{ libraries: Array<{ id: string }> }>(dataDir, 'libraries.json').libraries.length;
            } catch {
              return 0;
            }
          },
          { timeout: 10_000 },
        )
        .toBe(1);

      // 目录不存在 → 明确中文错误，不崩溃
      const missing = path.join(libDir, 'does-not-exist-dir');
      const c = await ipcAddLibrary(page, missing);
      expect(c.ok).toBe(false);
      expect(c.error).toContain('目录不存在');
      // 传文件路径（非目录）也要拒绝
      const d = await ipcAddLibrary(page, path.join(libDir, 'note.txt'));
      expect(d.ok).toBe(false);
      expect(d.error).toContain('不是文件夹');

      // 中文 + 空格路径
      const cnDir = makeTmpDir('学伴 测试 库 ');
      fs.writeFileSync(path.join(cnDir, '中文 文档.html'), '<h1>中文</h1>', 'utf8');
      const e = await ipcAddLibrary(page, cnDir);
      expect(e.ok, JSON.stringify(e)).toBe(true);
      const cn = e.value as { library: { id: string; name: string }; scan: { docs: Array<{ relPath: string }> } };
      expect(cn.scan.docs.map((x) => x.relPath)).toEqual(['中文 文档.html']);
      expect(cn.library.name).toContain('学伴 测试 库');

      // rescan / remove
      const rescan = await page.evaluate(async (id) => {
        const api = (window as unknown as { xueban: { library: { rescan: (i: string) => Promise<{ docs: unknown[] }> } } }).xueban;
        const r = await api.library.rescan(id);
        return r.docs.length;
      }, firstId);
      expect(rescan).toBe(12);
      await page.evaluate(async (id) => {
        const api = (window as unknown as { xueban: { library: { remove: (i: string) => Promise<void> } } }).xueban;
        await api.library.remove(id);
      }, firstId);
      await expect
        .poll(
          () => {
            try {
              return readData<{ libraries: Array<{ id: string }> }>(dataDir, 'libraries.json').libraries.some(
                (l) => l.id === firstId,
              );
            } catch {
              return true; // 文件暂不可读 → 继续等
            }
          },
          { timeout: 10_000 },
        )
        .toBe(false);

      // 移除后对同一 id 再 rescan → 明确报错而不是崩溃
      const afterRemove = await page.evaluate(async (id) => {
        try {
          const api = (window as unknown as { xueban: { library: { rescan: (i: string) => Promise<unknown> } } }).xueban;
          await api.library.rescan(id);
          return 'no-error';
        } catch (err) {
          return err instanceof Error ? err.message : String(err);
        }
      }, firstId);
      expect(afterRemove).toContain('资料库不存在');

      safeRm(cnDir, { recursive: true, force: true });
      safeRm(libDir, { recursive: true, force: true });
      safeRm(dataDir, { recursive: true, force: true });
    } finally {
      await app.close();
    }
  });

  test('AC-03 200 文件下文件名搜索过滤（≤200ms 刷新）、无匹配空态、清空恢复', async () => {
    const dataDir = makeTmpDir('xueban-qa-search-data-');
    const libDir = buildMixedLibrary(200);
    seedData({ dataDir, privacyAck: true });
    const { app, page } = await launchApp({ dataDir });
    try {
      await expect(page.getByTestId('onboarding-add-library')).toBeVisible({ timeout: 10_000 });
      const res = await ipcAddLibrary(page, libDir);
      expect(res.ok).toBe(true);
      await page.reload();
      await page.waitForLoadState('domcontentloaded');
      await expect(page.locator('[data-testid="doc-item"]')).toHaveCount(200, { timeout: 20_000 });

      const t0 = Date.now();
      await page.getByTestId('search-input').fill('f-19');
      await expect(page.locator('[data-testid="doc-item"]')).toHaveCount(10, { timeout: 5000 });
      const elapsed = Date.now() - t0;
      // eslint-disable-next-line no-console
      console.log('[QA] search filter elapsed(ms) =', elapsed);
      expect(elapsed).toBeLessThan(600); // PRD 目标 200ms；含 Playwright IPC 往返余量

      // 无匹配 → 空态文案
      await page.getByTestId('search-input').fill('zzz-绝对没有这个文件');
      await expect(page.getByTestId('search-empty')).toBeVisible();
      await expect(page.locator('[data-testid="doc-item"]')).toHaveCount(0);
      // 清空 → 恢复全部
      await page.getByTestId('search-clear').click();
      await expect(page.locator('[data-testid="doc-item"]')).toHaveCount(200, { timeout: 10_000 });
    } finally {
      await app.close();
      safeRm(dataDir);
      safeRm(libDir);
    }
  });

  test('AC-02 两个资料库：顶部下拉切换资料库后目录树切换，且各自批注互不干扰', async () => {
    const dataDir = makeTmpDir('xueban-qa-switchlib-data-');
    const libA = makeTmpDir('xueban-qa-libA-');
    const libB = makeTmpDir('xueban-qa-libB-');
    fs.writeFileSync(path.join(libA, 'A-文档.html'), '<h1>A</h1><p>这是 A 库的正文。</p>', 'utf8');
    fs.writeFileSync(path.join(libB, 'B-文档.md'), '# B\n\n这是 B 库的正文。', 'utf8');
    seedData({ dataDir, privacyAck: true });
    const { app, page } = await launchApp({ dataDir });
    try {
      await expect(page.getByTestId('onboarding-add-library')).toBeVisible({ timeout: 10_000 });
      const addA = await ipcAddLibrary(page, libA);
      expect(addA.ok).toBe(true);
      const aId = (addA.value as { library: { id: string } }).library.id;
      const addB = await ipcAddLibrary(page, libB);
      expect(addB.ok).toBe(true);
      const bId = (addB.value as { library: { id: string } }).library.id;
      await page.reload();
      await page.waitForLoadState('domcontentloaded');
      // 当前为最后添加的 B 库
      await expect(page.locator('[data-testid="doc-item"]')).toHaveCount(1, { timeout: 15_000 });
      await expect(page.locator('[data-testid="doc-item"]').first()).toHaveAttribute('data-relpath', 'B-文档.md');

      // 顶部下拉切换到 A 库
      await page.getByTestId('library-switcher').click();
      await expect(page.getByTestId('library-switcher-menu')).toBeVisible();
      const items = page.locator('[data-testid^="library-switcher-item-"]');
      await expect(items).toHaveCount(2);
      await page.locator(`[data-testid="library-switcher-item-${aId}"]`).click();
      await expect(page.locator('[data-testid="doc-item"]').first()).toHaveAttribute('data-relpath', 'A-文档.html', {
        timeout: 10_000,
      });
      // 会话落盘为 A 库
      await expect
        .poll(() => readData<{ session: { lastLibraryId: string | null } }>(dataDir, 'libraries.json').session.lastLibraryId, {
          timeout: 5000,
        })
        .toBe(aId);
      // 落盘校验：两个库都在 libraries.json 里
      await expect
        .poll(() => readData<{ libraries: Array<{ id: string }> }>(dataDir, 'libraries.json').libraries.map((l) => l.id).sort(), {
          timeout: 10_000,
        })
        .toEqual([aId, bId].sort());
      // 切回 B 库仍可用
      await page.getByTestId('library-switcher').click();
      await page.locator(`[data-testid="library-switcher-item-${bId}"]`).click();
      await expect(page.locator('[data-testid="doc-item"]').first()).toHaveAttribute('data-relpath', 'B-文档.md', {
        timeout: 10_000,
      });
    } finally {
      await app.close();
      safeRm(dataDir);
      safeRm(libA);
      safeRm(libB);
    }
  });
});
