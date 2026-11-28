#!/usr/bin/env node
/*
 * 共享盘消息总线
 * 用文件当消息，两台机器各读写自己的收件箱。
 * 无依赖，Node 14+ 即可。
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const DIR = {
  remote: path.join(ROOT, 'to-remote'),
  local: path.join(ROOT, 'to-local'),
  working: path.join(ROOT, 'working'),
  done: path.join(ROOT, 'done')
};

for (const d of Object.values(DIR)) fs.mkdirSync(d, { recursive: true });

/* ---------- 工具 ---------- */

function pad(n) { return String(n).padStart(2, '0'); }

function stamp(d) {
  d = d || new Date();
  return d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate()) + '-' +
    pad(d.getHours()) + pad(d.getMinutes()) + pad(d.getSeconds());
}

function newId() {
  return stamp() + '-' + Math.random().toString(36).slice(2, 8);
}

function die(msg) {
  console.error('错误: ' + msg);
  process.exit(1);
}

// 先写临时文件再改名，避免对方读到半截内容
function atomicWrite(file, obj) {
  const tmp = file + '.' + process.pid + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2), 'utf8');
  fs.renameSync(tmp, file);
}

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) {
    return null;
  }
}

function listDir(dir) {
  let names = [];
  try { names = fs.readdirSync(dir); } catch (e) { return []; }
  return names
    .filter((n) => n.endsWith('.json'))
    .map((n) => path.join(dir, n))
    .map((p) => ({ file: p, msg: readJson(p) }))
    .filter((x) => x.msg)
    .sort((a, b) => String(a.msg.createdAt).localeCompare(String(b.msg.createdAt)));
}

function parseArgs(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const k = a.slice(2);
      const v = argv[i + 1];
      if (v === undefined || v.startsWith('--')) { out[k] = true; }
      else { out[k] = v; i++; }
    } else {
      out._.push(a);
    }
  }
  return out;
}

/* ---------- 命令 ---------- */

function cmdSend(args) {
  const as = args.as || 'local';
  if (as !== 'local' && as !== 'remote') die('--as 只能是 local 或 remote');

  const to = as === 'local' ? 'remote' : 'local';
  if (!args.subject) die('缺少 --subject');

  let body = '';
  if (args['body-file']) {
    body = fs.readFileSync(String(args['body-file']), 'utf8');
  } else if (args.body) {
    body = String(args.body);
  }

  const id = newId();
  const msg = {
    id,
    from: as,
    to,
    type: args.type || 'task',
    subject: String(args.subject),
    body,
    replyTo: args['reply-to'] || null,
    status: 'new',
    createdAt: new Date().toISOString(),
    claimedBy: null,
    claimedAt: null,
    result: null
  };

  atomicWrite(path.join(DIR[to], id + '.json'), msg);
  console.log('已发送 ' + id + ' → ' + to);
  console.log('  主题: ' + msg.subject);
}

function cmdList(args) {
  const rows = [];
  for (const key of ['local', 'remote']) {
    for (const it of listDir(DIR[key])) {
      rows.push({ box: key === 'local' ? '← 收' : '→ 发', it });
    }
  }
  for (const it of listDir(DIR.working)) rows.push({ box: '· 处理中', it });
  for (const it of listDir(DIR.done)) rows.push({ box: '✓ 完成', it });

  if (rows.length === 0) {
    console.log('（没有消息）');
    return;
  }

  for (const r of rows) {
    const m = r.it.msg;
    console.log([
      r.box.padEnd(6),
      m.id,
      m.status.padEnd(8),
      (m.type || '').padEnd(8),
      m.subject,
      m.replyTo ? '  ↩' + m.replyTo : ''
    ].join(' '));
  }
}

function cmdRead(args) {
  const id = args._[0];
  if (!id) die('用法: bus.js read <id>');

  const candidates = [
    path.join(DIR.local, id + '.json'),
    path.join(DIR.remote, id + '.json'),
    path.join(DIR.working, id + '.json'),
    path.join(DIR.done, id + '.json')
  ];
  for (const f of candidates) {
    if (fs.existsSync(f)) {
      const m = readJson(f);
      if (!m) die('消息文件损坏: ' + f);
      console.log('----- ' + m.id + ' -----');
      console.log('发件 ' + m.from + ' → 收件 ' + m.to + ' | 类型 ' + m.type + ' | 状态 ' + m.status);
      console.log('时间 ' + m.createdAt + (m.replyTo ? ' | 回复 ' + m.replyTo : ''));
      console.log('主题 ' + m.subject);
      console.log('-----------------------------------');
      console.log(m.body || '(空)');
      if (m.result) {
        console.log('-----------------------------------');
        console.log('结果: ' + m.result);
      }
      return;
    }
  }
  die('找不到消息 ' + id);
}

function findInBox(id) {
  for (const key of ['local', 'remote', 'done']) {
    const f = path.join(DIR[key], id + '.json');
    if (fs.existsSync(f)) return { file: f, box: key };
  }
  return null;
}

// 改名即抢占：改名是原子操作，谁成功谁拥有，另一方会失败
function cmdClaim(args) {
  const id = args._[0];
  if (!id) die('用法: bus.js claim <id> --as local');
  const as = args.as || 'local';

  const inWorking = path.join(DIR.working, id + '.json');
  if (fs.existsSync(inWorking)) {
    const w = readJson(inWorking);
    die('这条已经被 ' + ((w && w.claimedBy) || '另一方') + ' 认领了，在 working/ 里');
  }

  const found = findInBox(id);
  if (!found) die('找不到消息 ' + id);
  if (found.box === 'done') die('这条已经完成了');

  const target = path.join(DIR.working, id + '.json');
  try {
    fs.renameSync(found.file, target);
  } catch (e) {
    die('抢占失败，说明另一方已经拿走这条了');
  }

  const m = readJson(target);
  m.status = 'working';
  m.claimedBy = as;
  m.claimedAt = new Date().toISOString();
  fs.writeFileSync(target, JSON.stringify(m, null, 2), 'utf8');
  console.log('已抢占 ' + id + '（' + as + '）');
}

function cmdDone(args) {
  const id = args._[0];
  if (!id) die('用法: bus.js done <id> --result "..."');
  const f = path.join(DIR.working, id + '.json');
  if (!fs.existsSync(f)) die('working 里没有 ' + id + '，先 claim');

  const m = readJson(f);
  m.status = args.fail ? 'failed' : 'done';
  m.result = args.result ? String(args.result) : '';
  m.finishedAt = new Date().toISOString();

  const target = path.join(DIR.done, id + '.json');
  fs.writeFileSync(f, JSON.stringify(m, null, 2), 'utf8');
  fs.renameSync(f, target);
  console.log('已完成 ' + id + ' → done/');
}

function cmdWatch(args) {
  const as = args.as || 'local';
  const box = as === 'local' ? 'local' : 'remote';
  const interval = Number(args.interval || 5) * 1000;
  const seen = new Set(listDir(DIR[box]).map((x) => x.msg.id));

  console.log('监听 ' + box + ' 收件箱，每 ' + interval / 1000 + ' 秒扫一次（Ctrl+C 退出）');

  setInterval(() => {
    for (const it of listDir(DIR[box])) {
      if (seen.has(it.msg.id)) continue;
      seen.add(it.msg.id);
      const m = it.msg;
      console.log('');
      console.log('=== 新消息 ' + m.id + ' ===');
      console.log('主题: ' + m.subject);
      console.log((m.body || '').slice(0, 400));
    }
  }, interval);
}

/* ---------- 入口 ---------- */

const [cmd, ...rest] = process.argv.slice(2);
const args = parseArgs(rest);

switch (cmd) {
  case 'send': cmdSend(args); break;
  case 'list': cmdList(args); break;
  case 'read': cmdRead(args); break;
  case 'claim': cmdClaim(args); break;
  case 'done': cmdDone(args); break;
  case 'fail': args.fail = true; cmdDone(args); break;
  case 'watch': cmdWatch(args); break;
  default:
    console.log([
      '共享盘消息总线',
      '',
      '  node bus.js send --subject "标题" --body "正文" [--type task] [--as local|remote]',
      '  node bus.js send --subject "标题" --body-file msg.txt',
      '  node bus.js list',
      '  node bus.js read <id>',
      '  node bus.js claim <id> --as local|remote',
      '  node bus.js done <id> --result "结果"',
      '  node bus.js fail <id> --result "失败原因"',
      '  node bus.js watch --as local|remote [--interval 5]'
    ].join('\n'));
}
