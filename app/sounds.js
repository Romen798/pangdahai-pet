(() => {
  let ac = null;
  let timer = null;
  let level = 0.1;
  let kind = 'chime';

  function ctx() {
    if (!ac) {
      const C = window.AudioContext || window.webkitAudioContext;
      if (!C) return null;
      ac = new C();
    }
    if (ac.state === 'suspended') ac.resume();
    return ac;
  }

  function tone(freq, at, dur, vol, type) {
    const c = ctx();
    if (!c) return;
    const o = c.createOscillator();
    const g = c.createGain();
    o.type = type || 'sine';
    o.frequency.setValueAtTime(freq, at);
    g.gain.setValueAtTime(0.0001, at);
    g.gain.exponentialRampToValueAtTime(Math.max(0.002, vol), at + 0.014);
    g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
    o.connect(g);
    g.connect(c.destination);
    o.start(at);
    o.stop(at + dur + 0.06);
  }

  function pattern(k, vol) {
    const c = ctx();
    if (!c) return;
    const t = c.currentTime + 0.03;
    if (k === 'chime') {
      tone(880, t, 0.85, vol);
      tone(1174.7, t + 0.26, 0.85, vol * 0.8);
    } else if (k === 'beep') {
      tone(1000, t, 0.11, vol, 'square');
      tone(1000, t + 0.17, 0.11, vol, 'square');
      tone(1000, t + 0.34, 0.11, vol, 'square');
    } else if (k === 'bell') {
      tone(392, t, 1.6, vol);
      tone(587.3, t + 0.04, 1.35, vol * 0.65);
      tone(783.9, t + 0.08, 1.0, vol * 0.35);
    } else if (k === 'bird') {
      tone(1568, t, 0.08, vol, 'triangle');
      tone(2093, t + 0.11, 0.08, vol, 'triangle');
      tone(1760, t + 0.28, 0.11, vol * 0.9, 'triangle');
    }
  }

  function start(k) {
    stop();
    kind = k || 'chime';
    level = 0.1;
    ctx();
    pattern(kind, level);
    const gap = kind === 'beep' ? 1050 : 1550;
    timer = setInterval(() => {
      level = Math.min(0.62, level + 0.038);
      pattern(kind, level);
    }, gap);
  }

  function stop() {
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
  }

  function preview(k) {
    stop();
    start(k);
    setTimeout(stop, 2400);
  }

  window.SFX = { start, stop, preview, unlock: ctx };
})();
