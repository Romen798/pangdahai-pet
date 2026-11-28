/*
 * 番茄钟插件：用假时钟 + 假抽屉跑
 *   专注 → 休息 → 结束、15/45 分钟、跳过、重启后接着倒计时。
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

function store(init) {
  const m = Object.assign({}, init || {});
  return { get: (k, d) => (k in m ? JSON.parse(JSON.stringify(m[k])) : d), set: (k, v) => { m[k] = v; return true; }, all: () => m };
}

function bench(initStore) {
  let clock = new Date(2026, 10, 28, 9, 0, 0).getTime();
  const badges = [];
  const says = [];
  let cleared = 0;
  const st = store(initStore);
  const s = _createSession({
    focusMs: 25 * 60 * 1000,
    breakMs: 5 * 60 * 1000,
    now: () => clock,
    setInterval: () => 1,
    clearInterval: () => {},
    storage: st,
    activity: {
      set: (a) => badges.push({ t: clock, label: a.label, progress: a.progress, kind: a.kind }),
      clear: () => { cleared++; }
    },
    say: (text) => says.push({ t: clock, text })
  });
  return {
    s, badges, says, st,
    get cleared() { return cleared; },
    advance(ms) { clock += ms; s.tick(); },
    get clock() { return clock; }
  };
}

const FOCUS = 25 * 60;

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
  for (let i = 0; i < 9; i++) b.advance(1000);
  assert.strictEqual(b.badges.length, before, '10 秒内不该多刷');
  b.advance(1000);
  assert.strictEqual(b.badges.length, before + 1);
  assert.strictEqual(b.badges[before].label, '专注 24:50');
});

check('25 分钟到点：计数 +1，进休息，徽标带今日个数', () => {
  const b = bench();
  b.s.start();
  for (let i = 0; i < FOCUS; i++) b.advance(1000);
  assert.strictEqual(b.s.phase, 'break');
  assert.strictEqual(b.s.doneToday, 1);
  assert.ok(b.says[0].text.indexOf('第 1 个专注完成') >= 0, b.says[0].text);
  const last = b.badges[b.badges.length - 1];
  assert.strictEqual(last.label, '休息 05:00 · 🍅1');
  assert.strictEqual(last.kind, 'wait');
  assert.deepStrictEqual(b.st.all().stats, { date: '2026-11-28', count: 1 });
});

check('休息 5 分钟到点：清掉徽标、再说一句', () => {
  const b = bench();
  b.s.start();
  for (let i = 0; i < FOCUS + 5 * 60; i++) b.advance(1000);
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

check('跳过专注：不记番茄，直接进休息；休息中跳过就结束', () => {
  const b = bench();
  b.s.start();
  assert.strictEqual(b.s.skip(), '跳到下一段');
  assert.strictEqual(b.s.phase, 'break');
  assert.strictEqual(b.s.doneToday, 0, '跳过不算完成');
  assert.strictEqual(b.s.skip(), '跳到下一段');
  assert.strictEqual(b.s.phase, null);
});

check('重复开始：重新计时，不叠加', () => {
  const b = bench();
  b.s.start();
  for (let i = 0; i < 60; i++) b.advance(1000);
  assert.strictEqual(b.s.start(), '开始专注 25 分钟');
  assert.strictEqual(b.s.phase, 'focus');
  assert.strictEqual(b.badges[b.badges.length - 1].label, '专注 25:00');
});

check('15 / 45 分钟：改了时长，徽标立刻跟着变', () => {
  const b = bench();
  assert.strictEqual(b.s.start(15), '开始专注 15 分钟');
  assert.strictEqual(b.badges[b.badges.length - 1].label, '专注 15:00');
  assert.strictEqual(b.s.start(45), '开始专注 45 分钟');
  assert.strictEqual(b.badges[b.badges.length - 1].label, '专注 45:00');
});

check('计时中每分钟存一次盘，不刷爆磁盘', () => {
  const b = bench();
  b.s.start();
  const before = b.st.all().session;
  for (let i = 0; i < 59; i++) b.advance(1000);
  assert.deepStrictEqual(b.st.all().session, before, '不到一分钟不重写');
  b.advance(1000);
  assert.strictEqual(b.st.all().session.v, 1);
});

check('重启恢复：没跑完就接着倒计时，剩余时间算得对', () => {
  const start = new Date(2026, 10, 28, 9, 0, 0).getTime();
  const saved = { session: { v: 1, phase: 'focus', startedAt: start, duration: 25 * 60000, focusMs: 25 * 60000 } };
  const b = bench(saved);
  // 假的 now 从 9:00 开始；先把时钟推到 9:10
  b.advance(10 * 60 * 1000 - 1000);
  b.advance(1000);
  const greeting = b.s.resume();
  assert.strictEqual(greeting, '接着倒计时，还剩 15:00。');
  assert.strictEqual(b.s.phase, 'focus');
  assert.strictEqual(b.badges[b.badges.length - 1].label, '专注 15:00');
});

check('重启恢复：不在的时候已经跑完一整轮 → 补记番茄并结束', () => {
  const start = new Date(2026, 10, 28, 9, 0, 0).getTime();
  const saved = {
    session: { v: 1, phase: 'focus', startedAt: start, duration: 25 * 60000, focusMs: 25 * 60000 },
    stats: { date: '2026-11-28', count: 2 }
  };
  const b = bench(saved);
  // 现在是 9:40，专注 + 休息早该都走完了
  b.advance(40 * 60 * 1000 - 1000);
  b.advance(1000);
  const greeting = b.s.resume();
  assert.ok(greeting.indexOf('完成了 1 个番茄') >= 0, greeting);
  assert.strictEqual(b.s.phase, null);
  assert.strictEqual(b.s.doneToday, 3);
});

check('跨天：昨天的番茄数不带过来', () => {
  const b = bench({ stats: { date: '2026-11-27', count: 5 } });
  b.s.start();
  for (let i = 0; i < FOCUS; i++) b.advance(1000);
  assert.strictEqual(b.s.doneToday, 1, '新的一天从 1 开始');
  assert.deepStrictEqual(b.st.all().stats, { date: '2026-11-28', count: 1 });
});

check('重启恢复：休息段也接着走', () => {
  const start = new Date(2026, 10, 28, 9, 0, 0).getTime();
  const b = bench({ session: { v: 1, phase: 'break', startedAt: start, duration: 5 * 60000, focusMs: 25 * 60000 } });
  b.advance(60 * 1000 - 1000);
  b.advance(1000);
  const greeting = b.s.resume();
  assert.strictEqual(greeting, '休息还剩 04:00。');
  assert.strictEqual(b.s.phase, 'break');
});

console.log('\n---- ' + pass + ' passed, ' + fails.length + ' failed ----');
if (fails.length) { console.log(fails.join('\n')); process.exit(1); }
