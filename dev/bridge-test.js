/*
 * WorkBuddy 状态桥测试（本地起一个假服务，不依赖真 WorkBuddy）
 * 用法：node dev\bridge-test.js
 */
const assert = require('assert');
const http = require('http');
const { PetBridge } = require('../app/petBridge');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

let pass = 0;
const fails = [];
async function check(name, fn) {
  try { await fn(); pass++; console.log('ok   ' + name); }
  catch (e) { fails.push(name + ' :: ' + e.message); console.log('FAIL ' + name + ' :: ' + e.message); }
}

// 可控的假 WorkBuddy：body 与 statusCode 都能随时改
function makeServer() {
  const box = { statusCode: 200, stateCode: null, body: JSON.stringify({ state: 'working', message: '正在改 main.js' }), hang: false, hits: 0 };
  const server = http.createServer((req, res) => {
    box.hits++;
    if (box.hang) return;                    // 不响应，用来测超时
    if (box.stateCode && req.url.indexOf('/feilu/state') === 0) {
      res.writeHead(box.stateCode, { 'Content-Type': 'application/json' });
      res.end('');
      return;
    }
    res.writeHead(box.statusCode, { 'Content-Type': 'application/json' });
    res.end(box.body);
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve({ box, port: server.address().port, server }));
  });
}

(async () => {
  const { box, port, server } = await makeServer();
  const make = (extra = {}) => new PetBridge(Object.assign({
    config: { enabled: true, host: '127.0.0.1', port, path: '/feilu/state', intervalMs: 100, timeoutMs: 200, missingRetryMs: 300 }
  }, extra));

  await check('连上后收到 working 状态与 message', async () => {
    const states = [];
    const statuses = [];
    const b = make({ onState: (p) => states.push(p), onStatus: (s) => statuses.push(s) });
    b.start();
    await wait(400);
    assert.ok(states.length >= 1, '应至少收到一次状态');
    assert.strictEqual(states[0].state, 'working');
    assert.strictEqual(states[0].message, '正在改 main.js');
    assert.strictEqual(b.status, 'ok');
    b.stop();
    assert.ok(statuses.some((s) => s.status === 'ok'));
  });

  await check('同一状态重复拉取不重复回调', async () => {
    const states = [];
    const b = make({ onState: (p) => states.push(p) });
    b.start();
    await wait(600);        // 100ms 间隔，应该请求 5 次左右
    b.stop();
    assert.strictEqual(states.length, 1, '同状态应只推一次，实际 ' + states.length);
  });

  await check('状态变化才再推一次', async () => {
    const states = [];
    const b = make({ onState: (p) => states.push(p) });
    box.body = JSON.stringify({ state: 'working', message: '第一步' });
    b.start();
    await wait(300);
    box.body = JSON.stringify({ state: 'done', message: '完事了' });
    await wait(500);
    b.stop();
    assert.ok(states.length >= 2, '状态变化应触发第二次，实际 ' + states.length);
    assert.strictEqual(states[states.length - 1].state, 'done');
  });

  await check('HTTP 500 -> down，且记录失败次数', async () => {
    box.body = '{}';
    box.statusCode = 500;
    const statuses = [];
    const b = make({ onStatus: (s) => statuses.push(s) });
    b.start();
    await wait(250);
    assert.strictEqual(b.status, 'down', '状态应为 down');
    assert.ok(b.fail >= 1, '应记录失败次数');
    assert.ok(statuses.some((s) => s.status === 'down'));
    b.stop();
  });

  await check('没有 /feilu/state 时转 chat-only，不刷失败', async () => {
    box.statusCode = 200;
    box.body = JSON.stringify({ ok: true, service: 'feilu-boss', hasAskRoute: true });
    box.stateCode = 404;
    const b = make();
    b.start();
    await wait(400);
    assert.strictEqual(b.status, 'chat-only', '应标记 chat-only');
    assert.strictEqual(b.fail, 0, '404 不该算连接失败');
    const hits = box.hits;
    await wait(400);
    assert.ok(box.hits - hits <= 1, '缺接口时不该频繁重试，实际多了 ' + (box.hits - hits));
    b.stop();
    box.stateCode = null;
  });

  await check('接口补上之后能自己恢复成 ok', async () => {
    box.body = JSON.stringify({ state: 'idle', message: '闲' });
    box.statusCode = 200;
    box.stateCode = 404;
    const states = [];
    const b = make({ onState: (p) => states.push(p) });
    b.start();
    await wait(350);
    assert.strictEqual(b.status, 'chat-only');
    box.stateCode = null;                 // 模拟 lead 把接口加上了
    await wait(700);
    assert.strictEqual(b.status, 'ok', '应自动恢复');
    assert.ok(states.length >= 1, '恢复后应收到状态');
    b.stop();
  });

  await check('返回 ok:false -> down(NOT_OK)，不误判为正常', async () => {
    box.statusCode = 200;
    box.body = JSON.stringify({ ok: false, error: 'NO_ADAPTER' });
    const b = make();
    b.start();
    await wait(250);
    assert.strictEqual(b.status, 'down');
    assert.strictEqual(b.lastStatusMsg, 'NO_ADAPTER');
    b.stop();
  });

  await check('服务不响应 -> 超时降级，不卡住', async () => {
    box.hang = true;
    const b = make();
    b.start();
    await wait(700);
    assert.strictEqual(b.status, 'down', '超时应降级为 down');
    b.stop();
  });

  await check('未启用时一个请求都不发', async () => {
    box.hang = false;
    box.statusCode = 200;
    box.body = JSON.stringify({ state: 'idle' });
    const before = box.hits;
    const b = new PetBridge({ config: { enabled: false, host: '127.0.0.1', port } });
    b.start();
    await wait(250);
    b.stop();
    assert.strictEqual(box.hits, before, '未启用不该发请求');
    assert.strictEqual(b.status, 'off');
  });

  server.close();
  console.log('');
  console.log('---- ' + pass + ' passed, ' + fails.length + ' failed ----');
  process.exit(fails.length ? 1 : 0);
})();
