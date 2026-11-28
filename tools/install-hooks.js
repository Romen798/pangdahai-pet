/*
 * 把 hook 写进 WorkBuddy 的 settings.json。
 *
 *   node tools/install-hooks.js                  # 装（自动找配置文件）
 *   node tools/install-hooks.js --dry-run        # 只看要改什么，不写
 *   node tools/install-hooks.js --uninstall      # 卸掉（只删我们加的）
 *   node tools/install-hooks.js --file <path>    # 指定配置文件
 *
 * 只做三件事：读、合并 hooks、写回。永远先备份，永远不删别人的 hook。
 */
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

const MARK = 'hook-push';
const EVENTS = [
  { name: 'SessionStart', matcher: 'startup' },
  { name: 'UserPromptSubmit' },
  { name: 'PreToolUse', matcher: '*' },
  { name: 'PostToolUse', matcher: '*' },
  { name: 'PostToolUseFailure', matcher: '*' },
  { name: 'Stop' }
];

function parseArgs(argv) {
  const out = { dry: false, uninstall: false, file: '', command: '' };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--dry-run') out.dry = true;
    else if (a === '--uninstall') out.uninstall = true;
    else if (a === '--file') out.file = argv[++i] || '';
    else if (a === '--command') out.command = argv[++i] || '';
  }
  return out;
}

function candidates() {
  const home = os.homedir();
  return [
    path.join(home, '.workbuddy-ai', 'settings.json'),
    path.join(home, '.workbuddy', 'settings.json'),
    path.join(home, '.codebuddy', 'settings.json')
  ];
}

function pickFile(explicit) {
  if (explicit) return explicit;
  const list = candidates();
  const exists = list.filter((p) => { try { return fs.statSync(p).isFile(); } catch (e) { return false; } });
  if (exists.length) return exists[0];
  // 一个都没有：建 current 那个，不碰老目录
  return list[0];
}

function hasMark(group) {
  const hooks = group && Array.isArray(group.hooks) ? group.hooks : [];
  return hooks.some((h) => String(h && h.command || '').indexOf(MARK) >= 0);
}

function defaultCommand() {
  // 优先用部署好的 .cmd（用桌宠自带 Electron 当 node，不依赖系统 Node）
  const local = path.join(process.env.LOCALAPPDATA || '', 'DshPet', 'tools', 'hook-push.cmd');
  if (fs.existsSync(local)) return '"' + local + '"';
  return '"' + path.join(__dirname, 'hook-push.cmd') + '"';
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const file = pickFile(args.file);
  const command = args.command || defaultCommand();

  let raw = '{}';
  try { raw = fs.readFileSync(file, 'utf8'); } catch (e) {
    if (e.code !== 'ENOENT') throw e;
  }
  let json;
  try { json = JSON.parse(raw); } catch (e) {
    console.error('✗ ' + file + ' 不是合法 JSON，先修好再装（' + e.message + '）');
    process.exit(1);
  }
  if (!json || typeof json !== 'object' || Array.isArray(json)) {
    console.error('✗ ' + file + ' 顶层应该是对象');
    process.exit(1);
  }

  if (!json.hooks || typeof json.hooks !== 'object' || Array.isArray(json.hooks)) json.hooks = {};
  const before = JSON.stringify(json.hooks);

  // 先清掉我们之前加过的组（升级时不会越加越多），别人的组原样保留
  let removed = 0;
  for (const ev of Object.keys(json.hooks)) {
    const groups = Array.isArray(json.hooks[ev]) ? json.hooks[ev] : [];
    const kept = groups.filter((g) => !hasMark(g));
    removed += groups.length - kept.length;
    if (kept.length) json.hooks[ev] = kept;
    else delete json.hooks[ev];
  }

  if (!args.uninstall) {
    for (const ev of EVENTS) {
      const groups = Array.isArray(json.hooks[ev.name]) ? json.hooks[ev.name] : [];
      const group = { hooks: [{ type: 'command', command: command, timeout: 5 }] };
      if (ev.matcher) group.matcher = ev.matcher;
      groups.unshift(group);
      json.hooks[ev.name] = groups;
    }
  }
  // hooks 空了就把键去掉，保持文件干净
  if (!Object.keys(json.hooks).length) delete json.hooks;

  const changed = JSON.stringify(json.hooks) !== before;
  const label = args.uninstall ? '卸载' : '安装';
  console.log((changed ? '· ' : '· 已经是最新，无需改动：') + label + '目标 ' + file);
  console.log('  hook 命令：' + command);
  if (args.dry) { console.log('  --dry-run，不写盘'); return; }
  if (!changed) return;

  const backup = file + '.bak-' + new Date().toISOString().replace(/[:.]/g, '-');
  if (fs.existsSync(file)) {
    fs.copyFileSync(file, backup);
    console.log('  已备份：' + backup);
  } else {
    fs.mkdirSync(path.dirname(file), { recursive: true });
  }
  fs.writeFileSync(file, JSON.stringify(json, null, 2) + '\n', 'utf8');
  console.log('  已写入，重启 WorkBuddy 生效');
}

try { main(); } catch (e) {
  console.error('✗ ' + e.message);
  process.exit(1);
}
