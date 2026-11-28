/*
 * 派活链路端到端：真启动桌宠 → 真走 IPC → 真发 /feilu/task → 真等汇报
 * 用法：node dev\task-e2e.js
 *
 * 手法：用 Electron 的 remote debugging 端口，在 pet.html 里直接调 window.api.petAsk()，
 * 这样才能覆盖"渲染端 → 主进程 → HTTP → 轮询 → 回推气泡"整条链，而不是只测模块。
 */
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const os = require('os');

const ROOT = path.join(__dirname, '..');
const EXE = path.join(ROOT, 'runtime', 'electron.exe');
const APP = path.join(ROOT, 'app');
const FAKE_PORT = 7452;
const CDP_PORT = 9224;
const USER_DIR = path.join(os.tmpdir(), 'dshpet-task-e2e');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const sleep = wait;

function kill(pid) {
  try { spawn('C:\\Windows\\System32\\taskkill.exe', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' }); } catch (e) { /* 忽略 */ }
}

async function getTargets() {
  const res = await fetch('http://127.0.0.1:' + CDP_PORT + '/json/list');
  return res.json();
}

// 极简 CDP 客户端：只做 Runtime.evaluate
function connect(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let seq = 0;
  const pending = new Map();

  ws.addEventListener('message', (ev) => {
    let msg = null;
    try { msg = JSON.parse(String(ev.data)); } catch (e) { return; }
    if (msg.id && pending.has(msg.id)) {
      const { resolve } = pending.get(msg.id);
      pending.delete(msg.id);
      resolve(msg);
    }
  });

  const ready = new Promise((resolve, reject) => {
    ws.addEventListener('open', () => resolve());
    ws.addEventListener('error', (e) => reject(new Error('ws error')));
  });

  function send(method, params) {
    const id = ++seq;
    return new Promise((resolve) => {
      pending.set(id, { resolve });
      ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async function evaluate(expression, awaitPromise) {
    const r = await send('Runtime.evaluate', {
      expression, awaitPromise: !!awaitPromise, returnByValue: true
    });
    if (r.error) throw new Error(JSON.stringify(r.error));
    const res = r.result || {};
    if (res.exceptionDetails) throw new Error('eval threw: ' + JSON.stringify(res.exceptionDetails.text || res.exceptionDetails));
    return res.result ? res.result.value : undefined;
  }

  return { ready, evaluate, close: () => ws.close() };
}

(async () => {
  // 假 WorkBuddy：先起，失败就别继续
  const fake = spawn(process.execPath, [path.join(__dirname, 'fake-workbuddy.js'), String(FAKE_PORT)], { stdio: 'ignore' });

  fs.rmSync(USER_DIR, { recursive: true, force: true });
  fs.mkdirSync(USER_DIR, { recursive: true });
  fs.writeFileSync(path.join(USER_DIR, 'data.json'), JSON.stringify({
    alarms: [],
    settings: {
      mute: false, autoStart: false, petX: null, petY: null, mood: 60,
      proactive: false,
      bridge: { enabled: true, host: '127.0.0.1', port: FAKE_PORT, path: '/feilu/state', intervalMs: 1500, timeoutMs: 800 }
    }
  }, null, 2));

  const env = Object.assign({}, process.env);
  delete env.ELECTRON_RUN_AS_NODE;
  const app = spawn(EXE, ['--user-data-dir=' + USER_DIR, '--remote-debugging-port=' + CDP_PORT, APP], { env });
  let appOutput = '';
  app.stdout.on('data', (d) => { appOutput += d.toString(); });
  app.stderr.on('data', (d) => { appOutput += d.toString(); });

  let ok = false;
  let why = '';
  let client = null;

  try {
    await wait(1500);
    let targets = null;
    for (let i = 0; i < 30; i++) {
      try { targets = await getTargets(); } catch (e) { targets = null; }
      if (targets && targets.length) break;
      await wait(300);
    }
    if (!targets) throw new Error('拿不到调试目标');
    const pet = targets.find((t) => String(t.url || '').indexOf('pet.html') >= 0);
    if (!pet) throw new Error('没找到 pet.html 目标：' + JSON.stringify(targets.map((t) => t.url)));

    client = connect(pet.webSocketDebuggerUrl);
    await client.ready;
    await wait(600);   // 等 pet.js 挂完监听

    const r = await client.evaluate("window.api.petAsk('帮我盯一下构建')", true);
    console.log('[e2e-task] ask -> ' + JSON.stringify(r));
    if (!r || r.task !== true) throw new Error('没被当成任务：' + JSON.stringify(r));
    if (!/接了/.test(String(r.ack || ''))) throw new Error('缺接单回执：' + r.ack);

    // 假任务 4 秒完成 + 3 秒轮询，最多等 14 秒
    let bubble = '';
    for (let i = 0; i < 28; i++) {
      await wait(500);
      bubble = String(await client.evaluate("document.getElementById('bubble').textContent"));
      if (bubble.indexOf('跑完了') >= 0) break;
    }
    console.log('[e2e-task] bubble -> ' + bubble);
    if (bubble.indexOf('跑完了') < 0) throw new Error('没等到完成汇报：' + bubble);
    if (bubble.indexOf('构建通过') < 0) throw new Error('汇报里没有结果内容：' + bubble);

    ok = true;
  } catch (e) {
    why = e.message;
  } finally {
    if (client) client.close();
    kill(app.pid);
    kill(fake.pid);
    await wait(1200);
    if (appOutput.trim()) console.log('---- app output ----\n' + appOutput.trim().slice(-1200));
    console.log(ok ? '[e2e-task] PASS' : '[e2e-task] FAIL: ' + why);
    process.exit(ok ? 0 : 1);
  }
})();
