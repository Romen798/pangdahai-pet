/*
 * hook 转发脚本：给 WorkBuddy / Claude Code 这类支持 hook 的工具当命令用。
 *
 * 它从 stdin 读 hook 的 JSON，原样 POST 给本机桌宠，然后立刻退出 ——
 * hook 是同步的，慢一点就会卡住对方的工具调用。
 *
 * 用法（在 settings.json 的 hooks 里）：
 *   node <仓库>\tools\hook-push.js
 *
 * 自定义端口：环境变量 DSH_HOOK_PORT；口令：DSH_HOOK_TOKEN。
 * 打不通一律 exit 0 —— 桌宠没开着不该让 WorkBuddy 报错。
 */
'use strict';

const http = require('http');

const PORT = Number(process.env.DSH_HOOK_PORT) || 7452;
let input = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (c) => { input += c; if (input.length > 48 * 1024) input = input.slice(0, 48 * 1024); });
process.stdin.on('end', send);
process.stdin.on('error', () => process.exit(0));
// 有些工具不给 stdin 就直接结束了，兜一下
setTimeout(() => send(), 50);
let sent = false;

function send() {
  if (sent) return;
  sent = true;
  const body = input.trim();
  if (!body) return process.exit(0);

  const req = http.request({
    host: '127.0.0.1',
    port: PORT,
    path: '/hook',
    method: 'POST',
    timeout: 800,
    headers: Object.assign(
      { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) },
      process.env.DSH_HOOK_TOKEN ? { 'x-dsh-token': process.env.DSH_HOOK_TOKEN } : {}
    )
  }, (res) => { res.resume(); res.on('end', () => process.exit(0)); });
  req.on('error', () => process.exit(0));
  req.on('timeout', () => { req.destroy(); process.exit(0); });
  req.end(body);
}
