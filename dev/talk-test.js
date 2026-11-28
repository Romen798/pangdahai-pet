/*
 * 主动开口规则测试（注入时间，不真等二十分钟）
 * 用法：node dev\talk-test.js
 */
const assert = require('assert');
const { PetTalker, POOLS } = require('../app/petTalker');

let pass = 0;
const fails = [];
function check(name, fn) {
  try { fn(); pass++; console.log('ok   ' + name); }
  catch (e) { fails.push(name + ' :: ' + e.message); console.log('FAIL ' + name + ' :: ' + e.message); }
}

// 每个用例都从干净的 clock 开始：local 时间 2026-11-26（周四）
function at(h, m) {
  return new Date(2026, 10, 26, h, m, 0, 0).getTime();
}

function make(h, m, opts) {
  let clock = at(h, m);
  const t = new PetTalker(Object.assign({ now: () => clock }, opts || {}));
  return {
    t,
    get clock() { return clock; },
    advance(ms) { clock += ms; },
    set(v) { clock = v; }
  };
}

check('干完活说一句（working → idle）', () => {
  const w = make(15, 0);
  w.advance(7 * 60 * 1000);          // 先过掉启动后 6 分钟的最小间隔
  const r = w.t.stateChanged('working', 'idle');
  assert.ok(r && r.kind === 'done', '应给一条 done');
  assert.ok(POOLS.done.indexOf(r.text) >= 0);
});

check('聊天成功（thinking → happy）不算干完活', () => {
  const w = make(15, 0);
  w.advance(7 * 60 * 1000);
  assert.strictEqual(w.t.stateChanged('thinking', 'happy'), null);
});

check('working 直接报错不庆祝', () => {
  const w = make(15, 0);
  w.advance(7 * 60 * 1000);
  assert.strictEqual(w.t.stateChanged('working', 'error'), null);
});

check('静默时段（凌晨 2 点）不说"干完了"', () => {
  const w = make(2, 0);
  w.advance(7 * 60 * 1000);
  assert.strictEqual(w.t.stateChanged('working', 'idle'), null);
});

check('深夜还在动就劝睡，一晚只一次', () => {
  const w = make(2, 0);
  w.advance(7 * 60 * 1000);          // 2:07，仍在 0-5 点区间
  w.t.activity();
  const first = w.t.tick({ state: 'idle' });
  assert.ok(first && first.kind === 'late', '应给一条 late');
  w.advance(60 * 1000);
  w.t.activity();
  assert.strictEqual(w.t.tick({ state: 'idle' }), null, '同一晚不该再说一次');
});

check('20 分钟没人理就蹭一下，之后不重复直到有人理', () => {
  const w = make(15, 0);
  w.advance(7 * 60 * 1000);
  w.advance(20 * 60 * 1000);
  const first = w.t.tick({ state: 'idle' });
  assert.ok(first && first.kind === 'nudge', '应给一条 nudge');
  w.advance(10 * 60 * 1000);
  assert.strictEqual(w.t.tick({ state: 'idle' }), null, '蹭过一次就别再蹭');
});

check('有人理过之后重新计时，还能再蹭一次', () => {
  const w = make(15, 0);
  w.advance(7 * 60 * 1000);
  w.advance(20 * 60 * 1000);
  assert.strictEqual(w.t.tick({ state: 'idle' }).kind, 'nudge');
  w.t.activity();
  w.advance(21 * 60 * 1000);
  const again = w.t.tick({ state: 'idle' });
  assert.ok(again && again.kind === 'nudge', '重新计时后应能再蹭');
});

check('她在干活时不蹭', () => {
  const w = make(15, 0);
  w.advance(7 * 60 * 1000);
  w.advance(30 * 60 * 1000);
  assert.strictEqual(w.t.tick({ state: 'working' }), null);
});

check('早上第一次互动打招呼，当天只一次', () => {
  const w = make(8, 0);
  w.advance(7 * 60 * 1000);          // 8:07
  w.t.activity();
  const first = w.t.tick({ state: 'idle' });
  assert.ok(first && first.kind === 'morning', '应给一条 morning');
  w.advance(10 * 60 * 1000);
  w.t.activity();
  assert.strictEqual(w.t.tick({ state: 'idle' }), null);
});

check('第二天早上还能再打招呼', () => {
  const w = make(8, 0);
  w.advance(7 * 60 * 1000);
  w.t.activity();
  assert.ok(w.t.tick({ state: 'idle' }).kind === 'morning');
  w.advance(24 * 60 * 60 * 1000);
  w.t.activity();
  const next = w.t.tick({ state: 'idle' });
  assert.ok(next && next.kind === 'morning', '换一天应重新打招呼');
});

check('两句之间至少隔 6 分钟，规则叠一起也不连环轰炸', () => {
  const w = make(15, 0);
  w.advance(7 * 60 * 1000);
  assert.ok(w.t.stateChanged('working', 'idle'));
  // 立刻又来一次状态回落，间隔不够 → 吞掉
  assert.strictEqual(w.t.stateChanged('working', 'idle'), null);
  w.advance(6 * 60 * 1000 + 1000);
  assert.ok(w.t.stateChanged('working', 'idle'), '过了最小间隔应能再说');
});

check('同一类台词不连着重复', () => {
  const w = make(15, 0);
  w.advance(7 * 60 * 1000);
  const a = w.t.stateChanged('working', 'idle');
  w.advance(7 * 60 * 1000);
  const b = w.t.stateChanged('working', 'idle');
  assert.notStrictEqual(a.text, b.text, '两次 done 不该是同一句');
});

check('自定义主动台词混进池子，默认句照常在', () => {
  const CUSTOM = ['我自己写的干完了'];
  const w = make(15, 0, { customLines: { done: CUSTOM } });
  const seen = [];
  for (let i = 0; i < 30; i++) { w.advance(60000); seen.push(w.t._emit('done', w.clock).text); }
  assert.ok(seen.some((x) => CUSTOM.indexOf(x) >= 0), '30 次都没轮到自定义句');
  assert.ok(seen.every((x) => POOLS.done.indexOf(x) >= 0 || CUSTOM.indexOf(x) >= 0), '出现了池子外的句子');
});

console.log('\n---- ' + pass + ' passed, ' + fails.length + ' failed ----');
if (fails.length) { console.log(fails.join('\n')); process.exit(1); }
