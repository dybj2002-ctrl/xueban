#!/usr/bin/env node
// 学伴 mock agent（零依赖）：读 stdin 的 prompt，按 --chunks/--delay 分段输出到 stdout。
// 用法：node tools/mock-agent.mjs [--delay 400] [--chunks 3] [--fail] [--hang] [--empty]
//        [--log <file>] [--marker <id>]
//   --fail   输出最后一段后 exit 1
//   --hang   输出最后一段后挂起 10 分钟（验证超时/取消与进程被杀）
//   --empty  不输出直接 exit 0
//   --log    每次调用追加一行 JSON 到日志（验证"入队未发送时不发生调用"）
//   --marker 在输出中带上标记（验证回答与问题对应不串位）
import fs from 'node:fs';

const argv = process.argv.slice(2);
const num = (k, d) => {
  const i = argv.indexOf(k);
  if (i >= 0 && i + 1 < argv.length) {
    const n = Number(argv[i + 1]);
    if (Number.isFinite(n)) return n;
  }
  return d;
};
const has = (k) => argv.includes(k);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let prompt = '';
process.stdin.setEncoding('utf8');
for await (const chunk of process.stdin) prompt += chunk;

const logIdx = argv.indexOf('--log');
if (logIdx >= 0 && argv[logIdx + 1]) {
  try {
    fs.appendFileSync(argv[logIdx + 1], JSON.stringify({ t: Date.now(), prompt }) + '\n');
  } catch {
    // 日志写失败不影响回答
  }
}

if (has('--empty')) process.exit(0);

const chunks = Math.max(1, Math.round(num('--chunks', 3)));
const delay = Math.max(0, Math.round(num('--delay', 400)));
const markerIdx = argv.indexOf('--marker');
const marker = markerIdx >= 0 && argv[markerIdx + 1] ? String(argv[markerIdx + 1]) : '';

const qMatch = /【用户的问题】\s*\n?([\s\S]*)$/.exec(prompt);
const question = (qMatch ? qMatch[1] : prompt).trim().replace(/\s+/g, ' ').slice(0, 60);
const quoteMatch = /【原文片段】\s*\n?([^\n]*)/.exec(prompt);
const quote = (quoteMatch ? quoteMatch[1] : '').trim().slice(0, 30);

for (let i = 0; i < chunks; i++) {
  const tag = marker ? `【${marker}】` : '';
  const line = `第 ${i + 1}/${chunks} 段${tag}：关于「${question}」的回答片段（原文：「${quote}」）。\n`;
  process.stdout.write(line);
  const waitMore = i < chunks - 1 || has('--hang') || has('--fail');
  if (waitMore && delay > 0) await sleep(delay);
}

if (has('--fail')) {
  process.stderr.write('mock agent: simulated failure (exit 1)\n');
  process.exit(1);
}
if (has('--hang')) {
  await sleep(600000);
}
process.exit(0);
