import { BrowserWindow } from 'electron';
import path from 'node:path';

export function createMainWindow(opts: { isDevMode: boolean; devUrl?: string }): BrowserWindow {
  const win = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 1080,
    minHeight: 680,
    show: false,
    backgroundColor: '#fbf7ef',
    title: '学伴',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webviewTag: false,
      spellcheck: false,
    },
  });

  win.once('ready-to-show', () => {
    win.show();
  });

  if (opts.isDevMode && opts.devUrl) {
    void win.loadURL(opts.devUrl);
  } else {
    void win.loadURL('app://xueban/index.html');
  }
  return win;
}
