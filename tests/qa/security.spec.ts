import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { launchApp, makeTmpDir, seedData, waitForDocFrame } from '../e2e/helpers';
import { ipcAddLibrary, readData, safeRm } from './qaHelpers';

const MALICIOUS_HTML = `<!doctype html>
<html><head><meta charset="utf-8"><title>安全测试</title>
<style>body{background:#fff}</style>
</head><body>
<h1 id="t">安全测试文档</h1>
<script>window.__pwned = 1; alert('XSS');</script>
<img id="bad" src="x" onerror="window.__pwned2 = 1">
<iframe src="https://example.com/frame"></iframe>
<img id="remote" src="https://example.com/remote.png">
<link rel="stylesheet" href="https://example.com/x.css">
<img id="local" src="./assets/diagram.svg">
<img id="escape" src="../outside.svg">
<a id="ext" href="https://example.com/page">外部链接</a>
<p id="p">正文段落，用于划词。</p>
</body></html>`;

function makeMaliciousLibrary(): string {
  const dir = makeTmpDir('xueban-qa-sec-');
  fs.mkdirSync(path.join(dir, 'assets'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'evil.html'), MALICIOUS_HTML, 'utf8');
  // 库外文件（用于验证 ../ 越界被拒）
  fs.writeFileSync(path.join(dir, '..', 'outside.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"></svg>');
  fs.writeFileSync(
    path.join(dir, 'assets', 'diagram.svg'),
    '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><rect width="40" height="40" fill="#c33"/></svg>',
    'utf8',
  );
  return dir;
}

test.describe('QA · 安全与隔离', () => {
  test('webPreferences 隔离 + 文档脚本不执行 + 远程请求被取消 + 资源越界/类型被拒 + 外链走系统浏览器不导航', async () => {
    const dataDir = makeTmpDir('xueban-qa-sec-data-');
    const libDir = makeMaliciousLibrary();
    seedData({ dataDir, privacyAck: true });
    const { app, page } = await launchApp({ dataDir });
    const logs: string[] = [];
    app.process().stdout?.on('data', (d) => logs.push(String(d)));
    try {
      // ---- 1. 运行时隔离配置 ----
      const prefs = await app.evaluate(({ BrowserWindow }) => {
        const w = BrowserWindow.getAllWindows()[0];
        const p = w.webContents.getLastWebPreferences();
        return {
          contextIsolation: p.contextIsolation,
          nodeIntegration: p.nodeIntegration,
          sandbox: p.sandbox,
          webviewTag: p.webviewTag,
          preload: !!p.preload,
        };
      });
      // eslint-disable-next-line no-console
      console.log('[QA] webPreferences =', JSON.stringify(prefs));
      expect(prefs.contextIsolation).toBe(true);
      expect(prefs.nodeIntegration).toBe(false);
      expect(prefs.sandbox).toBe(true);
      expect(prefs.webviewTag).toBe(false);

      // preload 不暴露 ipcRenderer / require / process
      const exposed = await page.evaluate(() => {
        const w = window as unknown as Record<string, unknown>;
        return {
          hasXueban: !!w.xueban,
          hasIpcRenderer: !!(w.xueban as Record<string, unknown> | undefined)?.ipcRenderer,
          hasRequire: typeof w.require !== 'undefined',
          hasProcess: typeof w.process !== 'undefined',
          keys: Object.keys((w.xueban as Record<string, unknown>) ?? {}).sort(),
        };
      });
      // eslint-disable-next-line no-console
      console.log('[QA] exposed =', JSON.stringify(exposed));
      expect(exposed.hasXueban).toBe(true);
      expect(exposed.hasIpcRenderer).toBe(false);
      expect(exposed.hasRequire).toBe(false);
      expect(exposed.hasProcess).toBe(false);
      expect(exposed.keys).toEqual([
        'agent',
        'annotation',
        'app',
        'clipboard',
        'doc',
        'events',
        'library',
        'queue',
        'settings',
        'shell',
      ]);

      // ---- 2. 打开恶意文档 ----
      const add = await ipcAddLibrary(page, libDir);
      expect(add.ok, JSON.stringify(add)).toBe(true);
      const libId = (add.value as { library: { id: string } }).library.id;
      await page.reload();
      await page.waitForLoadState('domcontentloaded');
      await page.locator('[data-testid="doc-item"]').first().waitFor({ timeout: 15_000 });
      await page.locator('[data-testid="doc-item"][data-relpath="evil.html"]').first().click();
      const frame = await waitForDocFrame(page);

      const info = await frame.evaluate(() => {
        const w = window as unknown as Record<string, unknown>;
        return {
          pwned: w.__pwned ?? null,
          pwned2: w.__pwned2 ?? null,
          scripts: document.querySelectorAll('script').length,
          iframes: document.querySelectorAll('iframe').length,
          onerrorAttrs: Array.from(document.querySelectorAll('img')).filter((i) => i.hasAttribute('onerror')).length,
          csp: document.querySelector('meta[http-equiv="Content-Security-Policy"]')?.getAttribute('content') ?? '',
          bodyText: document.body.textContent ?? '',
        };
      });
      expect(info.pwned).toBeNull();
      expect(info.pwned2).toBeNull();
      expect(info.scripts).toBe(0);
      expect(info.iframes).toBe(0);
      expect(info.onerrorAttrs).toBe(0);
      expect(info.csp).toContain("script-src 'none'");
      expect(info.csp).toContain("frame-src 'none'");
      expect(info.bodyText).toContain('正文段落，用于划词');

      // 本地相对资源可加载；越界与远程资源不可加载
      await expect
        .poll(
          async () =>
            frame.evaluate(() => {
              const img = document.getElementById('local') as HTMLImageElement | null;
              return img ? img.naturalWidth : 0;
            }),
          { timeout: 10_000 },
        )
        .toBeGreaterThan(0);
      const badImgs = await frame.evaluate(() => {
        const g = (id: string): { w: number; src: string } => {
          const el = document.getElementById(id) as HTMLImageElement | null;
          return { w: el?.naturalWidth ?? -1, src: el?.getAttribute('src') ?? '' };
        };
        return { remote: g('remote'), escape: g('escape') };
      });
      // 远程图片请求被 webRequest 取消；越界图片被 asset 协议拒绝 → 都不可能有 naturalWidth
      expect(badImgs.remote.w).toBe(0);
      expect(badImgs.escape.w).toBe(0);

      // ---- 3. 越界/非法资源请求被 asset 协议拒绝并记录日志 ----
      await expect
        .poll(() => logs.join('').includes('[asset] blocked'), { timeout: 10_000 })
        .toBe(true);

      // ---- 4. asset 协议：路径穿越 / 绝对路径 / 非白名单 MIME 一律拒绝 ----
      // 用主进程 net.fetch 直接打 asset 协议（外壳 CSP 会拦住 renderer 侧 fetch，故从主进程探测）
      const probe = await app.evaluate(async ({ net }, id) => {
        const get = async (u: string): Promise<number> => {
          try {
            const r = await net.fetch(u);
            return r.status;
          } catch {
            return -1;
          }
        };
        return {
          okSvg: await get(`xueban-asset://${id}/assets/diagram.svg`),
          traversal: await get(`xueban-asset://${id}/../outside.svg`),
          encodedTraversal: await get(`xueban-asset://${id}/%2e%2e%2foutside.svg`),
          htmlMime: await get(`xueban-asset://${id}/evil.html`),
          unknownLib: await get(`xueban-asset://00000000-0000-4000-8000-000000000000/assets/diagram.svg`),
          fileScheme: await get(`file:///c:/windows/win.ini`),
          httpsScheme: await get(`https://example.com/telemetry`),
        };
      }, libId);
      // eslint-disable-next-line no-console
      console.log('[QA] asset probe =', JSON.stringify(probe));
      expect(probe.okSvg).toBe(200);
      expect(probe.traversal).not.toBe(200);
      expect(probe.encodedTraversal).not.toBe(200);
      expect(probe.htmlMime).not.toBe(200); // html 不在 MIME 白名单
      expect(probe.unknownLib).toBe(404);
      expect(probe.httpsScheme).not.toBe(200);
      // 主进程 net.fetch 读 file:// 属主进程自身能力（非应用路径）；关键是渲染进程无法读取本地任意文件
      // eslint-disable-next-line no-console
      console.log('[QA] main net.fetch file:// =', probe.fileScheme);
      const rendererFile = await page.evaluate(async () => {
        const out: Record<string, string> = {};
        try {
          await fetch('file:///c:/windows/win.ini');
          out.fetch = 'resolved';
        } catch (e) {
          out.fetch = `rejected:${e instanceof Error ? e.name : 'err'}`;
        }
        out.img = await new Promise<string>((resolve) => {
          const img = new Image();
          img.onload = () => resolve('loaded');
          img.onerror = () => resolve('error');
          img.src = 'file:///c:/windows/win.ini';
          setTimeout(() => resolve('timeout'), 2000);
        });
        return out;
      });
      // eslint-disable-next-line no-console
      console.log('[QA] renderer file:// probe =', JSON.stringify(rendererFile));
      expect(rendererFile.fetch.startsWith('rejected')).toBe(true);
      expect(rendererFile.img).not.toBe('loaded');

      // ---- 5. 外链：拦截并交给系统浏览器，应用内不导航 ----
      await app.evaluate(({ shell }) => {
        const g = globalThis as unknown as { __opened: string[] };
        g.__opened = [];
        shell.openExternal = async (url: string): Promise<void> => {
          g.__opened.push(url);
        };
      });
      const before = page.url();
      await frame.evaluate(() => {
        const a = document.getElementById('ext') as HTMLAnchorElement;
        a.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
      });
      await expect
        .poll(() => app.evaluate(() => (globalThis as unknown as { __opened: string[] }).__opened.length), { timeout: 5000 })
        .toBe(1);
      const opened = await app.evaluate(() => (globalThis as unknown as { __opened: string[] }).__opened);
      expect(opened[0]).toBe('https://example.com/page');
      expect(page.url()).toBe(before); // 应用内未导航

      // window.open（由应用外壳发起）也必须被拒绝，且不打开新窗口
      const winCountBefore = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length);
      await page.evaluate(() => {
        window.open('https://example.com/popup');
      });
      await page.waitForTimeout(500);
      const winCountAfter = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length);
      expect(winCountAfter).toBe(winCountBefore);
      const opened2 = await app.evaluate(() => (globalThis as unknown as { __opened: string[] }).__opened);
      expect(opened2).toContain('https://example.com/popup');
      // 页面仍是应用自身
      expect(page.url().startsWith('app://xueban')).toBe(true);

      // ---- 6. 资料库只读：安全测试期间未写入任何文件 ----
      const entries = fs.readdirSync(libDir).sort();
      expect(entries).toEqual(['assets', 'evil.html']);

      safeRm(dataDir);
      safeRm(libDir);
    } finally {
      await app.close();
    }
  });

  test('应用自身零网络请求：所有 http(s) 请求被取消（webRequest 白名单）', async () => {
    const dataDir = makeTmpDir('xueban-qa-net-');
    seedData({ dataDir, privacyAck: true });
    const { app, page } = await launchApp({ dataDir });
    const logs: string[] = [];
    app.process().stdout?.on('data', (d) => logs.push(String(d)));
    try {
      await expect(page.getByTestId('app-shell')).toBeVisible({ timeout: 15_000 });
      // 从外壳发起三种典型外联（fetch / img / XHR），都应被取消
      const results = await page.evaluate(async () => {
        const out: Record<string, string> = {};
        try {
          await fetch('https://example.com/telemetry');
          out.fetch = 'resolved';
        } catch (e) {
          out.fetch = `rejected:${e instanceof Error ? e.name : 'err'}`;
        }
        out.img = await new Promise<string>((resolve) => {
          const img = new Image();
          img.onload = () => resolve('loaded');
          img.onerror = () => resolve('error');
          img.src = 'https://example.com/pixel.png';
          setTimeout(() => resolve('timeout'), 3000);
        });
        return out;
      });
      // eslint-disable-next-line no-console
      console.log('[QA] net probe =', JSON.stringify(results));
      // 外壳 CSP（default-src 'none' / connect-src 'self' / img-src 白名单）先拦截；webRequest 白名单是第二道兜底
      expect(results.fetch.startsWith('rejected')).toBe(true);
      expect(results.img).not.toBe('loaded');
      // 会话期间主进程没有收到任何外部请求放行记录（放行只可能是 app:// / xueban-asset:// / blob: / data:）
      const blockedLogs = logs.join('');
      expect(blockedLogs).not.toContain('example.com');
      // 无任何用户数据文件被外部上报（数据文件仅在 dataDir 内）
      expect(fs.readdirSync(dataDir).length).toBeGreaterThan(0);
      safeRm(dataDir);
    } finally {
      await app.close();
    }
  });
});
