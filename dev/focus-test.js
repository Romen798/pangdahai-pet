/*
 * 番茄钟插件：用假时钟跑完 专注 → 休息 → 结束 一轮。
 * 用法：node dev\focus-test.js
 */
'use strict';

const assert = require('assert');
const { _createSession } = require('../plugins/focus-timer');

let pass = 0;
const fails = [];
function check(name, fn) {
  try { fn(); pass++; console.log('ok   ' + name); }
  catch (e) { fails.push(name + ' :: ' + e.message); console.log('FAIL ' + name + ' :: ' + e.message); }
}

function bench() {
  let clock = 1000000;
  const badges = [];
  const says = [];
  let cleared = 0;
  const s = _createSession({
    focusMs: 25 * 60 * 1000,
    breakMs: 5 * 60 * 1000,
    now: () => clock,
    setInterval: () => 1,
    clearInterval: () => {},
    activity: {
      set: (a) => badges.push({ t: clock, label: a.label, progress: a.progress, kind: a.kind }),
      clear: () => { cleared++; }
    },
    say: (text) => says.push({ t: clock, text })
  });
  return {
    s,
    badges, says,
    get cleared() { return cleared; },
    advance(ms) { clock += ms; s.tick(); },
    get clock() { return clock; }
  };
}

check('开始：立刻挂「专注 25:00」，进度 0', () => {
  const b = bench();
  assert.strictEqual(b.s.start(), '开始专注 25 分钟');
  assert.strictEqual(b.s.phase, 'focus');
  assert.strictEqual(b.badges[0].label, '专注 25:00');
  assert.strictEqual(b.badges[0].progress, 0);
  assert.strictEqual(b.badges[0].kind, 'focus');
});

check('徽标每 10 秒才刷一次，不撞每分钟 60 次限流', () => {
  const b = bench();
  b.s.start();
  const before = b.badges.length;
  for (let i = 0; i < 9; i++) b.advance(1000);   // 9 秒
  assert.strictEqual(b.badges.length, before, '10 秒内不该多刷');
  b.advance(1000);                                // 满 10 秒
  assert.strictEqual(b.badges.length, before + 1);
  assert.strictEqual(b.badges[before].label, '专注 24:50');
});

check('25 分钟到点：自动进休息，先说一句', () => {
  const b = bench();
  b.s.start();
  for (let i = 0; i < 25 * 60; i++) b.advance(1000);
  assert.strictEqual(b.s.phase, 'break');
  assert.strictEqual(b.says[0].text, '专注结束，起来走两步。');
  const last = b.badges[b.badges.length - 1];
  assert.strictEqual(last.label, '休息 05:00');
  assert.strictEqual(last.kind, 'wait');
});

check('休息 5 分钟到点：清掉徽标、再说一句', () => {
  const b = bench();
  b.s.start();
  for (let i = 0; i < 30 * 60; i++) b.advance(1000);
  assert.strictEqual(b.s.phase, null);
  assert.strictEqual(b.says[b.says.length - 1].text, '休息结束，回来继续。');
  assert.strictEqual(b.cleared, 1);
});

check('停止：清徽标，返回人话；再停一次不报错', () => {
  const b = bench();
  b.s.start();
  assert.strictEqual(b.s.stop(), '专注停了');
  assert.strictEqual(b.cleared, 1);
  assert.strictEqual(b.s.phase, null);
  assert.strictEqual(b.s.stop(), '现在没在计时');
  assert.strictEqual(b.cleared, 1, '没在计时时不要再 clear 一次');
});

check('跳过：专注中直接进休息，休息中直接结束', () => {
  const b = bench();
  b.s.start();
  assert.strictEqual(b.s.skip(), '跳到下一段');
  assert.strictEqual(b.s.phase, 'break');
  assert.strictEqual(b.s.skip(), '跳到下一段');
  assert.strictEqual(b.s.phase, null);
});

check('重复开始：重新计时，不叠加', () => {
  const b = bench();
  b.s.start();
  for (let i = 0; i < 60; i++) b.advance(1000);
  assert.strictEqual(b.s.start(), '已经在专注，重新计时');
  assert.strictEqual(b.s.phase, 'focus');
  assert.strictEqual(b.badges[b.badges.length - 1].label, '专注 25:00');
});

console.log('\n---- ' + pass + ' passed, ' + fails.length + ' failed ----');
if (fails.length) { console.log(fails.join('\n')); process.exit(1); }
