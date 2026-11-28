// IPC 频道注册层。
//
// 这里只管一件事：把「频道名」映射到「主进程能力」。状态和业务逻辑仍在 main.js，
// 通过 registerIpc(ctx) 传进来。ctx 里的状态一律用 getter 读，不缓存快照——
// 窗口随时会被创建或销毁，若在注册时把 petWin 拷一份进来，拿到的永远是 null。
//
// 新增频道时只改本文件 + preload.js，不动 main.js。

const { ipcMain, app, screen } = require('electron');
const path = require('path');
const { measureSkin } = require('./skin');
const { normalizeName } = require('./petName');
const { normalizeSkin, normalizeOutfit, listSkins, OUTFITS } = require('./skins');
const { buildContext } = require('./petContext');
const { classify } = require('./petIntent');
const { probe } = require('./petProbe');
const { startDrag, clampToWorkArea } = require('./drag');
const { PET_SCENES, TALK_SCENES, catalog, clean, addLine, removeLine, addLines, exportPayload, importPayload } = require('./lines');
const { LINES: PET_LINES } = require('./petState');
const { POOLS: TALK_LINES } = require('./petTalker');

const SKIN_DIR = path.join(__dirname, 'assets', 'skin');

function registerIpc(ctx) {
  const {
    saveData, ensurePetDay, petSay, pushPetState, sendFx, feedPet,
    refreshTrayMenu, petName, applyPetName,
    openGame, openPanel, dismissRing,
    currentAppearance, setAppearance, setBridgeEnabled, syncChatConfig, shortText,
    setQuiet, setClickThrough
  } = ctx;

  /* ---------------- 皮肤图层量测 ---------------- */

  // 量测逻辑独立在 skin.js，主进程和 dev 测试脚本共用同一份，避免两份实现走偏
  ipcMain.handle('skin:metrics', () => measureSkin(SKIN_DIR));

  /* ---------------- 存档读写 ---------------- */

  ipcMain.handle('state:get', () => {
    const data = ctx.data;
    ensurePetDay();
    return { alarms: data.alarms, settings: data.settings, pet: data.pet };
  });

  ipcMain.on('state:set', (e, payload) => {
    const data = ctx.data;
    const petWin = ctx.petWin;
    if (payload && Array.isArray(payload.alarms)) data.alarms = payload.alarms;
    if (payload && payload.settings) data.settings = Object.assign(data.settings, payload.settings);
    saveData();
    if (petWin) petWin.webContents.send('state:changed');
  });

  ipcMain.on('setting:set', (e, k, v) => {
    const data = ctx.data;
    const panelWin = ctx.panelWin;
    // 这两项除了落盘，还要通知桌宠并立刻重设窗口穿透，比普通设置多做两件事
    if (k === 'quiet') return setQuiet(v);
    if (k === 'clickThrough') return setClickThrough(v);
    if (k === 'swim') return ctx.setSwim ? ctx.setSwim(!!v) : null;
    if (k === 'pond') return ctx.setPond ? ctx.setPond(!!v) : null;
    data.settings[k] = v;
    if (k === 'autoStart') {
      app.setLoginItemSettings({ openAtLogin: !!v, path: process.execPath, args: [app.getAppPath()] });
    }
    saveData();
    refreshTrayMenu();
    if (panelWin) panelWin.webContents.send('state:changed');
  });

  /* ---------------- 桌宠 ---------------- */

  ipcMain.handle('pet:feed', () => {
    const data = ctx.data;
    feedPet();
    return { pet: data.pet };
  });

  ipcMain.handle('pet:state:get', () => {
    const engine = ctx.engine;
    return engine
      ? engine.snapshot()
      : { state: 'idle', mood: 60, line: '', ts: Date.now() };
  });

  // 渲染端只负责"报告发生了什么"，判定全在主进程：
  // 这样以后接 WorkBuddy/闹钟/系统事件时，逻辑只有一份
  ipcMain.handle('pet:event', (e, type, payload) => {
    const data = ctx.data;
    const engine = ctx.engine;
    const talker = ctx.talker;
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
    const engine = ctx.engine;
    const talker = ctx.talker;
    const tasker = ctx.tasker;
    const chat = ctx.chat;
    const chatLog = ctx.chatLog;
    const raw = String(text == null ? '' : text).trim().slice(0, 200);
    if (!raw) return { ok: false, offline: true, reason: 'EMPTY' };
    if (talker) talker.activity();

    const intent = classify(raw);

    if (intent.task && tasker) {
      const taskCtx = buildContext({
        snapshot: engine ? engine.snapshot() : null,
        history: chatLog
      });
      const tr = await tasker.submit(intent.text, taskCtx);
      if (tr.ok) {
        // 让她看起来在忙；任务汇报自己会说，所以静默推、不让 talker 再补一句
        const activity = {
          kind: 'wait',
          label: '正在跑：' + shortText(intent.text, 16),
          source: 'task',
          ttlMs: 10 * 60000
        };
        if (engine) pushPetState(engine.push('remote', { state: 'working', message: '', activity }), { quiet: true });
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
    const chatCtx = buildContext({
      snapshot: engine ? engine.snapshot() : null,
      history: chatLog
    });
    const r = await chat.ask(raw, chatCtx);
    if (engine) pushPetState(engine.push('chat', { ok: !!r.ok }));
    if (r.ok) {
      chatLog.push({ q: raw, a: r.reply });
      while (chatLog.length > 5) chatLog.shift();
    }
    return r;
  });

  /* ---------------- 名字 ---------------- */

  ipcMain.handle('name:set', (e, raw) => {
    const data = ctx.data;
    const n = normalizeName(String(raw == null ? '' : raw));
    if (n === petName()) return { name: n, changed: false };
    data.settings.petName = n;
    saveData();
    applyPetName();
    petSay({ text: '以后叫我' + n + '。', ms: 4200, force: true });
    return { name: n, changed: true };
  });

  /* ---------------- 小游戏 ---------------- */

  ipcMain.handle('game:open', () => { openGame(); return true; });

  ipcMain.handle('game:info', () => {
    const data = ctx.data;
    return { best: (data.pet && data.pet.gameBest) || 0, name: petName() };
  });

  ipcMain.handle('game:result', (e, r) => {
    const data = ctx.data;
    const petWin = ctx.petWin;
    const panelWin = ctx.panelWin;
    if (!data.pet) data.pet = { date: '', pokes: 0, feeds: 0, lastFeedTs: 0, gameBest: 0, games: 0 };
    const score = Math.max(0, Math.min(999, Math.floor(Number(r && r.score) || 0)));
    data.pet.games = (data.pet.games || 0) + 1;
    const prevBest = data.pet.gameBest || 0;
    if (score > prevBest) data.pet.gameBest = score;
    saveData();
    const line = score >= 15 ? '吃了 ' + score + ' 条，今天手挺稳。'
      : (score >= 8 ? '吃了 ' + score + ' 条，凑合。' : '才 ' + score + ' 条，再来一局？');
    ctx.gameLine = line;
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
    const gameWin = ctx.gameWin;
    if (gameWin && !gameWin.isDestroyed()) gameWin.close();
  });

  /* ---------------- 外观 ---------------- */

  ipcMain.handle('appearance:get', () => currentAppearance());
  ipcMain.on('appearance:set', (e, patch) => setAppearance(patch));

  /* ---------------- WorkBuddy 状态桥 ---------------- */

  ipcMain.on('bridge:config', (e, cfg) => {
    const data = ctx.data;
    const bridge = ctx.bridge;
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
    const data = ctx.data;
    const b = data.settings.bridge || {};
    const host = String(b.host || '192.168.1.8');
    const port = Number(b.port) || 7451;
    return probe({ host, port, timeoutMs: 2500 });
  });

  /* ---------------- 插件 ---------------- */

  // 只读：面板列出装了什么、哪个没装上。开关插件是 M2 的事，现在不开放
  ipcMain.handle('plugin:list', () => {
    const host = ctx.pluginHost;
    return host ? host.list() : [];
  });

  // 面板点插件按钮：id 是 plugin id，cmdId 是插件自己注册的按钮 id
  ipcMain.handle('plugin:command', (e, id, cmdId) => {
    const host = ctx.pluginHost;
    if (!host) return { ok: false, error: '插件宿主没起来' };
    return host.invoke(String(id || ''), String(cmdId || ''));
  });

  // 面板改插件设置：宿主 clamp 到清单声明的区间，再存进 data.json
  ipcMain.handle('plugin:setting', (e, id, key, value) => {
    const host = ctx.pluginHost;
    if (!host) return { ok: false, error: '插件宿主没起来' };
    return host.setSetting(String(id || ''), String(key || ''), value);
  });

  /* ---------------- 自定义台词 ---------------- */

  // 目录：本体 9 个场景、主动开口 5 个、每个插件自己声明的场景
  function lineGroups() {
    const custom = ctx.data.customLines || {};
    const groups = [
      { scope: 'pet', title: '本体反应', scenes: catalog(PET_SCENES, custom.pet, PET_LINES) },
      { scope: 'talk', title: '主动开口', scenes: catalog(TALK_SCENES, custom.talk, TALK_LINES) }
    ];
    const host = ctx.pluginHost;
    if (host && typeof host.lineScenes === 'function') {
      for (const g of host.lineScenes()) {
        groups.push({ scope: g.id, title: g.title, scenes: catalog(g.scenes, custom[g.id], g.defaults) });
      }
    }
    return groups;
  }

  function findScene(groups, scope, scene) {
    const g = groups.find((x) => x.scope === scope);
    if (!g) return null;
    return g.scenes.find((s) => s.key === scene) || null;
  }

  // 本体/主动开口是长驻对象，换了新 map 要同步过去；插件每次说话都现读 data，不用刷
  function syncLines(key, map) {
    ctx.data.customLines[key] = map;
    if (key === 'pet' && ctx.engine) ctx.engine.customLines = map;
    if (key === 'talk' && ctx.talker) ctx.talker.customLines = map;
  }

  // 面板「试说」：把示例值填进去，别让她把 {n} 原样念出来
  function previewLine(text) {
    return String(text)
      .replace(/\{n\}/g, '1')
      .replace(/\{min\}/g, '25')
      .replace(/\{today\}/g, '今天 0 杯 · 0 / 2000 ml。')
      .replace(/\{ml\}/g, '2000')
      .slice(0, 60);
  }

  ipcMain.handle('lines:catalog', () => lineGroups());

  ipcMain.handle('lines:add', (e, scope, scene, text) => {
    const groups = lineGroups();
    if (!findScene(groups, String(scope), String(scene))) return { ok: false, error: '没有这个场景' };
    const key = String(scope);
    const cur = (ctx.data.customLines || {})[key] || {};
    const r = addLine(cur, String(scene), text);
    if (!r.ok) return r;
    syncLines(key, r.map);
    saveData();
    return { ok: true, text: r.text, groups: lineGroups() };
  });

  ipcMain.handle('lines:add-many', (e, scope, scene, texts) => {
    const groups = lineGroups();
    if (!findScene(groups, String(scope), String(scene))) return { ok: false, error: '没有这个场景' };
    const key = String(scope);
    const cur = (ctx.data.customLines || {})[key] || {};
    const list = Array.isArray(texts) ? texts : String(texts || '').split(/\r?\n/);
    const r = addLines(cur, String(scene), list);
    if (!r.ok) return { ok: false, error: r.error, rejected: r.rejected, groups };
    syncLines(key, r.map);
    saveData();
    return { ok: true, added: r.added, rejected: r.rejected, groups: lineGroups() };
  });

  ipcMain.handle('lines:remove', (e, scope, scene, index) => {
    const groups = lineGroups();
    if (!findScene(groups, String(scope), String(scene))) return { ok: false, error: '没有这个场景' };
    const key = String(scope);
    const cur = (ctx.data.customLines || {})[key] || {};
    const r = removeLine(cur, String(scene), index);
    if (!r.ok) return r;
    syncLines(key, r.map);
    saveData();
    return { ok: true, groups: lineGroups() };
  });

  // 整库备份：换机、重装、手滑删掉都能靠这一份 JSON 回来
  ipcMain.handle('lines:export', () => exportPayload(ctx.data.customLines || {}));

  ipcMain.handle('lines:import', (e, payload) => {
    const r = importPayload(payload);
    if (!r.ok) return r;
    ctx.data.customLines = r.map;
    syncLines('pet', r.map.pet || {});
    syncLines('talk', r.map.talk || {});
    saveData();
    return { ok: true, count: r.count, scopes: r.scopes, groups: lineGroups() };
  });

  // 面板点默认句试说：只允许这个场景里真实存在的句子，别变成任意嘴替
  ipcMain.handle('lines:say', (e, scope, scene, text) => {
    const s = findScene(lineGroups(), String(scope), String(scene));
    if (!s) return { ok: false, error: '没有这个场景' };
    const t = clean(text);
    const pool = (s.defaults || []).concat(s.custom || []);
    if (!t || pool.indexOf(t) < 0) return { ok: false, error: '这句不在这个场景里' };
    const spoken = previewLine(t);
    ctx.petSay({ text: spoken, ms: 4600, force: true });
    return { ok: true, text: spoken };
  });

  /* ---------------- 窗口拖动与开关 ---------------- */

  ipcMain.on('drag:start', () => {
    const petWin = ctx.petWin;
    if (!petWin) return;
    const c = screen.getCursorScreenPoint();
    const b = petWin.getBounds();
    ctx.dragState = startDrag(b, c);
    ctx.dragState.at = Date.now();
    // 按下就切到 60fps 的拖动循环，别等主循环那 100ms 采样
    if (ctx.startDragLoop) ctx.startDragLoop();
  });

  ipcMain.on('drag:end', () => {
    const data = ctx.data;
    const petWin = ctx.petWin;
    ctx.dragState = null;
    if (ctx.stopDragLoop) ctx.stopDragLoop();
    if (petWin) {
      let b = petWin.getBounds();
      // 松手时兜一下：别让她被拖到屏幕外面找不回来
      let area = null;
      try { area = screen.getDisplayNearestPoint({ x: b.x + b.width / 2, y: b.y + b.height / 2 }).workArea; } catch (e) { area = null; }
      const fixed = clampToWorkArea({ x: b.x, y: b.y }, area, b);
      if (fixed && (fixed.x !== b.x || fixed.y !== b.y)) {
        petWin.setPosition(fixed.x, fixed.y);
        b = petWin.getBounds();
      }
      // 贴边就吸附并安排自动收起；拖远了自动解除
      if (ctx.applyDock) {
        const docked = ctx.applyDock(b);
        if (docked) b = docked;
      }
      data.settings.petX = b.x;
      data.settings.petY = b.y;
      saveData();
    }
  });

  ipcMain.on('panel:open', () => openPanel());
  ipcMain.on('panel:close', () => {
    const panelWin = ctx.panelWin;
    if (panelWin) panelWin.close();
  });
  ipcMain.on('pet:hide', () => {
    const petWin = ctx.petWin;
    if (petWin) petWin.hide();
  });

  ipcMain.on('pet:context', () => {
    const tray = ctx.tray;
    if (tray) tray.popUpContextMenu();
  });

  /* ---------------- 不打扰 ---------------- */

  // 渲染端报"鼠标在不在我身上"：她在的地方吃事件，透明区域让给下面的窗口。
  // 用户关掉这个功能时一律不穿透 —— 否则渲染端喊什么都生效，就关不掉了。
  ipcMain.on('pet:passthrough', (e, ignore) => {
    const petWin = ctx.petWin;
    if (!petWin || petWin.isDestroyed()) return;
    if (ctx.data.settings.clickThrough === false) {
      try { petWin.setIgnoreMouseEvents(false); } catch (err) { /* 窗口正在销毁 */ }
      return;
    }
    const on = !!ignore;
    try { petWin.setIgnoreMouseEvents(on, { forward: on }); } catch (err) { /* 窗口正在销毁 */ }
  });

  /* ---------------- 响铃 ---------------- */

  ipcMain.on('ring:snooze', (e, id) => {
    const data = ctx.data;
    const panelWin = ctx.panelWin;
    const a = data.alarms.find((x) => x.id === id);
    if (a) { a.snoozeTs = Date.now() + 5 * 60000; saveData(); }
    dismissRing();
    if (panelWin) panelWin.webContents.send('state:changed');
  });

  ipcMain.on('ring:dismiss', () => dismissRing());

  /* ---------------- 退出 ---------------- */

  ipcMain.on('app:quit', () => { app.isQuitting = true; app.quit(); });
}

module.exports = { registerIpc, SKIN_DIR };
