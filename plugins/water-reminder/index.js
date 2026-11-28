/*
 * 喝水提醒：按间隔喊你喝水，记今日杯数/毫升，面板画近 7 天柱图。
 *
 * 插件申请 say / activity / commands / storage / settings：
 *   - settings：间隔分钟、一杯多少 ml、每日目标 ml
 *   - say：到点提醒（安静模式下会被宿主吞掉，不打扰）
 *   - activity：提醒时挂一条「喝水 750/2000ml」，60 秒后自动消失
 *   - commands：喝一杯 / 延后 10 分 / 今日
 *   - storage：今日杯数、毫升、近 14 天历史、上次提醒时间
 *
 * 23:00–07:00 不提醒（闹钟照常，喝水随时能点）。
 */
'use strict';

const TICK_MS = 30000;       // 30 秒看一次表，比每分钟更准一点
const SNOOZE_MS = 10 * 60000;
const HISTORY_MAX = 14;
const BARS_DAYS = 7;
const QUIET_FROM = 23;       // 23:00 到次日 07:00 不主动喊
const QUIET_TO = 7;

const dateKey = (t) => {
  const d = new Date(t);
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
};

// 台词：每个场景轮着来，同一句不连着出现两次
const LINES = {
  due: ['该喝水了：{today}', '喝口水吧，{today}', '杯子空了吧？{today}', '起来接个水：{today}', '咕嘟咕嘟。{today}'],
  drink: ['记上了，{today}', '咕嘟。{today}', '喝了。{today}', '好，{today}'],
  goal: ['今天的目标喝够了：{ml} ml。剩下的随缘。', '{ml} ml，达标！今天水灵灵的。', '目标完成，{ml} ml。可以去夸自己了。'],
  snooze: ['好，10 分钟后再喊你。', '行，10 分钟后见。', '先忙你的，10 分钟后我再提。'],
  hello: ['喝水提醒装好了，{min} 分钟喊你一次。', '我会每 {min} 分钟提醒你喝水。', '以后 {min} 分钟一杯水，我盯着。']
};

function makePicker() {
  const last = {};
  return (kind, args) => {
    const pool = LINES[kind];
    if (!pool || !pool.length) return '';
    let i = Math.floor(Math.random() * pool.length);
    if (pool.length > 1 && i === last[kind]) i = (i + 1) % pool.length;
    last[kind] = i;
    return pool[i].replace(/\{(\w+)\}/g, (m, k) => (args && args[k] != null ? args[k] : m));
  };
}

const helloLine = makePicker();

function createReminder(deps) {
  const now = deps.now || (() => Date.now());
  const setTimer = deps.setInterval || ((fn, ms) => setInterval(fn, ms));
  const clearTimer = deps.clearInterval || ((id) => clearInterval(id));
  const store = deps.storage || { get: () => null, set: () => false };
  const cfg = deps.config || (() => ({ intervalMin: 60, cupMl: 250, goalMl: 2000 }));
  const say = deps.say || (() => {});
  const activity = deps.activity || { set: () => false, clear: () => {} };
  const panel = deps.panel || { bars: () => false };
  // 宿主给的台词池：默认句子 + 面板里加的
  const line = (deps.lines && typeof deps.lines.pick === 'function')
    ? (kind, args) => deps.lines.pick(kind, LINES[kind], args)
    : makePicker();

  const s = {
    date: '',
    ml: 0,
    cups: 0,
    history: [],
    lastAt: 0,
    snoozeUntil: 0,
    timer: null,
    celebrated: false,
    firstRun: false
  };

  function save() {
    store.set('water', {
      v: 1, date: s.date, ml: s.ml, cups: s.cups,
      history: s.history.slice(-HISTORY_MAX),
      lastAt: s.lastAt, snoozeUntil: s.snoozeUntil, celebrated: s.celebrated
    });
  }

  function paintBars() {
    panel.bars(s.history.slice(-BARS_DAYS).map((h) => ({ label: h.date.slice(5), value: h.ml })));
  }

  function rollDay(t) {
    const today = dateKey(t);
    if (today === s.date) return;
    s.date = today;
    s.ml = 0;
    s.cups = 0;
    s.celebrated = false;
    s.snoozeUntil = 0;
    const hit = s.history.find((h) => h.date === today);
    if (!hit) { s.history.push({ date: today, ml: 0 }); s.history = s.history.slice(-HISTORY_MAX); }
    save();
    paintBars();
  }

  function load() {
    const raw = store.get('water', null);
    const t = now();
    if (!raw || raw.v !== 1) {
      s.firstRun = true;
      s.date = dateKey(t);
      s.history = [{ date: s.date, ml: 0 }];
      s.lastAt = t;
      save();
      paintBars();
      return;
    }
    s.date = String(raw.date || dateKey(t));
    s.ml = Math.max(0, Number(raw.ml) || 0);
    s.cups = Math.max(0, Number(raw.cups) || 0);
    s.history = Array.isArray(raw.history) ? raw.history.filter((h) => h && h.date).map((h) => ({ date: String(h.date), ml: Math.max(0, Number(h.ml) || 0) })).slice(-HISTORY_MAX) : [];
    s.lastAt = Number(raw.lastAt) || t;
    s.snoozeUntil = Number(raw.snoozeUntil) || 0;
    s.celebrated = !!raw.celebrated;
    rollDay(t);
    paintBars();
  }

  function quiet(t) {
    const h = new Date(t).getHours();
    return h >= QUIET_FROM || h < QUIET_TO;
  }

  function cupsText() {
    const c = cfg();
    return '今天 ' + s.cups + ' 杯 · ' + s.ml + ' / ' + c.goalMl + ' ml。';
  }

  function drink(silent) {
    const c = cfg();
    rollDay(now());
    s.ml += c.cupMl;
    s.cups += 1;
    s.lastAt = now();
    s.snoozeUntil = 0;
    const hit = s.history.find((h) => h.date === s.date);
    if (hit) hit.ml = s.ml;
    save();
    paintBars();
    if (!silent) {
      if (s.ml >= c.goalMl && !s.celebrated) {
        s.celebrated = true;
        save();
        say(line('goal', { ml: s.ml }), 6000);
      } else {
        say(line('drink', { today: cupsText() }), 5000);
      }
      activity.clear();
    }
    return cupsText();
  }

  function due(t) {
    const c = cfg();
    if (s.ml >= c.goalMl) return false;
    if (quiet(t)) return false;
    if (s.snoozeUntil) return t >= s.snoozeUntil;   // 延后过的，到点就喊，不再等一个完整间隔
    return t - s.lastAt >= c.intervalMin * 60000;
  }

  function tick() {
    const t = now();
    rollDay(t);
    if (!due(t)) return;
    const c = cfg();
    s.lastAt = t;
    s.snoozeUntil = 0;
    save();
    say(line('due', { today: cupsText() }), 6000);
    activity.set({ kind: 'wait', label: '喝水 ' + s.ml + '/' + c.goalMl + ' ml', ttlMs: 60000 });
  }

  function snooze() {
    if (s.ml >= cfg().goalMl) return '今天已经喝够了';
    s.snoozeUntil = now() + SNOOZE_MS;
    s.lastAt = now();
    save();
    return line('snooze');
  }

  function today() {
    rollDay(now());
    return cupsText();
  }

  function start() {
    if (!s.timer) {
      s.timer = setTimer(() => tick(), TICK_MS);
      tick();   // 启动先看一次表：上次关掉时就已经到点的话，别让人再等半分钟
    }
  }

  load();

  return {
    start, tick, drink: () => drink(false), snooze, today,
    get ml() { return s.ml; },
    get cups() { return s.cups; },
    get firstRun() { return s.firstRun; },
    stop() { if (s.timer) { clearTimer(s.timer); s.timer = null; } }
  };
}

exports._createReminder = createReminder;
exports.LINES = LINES;
exports.LINE_SCENES = {
  due: '该喝水了', drink: '记一杯', goal: '到目标', snooze: '延后', hello: '启动问候'
};

exports.activate = function (ctx) {
  const num = (key, fallback) => {
    const v = Number(ctx.settings.get(key, fallback));
    return Number.isFinite(v) && v > 0 ? Math.round(v) : fallback;
  };
  const r = createReminder({
    storage: ctx.storage,
    panel: ctx.panel,
    activity: ctx.activity,
    say: (text, ms) => ctx.say(text, ms),
    lines: ctx.lines,
    config: () => ({
      intervalMin: num('intervalMin', 60),
      cupMl: num('cupMl', 250),
      goalMl: num('goalMl', 2000)
    })
  });

  ctx.commands.register('drink', '喝一杯', () => r.drink());
  ctx.commands.register('snooze', '延后 10 分', () => r.snooze());
  ctx.commands.register('today', '今日', () => r.today());

  ctx.settings.onChange((key, value) => {
    if (key === 'intervalMin') ctx.say('好，每 ' + value + ' 分钟提醒你一次。', 4500);
    else if (key === 'cupMl') ctx.say('一杯按 ' + value + ' ml 算。', 4500);
    else if (key === 'goalMl') ctx.say('今天目标 ' + value + ' ml，慢慢来。', 4500);
  });

  const hello = (ctx.lines && typeof ctx.lines.pick === 'function')
    ? ctx.lines.pick('hello', LINES.hello, { min: num('intervalMin', 60) })
    : helloLine('hello', { min: num('intervalMin', 60) });
  if (r.firstRun) ctx.say(hello, 5000);
  r.start();

  return {
    deactivate() { r.stop(); }
  };
};
