/*
 * petTalker.js —— 什么时候该她主动开口（纯逻辑，可注入时间，便于测试）
 *
 * 原则：宁可少说，不要烦人。
 *   1. 只在她"有理由"的时候说：活干完了、你太久没理她、太晚了、早上刚见
 *   2. 任意两句之间至少隔 minGapMs（默认 6 分钟），避免规则叠在一起连环轰炸
 *   3. 23:00-07:00 静默，除了"还不睡"这一条
 *   4. 每条规则各自只触发一次，靠"活动"重置，不靠定时刷新
 */

'use strict';

const { mergePool } = require('./lines');

const POOLS = {
  done: ['这条过了。', '干完了，歇会儿。', '收工。', '跑完了，没炸。'],
  errorRecover: ['缓过来了。', '刚才那下挺吓人。'],
  nudge: ['还在吗？', '我在这儿呢。', '你要是忙，我不吵。'],
  late: ['还不睡？', '这个点了，明天再弄。', '眼睛不要了？'],
  morning: ['早。', '醒了？', '今天干点啥。']
};

const DEFAULTS = {
  minGapMs: 6 * 60 * 1000,
  nudgeMs: 20 * 60 * 1000,
  quietFrom: 23,
  quietTo: 7,
  morningFrom: 7,
  morningTo: 11,
  lateFrom: 0,
  lateTo: 5
};

function pick(pool, last) {
  if (!pool || !pool.length) return '';
  let i = Math.floor(Math.random() * pool.length);
  if (pool.length > 1 && i === last) i = (i + 1) % pool.length;
  return pool[i];
}

class PetTalker {
  constructor(opts = {}) {
    this.cfg = Object.assign({}, DEFAULTS);
    for (const k of Object.keys(DEFAULTS)) {
      if (opts[k] !== undefined && opts[k] !== null) this.cfg[k] = opts[k];
    }
    this.now = typeof opts.now === 'function' ? opts.now : () => Date.now();

    const t = this.now();
    this.lastActivity = t;
    this.lastSayAt = t;          // 刚启动的 6 分钟内不说话
    this.lastKind = {};
    // 用户自定义的主动台词：{ 场景: [句子] }，没填就只用默认池
    this.customLines = (opts.customLines && typeof opts.customLines === 'object') ? opts.customLines : {};
    this.nudged = false;
    this.greetedDay = null;
    this.lateDay = null;
  }

  // 用户动了一下（点、拖、聊天）：重置"太久没理"和"今天见过了"的判定
  activity() {
    this.lastActivity = this.now();
    this.nudged = false;
  }

  _hour(t) { return new Date(t).getHours(); }
  _day(t) { return new Date(t).toDateString(); }

  _quiet(t) {
    const h = this._hour(t);
    return h >= this.cfg.quietFrom || h < this.cfg.quietTo;
  }

  _gapOk(t) { return t - this.lastSayAt >= this.cfg.minGapMs; }

  _emit(kind, t) {
    const pool = mergePool(POOLS[kind], this.customLines[kind]);
    const text = pick(pool, this.lastKind[kind]);
    this.lastKind[kind] = pool.indexOf(text);
    this.lastSayAt = t;
    return { kind, text };
  }

  // 状态回落：只在"活干完了"的时候说，聊天成功、报错恢复不算
  stateChanged(from, to) {
    const t = this.now();
    if (from !== 'working') return null;
    if (to === 'working' || to === 'error') return null;
    if (this._quiet(t) || !this._gapOk(t)) return null;
    return this._emit('done', t);
  }

  // 每秒问一次：现在有没有话想说
  tick(snapshot) {
    const t = this.now();
    const h = this._hour(t);
    const day = this._day(t);
    const idle = t - this.lastActivity;

    // 深夜还在动 → 劝睡（一晚只一次，不受静默限制）
    if (h >= this.cfg.lateFrom && h < this.cfg.lateTo &&
        idle <= 5 * 60 * 1000 && this.lateDay !== day && this._gapOk(t)) {
      this.lateDay = day;
      return this._emit('late', t);
    }

    if (this._quiet(t)) return null;

    // 早上第一次互动 → 打招呼（当天只一次）
    if (h >= this.cfg.morningFrom && h < this.cfg.morningTo &&
        idle <= 90 * 1000 && this.greetedDay !== day && this._gapOk(t)) {
      this.greetedDay = day;
      return this._emit('morning', t);
    }

    // 太久没人理 → 蹭一下（每次互动只一次）
    if (!this.nudged && idle >= this.cfg.nudgeMs && this._gapOk(t)) {
      const snap = snapshot || {};
      if (snap.state === 'working') return null;   // 正忙就不打扰，等它干完
      this.nudged = true;
      return this._emit('nudge', t);
    }

    return null;
  }
}

module.exports = { PetTalker, POOLS, DEFAULTS };
