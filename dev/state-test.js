/*
 * 状态机单元测试（不依赖 Electron，纯逻辑）
 * 用法：node dev\state-test.js
 * 用可注入的假时钟，不用真等 100 秒
 */
const assert = require('assert');
const { PetEngine } = require('../app/petState');

let t = 1700000000000;
const now = () => t;
const advance = (ms) => { t += ms; };

let pass = 0;
const fails = [];

function check(name, fn) {
  try { fn(); pass++; console.log('ok   ' + name); }
  catch (e) { fails.push(name + ' :: ' + e.message); console.log('FAIL ' + name + ' :: ' + e.message); }
}

check('摸头 -> happy，且带台词', () => {
  const e = new PetEngine({ now });
  advance(5000);
  const r = e.push('poke', { zone: 'head' });
  assert.strictEqual(r.state, 'happy');
  assert.ok(r.line && r.line.length > 0, '应有台词');
});

check('戳肚子 -> attention', () => {
  const e = new PetEngine({ now });
  advance(5000);
  assert.strictEqual(e.push('poke', { zone: 'body' }).state, 'attention');
});

check('拽尾巴 -> annoyed', () => {
  const e = new PetEngine({ now });
  advance(5000);
  assert.strictEqual(e.push('poke', { zone: 'tail' }).state, 'annoyed');
});

check('连点 4 次 -> annoyed（手欠判定）', () => {
  const e = new PetEngine({ now });
  advance(5000);
  for (let i = 0; i < 4; i++) { e.push('poke', { zone: 'body' }); advance(300); }
  assert.strictEqual(e.state, 'annoyed');
});

check('同状态重复点击不重启动画（changed=false）', () => {
  const e = new PetEngine({ now });
  advance(5000);
  e.push('poke', { zone: 'head' });
  advance(1000);
  const r = e.push('poke', { zone: 'head' });
  assert.strictEqual(r.state, 'happy');
  assert.strictEqual(r.changed, false);
});

check('闹钟强制抢状态', () => {
  const e = new PetEngine({ now });
  advance(5000);
  e.push('poke', { zone: 'head' });
  const r = e.push('alarm');
  assert.strictEqual(r.state, 'attention');
  assert.strictEqual(r.changed, true);
});

check('外部 working 优先于 attention', () => {
  const e = new PetEngine({ now });
  advance(5000);
  e.push('poke', { zone: 'body' });
  const r = e.push('remote', { state: 'working', message: '正在改 main.js' });
  assert.strictEqual(r.state, 'working');
  assert.strictEqual(r.line, '正在改 main.js');
});

check('working 45 秒没新消息 -> 回落 idle', () => {
  const e = new PetEngine({ now });
  advance(5000);
  e.push('remote', { state: 'working' });
  advance(46000);
  assert.strictEqual(e.tick().state, 'idle');
});

check('闲着 100 秒 -> sleepy', () => {
  const e = new PetEngine({ now });
  advance(101000);
  assert.strictEqual(e.tick().state, 'sleepy');
});

check('干活时被戳 -> 立刻 annoyed 并扣心情', () => {
  const e = new PetEngine({ now, mood: 70 });
  advance(5000);
  e.push('remote', { state: 'working' });
  advance(2000);
  const before = e.snapshot().mood;
  const r = e.push('poke', { zone: 'body' });
  assert.strictEqual(r.state, 'annoyed');
  assert.ok(r.mood < before, '心情应下降');
});

check('心情随摸头上涨、封顶 100', () => {
  const e = new PetEngine({ now, mood: 96 });
  advance(5000);
  for (let i = 0; i < 3; i++) { e.push('poke', { zone: 'head' }); advance(2000); }
  assert.ok(e.snapshot().mood <= 100);
});

check('心情随时间回落，但一晚没陪也不会掉到 30 以下', () => {
  const e = new PetEngine({ now, mood: 60 });
  advance(20 * 60 * 60 * 1000);   // 20 小时
  e.tick();
  assert.strictEqual(e.snapshot().mood, 30, '回落要有下限，不能冷暴力');
});

check('心情差时戳身子：台词轮着来，摸头依然管用', () => {
  const LOW = ['没心情。', '让我缓会儿。', '今天有点丧。', '不太想动。', '别闹，我发会儿呆。'];
  const e = new PetEngine({ now, mood: 10 });
  const r = e.push('poke', { zone: 'body' });
  assert.strictEqual(r.state, 'attention');
  assert.ok(LOW.indexOf(r.line) >= 0, '应该是低心情台词，实际「' + r.line + '」');
  const before = r.mood;
  const h = e.push('poke', { zone: 'head' });
  assert.strictEqual(h.state, 'happy', '摸头不该被心情差挡掉');
  assert.ok(h.mood > before, '摸头要回一点心情');
});

check('自定义台词会混进默认池，且不会顶掉默认句', () => {
  const LOW = ['没心情。', '让我缓会儿。', '今天有点丧。', '不太想动。', '别闹，我发会儿呆。'];
  const CUSTOM = ['我自己写的丧', '第二条自定义'];
  const e = new PetEngine({ now, mood: 10, customLines: { low: CUSTOM } });
  const seen = [];
  for (let i = 0; i < 40; i++) seen.push(e._line('low'));
  assert.ok(seen.some((x) => CUSTOM.indexOf(x) >= 0), '40 次都没轮到自定义句');
  assert.ok(seen.every((x) => LOW.indexOf(x) >= 0 || CUSTOM.indexOf(x) >= 0), '出现了池子外的句子：' + seen.join('|'));
});

check('mood 为 0 时不出现负数', () => {  const e = new PetEngine({ now, mood: 2 });
  advance(5000);
  for (let i = 0; i < 6; i++) { e.push('poke', { zone: 'tail' }); advance(2000); }
  assert.ok(e.snapshot().mood >= 0);
});

check('喂鱼干 -> happy，心情上涨，台词来自 feed 池', () => {
  const e = new PetEngine({ now, mood: 50 });
  advance(5000);
  const r = e.push('feed', {});
  assert.strictEqual(r.state, 'happy');
  assert.ok(r.mood > 52, '心情应上涨到 58 左右，实际 ' + r.mood);
  assert.ok(r.line && r.line.length > 0, '应有台词');
});

check('干活时喂鱼干不打断，只放句话', () => {
  const e = new PetEngine({ now });
  advance(5000);
  e.push('remote', { state: 'working', message: '跑测试' });
  assert.strictEqual(e.snapshot().state, 'working');
  const r = e.push('feed', {});
  assert.strictEqual(r.state, 'working', '干活状态不应被喂食打断');
  assert.ok(r.line.indexOf('吃') >= 0, '应说等会儿吃，实际：' + r.line);
});

/* ---------------- 活动层（activity） ---------------- */

check('remote 带 activity -> 写进快照并标记变化', () => {
  const e = new PetEngine({ now });
  advance(5000);
  const r = e.push('remote', {
    state: 'working', message: '',
    activity: { kind: 'build', label: '正在构建', progress: 40, ttlMs: 60000 }
  });
  assert.strictEqual(r.activity.kind, 'build');
  assert.strictEqual(r.activity.label, '正在构建');
  assert.strictEqual(r.activity.progress, 40);
  assert.strictEqual(r.activityChanged, true);
});

check('同一活动轮询刷新 -> 不重置 since，也不乱推变化', () => {
  const e = new PetEngine({ now });
  advance(5000);
  const r1 = e.push('remote', { state: 'working', activity: { kind: 'build', label: '构建中', ttlMs: 60000 } });
  const since = r1.activity.since;
  advance(2000);
  const r2 = e.push('remote', { state: 'working', activity: { kind: 'build', label: '构建中', ttlMs: 60000 } });
  assert.strictEqual(r2.activityChanged, false, '内容没变不该推');
  assert.strictEqual(r2.activity.since, since, '持续时长不能从 0 重算');
});

check('活动内容变化 -> since 重置并标记变化', () => {
  const e = new PetEngine({ now });
  advance(5000);
  e.push('remote', { state: 'working', activity: { kind: 'build', label: '构建中', ttlMs: 60000 } });
  advance(3000);
  const r = e.push('remote', { state: 'working', activity: { kind: 'test', label: '跑测试', ttlMs: 60000 } });
  assert.strictEqual(r.activityChanged, true);
  assert.strictEqual(r.activity.kind, 'test');
  assert.strictEqual(r.activity.since, now());
});

check('ttl 到期自动清空活动', () => {
  const e = new PetEngine({ now });
  advance(5000);
  e.push('remote', { state: 'working', activity: { kind: 'search', label: '检索', ttlMs: 10000 } });
  advance(11000);
  const r = e.tick();
  assert.strictEqual(r.activity, null);
  assert.strictEqual(r.activityChanged, true);
});

check('state 回 idle 30 秒后清空活动', () => {
  const e = new PetEngine({ now });
  advance(5000);
  e.push('remote', { state: 'idle', activity: { kind: 'code', label: '写代码', ttlMs: 600000 } });
  advance(31000);
  const r = e.tick();
  assert.strictEqual(r.activity, null);
  assert.strictEqual(r.activityChanged, true);
});

check('老远端包只有 state/message -> 不报错、活动为空', () => {
  const e = new PetEngine({ now });
  advance(5000);
  const r = e.push('remote', { state: 'working', message: '老接口' });
  assert.strictEqual(r.state, 'working');
  assert.strictEqual(r.activity, null);
});

check('未知 kind 落到 custom，空 label 视为清除', () => {
  const e = new PetEngine({ now });
  advance(5000);
  const r = e.push('remote', { state: 'working', activity: { kind: 'dance', label: '跳舞', ttlMs: 60000 } });
  assert.strictEqual(r.activity.kind, 'custom');
  const r2 = e.push('remote', { state: 'working', activity: { kind: 'idle' } });
  assert.strictEqual(r2.activity, null);
  assert.strictEqual(r2.activityChanged, true);
});

check('内容相同但 ttl 被改大 -> 不推变化，只续期', () => {
  const e = new PetEngine({ now });
  advance(5000);
  e.push('remote', { state: 'working', activity: { kind: 'focus', label: '专注', ttlMs: 10000 } });
  advance(9000);
  const r = e.push('remote', { state: 'working', activity: { kind: 'focus', label: '专注', ttlMs: 120000 } });
  assert.strictEqual(r.activityChanged, false);
  advance(5000);
  const t = e.tick();
  assert.ok(e.snapshot().activity, '续期后不应过期');
  assert.strictEqual(t.activityChanged, false);
});

check('snapshot 带 stateSince，状态不变时保持、切换后更新', () => {
  const e = new PetEngine({ now });
  advance(5000);
  e.push('remote', { state: 'working' });
  const since = e.snapshot().stateSince;
  assert.strictEqual(since, t);
  advance(2000);
  assert.strictEqual(e.snapshot().stateSince, since, '状态没变，起点不能漂');
  advance(2000);
  e.push('remote', { state: 'happy' });
  assert.strictEqual(e.snapshot().stateSince, t, '状态切换后起点应更新');
});

check('闹钟可以带活动，且只换徽标也给 activityChanged', () => {
  const e = new PetEngine({ now });
  advance(5000);
  e.push('poke', { zone: 'body' }); // 先进入 attention，让闹钟本身不产生 state 变化
  advance(1000);
  const r = e.push('alarm', { activity: { kind: 'done', label: '闹钟：喝水', ttlMs: 10000 } });
  assert.strictEqual(r.state, 'attention');
  assert.strictEqual(r.changed, false);
  assert.strictEqual(r.activityChanged, true);
  assert.strictEqual(r.activity.kind, 'done');
  assert.strictEqual(r.activity.label, '闹钟：喝水');
  assert.strictEqual(r.activity.source, 'local');
});

check('最近活动：新的在前、同活动续期不重复、最多 4 条', () => {
  const e = new PetEngine({ now });
  advance(5000);
  const feed = (label) => {
    e.push('remote', { state: 'working', activity: { kind: 'code', label, ttlMs: 60000 } });
    advance(1000);
  };
  feed('写状态层');
  feed('写测试');
  feed('写测试'); // 同 label 续期，不应重复入历史
  feed('跑测试');
  feed('构建');
  feed('发版');

  const h = e.snapshot().history;
  assert.strictEqual(h.length, 4, '只保留最近 4 条');
  assert.deepStrictEqual(h.map((x) => x.label), ['发版', '构建', '跑测试', '写测试']);
  assert.ok(h[0].at >= h[1].at, '新的在前');
});

console.log('');
console.log('---- ' + pass + ' passed, ' + fails.length + ' failed ----');
process.exit(fails.length ? 1 : 0);
