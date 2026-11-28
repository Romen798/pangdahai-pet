/*
 * 番茄钟 1.2：专注 + 休息，时长由用户在面板里填，头顶徽标显示倒计时。
 *
 * 插件申请 activity / say / commands / storage / settings 五项：
 *   - settings：面板自动画两个数字框（专注分钟、休息分钟），宿主 clamp 后存
 *   - activity：徽标倒计时（每 10 秒刷一次，避开每分钟 60 次的限流）
 *   - say：阶段切换提醒（安静模式下会被宿主吞掉）
 *   - commands：开始 / 停止 / 跳过
 *   - storage：正在跑的计时、今日番茄数、近 14 天历史
 *   - panel.bars：面板插件卡里的近 7 天小柱图
 */
'use strict';

const BADGE_EVERY_MS = 10000;   // 10 秒一次 → 每分钟 6 次，远低于限流
const TTL_MS = 15000;           // 超过 15 秒没续期就自动消失
const SAVE_EVERY_MS = 60000;    // 计时存盘：一分钟一次，别每 10 秒刷一遍磁盘
const HISTORY_MAX = 14;         // 留两周，面板只画最近 7 天
const BARS_DAYS = 7;

const mmss = (ms) => {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0');
};

const dateKey = (t) => {
  const d = new Date(t);
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
};

// 台词：每个场景 3 句轮着来，同一句不连着出现两次
const LINES = {
  start: ['开始专注，我不吵你。', '计时了，手机扣过去。', '这 {min} 分钟归你一个人。', '开工。我替你盯着表。'],
  complete: ['🍅 第 {n} 个番茄到手，起来走走。', '🍅 专注完成！这是今天的第 {n} 个。', '🍅 {n} 个了，休息 {min} 分钟，别看屏幕。', '🍅 这轮坐得住，第 {n} 个番茄。'],
  breakEnd: ['休息结束，回来继续。', '够了，回来吧，下一个番茄。', '活动完了？该坐回去了。', '时间到，接着来。'],
  skipFocus: ['这轮跳过了，不算数，直接休息。', '行吧，这轮不算，歇会儿。', '跳了。下一个认真点。'],
  stopFocus: ['专注停了。', '停了，想好了再开。', '行，先停。表我收着。'],
  stopBreak: ['休息不歇了？那就开工。', '休息提前结束。']
};

// 简单的轮换器：随机挑，但避开上一句；{n}/{min} 用 args 填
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

/**
 * 会话逻辑抽出来，方便用假时钟测：不直接依赖 Date.now / setInterval。
 * @param {object} deps {activity, panel, say, now, setInterval, clearInterval, storage, config}
 */
function createSession(deps) {
  const now = deps.now || (() => Date.now());
  const setTimer = deps.setInterval || ((fn, ms) => setInterval(fn, ms));
  const clearTimer = deps.clearInterval || ((id) => clearInterval(id));
  const store = deps.storage || { get: () => null, set: () => false };
  const cfg = deps.config || (() => ({ focusMin: 25, breakMin: 5 }));
  const panel = deps.panel || { bars: () => false };
  // 优先用宿主借给插件的台词池：默认句子 + 用户在面板里加的
  const line = (deps.lines && typeof deps.lines.pick === 'function')
    ? (kind, args) => deps.lines.pick(kind, LINES[kind], args)
    : makePicker();

  const s = {
    phase: null,          // null | 'focus' | 'break'
    startedAt: 0,
    duration: 0,
    lastBadgeAt: 0,
    lastSaveAt: 0,
    timer: null,
    today: '',
    doneToday: 0,
    history: [],
    greeted: ''
  };

  function loadStats() {
    const raw = store.get('stats', null);
    const t = now();
    s.today = dateKey(t);
    s.history = (raw && Array.isArray(raw.history)) ? raw.history.filter((h) => h && typeof h.date === 'string' && Number.isFinite(h.count)).map((h) => ({ date: h.date, count: h.count })).slice(-HISTORY_MAX) : [];
    const hit = s.history.find((h) => h.date === s.today);
    s.doneToday = hit ? hit.count : 0;
    if (!hit) { s.history.push({ date: s.today, count: 0 }); s.history = s.history.slice(-HISTORY_MAX); }
    paintBars();
  }

  function saveStats() {
    store.set('stats', { date: s.today, count: s.doneToday, history: s.history });
  }

  function paintBars() {
    const last = s.history.slice(-BARS_DAYS);
    panel.bars(last.map((h) => ({ label: h.date.slice(5), value: h.count })));
  }

  function addDone() {
    const today = dateKey(now());
    if (today !== s.today) {
      s.today = today;
      s.doneToday = 0;
      s.history.push({ date: today, count: 0 });
      s.history = s.history.slice(-HISTORY_MAX);
    }
    s.doneToday += 1;
    const hit = s.history.find((h) => h.date === s.today);
    if (hit) hit.count = s.doneToday;
    else { s.history.push({ date: s.today, count: s.doneToday }); s.history = s.history.slice(-HISTORY_MAX); }
    saveStats();
    paintBars();
  }

  function saveSession() {
    if (!s.phase) { store.set('session', null); return; }
    s.lastSaveAt = now();
    store.set('session', {
      v: 1, phase: s.phase, startedAt: s.startedAt,
      duration: s.duration, focusMin: cfg().focusMin
    });
  }

  function publish(force) {
    const t = now();
    if (!force && t - s.lastBadgeAt < BADGE_EVERY_MS) return;
    s.lastBadgeAt = t;
    const elapsed = Math.min(s.duration, t - s.startedAt);
    const left = s.duration - elapsed;
    const percent = Math.round((elapsed / s.duration) * 100);
    const isFocus = s.phase === 'focus';
    let label = (isFocus ? '专注 ' : '休息 ') + mmss(left);
    if (!isFocus && s.doneToday > 0) label += ' · 🍅' + s.doneToday;
    deps.activity.set({ kind: isFocus ? 'focus' : 'wait', label, progress: percent, ttlMs: TTL_MS });
  }

  // 进入某一段；startedAt 显式传入时用于「重启后接着走」
  function enter(phase, startedAt) {
    const c = cfg();
    s.phase = phase;
    s.startedAt = Number.isFinite(startedAt) ? startedAt : now();
    s.duration = (phase === 'focus' ? c.focusMin : c.breakMin) * 60000;
    publish(true);
    saveSession();
    if (!s.timer) s.timer = setTimer(() => tick(), 1000);
  }

  function finish(reason) {
    s.phase = null;
    if (s.timer) { clearTimer(s.timer); s.timer = null; }
    deps.activity.clear();
    saveSession();
    if (reason) deps.say(reason, 5000);
  }

  function completeFocus() {
    addDone();
    deps.say(line('complete', { n: s.doneToday, min: cfg().breakMin }), 8000);
    enter('break');
  }

  function tick() {
    if (!s.phase) return;
    const t = now();
    if (t - s.startedAt >= s.duration) {
      if (s.phase === 'focus') completeFocus();
      else finish(line('breakEnd'));
      return;
    }
    publish(false);
    if (t - s.lastSaveAt >= SAVE_EVERY_MS) saveSession();
  }

  function start() {
    enter('focus');
    deps.say(line('start', { min: cfg().focusMin }), 4500);
    return '开始专注 ' + cfg().focusMin + ' 分钟';
  }

  function stop() {
    if (!s.phase) return '现在没在计时';
    const was = s.phase;
    finish(was === 'focus' ? line('stopFocus') : line('stopBreak'));
    return was === 'focus' ? '专注停了' : '休息跳过';
  }

  function skip() {
    if (!s.phase) return '现在没在计时';
    if (s.phase === 'focus') {
      deps.say(line('skipFocus'), 4500);
      enter('break');
    } else {
      finish(line('breakEnd'));
    }
    return '跳到下一段';
  }

  // 重启后恢复：同一段没走完就接着倒计时；走完了就快进（可能连跨好几段）
  function resume() {
    const raw = store.get('session', null);
    if (!raw || !raw.phase) return '';
    let phase = raw.phase === 'break' ? 'break' : 'focus';
    let startedAt = Number(raw.startedAt);
    let duration = Number(raw.duration);
    if (!Number.isFinite(startedAt) || !Number.isFinite(duration) || duration <= 0) return '';

    const t = now();
    let done = 0;
    for (let guard = 0; guard < 20 && t - startedAt >= duration; guard++) {
      startedAt += duration;
      if (phase === 'focus') {
        addDone();
        done += 1;
        phase = 'break';
        duration = cfg().breakMin * 60000;
      } else {
        phase = null;
        break;
      }
    }

    if (!phase) {
      finish();
      return done
        ? '你不在的时候完成了 ' + done + ' 个番茄，休息也结束了。'
        : '上一轮已经结束了，随时可以再开一个番茄。';
    }
    enter(phase, startedAt);
    const left = duration - (t - startedAt);
    if (done) return '你不在的时候完成了 ' + done + ' 个番茄，现在在' + (phase === 'break' ? '休息' : '专注') + '，还剩 ' + mmss(left) + '。';
    return (phase === 'focus' ? '接着倒计时，还剩 ' : '休息还剩 ') + mmss(left) + '。';
  }

  loadStats();

  return {
    start, stop, skip, tick, resume,
    get phase() { return s.phase; },
    get doneToday() { return s.doneToday; },
    get history() { return s.history.slice(); }
  };
}

exports._createSession = createSession;
exports.LINES = LINES;
exports.LINE_SCENES = {
  start: '开始专注', complete: '完成一个', breakEnd: '休息结束',
  skipFocus: '跳过专注', stopFocus: '停止专注', stopBreak: '休息提前结束'
};

exports.activate = function (ctx) {
  const num = (key, fallback) => {
    const v = Number(ctx.settings.get(key, fallback));
    return Number.isFinite(v) && v > 0 ? Math.round(v) : fallback;
  };
  const session = createSession({
    activity: ctx.activity,
    panel: ctx.panel,
    say: (text, ms) => ctx.say(text, ms),
    storage: ctx.storage,
    lines: ctx.lines,
    config: () => ({ focusMin: num('focusMin', 25), breakMin: num('breakMin', 5) })
  });

  ctx.commands.register('start', '开始专注', () => session.start());
  ctx.commands.register('stop', '停止', () => session.stop());
  ctx.commands.register('skip', '跳过', () => session.skip());

  // 面板改完时长，回一句，别让人觉得点了没反应
  ctx.settings.onChange((key, value) => {
    if (key === 'focusMin') ctx.say('好，接下来 ' + value + ' 分钟一轮。', 4500);
    else if (key === 'breakMin') ctx.say('休息改成 ' + value + ' 分钟了。', 4500);
  });

  const resumed = session.resume();
  if (resumed) ctx.say(resumed, 5000);
  else ctx.say('番茄钟在面板里等着，' + num('focusMin', 25) + ' 分钟一段。', 4000);

  return {
    deactivate() { session.stop(); }
  };
};
