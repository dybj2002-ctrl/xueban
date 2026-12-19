// 生产页面静态资源协议 app://xueban/...
import { protocol } from 'electron';
import fs from 'node:fs/promises';
import path from 'node:path';
import { mimeForApp } from './mime';

export function registerAppProtocol(rendererDir: string): void {
  const root = path.resolve(rendererDir);
  protocol.handle('app', async (request) => {
    try {
      const url = new URL(request.url);
      if (url.hostname !== 'xueban') return new Response('Not Found', { status: 404 });
      let rel = decodeURIComponent(url.pathname || '/');
      rel = rel.replace(/^\/+/, '');
      if (!rel) rel = 'index.html';
      if (rel.includes('\0')) return new Response('Forbidden', { status: 403 });
      const candidate = path.resolve(root, rel);
      const normRoot = process.platform === 'win32' ? root.toLowerCase() : root;
      const normCand = process.platform === 'win32' ? candidate.toLowerCase() : candidate;
      if (normCand !== normRoot && !normCand.startsWith(normRoot + path.sep)) {
        return new Response('Forbidden', { status: 403 });
      }
      let data: Buffer;
      try {
        data = await fs.readFile(candidate);
      } catch {
        return new Response('Not Found', { status: 404 });
      }
      return new Response(new Uint8Array(data), {
        status: 200,
        headers: {
          'content-type': mimeForApp(candidate),
          'cache-control': 'no-store',
          'x-content-type-options': 'nosniff',
        },
      });
    } catch {
      return new Response('Bad Request', { status: 400 });
    }
  });
}
