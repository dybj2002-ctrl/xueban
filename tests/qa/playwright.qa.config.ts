import { defineConfig } from '@playwright/test';

// QA 独立测试配置（不改动工程师的 tests/e2e 与 playwright.config.ts）
export default defineConfig({
  testDir: '.',
  testMatch: /.*\.spec\.ts/,
  // 说明：验收机为受限桌面会话，高负载时单次交互可达 20s+；仅放宽等待上限，不放宽断言语义
  timeout: 300_000,
  expect: { timeout: 30_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list']],
  use: { trace: 'retain-on-failure' },
});
