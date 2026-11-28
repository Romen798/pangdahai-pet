/*
 * 对话上下文构造测试
 * 用法：node dev\context-test.js
 */
const assert = require('assert');
const { buildContext, MAX_HISTORY, MAX_REPLY_CHARS } = require('../app/petContext');

let pass = 0;
const fails = [];
function check(name, fn) {
  try { fn(); pass++; console.log('ok   ' + name); }
  catch (e) { fails.push(name + ' :: ' + e.message); console.log('FAIL ' + name + ' :: ' + e.message); }
}

check('状态和心情从快照来，心情取整', () => {
  const c = buildContext({ snapshot: { state: 'working', mood: 61.6 }, now: new Date(2026, 10, 26, 15, 30) });
  assert.strictEqual(c.state, 'working');
  assert.strictEqual(c.mood, 62);
});

check('心情越界被钳到 0-100', () => {
  assert.strictEqual(buildContext({ snapshot: { mood: 999 } }).mood, 100);
  assert.strictEqual(buildContext({ snapshot: { mood: -5 } }).mood, 0);
});

check('时间字段用注入的时间', () => {
  const c = buildContext({ now: new Date(2026, 10, 26, 9, 5) });   // 周四
  assert.strictEqual(c.hour, 9);
  assert.strictEqual(c.weekday, 4);
});

check('快照缺失时兜底 idle / 60', () => {
  const c = buildContext({});
  assert.strictEqual(c.state, 'idle');
  assert.strictEqual(c.mood, 60);
  assert.deepStrictEqual(c.history, []);
});

check('历史只留最后 3 条', () => {
  const history = [];
  for (let i = 0; i < 6; i++) history.push({ q: '问题' + i, a: '答案' + i });
  const c = buildContext({ history });
  assert.strictEqual(c.history.length, MAX_HISTORY);
  assert.strictEqual(c.history[0].q, '问题3');
  assert.strictEqual(c.history[2].q, '问题5');
});

check('历史里的超长内容被截断，context 不会越滚越大', () => {
  const c = buildContext({ history: [{ q: '问'.repeat(200), a: '答'.repeat(400) }] });
  assert.strictEqual(c.history[0].q.length, 80);
  assert.strictEqual(c.history[0].a.length, MAX_REPLY_CHARS);
});

check('坏历史（null / 空对象）被过滤，不炸', () => {
  const c = buildContext({ history: [null, {}, { q: '有效' }] });
  assert.strictEqual(c.history.length, 1);
  assert.strictEqual(c.history[0].q, '有效');
});

console.log('\n---- ' + pass + ' passed, ' + fails.length + ' failed ----');
if (fails.length) { console.log(fails.join('\n')); process.exit(1); }
