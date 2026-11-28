/*
 * 尾巴支点对照渲染
 * 同一张尾巴，分别绕「素材包实测支点」和「代码量测支点」转 +6°，
 * 看哪个接缝不脱开。输出 dev/screenshots/尾巴支点对照.png
 */
const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');

const APP = process.env.PET_APP_DIR || path.join(__dirname, '..', 'app');
const OUT = process.env.PET_OUT_DIR || path.join(__dirname, 'screenshots');
const SKIN = path.join(APP, 'assets', 'skin');

const { measureSkin } = require(path.join(APP, 'skin.js'));

app.whenReady().then(async () => {
  const m = measureSkin(SKIN);
  if (!m.ok) { console.log('measure failed: ' + m.reason); app.quit(); return; }

  const assetPivot = m.verify.assetPivot;             // [x, y] 画布像素
  const codePivot = m.verify.measuredPivot;           // { x, y }
  const pctA = (assetPivot[0] / m.canvas.w * 100).toFixed(2) + '% ' + (assetPivot[1] / m.canvas.h * 100).toFixed(2) + '%';
  const pctC = (codePivot.x / m.canvas.w * 100).toFixed(2) + '% ' + (codePivot.y / m.canvas.h * 100).toFixed(2) + '%';

  const fileUrl = (n) => 'file:///' + path.join(SKIN, n).replace(/\\/g, '/');
  const W = Number(process.env.PIVOT_W || 200);
  const H = Math.round(W * 1.15);

  const panel = (label, origin, deg) => `
    <div class="p">
      <div class="stage">
        <img class="layer" src="${fileUrl('body.png')}">
        <img class="layer tail" src="${fileUrl('tail.png')}" style="transform-origin:${origin};transform:rotate(${deg}deg)">
      </div>
      <div class="cap">${label}<br><span>${origin} / ${deg}°</span></div>
    </div>`;

  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
    * { margin:0; padding:0; box-sizing:border-box; }
    body { background:#2a2e33; font-family:"Microsoft YaHei",sans-serif; padding:16px; }
    .row { display:flex; gap:14px; }
    .p { width:${W}px; }
    .stage { position:relative; width:${W}px; height:${H}px; background:#202429; border-radius:8px; overflow:hidden; }
    .layer { position:absolute; inset:0; width:100%; height:100%; }
    .cap { color:#d8d4cf; font-size:11px; text-align:center; margin-top:6px; line-height:1.5; }
    .cap span { color:#8e8a85; font-size:10px; }
  </style></head><body>
    <div class="row">
      ${panel('素材包实测支点', pctA, 6)}
      ${panel('代码量测支点', pctC, 6)}
    </div>
  </body></html>`;

  const tmpHtml = path.join(require('os').tmpdir(), 'pivot-test.html');
  fs.writeFileSync(tmpHtml, html, 'utf8');

  const w = new BrowserWindow({
    width: W * 2 + 14 + 32 + 8,
    height: H + 16 * 2 + 46,
    show: false,
    frame: false,
    backgroundColor: '#2a2e33',
    webPreferences: { backgroundThrottling: false }
  });

  await w.loadFile(tmpHtml);
  await new Promise((r) => setTimeout(r, 1200));
  w.webContents.invalidate();
  await new Promise((r) => setTimeout(r, 400));

  const img = await w.webContents.capturePage();
  const png = img.toPNG();
  fs.mkdirSync(OUT, { recursive: true });
  const out = path.join(OUT, '尾巴支点对照.png');
  fs.writeFileSync(out, png);
  console.log('pivot A(asset) ' + pctA + '  B(code) ' + pctC);
  console.log('shot ok: ' + out + ' ' + png.length + ' bytes');
  setTimeout(() => app.quit(), 200);
});
