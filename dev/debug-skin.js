/*
 * 调试皮肤初始化
 * 用法：runtime\electron.exe dev\debug-skin.js
 */
const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('path');

const APP = process.env.PET_APP_DIR || path.join(__dirname, '..', 'app');
const { measureSkin } = require(path.join(APP, 'skin.js'));

ipcMain.handle('skin:metrics', () => {
  const m = measureSkin(path.join(APP, 'assets', 'skin'));
  console.log('[main] measureSkin ->', m.ok ? 'ok' : m.reason);
  return m;
});
ipcMain.handle('state:get', () => ({ alarms: [], settings: {} }));

app.whenReady().then(async () => {
  const w = new BrowserWindow({
    width: 260, height: 330, show: false, frame: false,
    webPreferences: {
      preload: path.join(APP, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  w.webContents.on('console-message', (e, lvl, msg) => console.log('[renderer] ' + msg));
  w.webContents.on('preload-error', (e, p, err) => console.log('[preload-error] ' + p + ' :: ' + err.message));

  await w.loadFile(path.join(APP, 'pet.html'));
  await new Promise((r) => setTimeout(r, 1500));

  const info = await w.webContents.executeJavaScript(`(async () => {
    const out = {};
    out.hasApi = typeof window.api;
    out.hasSkinFn = window.api ? typeof window.api.skinMetrics : 'no api';
    try {
      const m = window.api ? await window.api.skinMetrics() : null;
      out.metricsOk = m ? m.ok : 'no metrics';
      out.origins = m && m.origins ? m.origins.tail : null;
    } catch (err) { out.metricsErr = String(err && err.message || err); }

    out.probe = await Promise.all(['tail','body','eye-white-l','eye-white-r','pupil-l','pupil-r'].map(n =>
      new Promise(r => { const i = new Image(); i.onload = () => r(n + ':ok'); i.onerror = () => r(n + ':FAIL'); i.src = 'assets/skin/' + n + '.png'; })
    ));

    const pet = document.getElementById('pet');
    const fb = document.getElementById('petFallback');
    out.petOpacity = getComputedStyle(pet).opacity;
    out.petDisplay = getComputedStyle(pet).display;
    out.fbDisplay = getComputedStyle(fb).display;
    out.eyeLOrigin = document.getElementById('eyeL').style.transformOrigin;
    out.imgs = Array.from(document.querySelectorAll('#pet img')).map(i => i.id + ':' + (i.complete && i.naturalWidth > 0 ? 'loaded' : 'not-loaded'));
    return out;
  })()`);

  console.log(JSON.stringify(info, null, 2));
  app.quit();
});
