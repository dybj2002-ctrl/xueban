import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { launchApp, makeTmpDir, seedData } from '../e2e/helpers';
import { safeRm } from './qaHelpers';

/**
 * P2-6 回归（受控模拟「慢 CLI」）：
 * 旧实现：单引擎总超时 4.5s，且 claude 的 --version / auth status 串行执行（各自 4s 超时）
 *          → 一个耗时约 6s 的 CLI 必然被判「检测超时」，徽标变红、发送禁用。
 * 新实现：两次探测并行 + 单次 7s + 单引擎 12s
 *          → 同样的慢 CLI 应能正常判定为「可用」。
 * 这里用临时目录里的假 `claude.cmd`（睡眠 ~5.5s 再回答）注入 PATH 来稳定复现，不改任何生产代码。
 */
const SLOW_MS = Number(process.env.XUEBAN_QA_SLOW_CLAUDE_MS ?? 5500);

/**
 * 生成一个假的 `claude` 命令（.cmd 薄壳 + node 脚本，避免 cmd 的 %1 引号匹配问题）：
 * 每次探测先睡眠 sleepMs，再按参数返回版本号或登录态 JSON。
 */
function makeFakeClaudeDir(opts: { sleepMs: number; version: string; loggedIn?: boolean }): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xueban-qa-fakeclaude-'));
  fs.writeFileSync(path.join(dir, 'claude.cmd'), '@echo off\r\nnode "%~dp0claude-fake.js" %*\r\n', 'utf8');
  fs.writeFileSync(
    path.join(dir, 'claude-fake.js'),
    `const fs = require('fs');
const args = process.argv.slice(2).join(' ');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
fs.appendFileSync(__dirname + '/fake.log', Date.now() + ' start ' + args + '\\n');
sleep(${opts.sleepMs}).then(() => {
  fs.appendFileSync(__dirname + '/fake.log', Date.now() + ' done ' + args + '\\n');
  if (args.includes('--version')) {
    process.stdout.write('${opts.version} Claude-Code\\n');
  } else {
    process.stdout.write('${opts.loggedIn === false ? '{"loggedIn":false}' : '{"loggedIn":true,"authMethod":"oauth_token"}'}\\n');
  }
  process.exit(0);
});
`,
    'utf8',
  );
  return dir;
}

test.describe('QA · 慢 CLI 下的引擎检测（P2-6 回归）', () => {
  test(`CLI 每次探测耗时约 ${SLOW_MS}ms 时：检测仍判为「可用」，不出现「检测失败：检测超时」`, async () => {
    test.setTimeout(120_000);
    const dataDir = makeTmpDir('xueban-qa-slow-detect-');
    const slowDir = makeFakeClaudeDir({ sleepMs: SLOW_MS, version: '9.9.9' });
    seedData({ dataDir, privacyAck: true, activeEngineId: 'claude', customTemplate: '', timeoutSec: 30 });

    const t0 = Date.now();
    const { app, page } = await launchApp({
      dataDir,
      env: { PATH: `${slowDir};${process.env.PATH ?? ''}` },
    });
    try {
      await expect(page.getByTestId('app-shell')).toBeVisible({ timeout: 20_000 });
      // 检测完成（并发探测 ~5.5s，单引擎上限 12s）
      await expect(page.getByTestId('engine-badge')).toContainText('9.9.9', { timeout: 30_000 });
      const elapsed = Date.now() - t0;
      const badge = await page.getByTestId('engine-badge').textContent();
      const badgeTitle = await page.getByTestId('engine-badge').getAttribute('title');
      // eslint-disable-next-line no-console
      console.log('[QA] badge title =', badgeTitle, '| detect+startup elapsed(ms) =', elapsed);
      const cls = (await page.getByTestId('engine-badge').getAttribute('class')) ?? '';
      // eslint-disable-next-line no-console
      console.log('[QA] slow-claude badge =', badge, '| class =', cls, '| elapsed(ms) =', elapsed);

      expect(badge).toContain('9.9.9');
      expect(cls).toContain('ok');
      expect(cls).toBe('engine-badge ok');

      // 设置页也应显示「可用」，且不出现「检测超时」
      await page.getByTestId('settings-open').click();
      await expect(page.getByTestId('settings-modal')).toBeVisible();
      const status = (await page.getByTestId('engine-status-claude').textContent()) ?? '';
      // eslint-disable-next-line no-console
      console.log('[QA] slow-claude settings status =', status);
      expect(status).toContain('可用');
      expect(status).not.toContain('检测超时');
      await page.getByTestId('settings-close').click();

      // 用假 CLI 自己的日志确认「确实跑了假 CLI 且真的睡了 SLOW_MS」（而不是碰巧命中真 claude）
      const fakeLog = fs.readFileSync(path.join(slowDir, 'fake.log'), 'utf8').trim().split('\n');
      // eslint-disable-next-line no-console
      console.log('[QA] fake.log =', JSON.stringify(fakeLog));
      const starts = fakeLog.filter((l) => l.includes(' start '));
      const dones = fakeLog.filter((l) => l.includes(' done '));
      expect(starts.length).toBeGreaterThanOrEqual(2); // --version 与 auth status 各一次
      const tStart = Math.min(...starts.map((l) => Number(l.split(' ')[0])));
      const tDone = Math.max(...dones.map((l) => Number(l.split(' ')[0])));
      const fakeWall = tDone - tStart;
      // eslint-disable-next-line no-console
      console.log('[QA] 假 CLI 实际墙钟(ms) =', fakeWall);
      // 两次探测并行：墙钟应接近单次睡眠（3s~9s），而不是串行的 2×（>=11s）
      expect(fakeWall).toBeGreaterThanOrEqual(3000);
      expect(fakeWall).toBeLessThan(11_000);
      expect(elapsed).toBeLessThan(20_000);
    } finally {
      await app.close();
      safeRm(dataDir);
      safeRm(slowDir);
    }
  });

  test('超时（探测耗时超过上限）时：状态为瞬时失败 → 不写缓存 → 再次检测会重新探测', async () => {
    test.setTimeout(120_000);
    const dataDir = makeTmpDir('xueban-qa-slow-detect2-');
    // 人为让探测远超上限（默认 12s）：假 CLI 睡 20s
    const slowDir = makeFakeClaudeDir({ sleepMs: 20_000, version: '9.9.9' });
    seedData({ dataDir, privacyAck: true, activeEngineId: 'claude', customTemplate: '', timeoutSec: 30 });
    const { app, page } = await launchApp({ dataDir, env: { PATH: `${slowDir};${process.env.PATH ?? ''}` } });
    try {
      await expect(page.getByTestId('app-shell')).toBeVisible({ timeout: 20_000 });
      // 超过单引擎 12s 上限 → 应显示「检测超时」而不是永久加载
      await expect
        .poll(async () => (await page.getByTestId('engine-badge').textContent()) ?? '', { timeout: 30_000, intervals: [500] })
        .toMatch(/检测超时|检测失败|未检测/);
      const badge = await page.getByTestId('engine-badge').textContent();
      // eslint-disable-next-line no-console
      console.log('[QA] too-slow-claude badge =', badge);

      // 关键：超时结果不进 30s 缓存 → 进入设置点「重新检测」应立刻重新探测（仍超时，但说明没有被缓存挡住）
      await page.getByTestId('settings-open').click();
      await expect(page.getByTestId('settings-modal')).toBeVisible();
      const before = (await page.getByTestId('engine-status-claude').textContent()) ?? '';
      expect(before).toMatch(/检测超时|检测失败/);
      // 让假 CLI 变快：换回真实 claude（删除假文件的 PATH 无法热改，这里改为直接修改假脚本）
      fs.writeFileSync(
        path.join(slowDir, 'claude-fake.js'),
        `const args = process.argv.slice(2).join(' ');
if (args.includes('--version')) { process.stdout.write('8.8.8 Claude-Code\\n'); }
else { process.stdout.write('{"loggedIn":true}\\n'); }
process.exit(0);
`,
        'utf8',
      );
      await page.getByTestId('engine-detect-refresh').click();
      await expect(page.getByTestId('engine-status-claude')).toContainText('8.8.8', { timeout: 30_000 });
      await page.getByTestId('settings-close').click();
      await expect(page.getByTestId('engine-badge')).toContainText('8.8.8', { timeout: 15_000 });
      await expect(page.getByTestId('engine-badge')).toHaveClass(/ok/);
    } finally {
      await app.close();
      safeRm(dataDir);
      safeRm(slowDir);
    }
  });
});
