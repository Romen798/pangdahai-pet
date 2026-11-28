/*
 * 大鱼吃小鱼 · 纯逻辑单测（不依赖 Electron）
 * 用法：node dev\fish-test.js
 */
const assert = require('assert');
const G = require('../app/fishGame');

let pass = 0;
const fails = [];

function check(name, fn) {
  try { fn(); pass++; console.log('ok   ' + name); }
  catch (e) { fails.push(name + ' :: ' + e.message); console.log('FAIL ' + name + ' :: ' + e.message); }
}

function run(s, seconds, ptr) {
  let t = 0;
  while (t < seconds && !s.over) { G.step(s, 0.05, ptr); t += 0.05; }
  return s;
}

check('开局：0 分、30 秒、玩家在中间', () => {
  const s = G.create(460, 560);
  assert.strictEqual(s.score, 0);
  assert.strictEqual(s.left, G.ROUND);
  assert.strictEqual(s.over, false);
  assert.ok(Math.abs(s.player.x - 230) < 1);
});

check('出鱼：位置在两侧外面，方向朝里', () => {
  const s = G.create(460, 560);
  const f1 = G.spawnFish(s);
  assert.ok(f1.x < 0 || f1.x > s.w, 'x 应在画面外，实际 ' + f1.x);
  assert.strictEqual(f1.x < 0, f1.vx > 0, '从哪边进就往里游');
  const f2 = G.spawnFish(s);
  assert.ok(f2.x < 0 || f2.x > s.w);
  assert.strictEqual(f2.x < 0, f2.vx > 0);
  assert.ok(f2.baseY > 0 && f2.baseY < s.h, 'y 应在画面里');
  assert.strictEqual(s.fish.length, 2);
});

check('吃到小鱼：+1 分、鱼消失、身体变大', () => {
  const s = G.create(460, 560);
  const f = G.spawnFish(s);
  f.big = false;            // 固定成普通小鱼，不然随机出大鱼会 +2
  f.r = 8;
  f.x = s.player.x;
  f.baseY = s.player.y;
  f.phase = -s.t * 2.2;
  const r0 = s.player.r;
  G.step(s, 0.016, { x: s.player.x, y: s.player.y });
  assert.strictEqual(s.score, 1);
  assert.strictEqual(s.fish.length, 0);
  assert.ok(s.player.r > r0, '吃一条应该变大一点');
});

check('吃到稀有的大鱼：+2 分', () => {
  const s = G.create(460, 560);
  const f = G.spawnFish(s);
  f.big = true;
  f.r = 12;
  f.x = s.player.x;
  f.baseY = s.player.y;
  f.phase = -s.t * 2.2;
  G.step(s, 0.016, { x: s.player.x, y: s.player.y });
  assert.strictEqual(s.score, 2);
});

check('体型不够时撞大黑鱼：-2 分、有无敌时间、不连扣', () => {
  const s = G.create(460, 560);
  s.score = 6;
  const hz = G.spawnHazard(s);
  hz.r = 32;                 // 固定成比玩家(24)大的黑鱼
  hz.x = s.player.x;
  hz.baseY = s.player.y;
  hz.phase = -s.t * 1.6;
  G.step(s, 0.016, null);
  assert.strictEqual(s.score, 4);
  assert.strictEqual(s.hits, 1);
  assert.ok(s.invuln > 1, '应该进入无敌时间');
  G.step(s, 0.016, null);
  assert.strictEqual(s.score, 4, '无敌期间不能再扣');
});

check('长大后体型压过黑鱼：反过来吃掉 +5，不扣分', () => {
  const s = G.create(460, 560);
  s.score = 30;
  s.player.r = G.BASE_R + G.MAX_EXTRA_R;   // 已经长满
  const hz = G.spawnHazard(s);
  hz.r = 30;                                // 黑鱼比她小
  hz.x = s.player.x;
  hz.baseY = s.player.y;
  hz.phase = -s.t * 1.6;
  G.step(s, 0.016, null);
  assert.strictEqual(s.score, 35, '吃掉黑鱼应该 +5');
  assert.strictEqual(s.hazards.length, 0, '黑鱼应该消失');
  assert.strictEqual(s.hits, 0, '不该算挨撞');
});

check('分数不会扣成负数', () => {
  const s = G.create(460, 560);
  s.score = 1;
  const hz = G.spawnHazard(s);
  hz.x = s.player.x;
  hz.baseY = s.player.y;
  hz.phase = -s.t * 1.6;
  G.step(s, 0.016, null);
  assert.strictEqual(s.score, 0);
});

check('游出画面的鱼会被清掉', () => {
  const s = G.create(460, 560);
  const f = G.spawnFish(s);
  f.x = s.w + 100;
  f.vx = 60;
  G.step(s, 0.016, null);
  assert.ok(s.fish.indexOf(f) < 0);
});

check('玩家跟着鼠标跑，但不是瞬移', () => {
  const s = G.create(460, 560);
  const x0 = s.player.x;
  G.step(s, 0.05, { x: 440, y: s.player.y });
  const d1 = s.player.x - x0;
  assert.ok(d1 > 0 && d1 <= G.SPEED * 0.05 + 0.01, '一步最多走 ' + G.SPEED * 0.05 + '，实际 ' + d1);
});

check('玩家不会游出画面', () => {
  const s = G.create(460, 560);
  run(s, 1.0, { x: 2000, y: -2000 });
  assert.ok(s.player.x <= s.w && s.player.y >= 0);
  assert.ok(s.player.x >= 0 && s.player.y <= s.h);
});

check('身体变大封顶', () => {
  const s = G.create(460, 560);
  s.score = 400;
  s.player.r = G.BASE_R;
  G.eaten(s, G.spawnFish(s));
  assert.strictEqual(s.player.r, G.BASE_R + G.MAX_EXTRA_R);
});

check('时间到：over=true，剩余 0', () => {
  const s = G.create(460, 560);
  run(s, 40, null);
  assert.strictEqual(s.over, true);
  assert.strictEqual(s.left, 0);
});

check('结束之后不再计分', () => {
  const s = G.create(460, 560);
  s.over = true;
  s.score = 5;
  const f = G.spawnFish(s); s.fish = [f];
  f.x = s.player.x; f.y = s.player.y;
  G.step(s, 0.05, null);
  assert.strictEqual(s.score, 5);
});

console.log('');
console.log('---- ' + pass + ' passed, ' + fails.length + ' failed ----');
process.exit(fails.length ? 1 : 0);

