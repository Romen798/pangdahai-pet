/*
 * 眨眼形态对照
 * 三格：正常 / 正确做法（眼白+瞳孔同一个 wrapper 整体压扁）/ 错法（只压眼白，瞳孔浮在外面）
 * 输出 dev/screenshots/眨眼对照.png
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

  const oL = m.origins.eyeL, oR = m.origins.eyeR;
  const W = Number(process.env.BLINK_W || 240);
  const H = Math.round(W * 1.15);
  const fileUrl = (n) => 'file:///' + path.join(SKIN, n).replace(/\\/g, '/');

  // 压扁系数取 0.1，比真实动画的 0.08 略大，便于肉眼判断
  const SQ = 0.1;

  const eyePair = (origin, scale) => `
    <div class="eyeWrap"${origin ? ` style="transform-origin:${origin};transform:scaleY(${scale})"` : ''}>
      <img class="layer" src="${fileUrl('eye-white-l.png')}">
      <img class="layer" src="${fileUrl('pupil-l.png')}">
    </div>
    <div class="eyeWrap"${origin ? '' : ''}>
      <img class="layer" src="${fileUrl('eye-white-r.png')}">
      <img class="layer" src="${fileUrl('pupil-r.png')}">
    </div>`;

  const stage = (body, label, sub) => `
    <div class="p">
      <div class="stage">
        <img class="layer" src="${fileUrl('tail.png')}">
        <img class="layer" src="${fileUrl('body.png')}">
        ${body}
      </div>
      <div class="cap">${label}<br><span>${sub}</span></div>
    </div>`;

  // 正确：左右各自的 wrapper，分别带自己的轴心
  const good = `
    <div class="eyeWrap" style="transform-origin:${oL};transform:scaleY(${SQ})">
      <img class="layer" src="${fileUrl('eye-white-l.png')}">
      <img class="layer" src="${fileUrl('pupil-l.png')}">
    </div>
    <div class="eyeWrap" style="transform-origin:${oR};transform:scaleY(${SQ})">
      <img class="layer" src="${fileUrl('eye-white-r.png')}">
      <img class="layer" src="${fileUrl('pupil-r.png')}">
    </div>`;

  // 错法：只把眼白压扁，瞳孔单独一层不动
  const bad = `
    <img class="layer" style="transform-origin:${oL};transform:scaleY(${SQ})" src="${fileUrl('eye-white-l.png')}">
    <img class="layer" style="transform-origin:${oR};transform:scaleY(${SQ})" src="${fileUrl('eye-white-r.png')}">
    <img class="layer" src="${fileUrl('pupil-l.png')}">
    <img class="layer" src="${fileUrl('pupil-r.png')}">`;

  const normal = `
    <img class="layer" src="${fileUrl('eye-white-l.png')}">
    <img class="layer" src="${fileUrl('pupil-l.png')}">
    <img class="layer" src="${fileUrl('eye-white-r.png')}">
    <img class="layer" src="${fileUrl('pupil-r.png')}">`;

  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
    * { margin:0; padding:0; box-sizing:border-box; }
    body { background:#2a2e33; font-family:"Microsoft YaHei",sans-serif; padding:18px; }
    .row { display:flex; gap:16px; }
    .p { width:${W}px; }
    .stage { position:relative; width:${W}px; height:${H}px; background:#202429; border-radius:8px; overflow:hidden; }
    .layer { position:absolute; inset:0; width:100%; height:100%; }
    .eyeWrap { position:absolute; inset:0; }
    .eyeWrap .layer { position:absolute; inset:0; width:100%; height:100%; }
    .cap { color:#d8d4cf; font-size:12px; text-align:center; margin-top:8px; line-height:1.6; }
    .cap span { color:#8e8a85; font-size:10.5px; }
  </style></head><body>
    <div class="row">
      ${stage(normal, '正常', '睁眼')}
      ${stage(good, '正确：眼白+瞳孔整体压扁', '放在同一个 wrapper 里')}
      ${stage(bad, '错法：只压眼白', '瞳孔浮在外面')}
    </div>
  </body></html>`;

  const tmpHtml = path.join(require('os').tmpdir(), 'blink-test.html');
  fs.writeFileSync(tmpHtml, html, 'utf8');

  const w = new BrowserWindow({
    width: W * 3 + 16 * 2 + 18 * 2,
    height: H + 18 * 2 + 52,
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
  const out = path.join(OUT, '眨眼对照.png');
  fs.writeFileSync(out, png);
  console.log('eye origins ' + oL + ' / ' + oR);
  console.log('shot ok: ' + out + ' ' + png.length + ' bytes');
  setTimeout(() => app.quit(), 200);
});
