/*
 * 名字清洗单测
 * 用法：node dev\name-test.js
 */
const assert = require('assert');
const { DEFAULT_NAME, MAX_LEN, normalizeName } = require('../app/petName');

let pass = 0;
const fails = [];
function check(name, fn) {
  try { fn(); pass++; console.log('ok   ' + name); }
  catch (e) { fails.push(name + ' :: ' + e.message); console.log('FAIL ' + name + ' :: ' + e.message); }
}

check('默认名', () => {
  assert.strictEqual(normalizeName(''), DEFAULT_NAME);
  assert.strictEqual(normalizeName(null), DEFAULT_NAME);
  assert.strictEqual(normalizeName(undefined), DEFAULT_NAME);
  assert.strictEqual(normalizeName('   '), DEFAULT_NAME);
});

check('去首尾空格、压连续空格', () => {
  assert.strictEqual(normalizeName('  小   鲸  '), '小 鲸');
});

check('截断到 8 个字', () => {
  assert.strictEqual(normalizeName('一二三四五六七八九十'), '一二三四五六七八');
  assert.strictEqual(Array.from(normalizeName('一二三四五六七八九十')).length, MAX_LEN);
});

check('允许中英混合、emoji', () => {
  assert.strictEqual(normalizeName('鲸宝 Whale'), '鲸宝 Whale');
  assert.strictEqual(normalizeName('🐳宝宝'), '🐳宝宝');
});

check('控制字符变成空格再收拾', () => {
  assert.strictEqual(normalizeName('小\n鲸\t宝'), '小 鲸 宝');
});

console.log('');
console.log('---- ' + pass + ' passed, ' + fails.length + ' failed ----');
process.exit(fails.length ? 1 : 0);
