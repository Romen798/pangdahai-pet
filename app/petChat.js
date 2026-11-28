/*
 * petChat.js —— 跟 WorkBuddy 说话（主进程侧，纯逻辑，不碰 UI）
 *
 * 契约：POST http://<host>:<port>/feilu/ask
 *   请求 { "text": "...", "timeoutMs": 3000 }
 *   成功 { "ok": true, "reply": "...", "model": "..." }
 *   失败 { "ok": false, "error": "...", "message": "..." }
 *
 * 降级规则（docs/10 任务书里定的）：
 *   1. 3 秒拿不到回复 → 直接落离线台词，不让用户干等
 *   2. 连续失败 3 次 → 停 10 分钟，期间不发请求，直接离线
 *   3. 同一时刻只跑一个请求，避免连按回车把服务打爆
 */

'use strict';

const http = require('http');

const DEFAULTS = {
  enabled: false,
  host: '192.168.1.8',
  port: 7451,
  path: '/feilu/ask',
  timeoutMs: 3000,
  failLimit: 3,
  cooldownMs: 10 * 60 * 1000
};

function normalize(cfg) {
  const out = Object.assign({}, DEFAULTS);
  if (cfg && typeof cfg === 'object') {
    for (const k of Object.keys(DEFAULTS)) {
      if (cfg[k] !== undefined && cfg[k] !== null) out[k] = cfg[k];
    }
  }
  out.port = Number(out.port) || DEFAULTS.port;
  out.timeoutMs = Math.max(200, Number(out.timeoutMs) || DEFAULTS.timeoutMs);
  out.failLimit = Math.max(1, Number(out.failLimit) || DEFAULTS.failLimit);
  out.cooldownMs = Math.max(1000, Number(out.cooldownMs) || DEFAULTS.cooldownMs);
  return out;
}

class PetChat {
  constructor(opts = {}) {
    this.cfg = normalize(opts.config);
    this.now = typeof opts.now === 'function' ? opts.now : () => Date.now();
    this.log = opts.log || (() => {});

    this.fail = 0;
    this.until = 0;        // 冷却截止时间戳
    this.busy = false;
    this.lastReply = '';
  }

  getConfig() { return Object.assign({}, this.cfg); }

  setConfig(cfg) {
    this.cfg = normalize(cfg);
    this.fail = 0;
    this.until = 0;
  }

  stats() {
    return {
      fail: this.fail,
      cooling: this.until > this.now(),
      until: this.until,
      busy: this.busy
    };
  }

  // 统一返回形状：调用方只需要看 ok / reply / reason，不用关心是超时还是 500
  _offline(reason) {
    return { ok: false, offline: true, reason: String(reason || 'UNKNOWN') };
  }

  ask(text, context) {
    const t = String(text == null ? '' : text).trim().slice(0, 200);
    if (!t) return Promise.resolve(this._offline('EMPTY'));
    if (!this.cfg.enabled) return Promise.resolve(this._offline('DISABLED'));
    if (this.busy) return Promise.resolve(this._offline('BUSY'));
    if (this.until > this.now()) return Promise.resolve(this._offline('COOLDOWN'));

    this.busy = true;
    const started = this.now();

    return new Promise((resolve) => {
      let settled = false;
      const done = (r) => {
        if (settled) return;
        settled = true;
        this.busy = false;
        if (!r.ok) this._fail(r.reason);
        else { this.fail = 0; this.until = 0; this.lastReply = r.reply; }
        resolve(r);
      };

      // context 是可选字段：老版本 WorkBuddy 只读 text 也能正常工作
      const payload = { text: t, timeoutMs: this.cfg.timeoutMs };
      if (context && typeof context === 'object') payload.context = context;
      const body = JSON.stringify(payload);
      const req = http.request({
        host: this.cfg.host,
        port: this.cfg.port,
        path: this.cfg.path,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Content-Length': Buffer.byteLength(body),
          Accept: 'application/json'
        }
      }, (res) => {
        let buf = '';
        res.setEncoding('utf8');
        res.on('data', (c) => {
          buf += c;
          if (buf.length > 256 * 1024) req.destroy(new Error('too-large'));
        });
        res.on('end', () => {
          if (res.statusCode !== 200) return done(this._offline('HTTP ' + res.statusCode));
          let p = null;
          try { p = JSON.parse(buf); } catch (e) { return done(this._offline('BAD_JSON')); }
          if (!p || typeof p !== 'object') return done(this._offline('BAD_PAYLOAD'));
          if (p.ok === false) return done(this._offline(p.error || 'NOT_OK'));
          const reply = String(p.reply == null ? '' : p.reply).trim();
          if (!reply) return done(this._offline('EMPTY_REPLY'));
          done({ ok: true, reply, model: p.model || '', ms: this.now() - started });
        });
      });

      req.setTimeout(this.cfg.timeoutMs, () => { req.destroy(new Error('timeout')); });
      req.on('error', (e) => done(this._offline(e.message === 'timeout' ? 'TIMEOUT' : e.message)));
      req.write(body);
      req.end();
    });
  }

  _fail(reason) {
    this.fail++;
    this.log('chat fail #' + this.fail + ': ' + reason);
    if (this.fail >= this.cfg.failLimit) {
      this.until = this.now() + this.cfg.cooldownMs;
      this.log('chat cooling ' + Math.round(this.cfg.cooldownMs / 1000) + 's');
    }
  }
}

module.exports = { PetChat, DEFAULTS };
