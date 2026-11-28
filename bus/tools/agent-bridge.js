#!/usr/bin/env node
/*
 * 远端半自动桥
 * 在 192.168.1.29 上运行：轮询 to-remote/，认领新消息，
 * 有配置命令就执行并回写结果，没配置就只打印等人工处理。
 *
 * 用法：node agent-bridge.js [--interval 5]
 */
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const INBOX = path.join(ROOT, 'to-remote');
const OUT = path.join(ROOT, 'to-local');
const WORKING = path.join(ROOT, 'working');
const DONE = path.join(ROOT, 'done');
const CMD_FILE = path.join(ROOT, 'agent-command.txt');

for (const d of [INBOX, OUT, WORKING, DONE]) fs.mkdirSync(d, { recursive: true });

const args = process.argv.slice(2);
const iIdx = args.indexOf('--interval');
const INTERVAL = (iIdx >= 0 ? Number(args[iIdx + 1]) : 5) * 1000;

function stamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + '-' +
    p(d.getHours()) + p(d.getMinutes()) + p(d.getSeconds());
}

function readJson(f) {
  try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { return null; }
}

function loadCommand() {
  try {
    const raw = fs.readFileSync(CMD_FILE, 'utf8');
    for (const line of raw.split(/\r?\n/)) {
      const t = line.trim();
      if (t && !t.startsWith('#')) return t;
    }
  } catch (e) { /* 没配置 */ }
  return null;
}

function reply(msg, resultText) {
  const id = stamp() + '-' + Math.random().toString(36).slice(2, 8);
  const m = {
    id,
    from: 'remote',
    to: 'local',
    type: 'reply',
    subject: '回：' + msg.subject,
    body: resultText || '',
    replyTo: msg.id,
    status: 'new',
    createdAt: new Date().toISOString(),
    claimedBy: null,
    claimedAt: null,
    result: null
  };
  const target = path.join(OUT, id + '.json');
  const tmp = target + '.' + process.pid + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(m, null, 2), 'utf8');
  fs.renameSync(tmp, target);
  console.log('  → 已回复 ' + id);
}

function claim(name) {
  const from = path.join(INBOX, name);
  const to = path.join(WORKING, name);
  try {
    fs.renameSync(from, to);
  } catch (e) {
    return null;
  }
  const m = readJson(to);
  if (m) {
    m.status = 'working';
    m.claimedBy = 'remote';
    m.claimedAt = new Date().toISOString();
    fs.writeFileSync(to, JSON.stringify(m, null, 2), 'utf8');
  }
  return m;
}

function finish(id, status, result) {
  const f = path.join(WORKING, id + '.json');
  const m = readJson(f);
  if (!m) return;
  m.status = status;
  m.result = result || '';
  m.finishedAt = new Date().toISOString();
  fs.writeFileSync(f, JSON.stringify(m, null, 2), 'utf8');
  fs.renameSync(f, path.join(DONE, id + '.json'));
}

function handle(m) {
  console.log('');
  console.log('=== 认领 ' + m.id + ' ===');
  console.log('主题: ' + m.subject);
  console.log((m.body || '').slice(0, 600));

  const cmd = loadCommand();
  if (!cmd) {
    console.log('  (agent-command.txt 没有配置命令，消息保留在 working/，等人工处理)');
    return;
  }

  const prompt = '主题: ' + m.subject + '\n\n' + (m.body || '');
  const line = cmd.replace(/\{prompt\}/g, prompt.replace(/"/g, '\\"'));
  console.log('  执行: ' + line.slice(0, 120));

  execFile('cmd.exe', ['/c', line], { timeout: 10 * 60 * 1000, maxBuffer: 32 * 1024 * 1024 }, (err, stdout, stderr) => {
    const out = (stdout || '').trim();
    const errOut = (stderr || '').trim();
    if (err) {
      console.log('  失败: ' + err.message);
      finish(m.id, 'failed', (errOut || err.message).slice(0, 4000));
      reply(m, '失败：' + (errOut || err.message).slice(0, 2000));
      return;
    }
    console.log('  完成，输出 ' + out.length + ' 字符');
    finish(m.id, 'done', out.slice(0, 8000));
    reply(m, out.slice(0, 4000));
  });
}

console.log('监听 ' + INBOX + '，每 ' + INTERVAL / 1000 + ' 秒一次');
console.log(loadCommand() ? '自动模式：已配置命令' : '半自动模式：未配置命令，只打印');

setInterval(() => {
  let names = [];
  try { names = fs.readdirSync(INBOX).filter((n) => n.endsWith('.json')); } catch (e) { return; }
  if (names.length === 0) return;
  names.sort();
  for (const n of names) {
    const m = claim(n);
    if (m) handle(m);
  }
}, INTERVAL);
