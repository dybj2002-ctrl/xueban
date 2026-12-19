import { defineConfig } from 'electron-vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';
import type { Plugin } from 'vite';

// 开发模式 CSP：放宽 Vite HMR / React Refresh 所需来源；生产 CSP 写在 index.html 的 meta 中
const DEV_CSP = [
  "default-src 'none'",
  "script-src 'self' 'unsafe-inline' 'unsafe-eval'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: xueban-asset:",
  "font-src 'self' data:",
  "connect-src 'self' ws://localhost:* http://localhost:*",
  "frame-src 'self' blob:",
  "worker-src 'none'",
  "object-src 'none'",
  "media-src 'none'",
  "base-uri 'self' xueban-asset:",
  "form-action 'none'",
].join('; ');

function cspDevPlugin(): Plugin {
  return {
    name: 'xueban-csp-dev',
    transformIndexHtml(html, ctx) {
      if (ctx.server) {
        return html.replace(
          /<meta\s+http-equiv="Content-Security-Policy"[\s\S]*?\/?>/i,
          `<meta http-equiv="Content-Security-Policy" content="${DEV_CSP}" />`,
        );
      }
      return html;
    },
  };
}

export default defineConfig({
  main: {
    build: {
      rollupOptions: {
        input: path.resolve(__dirname, 'src/main/index.ts'),
      },
    },
  },
  preload: {
    build: {
      rollupOptions: {
        input: path.resolve(__dirname, 'src/preload/index.ts'),
        output: {
          format: 'cjs',
          entryFileNames: '[name].js',
        },
      },
    },
  },
  renderer: {
    root: path.resolve(__dirname, 'src/renderer'),
    resolve: {
      alias: {
        '@shared': path.resolve(__dirname, 'src/shared'),
      },
    },
    plugins: [react(), cspDevPlugin()],
    build: {
      rollupOptions: {
        input: path.resolve(__dirname, 'src/renderer/index.html'),
      },
    },
  },
});
