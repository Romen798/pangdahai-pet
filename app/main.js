const { app, BrowserWindow, Tray, Menu, ipcMain, screen, nativeImage } = require('electron');
const path = require('path');
const fs = require('fs');
const { measureSkin } = require('./skin');
const { PetEngine } = require('./petState');
const { PetBridge } = require('./petBridge');
const { PetChat } = require('./petChat');
const { buildContext } = require('./petContext');
const { PetTalker } = require('./petTalker');
const { PetTasker } = require('./petTask');
const { classify } = require('./petIntent');
const { probe } = require('./petProbe');
const { listSkins, OUTFITS, normalizeSkin, normalizeOutfit } = require('./skins');
const { DEFAULT_NAME, normalizeName } = require('./petName');

app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

const DATA_FILE = path.join(app.getPath('userData'), 'data.json');

let petWin = null;
let panelWin = null;
let ringWin = null;
let tray = null;
let loop = null;
let dragState = null;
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

let data = {
  alarms: [],
  settings: { mute: false, autoStart: false, petX: null, petY: null, skin: 'whale', outfit: 'none', petName: DEFAULT_NAME },
  pet: { date: '', pokes: 0, feeds: 0, lastFeedTs: 0, gameBest: 0, games: 0 }
};

const pad = (n) => String(n).padStart(2, '0');

/* ---------------- 数据 ---------------- */

function loadData() {
  try {
    const raw = fs.readFileSync(DATA_FILE, 'utf8');
    const d = JSON.parse(raw);
    if (d && Array.isArray(d.alarms)) {
      data.alarms = d.alarms;
      data.settings = Object.assign({ mute: false, autoStart: false, petX: null, petY: null, skin: 'whale', outfit: 'none', petName: DEFAULT_NAME }, d.settings || {});
      // 老存档没有皮肤字段：默认给鲸尾（用户当前选的那套），以后换成别的不受影响
      if (!data.settings.skin) data.settings.skin = 'whale';
      if (!data.settings.outfit) data.settings.outfit = 'none';
      data.settings.petName = normalizeName(data.settings.petName);
      data.pet = Object.assign({ date: '', pokes: 0, feeds: 0, lastFeedTs: 0, gameBest: 0, games: 0 }, d.pet || {});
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
function petSay(line) {
  if (!line || !line.text || !petWin) return;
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
  sendFx('hearts');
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
    applyPetName();
    if (engine) {
      try { petWin.webContents.send('pet:state', Object.assign({ changed: true }, engine.snapshot())); } catch (e) { /* 忽略 */ }
    }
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
  if (engine) pushPetState(engine.push('alarm'));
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
    if (engine) pushPetState(engine.push('remote', { state: 'done', message: '' }), { quiet: true });
  } else {
    petSay({ text: '「' + shortText(u.text) + '」没跑成：' + (u.message || '不知道为啥'), ms: 6500, force: true });
    if (engine) pushPetState(engine.push('remote', { state: 'error', message: '' }), { quiet: true });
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
    { label: '喂她一条鱼干', click: () => feedPet() },
    { label: gameWin ? '游戏开着（点一下切过去）' : '玩一局 · 大鱼吃小鱼', click: () => openGame() },
    {
      label: '今天：摸 ' + (data.pet ? data.pet.pokes : 0) + ' 下 · 鱼干 ' + (data.pet ? data.pet.feeds : 0) + ' 条 · 最高 ' + (data.pet ? data.pet.gameBest || 0 : 0) + ' 分',
      enabled: false
    },
    {
      label: '让她主动说话',
      type: 'checkbox',
      checked: data.settings.proactive !== false,
      click: (it) => { data.settings.proactive = !!it.checked; saveData(); refreshTrayMenu(); }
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

function startLoop() {
  let n = 0;
  loop = setInterval(() => {
    n++;
    let c = null;
    try { c = screen.getCursorScreenPoint(); } catch (e) { c = null; }

    if (dragState && petWin && c) {
      const dx = c.x - dragState.cx;
      const dy = c.y - dragState.cy;
      petWin.setPosition(dragState.wx + dx, dragState.wy + dy);
    }

    if (petWin && c && n % 2 === 0) {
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
    if (n % 10 === 0 && talker && proactiveOn()) {
      const line = talker.tick(engine ? engine.snapshot() : null);
      if (line) petSay(line);
    }
  }, 100);
}

/* ---------------- 生命周期 ---------------- */

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => openPanel());

  app.whenReady().then(() => {
    loadData();
    engine = new PetEngine({ mood: data.settings.mood });
    talker = new PetTalker();
    if (data.settings.autoStart) {
      app.setLoginItemSettings({ openAtLogin: true, path: process.execPath, args: [app.getAppPath()] });
    }
    createPet();
    buildTray();
    startLoop();
    initBridge();
    initChat();
    initTasker();
  });

  app.on('window-all-closed', (e) => {
    // 桌宠常驻，不随窗口关闭退出
  });

  // 心情落盘：只在退出时写一次，避免每次互动都刷盘
  app.on('before-quit', () => {
    if (bridge) bridge.stop();
    if (tasker) tasker.stop();
    if (engine) data.settings.mood = engine.snapshot().mood;
    saveData();
  });
}

/* ---------------- 皮肤图层量测 ---------------- */

const SKIN_DIR = path.join(__dirname, 'assets', 'skin');

// 量测逻辑独立在 skin.js，主进程和 dev 测试脚本共用同一份，避免两份实现走偏
ipcMain.handle('skin:metrics', () => measureSkin(SKIN_DIR));

/* ---------------- IPC ---------------- */

ipcMain.handle('state:get', () => { ensurePetDay(); return { alarms: data.alarms, settings: data.settings, pet: data.pet }; });
ipcMain.handle('pet:feed', () => { feedPet(); return { pet: data.pet }; });

/* ---------------- 游戏 IPC ---------------- */

ipcMain.handle('game:open', () => { openGame(); return true; });

ipcMain.handle('game:info', () => ({ best: (data.pet && data.pet.gameBest) || 0, name: petName() }));

ipcMain.handle('name:set', (e, raw) => {
  const n = normalizeName(String(raw == null ? '' : raw));
  if (n === petName()) return { name: n, changed: false };
  data.settings.petName = n;
  saveData();
  applyPetName();
  petSay({ text: '以后叫我' + n + '。', ms: 4200, force: true });
  return { name: n, changed: true };
});

ipcMain.handle('game:result', (e, r) => {
  if (!data.pet) data.pet = { date: '', pokes: 0, feeds: 0, lastFeedTs: 0, gameBest: 0, games: 0 };
  const score = Math.max(0, Math.min(999, Math.floor(Number(r && r.score) || 0)));
  data.pet.games = (data.pet.games || 0) + 1;
  const prevBest = data.pet.gameBest || 0;
  if (score > prevBest) data.pet.gameBest = score;
  saveData();
  const line = score >= 15 ? '吃了 ' + score + ' 条，今天手挺稳。'
    : (score >= 8 ? '吃了 ' + score + ' 条，凑合。' : '才 ' + score + ' 条，再来一局？');
  gameLine = line;
  if (petWin && !petWin.isDestroyed() && petWin.isVisible()) {
    petSay({ text: line, ms: 4600, force: true });
    sendFx('hearts');
  }
  if (panelWin && !panelWin.isDestroyed()) {
    try { panelWin.webContents.send('game:best', { best: data.pet.gameBest || 0 }); } catch (err) { /* 面板已关 */ }
  }
  refreshTrayMenu();
  return { best: data.pet.gameBest || 0 };
});

ipcMain.on('game:close', () => {
  if (gameWin && !gameWin.isDestroyed()) gameWin.close();
});

/* ---------------- 状态机 IPC ---------------- */

ipcMain.handle('pet:state:get', () => (engine
  ? engine.snapshot()
  : { state: 'idle', mood: 60, line: '', ts: Date.now() }));

// 渲染端只负责"报告发生了什么"，判定全在主进程：
// 这样以后接 WorkBuddy/闹钟/系统事件时，逻辑只有一份
ipcMain.handle('pet:event', (e, type, payload) => {
  if (!engine) return { changed: false, state: 'idle', mood: 60, line: '' };
  const t = String(type || '');
  if (talker && (t === 'poke' || t === 'fling')) talker.activity();

  if (t === 'poke') {
    ensurePetDay();
    data.pet.pokes++;
    // 摸到整数关口说一句，不用每下都记账到磁盘
    if (data.pet.pokes === 10 || data.pet.pokes === 25 || data.pet.pokes === 50 || data.pet.pokes === 100) {
      petSay({ text: '你今天摸我 ' + data.pet.pokes + ' 下了。', ms: 4200, force: true });
      sendFx('hearts');
    }
    if (data.pet.pokes % 5 === 0) saveData();
  }

  const r = engine.push(t, payload || {});
  if (r.changed) pushPetState(r);
  return r;
});

// 对话入口：先判是不是派活，是就走任务；否则走闲聊
ipcMain.handle('pet:ask', async (e, text) => {
  const raw = String(text == null ? '' : text).trim().slice(0, 200);
  if (!raw) return { ok: false, offline: true, reason: 'EMPTY' };
  if (talker) talker.activity();

  const intent = classify(raw);

  if (intent.task && tasker) {
    const ctx = buildContext({
      snapshot: engine ? engine.snapshot() : null,
      history: chatLog
    });
    const tr = await tasker.submit(intent.text, ctx);
    if (tr.ok) {
      // 让她看起来在忙；任务汇报自己会说，所以静默推、不让 talker 再补一句
      if (engine) pushPetState(engine.push('remote', { state: 'working', message: '' }), { quiet: true });
      return {
        ok: true, task: true, id: tr.id,
        ack: '接了：「' + shortText(intent.text) + '」。跑完我叫你。'
      };
    }
    if (tr.unsupported) return { ok: false, offline: true, reason: 'TASK_UNSUPPORTED' };
    return { ok: false, offline: true, reason: 'TASK_' + (tr.reason || 'FAIL') };
  }

  if (!chat) return { ok: false, offline: true, reason: 'NOT_READY' };

  const st = chat.stats();
  if (st.cooling) {
    return { ok: false, offline: true, reason: 'COOLDOWN', waitMs: Math.max(0, st.until - Date.now()) };
  }

  if (engine) pushPetState(engine.push('ask'));
  const ctx = buildContext({
    snapshot: engine ? engine.snapshot() : null,
    history: chatLog
  });
  const r = await chat.ask(raw, ctx);
  if (engine) pushPetState(engine.push('chat', { ok: !!r.ok }));
  if (r.ok) {
    chatLog.push({ q: raw, a: r.reply });
    while (chatLog.length > 5) chatLog.shift();
  }
  return r;
});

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
  if (petWin && !petWin.isDestroyed()) petWin.webContents.send('appearance', currentAppearance());
  if (refreshTrayMenu) refreshTrayMenu();
}

ipcMain.handle('appearance:get', () => currentAppearance());
ipcMain.on('appearance:set', (e, patch) => setAppearance(patch));

ipcMain.on('bridge:config', (e, cfg) => {
  const cur = data.settings.bridge || {};
  const host = String((cfg && cfg.host) || cur.host || '192.168.1.8').trim();
  const port = Number(cfg && cfg.port) || Number(cur.port) || 7451;
  data.settings.bridge = Object.assign({}, cur, { host, port });
  saveData();
  if (bridge) {
    bridge.setConfig(data.settings.bridge);
    if (data.settings.bridge.enabled) { bridge.stop(); bridge.start(); }
  }
  syncChatConfig();
  refreshTrayMenu();
});

ipcMain.handle('bridge:check', async () => {
  const b = data.settings.bridge || {};
  const host = String(b.host || '192.168.1.8');
  const port = Number(b.port) || 7451;
  return probe({ host, port, timeoutMs: 2500 });
});

ipcMain.on('state:set', (e, payload) => {
  if (payload && Array.isArray(payload.alarms)) data.alarms = payload.alarms;
  if (payload && payload.settings) data.settings = Object.assign(data.settings, payload.settings);
  saveData();
  if (petWin) petWin.webContents.send('state:changed');
});

ipcMain.on('drag:start', () => {
  if (!petWin) return;
  const c = screen.getCursorScreenPoint();
  const b = petWin.getBounds();
  dragState = { cx: c.x, cy: c.y, wx: b.x, wy: b.y };
});

ipcMain.on('drag:end', () => {
  dragState = null;
  if (petWin) {
    const b = petWin.getBounds();
    data.settings.petX = b.x;
    data.settings.petY = b.y;
    saveData();
  }
});

ipcMain.on('panel:open', () => openPanel());
ipcMain.on('panel:close', () => { if (panelWin) panelWin.close(); });
ipcMain.on('pet:hide', () => { if (petWin) petWin.hide(); });

ipcMain.on('pet:context', () => { if (tray) tray.popUpContextMenu(); });

ipcMain.on('ring:snooze', (e, id) => {
  const a = data.alarms.find((x) => x.id === id);
  if (a) { a.snoozeTs = Date.now() + 5 * 60000; saveData(); }
  dismissRing();
  if (panelWin) panelWin.webContents.send('state:changed');
});

ipcMain.on('ring:dismiss', () => dismissRing());

ipcMain.on('setting:set', (e, k, v) => {
  data.settings[k] = v;
  if (k === 'autoStart') {
    app.setLoginItemSettings({ openAtLogin: !!v, path: process.execPath, args: [app.getAppPath()] });
  }
  saveData();
  refreshTrayMenu();
  if (panelWin) panelWin.webContents.send('state:changed');
});

ipcMain.on('app:quit', () => { app.isQuitting = true; app.quit(); });
