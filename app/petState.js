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
// 心情随时间回落的下限：不由「陪得少」把鲸鱼磨到 0——她可以没精神，但不该永远哄不好
const MOOD_DECAY_FLOOR = 30;

// 活动层：只回答"她在干什么"，不参与表情优先级。
// 取值收窄成白名单，插件传花活也只会落到 custom，渲染端不用做防御。
const ACTIVITY_KINDS = [
  'idle', 'code', 'build', 'test', 'search', 'wait', 'chat', 'focus', 'done', 'custom'
];
const ACTIVITY_TTL_DEFAULT_MS = 30000;   // 没带 ttl 时 30 秒过期
const ACTIVITY_TTL_MAX_MS = 10 * 60000;  // 上限 10 分钟，防僵尸状态
const ACTIVITY_IDLE_CLEAR_MS = 30000;    // 情绪回 idle 30 秒后清空活动
const { mergePool } = require('./lines');

const LINES = {
  attention: ['在呢。', '有事说事。', '戳我干嘛。', '哎。', '别戳腰，痒。'],
  happy: ['嗯，舒服。', '头可以摸。', '再来一下。', '这次摸对了。'],
  feed: ['嚼嚼…有点咸。', '这条不错，再来。', '鱼干到位了。', '吃完有力气干活。', '谢谢，我记着了。'],
  annoyed: ['尾巴不能碰。', '你手欠是吧。', '再点我就生气。', '烦着呢。', '干活呢，别戳我。'],
  sleepy: ['困了，别吵。', '我眯会儿。', '灯关了再叫我。'],
  working: ['干活呢，别打扰。', '进度我盯着。', '这条还在跑。'],
  thinking: ['让我想想。', '别催。', '脑子里在排队。'],
  error: ['出岔子了。', '这条没过。', '卡住了。'],
  // 心情差时的台词：不是骂人，只是没精神；比一句冷冰冰的「没心情」多点人味
  low: ['没心情。', '让我缓会儿。', '今天有点丧。', '不太想动。', '别闹，我发会儿呆。']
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

// 活动对象归一化：宁可丢字段，也不让上游把状态机弄脏。
// 返回 null 表示"没有活动"，调用方按清除处理。
function normalizeActivity(input, fallbackSource) {
  if (input === null || input === undefined) return null;
  if (typeof input !== 'object') return null;

  const rawKind = String(input.kind || '').trim().toLowerCase();
  if (rawKind === 'idle') return null;

  const kind = ACTIVITY_KINDS.indexOf(rawKind) >= 0 ? rawKind : 'custom';
  const label = String(input.label || '').trim().slice(0, 60);
  if (!label) return null;

  const ttlRaw = Number(input.ttlMs);
  const ttlMs = Number.isFinite(ttlRaw) && ttlRaw > 0
    ? clamp(ttlRaw, 1000, ACTIVITY_TTL_MAX_MS)
    : ACTIVITY_TTL_DEFAULT_MS;

  let progress = null;
  if (input.progress !== null && input.progress !== undefined) {
    const p = Number(input.progress);
    if (Number.isFinite(p)) progress = Math.round(clamp(p, 0, 100));
  }

  const source = String(input.source || fallbackSource || 'local').trim().slice(0, 20);
  return { kind, label, progress, source, ttlMs };
}

// 内容指纹：轮询同一个活动时不能重置 since，否则"已持续"会永远从 0 开始
function activityKey(a) {
  if (!a) return '';
  return [a.kind, a.label, a.progress == null ? '' : a.progress, a.source].join('|');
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
    // 用户自己在面板里加的词：{ 场景: [句子] }，跟默认池混着用
    this.customLines = (opts.customLines && typeof opts.customLines === 'object') ? opts.customLines : {};
    // 活动层独立存在：state 换表情，activity 换头顶徽标，两者互不抢占
    this.activity = null;
    this.history = [];
  }

  snapshot() {
    return {
      state: this.state,
      mood: Math.round(this.mood),
      line: this.line,
      ts: this.now(),
      stateSince: this.since,
      activity: this.activity ? {
        kind: this.activity.kind,
        label: this.activity.label,
        progress: this.activity.progress,
        source: this.activity.source,
        since: this.activity.since
      } : null,
      // 最近 4 条不一样的活动，给面板做「刚刚」；只留启动时间，不持久化
      history: this.history.map((h) => Object.assign({}, h))
    };
  }

  // 设置活动。同一个活动反复刷新时保留原始 since，只续过期时间。
  // 返回 activityChanged，供主进程决定"只推活动、不重播动画"。
  setActivity(input, fallbackSource) {
    const next = normalizeActivity(input, fallbackSource);
    const prev = this.activity;
    const changed = activityKey(next) !== activityKey(prev);
    if (!next) {
      this.activity = null;
      return { changed: changed && !!prev };
    }
    this.activity = Object.assign({}, next, {
      since: changed || !prev ? this.now() : prev.since,
      expiresAt: this.now() + next.ttlMs
    });
    if (changed) this._remember(this.activity);
    return { changed };
  }

  clearActivity() {
    if (!this.activity) return false;
    this.activity = null;
    return true;
  }

  // 只记「换了活动」，同一活动续期不重复记；最多 4 条，新的在前
  _remember(a) {
    const last = this.history[0];
    if (last && last.kind === a.kind && last.label === a.label) return;
    this.history.unshift({
      kind: a.kind,
      label: a.label,
      progress: a.progress,
      source: a.source,
      at: this.now()
    });
    if (this.history.length > 4) this.history.length = 4;
  }

  _line(state) {
    const pool = mergePool(LINES[state], this.customLines[state]);
    if (!pool.length) return '';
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
      if (zone === 'head') {
        // 摸头永远管用：心情再差，被摸一下也会好一点
        this.mood = clamp(this.mood + 3, 0, 100);
        return this._set('happy', this._line('happy'), false);
      }
      if (this.mood < 30) {
        // 心情差的时候，戳身子只是勉强搭理
        this.mood = clamp(this.mood + 1, 0, 100);
        return this._set('attention', this._line('low'), false);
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

    // agent hook：由 agents/registry.js 翻译好的完整状态，可以直接换脸
    if (type === 'agent') {
      let activityChanged = false;
      if (payload.clearActivity) {
        activityChanged = this.clearActivity();
      } else if (Object.prototype.hasOwnProperty.call(payload, 'activity')) {
        activityChanged = this.setActivity(payload.activity, payload.source || 'agent').changed;
      }
      const next = PRIORITY[payload.state] ? payload.state : 'idle';
      this.lastRemote = t;
      const r = this._set(next, payload.message || '', true);
      r.activityChanged = activityChanged;
      return r;
    }

    // 插件：只动活动层，不碰表情。插件没有资格让鲸鱼换脸。
    if (type === 'plugin') {
      const r = Object.assign({ changed: false }, this.snapshot());
      if (Object.prototype.hasOwnProperty.call(payload, 'activity')) {
        r.activityChanged = this.setActivity(payload.activity, 'plugin').changed;
      }
      return r;
    }

    if (type === 'alarm') {
      this.lastPoke = t;
      // 闹钟也挂一条活动：徽标显示「闹钟：xx」，而不是只闪一下 attention
      let activityChanged = false;
      if (Object.prototype.hasOwnProperty.call(payload, 'activity')) {
        activityChanged = this.setActivity(payload.activity, 'local').changed;
      }
      const r = this._set('attention', '时间到了。', true);
      r.activityChanged = activityChanged;
      return r;
    }

    if (type === 'remote') {
      let activityChanged = false;
      // 老版本远端只给 state/message，没有 activity 字段：不能因为缺字段就把活动清掉
      if (Object.prototype.hasOwnProperty.call(payload, 'activity')) {
        activityChanged = this.setActivity(payload.activity, 'workbuddy').changed;
      }
      const next = REMOTE_MAP[payload.state] || 'idle';
      this.lastRemote = t;
      const r = this._set(next, payload.message || this._line(next), true);
      r.activityChanged = activityChanged;
      return r;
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

    // 心情缓慢回落，约 -6/小时，但落到 30 就停：再低只是没精神，不该变成冷暴力
    this.mood = clamp(this.mood - (6 * dt) / 3600000, MOOD_DECAY_FLOOR, 100);

    // 活动过期：没人续期就自己消失，避免"一直在构建"挂一整天
    let activityChanged = false;
    if (this.activity && t >= this.activity.expiresAt) {
      this.activity = null;
      activityChanged = true;
    }
    // 情绪已经闲着一段时间，活动也没必要继续挂着
    if (this.activity && this.state === 'idle' && t - this.since > ACTIVITY_IDLE_CLEAR_MS) {
      this.activity = null;
      activityChanged = true;
    }

    if ((this.state === 'working' || this.state === 'thinking') &&
        this.lastRemote && t - this.lastRemote > REMOTE_TIMEOUT_MS) {
      const r = this._set('idle', '', false);
      r.activityChanged = activityChanged;
      return r;
    }
    if (this.state === 'error' && t - this.since > ERROR_HOLD_MS) {
      const r = this._set('idle', '', false);
      r.activityChanged = activityChanged;
      return r;
    }
    if (this.state !== 'sleepy' && t - this.lastPoke > IDLE_TO_SLEEPY_MS) {
      const r = this._set('sleepy', this._line('sleepy'), false);
      r.activityChanged = activityChanged;
      return r;
    }
    const r = Object.assign({ changed: false }, this.snapshot());
    r.activityChanged = activityChanged;
    return r;
  }
}

module.exports = {
  PetEngine, PRIORITY, LINES,
  ACTIVITY_KINDS, ACTIVITY_TTL_DEFAULT_MS, ACTIVITY_TTL_MAX_MS, MOOD_DECAY_FLOOR
};
