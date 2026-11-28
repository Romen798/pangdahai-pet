/*
 * 番茄钟 1.2：假时钟 + 假抽屉
 *   专注 → 休息 → 结束、自定义时长、跳过、重启续跑、历史柱图。
 * 用法：node dev\focus-test.js
 */
'use strict';

const assert = require('assert');
const { _createSession, LINES } = require('../plugins/focus-timer');

// 台词按池子校验：把 {n}/{min} 填上，只要落在池子里就算对
function inPool(pool, text, args) {
  const filled = LINES[pool].map((t) => t.replace(/\{(\w+)\}/g, (m, k) => (args && args[k] != null ? args[k] : m)));
  return filled.indexOf(text) >= 0;
}

let pass = 0;
const fails = [];
function check(name, fn) {
  try { fn(); pass++; console.log('ok   ' + name); }
  catch (e) { fails.push(name + ' :: ' + e.message); console.log('FAIL ' + name + ' :: ' + e.message); }
}

function store(init) {
  const m = Object.assign({}, init || {});
  return {
    get: (k, d) => (k in m ? JSON.parse(JSON.stringify(m[k])) : d),
    set: (k, v) => { m[k] = v; return true; },
    all: () => m
  };
}

function bench(initStore, cfg0) {
  let clock = new Date(2026, 10, 28, 9, 0, 0).getTime();
  const badges = [];
  const says = [];
  const barCalls = [];
  let cleared = 0;
  const st = store(initStore);
  const cfg = Object.assign({ focusMin: 25, breakMin: 5 }, cfg0 || {});
  const s = _createSession({
    now: () => clock,
    setInterval: () => 1,
    clearInterval: () => {},
    storage: st,
    config: () => ({ focusMin: cfg.focusMin, breakMin: cfg.breakMin }),
    panel: { bars: (arr) => { barCalls.push(arr); } },
    activity: {
      set: (a) => badges.push({ t: clock, label: a.label, progress: a.progress, kind: a.kind }),
      clear: () => { cleared++; }
    },
    say: (text) => says.push({ t: clock, text })
  });
  return {
    s, badges, says, st, cfg, barCalls,
    get cleared() { return cleared; },
    advance(ms) { clock += ms; s.tick(); }
  };
}

const FOCUS = 25 * 60;

check('开始：按默认 25 分钟挂徽标，进度 0', () => {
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

check('25 分钟到点：计数 +1，进休息，徽标带今日个数，柱图更新', () => {
  const b = bench();
  b.s.start();
  for (let i = 0; i < FOCUS; i++) b.advance(1000);
  assert.strictEqual(b.s.phase, 'break');
  assert.strictEqual(b.s.doneToday, 1);
  assert.ok(inPool('complete', b.says[b.says.length - 1].text, { n: 1, min: 5 }), b.says[b.says.length - 1].text);
  assert.ok(inPool('start', b.says[0].text, { min: 25 }), '开始也该说一句：' + b.says[0].text);
  const last = b.badges[b.badges.length - 1];
  assert.strictEqual(last.label, '休息 05:00 · 🍅1');
  assert.strictEqual(last.kind, 'wait');
  const bars = b.barCalls[b.barCalls.length - 1];
  assert.deepStrictEqual(bars, [{ label: '11-28', value: 1 }]);
  assert.strictEqual(b.st.all().stats.count, 1);
});

check('休息到点：清掉徽标、再说一句', () => {
  const b = bench();
  b.s.start();
  for (let i = 0; i < FOCUS + 5 * 60; i++) b.advance(1000);
  assert.strictEqual(b.s.phase, null);
  assert.ok(inPool('breakEnd', b.says[b.says.length - 1].text), b.says[b.says.length - 1].text);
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

check('自定义时长：40 分钟专注 + 10 分钟休息立刻生效', () => {
  const b = bench(null, { focusMin: 40, breakMin: 10 });
  assert.strictEqual(b.s.start(), '开始专注 40 分钟');
  assert.strictEqual(b.badges[b.badges.length - 1].label, '专注 40:00');
  for (let i = 0; i < 40 * 60; i++) b.advance(1000);
  assert.strictEqual(b.s.phase, 'break');
  assert.strictEqual(b.badges[b.badges.length - 1].label, '休息 10:00 · 🍅1');
  assert.ok(inPool('complete', b.says[b.says.length - 1].text, { n: 1, min: 10 }), b.says[b.says.length - 1].text);
});

check('休息中改时长：下一段才用新值，当前这段不跳', () => {
  const b = bench();
  b.s.start();
  for (let i = 0; i < FOCUS; i++) b.advance(1000);
  assert.strictEqual(b.s.phase, 'break');
  b.cfg.breakMin = 20;
  b.advance(10 * 1000);
  assert.ok(b.badges[b.badges.length - 1].label.indexOf('休息 04:50') >= 0, b.badges[b.badges.length - 1].label);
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
  const saved = { session: { v: 1, phase: 'focus', startedAt: start, duration: 25 * 60000 } };
  const b = bench(saved);
  b.advance(10 * 60 * 1000 - 1000);
  b.advance(1000);
  const greeting = b.s.resume();
  assert.strictEqual(greeting, '接着倒计时，还剩 15:00。');
  assert.strictEqual(b.s.phase, 'focus');
  assert.strictEqual(b.badges[b.badges.length - 1].label, '专注 15:00');
});

check('重启恢复：不在的时候跑完一整轮 → 补记番茄并结束', () => {
  const start = new Date(2026, 10, 28, 9, 0, 0).getTime();
  const saved = {
    session: { v: 1, phase: 'focus', startedAt: start, duration: 25 * 60000 },
    stats: { date: '2026-11-28', count: 2, history: [{ date: '2026-11-28', count: 2 }] }
  };
  const b = bench(saved);
  b.advance(40 * 60 * 1000 - 1000);
  b.advance(1000);
  const greeting = b.s.resume();
  assert.ok(greeting.indexOf('完成了 1 个番茄') >= 0, greeting);
  assert.strictEqual(b.s.phase, null);
  assert.strictEqual(b.s.doneToday, 3);
  assert.strictEqual(b.barCalls[b.barCalls.length - 1][0].value, 3);
});

check('跨天：昨天的番茄数不带过来，柱图留着历史', () => {
  const b = bench({ stats: { date: '2026-11-27', count: 5, history: [{ date: '2026-11-27', count: 5 }] } });
  assert.deepStrictEqual(b.barCalls[0], [
    { label: '11-27', value: 5 },
    { label: '11-28', value: 0 }
  ], '启动就画历史，今天补一根 0');
  b.s.start();
  for (let i = 0; i < FOCUS; i++) b.advance(1000);
  assert.strictEqual(b.s.doneToday, 1, '新的一天从 1 开始');
  assert.deepStrictEqual(b.barCalls[b.barCalls.length - 1], [
    { label: '11-27', value: 5 },
    { label: '11-28', value: 1 }
  ]);
});

check('重启恢复：休息段也接着走', () => {
  const start = new Date(2026, 10, 28, 9, 0, 0).getTime();
  const b = bench({ session: { v: 1, phase: 'break', startedAt: start, duration: 5 * 60000 } });
  b.advance(60 * 1000 - 1000);
  b.advance(1000);
  const greeting = b.s.resume();
  assert.strictEqual(greeting, '休息还剩 04:00。');
  assert.strictEqual(b.s.phase, 'break');
});

check('台词：停止/跳过各有一句，同一句不连着出现两次', () => {
  const b = bench();
  b.s.start();
  assert.ok(inPool('start', b.says[0].text, { min: 25 }));
  b.s.skip();
  assert.ok(inPool('skipFocus', b.says[b.says.length - 1].text), b.says[b.says.length - 1].text);
  b.s.stop();
  assert.ok(inPool('stopBreak', b.says[b.says.length - 1].text), b.says[b.says.length - 1].text);
  b.s.start(); b.s.stop();
  assert.ok(inPool('stopFocus', b.says[b.says.length - 1].text), b.says[b.says.length - 1].text);
  // 连开 30 次：任意相邻两句都不能相同
  let prev = '';
  for (let i = 0; i < 30; i++) {
    b.s.start();
    const cur = b.says[b.says.length - 1].text;
    assert.notStrictEqual(cur, prev, '相邻两句重复了：「' + cur + '」');
    prev = cur;
    b.s.stop();
  }
});

console.log('\n---- ' + pass + ' passed, ' + fails.length + ' failed ----');
if (fails.length) { console.log(fails.join('\n')); process.exit(1); }
