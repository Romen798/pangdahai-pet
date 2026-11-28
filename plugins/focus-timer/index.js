/*
 * 番茄钟：25 分钟专注 + 5 分钟休息，头顶徽标显示倒计时。
 *
 * 插件只申请 activity / say / commands 三项：
 *   - activity 写徽标倒计时（每 10 秒刷一次，避免撞上每分钟 60 次的限流）
 *   - say 在切换阶段时提醒一句（安静模式下会被宿主吞掉）
 *   - commands 在面板「插件」卡里挂三个按钮：开始 / 停止 / 跳过
 *
 * 不碰表情：插件没有资格让鲸鱼换脸。
 */
'use strict';

const FOCUS_MS = 25 * 60 * 1000;
const BREAK_MS = 5 * 60 * 1000;
const BADGE_EVERY_MS = 10000;   // 10 秒一次 → 每分钟 6 次，远低于限流
const TTL_MS = 15000;           // 超过 15 秒没续期就自动消失

const mmss = (ms) => {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0');
};

/**
 * 会话逻辑抽出来，方便用假时钟测：不直接依赖 Date.now / setInterval。
 * @param {object} deps {activity, say, now, setInterval, clearInterval}
 */
function createSession(deps) {
  const now = deps.now || (() => Date.now());
  const setTimer = deps.setInterval || ((fn, ms) => setInterval(fn, ms));
  const clearTimer = deps.clearInterval || ((id) => clearInterval(id));

  const s = {
    phase: null,          // null | 'focus' | 'break'
    startedAt: 0,
    duration: 0,
    lastBadgeAt: 0,
    timer: null
  };

  function publish(force) {
    const t = now();
    if (!force && t - s.lastBadgeAt < BADGE_EVERY_MS) return;
    s.lastBadgeAt = t;
    const elapsed = Math.min(s.duration, t - s.startedAt);
    const left = s.duration - elapsed;
    const percent = Math.round((elapsed / s.duration) * 100);
    const label = (s.phase === 'focus' ? '专注 ' : '休息 ') + mmss(left);
    deps.activity.set({ kind: s.phase === 'focus' ? 'focus' : 'wait', label, progress: percent, ttlMs: TTL_MS });
  }

  function enter(phase) {
    s.phase = phase;
    s.startedAt = now();
    s.duration = phase === 'focus' ? deps.focusMs : deps.breakMs;
    publish(true);
    if (!s.timer) s.timer = setTimer(() => tick(), 1000);
  }

  function finish() {
    s.phase = null;
    if (s.timer) { clearTimer(s.timer); s.timer = null; }
    deps.activity.clear();
  }

  function next() {
    if (s.phase === 'focus') {
      deps.say('专注结束，起来走两步。', 6000);
      enter('break');
    } else if (s.phase === 'break') {
      deps.say('休息结束，回来继续。', 5000);
      finish();
    }
  }

  function tick() {
    if (!s.phase) return;
    if (now() - s.startedAt >= s.duration) { next(); return; }
    publish(false);
  }

  function start() {
    if (s.phase === 'focus') { enter('focus'); return '已经在专注，重新计时'; }
    enter('focus');
    return '开始专注 25 分钟';
  }

  function stop() {
    if (!s.phase) return '现在没在计时';
    const was = s.phase;
    finish();
    return was === 'focus' ? '专注停了' : '休息跳过';
  }

  function skip() {
    if (!s.phase) return '现在没在计时';
    next();
    return '跳到下一段';
  }

  return { start, stop, skip, tick, get phase() { return s.phase; } };
}

exports._createSession = createSession;

exports.activate = function (ctx) {
  const session = createSession({
    focusMs: FOCUS_MS,
    breakMs: BREAK_MS,
    activity: ctx.activity,
    say: (text, ms) => ctx.say(text, ms)
  });

  ctx.commands.register('start', '开始专注', () => session.start());
  ctx.commands.register('stop', '停止', () => session.stop());
  ctx.commands.register('skip', '跳过', () => session.skip());

  ctx.say('番茄钟在面板里等着，点「开始专注」。', 4000);

  return {
    deactivate() { session.stop(); }
  };
};
