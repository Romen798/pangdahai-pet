(() => {
  const $ = (id) => document.getElementById(id);
  const DAY = ['日', '一', '二', '三', '四', '五', '六'];
  const pad = (n) => String(n).padStart(2, '0');
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

  let state = { alarms: [], settings: {} };
  let editingId = null;
  let pickedDays = [0, 1, 2, 3, 4, 5, 6];
  let petSnap = null;

  /* ---------- 星期选择 ---------- */
  const daysBox = $('fDays');
  for (let i = 0; i < 7; i++) {
    const b = document.createElement('button');
    b.textContent = DAY[i];
    b.dataset.day = String(i);
    b.setAttribute('aria-pressed', 'false');
    b.addEventListener('click', () => {
      const d = Number(b.dataset.day);
      const idx = pickedDays.indexOf(d);
      if (idx >= 0) pickedDays.splice(idx, 1);
      else pickedDays.push(d);
      paintDays();
    });
    daysBox.appendChild(b);
  }

  function paintDays() {
    Array.from(daysBox.children).forEach((b) => {
      const on = pickedDays.indexOf(Number(b.dataset.day)) >= 0;
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
  }
  function setDays(arr) {
    pickedDays = arr.slice().sort((a, b) => a - b);
    paintDays();
  }

  document.querySelectorAll('.presets button').forEach((b) => {
    b.addEventListener('click', () => {
      const p = b.dataset.preset;
      if (p === 'once') setDays([]);
      else if (p === 'everyday') setDays([0, 1, 2, 3, 4, 5, 6]);
      else if (p === 'workday') setDays([1, 2, 3, 4, 5]);
      else if (p === 'weekend') setDays([0, 6]);
    });
  });

  /* ---------- 时间 ---------- */
  function nextTs(a, from) {
    const base = from.getTime();
    for (let i = 0; i < 8; i++) {
      const d = new Date(from.getFullYear(), from.getMonth(), from.getDate() + i, a.h, a.m, 0, 0);
      if (d.getTime() < base - 45000) continue;
      if (!a.days || a.days.length === 0 || a.days.indexOf(d.getDay()) >= 0) return d.getTime();
    }
    return null;
  }

  function repeatText(a) {
    if (!a.days || a.days.length === 0) return '单次';
    if (a.days.length === 7) return '每天';
    const s = a.days.slice().sort();
    const j = s.join();
    if (j === '1,2,3,4,5') return '工作日';
    if (j === '0,6') return '周末';
    return s.map((d) => '周' + DAY[d]).join(' ');
  }

  function gapText(ms) {
    if (ms < 0) return '已过期';
    const total = Math.round(ms / 60000);
    const d = Math.floor(total / 1440);
    const h = Math.floor((total % 1440) / 60);
    const m = total % 60;
    if (d > 0) return d + ' 天 ' + h + ' 小时后';
    if (h > 0) return h + ' 小时 ' + m + ' 分后';
    if (m > 0) return m + ' 分钟后';
    return '不到 1 分钟';
  }

  /* ---------- 渲染 ---------- */
  function render() {
    const list = $('list');
    list.innerHTML = '';

    const arr = state.alarms.slice().sort((x, y) => {
      if (x.on !== y.on) return x.on ? -1 : 1;
      return (x.h * 60 + x.m) - (y.h * 60 + y.m);
    });

    $('cnt').textContent = arr.length ? arr.length + ' 个' : '';

    if (arr.length === 0) {
      const e = document.createElement('div');
      e.className = 'empty';
      e.textContent = '还没有闹钟，上面新建一个';
      list.appendChild(e);
      return;
    }

    const now = new Date();
    arr.forEach((a) => {
      const row = document.createElement('div');
      row.className = 'row' + (a.on ? '' : ' off');

      const t = document.createElement('div');
      t.className = 't';
      t.textContent = pad(a.h) + ':' + pad(a.m);

      const info = document.createElement('div');
      info.className = 'info';
      const lb = document.createElement('div');
      lb.className = 'lb';
      lb.textContent = a.label || '闹钟';
      const sub = document.createElement('div');
      sub.className = 'sub';
      const ts = nextTs(a, now);
      let txt = repeatText(a);
      if (a.on && ts) txt += ' · ' + gapText(ts - now.getTime());
      if (a.snoozeTs) txt = '贪睡中';
      sub.textContent = txt;
      info.appendChild(lb);
      info.appendChild(sub);

      const sw = document.createElement('button');
      sw.className = 'sw';
      sw.setAttribute('aria-checked', a.on ? 'true' : 'false');
      sw.addEventListener('click', (ev) => {
        ev.stopPropagation();
        a.on = !a.on;
        a.lastFiredTs = null;
        if (!a.on) a.snoozeTs = null;
        persist();
        render();
      });

      const del = document.createElement('button');
      del.className = 'del';
      del.textContent = '×';
      del.addEventListener('click', (ev) => {
        ev.stopPropagation();
        if (!window.confirm('删掉这个闹钟？')) return;
        state.alarms = state.alarms.filter((x) => x.id !== a.id);
        persist();
        render();
      });

      row.appendChild(t);
      row.appendChild(info);
      row.appendChild(sw);
      row.appendChild(del);

      row.addEventListener('click', () => startEdit(a));
      list.appendChild(row);
    });
  }

  /* ---------- 表单 ---------- */
  function resetForm() {
    editingId = null;
    $('formTitle').textContent = '新建闹钟';
    $('btnSave').textContent = '添加闹钟';
    $('btnCancel').classList.add('hidden');
    $('fLabel').value = '';
    setDays([0, 1, 2, 3, 4, 5, 6]);
    const d = new Date(Date.now() + 5 * 60000);
    $('fTime').value = pad(d.getHours()) + ':' + pad(d.getMinutes());
  }

  function startEdit(a) {
    editingId = a.id;
    $('formTitle').textContent = '修改闹钟';
    $('btnSave').textContent = '保存修改';
    $('btnCancel').classList.remove('hidden');
    $('fTime').value = pad(a.h) + ':' + pad(a.m);
    $('fLabel').value = a.label || '';
    $('fSound').value = a.sound || 'chime';
    setDays(a.days || []);
    $('fTime').focus();
  }

  function persist() {
    window.api.setState({ alarms: state.alarms, settings: state.settings });
  }

  $('btnSave').addEventListener('click', () => {
    const v = $('fTime').value;
    if (!v) return;
    const parts = v.split(':');
    const h = Number(parts[0]);
    const m = Number(parts[1]);
    const label = $('fLabel').value.trim();
    const sound = $('fSound').value;

    if (editingId) {
      const a = state.alarms.find((x) => x.id === editingId);
      if (a) {
        a.h = h; a.m = m; a.label = label;
        a.days = pickedDays.slice().sort((x, y) => x - y);
        a.sound = sound; a.on = true;
        a.lastFiredTs = null; a.snoozeTs = null;
      }
    } else {
      state.alarms.push({
        id: uid(), h, m, label,
        days: pickedDays.slice().sort((x, y) => x - y),
        sound, on: true, lastFiredTs: null, snoozeTs: null
      });
    }
    persist();
    resetForm();
    render();
  });

  $('btnCancel').addEventListener('click', () => { resetForm(); });

  $('btnTrial').addEventListener('click', () => {
    try { window.SFX.preview($('fSound').value); } catch (e) {}
  });

  /* ---------- 外观 ---------- */
  function paintPetStats() {
  const el = $('petStats');
  if (!el) return;
  const p = state.pet;
  if (!p) { el.textContent = ''; return; }
  el.textContent = '今天：摸头 ' + (p.pokes || 0) + ' 次 · 鱼干 ' + (p.feeds || 0) + ' 条 · 最高 ' + (p.gameBest || 0) + ' 分';
}

function renderLook(a) {
    if (!a || !Array.isArray(a.skins)) return;
    const skinRow = $('skinRow');
    skinRow.textContent = '';
    a.skins.forEach((s) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'lookTile' + (a.skin === s.id ? ' on' : '');
      const img = document.createElement('img');
      img.src = s.preview;
      img.alt = s.name;
      const name = document.createElement('span');
      name.textContent = s.name;
      b.appendChild(img);
      b.appendChild(name);
      b.addEventListener('click', () => {
        window.api.appearanceSet({ skin: s.id });
        a.skin = s.id;
        renderLook(a);
      });
      skinRow.appendChild(b);
    });

    const outfitRow = $('outfitRow');
    outfitRow.textContent = '';
    (a.outfits || []).forEach((o) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'lookTile';
      b.disabled = !o.ready;
      const name = document.createElement('span');
      name.textContent = o.name;
      const tag = document.createElement('span');
      tag.className = 'tag';
      tag.textContent = o.ready ? '穿上' : '待上';
      b.appendChild(name);
      b.appendChild(tag);
      if (o.ready) b.addEventListener('click', () => window.api.appearanceSet({ outfit: o.id }));
      outfitRow.appendChild(b);
    });
  }

  function loadLook() {
    if (!window.api.appearanceGet) return;
    window.api.appearanceGet().then(renderLook).catch((e) => {
      console.warn('读取外观失败：' + e.message);
    });
  }
  if (window.api.onAppearance) window.api.onAppearance(renderLook);

  function paintGameBest(bestNow) {
    if (bestNow != null) {
      if (!state.pet) state.pet = {};
      state.pet.gameBest = Number(bestNow) || 0;
    }
    paintPetStats();
  }

  const gameBtn = $('gameBtn');
  if (gameBtn && window.api.gameOpen) {
    gameBtn.addEventListener('click', () => { window.api.gameOpen(); });
  }
  if (window.api.onGameBest) window.api.onGameBest((p) => { if (p && p.best != null) paintGameBest(p.best); });

  const nameInput = $('petName');
  const nameBtn = $('nameSave');

  function paintName() {
    if (!nameInput) return;
    if (document.activeElement === nameInput) return;   // 正在改的时候别被刷新覆盖
    const n = (state.settings && state.settings.petName) || '';
    if (n) nameInput.value = n;
  }

  function saveName() {
    if (!nameInput || !window.api.setName) return;
    window.api.setName(nameInput.value).then((r) => {
      if (r && r.name) {
        nameInput.value = r.name;
        if (state.settings) state.settings.petName = r.name;
      }
    }).catch(() => {});
  }

  if (nameBtn) nameBtn.addEventListener('click', saveName);
  if (nameInput) nameInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); saveName(); }
  });
  if (window.api.onName) window.api.onName((p) => {
    if (!p || !p.name || !nameInput) return;
    if (document.activeElement === nameInput) return;
    nameInput.value = p.name;
    if (state.settings) state.settings.petName = p.name;
  });

  const feedBtn = $('feedBtn');
  if (feedBtn && window.api.petFeed) {
    feedBtn.addEventListener('click', () => {
      window.api.petFeed().then((r) => {
        if (r && r.pet) { state.pet = r.pet; paintPetStats(); }
      });
    });
  }

  /* ---------- 设置 ---------- */
  function paintSettings() {
    $('swMute').setAttribute('aria-checked', state.settings.mute ? 'true' : 'false');
    $('swAuto').setAttribute('aria-checked', state.settings.autoStart ? 'true' : 'false');
    $('swQuiet').setAttribute('aria-checked', state.settings.quiet ? 'true' : 'false');
    if ($('swSwim')) {
      $('swSwim').setAttribute('aria-checked', state.settings.swim ? 'true' : 'false');
      if ($('swimHint')) $('swimHint').textContent = state.settings.swim
        ? '正在桌面上自己游；透明处仍可点穿。'
        : '关着时她待在你放的位置。';
    }
    if ($('swPond')) {
      $('swPond').setAttribute('aria-checked', state.settings.pond ? 'true' : 'false');
      if ($('pondHint')) {
        const eaten = (state.pet && state.pet.pondEaten) || 0;
        $('pondHint').textContent = state.settings.pond
          ? '小鱼群开着；今天吃掉 ' + eaten + ' 条。'
          : '小鱼群关着。';
      }
    }
    // 点击穿透默认是开的，只有明确关掉才显示成 off
    $('swClick').setAttribute('aria-checked', state.settings.clickThrough === false ? 'false' : 'true');
    const br = state.settings.bridge || {};
    $('wbHost').value = br.host || '192.168.1.8';
    $('wbPort').value = br.port || 7451;
  }

  function pushBridgeAddr() {
    const host = $('wbHost').value.trim() || '192.168.1.8';
    const port = Number($('wbPort').value) || 7451;
    $('wbHost').value = host;
    $('wbPort').value = port;
    window.api.bridgeSetConfig({ host, port });
    $('wbHint').className = 'wbHint';
    $('wbHint').textContent = '地址已保存，正在重连…';
  }

  $('wbHost').addEventListener('change', pushBridgeAddr);
  $('wbPort').addEventListener('change', pushBridgeAddr);
  $('wbHost').addEventListener('keydown', (e) => { if (e.key === 'Enter') pushBridgeAddr(); });
  $('wbPort').addEventListener('keydown', (e) => { if (e.key === 'Enter') pushBridgeAddr(); });

  $('wbCheck').addEventListener('click', async () => {
    const hint = $('wbHint');
    hint.className = 'wbHint';
    hint.textContent = '自检中…';
    try {
      const r = await window.api.bridgeCheck();
      hint.className = 'wbHint ' + ((r.healthOk || r.askOk) ? 'ok' : 'bad');
      hint.textContent = r.verdict + '：' + r.hint;
    } catch (e) {
      hint.className = 'wbHint bad';
      hint.textContent = '自检失败：' + e.message;
    }
  });

  $('swMute').addEventListener('click', (ev) => {
    ev.preventDefault();
    state.settings.mute = !state.settings.mute;
    window.api.setSetting('mute', state.settings.mute);
    paintSettings();
  });

  $('swAuto').addEventListener('click', (ev) => {
    ev.preventDefault();
    state.settings.autoStart = !state.settings.autoStart;
    window.api.setSetting('autoStart', state.settings.autoStart);
    paintSettings();
  });

  $('swQuiet').addEventListener('click', (ev) => {
    ev.preventDefault();
    state.settings.quiet = !state.settings.quiet;
    // 走 setting:set，主进程对 quiet 这一键有特判：落盘 + 通知桌宠 + 刷托盘
    window.api.setSetting('quiet', !!state.settings.quiet);
    paintSettings();
  });

  $('swClick').addEventListener('click', (ev) => {
    ev.preventDefault();
    // 默认开着，所以第一次点它是"关掉"
    const on = state.settings.clickThrough === false;
    state.settings.clickThrough = on;
    window.api.setSetting('clickThrough', on);
    paintSettings();
  });

  const swSwim = $('swSwim');
  if (swSwim) swSwim.addEventListener('click', (ev) => {
    ev.preventDefault();
    state.settings.swim = !state.settings.swim;
    // 走 setting:set，主进程对 swim 这一键有特判：起停巡游 + 落盘 + 刷托盘
    window.api.setSetting('swim', !!state.settings.swim);
    paintSettings();
  });

  const swPond = $('swPond');
  if (swPond) swPond.addEventListener('click', (ev) => {
    ev.preventDefault();
    state.settings.pond = !state.settings.pond;
    if (state.settings.pond) state.settings.swim = true;
    // 打开小鱼群会自动开始巡游；关掉只收鱼群，不强制停巡游
    window.api.setSetting('pond', !!state.settings.pond);
    paintSettings();
  });

  /* ---------- 顶栏 ---------- */
  $('btnClose').addEventListener('click', () => window.api.closePanel());
  $('btnQuit').addEventListener('click', () => {
    if (window.confirm('退出桌宠？闹钟就不再响了。')) window.api.quit();
  });

  /* ---------- 现在：情绪 + 活动 ---------- */

  const STATE_TEXT = {
    idle: '闲着', sleepy: '困了', attention: '在看你',
    annoyed: '不高兴', happy: '高兴', thinking: '在想',
    working: '干活', error: '出岔子'
  };
  const SOURCE_TEXT = { workbuddy: 'WorkBuddy', task: '任务', plugin: '插件', local: '本地' };

  function ageText(ms) {
    const s = Math.max(0, Math.floor(ms / 1000));
    if (s < 60) return s + ' 秒';
    const m = Math.floor(s / 60);
    if (m < 60) return m + ' 分钟';
    return Math.floor(m / 60) + ' 小时';
  }

  function paintNow() {
    const dot = $('stateDot');
    const name = $('stateName');
    const age = $('stateAge');
    const line = $('actLine');
    const meta = $('actMeta');
    const hist = $('actHistory');
    if (!dot || !name || !line) return;

    const snap = petSnap || {};
    const st = STATE_TEXT[snap.state] ? snap.state : 'idle';
    dot.dataset.state = st;
    name.textContent = STATE_TEXT[st];

    const a = snap.activity;
    if (a && a.label) {
      line.textContent = a.label;
      line.classList.remove('empty-state');
      const parts = [];
      if (a.source) parts.push(SOURCE_TEXT[a.source] || a.source);
      if (a.progress != null) parts.push(a.progress + '%');
      meta.textContent = parts.join(' · ');
      age.textContent = a.since ? ageText(Date.now() - a.since) : '';
    } else {
      line.textContent = '没在干什么';
      line.classList.add('empty-state');
      meta.textContent = '';
      // 没有活动时，至少让人知道这个情绪已经持续了多久
      age.textContent = snap.stateSince ? ageText(Date.now() - snap.stateSince) : '';
    }

    if (hist) {
      hist.textContent = '';
      const items = Array.isArray(snap.history)
        ? (a && a.label ? snap.history.slice(1, 4) : snap.history.slice(0, 3))
        : [];
      for (const h of items) {
        if (!h || !h.label) continue;
        const chip = document.createElement('span');
        chip.className = 'actChip';
        chip.textContent = h.label;
        const src = SOURCE_TEXT[h.source] || h.source || '';
        chip.title = [src, h.at ? ageText(Date.now() - h.at) + '前' : ''].filter(Boolean).join(' · ');
        hist.appendChild(chip);
      }
    }
  }

  if (window.api.onPetState) {
    window.api.onPetState((s) => { petSnap = s; paintNow(); });
  }
  if (window.api.petStateGet) {
    window.api.petStateGet().then((s) => { petSnap = s; paintNow(); }).catch(() => {});
  }

  /* ---------- 时钟 ---------- */
  function tickClock() {
    const n = new Date();
    $('now').textContent = pad(n.getHours()) + ':' + pad(n.getMinutes());
    const live = state.alarms.filter((a) => a.on);
    if (!live.length) {
      $('next').textContent = '还没有生效的闹钟';
    } else {
      let best = null;
      live.forEach((a) => {
        const ts = nextTs(a, n);
        if (ts && (best === null || ts < best.ts)) best = { ts, a };
      });
      $('next').textContent = best ? '下一个 ' + gapText(best.ts - n.getTime()) : '';
    }
    paintNow();
  }

  /* ---------- 插件：只列出装了什么，不提供开关 ---------- */

  function paintPlugins() {
    const el = $('pluginList');
    if (!el || !window.api.pluginList) return;
    window.api.pluginList().then((list) => {
      el.textContent = '';
      el.style.whiteSpace = 'normal';
      if (!Array.isArray(list) || !list.length) {
        el.textContent = '还没装插件';
        return;
      }
      list.forEach((p) => {
        const row = document.createElement('div');
        row.className = 'pluginRow';
        const name = document.createElement('div');
        name.className = 'pluginName';
        name.textContent = p.name + ' ' + p.version;
        const tag = document.createElement('div');
        tag.className = 'pluginTag';
        tag.textContent = p.status === 'active' ? p.permissions.join(' / ') : '没装上：' + p.error;
        row.appendChild(name);
        row.appendChild(tag);
        // 插件声明的设置项：面板画成数字输入框，改完宿主 clamp 并存盘
        (p.settings || []).forEach((s) => {
          const box = document.createElement('label');
          box.className = 'pluginSet';
          const cap = document.createElement('span');
          cap.textContent = s.label;
          const input = document.createElement('input');
          input.type = 'number';
          input.min = String(s.min);
          input.max = String(s.max);
          input.value = String(s.value);
          input.addEventListener('change', () => {
            if (!window.api.pluginSetting) return;
            window.api.pluginSetting(p.id, s.key, input.value).then((r) => {
              if (r && r.ok) { input.value = String(r.value); tag.textContent = '已保存'; }
              else tag.textContent = '没存上：' + ((r && r.error) || '未知错误');
            });
          });
          box.appendChild(cap);
          box.appendChild(input);
          row.appendChild(box);
        });
        // 插件注册的按钮：面板替它调，成功后让插件自己刷徽标
        (p.commands || []).forEach((c) => {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'actChip';
          btn.textContent = c.label;
          btn.addEventListener('click', () => {
            if (!window.api.pluginCommand) return;
            window.api.pluginCommand(p.id, c.id).then((r) => {
              if (r && r.ok === false) tag.textContent = '没跑起来：' + r.error;
            });
          });
          row.appendChild(btn);
        });
        // 迷你柱图：插件自己喂的数据，0 也画一根短柱，方便看出「哪天没做」
        if (Array.isArray(p.bars) && p.bars.length) {
          const chart = document.createElement('div');
          chart.className = 'pluginBars';
          const max = Math.max(1, ...p.bars.map((b) => b.value));
          p.bars.forEach((b) => {
            const col = document.createElement('div');
            col.className = 'pluginBarCol';
            const bar = document.createElement('div');
            bar.className = 'pluginBar';
            bar.style.height = Math.max(2, Math.round((b.value / max) * 20)) + 'px';
            bar.title = b.label + '：' + b.value;
            const lb = document.createElement('span');
            lb.textContent = b.label;
            col.appendChild(bar);
            col.appendChild(lb);
            chart.appendChild(col);
          });
          row.appendChild(chart);
        }
        el.appendChild(row);
      });
    }).catch(() => { el.textContent = '插件列表读不到'; });
  }

  /* ---------- 台词库 ---------- */
  let lineCatalog = [];

  function splitScene() {
    const sel = $('lineScene');
    const v = (sel && sel.value) || '';
    const i = v.indexOf('|');
    if (i < 0) return null;
    return { scope: v.slice(0, i), key: v.slice(i + 1) };
  }

  function findLineScene() {
    const at = splitScene();
    if (!at) return null;
    const g = lineCatalog.find((x) => x.scope === at.scope);
    if (!g) return null;
    const s = g.scenes.find((x) => x.key === at.key);
    return s ? { group: g, scene: s, scope: at.scope } : null;
  }

  function paintLineScenes() {
    const sel = $('lineScene');
    if (!sel) return;
    const cur = sel.value;
    sel.textContent = '';
    lineCatalog.forEach((g) => {
      const og = document.createElement('optgroup');
      og.label = g.title;
      g.scenes.forEach((s) => {
        const o = document.createElement('option');
        o.value = g.scope + '|' + s.key;
        o.textContent = s.label;
        og.appendChild(o);
      });
      sel.appendChild(og);
    });
    if (cur && Array.from(sel.options).some((o) => o.value === cur)) sel.value = cur;
    paintLineList();
  }

  function lineSay(scope, scene, text) {
    if (!window.api.lineSay) return;
    window.api.lineSay(scope, scene, text).then((r) => {
      if (r && r.ok) lineMsg('她说：' + r.text);
      else lineMsg((r && r.error) || '这句说不出来', true);
    }).catch(() => lineMsg('这句说不出来', true));
  }

  function paintDefaultList(hit) {
    const box = $('lineDefaultList');
    const sum = $('lineDefaultSummary');
    if (!box) return;
    box.textContent = '';
    if (!hit) { if (sum) sum.textContent = '默认台词'; return; }
    const list = Array.isArray(hit.scene.defaults) ? hit.scene.defaults : [];
    if (sum) sum.textContent = '默认台词 · ' + list.length + ' 句';
    if (!list.length) {
      const empty = document.createElement('div');
      empty.className = 'lineEmpty';
      empty.textContent = '这个场景没有登记默认句。';
      box.appendChild(empty);
      return;
    }
    list.forEach((t) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'lineDefaultBtn';
      b.textContent = t;
      b.title = '点一下，让她试说这句';
      b.addEventListener('click', () => lineSay(hit.scope, hit.scene.key, t));
      box.appendChild(b);
    });
  }

  function paintLineList() {
    const box = $('lineList');
    if (!box) return;
    box.textContent = '';
    const hit = findLineScene();
    const title = $('lineCustomTitle');
    if (title) title.textContent = hit ? '我加的 · ' + hit.scene.custom.length + '/8' : '我加的';
    if (!hit) { paintDefaultList(null); return; }
    if (!hit.scene.custom.length) {
      const empty = document.createElement('div');
      empty.className = 'lineEmpty';
      empty.textContent = '这个场景还没有自定义，默认台词照常说。';
      box.appendChild(empty);
      paintDefaultList(hit);
      return;
    }
    hit.scene.custom.forEach((t, idx) => {
      const chip = document.createElement('span');
      chip.className = 'lineChip';
      const play = document.createElement('button');
      play.type = 'button';
      play.className = 'linePlay';
      play.textContent = '▶';
      play.title = '试说这句';
      play.addEventListener('click', () => lineSay(hit.scope, hit.scene.key, t));
      const label = document.createElement('span');
      label.textContent = t;
      const del = document.createElement('button');
      del.type = 'button';
      del.textContent = '×';
      del.title = '删掉这句';
      del.addEventListener('click', () => {
        if (!window.api.lineRemove) return;
        window.api.lineRemove(hit.scope, hit.scene.key, idx).then((r) => {
          if (r && r.ok) {
            lineCatalog = r.groups || lineCatalog;
            paintLineScenes();
            lineMsg('删掉了。');
          } else {
            lineMsg((r && r.error) || '没删掉', true);
          }
        });
      });
      chip.appendChild(play);
      chip.appendChild(label);
      chip.appendChild(del);
      box.appendChild(chip);
    });
    paintDefaultList(hit);
  }

  function loadLines() {
    if (!window.api.lineCatalog) return;
    window.api.lineCatalog().then((g) => {
      lineCatalog = Array.isArray(g) ? g : [];
      paintLineScenes();
    }).catch(() => {
      const msg = $('lineMsg');
      if (msg) { msg.className = 'lineMsg err'; msg.textContent = '台词目录读不到'; }
    });
  }

  function lineMsg(text, bad) {
    const msg = $('lineMsg');
    if (!msg) return;
    msg.className = bad ? 'lineMsg err' : 'lineMsg';
    msg.textContent = text || '';
  }

  function addLineFromPanel() {
    const hit = findLineScene();
    const input = $('lineInput');
    if (!hit || !input) return;
    const texts = input.value.split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
    if (!texts.length) { lineMsg('写一句再添加', true); return; }
    if (!window.api.lineAddMany && !window.api.lineAdd) return;
    const req = window.api.lineAddMany
      ? window.api.lineAddMany(hit.scope, hit.scene.key, texts)
      : window.api.lineAdd(hit.scope, hit.scene.key, texts[0]);
    req.then((r) => {
      if (r && r.ok) {
        lineCatalog = r.groups || lineCatalog;
        input.value = '';
        paintLineScenes();
        const added = Array.isArray(r.added) ? r.added.length : 1;
        const rejected = Array.isArray(r.rejected) ? r.rejected : [];
        lineMsg('加上了 ' + added + ' 句' + (rejected.length ? '；' + rejected.length + ' 句没加：' + rejected[0].error : '。'));
      } else {
        lineMsg((r && r.error) || '没加上', true);
      }
    }).catch(() => lineMsg('没加上，稍后再试', true));
  }

  function exportLines() {
    if (!window.api.lineExport) return;
    const box = $('lineBackup');
    window.api.lineExport().then((p) => {
      if (!p || !p.customLines) { lineMsg('导出失败', true); return; }
      const json = JSON.stringify(p, null, 2);
      if (box) { box.value = json; box.focus(); box.select(); }
      const done = () => lineMsg('导出了 ' + Object.keys(p.customLines).length + ' 组台词，已复制到剪贴板。');
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(json).then(done).catch(() => lineMsg('已导出，下面文本框里可以直接复制。'));
      } else {
        lineMsg('已导出，下面文本框里可以直接复制。');
      }
    }).catch(() => lineMsg('导出失败', true));
  }

  function importLines() {
    if (!window.api.lineImport) return;
    const box = $('lineBackup');
    const text = box ? box.value.trim() : '';
    if (!text) { lineMsg('先把备份粘到下面文本框里', true); return; }
    if (!window.confirm('导入会覆盖现在的台词库，继续吗？')) return;
    window.api.lineImport(text).then((r) => {
      if (r && r.ok) {
        lineCatalog = r.groups || lineCatalog;
        paintLineScenes();
        lineMsg('导入了 ' + r.count + ' 句，覆盖了 ' + r.scopes + ' 组。');
      } else {
        lineMsg((r && r.error) || '导入失败', true);
      }
    }).catch(() => lineMsg('导入失败', true));
  }

  if ($('lineAddBtn')) $('lineAddBtn').addEventListener('click', addLineFromPanel);
  if ($('lineInput')) $('lineInput').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); addLineFromPanel(); }
  });
  if ($('lineExportBtn')) $('lineExportBtn').addEventListener('click', exportLines);
  if ($('lineImportBtn')) $('lineImportBtn').addEventListener('click', importLines);
  if ($('lineScene')) $('lineScene').addEventListener('change', paintLineList);

  /* ---------- 启动 ---------- */
  window.api.getState().then((s) => {
    if (s && Array.isArray(s.alarms)) {
      state.alarms = s.alarms;
      state.settings = s.settings || {};
      state.pet = s.pet || null;
    }
    resetForm();
    paintSettings();
    paintName();
    paintPetStats();
    paintGameBest();
    paintPlugins();
    loadLook();
    loadLines();
    render();
    tickClock();
  });

  window.api.onStateChanged(() => {
    window.api.getState().then((s) => {
      if (s && Array.isArray(s.alarms)) {
        state.alarms = s.alarms;
        state.settings = s.settings || {};
        state.pet = s.pet || null;
      }
      paintSettings();
      paintName();
      paintPetStats();
      paintGameBest();
      render();
    });
  });

  setInterval(tickClock, 1000);
})();
