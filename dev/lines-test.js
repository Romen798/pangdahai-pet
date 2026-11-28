// 自定义台词：清洗、合并、增删、面板目录
const assert = require('assert');
const L = require('../app/lines');

let pass = 0;
const fails = [];
function check(name, fn) {
  try { fn(); pass++; console.log('ok   ' + name); } catch (e) { fails.push(name + ' :: ' + e.message); console.log('FAIL ' + name + ' :: ' + e.message); }
}

check('清洗：换行、连续空格、首尾空白', () => {
  assert.strictEqual(L.clean('  今天\n也\t要 好好  喝水  '), '今天 也 要 好好 喝水');
});
check('清洗：超 60 字截断', () => {
  assert.strictEqual(L.clean('啊'.repeat(70)).length, 60);
});
check('合并池：默认在前、自定义在后、重复只留一份', () => {
  assert.deepStrictEqual(L.mergePool(['在呢。', '哎。'], ['哎。', '摸摸。']), ['在呢。', '哎。', '摸摸。']);
});
check('合并池：默认/自定义缺一个也不炸', () => {
  assert.deepStrictEqual(L.mergePool(null, ['嗯。']), ['嗯。']);
  assert.deepStrictEqual(L.mergePool(['在呢。'], null), ['在呢。']);
});
check('挑台词：最近 2 句冷却，池子 4 句也不撞', () => {
  let recent = [];
  for (let i = 0; i < 40; i++) {
    const p = L.pickLine(['a', 'b', 'c', 'd'], recent, 2);
    assert.ok(recent.indexOf(p.text) < 0, '第 ' + i + ' 次撞上了冷却中的句子：' + p.text);
    assert.ok(['a', 'b', 'c', 'd'].indexOf(p.text) >= 0);
    recent = p.recent;
  }
  assert.strictEqual(recent.length, 2);
});
check('挑台词：池子只有 2 句就交替，只有 1 句也不炸', () => {
  let recent = [];
  const seen = [];
  for (let i = 0; i < 10; i++) {
    const p = L.pickLine(['a', 'b'], recent, 2);
    seen.push(p.text);
    recent = p.recent;
  }
  for (let i = 1; i < seen.length; i++) assert.notStrictEqual(seen[i], seen[i - 1]);
  const one = L.pickLine(['only'], [], 2);
  assert.strictEqual(one.text, 'only');
  assert.deepStrictEqual(one.recent, ['only']);
  const none = L.pickLine([], ['x'], 2);
  assert.strictEqual(none.text, '');
});
check('加一句：成功、去重、场景独立', () => {
  const r = L.addLine({}, 'happy', '舒服');
  assert.strictEqual(r.ok, true);
  assert.deepStrictEqual(r.map.happy, ['舒服']);
  assert.strictEqual(L.addLine(r.map, 'happy', '舒服').ok, false);
  assert.deepStrictEqual(L.addLine(r.map, 'attention', '在').map.happy, ['舒服']);
});
check('加一句：空文本、超上限都拒绝', () => {
  assert.strictEqual(L.addLine({}, 'happy', '   ').ok, false);
  const full = { happy: ['1', '2', '3', '4', '5', '6', '7', '8'] };
  assert.strictEqual(L.addLine(full, 'happy', '9').ok, false);
});
check('删一句：按序号删，删空就清掉场景', () => {
  const r = L.removeLine({ happy: ['a', 'b'] }, 'happy', 0);
  assert.deepStrictEqual(r.map.happy, ['b']);
  const r2 = L.removeLine({ happy: ['a'] }, 'happy', 0);
  assert.strictEqual('happy' in r2.map, false);
  assert.strictEqual(L.removeLine({ happy: ['a'] }, 'happy', 2).ok, false);
});
check('存档清洗：坏数据只留合法项', () => {
  const m = L.normalizeMap({ happy: [' 好 ', 3, '', '好'], bad: 'x' });
  assert.deepStrictEqual(m, { happy: ['好'] });
});
check('面板目录：带 key/label/hint/custom，默认句一起给', () => {
  const c = L.catalog(L.PET_SCENES, { happy: ['舒服'] }, { happy: ['嗯，舒服。', '再来一下。'] });
  const happy = c.find((x) => x.key === 'happy');
  assert.strictEqual(happy.label, '摸头');
  assert.deepStrictEqual(happy.custom, ['舒服']);
  assert.deepStrictEqual(happy.defaults, ['嗯，舒服。', '再来一下。']);
  assert.strictEqual(c.length, 9);
});
check('面板目录：插件场景自带 defaults 也能用，没登记就是空数组', () => {
  const c = L.catalog([{ key: 'start', label: '开始专注', defaults: ['开始专注。', '计时了。'] }], {});
  assert.deepStrictEqual(c[0].defaults, ['开始专注。', '计时了。']);
  assert.deepStrictEqual(c[0].custom, []);
  const d = L.catalog([{ key: 'x', label: 'X' }], {});
  assert.deepStrictEqual(d[0].defaults, []);
});

check('批量加：多行一次进，重复与超上限单独挑出来', () => {
  const r = L.addLines({}, 'happy', ['舒服', ' 舒服 ', '再来一下', '3', '4', '5', '6', '7', '8', '9']);
  assert.strictEqual(r.ok, true);
  assert.deepStrictEqual(r.map.happy, ['舒服', '再来一下', '3', '4', '5', '6', '7', '8']);
  assert.strictEqual(r.added.length, 8);
  assert.strictEqual(r.rejected.length, 2);
  assert.ok(r.rejected.some((x) => x.error.indexOf('已经在了') >= 0));
  assert.ok(r.rejected.some((x) => x.error.indexOf('最多') >= 0));
});
check('批量加：全是重复就整批拒绝，返回第一条原因', () => {
  const r = L.addLines({ happy: ['舒服'] }, 'happy', ['舒服', ' 舒服 ']);
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.rejected.length, 2);
});
check('整库导出：只留合法 scope，句子清洗后带版本', () => {
  const p = L.exportPayload({ pet: { happy: [' 好 ', '好'] }, 'focus-timer': { complete: ['🍅 {n}'] }, bad_key_xxx: { a: ['x'] }, talk: 'x' });
  assert.strictEqual(p.kind, 'lines');
  assert.strictEqual(p.version, 1);
  assert.deepStrictEqual(p.customLines.pet, { happy: ['好'] });
  assert.deepStrictEqual(p.customLines['focus-timer'], { complete: ['🍅 {n}'] });
  assert.strictEqual('bad_key_xxx' in p.customLines, false);
});
check('整库导入：JSON 字符串往返，坏句清掉，版本太高拒绝', () => {
  const p = L.exportPayload({ pet: { happy: ['舒服'] }, talk: { done: ['收工'] } });
  const r = L.importPayload(JSON.stringify(p));
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.count, 2);
  assert.deepStrictEqual(r.map, p.customLines);
  assert.strictEqual(L.importPayload('{').ok, false);
  assert.strictEqual(L.importPayload(JSON.stringify({ version: 2, customLines: {} })).ok, false);
  const raw = L.importPayload({ pet: { happy: ['好', 3, ''] } });
  assert.deepStrictEqual(raw.map, { pet: { happy: ['好'] } });
});

console.log('\n---- ' + pass + ' passed, ' + fails.length + ' failed ----');
if (fails.length) process.exitCode = 1;
