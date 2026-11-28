/*
 * 插件清单校验测试：好包、缺字段、坏 id、未知权限、host 不兼容、路径穿越、坏 JSON
 * 用法：node dev\plugin-test.js
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const mod = require('../app/plugins/manifest');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-plugin-'));

let pass = 0;
const fails = [];
function check(name, fn) {
  try { fn(); pass++; console.log('ok   ' + name); }
  catch (e) { fails.push(name + ' :: ' + e.message); console.log('FAIL ' + name + ' :: ' + e.message); }
}

// 一份合法清单，各用例只改自己关心的字段
function good(over) {
  return Object.assign({
    id: 'focus-timer',
    name: '番茄钟',
    version: '1.0.0',
    host: '1.x',
    description: '25 分钟专注 + 5 分钟休息',
    author: 'Romen798',
    permissions: ['say', 'timer', 'activity'],
    entry: 'index.js',
    panelCard: 'card.html'
  }, over || {});
}

// 往临时目录写一个插件包
function plugin(dirName, manifest) {
  const dir = path.join(tmp, dirName);
  fs.mkdirSync(dir, { recursive: true });
  if (manifest !== undefined) {
    fs.writeFileSync(path.join(dir, 'manifest.json'), typeof manifest === 'string' ? manifest : JSON.stringify(manifest));
  }
  return dir;
}

check('合法清单通过，字段被收窄成白名单', () => {
  const r = mod.validate(good());
  assert.strictEqual(r.ok, true, r.errors.join('; '));
  assert.strictEqual(r.manifest.id, 'focus-timer');
  assert.deepStrictEqual(r.manifest.permissions, ['say', 'timer', 'activity']);
  assert.deepStrictEqual(Object.keys(r.manifest).sort(),
    ['author', 'description', 'entry', 'host', 'id', 'name', 'panelCard', 'permissions', 'version']);
});

check('缺什么报什么，一次列全而不是只报第一个', () => {
  const r = mod.validate({});
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.errors.length, 4, r.errors.join('; '));
  assert.ok(r.errors.join(' ').includes('id'));
  assert.ok(r.errors.join(' ').includes('host'));
});

check('id 不规范时说清规则', () => {
  const cases = ['Focus Timer', '-focus', 'focus_timer', 'a'];
  for (const id of cases) {
    const r = mod.validate(good({ id }));
    assert.strictEqual(r.ok, false, id + ' 本该被拒');
    assert.ok(/id/.test(r.errors.join(' ')), id + ' 的报错没提到 id：' + r.errors.join('; '));
  }
  assert.strictEqual(mod.validate(good({ id: 'a'.repeat(41) })).ok, false);
  assert.strictEqual(mod.validate(good({ id: 'a1' })).ok, true);
});

check('版本号必须是三段数字', () => {
  assert.strictEqual(mod.validate(good({ version: '1.0' })).ok, false);
  assert.strictEqual(mod.validate(good({ version: 'v1.0.0' })).ok, false);
  assert.strictEqual(mod.validate(good({ version: '2.3.4' })).ok, true);
});

check('host 只校验主版本：1.x 收，2.x 拒', () => {
  assert.strictEqual(mod.validate(good({ host: '1.x' })).ok, true);
  assert.strictEqual(mod.validate(good({ host: '1.4' })).ok, true);
  assert.strictEqual(mod.validate(good({ host: '2.x' })).ok, false);
  assert.strictEqual(mod.validate(good({ host: 'latest' })).ok, false);
  assert.strictEqual(mod.hostCompatible('1.x', '1.9.3'), true);
  assert.strictEqual(mod.hostCompatible('1.x', '2.0.0'), false);
});

check('运行时宿主版本参与判定', () => {
  const r = mod.validate(good({ host: '1.x' }), { hostVersion: '2.1.0' });
  assert.strictEqual(r.ok, false);
  assert.ok(r.errors.join(' ').includes('2.1.0'));
});

check('未知权限报错，重复权限去重', () => {
  const bad = mod.validate(good({ permissions: ['say', 'root', 'fs'] }));
  assert.strictEqual(bad.ok, false);
  assert.ok(bad.errors.join(' ').includes('root'));
  const dup = mod.validate(good({ permissions: ['say', 'say', 'timer'] }));
  assert.strictEqual(dup.ok, true);
  assert.deepStrictEqual(dup.manifest.permissions, ['say', 'timer']);
  assert.strictEqual(mod.validate(good({ permissions: 'say' })).ok, false);
});

check('permissions 不写等于什么能力都没有，不是报错', () => {
  const r = mod.validate(good({ permissions: undefined }));
  assert.strictEqual(r.ok, true);
  assert.deepStrictEqual(r.manifest.permissions, []);
});

check('entry 默认 index.js，但不能是绝对路径或跳出目录', () => {
  assert.strictEqual(mod.validate(good({ entry: undefined })).manifest.entry, 'index.js');
  const traps = ['../evil.js', 'C:/evil.js', '/etc/passwd.js', 'sub/../../evil.js', 'index.txt'];
  for (const entry of traps) {
    const r = mod.validate(good({ entry }));
    assert.strictEqual(r.ok, false, entry + ' 本该被拒');
    assert.ok(/entry/.test(r.errors.join(' ')), entry + '：' + r.errors.join('; '));
  }
  assert.strictEqual(mod.validate(good({ entry: 'src/main.js' })).ok, true);
});

check('panelCard 必须是 .html', () => {
  assert.strictEqual(mod.validate(good({ panelCard: 'card.js' })).ok, false);
  assert.strictEqual(mod.validate(good({ panelCard: null })).manifest.panelCard, null);
});

check('不认识的字段给提醒但不算错', () => {
  const r = mod.validate(good({ icon: 'x.png', minimap: true }));
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.warnings.length, 1);
  assert.ok(r.warnings[0].includes('icon'));
});

check('readManifest：缺文件、坏 JSON、超大都能说人话', () => {
  const empty = plugin('empty');
  assert.strictEqual(mod.readManifest(empty).ok, false);
  assert.ok(/没有 manifest\.json/.test(mod.readManifest(empty).errors[0]));

  const broken = plugin('broken', '{"id": "x", }');
  assert.strictEqual(mod.readManifest(broken).ok, false);
  assert.ok(/不是合法 JSON/.test(mod.readManifest(broken).errors[0]));

  const huge = plugin('huge', JSON.stringify(good({ description: 'x'.repeat(40 * 1024) })));
  assert.strictEqual(mod.readManifest(huge).ok, false);
  assert.ok(/上限/.test(mod.readManifest(huge).errors[0]));
});

check('scanPlugins：好坏混装不抛错，坏包连同原因一起列出', () => {
  plugin('p1-ok', good({ id: 'focus-timer' }));
  plugin('p2-bad', good({ id: 'Focus Timer' }));
  plugin('p3-nometa');
  plugin('.hidden', good({ id: 'hidden-one' }));
  fs.writeFileSync(path.join(tmp, 'loose.txt'), 'x');

  const list = mod.scanPlugins(tmp);
  assert.deepStrictEqual(list.map((p) => p.id), ['broken', 'empty', 'focus-timer', 'huge', 'p2-bad', 'p3-nometa']);
  assert.deepStrictEqual(list.filter((p) => p.ok).map((p) => p.id), ['focus-timer']);
  assert.ok(list.every((p) => p.ok || p.errors.length > 0), '坏包必须带原因');
});

fs.rmSync(tmp, { recursive: true, force: true });

console.log('\n---- ' + pass + ' passed, ' + fails.length + ' failed ----');
if (fails.length) { console.log(fails.join('\n')); process.exit(1); }
