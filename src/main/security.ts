// 安全策略：网络白名单（应用自身零上传）、权限全拒、外链只走系统浏览器、拦截应用内导航
import { BrowserWindow, session, shell } from 'electron';

export const blockedRequests: string[] = [];

function isAllowedRequest(url: string, isDevMode: boolean, devUrl?: string): boolean {
  if (!url) return false;
  if (
    url.startsWith('app://') ||
    url.startsWith('xueban-asset://') ||
    url.startsWith('blob:') ||
    url.startsWith('data:') ||
    url.startsWith('devtools:') ||
    url.startsWith('chrome-extension:') ||
    url.startsWith('chrome:') ||
    url.startsWith('about:')
  ) {
    return true;
  }
  if (isDevMode) {
    if (
      url.startsWith('http://localhost:5173') ||
      url.startsWith('ws://localhost:5173') ||
      url.startsWith('http://127.0.0.1:5173') ||
      url.startsWith('ws://127.0.0.1:5173')
    ) {
      return true;
    }
    if (devUrl) {
      try {
        const u = new URL(devUrl);
        if (url.startsWith(u.origin)) return true;
      } catch {
        // ignore
      }
    }
    if (url.startsWith('ws://localhost') || url.startsWith('ws://127.0.0.1')) return true;
  }
  return false;
}

export function isHttpUrl(url: string): boolean {
  return /^https?:\/\//i.test(url);
}

export function applySecurity(
  win: BrowserWindow,
  opts: { isDevMode: boolean; devUrl?: string; log?: (msg: string) => void },
): void {
  const log = opts.log ?? ((m: string) => console.log(m));
  const ses = session.defaultSession;

  ses.webRequest.onBeforeRequest((details, callback) => {
    if (!isAllowedRequest(details.url, opts.isDevMode, opts.devUrl)) {
      blockedRequests.push(details.url);
      log(`[security] blocked request: ${details.url}`);
      callback({ cancel: true });
    } else {
      callback({});
    }
  });

  ses.setPermissionRequestHandler((_wc, _permission, callback) => {
    callback(false);
  });
  ses.setPermissionCheckHandler(() => false);

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (isHttpUrl(url) || /^mailto:/i.test(url)) {
      void shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  win.webContents.on('will-navigate', (event, url) => {
    const current = win.webContents.getURL();
    if (url === current) return;
    if (url.startsWith('app://xueban')) return;
    if (opts.isDevMode && opts.devUrl && url.startsWith(opts.devUrl)) return;
    event.preventDefault();
    if (isHttpUrl(url) || /^mailto:/i.test(url)) {
      void shell.openExternal(url);
    }
  });

  win.webContents.on('will-attach-webview', (event) => {
    event.preventDefault();
  });
}
