const { app, BrowserWindow, Tray, Menu, screen, nativeImage } = require('electron');
const path = require('path');
const fs = require('fs');
const { execFile } = require('child_process');
const { PetEngine, MOOD_DECAY_FLOOR } = require('./petState');
const { PetBridge } = require('./petBridge');
const { PetChat } = require('./petChat');
const { PetTalker } = require('./petTalker');
const { PetTasker } = require('./petTask');
const { probe } = require('./petProbe');
const { listSkins, OUTFITS, normalizeSkin, normalizeOutfit } = require('./skins');
const { DEFAULT_NAME, normalizeName } = require('./petName');
const { registerIpc } = require('./ipc');
const { startDrag, nextPosition, clampToWorkArea } = require('./drag');
const { detectEdge, dockPosition } = require('./dock');
const { PET_SCENES, TALK_SCENES, catalog, addLine, removeLine, normalizeMap } = require('./lines');
const { HookServer } = require('./hookServer');
const { PluginHost } = require('./plugins/host');

app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

const DATA_FILE = path.join(app.getPath('userData'), 'data.json');
// 插件目录：和 data.json 一起放在 userData，每个插件一个子目录 + manifest.json
const PLUGIN_DIR = path.join(app.getPath('userData'), 'plugins');

let petWin = null;
let panelWin = null;
let ringWin = null;
let tray = null;
let loop = null;
let dragState = null;
// 拖动单独走 60fps 的计时器：主循环是 100ms 一次，拿它拖窗口就是 10fps，手感必然一顿一顿
let dragTimer = null;
let dragLast = null;
// 设了 PET_DRAG_TRACE 就把每次挪动的采样写进文件，用来量真实帧率；平时不产生任何 IO
let dragTrace = process.env.PET_DRAG_TRACE ? [] : null;
// 贴边收纳：松手贴边就收起来只露一截，鼠标靠近再滑出来
let dockEdge = null;
let dockHidden = false;
let dockHideAt = 0;
let dockAnim = null;
const DOCK_DELAY = 2200;      // 鼠标离开后多久收起
const DOCK_SLIDE_MS = 220;    // 滑进滑出的时长
// 桌面巡游：让窗口自己按路径移动，鱼还是那只鱼，只是换了个地方
let swimOn = false;
let swimTimer = null;
let swimState = null;
let swimTickN = 0;
const SWIM_TICK_MS = 33;      // 30fps 足够，setPosition 实测 0.76ms
const SWIM_SPEED_MIN = 55;
const SWIM_SPEED_MAX = 105;
const SWIM_MARGIN = 12;
// 桌面鱼塘：每条小鱼一个独立透明小窗，主进程算位置和碰撞，窗口里只画一条鱼
let pondReady = false;
let pondFish = [];
let pondNextId = 1;
let pondSpawnAt = 0;
let pondAreaKey = '';
let pondIconCache = null;
let pondIconCacheAt = 0;
const POND_MAX = 8;
const POND_COLORS = ['#ffd166', '#7bd6a8', '#ff9f7a', '#8fc9ff', '#c9a7ff'];
let ringGuard = null;
let currentRing = null;
let engine = null;
let bridge = null;
let bridgeStatus = { status: 'off', message: '未启用', fail: 0 };
let chat = null;
// 最近几轮问答，随 context 发给 WorkBuddy：她才能接上"刚你不是问过…"
const chatLog = [];
let talker = null;
let lastPetState = null;
let tasker = null;
let hookServer = null;
let pluginHost = null;

let data = {
  alarms: [],
  settings: {
    mute: false, autoStart: false, petX: null, petY: null,
    skin: 'whale', outfit: 'none', petName: DEFAULT_NAME,
    // quiet：不主动说话、不做小动作；clickThrough：透明区域不挡下面的窗口
    // swim：桌面巡游，让胖鱼自己沿着路径游；pond：桌面鱼塘的小鱼群
    quiet: false, clickThrough: true, dockEdge: null, swim: false, pond: false
  },
  pet: { date: '', pokes: 0, feeds: 0, lastFeedTs: 0, gameBest: 0, games: 0, pondEaten: 0 },
  // 插件自己的小抽屉：{ 插件id: { key: value } }，宿主替它们读写
  plugins: {},
  // 用户在面板上给插件填的设置：{ 插件id: { key: value } }
  pluginSettings: {},
  // 用户自己写的台词：{ pet: {场景:[句子]}, talk: {...}, 插件id: {...} }
  customLines: { pet: {}, talk: {} }
};

const pad = (n) => String(n).padStart(2, '0');

/* ---------------- 数据 ---------------- */

function loadData() {
  try {
    const raw = fs.readFileSync(DATA_FILE, 'utf8');
    const d = JSON.parse(raw);
    if (d && Array.isArray(d.alarms)) {
      data.alarms = d.alarms;
      data.settings = Object.assign({
        mute: false, autoStart: false, petX: null, petY: null,
        skin: 'whale', outfit: 'none', petName: DEFAULT_NAME,
        quiet: false, clickThrough: true, dockEdge: null, swim: false, pond: false
      }, d.settings || {});
      // 老存档没有皮肤字段：默认给鲸尾（用户当前选的那套），以后换成别的不受影响
      if (!data.settings.skin) data.settings.skin = 'whale';
      if (!data.settings.outfit) data.settings.outfit = 'none';
      data.settings.petName = normalizeName(data.settings.petName);
      data.pet = Object.assign({ date: '', pokes: 0, feeds: 0, lastFeedTs: 0, gameBest: 0, games: 0, pondEaten: 0 }, d.pet || {});
      data.plugins = (d.plugins && typeof d.plugins === 'object' && !Array.isArray(d.plugins)) ? d.plugins : {};
      data.pluginSettings = (d.pluginSettings && typeof d.pluginSettings === 'object' && !Array.isArray(d.pluginSettings)) ? d.pluginSettings : {};
      data.customLines = { pet: {}, talk: {} };
      if (d.customLines && typeof d.customLines === 'object') {
        for (const k of Object.keys(d.customLines)) {
          if (k === 'pet' || k === 'talk' || /^[a-z0-9][a-z0-9-]*$/.test(k)) {
            data.customLines[k] = normalizeMap(d.customLines[k]);
          }
        }
      }
    }
  } catch (e) { /* 首次运行没有文件 */ }
}

function saveData() {
  try {
    fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });
    fs.writeFileSync(DATA_FILE, JSON.stringify(data, null, 2), 'utf8');
  } catch (e) { /* 忽略写入失败 */ }
}

/* ---------------- 名字 ---------------- */

function petName() {
  return (data.settings && data.settings.petName) || DEFAULT_NAME;
}

// 名字一改，托盘、桌宠、游戏窗口、面板都要跟着换
function applyPetName() {
  const n = petName();
  if (tray) tray.setToolTip(n);
  const push = (w) => {
    if (!w || w.isDestroyed()) return;
    try { w.webContents.send('pet:name', { name: n }); } catch (e) { /* 窗口正在销毁 */ }
  };
  push(petWin);
  push(gameWin);
  push(panelWin);
}

/* ---------------- 状态机 ---------------- */

// 只把"有变化"的状态推给渲染端；同状态重复推送会让渲染端重启动画。
// 活动变化单独放行：它只换徽标，不该带着表情一起重播。
// opts.quiet：任务进度的状态变化，别让 talker 再补一句（已经有任务汇报了）
function pushPetState(result, opts) {
  if (!result || (!result.changed && !result.activityChanged) || (!petWin && !panelWin)) return;
  const quiet = !!(opts && opts.quiet);
  const prev = lastPetState;
  lastPetState = result.state;
  if (petWin && !petWin.isDestroyed()) {
    try { petWin.webContents.send('pet:state', result); } catch (e) { /* 窗口正在销毁 */ }
  }
  // 面板的「现在」卡也要跟着动，否则只有重新打开才刷新
  if (panelWin && !panelWin.isDestroyed()) {
    try { panelWin.webContents.send('pet:state', result); } catch (e) { /* 窗口正在销毁 */ }
  }

  // 状态回落时给一句"这条过了"——只在真干活之后说，聊天、报错恢复都不算
  if (!quiet && prev && talker && proactiveOn()) {
    const line = talker.stateChanged(prev, result.state);
    if (line) petSay(line);
  }
}

// 主动开口：不改变状态，只加一句话（可选配一个小动作）
// 安静模式下只放行 force 的：那是用户动作的直接反馈、任务汇报、闹钟提醒，
// 不放行就变成"点她没反应"；状态机自己找话的那些一律吞掉。
function petSay(line) {
  if (!line || !line.text || !petWin) return;
  if (quietOn() && !line.force) return;
  try {
    petWin.webContents.send('pet:say', {
      text: line.text,
      ms: line.ms || 4600,
      anim: line.kind === 'nudge' ? 'nudge' : '',
      force: !!line.force
    });
  } catch (e) { /* 窗口正在销毁 */ }
}

function proactiveOn() {
  return data.settings.proactive !== false;
}

/* ---------------- 每天的小账本：摸了几下、喂了几条 ---------------- */

function todayKey() {
  const d = new Date();
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
}

function ensurePetDay() {
  if (!data.pet) data.pet = { date: '', pokes: 0, feeds: 0, lastFeedTs: 0 };
  const today = todayKey();
  if (data.pet.date !== today) {
    data.pet.date = today;
    data.pet.pokes = 0;
    data.pet.feeds = 0;
    data.pet.pondEaten = 0;
  }
}

function sendFx(kind) {
  if (!petWin || petWin.isDestroyed()) return;
  try { petWin.webContents.send('pet:fx', { kind }); } catch (e) { /* 窗口正在销毁 */ }
}

// 投喂：20 秒内别连喂，一天最多 5 条（撑着了）
function feedPet() {
  ensurePetDay();
  const t = Date.now();
  if (t - (data.pet.lastFeedTs || 0) < 20000) {
    petSay({ text: '刚吃完，撑着呢。', ms: 4200, force: true });
    return;
  }
  if (data.pet.feeds >= 5) {
    petSay({ text: '今天吃太多了，明天再来。', ms: 4600, force: true });
    return;
  }
  data.pet.feeds++;
  data.pet.lastFeedTs = t;
  saveData();
  if (engine) pushPetState(engine.push('feed', {}), { quiet: true });
  sendFx('feed');
  refreshTrayMenu();
}

/* ---------------- 时间推算 ---------------- */

function nextTs(a, from) {
  const base = from.getTime();
  for (let i = 0; i < 8; i++) {
    const d = new Date(from.getFullYear(), from.getMonth(), from.getDate() + i, a.h, a.m, 0, 0);
    if (d.getTime() < base - 45000) continue;
    if (!a.days || a.days.length === 0 || a.days.indexOf(d.getDay()) >= 0) return d.getTime();
  }
  return null;
}

/* ---------------- 窗口 ---------------- */

function petCenter() {
  if (!petWin) {
    const d = screen.getPrimaryDisplay();
    return { x: d.bounds.x + d.bounds.width - 180, y: d.bounds.y + d.bounds.height - 220 };
  }
  const b = petWin.getBounds();
  return { x: b.x + Math.round(b.width / 2), y: b.y + Math.round(b.height / 2) };
}

function createPet() {
  const disp = screen.getPrimaryDisplay();
  const w = 260, h = 330;
  let x = data.settings.petX;
  let y = data.settings.petY;
  if (x === null || y === null || x < disp.bounds.x - 100 || x > disp.bounds.x + disp.bounds.width - 60) {
    x = disp.bounds.x + disp.bounds.width - w - 40;
    y = disp.bounds.y + disp.bounds.height - h - 60;
  }

  // 上次是贴着边收着的：先按展开位置摆好，启动几秒后再自己收回去
  if (data.settings.dockEdge === 'left' || data.settings.dockEdge === 'right') {
    const area = screen.getDisplayNearestPoint({ x: x + w / 2, y: y + h / 2 }).workArea;
    const pos = dockPosition(data.settings.dockEdge, area, { x, y, width: w, height: h }, false);
    if (pos) { x = pos.x; y = pos.y; }
    dockEdge = data.settings.dockEdge;
  }

  petWin = new BrowserWindow({
    x, y, width: w, height: h,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    hasShadow: false,
    resizable: false,
    maximizable: false,
    minimizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false
    }
  });

  petWin.setAlwaysOnTop(true, 'screen-saver');
  petWin.setVisibleOnAllWorkspaces(true);
  petWin.loadFile('pet.html');
  petWin.once('ready-to-show', () => {
    petWin.show();
    // 先整体穿透，等渲染端报"鼠标在她身上"再恢复交互
    applyClickThrough();
    applyPetName();
    if (dockEdge) dockHideAt = Date.now() + 4000;
    if (engine) {
      try { petWin.webContents.send('pet:state', Object.assign({ changed: true }, engine.snapshot())); } catch (e) { /* 忽略 */ }
    }
    if (data.settings.swim || data.settings.pond) setTimeout(() => { if (petWin && !petWin.isDestroyed() && !swimOn) startSwim(false); }, 1200);
  });
  petWin.on('closed', () => { petWin = null; });
}

/* ---------------- 小游戏窗口：大鱼吃小鱼 ---------------- */

let gameWin = null;
let gameLine = '';

function openGame() {
  if (gameWin && !gameWin.isDestroyed()) {
    gameWin.show();
    gameWin.focus();
    return;
  }
  gameWin = new BrowserWindow({
    width: 460,
    height: 640,
    center: true,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    hasShadow: false,
    resizable: false,
    maximizable: false,
    minimizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false
    }
  });
  gameWin.setMenuBarVisibility(false);
  // 玩游戏时先把桌宠收起来：她挡在游戏窗口前面很碍事，游戏里本来就画着她
  if (petWin && !petWin.isDestroyed()) petWin.hide();
  gameWin.loadFile('game.html');
  gameWin.once('ready-to-show', () => {
    if (!gameWin) return;
    gameWin.show();
    gameWin.focus();
    applyPetName();
  });
  gameWin.on('closed', () => {
    gameWin = null;
    if (petWin && !petWin.isDestroyed()) {
      petWin.show();
      if (gameLine) {
        petSay({ text: gameLine, ms: 5200, force: true });
        gameLine = '';
      }
    }
    refreshTrayMenu();
  });
  refreshTrayMenu();
}

function openPanel() {
  if (panelWin) {
    if (panelWin.isMinimized()) panelWin.restore();
    panelWin.show();
    panelWin.focus();
    return;
  }
  panelWin = new BrowserWindow({
    width: 460,
    height: 680,
    minWidth: 400,
    minHeight: 520,
    icon: appIcon(),
    frame: false,
    backgroundColor: '#0f1113',
    show: false,
    resizable: true,
    maximizable: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false
    }
  });
  panelWin.loadFile('panel.html');
  panelWin.once('ready-to-show', () => { panelWin.show(); panelWin.focus(); });
  panelWin.on('closed', () => { panelWin = null; });
}

function createRing(alarm, isSnooze) {
  if (ringWin) return;
  const c = petCenter();
  const disp = screen.getDisplayNearestPoint(c);

  ringWin = new BrowserWindow({
    x: disp.bounds.x,
    y: disp.bounds.y,
    width: disp.bounds.width,
    height: disp.bounds.height,
    frame: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: false,
    movable: false,
    backgroundColor: '#0a0b0c',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false
    }
  });
  ringWin.setAlwaysOnTop(true, 'screen-saver');
  ringWin.loadFile('ring.html');
  ringWin.once('ready-to-show', () => {
    if (!ringWin) return;
    ringWin.show();
    ringWin.focus();
    ringWin.webContents.send('alarm:fire', {
      id: alarm.id,
      h: alarm.h,
      m: alarm.m,
      label: alarm.label,
      sound: alarm.sound,
      mute: data.settings.mute,
      isSnooze: !!isSnooze
    });
  });
  ringWin.on('closed', () => { ringWin = null; currentRing = null; });

  clearTimeout(ringGuard);
  ringGuard = setTimeout(() => dismissRing(), 120000);
}

function dismissRing() {
  clearTimeout(ringGuard);
  ringGuard = null;
  currentRing = null;
  if (ringWin) { ringWin.close(); ringWin = null; }
  if (tray) tray.setToolTip(petName());
}

/* ---------------- 响铃 ---------------- */

function fire(alarm, isSnooze, ts) {
  if (ringWin) return;
  if (ts) alarm.lastFiredTs = ts;
  if ((!alarm.days || alarm.days.length === 0) && !isSnooze) alarm.on = false;
  alarm.snoozeTs = null;
  currentRing = alarm;
  saveData();

  createRing(alarm, isSnooze);
  const activity = {
    kind: 'done',
    label: '闹钟：' + shortText(alarm.label || '时间到了', 18),
    source: 'local',
    ttlMs: 10000
  };
  if (engine) pushPetState(engine.push('alarm', { activity }));
  if (petWin) petWin.webContents.send('pet:alarm');
  if (panelWin) panelWin.webContents.send('state:changed');
  if (tray) tray.setToolTip('闹钟中 · ' + (alarm.label || '提醒'));
}

function schedulerTick() {
  const now = new Date();
  const ms = now.getTime();
  for (const a of data.alarms) {
    if (a.snoozeTs && ms >= a.snoozeTs) { fire(a, true); return; }
    if (!a.on) continue;
    const ts = nextTs(a, now);
    if (ts && ms >= ts && ms < ts + 90000 && a.lastFiredTs !== ts) {
      fire(a, false, ts);
      return;
    }
  }
}

/* ---------------- WorkBuddy 状态桥 ---------------- */

function bridgeLabel() {
  const s = bridgeStatus.status;
  if (s === 'ok') return 'WorkBuddy：已连接';
  if (s === 'chat-only') return 'WorkBuddy：对话可用（状态未提供）';
  if (s === 'connecting') return 'WorkBuddy：连接中';
  if (s === 'down') {
    const m = String(bridgeStatus.message || '');
    const host = bridgeStatus.host || (data.settings.bridge && data.settings.bridge.host) || '192.168.1.8';
    const port = bridgeStatus.port || (data.settings.bridge && data.settings.bridge.port) || 7451;
    if (/ECONNREFUSED|EHOSTUNREACH|ETIMEDOUT|timeout/i.test(m)) return 'WorkBuddy：连不上 ' + host + ':' + port;
    if (/HEALTH 404/.test(m)) return 'WorkBuddy：端口上不是 feilu-boss';
    return 'WorkBuddy：连不上（第 ' + (bridgeStatus.fail || 1) + ' 次）';
  }
  return 'WorkBuddy：未启用';
}

// 自检：只读探一遍 health / state，把结论直接说在气泡里
async function selfCheckBridge() {
  const b = data.settings.bridge || {};
  const host = String(b.host || '192.168.1.8');
  const port = Number(b.port) || 7451;
  petSay({ text: '自检中：' + host + ':' + port, ms: 5000, force: true });
  try {
    const r = await probe({ host, port, timeoutMs: 2500 });
    console.warn('[selfcheck] ' + r.verdict + ' | ' + r.hint);
    const hint = r.hint.length > 78 ? r.hint.slice(0, 78) + '…' : r.hint;
    petSay({ text: '自检：' + r.verdict + '。' + hint, ms: 9000, force: true });
  } catch (e) {
    petSay({ text: '自检失败：' + e.message, ms: 6000, force: true });
  }
}

function initBridge() {
  bridge = new PetBridge({
    config: data.settings.bridge || {},
    onState: (p) => { if (engine) pushPetState(engine.push('remote', p)); },
    onStatus: (st) => { bridgeStatus = st; refreshTrayMenu(); },
    log: (m) => console.warn('[bridge] ' + m)
  });
  bridge.start();
}

/* ---------------- 本地 hook 接收器 ---------------- */

// WorkBuddy 每轮会发 SessionStart / PreToolUse / Stop 这些事件，
// 走这个只监听 127.0.0.1 的小服务比轮询 /feilu/state 快，也不受网络抖动影响。
// 事件怎么翻译成状态全在 app/agents/registry.js，这里只把结果塞进状态机。
function initHooks() {
  const cfg = data.settings.hookServer || {};
  if (cfg.enabled === false) return;
  hookServer = new HookServer({
    port: Number(cfg.port) || 7452,
    token: String(cfg.token || ''),
    onEvent: (m) => {
      if (!engine) return;
      pushPetState(engine.push('agent', {
        state: m.state,
        message: m.message,
        activity: m.activity,
        clearActivity: m.clearActivity,
        source: (m.activity && m.activity.source) || 'workbuddy'
      }), { quiet: true });
    },
    log: (m) => console.warn('[hook] ' + m)
  });
  hookServer.start();
}

function setBridgeEnabled(on) {
  data.settings.bridge = Object.assign({}, data.settings.bridge || {}, { enabled: !!on });
  saveData();
  if (bridge) {
    bridge.setConfig(data.settings.bridge);
    if (on) bridge.start(); else bridge.stop();
  }
  syncChatConfig();
  refreshTrayMenu();
}

// 状态、聊天、派活共用同一台 WorkBuddy，开关也共用一个：
// 关掉就是整条链路断，免得"状态连着但聊天不通"这种半死状态
function syncChatConfig() {
  const b = data.settings.bridge || {};
  const base = { enabled: !!b.enabled, host: b.host || '192.168.1.8', port: b.port || 7451 };
  if (chat) chat.setConfig(Object.assign({}, base, { timeoutMs: 3000 }));
  if (tasker) tasker.setConfig(Object.assign({}, base, { pollMs: 3000, timeoutMs: 30 * 60 * 1000 }));
}

function initChat() {
  chat = new PetChat({
    config: { enabled: false },
    log: (m) => console.warn('[chat] ' + m)
  });
  syncChatConfig();
}

/* ---------------- 派活 ---------------- */

function shortText(s, n) {
  const t = String(s || '');
  return t.length > (n || 14) ? t.slice(0, n || 14) + '…' : t;
}

function onTaskUpdate(u) {
  if (u.state === 'done') {
    petSay({ text: '「' + shortText(u.text) + '」跑完了' + (u.message ? '：' + u.message : '。'), ms: 6500, force: true });
    const activity = { kind: 'done', label: '「' + shortText(u.text) + '」完成', source: 'task', ttlMs: 8000 };
    if (engine) pushPetState(engine.push('remote', { state: 'done', message: '', activity }), { quiet: true });
  } else {
    petSay({ text: '「' + shortText(u.text) + '」没跑成：' + (u.message || '不知道为啥'), ms: 6500, force: true });
    const activity = { kind: 'custom', label: '「' + shortText(u.text) + '」失败', source: 'task', ttlMs: 8000 };
    if (engine) pushPetState(engine.push('remote', { state: 'error', message: '', activity }), { quiet: true });
  }
  refreshTrayMenu();
}

function initTasker() {
  tasker = new PetTasker({
    config: { enabled: false },
    onUpdate: onTaskUpdate,
    log: (m) => console.warn('[task] ' + m)
  });
  syncChatConfig();
}

/* ---------------- 托盘 ---------------- */

// 优先 ico（Windows 多尺寸，任务栏和托盘缩放都清楚），没有再退 png
function appIcon() {
  for (const name of ['icon.ico', 'icon.png']) {
    const p = path.join(__dirname, 'assets', name);
    try {
      if (!fs.existsSync(p)) continue;
      const img = nativeImage.createFromPath(p);
      if (img && !img.isEmpty()) return img;
    } catch (e) {
      console.warn('[icon] 加载失败 ' + name + ': ' + e.message);
    }
  }
  console.warn('[icon] 没有可用图标，托盘会是空白');
  return nativeImage.createEmpty();
}

function buildTray() {
  const img = appIcon();

  tray = new Tray(img);
  tray.setToolTip(petName());
  refreshTrayMenu();

  tray.on('double-click', () => {
    if (petWin) { petWin.show(); petWin.focus(); } else createPet();
  });
}

function refreshTrayMenu() {
  if (!tray) return;
  ensurePetDay();  const look = listSkins().map((s) => ({
    label: '皮肤 · ' + s.name,
    type: 'radio',
    checked: currentAppearance().skin === s.id,
    click: () => setAppearance({ skin: s.id })
  }));
  look.push({ type: 'separator' });
  OUTFITS.forEach((o) => look.push({
    label: '衣服 · ' + o.name + (o.ready ? '' : '（待上）'),
    type: 'radio',
    enabled: !!o.ready,
    checked: data.settings.outfit === o.id,
    click: () => setAppearance({ outfit: o.id })
  }));

  const items = [
    { label: '打开闹钟面板', click: () => openPanel() },
    {
      label: '跟我说句话',
      click: () => {
        if (!petWin) createPet();
        else petWin.show();
        // 窗口刚建时渲染端还没挂监听，等它加载完再发
        setTimeout(() => {
          if (petWin) { try { petWin.webContents.send('pet:ask:open'); } catch (e) { /* 忽略 */ } }
        }, 300);
      }
    },
    {
      label: '显示 / 隐藏桌宠',
      click: () => { if (!petWin) createPet(); else if (petWin.isVisible()) petWin.hide(); else petWin.show(); }
    },
    { label: '外观', submenu: look },
    {
      label: '让她在桌面上游',
      type: 'checkbox',
      checked: swimOn,
      click: (it) => setSwim(it.checked)
    },
    {
      label: '桌面小鱼群',
      type: 'checkbox',
      checked: !!data.settings.pond,
      click: (it) => setPond(it.checked)
    },
    {
      label: '喂她一条鱼干', click: () => feedPet() },
    { label: gameWin ? '游戏开着（点一下切过去）' : '玩一局 · 大鱼吃小鱼', click: () => openGame() },
    {
      label: '今天：摸 ' + (data.pet ? data.pet.pokes : 0) + ' 下 · 鱼干 ' + (data.pet ? data.pet.feeds : 0) + ' 条 · 小鱼 ' + (data.pet ? data.pet.pondEaten || 0 : 0) + ' 条 · 最高 ' + (data.pet ? data.pet.gameBest || 0 : 0) + ' 分',
      enabled: false
    },
    {
      label: '让她主动说话',
      type: 'checkbox',
      checked: data.settings.proactive !== false,
      click: (it) => { data.settings.proactive = !!it.checked; saveData(); refreshTrayMenu(); }
    },
    {
      label: '安静模式（不主动说话、不做小动作）',
      type: 'checkbox',
      checked: quietOn(),
      click: (it) => setQuiet(it.checked)
    },
    {
      label: '点击穿透（空白处不挡后面的窗口）',
      type: 'checkbox',
      checked: clickThroughOn(),
      click: (it) => setClickThrough(it.checked)
    },
    { type: 'separator' },
    {
      label: '静音',
      type: 'checkbox',
      checked: !!data.settings.mute,
      click: (it) => { data.settings.mute = it.checked; saveData(); refreshTrayMenu(); }
    },
    {
      label: '开机自启',
      type: 'checkbox',
      checked: !!data.settings.autoStart,
      click: (it) => {
        data.settings.autoStart = it.checked;
        app.setLoginItemSettings({ openAtLogin: it.checked, path: process.execPath, args: [app.getAppPath()] });
        saveData();
        refreshTrayMenu();
      }
    },
    {
      label: '接入 WorkBuddy（状态 + 对话）',
      type: 'checkbox',
      checked: !!(data.settings.bridge && data.settings.bridge.enabled),
      click: (it) => setBridgeEnabled(it.checked)
    },
    { label: bridgeLabel(), enabled: false },
    { label: 'WorkBuddy 连接自检', click: () => selfCheckBridge() }
  ];

  const running = tasker ? tasker.running().length : 0;
  if (running > 0) items.push({ label: '任务：' + running + ' 个在跑', enabled: false });
  items.push({ type: 'separator' }, { label: '退出', click: () => { app.isQuitting = true; app.quit(); } });

  const menu = Menu.buildFromTemplate(items);
  tray.setContextMenu(menu);
}

/* ---------------- 主循环 ---------------- */

function dragTick() {
  if (!dragState || !petWin) return;
  // 兜底：mouseup 万一丢了（切窗口、全屏应用抢焦点），别让 8ms 的计时器一直空转
  if (Date.now() - (dragState.at || 0) > 120000) { stopDragLoop(); return; }
  let c = null;
  try { c = screen.getCursorScreenPoint(); } catch (e) { return; }
  const t0 = process.hrtime.bigint();
  const pos = nextPosition(dragState, c, dragLast);
  if (dragTrace) dragTrace.push(Date.now());
  if (!pos) return;   // 光标没动，就别白调一次 SetWindowPos
  dragLast = pos;
  petWin.setPosition(pos.x, pos.y);
  if (dragTrace) dragTrace[dragTrace.length - 1] += ',' + Number(process.hrtime.bigint() - t0) / 1e6;
}

function startDragLoop() {
  stopDragLoop();
  cancelDockAnim();
  dragLast = null;
  dragTick();
  dragTimer = setInterval(dragTick, 8);
}

function stopDragLoop() {
  if (dragTimer) { clearInterval(dragTimer); dragTimer = null; }
  dragLast = null;
  if (dragTrace && dragTrace.length) {
    try { fs.writeFileSync(process.env.PET_DRAG_TRACE, dragTrace.join('\n')); } catch (e) { /* 只是量帧率用 */ }
    dragTrace = [];
  }
}

/* ---------------- 贴边收纳 ---------------- */

function cancelDockAnim() {
  if (dockAnim) { clearInterval(dockAnim); dockAnim = null; }
}

function dockArea(bounds) {
  try {
    return screen.getDisplayNearestPoint({
      x: bounds.x + bounds.width / 2,
      y: bounds.y + bounds.height / 2
    }).workArea;
  } catch (e) { return null; }
}

// 贴着边滑到展开/收起位置；中途被拖动就停在半路，交给拖动接管
function slideDock(hidden) {
  if (!petWin || !dockEdge) return;
  const from = petWin.getBounds();
  const target = dockPosition(dockEdge, dockArea(from), from, hidden);
  if (!target) return;
  cancelDockAnim();
  dockHidden = hidden;
  dockHideAt = 0;
  const t0 = Date.now();
  dockAnim = setInterval(() => {
    if (!petWin || dragState) { cancelDockAnim(); return; }
    const p = Math.min(1, (Date.now() - t0) / DOCK_SLIDE_MS);
    const ease = 1 - Math.pow(1 - p, 3);
    petWin.setPosition(
      Math.round(from.x + (target.x - from.x) * ease),
      Math.round(from.y + (target.y - from.y) * ease)
    );
    if (p >= 1) cancelDockAnim();
  }, 8);
}

function dockTick(cursor) {
  if (!dockEdge || !petWin || !cursor || dockAnim || dragState) return;
  const b = petWin.getBounds();
  const inside = cursor.x >= b.x && cursor.x < b.x + b.width &&
    cursor.y >= b.y && cursor.y < b.y + b.height;
  if (dockHidden) {
    if (inside) slideDock(false);   // 鼠标碰到露出来的那一截，滑出来
    return;
  }
  if (inside) { dockHideAt = 0; return; }
  if (!dockHideAt) dockHideAt = Date.now() + DOCK_DELAY;
  else if (Date.now() >= dockHideAt) slideDock(true);
}

// 拖完松手时调用：靠边就吸附并安排自动收起，拖远了就解除吸附
function applyDock(bounds) {
  if (!petWin || !bounds) return bounds;
  const area = dockArea(bounds);
  const edge = detectEdge(bounds, area);
  data.settings.dockEdge = edge;
  if (!edge) {
    dockEdge = null;
    dockHidden = false;
    dockHideAt = 0;
    cancelDockAnim();
    return bounds;
  }
  dockEdge = edge;
  dockHidden = false;
  cancelDockAnim();
  const pos = dockPosition(edge, area, bounds, false);
  if (pos) petWin.setPosition(pos.x, pos.y);
  dockHideAt = Date.now() + DOCK_DELAY + 600;   // 松手后留点时间，别马上缩回去
  return petWin.getBounds();
}

/* ---------------- 桌面巡游 ---------------- */

function swimArea() {
  if (!petWin) return screen.getPrimaryDisplay().workArea;
  const b = petWin.getBounds();
  return screen.getDisplayNearestPoint({ x: b.x + b.width / 2, y: b.y + b.height / 2 }).workArea;
}

function swimLimits(area, size) {
  const w = (size && size.width) || 260;
  const h = (size && size.height) || 330;
  const maxX = area.x + area.width - w - SWIM_MARGIN;
  const maxY = area.y + area.height - h - SWIM_MARGIN;
  return {
    minX: area.x + SWIM_MARGIN,
    maxX: Math.max(area.x + SWIM_MARGIN, maxX),
    minY: area.y + SWIM_MARGIN,
    maxY: Math.max(area.y + SWIM_MARGIN, maxY)
  };
}

function pickSwimTarget() {
  if (!petWin || !swimState) return;
  const b = petWin.getBounds();
  const lim = swimLimits(swimArea(), b);
  const px = swimState.x === undefined ? b.x : swimState.x;
  const py = swimState.y === undefined ? b.y : swimState.y;
  let tx = px;
  let ty = py;
  // 随机挑一个至少隔开一段的落点，避免原地小幅抖动
  for (let i = 0; i < 8; i++) {
    tx = lim.minX + Math.random() * Math.max(1, lim.maxX - lim.minX);
    ty = lim.minY + Math.random() * Math.max(1, lim.maxY - lim.minY);
    if (Math.hypot(tx - px, ty - py) > 180) break;
  }
  swimState.tx = tx;
  swimState.ty = ty;
  swimState.speed = SWIM_SPEED_MIN + Math.random() * (SWIM_SPEED_MAX - SWIM_SPEED_MIN);
}

function sendSwim(on, dir) {
  if (!petWin || petWin.isDestroyed()) return;
  try {
    petWin.webContents.send('pet:swim', {
      on: !!on,
      dir: dir === -1 ? -1 : 1,
      t: Date.now()
    });
  } catch (e) { /* 窗口正在销毁 */ }
}

function startSwim(silent) {
  if (!petWin || petWin.isDestroyed() || swimOn) return;
  swimOn = true;
  data.settings.swim = true;
  data.settings.dockEdge = null;
  dockEdge = null;
  dockHidden = false;
  dockHideAt = 0;
  cancelDockAnim();
  if (!petWin.isVisible()) petWin.show();
  const b = petWin.getBounds();
  swimState = { x: b.x, y: b.y, tx: b.x, ty: b.y, vx: 0, vy: 0, speed: 80, dir: 1 };
  pickSwimTarget();
  swimTickN = 0;
  sendSwim(true, 1);
  if (swimTimer) clearInterval(swimTimer);
  swimTimer = setInterval(swimTick, SWIM_TICK_MS);
  if (data.settings.pond) ensurePond();
  if (!silent) saveData();
  refreshTrayMenu();
  if (!silent && panelWin && !panelWin.isDestroyed()) panelWin.webContents.send('state:changed');
}

function swimTick() {
  if (!swimOn || !petWin || petWin.isDestroyed()) {
    stopSwim(true);
    return;
  }
  if (dragState) return;   // 用户正在拖她，巡游让路
  const b = petWin.getBounds();
  if (!swimState) return;
  swimState.x = b.x;
  swimState.y = b.y;
  const lim = swimLimits(swimArea(), b);
  const dx = swimState.tx - swimState.x;
  const dy = swimState.ty - swimState.y;
  const dist = Math.hypot(dx, dy);
  if (dist < 8) pickSwimTarget();
  const nowDx = swimState.tx - swimState.x;
  const nowDy = swimState.ty - swimState.y;
  const nowDist = Math.max(1, Math.hypot(nowDx, nowDy));
  const step = swimState.speed * (SWIM_TICK_MS / 1000);
  swimState.vx = (nowDx / nowDist) * swimState.speed;
  swimState.vy = (nowDy / nowDist) * swimState.speed;
  let nx = swimState.x + (nowDx / nowDist) * step;
  let ny = swimState.y + (nowDy / nowDist) * step;
  nx = Math.min(lim.maxX, Math.max(lim.minX, nx));
  ny = Math.min(lim.maxY, Math.max(lim.minY, ny));
  if (Math.abs(nx - b.x) >= 0.5 || Math.abs(ny - b.y) >= 0.5) {
    petWin.setPosition(Math.round(nx), Math.round(ny));
  }
  swimTickN++;
  if (swimTickN % 4 === 0) {
    // 侧游精灵图按水平速度决定朝左还是朝右
    if (swimState.vx > 2) swimState.dir = 1;
    else if (swimState.vx < -2) swimState.dir = -1;
    sendSwim(true, swimState.dir);
  }
  if (data.settings.pond) pondTick();
}

function stopSwim(silent, preserveSettings) {
  if (swimTimer) { clearInterval(swimTimer); swimTimer = null; }
  const wasOn = swimOn;
  swimOn = false;
  swimState = null;
  if (data.settings.pond) {
    closePond();
    if (!preserveSettings) data.settings.pond = false;
  }
  if (petWin && !petWin.isDestroyed()) {
    const b = petWin.getBounds();
    data.settings.petX = b.x;
    data.settings.petY = b.y;
    sendSwim(false, 1);
  }
  if (data.settings.swim && !preserveSettings) data.settings.swim = false;
  if (!silent) {
    saveData();
    refreshTrayMenu();
    if (panelWin && !panelWin.isDestroyed()) panelWin.webContents.send('state:changed');
  } else if (wasOn) {
    saveData();
  }
}

function setSwim(on) {
  if (on) startSwim(false);
  else stopSwim(false);
}

/* ---------------- 桌面鱼塘：每条小鱼一个透明小窗 ---------------- */

function readPondIcons(cb) {
  const now = Date.now();
  if (pondIconCache && now - pondIconCacheAt < 15000) return cb(pondIconCache);
  const ps = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const script = path.join(__dirname, 'desktop-icons.ps1');
  execFile(ps, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script], {
    timeout: 3500, windowsHide: true, maxBuffer: 1024 * 64
  }, (err, stdout) => {
    if (err || !stdout) return cb([]);
    try {
      const rows = JSON.parse(String(stdout).trim());
      if (Array.isArray(rows)) {
        pondIconCache = rows.filter((r) => r && Number.isFinite(r.x) && Number.isFinite(r.y));
        pondIconCacheAt = Date.now();
        return cb(pondIconCache);
      }
    } catch (e) { /* 桌面读不到就用随机出生点 */ }
    cb([]);
  });
}

const POND_WIN_W = 64;
const POND_WIN_H = 52;

function pondSpawn(anchor) {
  const area = swimArea();
  const w = area.width;
  const h = area.height;
  let x;
  let y;
  if (anchor) {
    x = anchor.x - area.x + 24;
    y = anchor.y - area.y + 24;
  } else {
    x = 30 + Math.random() * Math.max(1, w - 60);
    y = 50 + Math.random() * Math.max(1, h - 100);
  }
  const r = 10 + Math.random() * 5;
  // 从图标位孵化时往屏幕内侧游，别一出生就撞出边界
  const dir = anchor ? (x < w / 2 ? 1 : -1) : (Math.random() < 0.5 ? -1 : 1);
  const f = {
    id: pondNextId++,
    x,
    y,
    baseY: y,
    vx: dir * (35 + Math.random() * 45),
    phase: Math.random() * Math.PI * 2,
    wob: 3 + Math.random() * 6,
    r,
    color: POND_COLORS[Math.floor(Math.random() * POND_COLORS.length)],
    dir,
    win: null
  };
  f.win = createPondFishWindow(f);
  return f;
}

// 每条小鱼一个独立的小透明窗：全屏透明窗会把桌面图标整层盖掉，
// 小窗口只盖住鱼身这一小块，图标和壁纸仍然能正常显示。
function createPondFishWindow(f) {
  const area = swimArea();
  const win = new BrowserWindow({
    x: area.x + Math.round(f.x - POND_WIN_W / 2),
    y: area.y + Math.round(f.y - POND_WIN_H / 2),
    width: POND_WIN_W,
    height: POND_WIN_H,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    hasShadow: false,
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    focusable: false,
    // Electron 在 Windows 上只有置顶窗口的“透明 + 点穿”能正常合成，
    // 小鱼窗保持置顶；胖鱼窗再 moveTop 压到鱼群上面。
    alwaysOnTop: true,
    show: false,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false
    }
  });
  win.setMenuBarVisibility(false);
  win.setIgnoreMouseEvents(true, { forward: false });
  win.loadFile('fish.html', {
    query: { c: f.color, dir: String(f.dir), r: String(f.r) }
  });
  win.once('ready-to-show', () => {
    if (win.isDestroyed() || !data.settings.pond) return;
    win.showInactive();
    win.setAlwaysOnTop(true);
    // 小鱼始终在顶层，但让胖鱼保持在它上面，别被鱼群盖住。
    if (petWin && !petWin.isDestroyed()) petWin.moveTop();
  });
  win.on('closed', () => { f.win = null; });
  return win;
}

function closePondFish() {
  for (const f of pondFish) {
    if (f.win && !f.win.isDestroyed()) f.win.close();
    f.win = null;
  }
  pondFish = [];
}

function seedPond() {
  closePondFish();
  pondNextId = 1;
  const area = swimArea();
  readPondIcons((icons) => {
    if (!pondReady || !data.settings.pond) return;
    const anchors = (icons || []).filter((p) => p.x >= area.x && p.x <= area.x + area.width && p.y >= area.y && p.y <= area.y + area.height);
    const count = Math.min(POND_MAX, Math.max(5, anchors.length));
    for (let i = 0; i < count; i++) {
      const anchor = anchors.length ? anchors[Math.floor(Math.random() * anchors.length)] : null;
      pondFish.push(pondSpawn(anchor));
    }
    pondSpawnAt = Date.now() + 1600;
  });
}

function ensurePond() {
  if (!petWin || petWin.isDestroyed() || pondReady || !data.settings.pond) return;
  const area = swimArea();
  pondAreaKey = area.x + ',' + area.y + ',' + area.width + ',' + area.height;
  pondReady = true;
  pondSpawnAt = Date.now() + 2200;
  seedPond();
}

function closePond() {
  closePondFish();
  pondReady = false;
  pondAreaKey = '';
}

function pondTick() {
  if (!data.settings.pond || !pondReady) return;
  const area = swimArea();
  const key = area.x + ',' + area.y + ',' + area.width + ',' + area.height;
  if (key !== pondAreaKey) {
    pondAreaKey = key;
    closePondFish();
    seedPond();
    return;
  }
  const dt = SWIM_TICK_MS / 1000;
  const mouth = { x: area.width / 2, y: area.height / 2 };
  if (petWin && !petWin.isDestroyed() && petWin.isVisible()) {
    const b = petWin.getBounds();
    mouth.x = b.x - area.x + 130;
    mouth.y = b.y - area.y + 202;
  }
  if (Date.now() >= pondSpawnAt && pondFish.length < POND_MAX) {
    const icons = pondIconCache && pondIconCache.length
      ? pondIconCache.filter((p) => p.x >= area.x && p.x <= area.x + area.width && p.y >= area.y && p.y <= area.y + area.height)
      : [];
    pondFish.push(pondSpawn(icons.length ? icons[Math.floor(Math.random() * icons.length)] : null));
    pondSpawnAt = Date.now() + 1400 + Math.random() * 1800;
  }
  const keep = [];
  for (const f of pondFish) {
    f.x += f.vx * dt;
    f.phase += 1.5 * dt;
    f.y = f.baseY + Math.sin(f.phase) * f.wob;
    f.dir = f.vx >= 0 ? 1 : -1;
    if (f.win && !f.win.isDestroyed()) {
      let px = Math.round(Number(area.x) + Number(f.x) - POND_WIN_W / 2);
      let py = Math.round(Number(area.y) + Number(f.y) - POND_WIN_H / 2);
      if (Object.is(px, -0)) px = 0;
      if (Object.is(py, -0)) py = 0;
      if (Number.isFinite(px) && Number.isFinite(py)) {
        try {
          f.win.setPosition(px, py);
        } catch (e) {
          console.log('[pond] setPosition failed:', e.message, px, py);
        }
      } else {
        console.log('[pond] bad position:', JSON.stringify({ area, x: f.x, y: f.y }));
      }
    }
    if (Math.hypot(f.x - mouth.x, f.y - mouth.y) < 20 + f.r) {
      data.pet.pondEaten = (data.pet.pondEaten || 0) + 1;
      sendFx('eat');
      if (f.win && !f.win.isDestroyed()) f.win.close();
      f.win = null;
      if (data.pet.pondEaten % 5 === 0) {
        saveData();
        refreshTrayMenu();
        if (panelWin && !panelWin.isDestroyed()) panelWin.webContents.send('state:changed');
      }
      continue;
    }
    if (f.x < -50 || f.x > area.width + 50) {
      if (f.win && !f.win.isDestroyed()) f.win.close();
      f.win = null;
      continue;
    }
    keep.push(f);
  }
  pondFish = keep;
}

function setPond(on) {
  on = !!on;
  if (on) {
    data.settings.pond = true;
    if (!swimOn) startSwim(false);
    else ensurePond();
    refreshTrayMenu();
    if (panelWin && !panelWin.isDestroyed()) panelWin.webContents.send('state:changed');
    saveData();
    return;
  }
  data.settings.pond = false;
  closePond();
  saveData();
  refreshTrayMenu();
  if (panelWin && !panelWin.isDestroyed()) panelWin.webContents.send('state:changed');
}

function startLoop() {
  let n = 0;
  loop = setInterval(() => {
    n++;
    let c = null;
    try { c = screen.getCursorScreenPoint(); } catch (e) { c = null; }

    if (!dragState && !swimOn) dockTick(c);

    if (dragState && !dragTimer && petWin && c) {
      const dx = c.x - dragState.cx;
      const dy = c.y - dragState.cy;
      petWin.setPosition(dragState.wx + dx, dragState.wy + dy);
    }

    if (petWin && c && n % 2 === 0 && !dragState) {
      const b = petWin.getBounds();
      petWin.webContents.send('cursor', {
        x: c.x - (b.x + b.width / 2),
        y: c.y - (b.y + b.height / 2)
      });
    }

    if (n % 2 === 0) schedulerTick();
    if (engine) {
      const r = engine.tick();
      if (r.changed || r.activityChanged) pushPetState(r);
    }
    // 主动开口的判定每秒一次就够，没必要跟着 100ms 的循环跑
    if (n % 10 === 0 && talker && proactiveOn() && !quietOn()) {
      const line = talker.tick(engine ? engine.snapshot() : null);
      if (line) petSay(line);
    }
  }, 100);
}

/* ---------------- 插件 ---------------- */

// 装插件只在启动时做一次：目录里有什么就装什么，坏包记日志不进宿主。
// 热插拔（面板里点「开/关」）是 M2 的事，这里先把入口留好。
function initPlugins() {
  pluginHost = new PluginHost({
    pushPetState,
    petSay,
    log: (msg) => console.log('[plugin-host] ' + msg),
    storeGet: (id) => (data.plugins && data.plugins[id]) || {},
    storeSet: (id, obj) => { data.plugins[id] = obj; saveData(); },
    settingsGet: (id) => (data.pluginSettings && data.pluginSettings[id]) || {},
    settingsSet: (id, obj) => { data.pluginSettings[id] = obj; saveData(); },
    linesGet: (id, scene) => ((data.customLines && data.customLines[id]) || {})[scene] || []
  });
  pluginHost.bind(engine);
  try {
    pluginHost.loadAll(PLUGIN_DIR);
  } catch (e) {
    console.log('[plugin-host] 扫描插件目录失败：' + e.message);
  }
}

/* ---------------- 生命周期 ---------------- */

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => openPanel());

  app.whenReady().then(() => {
    loadData();
    // 老存档里可能已经掉到个位数，启动时抬回下限：让"哄她"这件事有救
    const savedMood = data.settings.mood;
    engine = new PetEngine({ mood: savedMood == null ? 60 : Math.max(MOOD_DECAY_FLOOR, savedMood), customLines: data.customLines.pet });
    talker = new PetTalker({ customLines: data.customLines.talk });
    if (data.settings.autoStart) {
      app.setLoginItemSettings({ openAtLogin: true, path: process.execPath, args: [app.getAppPath()] });
    }
    createPet();
    buildTray();
    startLoop();
    initBridge();
    initHooks();
    initChat();
    initTasker();
    initPlugins();
  });

  app.on('window-all-closed', (e) => {
    // 桌宠常驻，不随窗口关闭退出
  });

  // 心情落盘：只在退出时写一次，避免每次互动都刷盘
  app.on('before-quit', () => {
    if (swimOn) stopSwim(true, true);
    if (bridge) bridge.stop();
    if (tasker) tasker.stop();
    if (hookServer) hookServer.stop();
    if (pluginHost) pluginHost.unloadAll();
    if (engine) data.settings.mood = engine.snapshot().mood;
    saveData();
  });
}

/* ---------------- 外观 ---------------- */

function currentAppearance() {
  return {
    skin: normalizeSkin(data.settings.skin),
    outfit: normalizeOutfit(data.settings.outfit),
    skins: listSkins(),
    outfits: OUTFITS
  };
}

function setAppearance(patch) {
  if (!patch || typeof patch !== 'object') return;
  if (patch.skin !== undefined) data.settings.skin = normalizeSkin(patch.skin);
  if (patch.outfit !== undefined) data.settings.outfit = normalizeOutfit(patch.outfit);
  saveData();
  const look = currentAppearance();
  if (petWin && !petWin.isDestroyed()) petWin.webContents.send('appearance', look);
  // 面板也订阅了 onAppearance（panel.js loadLook 之后那行），只发桌宠会让它拿不到新状态
  if (panelWin && !panelWin.isDestroyed()) panelWin.webContents.send('appearance', look);
  if (refreshTrayMenu) refreshTrayMenu();
}

/* ---------------- 不打扰：安静模式 与 点击穿透 ---------------- */

// 两件事分开，但都是"她别碍事"：
//   quiet        不主动说话、不做装饰性小动作；闹钟照响（那是用户自己设的）
//   clickThrough 窗口透明区域不挡住下面的窗口，只在鼠标落到她身上时才吃事件

function quietOn() {
  return !!data.settings.quiet;
}

function clickThroughOn() {
  return data.settings.clickThrough !== false;
}

// ignore=true 时整个窗口穿透，并且必须带 forward —— 靠它把 mousemove 转发给
// 渲染端，渲染端才知道"鼠标是不是游到她身上了"，再喊一声把交互恢复。
// 少了 forward，穿透之后就再也收不到事件，桌宠会变成一张点不动的贴图。
function applyClickThrough(ignore) {
  if (!petWin || petWin.isDestroyed()) return;
  const on = ignore === undefined ? clickThroughOn() : !!ignore;
  try { petWin.setIgnoreMouseEvents(on, { forward: on }); } catch (e) { /* 窗口正在销毁 */ }
}

// 面板要画开关，桌宠要决定做不做命中检测，两边都得知道。
// 复用 state:changed 而不是新开一条广播：频道前缀就那么几组，多一条就多一份契约。
function broadcastQuiet() {
  [petWin, panelWin].forEach((w) => {
    if (!w || w.isDestroyed()) return;
    try { w.webContents.send('state:changed'); } catch (e) { /* 忽略 */ }
  });
}

function setQuiet(on) {
  data.settings.quiet = !!on;
  saveData();
  broadcastQuiet();
  refreshTrayMenu();
}

function setClickThrough(on) {
  data.settings.clickThrough = !!on;
  saveData();
  // 关掉时立刻恢复交互；打开时立刻按新设置重设一遍（此刻鼠标多半不在她身上）
  applyClickThrough();
  broadcastQuiet();
  refreshTrayMenu();
}

/* ---------------- IPC ---------------- */

// 频道注册都搬进了 ipc.js（那次提交只搬不改）。
// 这里只把「能力」和「实时状态」交出去：
//   能力 = 函数，直接传引用；
//   状态 = getter，必须现取现用 —— 窗口随时会被创建或销毁，
//          若把 petWin 的值拷一份进 ctx，ipc.js 里拿到的永远是 null。
// 新增频道：改 ipc.js + preload.js，这个文件不用动。
registerIpc({
  saveData, ensurePetDay, petSay, pushPetState, sendFx, feedPet,
  refreshTrayMenu, petName, applyPetName,
  openGame, openPanel, dismissRing,
  currentAppearance, setAppearance, setBridgeEnabled, syncChatConfig, shortText,
  setQuiet, setClickThrough, broadcastQuiet, setSwim, setPond,

  get data() { return data; },
  get petWin() { return petWin; },
  get panelWin() { return panelWin; },
  get gameWin() { return gameWin; },
  get tray() { return tray; },
  get engine() { return engine; },
  get chat() { return chat; },
  get tasker() { return tasker; },
  get talker() { return talker; },
  get chatLog() { return chatLog; },
  get bridge() { return bridge; },
  get hookServer() { return hookServer; },
  get pluginHost() { return pluginHost; },
  get dragState() { return dragState; },
  set dragState(v) { dragState = v; },
  startDragLoop,
  stopDragLoop,
  applyDock,
  set gameLine(v) { gameLine = v; }
});
