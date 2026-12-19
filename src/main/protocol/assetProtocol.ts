// 文档资源协议 xueban-asset://<libraryId>/<relPath>：只读、路径防护、MIME 白名单、no-store
import { protocol } from 'electron';
import fs from 'node:fs/promises';
import type { StateStore } from '../store/stateStore';
import { resolveSafe } from './pathGuard';
import { isAllowedAsset, mimeFor } from './mime';

export function registerAssetProtocol(store: StateStore, log: (msg: string) => void = () => {}): void {
  protocol.handle('xueban-asset', async (request) => {
    try {
      const url = new URL(request.url);
      const libraryId = decodeURIComponent(url.hostname || '').toLowerCase();
      const lib = store.findLibrary(libraryId);
      if (!lib) return new Response('', { status: 404 });
      let rel = '';
      try {
        rel = decodeURIComponent(url.pathname || '').replace(/^\/+/, '');
      } catch {
        return new Response('', { status: 400 });
      }
      const abs = await resolveSafe(lib.rootPath, rel);
      if (!abs) {
        log(`[asset] blocked ${libraryId}/${rel}`);
        return new Response('', { status: 403 });
      }
      if (!isAllowedAsset(abs)) {
        log(`[asset] blocked mime ${rel}`);
        return new Response('', { status: 403 });
      }
      let data: Buffer;
      try {
        data = await fs.readFile(abs);
      } catch {
        return new Response('', { status: 404 });
      }
      return new Response(new Uint8Array(data), {
        status: 200,
        headers: {
          'content-type': mimeFor(abs),
          'cache-control': 'no-store',
          'x-content-type-options': 'nosniff',
        },
      });
    } catch {
      return new Response('', { status: 400 });
    }
  });
}
