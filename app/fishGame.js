/*
 * 大鱼吃小鱼：纯逻辑，不碰 DOM，方便单测（dev\fish-test.js）
 * 渲染在 game.js，这里只管移动、碰撞、计分、倒计时
 */
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.FishGame = api;
})(typeof window !== 'undefined' ? window : null, function () {
  const ROUND = 30;          // 一局 30 秒
  const BASE_R = 24;         // 初始半径
  const MAX_EXTRA_R = 20;    // 吃到后来最多再长 20
  const SPEED = 300;         // 玩家跟手速度（px/s）
  const HIT_COOLDOWN = 1.4;  // 撞大黑鱼后的无敌时间

  function rand(a, b) { return a + Math.random() * (b - a); }

  function create(w, h) {
    const W = w || 460, H = h || 560;
    return {
      w: W, h: H,
      t: 0, left: ROUND, over: false,
      score: 0, hits: 0, eaten: 0,
      player: { x: W / 2, y: H / 2 + 20, r: BASE_R },
      fish: [], hazards: [], parts: [],
      spawnAt: 0.1, hazAt: 3.5, invuln: 0, shake: 0
    };
  }

  // 小鱼从左右两侧游进来，y 上下正弦摆一点，像在水里游
  function spawnFish(s) {
    const fromLeft = Math.random() < 0.5;
    const big = Math.random() < 0.22;
    const r = big ? rand(11, 15) : rand(6, 10);
    const baseY = rand(r + 18, s.h - r - 18);
    const f = {
      x: fromLeft ? -r - 12 : s.w + r + 12,
      y: baseY, baseY,
      vx: (fromLeft ? 1 : -1) * rand(big ? 55 : 90, big ? 85 : 150),
      r, big,
      phase: rand(0, Math.PI * 2),
      wob: rand(3, 9),
      color: big ? ['#f0a34e', '#e88a58', '#e9c25a'][Math.floor(Math.random() * 3)]
                                 : ['#ffd166', '#7bd6a8', '#ff9f7a', '#8fc9ff'][Math.floor(Math.random() * 4)]
    };
    s.fish.push(f);
    return f;
  }

  // 大黑鱼：比玩家还大时是危险，长过它就能反吃。偶尔来一条巨型，长得再大也别飘
  function spawnHazard(s) {
    const fromLeft = Math.random() < 0.5;
    const huge = Math.random() < 0.18;
    const r = huge ? rand(36, 46) : rand(26, 34);
    const baseY = rand(r + 24, s.h - r - 24);
    const hz = {
      x: fromLeft ? -r - 20 : s.w + r + 20,
      y: baseY, baseY,
      vx: (fromLeft ? 1 : -1) * rand(huge ? 28 : 45, huge ? 50 : 80),
      r, phase: rand(0, Math.PI * 2), wob: rand(4, 10)
    };
    s.hazards.push(hz);
    return hz;
  }

  function bubbles(s, x, y, n) {
    for (let i = 0; i < n; i++) {
      s.parts.push({
        x, y,
        vx: rand(-60, 60), vy: rand(-90, -30),
        r: rand(1.5, 3.5), life: rand(0.35, 0.8), max: 0.8
      });
    }
  }

  function eaten(s, f) {
    const i = s.fish.indexOf(f);
    if (i < 0) return false;
    s.fish.splice(i, 1);
    s.score += f.big ? 2 : 1;
    bubbles(s, f.x, f.y, f.big ? 7 : 4);
    s.player.r = BASE_R + Math.min(MAX_EXTRA_R, s.score * 0.55);
    return true;
  }

  function step(s, dt, ptr) {
    if (!s || s.over) return s;
    dt = Math.max(0, Math.min(0.05, dt || 0));
    s.t += dt;
    s.left = Math.max(0, s.left - dt);

    // 玩家：朝鼠标位置追，不瞬移
    if (ptr && Number.isFinite(ptr.x) && Number.isFinite(ptr.y)) {
      const dx = ptr.x - s.player.x, dy = ptr.y - s.player.y;
      const d = Math.hypot(dx, dy);
      if (d > 1) {
        const mv = Math.min(d, SPEED * dt);
        s.player.x += (dx / d) * mv;
        s.player.y += (dy / d) * mv;
      }
    }
    s.player.x = Math.max(s.player.r * 0.8, Math.min(s.w - s.player.r * 0.8, s.player.x));
    s.player.y = Math.max(s.player.r * 0.7, Math.min(s.h - s.player.r * 0.7, s.player.y));

    // 出鱼：越到后面越密
    s.spawnAt -= dt;
    while (s.spawnAt <= 0) {
      if (s.fish.length < 14) spawnFish(s);
      s.spawnAt += Math.max(0.3, 0.62 - s.t * 0.009);
    }

    // 大黑鱼：4 秒后才开始出现，之后间隔 2.2~4 秒
    s.hazAt -= dt;
    while (s.hazAt <= 0) {
      if (s.hazards.length < 4) spawnHazard(s);
      s.hazAt += rand(2.2, 4);
    }

    // 小鱼游动
    for (let i = s.fish.length - 1; i >= 0; i--) {
      const f = s.fish[i];
      f.x += f.vx * dt;
      f.y = f.baseY + Math.sin(s.t * 2.2 + f.phase) * f.wob;
      if (f.x < -f.r - 30 || f.x > s.w + f.r + 30) { s.fish.splice(i, 1); continue; }
      // 体型说话：她比鱼大就能吃，比鱼小就会被顶
      const touch = Math.hypot(f.x - s.player.x, f.y - s.player.y) < s.player.r * 0.95 + f.r;
      if (touch) {
        if (s.player.r >= f.r) eaten(s, f);
        else if (s.invuln <= 0) {
          s.score = Math.max(0, s.score - 1);
          s.hits++;
          s.invuln = HIT_COOLDOWN;
          s.shake = 0.3;
        }
      }
    }

    // 大黑鱼游动 + 碰撞：比她大才是危险，比她小就是一顿饭
    for (let i = s.hazards.length - 1; i >= 0; i--) {
      const hz = s.hazards[i];
      hz.x += hz.vx * dt;
      hz.y = hz.baseY + Math.sin(s.t * 1.6 + hz.phase) * hz.wob;
      if (hz.x < -hz.r - 40 || hz.x > s.w + hz.r + 40) { s.hazards.splice(i, 1); continue; }
      const touch = Math.hypot(hz.x - s.player.x, hz.y - s.player.y) < s.player.r * 0.8 + hz.r * 0.75;
      if (!touch) continue;

      if (s.player.r >= hz.r) {
        // 反杀：吃掉比她小的黑鱼，+5
        s.hazards.splice(i, 1);
        s.score += 5;
        s.eaten += 1;
        bubbles(s, hz.x, hz.y, 10);
        s.player.r = BASE_R + Math.min(MAX_EXTRA_R, s.score * 0.55);
      } else if (s.invuln <= 0) {
        s.score = Math.max(0, s.score - 2);
        s.hits++;
        s.invuln = HIT_COOLDOWN;
        s.shake = 0.35;
        bubbles(s, hz.x, hz.y, 8);
      }
    }

    if (s.invuln > 0) s.invuln = Math.max(0, s.invuln - dt);
    if (s.shake > 0) s.shake = Math.max(0, s.shake - dt);

    // 气泡粒子
    for (let i = s.parts.length - 1; i >= 0; i--) {
      const p = s.parts[i];
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 60 * dt;
      p.life -= dt;
      if (p.life <= 0) s.parts.splice(i, 1);
    }

    if (s.left <= 0) s.over = true;
    return s;
  }

  return { ROUND, BASE_R, MAX_EXTRA_R, SPEED, create, step, spawnFish, spawnHazard, eaten };
});
