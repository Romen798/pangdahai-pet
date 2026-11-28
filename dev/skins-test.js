/*
 * 外挂皮肤扫描测试：好包、缺文件、坏 id、重名、meta 缺失、排序
 * 用法：node dev\skins-test.js
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const SKIN = path.join(ROOT, 'app', 'assets', 'skin');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-packs-'));
process.env.DSH_SKIN_PACKS = tmp;

const mod = require('../app/skins');

let pass = 0;
const fails = [];
function check(name, fn) {
  try { fn(); pass++; console.log('ok   ' + name); }
  catch (e) { fails.push(name + ' :: ' + e.message); console.log('FAIL ' + name + ' :: ' + e.message); }
}

function pack(id, opts) {
  const dir = path.join(tmp, id);
  fs.mkdirSync(dir, { recursive: true });
  if (opts.tail !== false) fs.copyFileSync(path.join(SKIN, 'tail.png'), path.join(dir, 'tail.png'));
  if (opts.meta) fs.writeFileSync(path.join(dir, 'meta.json'), JSON.stringify(opts.meta));
  if (opts.preview) fs.copyFileSync(path.join(SKIN, 'preview', 'fish.png'), path.join(dir, 'preview.png'));
  return dir;
}

check('目录不存在时只有两套内置皮肤', () => {
  const all = mod.listSkins();
  assert.deepStrictEqual(all.map((s) => s.id), ['fish', 'whale']);
  assert.ok(all.every((s) => s.builtin));
});

pack('clownfish', { meta: { name: '小丑鱼', note: '橙白条纹', order: 5 }, preview: true });
pack('nometa', {});
pack('broken', { tail: false });
pack('Bad Id', {});
pack('fish', {});

check('好包被发现，坏包/坏 id/重名被跳过', () => {
  const all = mod.listSkins();
  assert.deepStrictEqual(all.map((s) => s.id), ['fish', 'whale', 'clownfish', 'nometa']);
});

check('meta 生效：名字、说明、预览图路径', () => {
  const s = mod.listSkins().filter((x) => x.id === 'clownfish')[0];
  assert.strictEqual(s.name, '小丑鱼');
  assert.strictEqual(s.note, '橙白条纹');
  assert.strictEqual(s.tail, 'assets/skin/packs/clownfish/tail.png');
  assert.strictEqual(s.preview, 'assets/skin/packs/clownfish/preview.png');
});

check('缺 meta 时用文件夹名，预览回落 tail.png', () => {
  const s = mod.listSkins().filter((x) => x.id === 'nometa')[0];
  assert.strictEqual(s.name, 'nometa');
  assert.strictEqual(s.preview, 'assets/skin/packs/nometa/tail.png');
});

check('外挂 id 可以选中，未知 id 回落第一套', () => {
  assert.strictEqual(mod.normalizeSkin('clownfish'), 'clownfish');
  assert.strictEqual(mod.normalizeSkin('ghost'), 'fish');
  assert.strictEqual(mod.normalizeSkin(undefined), 'fish');
});

check('内置始终排在外挂前面，外挂按 order 排', () => {
  const all = mod.listSkins();
  assert.deepStrictEqual(all.slice(0, 2).map((s) => s.id), ['fish', 'whale']);
  assert.deepStrictEqual(all.slice(2).map((s) => s.id), ['clownfish', 'nometa']);
});

check('衣服仍是三个预留位，id 校验正常', () => {
  assert.strictEqual(mod.OUTFITS.length, 3);
  assert.ok(mod.OUTFITS.every((o) => o.ready === false));
  assert.strictEqual(mod.normalizeOutfit('scarf'), 'scarf');
  assert.strictEqual(mod.normalizeOutfit('cape'), 'none');
});

fs.rmSync(tmp, { recursive: true, force: true });

console.log('\n---- ' + pass + ' passed, ' + fails.length + ' failed ----');
if (fails.length) { console.log(fails.join('\n')); process.exit(1); }
