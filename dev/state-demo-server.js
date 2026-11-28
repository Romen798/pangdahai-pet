/*
 * state-demo-server.js —— 本地假的 WorkBuddy 状态接口，只为验证状态可视。
 * 用法：node dev\state-demo-server.js
 * 环境变量：DSH_DEMO_PORT（默认 7451）、DSH_DEMO_KIND（默认 build）、DSH_DEMO_LABEL
 * 不连真实 WorkBuddy，不改用户数据；验证完 Ctrl+C 关掉即可。
 */
'use strict';

const http = require('http');

const PORT = Number(process.env.DSH_DEMO_PORT) || 7451;
const KIND = String(process.env.DSH_DEMO_KIND || 'build');
const LABEL = String(process.env.DSH_DEMO_LABEL || '正在构建桌宠');
const PROGRESS = Number(process.env.DSH_DEMO_PROGRESS || 40);

function payload() {
  return {
    ok: true,
    state: 'working',
    message: '演示：' + LABEL,
    activity: {
      kind: KIND,
      label: LABEL,
      progress: Number.isFinite(PROGRESS) ? PROGRESS : null,
      ttlMs: 600000,
      source: 'workbuddy'
    },
    ts: Date.now()
  };
}

const server = http.createServer((req, res) => {
  if (req.url === '/feilu/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, hasAskRoute: false }));
    return;
  }
  if (req.url === '/feilu/state') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(payload()));
    return;
  }
  res.writeHead(404);
  res.end('not found');
});

server.listen(PORT, '127.0.0.1', () => {
  console.log('[demo] listening on 127.0.0.1:' + PORT + ' kind=' + KIND);
});
