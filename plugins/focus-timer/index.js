/*
 * 番茄钟 1.1：25 分钟专注 + 5 分钟休息，头顶徽标显示倒计时。
 *
 * 插件申请 activity / say / commands / storage 四项：
 *   - activity 写徽标倒计时（每 10 秒刷一次，避免撞上每分钟 60 次的限流）
 *   - say 在切换阶段时提醒一句（安静模式下会被宿主吞掉）
 *   - commands 在面板「插件」卡里挂按钮：25 / 15 / 45 分钟、停止、跳过
 *   - storage 存「正在跑的计时」和「今天做了几个」，重启后接着倒计时
 *
 * 不碰表情：插件没有资格让鲸鱼换脸。
 */
'use strict';

const FOCUS_MS = 25 * 60 * 1000;
const BREAK_MS = 5 * 60 * 1000;
const BADGE_EVERY_MS = 10000;   // 10 秒一次 → 每分钟 6 次，远低于限流
const TTL_MS = 15000;           // 超过 15 秒没续期就自动消失
const SAVE_EVERY_MS = 60000;    // 计时存盘：一分钟一次，别每 10 秒刷一遍磁盘
const FOCUS_PRESETS = [25, 15, 45];

const mmss = (ms) => {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0');
};

const dayKey = (t) => {
  const d = new Date(t);
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
};

/**
 * 会话逻辑抽出来，方便用假时钟测：不直接依赖 Date.now / setInterval。
 * @param {object} deps {activity, say, now, setInterval, clearInterval, storage}
 */
function createSession(deps) {
  const now = deps.now || (() => Date.now());
  const setTimer = deps.setInterval || ((fn, ms) => setInterval(fn, ms));
  const clearTimer = deps.clearInterval || ((id) => clearInterval(id));
  const store = deps.storage || { get: () => null, set: () => false };

  const s = {
    phase: null,          // null | 'focus' | 'break'
    startedAt: 0,
    duration: 0,
    focusMs: deps.focusMs || FOCUS_MS,
    lastBadgeAt: 0,
    lastSaveAt: 0,
    timer: null,
    today: '',
    doneToday: 0,
    greeted: ''
  };

  function loadStats() {
    const raw = store.get('stats', null);
    const t = now();
    s.today = dayKey(t);
    if (raw && raw.date === s.today && Number.isFinite(raw.count)) s.doneToday = Math.max(0, Math.floor(raw.count));
    else { s.doneToday = 0; store.set('stats', { date: s.today, count: 0 }); }
  }
  loadStats();

  function addDone() {
    const today = dayKey(now());
    if (today !== s.today) { s.today = today; s.doneToday = 0; }
    s.doneToday += 1;
    store.set('stats', { date: s.today, count: s.doneToday });
  }

  function saveSession() {
    if (!s.phase) { store.set('session', null); return; }
    s.lastSaveAt = now();
    store.set('session', {
      v: 1, phase: s.phase, startedAt: s.startedAt,
      duration: s.duration, focusMs: s.focusMs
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
    s.phase = phase;
    s.startedAt = Number.isFinite(startedAt) ? startedAt : now();
    s.duration = phase === 'focus' ? s.focusMs : deps.breakMs;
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
    deps.say('🍅 第 ' + s.doneToday + ' 个专注完成，休息 5 分钟。', 8000);
    enter('break');
  }

  function tick() {
    if (!s.phase) return;
    const t = now();
    if (t - s.startedAt >= s.duration) {
      if (s.phase === 'focus') completeFocus();
      else finish('休息结束，回来继续。');
      return;
    }
    publish(false);
    if (t - s.lastSaveAt >= SAVE_EVERY_MS) saveSession();
  }

  function start(minutes) {
    const m = Number(minutes);
    if (FOCUS_PRESETS.indexOf(m) >= 0) s.focusMs = m * 60 * 1000;
    enter('focus');
    return '开始专注 ' + Math.round(s.focusMs / 60000) + ' 分钟';
  }

  function stop() {
    if (!s.phase) return '现在没在计时';
    const was = s.phase;
    finish();
    return was === 'focus' ? '专注停了' : '休息跳过';
  }

  function skip() {
    if (!s.phase) return '现在没在计时';
    if (s.phase === 'focus') {
      deps.say('这轮专注跳过，直接休息。', 4000);
      enter('break');
    } else {
      finish('休息结束，回来继续。');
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
    if (Number.isFinite(Number(raw.focusMs))) s.focusMs = Number(raw.focusMs);

    const t = now();
    let done = 0;
    for (let guard = 0; guard < 20 && t - startedAt >= duration; guard++) {
      startedAt += duration;
      if (phase === 'focus') {
        addDone();
        done += 1;
        phase = 'break';
        duration = deps.breakMs;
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

  return {
    start, stop, skip, tick, resume,
    get phase() { return s.phase; },
    get doneToday() { return s.doneToday; }
  };
}

exports._createSession = createSession;
exports.FOCUS_PRESETS = FOCUS_PRESETS;

exports.activate = function (ctx) {
  const session = createSession({
    focusMs: FOCUS_MS,
    breakMs: BREAK_MS,
    activity: ctx.activity,
    say: (text, ms) => ctx.say(text, ms),
    storage: ctx.storage
  });

  const preset = (m) => () => session.start(m);
  ctx.commands.register('start25', '专注 25', preset(25));
  ctx.commands.register('start15', '专注 15', preset(15));
  ctx.commands.register('start45', '专注 45', preset(45));
  ctx.commands.register('stop', '停止', () => session.stop());
  ctx.commands.register('skip', '跳过', () => session.skip());

  const resumed = session.resume();
  if (resumed) ctx.say(resumed, 5000);
  else ctx.say('番茄钟在面板里等着，点「专注 25」。', 4000);

  return {
    deactivate() { session.stop(); }
  };
};
