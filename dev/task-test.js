/*
 * 派活链路测试：意图判定 + 提交 + 轮询 + 降级（不依赖真 WorkBuddy）
 * 用法：node dev\task-test.js
 */
const assert = require('assert');
const http = require('http');
const { classify } = require('../app/petIntent');
const { PetTasker } = require('../app/petTask');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

let pass = 0;
const fails = [];
async function check(name, fn) {
  try { await fn(); pass++; console.log('ok   ' + name); }
  catch (e) { fails.push(name + ' :: ' + e.message); console.log('FAIL ' + name + ' :: ' + e.message); }
}

/* ---------------- 意图判定 ---------------- */

function intentChecks() {
  const tasks = [
    '帮我盯一下构建',
    '帮我跑一遍测试',
    '替我查一下日志',
    '盯着点构建',
    '跑一下测试',
    '把日志整理一下',
    '生成一份周报',
    '/task 重建索引',
    '麻烦你把打包跑一遍'
  ];
  for (const t of tasks) {
    assert.strictEqual(classify(t).task, true, '应判为任务: ' + t);
  }

  const chats = [
    '在干嘛',
    '今天累不累？',
    '帮我看看这个对不对？',
    '我在跑测试呢',
    '这个按钮怎么用',
    '你觉得哪个方案好',
    '跑不跑？',
    ''
  ];
  for (const t of chats) {
    assert.strictEqual(classify(t).task, false, '应判为闲聊: ' + t);
  }

  assert.strictEqual(classify('/task 构建').text, '构建', '/task 前缀应被剥掉');
}

/* ---------------- 假 WorkBuddy ---------------- */

function makeServer() {
  const box = { mode: 'ok', polls: 0, pollsPerTask: {}, submissions: 0 };
  const server = http.createServer((req, res) => {
    if (req.method === 'POST' && req.url.indexOf('/feilu/task') === 0) {
      box.submissions++;
      if (box.mode === 'post-404') { res.writeHead(404); res.end(''); return; }
      if (box.mode === 'not-supported') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'NOT_SUPPORTED' }));
        return;
      }
      if (box.mode === 'submit-500') { res.writeHead(500); res.end('boom'); return; }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, taskId: 't-' + box.submissions }));
      return;
    }

    if (req.method === 'GET' && req.url.indexOf('/feilu/task') === 0) {
      box.polls++;
      const id = (req.url.split('id=')[1] || '').split('&')[0];
      box.pollsPerTask[id] = (box.pollsPerTask[id] || 0) + 1;

      if (box.mode === 'poll-500') { res.writeHead(500); res.end('boom'); return; }
      if (box.mode === 'never-done') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ state: 'running' }));
        return;
      }
      if (box.mode === 'failed') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ state: 'failed', message: '编译报错 3 个' }));
        return;
      }
      // 默认：第 2 次轮询就完成
      const done = box.pollsPerTask[id] >= 2;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(done
        ? { state: 'done', result: '构建通过，用时 9 秒' }
        : { state: 'running', message: '还在跑' }));
      return;
    }

    res.writeHead(404);
    res.end('');
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve({ box, port: server.address().port, server }));
  });
}

(async () => {
  await check('意图判定：任务句与闲聊句分得开', intentChecks);

  const { box, port, server } = await makeServer();
  const make = (extra = {}, cfgExtra = {}) => {
    const updates = [];
    const t = new PetTasker(Object.assign({
      config: Object.assign({ enabled: true, host: '127.0.0.1', port, path: '/feilu/task', pollMs: 100, httpTimeoutMs: 300, timeoutMs: 5000, maxTasks: 3 }, cfgExtra),
      onUpdate: (u) => updates.push(u)
    }, extra));
    return { t, updates };
  };

  await check('提交成功拿到任务 id', async () => {
    box.mode = 'ok';
    const { t } = make();
    const r = await t.submit('帮我盯一下构建');
    assert.strictEqual(r.ok, true);
    assert.strictEqual(r.id, 't-' + box.submissions);
    t.stop();
  });

  await check('轮询从 running 到 done，只回调一次', async () => {
    box.mode = 'ok';
    box.pollsPerTask = {};
    const { t, updates } = make();
    box.mode = 'ok';
    const r = await t.submit('跑一下构建');
    assert.strictEqual(r.ok, true);
    await wait(600);
    assert.strictEqual(updates.length, 1, '应只回调一次，实际 ' + updates.length);
    assert.strictEqual(updates[0].state, 'done');
    assert.ok(updates[0].message.indexOf('构建通过') >= 0);
    t.stop();
  });

  await check('任务失败会带着原因回调', async () => {
    box.mode = 'failed';
    const { t, updates } = make();
    await t.submit('跑一下测试');
    await wait(300);
    box.mode = 'ok';
    assert.strictEqual(updates.length, 1);
    assert.strictEqual(updates[0].state, 'failed');
    assert.ok(updates[0].message.indexOf('编译报错') >= 0);
    t.stop();
  });

  await check('服务说不支持时明确标记 unsupported，退回闲聊', async () => {
    box.mode = 'not-supported';
    const { t } = make();
    const r = await t.submit('帮我盯一下构建');
    box.mode = 'ok';
    assert.strictEqual(r.ok, false);
    assert.strictEqual(r.unsupported, true);
    t.stop();
  });

  await check('提交挂 500 不算 unsupported，只报失败', async () => {
    box.mode = 'submit-500';
    const { t } = make();
    const r = await t.submit('帮我盯一下构建');
    box.mode = 'ok';
    assert.strictEqual(r.ok, false);
    assert.strictEqual(r.unsupported, undefined);
    assert.strictEqual(r.reason, 'HTTP 500');
    t.stop();
  });

  await check('接口不存在（404）按"不会接活"处理', async () => {
    box.mode = 'post-404';
    const { t } = make();
    const r = await t.submit('帮我盯一下构建');
    box.mode = 'ok';
    assert.strictEqual(r.ok, false);
    assert.strictEqual(r.unsupported, true);
    assert.strictEqual(r.reason, 'NO_ENDPOINT');
    t.stop();
  });

  await check('永远跑不完的任务到点判超时', async () => {
    box.mode = 'never-done';
    const { t, updates } = make({}, { pollMs: 100, timeoutMs: 400 });
    await t.submit('盯一下构建');
    await wait(900);
    box.mode = 'ok';
    assert.strictEqual(updates.length, 1);
    assert.strictEqual(updates[0].state, 'failed');
    assert.strictEqual(updates[0].message, 'TIMEOUT');
    t.stop();
  });

  await check('轮询连续 5 次网络失败就判掉线，不无限重试', async () => {
    box.mode = 'poll-500';
    const { t, updates } = make();
    await t.submit('盯一下构建');
    await wait(900);
    box.mode = 'ok';
    assert.strictEqual(updates.length, 1);
    assert.strictEqual(updates[0].message, 'NETWORK');
    t.stop();
  });

  await check('同时最多 3 个任务，超了直接拒', async () => {
    box.mode = 'never-done';
    const { t } = make();
    for (let i = 0; i < 3; i++) {
      const r = await t.submit('任务' + i);
      assert.strictEqual(r.ok, true, '第 ' + (i + 1) + ' 个应接');
    }
    const r4 = await t.submit('任务4');
    assert.strictEqual(r4.ok, false);
    assert.strictEqual(r4.reason, 'TOO_MANY');
    t.stop();
    box.mode = 'ok';
  });

  await check('未启用时不发请求', async () => {
    box.mode = 'ok';
    const before = box.submissions;
    const { t } = make({}, { enabled: false });
    const r = await t.submit('帮我盯一下构建');
    assert.strictEqual(r.reason, 'DISABLED');
    assert.strictEqual(box.submissions, before);
    t.stop();
  });

  await check('stop 之后不再轮询', async () => {
    box.mode = 'never-done';
    const { t } = make();
    await t.submit('盯一下构建');
    await wait(200);
    t.stop();
    const before = box.polls;
    await wait(400);
    assert.strictEqual(box.polls, before, 'stop 之后不该再有轮询');
    box.mode = 'ok';
  });

  server.close();
  console.log('\n---- ' + pass + ' passed, ' + fails.length + ' failed ----');
  if (fails.length) { console.log(fails.join('\n')); process.exit(1); }
})();
