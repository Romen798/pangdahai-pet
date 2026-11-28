/*
 * 本地 hook 接收器：让 AI 工具在「开始一轮 / 用了个工具 / 这轮结束」时
 * 直接把事件推给桌宠，不用等 2 秒轮询。
 *
 * 只监听 127.0.0.1，默认 7452；不是 0.0.0.0，局域网里别的机器连不上。
 * 请求体上限 48KB，只收 JSON；认不出的事件返回 204，不报错。
 */
'use strict';

const http = require('http');
const registry = require('./agents/registry');

const MAX_BODY = 48 * 1024;

class HookServer {
  /**
   * @param {object} opts
   * @param {(r:object)=>void} opts.onEvent 已翻译好的 {state,message,activity,clearActivity}
   * @param {(msg:string)=>void} [opts.log]
   * @param {number} [opts.port]
   * @param {string} [opts.token] 可选口令，设了就要带 x-dsh-token
   */
  constructor(opts = {}) {
    this.onEvent = opts.onEvent || (() => {});
    this.log = opts.log || (() => {});
    this.port = Number(opts.port) || 7452;
    this.token = String(opts.token || '');
    this.server = null;
    this.hits = 0;
    this.lastEvent = null;
  }

  start() {
    if (this.server) return this.port;
    this.server = http.createServer((req, res) => this._handle(req, res));
    this.server.on('error', (e) => {
      // 端口被占：记一行就退，不要让整个桌宠起不来
      this.log('hook server 起不来：' + e.message);
      this.server = null;
    });
    this.server.listen(this.port, '127.0.0.1', () => {
      this.log('hook server 监听 127.0.0.1:' + this.port);
    });
    return this.port;
  }

  stop() {
    if (!this.server) return;
    try { this.server.close(); } catch (e) { /* 已经关了 */ }
    this.server = null;
  }

  _handle(req, res) {
    const url = (req.url || '').split('?')[0];

    if (req.method === 'GET' && url === '/hook/health') {
      return this._json(res, 200, { ok: true, agents: registry.list().map((a) => a.id), hits: this.hits });
    }
    if (req.method !== 'POST' || url !== '/hook') {
      return this._json(res, 404, { ok: false, error: '只有 POST /hook' });
    }
    if (this.token && req.headers['x-dsh-token'] !== this.token) {
      return this._json(res, 401, { ok: false, error: 'token 不对' });
    }

    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) { req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      let payload;
      try {
        payload = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      } catch (e) {
        return this._json(res, 400, { ok: false, error: 'body 不是合法 JSON' });
      }

      const agentId = String(req.headers['x-dsh-agent'] || payload.agent_id || 'workbuddy');
      let mapped = null;
      try { mapped = registry.route(agentId, payload); } catch (e) { this.log('route 抛错：' + e.message); }

      if (!mapped) {
        // 认不出的来源/事件：204，让上游的 hook 当成功，别在终端里报红
        res.writeHead(204); res.end();
        return;
      }
      this.hits++;
      this.lastEvent = { agent: agentId, event: mapped.event, ts: Date.now() };
      try { this.onEvent(mapped); } catch (e) { this.log('onEvent 抛错：' + e.message); }
      this._json(res, 200, { ok: true, state: mapped.state });
    });
  }

  _json(res, code, obj) {
    const body = JSON.stringify(obj);
    res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(body) });
    res.end(body);
  }
}

module.exports = { HookServer };
