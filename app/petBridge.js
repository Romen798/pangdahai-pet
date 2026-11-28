/*
 * petBridge.js —— 从 WorkBuddy（feilu-boss）拉状态
 *
 * 现实约束（对齐 docs/11-对话接口说明.md）：
 *   服务端真正实现的只有 GET /feilu/health 和 POST /feilu/ask。
 *   /feilu/state 是我们希望它加的扩展接口，现在不一定有。
 *
 * 所以这里的顺序是：
 *   1. 先 probe /feilu/health —— 判断"服务在不在"，顺便拿 hasAskRoute
 *   2. 再试 /feilu/state —— 200 就正常轮询
 *   3. 404 就进 "chat-only"：不刷失败、不当成连不上，60 秒后再轻探一次
 *      （将来 lead 把接口加上，它会自己恢复，不用改代码）
 *   4. 连不上（ECONNREFUSED/超时）才算 down，退避 2s → 5s → 15s → 60s
 */

'use strict';

const http = require('http');

const DEFAULTS = {
  enabled: false,
  host: '192.168.1.8',
  port: 7451,
  path: '/feilu/state',
  healthPath: '/feilu/health',
  intervalMs: 2000,
  timeoutMs: 3000,
  missingRetryMs: 60 * 1000
};

function normalize(cfg) {
  const out = Object.assign({}, DEFAULTS);
  if (cfg && typeof cfg === 'object') {
    for (const k of Object.keys(DEFAULTS)) {
      if (cfg[k] !== undefined && cfg[k] !== null) out[k] = cfg[k];
    }
  }
  out.port = Number(out.port) || DEFAULTS.port;
  // 下限 200ms：够快给测试用，正常配置是 2s / 3s，不会误触
  out.intervalMs = Math.max(200, Number(out.intervalMs) || DEFAULTS.intervalMs);
  out.timeoutMs = Math.max(200, Number(out.timeoutMs) || DEFAULTS.timeoutMs);
  out.missingRetryMs = Math.max(500, Number(out.missingRetryMs) || DEFAULTS.missingRetryMs);
  return out;
}

class PetBridge {
  constructor(opts = {}) {
    this.cfg = normalize(opts.config);
    this.onState = opts.onState || (() => {});
    this.onStatus = opts.onStatus || (() => {});
    this.log = opts.log || (() => {});

    this.timer = null;
    this.fail = 0;
    this.status = 'off';        // off | connecting | ok | down | chat-only
    this.lastState = null;
    this.lastStatusMsg = '';
    this.stopped = true;

    this.needHealth = true;     // 下一轮先探 health
    this.stateMissing = false;  // 服务活着但没有 /feilu/state
    this.health = null;         // 最近一次 health 的原文
    this.askOk = true;          // hasAskRoute 为 false 时说明没配模型
  }

  getConfig() { return Object.assign({}, this.cfg); }

  setConfig(cfg) {
    this.cfg = normalize(cfg);
    this.needHealth = true;
  }

  start() {
    if (!this.cfg.enabled) {
      this.stopped = true;
      this._setStatus('off', '未启用');
      return;
    }
    this.stopped = false;
    this.fail = 0;
    this.lastState = null;
    this.needHealth = true;
    this._setStatus('connecting', '连接中');
    this._cycle();
  }

  stop() {
    this.stopped = true;
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
    this._setStatus('off', '未启用');
  }

  _setStatus(status, message) {
    const msg = message || '';
    if (status === this.status && msg === this.lastStatusMsg) return;
    this.status = status;
    this.lastStatusMsg = msg;
    try {
      this.onStatus({
        status, message: msg, fail: this.fail,
        stateMissing: this.stateMissing, askOk: this.askOk,
        host: this.cfg.host, port: this.cfg.port
      });
    } catch (e) { /* 回调不该影响调度 */ }
  }

  _delay() {
    if (this.stateMissing) return Math.max(this.cfg.missingRetryMs, this.cfg.intervalMs);
    const base = this.cfg.intervalMs;
    if (this.fail <= 0) return base;
    if (this.fail === 1) return Math.max(base, 5000);
    if (this.fail === 2) return Math.max(base, 15000);
    return Math.max(base, 60000);
  }

  _schedule(delay) {
    if (this.stopped) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => this._cycle(), delay == null ? this._delay() : delay);
  }

  _cycle() {
    if (this.stopped) return;
    if (this.needHealth) this._health();
    else this._tick();
  }

  _get(path, onBody) {
    const req = http.get({
      host: this.cfg.host,
      port: this.cfg.port,
      path,
      headers: { Accept: 'application/json' }
    }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (c) => { body += c; if (body.length > 64 * 1024) req.destroy(); });
      res.on('end', () => {
        onBody(res.statusCode, body);
        this._schedule();
      });
    });

    req.setTimeout(this.cfg.timeoutMs, () => req.destroy(new Error('timeout')));
    req.on('error', (e) => {
      if (this.stopped) return;
      this.needHealth = true;
      this._fail(e.message);
      this._schedule();
    });
  }

  _health() {
    this._get(this.cfg.healthPath, (statusCode, body) => {
      if (statusCode !== 200) {
        this.needHealth = true;
        this._fail('HEALTH ' + statusCode);
        return;
      }
      let payload = null;
      try { payload = JSON.parse(body); } catch (e) { payload = null; }
      if (!payload || typeof payload !== 'object') {
        this.needHealth = true;
        this._fail('HEALTH_BAD_JSON');
        return;
      }

      this.health = payload;
      this.askOk = payload.hasAskRoute !== false;
      this.fail = 0;
      this.needHealth = false;
      this._setStatus('connecting', '服务在，探测状态接口');
      this._tick();
    });
  }

  _tick() {
    this._get(this.cfg.path, (statusCode, body) => {
      if (statusCode === 404) {
        // 服务活着但没这个接口：这是"没实现"，不是"连不上"
        this.needHealth = false;
        this.stateMissing = true;
        this.fail = 0;
        this._setStatus('chat-only', '状态接口未提供');
        this.log('bridge: /feilu/state 404，转 chat-only');
        return;
      }
      this._handleBody(statusCode, body);
    });
  }

  _handleBody(statusCode, body) {
    if (statusCode !== 200) { this.needHealth = true; this._fail('HTTP ' + statusCode); return; }

    let payload = null;
    try { payload = JSON.parse(body); } catch (e) {
      this._fail('BAD_JSON');
      return;
    }
    if (!payload || typeof payload !== 'object') { this._fail('BAD_PAYLOAD'); return; }
    if (payload.ok === false) { this._fail(payload.error || 'NOT_OK'); return; }
    if (!payload.state) { this._fail('NO_STATE'); return; }

    this.fail = 0;
    this.stateMissing = false;
    this._setStatus('ok', '已连接');

    // 同一状态不重复推送：否则每 2 秒重发一次，渲染端动画会被反复打断。
    // 活动也要进 key：状态没变但"在写代码"变成"在跑测试"时，徽标必须更新。
    const actKey = payload.activity ? JSON.stringify(payload.activity) : '';
    const key = String(payload.state) + '|' + String(payload.message || '') + '|' + actKey;
    if (key === this.lastState) return;
    this.lastState = key;
    try {
      this.onState({
        state: payload.state,
        message: payload.message || '',
        activity: payload.activity,
        ts: payload.ts || Date.now()
      });
    } catch (e) { this.log('bridge onState threw: ' + e.message); }
  }

  _fail(reason) {
    this.fail++;
    this.lastState = null;   // 恢复后允许同一状态再推一次
    this.stateMissing = false;
    this._setStatus('down', String(reason));
    this.log('bridge fail #' + this.fail + ': ' + reason);
  }
}

module.exports = { PetBridge, DEFAULTS };
