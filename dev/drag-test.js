// 拖拽计算：按下取原点、跟着光标挪、没动就不调窗口
const assert = require('assert');
const { startDrag, nextPosition, clampToWorkArea } = require('../app/drag');

let pass = 0;
const fails = [];
function check(name, fn) {
  try { fn(); pass++; console.log('ok   ' + name); } catch (e) { fails.push(name + ' :: ' + e.message); console.log('FAIL ' + name + ' :: ' + e.message); }
}

check('按下记原点和窗口位置', () => {
  const s = startDrag({ x: 1400, y: 160, width: 200, height: 240 }, { x: 1500, y: 280 });
  assert.deepStrictEqual(s, { cx: 1500, cy: 280, wx: 1400, wy: 160 });
});

check('跟着光标走，位移一比一', () => {
  const s = startDrag({ x: 1400, y: 160 }, { x: 1500, y: 280 });
  assert.deepStrictEqual(nextPosition(s, { x: 1560, y: 250 }), { x: 1460, y: 130 });
});

check('光标没动就不返回新位置（省一次 setPosition）', () => {
  const s = startDrag({ x: 1400, y: 160 }, { x: 1500, y: 280 });
  const last = { x: 1400, y: 160 };
  assert.strictEqual(nextPosition(s, { x: 1500, y: 280 }, last), null);
  assert.deepStrictEqual(nextPosition(s, { x: 1501, y: 280 }, last), { x: 1401, y: 160 });
});

check('小数光标取整，窗口不会半像素抖动', () => {
  const s = startDrag({ x: 10, y: 20 }, { x: 0, y: 0 });
  assert.deepStrictEqual(nextPosition(s, { x: 11.4, y: 22.6 }), { x: 21, y: 43 });
});

check('没有 dragState / 没有光标时返回 null，不炸', () => {
  assert.strictEqual(nextPosition(null, { x: 1, y: 2 }), null);
  assert.strictEqual(nextPosition({ wx: 0, wy: 0, cx: 0, cy: 0 }, null), null);
});

check('贴边限制：至少留四分之一在屏幕里', () => {
  const area = { x: 0, y: 0, width: 1920, height: 1080 };
  const size = { width: 200, height: 240 };
  assert.deepStrictEqual(clampToWorkArea({ x: -500, y: -200 }, area, size), { x: -50, y: -24 });
  assert.deepStrictEqual(clampToWorkArea({ x: 2200, y: 1400 }, area, size), { x: 1770, y: 960 });
  assert.deepStrictEqual(clampToWorkArea({ x: 800, y: 500 }, area, size), { x: 800, y: 500 });
});

console.log('\n---- ' + pass + ' passed, ' + fails.length + ' failed ----');
if (fails.length) process.exitCode = 1;
