/*
 * 冒烟测试：真起一次完整应用，看它能不能活过 9 秒不崩。
 * 用法：node dev\smoke.js
 */
const { spawn } = require('child_process');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const EXE = path.join(ROOT, 'runtime', 'electron.exe');
const APP = process.env.PET_APP_DIR || path.join(ROOT, 'app');

const env = Object.assign({}, process.env);
delete env.ELECTRON_RUN_AS_NODE;
delete env.PET_APP_DIR;

// 已有实例在跑时单例锁会让新进程直接退出，加隔离目录才能真测启动
const args = [APP];
if (process.env.PET_SMOKE_ISO) {
  const os = require('os');
  args.unshift('--user-data-dir=' + path.join(os.tmpdir(), 'dshpet-smoke'));
}

const p = spawn(EXE, args, { env });

let out = '';
p.stdout.on('data', (d) => { out += d.toString(); });
p.stderr.on('data', (d) => { out += d.toString(); });

let exited = false;
let killing = false;   // 我们主动杀的，不算"自己崩了"
p.on('exit', (code) => {
  exited = true;
  if (!killing) console.log('[smoke] exited early, code=' + code);
});

setTimeout(() => {
  if (!exited) console.log('[smoke] alive after 9s, no crash');
  console.log('---- output ----');
  console.log(out.trim() || '(none)');
  console.log('---- end ----');
  if (!exited) {
    killing = true;
    // 绝对路径：本机 PATH 里没有 System32，直接 spawn('taskkill') 会 ENOENT
    spawn('C:\\Windows\\System32\\taskkill.exe', ['/PID', String(p.pid), '/T', '/F'], { stdio: 'ignore' });
  }
  const crashed = exited && !killing;
  setTimeout(() => process.exit(crashed ? 1 : 0), 1400);
}, 9000);
