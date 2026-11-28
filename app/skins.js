/*
 * skins.js —— 外观登记表
 *
 * 皮肤：
 *   - 内置两套：鱼尾 / 鲸尾（就是这个胖团子自己的尾巴）
 *   - 外挂皮肤：assets/skin/packs/<id>/ 里丢一个文件夹就是一套，不用改代码
 *     必需：tail.png（600x690 透明画布，跟身体同尺寸）
 *     可选：meta.json（{"name":"名字","note":"一句话","order":3}）、preview.png（面板缩略图）
 * 衣服：
 *   - OUTFITS 里先占位，ready=false 的显示"待上"，素材齐了改 true 就能穿
 */

'use strict';

const fs = require('fs');
const path = require('path');

const BUILTIN = [
  {
    id: 'fish',
    name: '鱼尾',
    note: '原版小尾鳍',
    tail: 'assets/skin/tail.png',
    preview: 'assets/skin/preview/fish.png',
    builtin: true
  },
  {
    id: 'whale',
    name: '鲸尾',
    note: '小鲸鱼尾鳍',
    tail: 'assets/skin/tail-whale.png',
    preview: 'assets/skin/preview/whale.png',
    builtin: true
  }
];

// ready=false 表示只有位置、没有素材，UI 显示"待上"
const OUTFITS = [
  { id: 'scarf', name: '围巾', ready: false },
  { id: 'hat', name: '草帽', ready: false },
  { id: 'glasses', name: '墨镜', ready: false }
];

function packsDir() {
  return process.env.DSH_SKIN_PACKS || path.join(__dirname, 'assets', 'skin', 'packs');
}

function validId(id) {
  return /^[a-z0-9][a-z0-9_-]{0,31}$/.test(id);
}

function readMeta(dir) {
  try {
    const raw = fs.readFileSync(path.join(dir, 'meta.json'), 'utf8');
    const m = JSON.parse(raw);
    return m && typeof m === 'object' ? m : {};
  } catch (e) {
    return {};
  }
}

// 扫 packages 目录：只认"有 tail.png 且 id 合法"的文件夹，坏包跳过，不让一个坏皮肤拖垮整套
function scanPacks() {
  const dir = packsDir();
  let entries = [];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch (e) {
    return [];
  }

  const out = [];
  entries.forEach((ent) => {
    if (!ent.isDirectory()) return;
    const id = ent.name;
    if (!validId(id)) return;
    if (BUILTIN.some((s) => s.id === id)) return;   // 内置 id 优先，避免重名

    const abs = path.join(dir, id);
    if (!fs.existsSync(path.join(abs, 'tail.png'))) return;

    const meta = readMeta(abs);
    const previewAbs = path.join(abs, 'preview.png');
    const hasPreview = fs.existsSync(previewAbs);
    out.push({
      id,
      name: typeof meta.name === 'string' && meta.name ? meta.name.slice(0, 12) : id,
      note: typeof meta.note === 'string' ? meta.note.slice(0, 40) : '外挂皮肤',
      tail: 'assets/skin/packs/' + id + '/tail.png',
      preview: hasPreview ? 'assets/skin/packs/' + id + '/preview.png' : 'assets/skin/packs/' + id + '/tail.png',
      order: typeof meta.order === 'number' ? meta.order : 999,
      builtin: false
    });
  });

  return out.sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
}

function listSkins() {
  return BUILTIN.concat(scanPacks());
}

function normalizeSkin(id) {
  const all = listSkins();
  return all.some((s) => s.id === id) ? id : all[0].id;
}

function normalizeOutfit(id) {
  if (!id || id === 'none') return 'none';
  return OUTFITS.some((o) => o.id === id) ? id : 'none';
}

module.exports = { BUILTIN, OUTFITS, listSkins, packsDir, normalizeSkin, normalizeOutfit };
