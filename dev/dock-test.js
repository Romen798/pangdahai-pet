// 贴边收纳：左右边判定、收起/展开位置、竖向兜底
const assert = require('assert');
const { detectEdge, dockPosition, EDGE_TRIGGER, PEEK_WIDTH } = require('../app/dock');

let pass = 0;
const fails = [];
function check(name, fn) {
  try { fn(); pass++; console.log('ok   ' + name); } catch (e) { fails.push(name + ' :: ' + e.message); console.log('FAIL ' + name + ' :: ' + e.message); }
}

const area = { x: 0, y: 0, width: 1920, height: 1040 };
const size = { x: 0, y: 0, width: 260, height: 330 };

check('离左边 20px 算贴左边', () => {
  assert.strictEqual(detectEdge({ x: 20, y: 100, width: 260, height: 330 }, area), 'left');
});
check('离右边 20px 算贴右边', () => {
  assert.strictEqual(detectEdge({ x: 1640, y: 100, width: 260, height: 330 }, area), 'right');
});
check('屏幕中间不算贴边', () => {
  assert.strictEqual(detectEdge({ x: 800, y: 100, width: 260, height: 330 }, area), null);
});
check('阈值边界：刚好 44px 算，45px 不算', () => {
  assert.strictEqual(detectEdge({ x: EDGE_TRIGGER, y: 0, width: 260, height: 330 }, area), 'left');
  assert.strictEqual(detectEdge({ x: EDGE_TRIGGER + 1, y: 0, width: 260, height: 330 }, area), null);
});
check('左边展开贴齐 0，收起露出 PEEK_WIDTH', () => {
  assert.deepStrictEqual(dockPosition('left', area, { ...size, y: 100 }, false), { x: 0, y: 100 });
  assert.deepStrictEqual(dockPosition('left', area, { ...size, y: 100 }, true), { x: -(260 - PEEK_WIDTH), y: 100 });
});
check('右边展开贴齐右沿，收起露出 PEEK_WIDTH', () => {
  assert.deepStrictEqual(dockPosition('right', area, { ...size, y: 100 }, false), { x: 1660, y: 100 });
  assert.deepStrictEqual(dockPosition('right', area, { ...size, y: 100 }, true), { x: 1780, y: 100 });
});
check('竖向越界会拉回屏幕内', () => {
  assert.deepStrictEqual(dockPosition('left', area, { ...size, y: -100 }, false), { x: 0, y: 0 });
  assert.deepStrictEqual(dockPosition('left', area, { ...size, y: 900 }, false), { x: 0, y: 710 });
});
check('没有边/没有屏幕时返回 null，不炸', () => {
  assert.strictEqual(dockPosition(null, area, size, true), null);
  assert.strictEqual(dockPosition('left', null, size, true), null);
});

console.log('\n---- ' + pass + ' passed, ' + fails.length + ' failed ----');
if (fails.length) process.exitCode = 1;
