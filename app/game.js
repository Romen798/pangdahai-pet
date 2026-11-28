/*
 * 大鱼吃小鱼 · 画面与循环
 * 逻辑在 fishGame.js，这里只画和收输入
 */
(function () {
  const api = window.api || null;
  const G = window.FishGame;

  const cv = document.getElementById('cv');
  const water = document.getElementById('water');
  const ctx = cv.getContext('2d');

  const elScore = document.getElementById('score');
  const elLeft = document.getElementById('left');
  const elTitle = document.getElementById('gameTitle');
  const elBest = document.getElementById('best');
  const startPanel = document.getElementById('startPanel');
  const overPanel = document.getElementById('overPanel');
  const finalScore = document.getElementById('finalScore');
  const finalBest = document.getElementById('finalBest');
  const finalHits = document.getElementById('finalHits');
  const overTitle = document.getElementById('overTitle');

  let state = null;
  let playing = false;
  let dpr = 1;
  let best = 0;
  const pointer = { x: 0, y: 0 };
  const bgBubbles = [];

  function call(name, arg) {
    if (api && typeof api[name] === 'function') {
      try { return api[name](arg); } catch (e) { /* 测试环境没有这个接口 */ }
    }
    return null;
  }

  function sizeCanvas() {
    dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = water.clientWidth || 460;
    const h = water.clientHeight || 560;
    cv.width = Math.round(w * dpr);
    cv.height = Math.round(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { w, h };
  }

  function newRound() {
    const { w, h } = sizeCanvas();
    state = G.create(w, h);
    window.__fishGame = state;   // 给截图测试看内部状态
    playing = true;
    startPanel.classList.add('hidden');
    overPanel.classList.add('hidden');
    pointer.x = w / 2;
    pointer.y = h / 2 + 40;
    elScore.textContent = '0';
    elLeft.textContent = String(G.ROUND);
    elLeft.classList.remove('low');
  }

  /* ---------------- 画：水、鱼、鲸 ---------------- */

  function drawWater(w, h) {
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, '#0d2b46');
    g.addColorStop(0.55, '#0a2036');
    g.addColorStop(1, '#061321');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);

    // 水面透下来的一团光，别用硬边光柱，像贴纸
    const rg = ctx.createRadialGradient(w * 0.5, -h * 0.15, 20, w * 0.5, h * 0.35, h * 0.95);
    rg.addColorStop(0, 'rgba(140,200,255,.13)');
    rg.addColorStop(0.55, 'rgba(120,180,255,.05)');
    rg.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = rg;
    ctx.fillRect(0, 0, w, h);

    // 背景小气泡
    if (!bgBubbles.length) {
      for (let i = 0; i < 16; i++) {
        bgBubbles.push({ x: Math.random() * 460, y: Math.random() * 560,
          r: 1 + Math.random() * 2.6, v: 8 + Math.random() * 16, a: 0.06 + Math.random() * 0.12 });
      }
    }
    ctx.save();
    for (const b of bgBubbles) {
      ctx.globalAlpha = b.a;
      ctx.fillStyle = '#cfe8ff';
      ctx.beginPath();
      ctx.arc(b.x, b.y, b.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  function moveBgBubbles(dt, h) {
    for (const b of bgBubbles) {
      b.y -= b.v * dt;
      if (b.y < -6) { b.y = h + 6; b.x = Math.random() * 460; }
    }
  }

  function drawFish(f) {
    const dir = f.vx >= 0 ? 1 : -1;
    const wob = Math.sin((state ? state.t : 0) * 6 + f.phase) * 2.4;
    ctx.save();
    ctx.translate(f.x, f.y + 0);
    ctx.scale(dir, 1);

    // 尾巴
    ctx.fillStyle = f.color;
    ctx.beginPath();
    ctx.moveTo(-f.r * 1.35, 0);
    ctx.lineTo(-f.r * 2.15, -f.r * 0.75 + wob);
    ctx.lineTo(-f.r * 2.15, f.r * 0.75 + wob);
    ctx.closePath();
    ctx.fill();

    // 身体
    ctx.beginPath();
    ctx.ellipse(0, 0, f.r * 1.55, f.r * 0.98, 0, 0, Math.PI * 2);
    ctx.fill();
    // 肚皮
    ctx.fillStyle = 'rgba(255,255,255,.5)';
    ctx.beginPath();
    ctx.ellipse(f.r * 0.15, f.r * 0.22, f.r * 0.95, f.r * 0.5, 0, 0, Math.PI * 2);
    ctx.fill();
    // 眼睛
    ctx.fillStyle = '#fff';
    ctx.beginPath();
    ctx.arc(f.r * 0.95, -f.r * 0.18, f.r * 0.28, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#212833';
    ctx.beginPath();
    ctx.arc(f.r * 1.0, -f.r * 0.18, f.r * 0.14, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();
  }

  function drawHazard(hz) {
    const dir = hz.vx >= 0 ? 1 : -1;
    ctx.save();
    ctx.translate(hz.x, hz.y);
    ctx.scale(dir, 1);

    // 宽度按体型画（大约 2.3r），和玩家 2.24r 同一比例：
    // 玩家靠目测身体大小就能判断谁吃谁，不需要额外标记
    ctx.fillStyle = '#3d4657';
    ctx.beginPath();
    ctx.moveTo(-hz.r * 1.0, 0);
    ctx.lineTo(-hz.r * 1.75, -hz.r * 0.72);
    ctx.lineTo(-hz.r * 1.75, hz.r * 0.72);
    ctx.closePath();
    ctx.fill();

    ctx.beginPath();
    ctx.ellipse(0, 0, hz.r * 1.15, hz.r * 0.82, 0, 0, Math.PI * 2);
    ctx.fill();
    // 背鳍
    ctx.beginPath();
    ctx.moveTo(-hz.r * 0.45, -hz.r * 0.72);
    ctx.lineTo(hz.r * 0.1, -hz.r * 1.2);
    ctx.lineTo(hz.r * 0.55, -hz.r * 0.7);
    ctx.closePath();
    ctx.fill();

    // 黑鱼统一长相：红瞳、凶眉、牙。不随"能不能吃"变样
    ctx.fillStyle = '#f6f8fb';
    ctx.beginPath();
    ctx.arc(hz.r * 0.52, -hz.r * 0.18, hz.r * 0.23, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#e2493b';
    ctx.beginPath();
    ctx.arc(hz.r * 0.56, -hz.r * 0.18, hz.r * 0.105, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#1c2230';
    ctx.lineWidth = Math.max(2, hz.r * 0.1);
    ctx.beginPath();
    ctx.moveTo(hz.r * 0.26, -hz.r * 0.5);
    ctx.lineTo(hz.r * 0.8, -hz.r * 0.38);
    ctx.stroke();
    ctx.fillStyle = '#1c2230';
    ctx.beginPath();
    ctx.moveTo(hz.r * 0.45, hz.r * 0.26);
    ctx.lineTo(hz.r * 0.66, hz.r * 0.26);
    ctx.lineTo(hz.r * 0.56, hz.r * 0.44);
    ctx.closePath();
    ctx.fill();

    ctx.restore();
  }

  function drawWhale(p, t, invuln, dir) {
    ctx.save();
    ctx.translate(p.x, p.y);
    if (invuln > 0) ctx.globalAlpha = 0.55 + 0.45 * Math.abs(Math.sin(t * 18));
    ctx.scale(dir, 1);
    ctx.rotate(Math.sin(t * 1.6) * 0.03);

    // 尾鳍
    ctx.fillStyle = '#2b5da6';
    ctx.beginPath();
    ctx.moveTo(-p.r * 0.95, p.r * 0.05);
    ctx.lineTo(-p.r * 1.7, -p.r * 0.5 + Math.sin(t * 5) * 3);
    ctx.lineTo(-p.r * 1.62, p.r * 0.55 + Math.sin(t * 5) * 3);
    ctx.closePath();
    ctx.fill();

    // 身体
    const g = ctx.createRadialGradient(-p.r * 0.3, -p.r * 0.35, p.r * 0.2, 0, 0, p.r * 1.25);
    g.addColorStop(0, '#6aa2f0');
    g.addColorStop(1, '#3169b8');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.ellipse(0, 0, p.r * 1.12, p.r * 0.92, 0, 0, Math.PI * 2);
    ctx.fill();

    // 肚皮（压低一点，别把眼睛包进白肚皮里，不然像闭眼）
    ctx.fillStyle = '#eef6ff';
    ctx.beginPath();
    ctx.ellipse(0, p.r * 0.4, p.r * 0.78, p.r * 0.36, 0, 0, Math.PI * 2);
    ctx.fill();

    // 胸鳍
    ctx.fillStyle = '#2b5da6';
    ctx.beginPath();
    ctx.ellipse(-p.r * 0.62, p.r * 0.28, p.r * 0.34, p.r * 0.16, -0.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(p.r * 0.62, p.r * 0.28, p.r * 0.34, p.r * 0.16, 0.5, 0, Math.PI * 2);
    ctx.fill();

    // 眼睛：瞳孔看向鼠标
    const ex = Math.max(-1, Math.min(1, (pointer.x - p.x) / 160));
    const ey = Math.max(-1, Math.min(1, (pointer.y - p.y) / 160));
    for (const side of [-1, 1]) {
      ctx.fillStyle = '#fffdf8';
      ctx.beginPath();
      ctx.arc(side * p.r * 0.34, -p.r * 0.2, p.r * 0.21, 0, Math.PI * 2);
      ctx.fill();
      // 眼白描一圈深色，不然贴在白肚皮上看不出眼睛
      ctx.strokeStyle = 'rgba(24,48,88,.55)';
      ctx.lineWidth = Math.max(1, p.r * 0.045);
      ctx.stroke();
      ctx.fillStyle = '#20262f';
      ctx.beginPath();
      ctx.arc(side * p.r * 0.34 + ex * p.r * 0.07, -p.r * 0.2 + ey * p.r * 0.06, p.r * 0.1, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,.9)';
      ctx.beginPath();
      ctx.arc(side * p.r * 0.34 + ex * p.r * 0.07 - p.r * 0.03, -p.r * 0.2 + ey * p.r * 0.06 - p.r * 0.03, p.r * 0.03, 0, Math.PI * 2);
      ctx.fill();
    }

    // 腮红 + 嘴
    ctx.fillStyle = 'rgba(232,116,106,.28)';
    ctx.beginPath();
    ctx.arc(-p.r * 0.62, p.r * 0.12, p.r * 0.11, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(p.r * 0.62, p.r * 0.12, p.r * 0.11, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#8a5a3c';
    ctx.lineWidth = Math.max(1.5, p.r * 0.06);
    ctx.beginPath();
    ctx.arc(0, p.r * 0.18, p.r * 0.22, 0.15 * Math.PI, 0.85 * Math.PI);
    ctx.stroke();

    ctx.restore();
  }

  function drawParts(parts) {
    for (const p of parts) {
      ctx.save();
      ctx.globalAlpha = Math.max(0, p.life / p.max) * 0.7;
      ctx.fillStyle = '#cfe8ff';
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  /* ---------------- 主循环 ---------------- */

  let lastTs = 0;
  let dir = 1;

  function frame(ts) {
    if (!state) { requestAnimationFrame(frame); return; }
    const dt = lastTs ? Math.min(0.05, (ts - lastTs) / 1000) : 0.016;
    lastTs = ts;

    const prevX = state.player.x;
    if (playing) G.step(state, dt, pointer);
    if (state.player.x < prevX - 0.5) dir = -1;
    else if (state.player.x > prevX + 0.5) dir = 1;

    moveBgBubbles(dt, state.h);

    const w = state.w, h = state.h;
    ctx.clearRect(0, 0, w, h);
    drawWater(w, h);

    // 撞了晃一下画面
    let ox = 0, oy = 0;
    if (state.shake > 0) {
      ox = (Math.random() - 0.5) * 8 * state.shake;
      oy = (Math.random() - 0.5) * 8 * state.shake;
    }
    ctx.save();
    ctx.translate(ox, oy);

    for (const hz of state.hazards) drawHazard(hz);
    for (const f of state.fish) drawFish(f);
    drawWhale(state.player, state.t, state.invuln, dir);
    drawParts(state.parts);

    ctx.restore();

    elScore.textContent = String(state.score);
    const sec = Math.ceil(state.left);
    elLeft.textContent = String(sec);
    elLeft.classList.toggle('low', sec <= 5);

    if (playing && state.over) finish();

    requestAnimationFrame(frame);
  }

  function finish() {
    playing = false;
    finalScore.textContent = String(state.score);
    finalHits.textContent = String(state.hits);
    overTitle.textContent = state.score >= 15 ? '吃得挺饱' : (state.score >= 8 ? '时间到' : '还没吃饱');
    overPanel.classList.remove('hidden');

    const ret = call('gameResult', { score: state.score, hits: state.hits });
    const done = (bestNow) => {
      best = Math.max(best, state.score, Number(bestNow) || 0);
      elBest.textContent = String(best);
      finalBest.textContent = String(best);
    };
    if (ret && typeof ret.then === 'function') ret.then((r) => done(r && r.best)).catch(() => done());
    else done(ret && ret.best);
  }

  /* ---------------- 输入 ---------------- */

  water.addEventListener('pointermove', (e) => {
    const r = water.getBoundingClientRect();
    pointer.x = e.clientX - r.left;
    pointer.y = e.clientY - r.top;
  });

  document.getElementById('startBtn').addEventListener('click', newRound);
  document.getElementById('againBtn').addEventListener('click', newRound);
  document.getElementById('closeBtn').addEventListener('click', () => { call('gameClose'); });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { e.preventDefault(); call('gameClose'); }
  });

  /* ---------------- 启动 ---------------- */

  elBest.textContent = String(best);
  sizeCanvas();
  state = G.create(cv.width / dpr || 460, cv.height / dpr || 560);
  window.__fishGame = state;
  requestAnimationFrame(frame);

  function applyName(name) {
    if (!name) return;
    elTitle.textContent = name + ' · 吃小鱼';
  }
  if (api && typeof api.onName === 'function') api.onName((p) => { if (p && p.name) applyName(p.name); });

  const info = call('gameInfo');
  const applyInfo = (r) => {
    if (!r) return;
    best = Number(r.best) || 0;
    elBest.textContent = String(best);
    if (r.name) applyName(r.name);
  };
  if (info && typeof info.then === 'function') info.then(applyInfo).catch(() => {});
  else applyInfo(info);
})();
