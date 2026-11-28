/*
 * 对话客户端测试（本地假服务，不依赖真 WorkBuddy）
 * 用法：node dev\chat-test.js
 */
const assert = require('assert');
const http = require('http');
const { PetChat } = require('../app/petChat');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

let pass = 0;
const fails = [];
async function check(name, fn) {
  try { await fn(); pass++; console.log('ok   ' + name); }
  catch (e) { fails.push(name + ' :: ' + e.message); console.log('FAIL ' + name + ' :: ' + e.message); }
}

function makeServer() {
  const box = { mode: 'reply', hits: 0, lastText: '', lastBody: null };
  const server = http.createServer((req, res) => {
    box.hits++;
    let buf = '';
    req.on('data', (c) => { buf += c; });
    req.on('end', () => {
      try {
        box.lastBody = JSON.parse(buf);
        box.lastText = String(box.lastBody.text || '');
      } catch (e) { box.lastBody = null; box.lastText = ''; }
      if (box.mode === 'hang') return;                       // 不响应，测超时
      if (box.mode === '500') { res.writeHead(500); res.end('boom'); return; }
      if (box.mode === 'notok') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'MODEL_DOWN', message: '模型没起来' }));
        return;
      }
      if (box.mode === 'empty') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, reply: '   ' }));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, reply: '收到：「' + box.lastText + '」。这条我记下了。', model: 'fake' }));
    });
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve({ box, port: server.address().port, server }));
  });
}

(async () => {
  const { box, port, server } = await makeServer();

  let clock = Date.now();
  const make = (extra = {}) => new PetChat(Object.assign({
    now: () => clock,
    config: { enabled: true, host: '127.0.0.1', port, path: '/feilu/ask', timeoutMs: 400 }
  }, extra));

  await check('正常一问一答', async () => {
    box.mode = 'reply';
    const c = make();
    const r = await c.ask('在干嘛');
    assert.strictEqual(r.ok, true, '应成功');
    assert.ok(r.reply.indexOf('在干嘛') >= 0, '回复应带回原文');
    assert.strictEqual(box.lastText, '在干嘛', '请求体应带 text');
    assert.strictEqual(c.fail, 0);
  });

  await check('服务返回 ok:false 当作离线，并记一次失败', async () => {
    box.mode = 'notok';
    const c = make();
    const r = await c.ask('试试');
    assert.strictEqual(r.ok, false);
    assert.strictEqual(r.reason, 'MODEL_DOWN');
    assert.strictEqual(c.fail, 1);
  });

  await check('HTTP 500 当作离线', async () => {
    box.mode = '500';
    const c = make();
    const r = await c.ask('试试');
    assert.strictEqual(r.ok, false);
    assert.strictEqual(r.reason, 'HTTP 500');
  });

  await check('空回复不当成成功', async () => {
    box.mode = 'empty';
    const c = make();
    const r = await c.ask('试试');
    assert.strictEqual(r.ok, false);
    assert.strictEqual(r.reason, 'EMPTY_REPLY');
  });

  await check('超时不卡住，落离线', async () => {
    box.mode = 'hang';
    const c = make({ config: { enabled: true, host: '127.0.0.1', port, path: '/feilu/ask', timeoutMs: 300 } });
    const t0 = Date.now();
    const r = await c.ask('还在吗');
    const dt = Date.now() - t0;
    assert.strictEqual(r.ok, false);
    assert.strictEqual(r.reason, 'TIMEOUT');
    assert.ok(dt < 1500, '应在超时后很快返回，实际 ' + dt + 'ms');
  });

  await check('连续失败 3 次后进入 10 分钟冷却，第 4 次不发请求', async () => {
    box.mode = '500';
    const c = make();
    for (let i = 0; i < 3; i++) await c.ask('任务' + i);
    assert.strictEqual(c.fail, 3);
    const hitsBefore = box.hits;
    box.mode = 'reply';
    const r = await c.ask('第4次');
    assert.strictEqual(r.ok, false);
    assert.strictEqual(r.reason, 'COOLDOWN', '第 4 次应直接拦掉');
    assert.strictEqual(box.hits, hitsBefore, '冷却期不该再发请求');
    assert.strictEqual(c.stats().cooling, true);
  });

  await check('冷却到期后恢复，fail 归零', async () => {
    box.mode = 'reply';
    const c = make();
    clock += 10 * 60 * 1000 + 1000;
    const r = await c.ask('冷却过了吗');
    assert.strictEqual(r.ok, true, '冷却结束后应能再问');
    assert.strictEqual(c.fail, 0);
    assert.strictEqual(c.stats().cooling, false);
  });

  await check('空文本不发请求', async () => {
    const c = make();
    const hitsBefore = box.hits;
    const r = await c.ask('   ');
    assert.strictEqual(r.reason, 'EMPTY');
    assert.strictEqual(box.hits, hitsBefore);
  });

  await check('未启用不发请求', async () => {
    const c = make({ config: { enabled: false, host: '127.0.0.1', port, path: '/feilu/ask', timeoutMs: 400 } });
    const hitsBefore = box.hits;
    const r = await c.ask('在吗');
    assert.strictEqual(r.reason, 'DISABLED');
    assert.strictEqual(box.hits, hitsBefore);
  });

  await check('同一时刻只跑一个请求，连按回车不重复发', async () => {
    box.mode = 'reply';
    const c = make();
    const p1 = c.ask('一');
    const r2 = await c.ask('二');
    assert.strictEqual(r2.reason, 'BUSY');
    const r1 = await p1;
    assert.strictEqual(r1.ok, true);
  });

  await check('超过 200 字截断，不把长文打给服务', async () => {
    box.mode = 'reply';
    const c = make();
    const r = await c.ask('啊'.repeat(500));
    assert.strictEqual(r.ok, true);
    assert.strictEqual(box.lastText.length, 200);
  });

  await check('context 随请求一起发出去，服务能读到状态与历史', async () => {
    box.mode = 'reply';
    const c = make();
    const ctx = {
      state: 'working', mood: 62, hour: 15, weekday: 3,
      history: [{ q: '在干嘛', a: '改对话入口' }]
    };
    const r = await c.ask('还卡着吗', ctx);
    assert.strictEqual(r.ok, true);
    assert.ok(box.lastBody.context, 'body 应带 context');
    assert.strictEqual(box.lastBody.context.state, 'working');
    assert.strictEqual(box.lastBody.context.mood, 62);
    assert.strictEqual(box.lastBody.context.history.length, 1);
  });

  await check('没有 context 时不硬塞字段，老服务照样能用', async () => {
    box.mode = 'reply';
    const c = make();
    const r = await c.ask('在吗');
    assert.strictEqual(r.ok, true);
    assert.strictEqual(box.lastBody.context, undefined);
    assert.strictEqual(box.lastBody.timeoutMs, 400);
  });

  server.close();
  console.log('\n---- ' + pass + ' passed, ' + fails.length + ' failed ----');
  if (fails.length) { console.log(fails.join('\n')); process.exit(1); }
})();
