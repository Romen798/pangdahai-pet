/*
 * petProbe.js —— WorkBuddy 连接自检
 *
 * 只做 GET：health / state，两个都带超时。
 * 目的不是"修好"，而是让用户一眼看出卡在哪一步：
 *   服务没开（连不上） / 服务在但没配模型 / 服务在但没状态接口 / 全都可用
 */

'use strict';

const http = require('http');

function get(opts, path, timeoutMs) {
  return new Promise((resolve) => {
    let settled = false;
    const done = (r) => { if (!settled) { settled = true; resolve(r); } };

    const req = http.get({
      host: opts.host,
      port: opts.port,
      path,
      headers: { Accept: 'application/json' }
    }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (c) => { body += c; if (body.length > 64 * 1024) req.destroy(); });
      res.on('end', () => {
        let json = null;
        try { json = JSON.parse(body); } catch (e) { json = null; }
        done({ status: res.statusCode, json, error: null });
      });
    });

    req.setTimeout(timeoutMs, () => req.destroy(new Error('timeout')));
    req.on('error', (e) => done({ status: 0, json: null, error: e.message }));
  });
}

async function probe({ host, port, timeoutMs }) {
  const opts = { host, port };
  const t = Math.max(200, Number(timeoutMs) || 2500);

  const health = await get(opts, '/feilu/health', t);
  const reachable = health.status > 0;
  const healthOk = health.status === 200 && health.json && health.json.ok !== false;
  const askOk = healthOk ? health.json.hasAskRoute !== false : false;

  let state = { status: 0, json: null, error: 'skipped' };
  if (healthOk) state = await get(opts, '/feilu/state', t);

  const stateOk = state.status === 200;
  const stateMissing = !!healthOk && state.status === 404;

  let verdict = '';
  let hint = '';
  if (!reachable) {
    verdict = '连不上服务';
    hint = host + ':' + port + ' 拒绝连接——DSH 没开、插件没加载，或 IP/端口不对';
  } else if (!healthOk) {
    verdict = '端口通了但 health 不正常';
    hint = 'HTTP ' + health.status + (health.error ? ' · ' + health.error : '') + '——那个端口上可能不是 feilu-boss';
  } else if (!askOk) {
    verdict = '服务在，但没配模型';
    hint = 'health 里 hasAskRoute=false，去插件配置里填 ask 或 routes';
  } else if (stateOk) {
    verdict = '对话 + 状态都可用';
    hint = 'services: ' + (health.json.service || '?') + ' ' + (health.json.version || '');
  } else if (stateMissing) {
    verdict = '对话可用，状态接口未提供';
    hint = '/feilu/state 返回 404，需要 lead 在插件里加这个端点';
  } else {
    verdict = '对话可用，状态接口异常';
    hint = 'state 返回 HTTP ' + state.status + (state.error ? ' · ' + state.error : '');
  }

  return {
    reachable, healthOk, askOk, stateOk, stateMissing,
    health: health.json, verdict, hint, host, port
  };
}

module.exports = { probe };
