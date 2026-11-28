/*
 * agent hook：事件表 + 路由 + 本地接收器。
 * 用法：node dev\agent-test.js
 */
'use strict';

const assert = require('assert');
const http = require('http');
const path = require('path');
const { PetEngine } = require('../app/petState');
const registry = require('../app/agents/registry');
const { HookServer } = require('../app/hookServer');

let pass = 0;
const fails = [];
function check(name, fn) {
  try { fn(); pass++; console.log('ok   ' + name); }
  catch (e) { fails.push(name + ' :: ' + e.message); console.log('FAIL ' + name + ' :: ' + e.message); }
}

check('注册表：WorkBuddy 在，事件表齐全', () => {
  const a = registry.get('workbuddy');
  assert.ok(a, '没有 workbuddy');
  ['SessionStart', 'UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'Stop', 'SessionEnd', 'Notification']
    .forEach((ev) => assert.ok(a.eventMap[ev], '缺事件 ' + ev));
  assert.deepStrictEqual(registry.list().map((x) => x.id), ['workbuddy']);
});

check('SessionStart → idle，带一条「接上了」徽标', () => {
  const r = registry.route('workbuddy', { hook_event_name: 'SessionStart' });
  assert.strictEqual(r.state, 'idle');
  assert.strictEqual(r.activity.label, 'WorkBuddy 接上了');
  assert.strictEqual(r.activity.source, 'workbuddy');
  assert.ok(r.activity.ttlMs > 0, '活动必须有 TTL');
});

check('UserPromptSubmit → thinking', () => {
  const r = registry.route('workbuddy', { hook_event_name: 'UserPromptSubmit', prompt: '随便' });
  assert.strictEqual(r.state, 'thinking');
  assert.strictEqual(r.activity.kind, 'chat');
});

check('PreToolUse 按工具名给 kind：「正在用 Bash」→ build', () => {
  const r = registry.route('workbuddy', { hook_event_name: 'PreToolUse', tool_name: 'Bash' });
  assert.strictEqual(r.state, 'working');
  assert.strictEqual(r.activity.kind, 'build');
  assert.strictEqual(r.activity.label, '正在用 Bash');
  const r2 = registry.route('workbuddy', { hook_event_name: 'PreToolUse', tool_name: 'Read' });
  assert.strictEqual(r2.activity.kind, 'search');
});

check('不认识的工具 → custom，不猜', () => {
  const r = registry.route('workbuddy', { hook_event_name: 'PreToolUse', tool_name: 'Frobnicate' });
  assert.strictEqual(r.activity.kind, 'custom');
});

check('Stop → idle + done 徽标；StopFailure → error', () => {
  const a = registry.route('workbuddy', { hook_event_name: 'Stop' });
  assert.strictEqual(a.state, 'idle');
  assert.strictEqual(a.activity.kind, 'done');
  const b = registry.route('workbuddy', { hook_event_name: 'StopFailure' });
  assert.strictEqual(b.state, 'error');
});

check('SessionEnd → sleepy，并要求清掉活动', () => {
  const r = registry.route('workbuddy', { hook_event_name: 'SessionEnd' });
  assert.strictEqual(r.state, 'sleepy');
  assert.strictEqual(r.clearActivity, true);
});

check('认不出的事件 / 来源 → null，不乱摆表情', () => {
  assert.strictEqual(registry.route('workbuddy', { hook_event_name: 'Nope' }), null);
  assert.strictEqual(registry.route('unknown-agent', { hook_event_name: 'Stop' }), null);
  assert.strictEqual(registry.route('workbuddy', {}), null);
});

check('事件里的脏字符被清掉，超长截断', () => {
  const r = registry.route('workbuddy', { hook_event_name: 'PreToolUse', tool_name: 'X\u0000'.repeat(40) });
  assert.ok(!r.activity.label.includes('\u0000'));
  assert.ok(r.activity.label.length <= 40);
});

check('状态机吃 agent 事件：换表情 + 换徽标，来源跟着走', () => {
  const engine = new PetEngine();
  const r = engine.push('agent', {
    state: 'working', message: '',
    activity: { kind: 'build', label: '正在用 Bash', source: 'workbuddy' }
  });
  assert.strictEqual(r.state, 'working');
  assert.strictEqual(engine.activity.label, '正在用 Bash');
  assert.strictEqual(engine.activity.source, 'workbuddy');
  // 一轮结束：清掉活动、回到 idle
  const e = engine.push('agent', { state: 'sleepy', clearActivity: true });
  assert.strictEqual(e.state, 'sleepy');
  assert.strictEqual(engine.activity, null);
});

check('状态机只认白名单：乱传的 state 落到 idle', () => {
  const engine = new PetEngine();
  const r = engine.push('agent', { state: 'dancing' });
  assert.strictEqual(r.state, 'idle');
});

/* ---------- 接收器：真起一个服务，用真 HTTP 打 ---------- */

function post(port, body, headers) {
  return new Promise((resolve, reject) => {
    const data = JSON.stringify(body);
    const req = http.request({
      host: '127.0.0.1', port, path: '/hook', method: 'POST',
      headers: Object.assign({ 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) }, headers || {})
    }, (res) => {
      let out = '';
      res.on('data', (c) => { out += c; });
      res.on('end', () => resolve({ status: res.statusCode, body: out ? JSON.parse(out) : null }));
    });
    req.on('error', reject);
    req.end(data);
  });
}

function get(port, p) {
  return new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port, path: p }, (res) => {
      let out = '';
      res.on('data', (c) => { out += c; });
      res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(out) }));
    }).on('error', reject);
  });
}

(async () => {
  const seen = [];
  const srv = new HookServer({ port: 17452, onEvent: (m) => seen.push(m), log: () => {}, token: 'k' });
  srv.start();
  await new Promise((r) => setTimeout(r, 120));

  try {
    const bad = await post(17452, { hook_event_name: 'Stop' }, {});
    assert.strictEqual(bad.status, 401, '没带 token 要 401');

    const ok = await post(17452, { hook_event_name: 'PreToolUse', tool_name: 'Edit' }, { 'x-dsh-token': 'k' });
    assert.strictEqual(ok.status, 200);
    assert.strictEqual(ok.body.state, 'working');
    assert.strictEqual(seen.length, 1);
    assert.strictEqual(seen[0].activity.source, 'workbuddy');
    console.log('ok   POST /hook：200 + 翻译后的 state');

    const junk = await post(17452, { hook_event_name: 'Nope' }, { 'x-dsh-token': 'k' });
    assert.strictEqual(junk.status, 204, '认不出的事件给 204，让上游当成功');
    console.log('ok   认不出的事件：204，不打扰上游');

    const health = await get(17452, '/hook/health');
    assert.strictEqual(health.status, 200);
    assert.strictEqual(health.body.ok, true);
    assert.deepStrictEqual(health.body.agents, ['workbuddy']);
    console.log('ok   GET /hook/health');
  } catch (e) {
    fails.push('接收器 :: ' + e.message);
    console.log('FAIL 接收器 :: ' + e.message);
  }

  srv.stop();
  setTimeout(() => {
    console.log('\n---- ' + pass + ' passed, ' + fails.length + ' failed ----');
    if (fails.length) { console.log(fails.join('\n')); process.exit(1); }
    process.exit(0);
  }, 200);
})();
