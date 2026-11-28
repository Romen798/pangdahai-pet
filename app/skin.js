/*
 * 皮肤素材量测
 * 主进程和测试脚本共用，保证「运行时量测」和「验收时量测」是同一份代码。
 *
 * 两路数据：
 *   1. 自己读 alpha 通道量（任何素材都能算，换图零改动）
 *   2. 素材包里若带 _skin-metrics.json（出图方实测），优先用它，并和自己的结果交叉校验
 * 两路都记进返回值，不一致时能立刻看出来，不静默取一个。
 */
const fs = require('fs');
const path = require('path');
const { nativeImage } = require('electron');

const SKIN_FILES = {
  body: 'body.png',
  tail: 'tail.png',
  eyeL: 'eye-white-l.png',
  eyeR: 'eye-white-r.png',
  pupilL: 'pupil-l.png',
  pupilR: 'pupil-r.png'
};

// 素材包自带的实测文件（可选）
const ASSET_METRICS = '_skin-metrics.json';
// 角色在窗口里的目标宽度（CSS px），用于把画布像素换算成 CSS 像素
const TARGET_CSS_WIDTH = 200;
// 瞳孔移动留 15% 余量，避免压到眼白边缘
const EYE_SAFETY = 0.85;

function loadImage(file) {
  let img;
  try { img = nativeImage.createFromPath(file); } catch (e) { return null; }
  if (!img || img.isEmpty()) return null;
  const size = img.getSize();
  if (!size.width || !size.height) return null;
  const bmp = img.getBitmap();
  if (!bmp || bmp.length < size.width * size.height * 4) return null;
  return { w: size.width, h: size.height, bmp };
}

// 不透明像素的包围盒、质心、像素数
function alphaStats(file) {
  const im = loadImage(file);
  if (!im) return null;
  const { w, h, bmp } = im;

  let minX = w, minY = h, maxX = -1, maxY = -1;
  let sumX = 0, sumY = 0, n = 0;

  for (let y = 0; y < h; y++) {
    const row = y * w * 4;
    for (let x = 0; x < w; x++) {
      if (bmp[row + x * 4 + 3] > 8) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
        sumX += x;
        sumY += y;
        n++;
      }
    }
  }

  if (n === 0) return { w, h, empty: true };
  return {
    w, h,
    x: minX, y: minY,
    bw: maxX - minX + 1,
    bh: maxY - minY + 1,
    cx: sumX / n,
    cy: sumY / n,
    pixels: n
  };
}

/*
 * 尾巴轴心 = 尾巴与身体的接缝。
 * 几何定义：尾巴上「水平方向离身体轮廓最近」的那个像素。
 * 用身体每一行的左右边界当轮廓，比「离身体质心最近」稳——
 * 质心在身体内部，会因为尾巴形状扭曲而飘到尾巴中段去。
 */
function tailPivot(file, bodyFile) {
  const tail = loadImage(file);
  const body = loadImage(bodyFile);
  if (!tail || !body) return null;

  const { w: bw, h: bh, bmp: bb } = body;
  const lo = new Int32Array(bh).fill(Infinity);
  const hi = new Int32Array(bh).fill(-Infinity);
  for (let y = 0; y < bh; y++) {
    const row = y * bw * 4;
    for (let x = 0; x < bw; x++) {
      if (bb[row + x * 4 + 3] > 8) {
        if (x < lo[y]) lo[y] = x;
        if (x > hi[y]) hi[y] = x;
      }
    }
  }

  const { w, h, bmp } = tail;
  let best = null;
  let bestD = Infinity;

  for (let y = 0; y < h; y++) {
    if (y >= bh || hi[y] === -Infinity) continue;   // 身体在这一行没有像素
    const row = y * w * 4;
    const l = lo[y], r = hi[y];
    for (let x = 0; x < w; x++) {
      if (bmp[row + x * 4 + 3] <= 8) continue;
      const d = x < l ? l - x : (x > r ? x - r : 0);
      if (d < bestD) { bestD = d; best = { x, y }; }
    }
  }
  return best;
}

// 瞳孔在眼眶里还能走多远（画布像素），取左右眼的较小值
function pupilRoom(eye, pupil) {
  return {
    right: (eye.x + eye.bw) - (pupil.x + pupil.bw),
    left: pupil.x - eye.x,
    down: (eye.y + eye.bh) - (pupil.y + pupil.bh),
    up: pupil.y - eye.y
  };
}

function readAssetMetrics(dir) {
  const file = path.join(dir, ASSET_METRICS);
  if (!fs.existsSync(file)) return null;
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { return null; }
}

function measureSkin(dir) {
  const layers = {};

  for (const key of Object.keys(SKIN_FILES)) {
    const file = path.join(dir, SKIN_FILES[key]);
    if (!fs.existsSync(file)) return { ok: false, reason: 'missing:' + SKIN_FILES[key] };
    const st = alphaStats(file);
    if (!st || st.empty) return { ok: false, reason: 'empty:' + SKIN_FILES[key] };
    layers[key] = st;
  }

  const canvasW = layers.body.w;
  const canvasH = layers.body.h;
  const pct = (v, total) => (Math.round((v / total) * 10000) / 100) + '%';
  // 图层在 CSS 里被拉伸到 100% 画布，所以百分比按每张图自己的像素尺寸换算
  const bboxCenter = (st) => pct(st.x + st.bw / 2, st.w) + ' ' + pct(st.y + st.bh / 2, st.h);

  const measuredPivot = tailPivot(path.join(dir, SKIN_FILES.tail), path.join(dir, SKIN_FILES.body));

  // 出图方给的实测值，有就用
  const asset = readAssetMetrics(dir);
  const pickPct = (o) => Array.isArray(o) && o.length === 2
    ? o[0].toFixed(2) + '% ' + o[1].toFixed(2) + '%'
    : null;
  const assetEyeL = asset && pickPct(asset['eye-white-l'] && asset['eye-white-l'].css_transform_origin_pct);
  const assetEyeR = asset && pickPct(asset['eye-white-r'] && asset['eye-white-r'].css_transform_origin_pct);
  const assetPivot = asset && asset.tail && Array.isArray(asset.tail.pivot_suggest)
    ? asset.tail.pivot_suggest
    : null;

  const codePivotPct = measuredPivot
    ? { x: (measuredPivot.x / canvasW) * 100, y: (measuredPivot.y / canvasH) * 100 }
    : null;
  const assetPivotPct = assetPivot
    ? { x: (assetPivot[0] / canvasW) * 100, y: (assetPivot[1] / canvasH) * 100 }
    : null;

  // 两路尾巴支点差多少（百分比距离），超过 2% 就在验收里点名，别装作没事
  const pivotGapPct = (codePivotPct && assetPivotPct)
    ? Math.sqrt(
      Math.pow(codePivotPct.x - assetPivotPct.x, 2) +
      Math.pow(codePivotPct.y - assetPivotPct.y, 2)
    )
    : null;

  const k = TARGET_CSS_WIDTH / canvasW;
  const roomL = pupilRoom(layers.eyeL, layers.pupilL);
  const roomR = pupilRoom(layers.eyeR, layers.pupilR);
  const roomX = Math.min(roomL.right, roomL.left, roomR.right, roomR.left);
  const roomY = Math.min(roomL.down, roomL.up, roomR.down, roomR.up);

  return {
    ok: true,
    canvas: { w: canvasW, h: canvasH },
    targetCss: { w: TARGET_CSS_WIDTH, h: Math.round(TARGET_CSS_WIDTH * canvasH / canvasW) },
    layers,
    // 瞳孔行程：画布余量换算成 CSS 像素后留安全余量
    limits: {
      x: Math.max(1, Math.round(roomX * k * EYE_SAFETY * 100) / 100),
      y: Math.max(1, Math.round(roomY * k * EYE_SAFETY * 100) / 100),
      roomPx: { x: roomX, y: roomY },
      scale: k
    },
    origins: {
      eyeL: assetEyeL || bboxCenter(layers.eyeL),
      eyeR: assetEyeR || bboxCenter(layers.eyeR),
      pupilL: bboxCenter(layers.pupilL),
      pupilR: bboxCenter(layers.pupilR),
      // 有出图方实测就优先用它，否则用自己量的
      tail: assetPivot ? pickPct([assetPivotPct.x, assetPivotPct.y]) : (codePivotPct ? pickPct([codePivotPct.x, codePivotPct.y]) : '0% 100%'),
      whole: '50% 100%'
    },
    verify: {
      source: {
        eyes: assetEyeL && assetEyeR ? 'assets' : 'measured',
        tail: assetPivot ? 'assets' : (measuredPivot ? 'measured' : 'fallback')
      },
      measuredPivot: measuredPivot,
      assetPivot: assetPivot,
      pivotGapPct: pivotGapPct === null ? null : Math.round(pivotGapPct * 100) / 100,
      // 眼睛两路对比，只报差值（正常情况下应 <0.3%）
      eyeGap: {
        eyeL: assetEyeL ? assetEyeL : null,
        measuredEyeL: bboxCenter(layers.eyeL)
      }
    }
  };
}

module.exports = { SKIN_FILES, measureSkin };
