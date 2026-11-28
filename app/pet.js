(() => {
  const bubble = document.getElementById('bubble');
  const skinPet = document.getElementById('pet');
  const fallback = document.getElementById('petFallback');
  const shell = document.getElementById('shell');
  const askWrap = document.getElementById('askWrap');
  const askInput = document.getElementById('askInput');
  const askSend = document.getElementById('askSend');
  const askClose = document.getElementById('askClose');
  const pupilL = document.getElementById('pupilL');
  const pupilR = document.getElementById('pupilR');
  const spoutEl = document.getElementById('spout');
  const fx = document.getElementById('fx');
  const actEl = document.getElementById('activity');
  const actIcon = document.getElementById('actIcon');
  const actLabel = document.getElementById('actLabel');
  const actBarFill = document.getElementById('actBarFill');

  // 当前生效的那一个（皮肤版或回退版），hop / shake 作用在它身上
  let active = skinPet;
  // 瞳孔可动范围（CSS px），由素材实测的眼眶余量算出来，x/y 分开
  let limX = 2.5, limY = 2.5;
  let skinReady = false;

  // preload 万一没注入，不能让整个脚本挂掉——挂在顶层就变成"既不成功也不回退"的哑状态
  const api = window.api || null;
  function on(evt, fn) {
    if (api && typeof api[evt] === 'function') api[evt](fn);
    else console.warn('[api] missing:', evt);
  }
  function call(evt, ...args) {
    if (!api || typeof api[evt] !== 'function') return undefined;
    try { return api[evt](...args); } catch (e) { console.warn('[api] call failed:', evt, e.message); }
    return undefined;
  }

  /* ---------- 点击穿透：空白处不该挡住下面的窗口 ---------- */

  // 窗口是 260x330 的透明矩形，她只占底部 200x230。不穿透的话，
  // 鲸鱼头顶那一大片透明区会把桌面图标的点击全吃掉。
  const stage = document.querySelector('.stage');
  let passthrough = false;   // 当前是否处于穿透态
  let ctEnabled = true;      // 用户是否开着「点击穿透」
  let quietMode = false;     // 安静模式：不主动说话、不做装饰性小动作

  // 鼠标是否落在她身上。输入条开着时，它本身也算实体。
  function onPet(x, y) {
    if (askWrap.classList.contains('show')) {
      const a = askWrap.getBoundingClientRect();
      if (x >= a.left && x <= a.right && y >= a.top && y <= a.bottom) return true;
    }
    if (!stage) return false;
    const r = stage.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return false;
    // 鲸鱼是圆的，包围盒四角是透明像素；内缩一成再判，别在角上截走点击
    const ix = r.width * 0.1, iy = r.height * 0.1;
    return x >= r.left + ix && x <= r.right - ix && y >= r.top + iy && y <= r.bottom - iy;
  }

  function wantPass(next) {
    const want = ctEnabled ? !!next : false;
    if (want === passthrough) return;
    passthrough = want;
    call('petPassthrough', want);
  }

  // 安静模式下停掉"自己找话"和"自己动"；摸她喂她这类用户触发的反馈照常给，
  // 否则安静模式会像"桌宠坏了"
  function applyDndState(st) {
    if (!st) return;
    ctEnabled = st.clickThrough !== false;
    quietMode = !!st.quiet;
    if (!ctEnabled) wantPass(false);
  }

  // 托盘或面板改了这两项，主进程发 state:changed，重拉一次 settings 就够了
  function reloadDnd() {
    if (!api || typeof api.getState !== 'function') return;
    api.getState()
      .then((s) => { if (s && s.settings) applyDndState(s.settings); })
      .catch(() => { /* 测试环境没有处理器 */ });
  }
  on('onStateChanged', reloadDnd);
  reloadDnd();

  // 名字由主进程推过来（设置里可改），台词里用 {name} 占位
  let selfName = '大肥鲸';

  const LINES = [
    '喝水。',
    '我是{name}。',
    '坐直点。',
    '眼睛离屏远点。',
    '别刷了，干活。',
    '我盯着你呢。',
    '{name}盯着你呢。',
    '肩膀松一下。',
    '闹钟我记着。',
    '结尾再砍一句。',
    '这段能火。',
    '起来走两步。',
    '该休息了。',
    '今天写了几条？'
  ];

  let sayTimer = null;
  let typingTimer = null;
  let lastLine = -1;
  let busy = false;
  let asking = false;
  // 对话回复要存活久一点，这期间状态机的台词不许抢气泡
  let sayLockUntil = 0;

  function clearBubbleTimers() {
    clearTimeout(sayTimer);
    clearInterval(typingTimer);
    typingTimer = null;
  }

  function say(text, ms, force) {
    if (!text) return;
    if (!force && Date.now() < sayLockUntil) return;
    clearBubbleTimers();
    bubble.textContent = text;
    bubble.classList.add('show');
    sayTimer = setTimeout(() => bubble.classList.remove('show'), ms || 3200);
  }

  // 打字机：回复长的时候别一下子糊一脸，也给"她在想怎么说"一点时间
  function typeOut(text, ms) {
    clearBubbleTimers();
    bubble.textContent = '';
    bubble.classList.add('show');
    let i = 0;
    const step = Math.max(18, Math.min(55, Math.round((ms || 4000) / Math.max(1, text.length))));
    typingTimer = setInterval(() => {
      i += 1;
      bubble.textContent = text.slice(0, i);
      if (i >= text.length) {
        clearInterval(typingTimer);
        typingTimer = null;
        sayTimer = setTimeout(() => bubble.classList.remove('show'), 4000);
      }
    }, step);
  }

  const OFFLINE_LINES = [
    '连不上 WorkBuddy，等会儿再问我。',
    '那边没回话，我先自己待着。',
    '信号没了，回头再说。'
  ];

  function offlineLine(reason) {
    if (reason === 'DISABLED') return '还没接 WorkBuddy，托盘里打个勾。';
    if (reason === 'COOLDOWN') return '刚连着失败三次，十分钟后再问。';
    if (reason === 'EMPTY') return '你想说啥？';
    if (reason === 'NO_ASK_ROUTE') return '那边服务在，但没配模型，去插件里填 ask。';
    if (reason === 'TASK_UNSUPPORTED') return '那边还不会接活，只能先聊两句。';
    if (reason && reason.indexOf('TASK_') === 0) return '活派出去了，但那边没接住，等会儿再试。';
    return OFFLINE_LINES[Math.floor(Math.random() * OFFLINE_LINES.length)];
  }

  let askIdleTimer = null;

  function openAsk() {
    if (!api || typeof api.petAsk !== 'function') { call('openPanel'); return; }
    if (asking) return;
    bubble.classList.remove('show');
    askWrap.classList.add('show');
    document.body.classList.add('ask-open');
    setTimeout(() => { try { askInput.focus(); } catch (e) { /* 窗口未激活 */ } }, 30);
    resetAskIdle();
  }

  function closeAsk() {
    askWrap.classList.remove('show');
    document.body.classList.remove('ask-open');
    askInput.value = '';
    clearTimeout(askIdleTimer);
    askIdleTimer = null;
    try { askInput.blur(); } catch (e) { /* 忽略 */ }
  }

  // 没人动 20 秒就自己收起，免得一直挂着挡视线
  function resetAskIdle() {
    clearTimeout(askIdleTimer);
    askIdleTimer = setTimeout(() => {
      if (askWrap.classList.contains('show')) closeAsk();
    }, 20000);
  }

  async function submitAsk() {
    const text = askInput.value.trim();
    if (!text || asking) return;
    asking = true;
    closeAsk();

    // 先把气泡占住：主进程会推 thinking（不带台词），不能让"…"被别的台词顶掉
    say('…', 60000, true);
    let r = null;
    try { r = await api.petAsk(text); } catch (e) { r = { ok: false, offline: true, reason: 'IPC' }; }

    if (r && r.task) {
      // 派活：接单回执，跑完由主进程再推一句（pet:say，force 穿透对话锁）
      say(r.ack || '接了，跑完叫你。', 4800, true);
      sayLockUntil = Date.now() + 2000;
    } else if (r && r.ok && r.reply) {
      // 气泡里放太长会顶到鱼头上，截到 180 字；完整回复留在 r 里也没人用
      const shown = r.reply.length > 180 ? r.reply.slice(0, 180) + '…' : r.reply;
      const dur = Math.min(9000, 1200 + shown.length * 55);
      typeOut(shown, dur);
      sayLockUntil = Date.now() + dur + 2600;
    } else {
      say(offlineLine(r && r.reason), 4600, true);
      console.warn('[chat] offline:', r && r.reason);
    }
    asking = false;
  }

  function hop() {
    active.classList.remove('hop');
    void active.offsetWidth;
    active.classList.add('hop');
    setTimeout(() => active.classList.remove('hop'), 460);
  }

  // 主动蹭一下：左右晃两下，比 hop 更像"游过来看你"
  function nudge() {
    active.classList.remove('nudge');
    void active.offsetWidth;
    active.classList.add('nudge');
    wagTail();
    bubbles(2);
    setTimeout(() => active.classList.remove('nudge'), 950);
  }

  function randomLine() {
    let i = Math.floor(Math.random() * LINES.length);
    if (i === lastLine) i = (i + 1) % LINES.length;
    lastLine = i;
    return LINES[i].replace(/\{name\}/g, selfName);
  }

  /* ---------- 状态映射（判定在主进程 petState.js，这里只管画） ---------- */

  const STATE_CLASSES = [
    'st-idle', 'st-sleepy', 'st-attention', 'st-annoyed',
    'st-happy', 'st-thinking', 'st-working', 'st-error'
  ];

  // 活动徽标：字形只用单色符号，别在桌面上闪一串 emoji
  const ACTIVITY_VIS = {
    code:   { glyph: '{}' },
    build:  { glyph: '⚙' },
    test:   { glyph: '✓' },
    search: { glyph: '⌕' },
    wait:   { glyph: '⋯' },
    chat:   { glyph: '…' },
    focus:  { glyph: '◎' },
    done:   { glyph: '✦' },
    custom: { glyph: '·' }
  };
  const SOURCE_TEXT = { workbuddy: 'WorkBuddy', task: '任务', plugin: '插件', local: '本地' };
  let lastActKey = '';

  function renderActivity(a) {
    if (!actEl) return;
    if (!a || !a.label || a.kind === 'idle') {
      actEl.classList.remove('show');
      actEl.classList.remove('has-progress');
      actEl.removeAttribute('data-kind');
      if (actBarFill) actBarFill.style.width = '0%';
      lastActKey = '';
      return;
    }
    const vis = ACTIVITY_VIS[a.kind] || ACTIVITY_VIS.custom;
    const key = a.kind + '|' + a.label;
    // 同一个活动轮询刷新时不要反复触发入场动画
    if (key !== lastActKey) {
      actIcon.textContent = vis.glyph;
      actLabel.textContent = a.label;
      actEl.dataset.kind = a.kind;
      actEl.classList.add('show');
      lastActKey = key;
    }
    const hasProgress = a.progress != null && Number.isFinite(Number(a.progress));
    actEl.classList.toggle('has-progress', hasProgress);
    if (actBarFill) {
      actBarFill.style.width = hasProgress ? Math.max(0, Math.min(100, Number(a.progress))) + '%' : '0%';
    }
    const src = SOURCE_TEXT[a.source] || a.source || '';
    const extra = [];
    if (src) extra.push(src);
    if (a.progress != null) extra.push(a.progress + '%');
    actEl.title = a.label + (extra.length ? '\n' + extra.join(' · ') : '');
  }

  function applyState(s) {
    if (!s || !shell) return;
    const name = STATE_CLASSES.indexOf('st-' + s.state) >= 0 ? s.state : 'idle';
    const prev = document.body.dataset.state || '';
    // 状态没变时不要 remove/add 一遍类名：那会把 CSS 动画从头播一次，
    // 活动徽标每 30 秒续期一次就会变成"每 30 秒抖一下"
    if (name !== prev) {
      STATE_CLASSES.forEach((c) => shell.classList.remove(c));
      shell.classList.add('st-' + name);
      document.body.dataset.state = name;
      // 高兴起来的时候喷一口水，跟 cheer 动作错开半拍；嘴边再吐几个泡泡
      if (name === 'happy' && prev !== 'happy') {
        setTimeout(spout, 160);
        setTimeout(() => bubbles(3), 300);
      }
    }
    renderActivity(s.activity);
    // 台词由状态机给，避免"点什么都是同一句"；对话回复优先，锁住期间不让位
    if (s.line) say(s.line, 3600);
  }

  // 点击位置决定她怎么理解这一下：摸头、戳肚子、拽尾巴
  function zoneOf(e) {
    if (!shell) return 'body';
    const r = shell.getBoundingClientRect();
    const ratio = r.height ? (e.clientY - r.top) / r.height : 0.5;
    if (ratio < 0.42) return 'head';
    if (ratio < 0.82) return 'body';
    return 'tail';
  }

  /* ---------- 皮肤初始化 ---------- */

  const SKIN_FILES = [
    'assets/skin/tail.png',
    'assets/skin/body.png',
    'assets/skin/eye-white-l.png',
    'assets/skin/eye-white-r.png',
    'assets/skin/pupil-l.png',
    'assets/skin/pupil-r.png'
  ];

  function probeImage(src) {
    return new Promise((resolve) => {
      const img = new Image();
      img.onload = () => resolve(true);
      img.onerror = () => resolve(false);
      img.src = src;
    });
  }

  function useFallback(reason) {
    skinPet.style.display = 'none';
    fallback.style.display = 'block';
    active = fallback;
    skinReady = false;
    document.title = 'skin:fallback ' + reason;
    console.warn('[skin] fallback:', reason);
  }

  // 兜底：脚本里任何未捕获异常都退回 SVG，绝不留一个空白桌宠
  window.addEventListener('error', (e) => {
    if (!skinReady) useFallback('js-error:' + (e.message || 'unknown'));
  });

  async function initSkin() {
    try {
      let m = null;
      let apiType = typeof window.api;
      if (!api) return useFallback('api-missing');
      try {
        m = await api.skinMetrics();
      } catch (e) {
        m = { ok: false, reason: 'metrics-error:' + (e && e.message ? e.message : e) };
      }

      const loaded = await Promise.all(SKIN_FILES.map(probeImage));
      const okCount = loaded.filter(Boolean).length;
      if (!m || !m.ok) return useFallback((m ? m.reason : 'null') + '|api=' + apiType + '|img=' + okCount);
      if (okCount !== SKIN_FILES.length) return useFallback('img=' + okCount + '/' + SKIN_FILES.length);

    const o = m.origins;
    const set = (id, val) => {
      const el = document.getElementById(id);
      if (el) el.style.transformOrigin = val;
    };
    set('tail', o.tail);
    // 眨眼压的是 wrapper（眼白+瞳孔一起），所以轴心写在 wrapper 上
    set('eyeWrapL', o.eyeL);
    set('eyeWrapR', o.eyeR);
    set('whole', o.whole);

    // 瞳孔行程按实测眼眶余量，x/y 分开；比原来单一 eyeMax 稳，不会横向跑出眼眶
    if (m.limits) {
      limX = m.limits.x;
      limY = m.limits.y;
    }

    fallback.style.display = 'none';
    skinPet.style.display = 'block';
    active = skinPet;
    skinReady = true;
    // 成功标记留在 title 上：测试脚本和人工排查都靠它判状态，不再靠猜
    document.title = 'skin:ok lim=' + limX.toFixed(2) + '/' + limY.toFixed(2);
    } catch (e) {
      useFallback('exception:' + (e && e.message ? e.message : e));
    }
  }

  /* ---------- 微动作（只动身体，不说话） ---------- */

  function micro(kind) {
    if (!active) return;
    const cls = 'micro-' + kind;
    active.classList.remove(cls);
    void active.offsetWidth;
    active.classList.add(cls);
    setTimeout(() => { if (active) active.classList.remove(cls); }, 820);
  }

  // 喷水：高兴／被摸头时来一下，3.5 秒内不连喷（喷多了像漏水）
  let lastSpoutAt = 0;
  function spout() {
    if (!skinReady || !spoutEl || quietMode) return;
    const now = Date.now();
    if (now - lastSpoutAt < 3500) return;
    lastSpoutAt = now;
    spoutEl.classList.remove('spout-on');
    void spoutEl.offsetWidth;
    spoutEl.classList.add('spout-on');
    setTimeout(() => { if (spoutEl) spoutEl.classList.remove('spout-on'); }, 1600);
  }

  // 爱心：投喂 / 摸到关口时冒几颗，纯装饰，不占地、不吃事件
  function hearts(n) {
    if (!fx) return;
    const count = n || 6;
    // __fxHold 只在截图测试里打开：粒子不自动消失，方便定格看位置
    const hold = !!window.__fxHold;
    for (let i = 0; i < count; i++) {
      const h = document.createElement('span');
      h.className = 'heart';
      h.textContent = '♥';
      h.style.setProperty('--dx', (Math.random() * 80 - 40).toFixed(0) + 'px');
      h.style.fontSize = (12 + Math.random() * 7).toFixed(0) + 'px';
      h.style.animationDelay = (i * 0.08).toFixed(2) + 's';
      fx.appendChild(h);
      if (!hold) setTimeout(() => { if (h.parentNode) h.parentNode.removeChild(h); }, 1700 + i * 80);
    }
  }

  // 吐泡泡：从嘴边冒几颗，慢慢往上飘。纯装饰，不吃事件
  function bubbles(n) {
    if (!fx) return;
    const count = n || 4;
    const hold = !!window.__fxHold;
    for (let i = 0; i < count; i++) {
      const b = document.createElement('span');
      b.className = 'bubbleDot';
      const size = 7 + Math.random() * 5;
      b.style.setProperty('--x', (46 + Math.random() * 8).toFixed(1) + '%');
      b.style.setProperty('--y', (36 + Math.random() * 6).toFixed(1) + '%');
      b.style.setProperty('--s', size.toFixed(1) + 'px');
      b.style.setProperty('--dx', (Math.random() * 22 - 11).toFixed(0) + 'px');
      b.style.setProperty('--rise', (-55 - Math.random() * 40).toFixed(0) + 'px');
      b.style.setProperty('--dur', (1.4 + Math.random() * 0.7).toFixed(2) + 's');
      b.style.animationDelay = (i * 0.06).toFixed(2) + 's';
      fx.appendChild(b);
      if (!hold) setTimeout(() => { if (b.parentNode) b.parentNode.removeChild(b); }, 2400 + i * 90);
    }
  }

  // 尾巴拍一下水：贴着尾鳍的位置冒一圈水纹
  function ripples(n) {
    if (!fx) return;
    const count = n || 1;
    for (let i = 0; i < count; i++) {
      const r = document.createElement('span');
      r.className = 'ripple';
      r.style.setProperty('--x', (76 + Math.random() * 10).toFixed(1) + '%');
      r.style.setProperty('--y', (10 + Math.random() * 10).toFixed(1) + '%');
      r.style.animationDelay = (i * 0.08).toFixed(2) + 's';
      fx.appendChild(r);
      setTimeout(() => { if (r.parentNode) r.parentNode.removeChild(r); }, 1000 + i * 80);
    }
  }

  // 尾鳍快速摆三下：鼠标凑近、戳尾巴、游一下都走这里
  let tailWagUntil = 0;
  function wagTail(withRipple) {
    if (Date.now() < tailWagUntil) return;
    tailWagUntil = Date.now() + 900;
    const tail = skinReady ? document.getElementById('tail') : document.querySelector('#petFallback .tail');
    if (tail) {
      tail.classList.remove('tail-wag');
      void tail.offsetWidth;
      tail.classList.add('tail-wag');
      setTimeout(() => { if (tail) tail.classList.remove('tail-wag'); }, 1700);
    }
    if (withRipple) ripples(2);
  }

  // 投喂：一只小虾干从上面掉到嘴边，落地冒泡泡 + 爱心
  function fishFood() {
    if (!fx) return;
    const f = document.createElement('span');
    f.className = 'fishFood';
    f.textContent = '🍤';
    fx.appendChild(f);
    setTimeout(() => {
      if (!window.__fxHold && f.parentNode) f.parentNode.removeChild(f);
      micro('squash');
      bubbles(6);
      wagTail();
      hearts(3);
    }, 820);
  }

  /* ---------- 视线跟随 ---------- */

  let nearSince = 0;       // 光标什么时候开始停在她附近
  let lastPeekAt = 0;      // 上一次"抬头看你"的时间
  let lastNearWagAt = 0;   // 上一次因为凑近而摆尾的时间，别一直抖

  on('onCursor', (p) => {
    if (!skinReady) return;
    const d = Math.hypot(p.x, p.y) || 1;

    // 离得近才盯着，走远了视线慢慢回正 —— 像在看别处发呆，比一直斜着自然
    let k = Math.min(1, d / 280);
    if (d > 360) k *= Math.max(0, (520 - d) / 160);

    const dx = (p.x / d) * limX * k;
    const dy = (p.y / d) * limY * k;
    pupilL.style.transform = `translate(${dx}px, ${dy}px)`;
    pupilR.style.transform = `translate(${dx}px, ${dy}px)`;

    const now = Date.now();
    const near = d < 150;
    if (!near) { nearSince = 0; return; }

    if (!nearSince) {
      nearSince = now;
      // 刚凑过来：抬头看一眼，别每次都看（6 秒冷却）
      if (now - lastPeekAt > 6000 && !dragging) {
        lastPeekAt = now;
        micro('peek');
      }
      if (now - lastNearWagAt > 5000 && !dragging) {
        lastNearWagAt = now;
        wagTail();
      }
    } else if (now - nearSince > 1800 && now - lastPeekAt > 20000 && !dragging) {
      // 停在她身上发呆：过一会儿再好奇一次，20 秒冷却
      lastPeekAt = now;
      micro('peek');
    }
  });

  /* ---------- 拖拽与点击 ---------- */

  let downX = 0, downY = 0, moved = false, dragging = false;

  // 穿透的判定跟着鼠标走：她身上吃事件，别处一律让给下面的窗口。
  // 拖拽中必须保持非穿透 —— 一旦穿透，mouseup 收不到，dragState 清不掉，
  // 主循环就会一直拿光标位置拖着她跑。
  document.addEventListener('mousemove', (e) => {
    if (dragging) { wantPass(false); return; }
    wantPass(!onPet(e.clientX, e.clientY));
  });

  // 切窗口/被抢焦点时兜一下：不然 mouseup 收不到，dragState 清不掉
  window.addEventListener('blur', () => {
    if (!dragging) return;
    dragging = false;
    document.body.classList.remove('dragging');
    call('dragEnd');
  });

  // 松手后光标可能已经不在她身上，重新判一次
  document.addEventListener('mouseup', (e) => {
    if (e.button !== 0) return;
    wantPass(!onPet(e.clientX, e.clientY));
  });

  document.addEventListener('mousedown', (e) => {
    if (e.button !== 0) return;
    if (e.target && e.target.closest && e.target.closest('#askWrap')) return;
    // 点在输入条外面就先把输入条收起来，不耽误接着摸鱼
    if (askWrap.classList.contains('show')) closeAsk();
    downX = e.clientX;
    downY = e.clientY;
    moved = false;
    dragging = true;
    // 拖动期间关掉装饰动画，手感更跟手
    document.body.classList.add('dragging');
    call('dragStart');
  });

  // 只有按下去之后才判"拖了"：光标恰好停在鱼身上造成的 mousemove 不能算拖动
  document.addEventListener('mousemove', (e) => {
    if (!dragging) return;
    if (Math.abs(e.clientX - downX) > 4 || Math.abs(e.clientY - downY) > 4) moved = true;
  });

  document.addEventListener('mouseup', (e) => {
    if (e.button !== 0) return;
    if (e.target && e.target.closest && e.target.closest('#askWrap')) return;
    const wasDragging = dragging;
    dragging = false;
    document.body.classList.remove('dragging');
    if (!wasDragging) return;   // 在面板/输入条上松手，不算点鱼
    call('dragEnd');
    if (!moved) {
      hop();
      // 摸哪儿反应不一样：头→抬头，肚子→弹一下，尾巴→摆尾
      const zone = zoneOf(e);
      micro(zone === 'head' ? 'peek' : (zone === 'tail' ? 'flick' : 'squash'));
      if (zone === 'head') { spout(); bubbles(2); }
      else if (zone === 'tail') { wagTail(true); bubbles(3); }
      else bubbles(4);
      // 立刻给基础反馈（不能等 IPC 往返），状态与台词交给状态机补
      if (api && typeof api.petEvent === 'function') call('petEvent', 'poke', { zone });
      else say(randomLine());
    } else {
      micro('squash');   // 放下的那一下有个落地的份量
      call('petEvent', 'fling');
    }
  });

  // 双击 = 跟她说句话；面板还在右键菜单和托盘里
  document.addEventListener('dblclick', (e) => {
    if (e.target && e.target.closest && e.target.closest('#askWrap')) return;
    if (moved) return;
    openAsk();
  });

  askSend.addEventListener('click', submitAsk);
  askClose.addEventListener('click', (e) => { e.preventDefault(); closeAsk(); });
  askInput.addEventListener('input', resetAskIdle);

  document.addEventListener('keydown', (e) => {
    if (!askWrap.classList.contains('show')) return;
    if (e.key === 'Enter') { e.preventDefault(); submitAsk(); }
    if (e.key === 'Escape') { e.preventDefault(); closeAsk(); }
  });

  document.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    call('petMenu');
  });

  /* ---------- 到点提醒 ---------- */

  on('onAlarm', () => {
    if (busy) return;
    busy = true;
    active.classList.add('shake');
    say('时间到了。', 8000, true);
    setTimeout(() => {
      active.classList.remove('shake');
      busy = false;
    }, 25000);
  });

  /* ---------- 空闲自言自语 ---------- */

  setInterval(() => {
    if (asking) return;
    if (quietMode) return;
    if (bubble.classList.contains('show')) return;
    if (Date.now() < sayLockUntil) return;
    if (Math.random() < 0.22) say(randomLine(), 2600);
  }, 45000);

  /* ---------- 闲着时的微动作：不用说话也不像一张静止的图 ---------- */

  setInterval(() => {
    if (dragging || asking || !active) return;
    if (quietMode) return;
    if (bubble.classList.contains('show')) return;
    const st = document.body.dataset.state || 'idle';
    if (st !== 'idle' && st !== 'sleepy' && st !== 'happy') return;
    if (Math.random() > 0.22) return;
    // 闲着发一会儿呆，偶尔自己喷口水 / 吐个泡泡
    if (!(st === 'sleepy') && Math.random() < 0.18) spout();
    if (st === 'idle' && Math.random() < 0.3) bubbles(1);
    const pool = st === 'sleepy' ? ['flick', 'flick', 'squash'] : ['peek', 'flick', 'squash'];
    micro(pool[Math.floor(Math.random() * pool.length)]);
  }, 8000);

  /* ---------- 接状态机 ---------- */

  on('onPetState', applyState);
  on('onAskOpen', openAsk);
  // 主动开口：只加一句话，不动状态；nudge 时配一个晃身动作
  on('onSay', (p) => {
    if (!p || !p.text) return;
    if (p.anim === 'nudge') nudge();
    say(p.text, p.ms || 4600, !!p.force);
    // 任务汇报这类"必须看到"的话，压住后面几秒的状态台词，别刚说完就被覆盖
    if (p.force) sayLockUntil = Math.max(sayLockUntil, Date.now() + (p.ms || 4600) + 500);
  });
  on('onFx', (p) => {
    if (!p) return;
    if (p.kind === 'feed') fishFood();
    else if (p.kind === 'eat') {
      micro('squash');
      bubbles(4);
      hearts(2);
    }
    else if (p.kind === 'hearts') hearts(p.count || 6);
    else if (p.kind === 'bubbles') bubbles(p.count || 3);
  });

  // 主进程在巡游时每 4 帧报一次方向和速度；这里只管把身体倾斜、尾巴摆快
  let lastSwimBubbleAt = 0;
  on('onSwim', (p) => {
    const on = !!(p && p.on);
    document.body.classList.toggle('swimming', on);
    if (!on) {
      document.body.style.setProperty('--swim-tilt', '0deg');
      return;
    }
    const tilt = Number(p.tilt) || 0;
    document.body.style.setProperty('--swim-tilt', tilt.toFixed(1) + 'deg');
    if (Date.now() - lastSwimBubbleAt > 2800) {
      lastSwimBubbleAt = Date.now();
      bubbles(1);
    }
  });

  on('onName', (p) => {
    if (!p || !p.name) return;
    selfName = p.name;
    if (askInput) askInput.placeholder = '跟' + selfName + '说点什么';
    document.title = selfName;
  });
  if (api && typeof api.petStateGet === 'function') {
    api.petStateGet().then(applyState).catch(() => { /* 测试环境没有处理器，忽略 */ });
  }

  /* ---------- 外观（皮肤 / 衣服） ---------- */

  const tailImg = document.getElementById('tail');

  function applyAppearance(a) {
    if (!a) return;
    const list = Array.isArray(a.skins) ? a.skins : [];
    const s = list.filter((x) => x.id === a.skin)[0] || list[0];
    if (s) {
      if (s.tail && tailImg) tailImg.src = s.tail;
      document.body.dataset.skin = s.id;
    }
    const o = a.outfit || 'none';
    document.body.dataset.outfit = o;
  }

  on('onAppearance', applyAppearance);
  if (api && typeof api.appearanceGet === 'function') {
    api.appearanceGet().then(applyAppearance).catch(() => { /* 测试环境没有处理器 */ });
  }

  initSkin();
})();
