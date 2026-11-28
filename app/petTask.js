/*
 * petTask.js —— 把一句话变成 WorkBuddy 上的一个任务，并盯着它跑完
 *
 * 契约（与 /feilu/ask 并列的两条）：
 *   POST /feilu/task   { text, timeoutMs, context? }
 *        → { ok: true, taskId: "t-1" }
 *        → { ok: false, error: "NOT_SUPPORTED" }      // 那边还不接活
 *   GET  /feilu/task?id=<taskId>
 *        → { state: "running" | "done" | "failed", message?: "...", result?: "..." }
 *
 * 规矩：
 *   1. 提交失败就明确告诉调用方"不支持"，由上层退回闲聊，不假装接单
 *   2. 轮询 3 秒一次；单次网络失败不算任务失败，连续 5 次才判掉线
 *   3. 任务总时长超过 30 分钟判 TIMEOUT，避免永远挂着一个"在跑"
 *   4. 同时最多 3 个任务，超了直接拒，别把 WorkBuddy 塞满
 */

'use strict';

const http = require('http');

const DEFAULTS = {
  enabled: false,
  host: '192.168.1.8',
  port: 7451,
  path: '/feilu/task',
  pollMs: 3000,
  httpTimeoutMs: 4000,
  timeoutMs: 30 * 60 * 1000,
  maxTasks: 3,
  maxErrors: 5
};

function normalize(cfg) {
  const out = Object.assign({}, DEFAULTS);
  if (cfg && typeof cfg === 'object') {
    for (const k of Object.keys(DEFAULTS)) {
      if (cfg[k] !== undefined && cfg[k] !== null) out[k] = cfg[k];
    }
  }
  out.port = Number(out.port) || DEFAULTS.port;
  out.pollMs = Math.max(100, Number(out.pollMs) || DEFAULTS.pollMs);
  out.httpTimeoutMs = Math.max(200, Number(out.httpTimeoutMs) || DEFAULTS.httpTimeoutMs);
  out.timeoutMs = Math.max(200, Number(out.timeoutMs) || DEFAULTS.timeoutMs);
  out.maxTasks = Math.max(1, Number(out.maxTasks) || DEFAULTS.maxTasks);
  return out;
}

function request(method, opts, body, timeoutMs) {
  return new Promise((resolve) => {
    let settled = false;
    const done = (r) => { if (!settled) { settled = true; resolve(r); } };

    const req = http.request({
      host: opts.host,
      port: opts.port,
      path: opts.path,
      method,
      headers: body
        ? { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(body), Accept: 'application/json' }
        : { Accept: 'application/json' }
    }, (res) => {
      let buf = '';
      res.setEncoding('utf8');
      res.on('data', (c) => { buf += c; if (buf.length > 256 * 1024) req.destroy(new Error('too-large')); });
      res.on('end', () => {
        let json = null;
        try { json = JSON.parse(buf); } catch (e) { json = null; }
        done({ status: res.statusCode, json });
      });
    });

    req.setTimeout(timeoutMs, () => req.destroy(new Error('timeout')));
    req.on('error', (e) => done({ status: 0, json: null, error: e.message }));
    if (body) req.write(body);
    req.end();
  });
}

class PetTasker {
  constructor(opts = {}) {
    this.cfg = normalize(opts.config);
    this.onUpdate = opts.onUpdate || (() => {});
    this.log = opts.log || (() => {});
    this.now = typeof opts.now === 'function' ? opts.now : () => Date.now();
    this.timers = new Map();
    this.tasks = [];        // 最近的记录，保留 5 条便于排查
    this.stopped = false;
  }

  getConfig() { return Object.assign({}, this.cfg); }

  setConfig(cfg) { this.cfg = normalize(cfg); }

  list() {
    return this.tasks.map((t) => ({
      id: t.id, text: t.text, state: t.state, message: t.message, result: t.result
    }));
  }

  running() {
    return this.tasks.filter((t) => t.state === 'running');
  }

  submit(text, context) {
    const t = String(text == null ? '' : text).trim().slice(0, 200);
    if (!t) return Promise.resolve({ ok: false, reason: 'EMPTY' });
    if (!this.cfg.enabled) return Promise.resolve({ ok: false, reason: 'DISABLED' });
    if (this.running().length >= this.cfg.maxTasks) return Promise.resolve({ ok: false, reason: 'TOO_MANY' });

    const payload = { text: t, timeoutMs: this.cfg.httpTimeoutMs };
    if (context && typeof context === 'object') payload.context = context;
    const body = JSON.stringify(payload);

    return request('POST', this.cfg, body, this.cfg.httpTimeoutMs).then((res) => {
      // 404 说明对面根本没这个接口，按"不会接活"处理，别当成任务失败
      if (res.status === 404) return { ok: false, unsupported: true, reason: 'NO_ENDPOINT' };
      if (!res.json) {
        const reason = res.status ? 'HTTP ' + res.status : (res.error || 'NETWORK');
        this.log('task submit fail: ' + reason);
        return { ok: false, reason };
      }
      if (res.json.ok === false) {
        const err = String(res.json.error || 'NOT_OK');
        this.log('task submit rejected: ' + err);
        // 明确"不会接活"和"暂时失败"要分开，前者要退回闲聊
        if (/NOT_SUPPORTED|NO_TASK|UNSUPPORTED/i.test(err)) return { ok: false, unsupported: true, reason: err };
        return { ok: false, reason: err };
      }
      const id = res.json.taskId || res.json.id;
      if (!id) return { ok: false, reason: 'NO_TASK_ID' };

      const task = {
        id: String(id), text: t, state: 'running', message: '', result: '',
        startedAt: this.now(), errors: 0
      };
      this.tasks.push(task);
      while (this.tasks.length > 5) this.tasks.shift();
      this._schedule(task);
      this.log('task started ' + task.id + ': ' + t);
      return { ok: true, id: task.id, text: t };
    });
  }

  _schedule(task) {
    if (this.stopped) return;
    if (this.timers.has(task.id)) clearTimeout(this.timers.get(task.id));
    const timer = setTimeout(() => this._poll(task), this.cfg.pollMs);
    this.timers.set(task.id, timer);
  }

  _poll(task) {
    if (this.stopped) return;
    if (task.state !== 'running') return;

    if (this.now() - task.startedAt > this.cfg.timeoutMs) {
      this._finish(task, 'failed', 'TIMEOUT');
      return;
    }

    const path = this.cfg.path + '?id=' + encodeURIComponent(task.id);
    request('GET', Object.assign({}, this.cfg, { path }), null, this.cfg.httpTimeoutMs).then((res) => {
      if (task.state !== 'running') return;

      if (!res.json) {
        task.errors++;
        this.log('task poll fail #' + task.errors + ' ' + task.id + ': ' + (res.error || ('HTTP ' + res.status)));
        if (task.errors >= this.cfg.maxErrors) return this._finish(task, 'failed', 'NETWORK');
        return this._schedule(task);
      }

      task.errors = 0;
      const st = String(res.json.state || '').toLowerCase();
      task.message = String(res.json.message || task.message || '');
      if (st === 'done' || st === 'success') {
        this._finish(task, 'done', res.json.result || res.json.message || '');
      } else if (st === 'failed' || st === 'error') {
        this._finish(task, 'failed', res.json.message || res.json.error || '');
      } else if (st === 'running' || st === 'queued' || st === '') {
        this._schedule(task);
      } else {
        // 认不出的状态按失败处理，免得任务挂到超时
        this._finish(task, 'failed', 'UNKNOWN_STATE:' + st);
      }
    });
  }

  _finish(task, state, detail) {
    task.state = state;
    task.result = detail || '';
    const timer = this.timers.get(task.id);
    if (timer) { clearTimeout(timer); this.timers.delete(task.id); }
    this.log('task ' + state + ' ' + task.id + (detail ? ': ' + detail : ''));
    try {
      this.onUpdate({
        id: task.id, text: task.text, state,
        message: state === 'done' ? String(detail || '') : String(detail || '')
      });
    } catch (e) { this.log('task onUpdate threw: ' + e.message); }
  }

  // 退出时调：清掉所有轮询，不再回调
  stop() {
    this.stopped = true;
    for (const timer of this.timers.values()) clearTimeout(timer);
    this.timers.clear();
  }
}

module.exports = { PetTasker, DEFAULTS };
