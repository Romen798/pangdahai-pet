/*
 * 插件宿主：把「清单合法的插件」变成「拿到受限 ctx 的运行实例」。
 *
 * 内核只做三件事：显示、状态、装插件。装插件 = 这个文件。
 *
 *   1. 扫描目录 → manifest.js 校验 → 坏包直接标红，不进宿主
 *   2. 给每个合法插件一个 ctx，只暴露它 permissions 里申请过的能力
 *   3. 插件抛错只影响它自己：记一行日志、标记 failed，桌宠照常跑
 *
 * 目前只实现 say / activity 两项能力，其余权限先占位拒绝（申请了就报错），
 * 等 M2 接线再逐项放开。ctx 契约见 docs/优化路线与分工.md 第 3 节。
 */
'use strict';

const path = require('path');
const { readManifest } = require('./manifest');
const { mergePool, pickLine, DEFAULT_COOLDOWN } = require('../lines');

const HOST_VERSION = '1.0.0';
// 已经实现的能力；清单里申请了别的，宿主给不出就当装不上
const SUPPORTED = ['say', 'activity', 'commands', 'storage', 'settings'];
const PLUGIN_LABEL_MAX = 40;       // 插件徽标文字比内核更紧
const PLUGIN_TTL_MAX_MS = 5 * 60000; // 插件最多挂 5 分钟
const RATE_PER_MIN = 60;           // 每个插件每分钟最多调用 60 次
const COMMANDS_MAX = 6;            // 一个插件最多 6 个按钮
const CMD_ID_RE = /^[a-z0-9][a-z0-9-]*$/;
const STORE_KEY_RE = /^[a-z0-9._-]{1,32}$/;
const STORE_BYTES_MAX = 2048;      // 每个插件最多存 2 KB，不做数据库
const STORE_VALUE_MAX = 800;       // 单个值序列化后最多 800 字符
const BARS_MAX = 14;               // 面板小柱图最多 14 根

function text(v, max) {
  return String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, max);
}

class PluginHost {
  /**
   * @param {object} deps
   * @param {(result:object, opts?:object)=>void} deps.pushPetState 推状态给渲染端
   * @param {(line:object)=>void} deps.petSay 主动说话
   * @param {(msg:string)=>void} [deps.log]
   * @param {() => number} [deps.now]
   * @param {(id:string)=>object} [deps.storeGet] 读某插件上一次存的键值
   * @param {(id:string, obj:object)=>void} [deps.storeSet] 落盘某插件的键值
   * @param {(id:string)=>object} [deps.settingsGet] 读用户给插件填的设置
   * @param {(id:string, obj:object)=>void} [deps.settingsSet] 落盘某插件的设置
   */
  constructor(deps = {}) {
    this.pushPetState = deps.pushPetState || (() => {});
    this.petSay = deps.petSay || (() => {});
    this.log = deps.log || (() => {});
    this.now = deps.now || (() => Date.now());
    this.storeGet = deps.storeGet || (() => ({}));
    this.storeSet = deps.storeSet || (() => {});
    this.settingsGet = deps.settingsGet || (() => ({}));
    this.settingsSet = deps.settingsSet || (() => {});
    this.linesGet = deps.linesGet || (() => []);
    this.lineHistory = new Map();   // 插件id|场景 -> 最近两句，用来做冷却
    this.plugins = new Map();   // id -> { manifest, dir, api, status, error }
    this.rates = new Map();     // id -> 最近一分钟的调用时间戳
    this.engine = null;         // 懒绑定：main.js 里 engine 可能比宿主晚建
  }

  bind(engine) { this.engine = engine; }

  /** 扫描并加载一个目录下的全部插件；返回每个插件的状态，给面板用 */
  loadAll(root) {
    const out = [];
    let names = [];
    try { names = require('fs').readdirSync(root); } catch (e) { return out; }
    for (const name of names) {
      if (name.startsWith('.')) continue;
      const dir = path.join(root, name);
      out.push(this.load(dir));
    }
    return out;
  }

  /** 加载一个插件目录。任何失败都不抛出，只返回 ok:false + 人话原因 */
  load(dir) {
    const r = readManifest(dir, { hostVersion: HOST_VERSION });
    if (!r.ok) {
      this.log('plugin 跳过 ' + dir + '：' + r.errors.join('；'));
      return { ok: false, id: path.basename(dir), errors: r.errors };
    }
    const m = r.manifest;
    const unsupported = m.permissions.filter((p) => SUPPORTED.indexOf(p) < 0);
    if (unsupported.length) {
      const errors = ['宿主 1.x 还没实现这些能力：' + unsupported.join('、')];
      this.log('plugin 跳过 ' + m.id + '：' + errors[0]);
      return { ok: false, id: m.id, errors };
    }
    if (m.settings.length && m.permissions.indexOf('settings') < 0) {
      const errors = ['清单里有 settings 字段，就要申请 settings 能力'];
      this.log('plugin 跳过 ' + m.id + '：' + errors[0]);
      return { ok: false, id: m.id, errors };
    }
    // 同 id 重复装：后加载的不覆盖先加载的，避免两份代码抢一个徽标
    if (this.plugins.has(m.id)) {
      return { ok: false, id: m.id, errors: ['插件 ' + m.id + ' 已经加载过了'] };
    }

    const rec = { manifest: m, dir, status: 'loading', error: '', api: null, mod: null, commands: [], store: null, bars: [], settingsListeners: [] };
    rec.settingsDef = m.settings || [];
    rec.settingsVal = this._valuesOf(m.id, rec.settingsDef);
    this.plugins.set(m.id, rec);

    let entry;
    try {
      entry = require(path.join(dir, m.entry));
    } catch (e) {
      rec.status = 'failed';
      rec.error = '入口加载失败：' + e.message;
      this.log('plugin ' + m.id + ' ' + rec.error);
      return { ok: false, id: m.id, errors: [rec.error] };
    }

    rec.mod = entry;

    const activate = entry && (entry.activate || (typeof entry === 'function' ? entry : null));
    if (!activate) {
      rec.status = 'failed';
      rec.error = '入口没导出 activate(ctx)';
      return { ok: false, id: m.id, errors: [rec.error] };
    }

    try {
      rec.api = activate(this._ctx(m, rec)) || null;
      rec.status = 'active';
      this.log('plugin 已加载 ' + m.id + '@' + m.version);
      return { ok: true, id: m.id, manifest: m, warnings: r.warnings };
    } catch (e) {
      rec.status = 'failed';
      rec.error = 'activate 抛错：' + e.message;
      this.log('plugin ' + m.id + ' ' + rec.error);
      return { ok: false, id: m.id, errors: [rec.error] };
    }
  }

  /** 卸载一个插件：先让它自己 deactivate，再清掉它的活动 */
  unload(id) {
    const rec = this.plugins.get(id);
    if (!rec) return false;
    const api = rec.api;
    if (api && typeof api.deactivate === 'function') {
      try { api.deactivate(); } catch (e) { this.log('plugin ' + id + ' deactivate 抛错：' + e.message); }
    }
    this.plugins.delete(id);
    this.rates.delete(id);
    this._clearActivity(id);
    this.log('plugin 已卸载 ' + id);
    return true;
  }

  unloadAll() {
    for (const id of Array.from(this.plugins.keys())) this.unload(id);
  }

  list() {
    return Array.from(this.plugins.values()).map((p) => ({
      id: p.manifest.id, name: p.manifest.name, version: p.manifest.version,
      description: p.manifest.description, permissions: p.manifest.permissions.slice(),
      status: p.status, error: p.error,
      commands: p.commands.map((c) => ({ id: c.id, label: c.label })),
      settings: p.settingsDef.map((d) => {
        const hit = p.settingsVal.find((v) => v.key === d.key);
        return { key: d.key, label: d.label, min: d.min, max: d.max, value: hit ? hit.value : d.default };
      }),
      bars: p.bars.slice()
    }));
  }

  /** 面板改设置：clamp 到 min–max，存好，返回最终值 */
  setSetting(id, key, raw) {
    const rec = this.plugins.get(id);
    if (!rec) return { ok: false, error: '没有这个插件' };
    const def = rec.settingsDef.find((d) => d.key === String(key));
    if (!def) return { ok: false, error: '这个插件没有这个设置项' };
    const n = Number(raw);
    if (!Number.isFinite(n)) return { ok: false, error: '要填数字' };
    const value = Math.min(def.max, Math.max(def.min, Math.round(n)));
    const hit = rec.settingsVal.find((v) => v.key === def.key);
    if (hit) hit.value = value;
    const flat = {};
    rec.settingsVal.forEach((v) => { flat[v.key] = v.value; });
    try { this.settingsSet(id, flat); } catch (e) { this.log('设置落盘失败：' + e.message); }
    // 通知插件：回调抛错只记一行，不影响面板
    for (const fn of rec.settingsListeners) {
      try { fn(def.key, value); } catch (e) { this.log('plugin ' + id + ' 设置回调抛错：' + e.message); }
    }
    return { ok: true, value };
  }

  /** 执行插件注册的某个按钮。找不到/抛错都返回人话，不炸面板 */
  invoke(id, cmdId) {
    const rec = this.plugins.get(id);
    if (!rec) return { ok: false, error: '没有这个插件' };
    const cmd = rec.commands.find((c) => c.id === String(cmdId));
    if (!cmd) return { ok: false, error: '这个插件没有这个按钮' };
    try {
      const r = cmd.fn();
      return { ok: true, result: r === undefined ? null : r };
    } catch (e) {
      this.log('plugin ' + id + ' 命令 ' + cmdId + ' 抛错：' + e.message);
      return { ok: false, error: e.message };
    }
  }

  /* ---------------- 以下都是宿主内部 ---------------- */

  // 限流：一个插件刷爆徽标，比没有徽标更糟
  _overRate(id) {
    const t = this.now();
    const arr = (this.rates.get(id) || []).filter((x) => t - x < 60000);
    if (arr.length >= RATE_PER_MIN) { this.rates.set(id, arr); return true; }
    arr.push(t);
    this.rates.set(id, arr);
    return false;
  }

  _pickLine(id, scene, defaults, args) {
    const custom = this.linesGet(id, scene);
    const pool = mergePool(defaults, Array.isArray(custom) ? custom : []);
    if (!pool.length) return '';
    const key = id + '|' + String(scene);
    const picked = pickLine(pool, this.lineHistory.get(key), DEFAULT_COOLDOWN);
    this.lineHistory.set(key, picked.recent);
    return picked.text.replace(/\{(\w+)\}/g, (m, k) => (args && args[k] != null ? args[k] : m));
  }

  /** 面板用：每个插件声明了哪些台词场景（插件导出 LINE_SCENES），顺带给出默认句 */
  lineScenes() {
    const out = [];
    for (const [id, rec] of this.plugins) {
      if (!rec || rec.status !== 'active') continue;
      const raw = (rec.mod && rec.mod.LINE_SCENES) || (rec.api && rec.api.LINE_SCENES);
      if (!raw || typeof raw !== 'object') continue;
      const mod = rec.mod || {};
      const lines = mod.LINES && typeof mod.LINES === 'object' ? mod.LINES : {};
      const defaults = {};
      const scenes = Object.keys(raw).map((key) => {
        const defs = Array.isArray(lines[key])
          ? lines[key].map((x) => text(x, 60)).filter(Boolean).slice(0, 20)
          : [];
        defaults[key] = defs;
        return { key, label: text(raw[key], 12) || key, defaults: defs };
      });
      if (!scenes.length) continue;
      out.push({ id, title: (rec.manifest && rec.manifest.name) || id, scenes, defaults });
    }
    return out;
  }

  _ctx(m, rec) {
    const id = m.id;
    const has = (p) => m.permissions.indexOf(p) >= 0;
    const ctx = {
      id,
      manifest: JSON.parse(JSON.stringify(m)),
      hostVersion: HOST_VERSION,
      log: (msg) => this.log('[plugin ' + id + '] ' + text(msg, 200))
    };

    // 台词：默认池 + 用户在面板里给这个插件加的句子。没有自定义就跟原来一样
    ctx.lines = {
      pick: (scene, defaults, args) => this._pickLine(id, scene, defaults, args),
      custom: (scene) => {
        const v = this.linesGet(id, scene);
        return Array.isArray(v) ? v.slice() : [];
      }
    };

    if (has('activity')) {
      ctx.activity = {
        // 插件只给 kind/label/progress；source 和 ttl 由宿主钉死，插件改不了来源
        set: (a) => this._setActivity(id, a),
        clear: () => this._clearActivity(id)
      };
    }
    if (has('say')) {
      ctx.say = (t, ms) => this._say(id, t, ms);
    }
    if (has('commands')) {
      // 插件注册按钮：面板点一下，宿主替它调 fn。id 只允许小写+短横线
      ctx.commands = {
        register: (cmdId, label, fn) => {
          const cid = String(cmdId || '').trim();
          const text = String(label || '').trim().slice(0, 12);
          if (!CMD_ID_RE.test(cid) || !text || typeof fn !== 'function') return false;
          if (rec.commands.length >= COMMANDS_MAX) return false;
          rec.commands.push({ id: cid, label: text, fn });
          return true;
        }
      };
    }
    if (has('storage')) {
      // 插件自己的小抽屉：键值都能 JSON，总量 2 KB。宿主每写一次就落盘，
      // 重启后还在——插件不用自己碰文件系统。
      ctx.storage = {
        get: (key, fallback) => this._storeGet(rec, key, fallback),
        set: (key, value) => this._storeSet(rec, key, value),
        remove: (key) => this._storeRemove(rec, key)
      };
    }
    if (has('settings')) {
      // 用户在面板上填的数：面板画成输入框，宿主 clamp 后存起来
      ctx.settings = {
        get: (key, fallback) => {
          const hit = rec.settingsVal.find((v) => v.key === String(key));
          return hit ? hit.value : (fallback === undefined ? null : fallback);
        },
        all: () => {
          const out = {};
          rec.settingsVal.forEach((v) => { out[v.key] = v.value; });
          return out;
        },
        // 设置改完通知一声：插件可以借这个机会说句「改成 40 分钟了」
        onChange: (fn) => {
          if (typeof fn === 'function') rec.settingsListeners.push(fn);
          return true;
        }
      };
    }
    // 插件卡里的迷你柱图：不申请 settings 的插件只读，不影响面板
    ctx.panel = {
      bars: (arr) => {
        if (!Array.isArray(arr)) return false;
        const clean = [];
        for (const b of arr.slice(0, BARS_MAX)) {
          if (!b || typeof b !== 'object') continue;
          const label = text(b.label, 8);
          const value = Number(b.value);
          if (!label || !Number.isFinite(value) || value < 0) continue;
          clean.push({ label, value: Math.min(9999, Math.round(value)) });
        }
        rec.bars = clean;
        return true;
      }
    };
    return ctx;
  }

  _loadSettings(id) {
    let raw = null;
    try { raw = this.settingsGet(id); } catch (e) { return {}; }
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  }

  _valuesOf(id, defs) {
    const saved = this._loadSettings(id);
    return defs.map((d) => {
      const n = Number(saved[d.key]);
      const value = Number.isFinite(n) ? Math.min(d.max, Math.max(d.min, Math.round(n))) : d.default;
      return { key: d.key, value };
    });
  }

  _storeGet(rec, key, fallback) {
    const k = String(key == null ? '' : key);
    if (!STORE_KEY_RE.test(k)) return fallback === undefined ? null : fallback;
    if (!rec.store) rec.store = this._loadStore(rec.manifest.id);
    if (!Object.prototype.hasOwnProperty.call(rec.store, k)) return fallback === undefined ? null : fallback;
    try { return JSON.parse(JSON.stringify(rec.store[k])); } catch (e) { return fallback === undefined ? null : fallback; }
  }

  _storeSet(rec, key, value) {
    const k = String(key == null ? '' : key);
    if (!STORE_KEY_RE.test(k)) return false;
    let json;
    try { json = JSON.stringify(value); } catch (e) { return false; }
    if (json === undefined || json.length > STORE_VALUE_MAX) return false;
    if (!rec.store) rec.store = this._loadStore(rec.manifest.id);
    const next = Object.assign({}, rec.store, { [k]: JSON.parse(json) });
    if (JSON.stringify(next).length > STORE_BYTES_MAX) {
      this.log('[plugin ' + rec.manifest.id + '] storage 超过 ' + STORE_BYTES_MAX + ' 字节，这次写入被拒');
      return false;
    }
    rec.store = next;
    try { this.storeSet(rec.manifest.id, next); } catch (e) { this.log('storage 落盘失败：' + e.message); }
    return true;
  }

  _storeRemove(rec, key) {
    const k = String(key == null ? '' : key);
    if (!STORE_KEY_RE.test(k)) return false;
    if (!rec.store) rec.store = this._loadStore(rec.manifest.id);
    if (!Object.prototype.hasOwnProperty.call(rec.store, k)) return false;
    const next = Object.assign({}, rec.store);
    delete next[k];
    rec.store = next;
    try { this.storeSet(rec.manifest.id, next); } catch (e) { /* 忽略 */ }
    return true;
  }

  _loadStore(id) {
    let raw = null;
    try { raw = this.storeGet(id); } catch (e) { return {}; }
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  }

  _setActivity(id, a) {
    if (!this.engine) return false;
    if (this._overRate(id)) { this.log('[plugin ' + id + '] 调用太频繁，这次 activity 被丢了'); return false; }
    const label = text(a && a.label, PLUGIN_LABEL_MAX);
    if (!label) return false;
    const kind = String((a && a.kind) || 'custom');
    const progress = Number(a && a.progress);
    const ttlRaw = Number(a && a.ttlMs);
    const r = this.engine.push('plugin', {
      activity: {
        kind,
        label,
        progress: Number.isFinite(progress) ? progress : null,
        source: 'plugin',
        ttlMs: Number.isFinite(ttlRaw) && ttlRaw > 0 ? Math.min(ttlRaw, PLUGIN_TTL_MAX_MS) : undefined
      }
    });
    this.pushPetState(r, { quiet: true });
    return true;
  }

  _clearActivity(id) {
    if (!this.engine || !this.engine.activity || this.engine.activity.source !== 'plugin') return;
    const r = this.engine.push('plugin', { activity: null });
    this.pushPetState(r, { quiet: true });
  }

  _say(id, t, ms) {
    if (this._overRate(id)) return false;
    const line = text(t, 60);
    if (!line) return false;
    this.petSay({ text: line, ms: Math.max(1200, Math.min(Number(ms) || 4000, 8000)), force: false, kind: 'plugin' });
    return true;
  }
}

module.exports = { PluginHost, HOST_VERSION, SUPPORTED, PLUGIN_LABEL_MAX, PLUGIN_TTL_MAX_MS, RATE_PER_MIN };
