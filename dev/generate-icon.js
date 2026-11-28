const zlib = require('zlib');
const fs = require('fs');
const path = require('path');

const SIZE = 64;
const SS = 4; // 超采样倍数

function crc32(buf) {
  let table = crc32.table;
  if (!table) {
    table = crc32.table = new Int32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      table[n] = c;
    }
  }
  let crc = -1;
  for (let i = 0; i < buf.length; i++) crc = (crc >>> 8) ^ table[(crc ^ buf[i]) & 0xff];
  return (crc ^ -1) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([len, body, crc]);
}

function insideRoundRect(x, y, w, h, r) {
  if (x < r && y < r) return Math.hypot(x - r, y - r) <= r;
  if (x > w - r && y < r) return Math.hypot(x - (w - r), y - r) <= r;
  if (x < r && y > h - r) return Math.hypot(x - r, y - (h - r)) <= r;
  if (x > w - r && y > h - r) return Math.hypot(x - (w - r), y - (h - r)) <= r;
  return true;
}

function segDist(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay;
  const L = dx * dx + dy * dy;
  let t = L === 0 ? 0 : ((px - ax) * dx + (py - ay) * dy) / L;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

// 返回 [r,g,b,a] 0-255
function sample(x, y) {
  const W = SIZE, R = 15;
  if (!insideRoundRect(x, y, W, W, R)) return [0, 0, 0, 0];

  const cx = 32, cy = 33;

  // 表盘外圈
  const dRing = Math.abs(Math.hypot(x - cx, y - cy) - 18.5);
  if (dRing <= 1.9) return [255, 255, 255, 255];

  // 指针
  const dh1 = segDist(x, y, cx, cy, cx, cy - 11);
  const dh2 = segDist(x, y, cx, cy, cx + 8.5, cy + 1.5);
  if (Math.min(dh1, dh2) <= 1.7) return [255, 255, 255, 255];

  // 中心点
  if (Math.hypot(x - cx, y - cy) <= 2.6) return [255, 255, 255, 255];

  // 底色
  return [224, 86, 63, 255];
}

const raw = Buffer.alloc(SIZE * (SIZE * 4 + 1));
for (let y = 0; y < SIZE; y++) {
  raw[y * (SIZE * 4 + 1)] = 0;
  for (let x = 0; x < SIZE; x++) {
    let r = 0, g = 0, b = 0, a = 0;
    for (let sy = 0; sy < SS; sy++) {
      for (let sx = 0; sx < SS; sx++) {
        const px = x + (sx + 0.5) / SS;
        const py = y + (sy + 0.5) / SS;
        const c = sample(px, py);
        const al = c[3] / 255;
        r += c[0] * al; g += c[1] * al; b += c[2] * al; a += al;
      }
    }
    const n = SS * SS;
    const av = a / n;
    const off = y * (SIZE * 4 + 1) + 1 + x * 4;
    if (av > 0.001) {
      raw[off] = Math.round(r / a);
      raw[off + 1] = Math.round(g / a);
      raw[off + 2] = Math.round(b / a);
    }
    raw[off + 3] = Math.round(av * 255);
  }
}

const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(SIZE, 0);
ihdr.writeUInt32BE(SIZE, 4);
ihdr[8] = 8;
ihdr[9] = 6;
ihdr[10] = 0;
ihdr[11] = 0;
ihdr[12] = 0;

const png = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  chunk('IHDR', ihdr),
  chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
  chunk('IEND', Buffer.alloc(0))
]);

const out = path.join(__dirname, 'assets', 'icon.png');
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, png);
console.log('icon written: ' + out + ' (' + png.length + ' bytes)');
