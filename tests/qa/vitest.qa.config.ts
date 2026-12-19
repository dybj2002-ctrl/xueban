import { defineConfig } from 'vitest/config';
import path from 'node:path';

// QA 独立 vitest 配置（不改动工程师的 vitest.config.ts / 原有断言）
export default defineConfig({
  resolve: {
    alias: {
      '@shared': path.resolve(__dirname, '../../src/shared'),
    },
  },
  test: {
    include: ['tests/qa/unit/**/*.test.ts'],
    environment: 'node',
    pool: 'forks',
    poolOptions: { forks: { singleFork: true } },
    testTimeout: 120_000,
    hookTimeout: 120_000,
  },
});
