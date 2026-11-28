/*
 * 渲染截图（验收用）
 * 用法：node dev\test-shot.js pet|panel|ring
 * 可选环境变量：PET_APP_DIR（指向别的 app 目录，用于测回退）、PET_OUT_DIR
 */
const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('path');
const fs = require('fs');

app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

const APP = process.env.PET_APP_DIR || path.join(__dirname, '..', 'app');
const OUT = process.env.PET_OUT_DIR || path.join(__dirname, '..', 'docs', 'screenshots');
const which = process.argv[2] || 'pet';
// 可选：PET_STATE=sleepy / working / annoyed ... 用来单拍某个状态
const stateArg = process.env.PET_STATE || '';
// 可选：PET_ACTIVITY='{"kind":"build","label":"正在构建","progress":40}' 拍徽标/进度条
// 可选：PET_HISTORY='[{"kind":"code","label":"写代码"},...]' 拍面板「刚刚」
function parseEnvJson(name) {
  try { return process.env[name] ? JSON.parse(process.env[name]) : null; }
  catch (e) { console.warn('[shot] bad ' + name + ': ' + e.message); return null; }
}
const activityArg = parseEnvJson('PET_ACTIVITY');
const historyArg = parseEnvJson('PET_HISTORY');
// 可选：PET_ASK=1 模拟"双击打开输入条 → 输入 → 回车 → 收到回复"
//       PET_ASK=open 只打开输入条不发送，用来看输入框本身长什么样
const askMode = process.env.PET_ASK || '';
// 可选：PET_SAY=1 模拟主进程推一句主动台词（nudge 动作），验收"她主动开口"
const sayArg = process.env.PET_SAY === '1';
// 可选：PET_TASK=ack 拍"接单回执"；PET_TASK=done 拍"跑完汇报"
const taskMode = process.env.PET_TASK || '';
// 可选：PET_UI=micro 跑视线/微动作的断言；PET_UI=microshot 拍一张微动作的帧
const uiMode = process.env.PET_UI || '';

ipcMain.handle('pet:state:get', () => ({
  state: stateArg || (activityArg ? 'working' : 'idle'),
  mood: 60, line: '', ts: Date.now(),
  stateSince: Date.now() - 120000,
  activity: activityArg,
  history: Array.isArray(historyArg) ? historyArg : []
}));
ipcMain.handle('pet:event', () => ({ changed: false, state: stateArg || 'idle', mood: 60, line: '' }));
// 可选：PET_PLUGIN_DIR 指向插件目录，面板的「插件」卡就按真实宿主的结果画
ipcMain.handle('plugin:list', () => {
  const dir = process.env.PET_PLUGIN_DIR;
  if (!dir) return [];
  const { PluginHost } = require('../app/plugins/host');
  let store = {};
  try { store = JSON.parse(process.env.PET_PLUGIN_STORE_JSON || '{}') || {}; } catch (e) { store = {}; }
  let cfg = {};
  try { cfg = JSON.parse(process.env.PET_PLUGIN_CFG_JSON || '{}') || {}; } catch (e) { cfg = {}; }
  const host = new PluginHost({
    storeGet: (id) => store[id] || {},
    storeSet: (id, obj) => { store[id] = obj; },
    settingsGet: (id) => cfg[id] || {},
    settingsSet: (id, obj) => { cfg[id] = obj; }
  });
  host.loadAll(dir);
  return host.list();
});
ipcMain.handle('pet:ask', () => {
  if (taskMode) {
    return { ok: true, task: true, id: 't-1', ack: '接了：「盯一下构建」。跑完我叫你。' };
  }
  return {
    ok: true,
    reply: '在改对话入口，顺手把你闹钟也记着了。\n这条改完我就去跑测试。',
    model: 'fake',
    ms: 40
  };
});

const { measureSkin } = require(path.join(APP, 'skin.js'));

ipcMain.handle('skin:metrics', () => measureSkin(path.join(APP, 'assets', 'skin')));

ipcMain.handle('appearance:get', () => {
  const mod = require('../app/skins');
  const skins = mod.listSkins();
  const want = process.env.PET_SKIN;
  return {
    skin: skins.some((s) => s.id === want) ? want : skins[0].id,
    outfit: 'none',
    skins,
    outfits: mod.OUTFITS
  };
});

ipcMain.handle('state:get', () => ({
  alarms: [
    { id: 'a1', h: 7, m: 30, label: '起床', days: [1, 2, 3, 4, 5], sound: 'chime', on: true, lastFiredTs: null, snoozeTs: null },
    { id: 'a2', h: 22, m: 0, label: '该睡了', days: [0, 1, 2, 3, 4, 5, 6], sound: 'bell', on: true, lastFiredTs: null, snoozeTs: null },
    { id: 'a3', h: 14, m: 15, label: '喝水', days: [], sound: 'bird', on: false, lastFiredTs: null, snoozeTs: null }
  ],
  settings: { mute: false, autoStart: true, petX: null, petY: null, petName: '鲸宝' },
  pet: { date: '2026-11-27', pokes: 12, feeds: 2, lastFeedTs: 0 }
}));

ipcMain.handle('game:info', () => ({ best: 18, name: '鲸宝' }));
ipcMain.handle('name:set', (e, n) => ({ name: String(n || '').trim() || '大肥鲸', changed: true }));
ipcMain.handle('game:result', () => ({ best: 24 }));
ipcMain.on('game:close', () => {});

const MAP = {
  pet: { file: 'pet.html', out: 'shot-pet.png', w: 260, h: 330, bg: '#2a2e33' },
  panel: { file: 'panel.html', out: 'shot-panel.png', w: 460, h: 680, bg: '#0f1113' },
  ring: { file: 'ring.html', out: 'shot-ring.png', w: 1000, h: 620, bg: '#0a0b0c' },
  game: { file: 'game.html', out: 'shot-game.png', w: 460, h: 640, bg: '#08131f' }
};

const s = MAP[which] || MAP.pet;

app.whenReady().then(async () => {
  try {
    const w = new BrowserWindow({
      width: s.w,
      height: s.h,
      show: false,
      frame: false,
      backgroundColor: s.bg,
      webPreferences: {
        preload: path.join(APP, 'preload.js'),
        contextIsolation: true,
        nodeIntegration: false,
        backgroundThrottling: false
      }
    });

    w.webContents.on('console-message', (e, lvl, msg) => {
      console.log('[renderer] ' + msg);
    });
    w.webContents.on('did-fail-load', (e, code, desc, url) => {
      console.log('[fail-load] ' + code + ' ' + desc + ' ' + url);
    });

    await w.loadFile(path.join(APP, s.file));

    // 隐藏窗口不合成，opacity 过渡卡在 0：对话截图需要真窗口露面才能拍到
    if (which === 'pet' && (askMode || sayArg || taskMode || uiMode === 'spout' || uiMode === 'fx' || uiMode === 'name' || uiMode === 'microshot')) {
      w.showInactive();
      await new Promise((r) => setTimeout(r, 300));
    }

    if (which === 'game') {
      w.show();
      w.focus();
      await new Promise((r) => setTimeout(r, 400));
      if (uiMode !== 'gametitle') {
        await w.webContents.executeJavaScript("document.getElementById('startBtn').click(); true");
      } else {
        console.log('[game] title=' + await w.webContents.executeJavaScript(
          "document.getElementById('gameTitle').textContent"
        ));
      }
      if (uiMode !== 'gametitle') {
        await new Promise((r) => setTimeout(r, 1400));
      console.log('[game] ' + await w.webContents.executeJavaScript(
        "(() => { const s = window.__fishGame;" +
        " return 'score=' + s.score + ' left=' + s.left.toFixed(1) + ' fish=' + s.fish.length +" +
        " ' hazards=' + s.hazards.length + ' r=' + s.player.r.toFixed(1); })()"
      ));
      // 追着最近的鱼点几下鼠标：验证"指针 → 吃到 → 变大"整条链路
      for (let i = 0; i < 4; i++) {
        await w.webContents.executeJavaScript(
          "(() => { const s = window.__fishGame; if (!s.fish.length) return false;" +
          " let f = s.fish[0], d = 1e9;" +
          " for (const it of s.fish) { const dd = Math.hypot(it.x - s.player.x, it.y - s.player.y); if (dd < d) { d = dd; f = it; } }" +
          " const r = document.getElementById('water').getBoundingClientRect();" +
          " document.getElementById('water').dispatchEvent(new PointerEvent('pointermove'," +
          " { clientX: r.left + f.x, clientY: r.top + f.y, bubbles: true })); return true; })()"
        );
        await new Promise((r) => setTimeout(r, 320));
      }
      console.log('[game] after-move ' + await w.webContents.executeJavaScript(
        "(() => { const s = window.__fishGame; return 'score=' + s.score + ' r=' + s.player.r.toFixed(1); })()"
      ));
      if (uiMode === 'biggame') {
        await w.webContents.executeJavaScript(
          "(() => { const s = window.__fishGame; s.score = 30; s.player.r = 44; s.fish = [];" +
          " const hz = window.FishGame.spawnHazard(s); hz.r = 30;" +
          " hz.x = s.player.x + 96; hz.baseY = s.player.y; hz.phase = -s.t * 1.6; return true; })()"
        );
        await new Promise((r) => setTimeout(r, 300));
        console.log('[game] big=' + await w.webContents.executeJavaScript(
          "(() => { const s = window.__fishGame; return 'r=' + s.player.r + ' hz=' + s.hazards.map(h => Math.round(h.r)).join(',') +" +
          " ' canEat=' + (s.player.r >= (s.hazards[0] ? s.hazards[0].r : 0)); })()"
        ));
      }
      if (uiMode === 'gameover') {
        await w.webContents.executeJavaScript('window.__fishGame.left = 0.05; true');
        await new Promise((r) => setTimeout(r, 500));
        console.log('[game] over=' + await w.webContents.executeJavaScript(
          "(() => { const s = window.__fishGame; const p = document.getElementById('overPanel');" +
          " return 'over=' + s.over + ' panelHidden=' + p.classList.contains('hidden') +" +
          " ' final=' + document.getElementById('finalScore').textContent; })()"
        ));
      }
      }
    }

    if (which === 'ring') {
      w.webContents.send('alarm:fire', {
        id: 'a1', h: 7, m: 30, label: '起床', sound: 'chime', mute: true, isSnooze: false
      });
    }
    if ((which === 'pet' || which === 'panel') && (stateArg || activityArg || historyArg)) {
      w.webContents.send('pet:state', {
        changed: true,
        state: stateArg || (activityArg ? 'working' : 'idle'),
        mood: 60, line: '', ts: Date.now(),
        stateSince: Date.now() - 120000,
        activity: activityArg,
        history: Array.isArray(historyArg) ? historyArg : []
      });
    }

    if (which === 'pet' && uiMode === 'micro') {
      const js = (code) => w.webContents.executeJavaScript(code);
      w.webContents.send('cursor', { x: 700, y: 0 });
      await new Promise((r) => setTimeout(r, 400));
      console.log('[ui] far  pupil=' + await js("document.getElementById('pupilL').style.transform"));

      // 模拟光标在她身上停留两秒：每 100ms 发一次，跟主进程 200ms 的节奏一致
      for (let i = 0; i < 24; i++) {
        w.webContents.send('cursor', { x: 110, y: 20 });
        await new Promise((r) => setTimeout(r, 100));
        if (i === 2) console.log('[ui] near pupil=' + await js("document.getElementById('pupilL').style.transform"));
        if (i === 3) console.log('[ui] class=' + await js("document.getElementById('pet').className"));
      }
      console.log('[ui] after2s class=' + await js("document.getElementById('pet').className"));
    }

    if (which === 'pet' && uiMode === 'skin') {
      const js = (code) => w.webContents.executeJavaScript(code);
      console.log('[skin] boot=' + await js("document.body.dataset.skin + '/' + document.getElementById('tail').getAttribute('src')"));
      w.webContents.send('appearance', {
        skin: 'whale', outfit: 'none',
        skins: [
          { id: 'fish', name: '鱼尾', tail: 'assets/skin/tail.png' },
          { id: 'whale', name: '鲸尾', tail: 'assets/skin/tail-whale.png' }
        ],
        outfits: [{ id: 'scarf', name: '围巾', ready: false }]
      });
      await new Promise((r) => setTimeout(r, 400));
      console.log('[skin] after=' + await js("document.body.dataset.skin + '/' + document.getElementById('tail').getAttribute('src')"));
      w.webContents.send('appearance', {
        skin: 'fish', outfit: 'none',
        skins: [
          { id: 'fish', name: '鱼尾', tail: 'assets/skin/tail.png' },
          { id: 'whale', name: '鲸尾', tail: 'assets/skin/tail-whale.png' }
        ],
        outfits: []
      });
      await new Promise((r) => setTimeout(r, 300));
      console.log('[skin] back=' + await js("document.body.dataset.skin + '/' + document.getElementById('tail').getAttribute('src')"));
    }

    if (which === 'pet' && uiMode === 'name') {
      w.webContents.send('pet:name', { name: '小鲸宝' });
      await new Promise((r) => setTimeout(r, 250));
      console.log('[name] placeholder=' + await w.webContents.executeJavaScript(
        "document.getElementById('askInput').placeholder"
      ));
      await w.webContents.executeJavaScript("document.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); true");
      await new Promise((r) => setTimeout(r, 300));
      await w.webContents.executeJavaScript("document.getElementById('askInput').blur(); true");
      await new Promise((r) => setTimeout(r, 150));
    }

    if (which === 'pet' && uiMode === 'askclose') {
      const js = (code) => w.webContents.executeJavaScript(code);
      await js("document.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); true");
      await new Promise((r) => setTimeout(r, 300));
      console.log('[ask] open class=' + await js("document.getElementById('askWrap').className") +
        ' bodyTop=' + await js("getComputedStyle(document.getElementById('bubble')).top"));
      await js("document.getElementById('askClose').click(); true");
      await new Promise((r) => setTimeout(r, 200));
      console.log('[ask] after × class=' + await js("document.getElementById('askWrap').className") +
        ' bodyTop=' + await js("getComputedStyle(document.getElementById('bubble')).top"));
      await js("document.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); true");
      await new Promise((r) => setTimeout(r, 300));
      await js("document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 })); true");
      await new Promise((r) => setTimeout(r, 200));
      console.log('[ask] after outside class=' + await js("document.getElementById('askWrap').className"));
    }

    if (which === 'pet' && uiMode === 'microshot') {
      // 暂停在动作中间帧：截图要的是"抬手那一下"，不是动画结束后的原样
      await w.webContents.executeJavaScript(
        "(() => { const p = document.getElementById('pet'); p.classList.add('micro-peek');" +
        " p.style.animation = 'peek .66s cubic-bezier(.3,.8,.4,1) 1';" +
        " p.style.animationDelay = '-0.25s'; p.style.animationPlayState = 'paused'; return true; })()"
      );
      await new Promise((r) => setTimeout(r, 260));
    }

    if (which === 'pet' && uiMode === 'fx') {
      await w.webContents.executeJavaScript('window.__fxHold = true; true');
      w.webContents.send('pet:fx', { kind: 'hearts' });
      await new Promise((r) => setTimeout(r, 200));
      await w.webContents.executeJavaScript(
        "(() => { document.querySelectorAll('#fx .heart').forEach((h, i) => {" +
        " h.style.animationDelay = (-0.35 - i * 0.05) + 's'; h.style.animationPlayState = 'paused'; }); return true; })()"
      );
      await new Promise((r) => setTimeout(r, 200));
      console.log('[fx] ' + await w.webContents.executeJavaScript(
        "(() => { const h = document.querySelectorAll('#fx .heart');" +
        " if (!h.length) return 'none';" +
        " const r = h[0].getBoundingClientRect();" +
        " const cs = getComputedStyle(h[0]);" +
        " return h.length + ' hearts, first=' + [r.x, r.y, r.width, r.height].map(n => Math.round(n)).join(',') + ' color=' + cs.color; })()"
      ));
    }

    if (which === 'pet' && uiMode === 'spout') {
      await w.webContents.executeJavaScript(
        "(() => { const s = document.getElementById('spout'); s.classList.add('spout-on');" +
        " s.style.animation = 'spoutUp 1.5s cubic-bezier(.2,.8,.3,1) 1';" +
        " s.style.animationDelay = '-0.5s'; s.style.animationPlayState = 'paused'; return true; })()"
      );
      await new Promise((r) => setTimeout(r, 300));
      console.log('[spout] ' + await w.webContents.executeJavaScript(
        "(() => { const s = document.getElementById('spout'); const r = s.getBoundingClientRect();" +
        " const cs = getComputedStyle(s);" +
        " return 'rect=' + [r.x, r.y, r.width, r.height].map(n => Math.round(n)).join(',') +" +
        " ' opacity=' + cs.opacity + ' complete=' + s.complete + ' nw=' + s.naturalWidth; })()"
      ));
    }

    await new Promise((r) => setTimeout(r, 1600));

    // pet.js 会把状态写进 title：skin:ok / skin:fallback xxx
    // 等标记出现再抓帧——隐藏窗口里切 display 不一定会立即重绘，早抓会拿到切换前的旧帧
    if (which === 'pet') {
      const t0 = Date.now();
      while (Date.now() - t0 < 4000) {
        if (String(w.getTitle()).indexOf('skin:') === 0) break;
        await new Promise((r) => setTimeout(r, 100));
      }
    }

    console.log('[title] ' + w.getTitle());

    if (which === 'pet' && sayArg) {
      w.webContents.send('pet:say', { text: '我在这儿呢。', ms: 4600, anim: 'nudge' });
      await new Promise((r) => setTimeout(r, 320));
      console.log('[say] ' + await w.webContents.executeJavaScript(
        "(() => { const p = document.getElementById('pet'); const b = document.getElementById('bubble');" +
        " return 'pet=' + p.className + ' bubble=' + b.textContent; })()"
      ));
    }

    // 对话 UI：走真实的 dblclick / keydown 处理链路，不直接改 DOM
    if (which === 'pet' && (askMode || taskMode)) {
      await w.webContents.executeJavaScript(
        "document.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); true"
      );
      await new Promise((r) => setTimeout(r, 400));
      if (askMode !== 'open') {
        await w.webContents.executeJavaScript(
          "(() => { const i = document.getElementById('askInput'); i.value = '盯一下构建';" +
          " document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); return true; })()"
        );
        await new Promise((r) => setTimeout(r, taskMode ? 900 : 2600));
      }
      if (taskMode === 'done') {
        w.webContents.send('pet:say', {
          text: '「盯一下构建」跑完了：构建通过，用时 9 秒', ms: 6500, force: true
        });
        await new Promise((r) => setTimeout(r, 500));
      }
    }

    // 强制一次重绘，保证抓到的是最终状态
    w.webContents.invalidate();
    await new Promise((r) => setTimeout(r, 500));

    const img = await w.webContents.capturePage();
    const png = img.toPNG();
    let name = stateArg ? s.out.replace(/\.png$/, '-' + stateArg + '.png') : s.out;
    if (which === 'pet' && askMode) {
      name = s.out.replace(/\.png$/, askMode === 'open' ? '-askopen.png' : '-ask.png');
    }
    if (which === 'pet' && sayArg) name = s.out.replace(/\.png$/, '-say.png');
    if (which === 'pet' && taskMode) name = s.out.replace(/\.png$/, '-task-' + taskMode + '.png');
    if (which === 'pet' && uiMode === 'microshot') name = s.out.replace(/\.png$/, '-micro.png');
    if (which === 'pet' && uiMode === 'spout') name = s.out.replace(/\.png$/, '-spout.png');
    if (which === 'pet' && uiMode === 'fx') name = s.out.replace(/\.png$/, '-fx.png');
    if (which === 'pet' && uiMode === 'name') name = s.out.replace(/\.png$/, '-name.png');
    if (which === 'game' && uiMode === 'gameover') name = s.out.replace(/\.png$/, '-over.png');
    if (which === 'game' && uiMode === 'biggame') name = s.out.replace(/\.png$/, '-big.png');
    if (which === 'game' && uiMode === 'gametitle') name = s.out.replace(/\.png$/, '-title.png');
    if (which === 'pet' && process.env.PET_SKIN) name = name.replace(/\.png$/, '-skin-' + process.env.PET_SKIN + '.png');
    fs.mkdirSync(OUT, { recursive: true });
    fs.writeFileSync(path.join(OUT, name), png);
    console.log('shot ok: ' + path.join(OUT, name) + ' ' + png.length + ' bytes');
  } catch (err) {
    console.log('shot error: ' + err.message);
  }
  setTimeout(() => app.quit(), 200);
});
