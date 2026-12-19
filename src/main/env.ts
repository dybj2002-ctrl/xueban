import fs from 'node:fs';
import path from 'node:path';
import { app } from 'electron';

// 数据目录：XUEBAN_DATA_DIR 覆盖（测试隔离）；默认 app.getPath('userData')（%APPDATA%/xueban）
let dataDir = '';
let e2e = false;
let dev = false;

export function initEnv(): string {
  dev = !app.isPackaged;
  e2e = process.env.XUEBAN_E2E === '1';
  const override = process.env.XUEBAN_DATA_DIR;
  if (override && override.trim()) {
    dataDir = path.resolve(override.trim());
    app.setPath('userData', dataDir);
  } else {
    dataDir = app.getPath('userData');
  }
  fs.mkdirSync(dataDir, { recursive: true });
  return dataDir;
}

export function getDataDir(): string {
  if (!dataDir) return initEnv();
  return dataDir;
}

export function isDev(): boolean {
  return dev;
}

export function isE2E(): boolean {
  return e2e;
}

export function appRoot(): string {
  return app.getAppPath();
}

export function sampleLibraryPath(): string {
  if (app.isPackaged) return path.join(process.resourcesPath, 'sample-library');
  return path.join(appRoot(), 'sample-library');
}

export function toolPath(name: string): string {
  if (app.isPackaged) return path.join(process.resourcesPath, 'tools', name);
  return path.join(appRoot(), 'tools', name);
}
