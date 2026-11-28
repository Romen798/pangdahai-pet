/*
 * 连接自检测试：把四种现实情况都模拟一遍
 * 用法：node dev\probe-test.js
 */
const assert = require('assert');
const http = require('http');
const { probe } = require('../app/petProbe');

let pass = 0;
const fails = [];
async function check(name, fn) {
  try { await fn(); pass++; console.log('ok   ' + name); }
  catch (e) { fails.push(name + ' :: ' + e.message); console.log('FAIL ' + name + ' :: ' + e.message); }
}

function serve(box) {
  const server = http.createServer((req, res) => {
    if (req.url.indexOf('/feilu/health') === 0 && box.health !== null) {
      res.writeHead(box.health.code, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(box.health.body));
      return;
    }
    if (req.url.indexOf('/feilu/state') === 0 && box.state !== null) {
      res.writeHead(box.state.code, { 'Content-Type': 'application/json' });
      res.end(box.state.code === 200 ? JSON.stringify(box.state.body) : '');
      return;
    }
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: false, error: 'NOT_FOUND' }));
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port }));
  });
}

(async () => {
  await check('服务没开：判定连不上', async () => {
    const { server, port } = await serve({ health: null, state: null });
    server.close();
    await new Promise((r) => setTimeout(r, 100));
    const r = await probe({ host: '127.0.0.1', port, timeoutMs: 500 });
    assert.strictEqual(r.reachable, false);
    assert.strictEqual(r.verdict, '连不上服务');
  });

  await check('只有 health 和 ask：对话可用、状态未提供', async () => {
    const { server, port } = await serve({
      health: { code: 200, body: { ok: true, service: 'feilu-boss', version: '0.2.0', hasAskRoute: true } },
      state: { code: 404, body: null }
    });
    const r = await probe({ host: '127.0.0.1', port, timeoutMs: 500 });
    assert.strictEqual(r.healthOk, true);
    assert.strictEqual(r.askOk, true);
    assert.strictEqual(r.stateMissing, true);
    assert.strictEqual(r.verdict, '对话可用，状态接口未提供');
    server.close();
  });

  await check('health 正常但 hasAskRoute=false：没配模型', async () => {
    const { server, port } = await serve({
      health: { code: 200, body: { ok: true, hasAskRoute: false, routes: [] } },
      state: { code: 404, body: null }
    });
    const r = await probe({ host: '127.0.0.1', port, timeoutMs: 500 });
    assert.strictEqual(r.askOk, false);
    assert.strictEqual(r.verdict, '服务在，但没配模型');
    server.close();
  });

  await check('health + state 都在：全可用', async () => {
    const { server, port } = await serve({
      health: { code: 200, body: { ok: true, hasAskRoute: true, service: 'feilu-boss', version: '0.3.0' } },
      state: { code: 200, body: { state: 'working' } }
    });
    const r = await probe({ host: '127.0.0.1', port, timeoutMs: 500 });
    assert.strictEqual(r.stateOk, true);
    assert.strictEqual(r.verdict, '对话 + 状态都可用');
    server.close();
  });

  console.log('\n---- ' + pass + ' passed, ' + fails.length + ' failed ----');
  if (fails.length) { console.log(fails.join('\n')); process.exit(1); }
})();
