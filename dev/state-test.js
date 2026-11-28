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

check('mood 为 0 时不出现负数', () => {
  const e = new PetEngine({ now, mood: 2 });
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

console.log('');
console.log('---- ' + pass + ' passed, ' + fails.length + ' failed ----');
process.exit(fails.length ? 1 : 0);
