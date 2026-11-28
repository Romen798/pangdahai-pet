/*
 * 生成多尺寸托盘图标 .ico
 * 用 Electron 的 nativeImage 缩放，不引第三方依赖。
 * 用法：runtime\electron.exe dev\make-ico.js
 */
const fs = require('fs');
const path = require('path');
const { nativeImage } = require('electron');

const APP = process.env.PET_APP_DIR || path.join(__dirname, '..', 'app');
const SRC = path.join(APP, 'assets', 'skin', 'icon.png');
const OUT = path.join(APP, 'assets', 'icon.ico');
const SIZES = [256, 128, 64, 48, 32, 24, 16];

function buildIco(images) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);          // reserved
  header.writeUInt16LE(1, 2);          // type = icon
  header.writeUInt16LE(images.length, 4);

  const dirSize = 6 + 16 * images.length;
  let offset = dirSize;

  const entries = [];
  for (const im of images) {
    const e = Buffer.alloc(16);
    e[0] = im.size >= 256 ? 0 : im.size;   // 0 表示 256
    e[1] = im.size >= 256 ? 0 : im.size;
    e[2] = 0;                               // 调色板数
    e[3] = 0;                               // reserved
    e.writeUInt16LE(1, 4);                  // planes
    e.writeUInt16LE(32, 6);                 // 位深
    e.writeUInt32LE(im.png.length, 8);
    e.writeUInt32LE(offset, 12);
    offset += im.png.length;
    entries.push(e);
  }

  return Buffer.concat([header, ...entries, ...images.map((i) => i.png)]);
}

const base = nativeImage.createFromPath(SRC);
if (!base || base.isEmpty()) {
  console.log('读不到源图: ' + SRC);
  process.exit(1);
}

const src = base.getSize();
const images = SIZES.map((s) => ({
  size: s,
  png: base.resize({ width: s, height: s, quality: 'best' }).toPNG()
}));

const ico = buildIco(images);
fs.writeFileSync(OUT, ico);

// 立刻回读校验，避免写出一个坏 ico 却没人发现
const back = nativeImage.createFromPath(OUT);
const bs = back.getSize();
console.log('源图 ' + src.width + 'x' + src.height + '，写出 ' + images.length + ' 个尺寸: ' + SIZES.join('/'));
console.log('icon.ico ' + ico.length + ' bytes → 回读 ' + bs.width + 'x' + bs.height + (back.isEmpty() ? '（空！）' : '（有效）'));
console.log('输出: ' + OUT);
setTimeout(() => process.exit(0), 100);
