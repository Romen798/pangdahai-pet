/*
 * 端到端：真启动一次桌宠，让它去拉一个本地假 WorkBuddy，确认整条链路通
 * 用法：node dev\bridge-e2e.js
 * 检查点：假服务收到请求（说明 main.js 真的启了桥）+ 应用活过 7 秒不崩
 */
const { spawn } = require('child_process');
const http = require('http');
const path = require('path');
const fs = require('fs');
const os = require('os');

const ROOT = path.join(__dirname, '..');
const EXE = path.join(ROOT, 'runtime', 'electron.exe');
const APP = path.join(ROOT, 'app');
const PORT = 18999;
const USER_DIR = path.join(os.tmpdir(), 'dshpet-e2e');

let hits = 0;

const server = http.createServer((req, res) => {
  hits++;
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ state: 'working', message: 'E2E 假任务', ts: Date.now() }));
});

server.listen(PORT, '127.0.0.1', () => {
  fs.rmSync(USER_DIR, { recursive: true, force: true });
  fs.mkdirSync(USER_DIR, { recursive: true });
  fs.writeFileSync(path.join(USER_DIR, 'data.json'), JSON.stringify({
    alarms: [],
    settings: {
      mute: false,
      autoStart: false,
      petX: null,
      petY: null,
      mood: 70,
      bridge: { enabled: true, host: '127.0.0.1', port: PORT, path: '/feilu/state', intervalMs: 500, timeoutMs: 500 }
    }
  }, null, 2));

  const env = Object.assign({}, process.env);
  delete env.ELECTRON_RUN_AS_NODE;
  const p = spawn(EXE, ['--user-data-dir=' + USER_DIR, APP], { env });

  let out = '';
  p.stdout.on('data', (d) => { out += d.toString(); });
  p.stderr.on('data', (d) => { out += d.toString(); });

  let exited = false;
  let killing = false;
  p.on('exit', (code) => {
    exited = true;
    if (!killing) console.log('[e2e] exited early, code=' + code);
    else console.log('[e2e] stopped by test, code=' + code);
  });

  setTimeout(() => {
    const crashed = exited && !killing;   // 自己崩了才算失败，被我们杀掉不算
    console.log('[e2e] bridge hits=' + hits + ' alive=' + (!exited));
    const lines = out.split(/\r?\n/).filter((l) => l.trim());
    if (lines.length) { console.log('---- app output ----'); console.log(lines.join('\n')); }
    killing = true;
    if (!exited) {
      spawn('C:\\Windows\\System32\\taskkill.exe', ['/PID', String(p.pid), '/T', '/F'], { stdio: 'ignore' });
    }
    setTimeout(() => {
      server.close();
      const ok = hits > 0 && !crashed;
      console.log(ok ? '[e2e] PASS' : '[e2e] FAIL');
      process.exit(ok ? 0 : 1);
    }, 1500);
  }, 7000);
});
