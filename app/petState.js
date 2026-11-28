/*
 * petState.js —— 桌宠状态机（主进程侧，纯逻辑，不碰 UI）
 *
 * 只回答一个问题：发生了这件事，她该是什么状态、说什么话。
 * 渲染端拿到 { state, mood, line } 自己映射到 CSS 类，不参与判定。
 *
 * 规则要点：
 *   1. 高优先级状态可以立即抢占（error > working > thinking > happy > annoyed > attention > sleepy > idle）
 *   2. 同级或低级切换要过 DWELL_MS，避免外部状态频繁刷新把动画抖成癫痫
 *   3. 心情值 mood（0-100）：摸头涨、戳尾巴掉、长时间不理会缓慢回落
 *   4. 所有判定都可注入 now()，方便测试脚本伪造时间
 */

'use strict';

const PRIORITY = {
  idle: 10,
  sleepy: 30,
  attention: 40,
  annoyed: 45,
  happy: 50,
  thinking: 60,
  working: 70,
  error: 90
};

const DWELL_MS = 900;            // 同级/降级切换的最小停留
const STREAK_MS = 1200;          // 连点判定窗口
const STREAK_LIMIT = 4;          // 几连点算手欠
const IDLE_TO_SLEEPY_MS = 100000; // 100 秒没人理就困
const REMOTE_TIMEOUT_MS = 45000;  // working/thinking 没新消息就回落
const ERROR_HOLD_MS = 12000;      // error 状态自己撑多久

const LINES = {
  attention: ['在呢。', '有事说事。', '戳我干嘛。', '哎。', '别戳腰，痒。'],
  happy: ['嗯，舒服。', '头可以摸。', '再来一下。', '这次摸对了。'],
  feed: ['嚼嚼…有点咸。', '这条不错，再来。', '鱼干到位了。', '吃完有力气干活。', '谢谢，我记着了。'],
  annoyed: ['尾巴不能碰。', '你手欠是吧。', '再点我就生气。', '烦着呢。', '干活呢，别戳我。'],
  sleepy: ['困了，别吵。', '我眯会儿。', '灯关了再叫我。'],
  working: ['干活呢，别打扰。', '进度我盯着。', '这条还在跑。'],
  thinking: ['让我想想。', '别催。', '脑子里在排队。'],
  error: ['出岔子了。', '这条没过。', '卡住了。']
};

const REMOTE_MAP = {
  idle: 'idle',
  thinking: 'thinking',
  working: 'working',
  busy: 'working',
  error: 'error',
  failed: 'error',
  done: 'happy',
  success: 'happy'
};

function clamp(n, lo, hi) {
  if (!Number.isFinite(n)) return lo;
  return n < lo ? lo : n > hi ? hi : n;
}

class PetEngine {
  constructor(opts = {}) {
    this.now = typeof opts.now === 'function' ? opts.now : () => Date.now();
    this.mood = clamp(opts.mood == null ? 60 : Number(opts.mood), 0, 100);
    this.state = 'idle';
    this.line = '';
    this.since = this.now();
    this.lastPoke = this.now();
    this.lastRemote = 0;
    this.lastTick = this.now();
    this.streak = 0;
    this.lastLineByState = {};
  }

  snapshot() {
    return { state: this.state, mood: Math.round(this.mood), line: this.line, ts: this.now() };
  }

  _line(state) {
    const pool = LINES[state];
    if (!pool || !pool.length) return '';
    let i = Math.floor(Math.random() * pool.length);
    if (pool.length > 1 && i === this.lastLineByState[state]) i = (i + 1) % pool.length;
    this.lastLineByState[state] = i;
    return pool[i];
  }

  _set(next, line, force) {
    const t = this.now();
    const out = this.snapshot();

    if (next === this.state) {
      // 同状态重入：不重启动画，只换台词（避免"同一状态反复刷新把动作打断"）
      if (line) this.line = line;
      return Object.assign({ changed: false }, this.snapshot());
    }

    const canPreempt = PRIORITY[next] > PRIORITY[this.state];
    if (!force && !canPreempt && t - this.since < DWELL_MS) {
      return Object.assign({ changed: false }, out);
    }

    this.state = next;
    this.since = t;
    this.line = line || '';
    return Object.assign({ changed: true }, this.snapshot());
  }

  push(type, payload = {}) {
    const t = this.now();

    if (type === 'poke') {
      this.streak = (t - this.lastPoke <= STREAK_MS) ? this.streak + 1 : 1;
      this.lastPoke = t;
      const zone = payload.zone || 'body';

      if (this.state === 'working') {
        this.mood = clamp(this.mood - 4, 0, 100);
        return this._set('annoyed', '干活呢，别戳我。', true);
      }
      if (zone === 'tail' || this.streak >= STREAK_LIMIT) {
        this.mood = clamp(this.mood - 5, 0, 100);
        return this._set('annoyed', this._line('annoyed'), false);
      }
      if (this.mood < 30) {
        // 心情差的时候，摸头也只是勉强搭理
        this.mood = clamp(this.mood + 1, 0, 100);
        return this._set('attention', '没心情。', false);
      }
      if (zone === 'head') {
        this.mood = clamp(this.mood + 3, 0, 100);
        return this._set('happy', this._line('happy'), false);
      }
      this.mood = clamp(this.mood + 2, 0, 100);
      return this._set('attention', this._line('attention'), false);
    }

    if (type === 'feed') {
      this.lastPoke = t;
      // 干活/思考/出错的时候不打断，只把话放下来
      if (this.state === 'working' || this.state === 'thinking' || this.state === 'error') {
        return this._set(this.state, '放这儿，我等会儿吃。');
      }
      this.mood = clamp(this.mood + 8, 0, 100);
      return this._set('happy', this._line('feed'), true);
    }

    if (type === 'fling') {
      this.lastPoke = t;
      this.mood = clamp(this.mood - 1, 0, 100);
      return this._set('attention', '', false);
    }

    if (type === 'alarm') {
      this.lastPoke = t;
      return this._set('attention', '时间到了。', true);
    }

    if (type === 'remote') {
      const next = REMOTE_MAP[payload.state] || 'idle';
      this.lastRemote = t;
      return this._set(next, payload.message || this._line(next), true);
    }

    // 对话：问出去时先切 thinking（走 lastRemote，超时能自己回落），
    // 拿到回复才切 happy；失败不摆 error，伤害太大，用 attention 表示"我在听但没连上"
    if (type === 'ask') {
      this.lastPoke = t;
      this.lastRemote = t;
      return this._set('thinking', '', true);
    }

    if (type === 'chat') {
      this.lastPoke = t;
      if (payload && payload.ok) {
        this.mood = clamp(this.mood + 2, 0, 100);
        return this._set('happy', '', true);
      }
      return this._set('attention', '', true);
    }

    return Object.assign({ changed: false }, this.snapshot());
  }

  tick() {
    const t = this.now();
    const dt = Math.max(0, t - this.lastTick);
    this.lastTick = t;

    // 心情缓慢回落，约 -6/小时：够慢，不然一天就被磨平
    this.mood = clamp(this.mood - (6 * dt) / 3600000, 0, 100);

    if ((this.state === 'working' || this.state === 'thinking') &&
        this.lastRemote && t - this.lastRemote > REMOTE_TIMEOUT_MS) {
      return this._set('idle', '', false);
    }
    if (this.state === 'error' && t - this.since > ERROR_HOLD_MS) {
      return this._set('idle', '', false);
    }
    if (this.state !== 'sleepy' && t - this.lastPoke > IDLE_TO_SLEEPY_MS) {
      return this._set('sleepy', this._line('sleepy'), false);
    }
    return Object.assign({ changed: false }, this.snapshot());
  }
}

module.exports = { PetEngine, PRIORITY, LINES };
