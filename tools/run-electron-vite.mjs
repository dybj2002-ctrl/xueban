#!/usr/bin/env node
// 启动 electron-vite 的包装脚本：
// 1) 清掉可能从 IDE/宿主继承的 ELECTRON_RUN_AS_NODE（否则 Electron 会以 Node 模式运行）
// 2) 保持 stdio 透传，退出码透传
import spawn from 'cross-spawn';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const cli = path.join(root, 'node_modules', 'electron-vite', 'bin', 'electron-vite.js');
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;

const child = spawn(process.execPath, [cli, ...args], { cwd: root, env, stdio: 'inherit' });
child.on('exit', (code, signal) => {
  if (signal) process.kill(process.pid, signal);
  else process.exit(code ?? 1);
});
child.on('error', (err) => {
  console.error('[run-electron-vite] 启动失败：', err);
  process.exit(1);
});
