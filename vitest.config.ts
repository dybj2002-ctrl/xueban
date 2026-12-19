import { defineConfig } from 'vitest/config';
import path from 'node:path';

export default defineConfig({
  resolve: {
    alias: {
      '@shared': path.resolve(__dirname, 'src/shared'),
    },
  },
  test: {
    include: [
      'src/shared/__tests__/**/*.test.ts',
      'src/main/**/__tests__/**/*.test.ts',
      'src/renderer/src/**/__tests__/**/*.test.ts',
    ],
    environment: 'node',
    pool: 'forks',
    poolOptions: { forks: { singleFork: true } },
    testTimeout: 30000,
    hookTimeout: 30000,
  },
});
