/*
 * 喝水提醒：假时钟 + 假抽屉
 *   首次问候、到点提醒、喝一杯、目标达成、延后、安静时段、跨天。
 * 用法：node dev\water-test.js
 */
'use strict';

const assert = require('assert');
const { _createReminder, LINES } = require('../plugins/water-reminder');

// 台词按池子校验：填上占位符后落在池子里就算对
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

function bench(initStore, cfg0, clock0) {
  let clock = clock0 || new Date(2026, 10, 28, 9, 0, 0).getTime();
  const says = [];
  const badges = [];
  const bars = [];
  const st = store(initStore);
  const cfg = Object.assign({ intervalMin: 60, cupMl: 250, goalMl: 2000 }, cfg0 || {});
  const r = _createReminder({
    now: () => clock,
    setInterval: () => 1,
    clearInterval: () => {},
    storage: st,
    config: () => ({ intervalMin: cfg.intervalMin, cupMl: cfg.cupMl, goalMl: cfg.goalMl }),
    say: (text, ms) => says.push({ text, ms }),
    activity: { set: (a) => badges.push(a), clear: () => {} },
    panel: { bars: (arr) => bars.push(arr) }
  });
  return {
    r, says, badges, bars, st, cfg,
    advance(ms) { clock += ms; },
    get clock() { return clock; }
  };
}

const nowISO = (t) => {
  const d = new Date(t);
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
};

check('第一次装：标记 firstRun，写一份空记录，柱图一根 0', () => {
  const b = bench();
  assert.strictEqual(b.r.firstRun, true);
  assert.strictEqual(b.r.cups, 0);
  const saved = b.st.all().water;
  assert.strictEqual(saved.v, 1);
  assert.deepStrictEqual(saved.history, [{ date: '2026-11-28', ml: 0 }]);
  assert.deepStrictEqual(b.bars[0], [{ label: '11-28', value: 0 }]);
});

check('没到间隔不喊；过了间隔才喊，并挂一条喝水徽标', () => {
  const start = new Date(2026, 10, 28, 9, 0, 0).getTime();
  const b = bench({ water: { v: 1, date: '2026-11-28', ml: 0, cups: 0, history: [{ date: '2026-11-28', ml: 0 }], lastAt: start - 59 * 60000 } });
  b.r.tick();
  assert.strictEqual(b.says.length, 0, '59 分钟不该喊');
  b.advance(2 * 60000);
  b.r.tick();
  assert.strictEqual(b.says.length, 1);
  assert.ok(inPool('due', b.says[0].text, { today: '今天 0 杯 · 0 / 2000 ml。' }), b.says[0].text);
  assert.ok(b.says[0].text.indexOf('0 / 2000 ml') >= 0, b.says[0].text);
  assert.deepStrictEqual(b.badges[0], { kind: 'wait', label: '喝水 0/2000 ml', ttlMs: 60000 });
});

check('喝一杯：毫升和杯数都加，柱图跟着变，说一句人话', () => {
  const b = bench();
  const text = b.r.drink();
  assert.strictEqual(b.r.cups, 1);
  assert.strictEqual(b.r.ml, 250);
  assert.strictEqual(text, '今天 1 杯 · 250 / 2000 ml。');
  assert.ok(inPool('drink', b.says[0].text, { today: '今天 1 杯 · 250 / 2000 ml。' }), b.says[0].text);
  assert.deepStrictEqual(b.bars[b.bars.length - 1], [{ label: '11-28', value: 250 }]);
  assert.strictEqual(b.st.all().water.ml, 250);
});

check('改一杯容量：下一杯按新值算', () => {
  const b = bench(null, { cupMl: 400 });
  b.r.drink();
  assert.strictEqual(b.r.ml, 400);
  b.r.drink();
  assert.strictEqual(b.r.ml, 800);
});

check('到目标就恭喜一次，之后不再提醒', () => {
  const b = bench({ water: { v: 1, date: '2026-11-28', ml: 250, cups: 1, history: [{ date: '2026-11-28', ml: 250 }], lastAt: 1 } }, { goalMl: 500 });
  b.advance(120 * 60000);
  b.r.drink();
  assert.strictEqual(b.r.ml, 500);
  assert.ok(inPool('goal', b.says[b.says.length - 1].text, { ml: (b.says[b.says.length - 1].text.match(/\d+(?= ml)/) || [])[0] }), b.says[b.says.length - 1].text);
  assert.ok(b.says[b.says.length - 1].text.length <= 60, '台词不超 60 字：' + b.says[b.says.length - 1].text);
  const before = b.says.length;
  b.advance(120 * 60000);
  b.r.tick();
  assert.strictEqual(b.says.length, before, '喝够了就别再喊');
});

check('延后 10 分：10 分钟内不喊，过了才喊', () => {
  const b = bench({ water: { v: 1, date: '2026-11-28', ml: 0, cups: 0, history: [{ date: '2026-11-28', ml: 0 }], lastAt: 1 } });
  b.advance(120 * 60000);
  assert.ok(inPool('snooze', b.r.snooze()), b.r.snooze());
  b.r.tick();
  assert.strictEqual(b.says.length, 0);
  b.advance(10 * 60000 + 1000);
  b.r.tick();
  assert.strictEqual(b.says.length, 1);
});

check('23:00–07:00 安静：夜里不喊，早上照常', () => {
  const start = new Date(2026, 10, 28, 23, 30, 0).getTime();
  const b = bench({ water: { v: 1, date: '2026-11-28', ml: 0, cups: 0, history: [{ date: '2026-11-28', ml: 0 }], lastAt: start - 180 * 60000 } }, null, start);
  b.r.tick();
  assert.strictEqual(b.says.length, 0, '深夜不喊');
  b.advance(8 * 60 * 60000);   // 07:30
  b.r.tick();
  assert.strictEqual(b.says.length, 1, '早上了该喊');
});

check('跨天：毫升/杯数清零，历史留着', () => {
  const start = new Date(2026, 10, 27, 22, 0, 0).getTime();
  const b = bench({
    water: {
      v: 1, date: '2026-11-27', ml: 1500, cups: 6,
      history: [{ date: '2026-11-26', ml: 2000 }, { date: '2026-11-27', ml: 1500 }],
      lastAt: start
    }
  }, null, start);
  assert.strictEqual(b.r.ml, 1500);
  b.advance(2 * 60 * 60000);   // 次日 00:00，还在安静时段，但 rollDay 要先跑
  b.r.tick();
  assert.strictEqual(b.r.ml, 0, '新的一天从 0 开始');
  assert.strictEqual(b.r.cups, 0);
  const bars = b.bars[b.bars.length - 1];
  assert.strictEqual(bars.length, 3, '历史 3 天都在');
  assert.deepStrictEqual(bars[2], { label: '11-28', value: 0 });
});

check('重启读回：杯数、上次时间、柱图都还在', () => {
  const start = new Date(2026, 10, 28, 9, 0, 0).getTime();
  const b = bench({
    water: {
      v: 1, date: '2026-11-28', ml: 750, cups: 3,
      history: [{ date: '2026-11-26', ml: 2000 }, { date: '2026-11-27', ml: 1750 }, { date: '2026-11-28', ml: 750 }],
      lastAt: start - 30 * 60000
    }
  });
  assert.strictEqual(b.r.ml, 750);
  assert.strictEqual(b.r.cups, 3);
  assert.strictEqual(b.bars[0].length, 3);
  b.advance(31 * 60000);
  b.r.tick();
  assert.strictEqual(b.says.length, 1, '离上次 61 分钟了，该喊');
});

console.log('\n---- ' + pass + ' passed, ' + fails.length + ' failed ----');
if (fails.length) { console.log(fails.join('\n')); process.exit(1); }
