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
check('面板目录：带 key/label/hint/custom', () => {
  const c = L.catalog(L.PET_SCENES, { happy: ['舒服'] });
  const happy = c.find((x) => x.key === 'happy');
  assert.strictEqual(happy.label, '摸头');
  assert.deepStrictEqual(happy.custom, ['舒服']);
  assert.strictEqual(c.length, 9);
});

console.log('\n---- ' + pass + ' passed, ' + fails.length + ' failed ----');
if (fails.length) process.exitCode = 1;
