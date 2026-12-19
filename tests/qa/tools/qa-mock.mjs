#!/usr/bin/env node
// QA 独立 mock agent（零依赖）。与 tools/mock-agent.mjs 独立，用于「有状态」的失败/取消/重试场景：
//   node tests/qa/tools/qa-mock.mjs --state <file> [--fail-calls 1] [--hang-calls 1] [--delay 200] [--chunks 3]
//   --state       计数器文件（每次调用 +1），用于让「第 N 次调用」失败/挂起、后续调用成功
//   --fail-calls  前 N 次调用 exit 1
//   --hang-calls  前 N 次调用输出后挂起 10 分钟（验证取消/超时）
//   --delay       每段间隔 ms；--chunks 段数；--log 追加一行 JSON 记录调用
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
const str = (k, d = '') => {
  const i = argv.indexOf(k);
  return i >= 0 && i + 1 < argv.length ? String(argv[i + 1]) : d;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let prompt = '';

// 调用计数
let callIndex = 1;
const stateFile = str('--state');
if (stateFile) {
  try {
    const raw = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
    callIndex = Number(raw.count || 0) + 1;
    fs.writeFileSync(stateFile, JSON.stringify({ count: callIndex }), 'utf8');
  } catch {
    callIndex = 1;
    try {
      fs.writeFileSync(stateFile, JSON.stringify({ count: 1 }), 'utf8');
    } catch {
      // ignore
    }
  }
}


process.stdin.setEncoding('utf8');
for await (const chunk of process.stdin) prompt += chunk;


const logFile = str('--log');
if (logFile) {
  try {
    fs.appendFileSync(logFile, JSON.stringify({ t: Date.now(), callIndex, prompt }) + '\n');
  } catch {
    // ignore
  }
}

const qMatch = /【用户的问题】\s*\n?([\s\S]*)$/.exec(prompt);
const question = (qMatch ? qMatch[1] : prompt).trim().replace(/\s+/g, ' ').slice(0, 40);
const chunks = Math.max(1, Math.round(num('--chunks', 3)));
const delay = Math.max(0, Math.round(num('--delay', 200)));
const failCalls = Math.round(num('--fail-calls', 0));
const hangCalls = Math.round(num('--hang-calls', 0));

for (let i = 0; i < chunks; i++) {
  process.stdout.write(`QA段 ${i + 1}/${chunks}（第${callIndex}次调用）：关于「${question}」\n`);
  if (i < chunks - 1 && delay > 0) await sleep(delay);
}

if (callIndex <= hangCalls) {
  await sleep(600000);
}
if (callIndex <= failCalls) {
  process.stderr.write(`qa-mock: simulated failure on call ${callIndex}\n`);
  process.exit(1);
}
process.exit(0);
