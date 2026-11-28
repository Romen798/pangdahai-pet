/*
 * 插件清单（manifest.json）校验。
 *
 * 清单是插件的唯一入口：坏清单在这里就被挡掉，不进安装流程、不进宿主。
 * 所有错误都写成能直接显示在面板上的人话，不要「invalid manifest」这种。
 * 契约见 docs/优化路线与分工.md 第 3 节。
 */
const fs = require('fs');
const path = require('path');

// ctx 能拿到的能力，清单里只能申请这几个
const PERMISSIONS = ['say', 'fx', 'activity', 'mood', 'storage', 'timer', 'window', 'commands', 'settings'];

const LIMITS = {
  manifestBytes: 32 * 1024,
  idLen: [2, 40],
  nameLen: 24,
  descLen: 120,
  permissions: 8
};

const ID_RE = /^[a-z0-9][a-z0-9-]*$/;
const VERSION_RE = /^\d+\.\d+\.\d+$/;
const HOST_RE = /^(\d+)\.(x|\d+(?:\.\d+)?)$/;

const isPlainObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

function hostMajor(version) {
  const m = /^(\d+)/.exec(String(version == null ? '' : version));
  return m ? Number(m[1]) : NaN;
}

// 清单里的 host 只校验主版本：1.x 接受 1.0–1.9
function hostCompatible(range, hostVersion) {
  const m = HOST_RE.exec(String(range == null ? '' : range).trim());
  if (!m) return false;
  return Number(m[1]) === hostMajor(hostVersion);
}

// 字段里的相对路径：不许绝对路径、不许 ..、不许反斜杠翻出去
function checkRelPath(value, exts, field) {
  const p = String(value == null ? '' : value).trim();
  if (!p) return field + ' 不能是空的';
  if (path.isAbsolute(p) || /^[a-zA-Z]:/.test(p)) return field + ' 不能用绝对路径（现在是「' + p + '」）';
  if (p.split(/[\\/]/).some((seg) => seg === '..')) return field + ' 不能包含 ..（现在是「' + p + '」）';
  const ext = path.extname(p).toLowerCase();
  if (exts && exts.indexOf(ext) < 0) return field + ' 必须是 ' + exts.join(' 或 ') + '（现在是「' + p + '」）';
  return null;
}

/**
 * 校验一份已解析的清单对象。
 * @param {object} raw  JSON.parse 之后的对象
 * @param {{hostVersion?: string}} [opts]
 * @returns {{ok:boolean, errors:string[], warnings:string[], manifest:object|null}}
 */
function validate(raw, opts) {
  const hostVersion = (opts && opts.hostVersion) || '1.0.0';
  const errors = [];
  const warnings = [];

  if (!isPlainObject(raw)) {
    return { ok: false, errors: ['manifest.json 应该是一个对象，现在读到的是' + (Array.isArray(raw) ? '数组' : ' ' + typeof raw)], warnings, manifest: null };
  }

  const id = String(raw.id == null ? '' : raw.id).trim();
  if (!id) errors.push('缺少 id（插件的唯一标识，例如 focus-timer）');
  else if (id.length < LIMITS.idLen[0] || id.length > LIMITS.idLen[1]) {
    errors.push('id 长度要在 ' + LIMITS.idLen[0] + '–' + LIMITS.idLen[1] + ' 之间（现在是 ' + id.length + ' 位）');
  } else if (!ID_RE.test(id)) {
    errors.push('id 只能用小写字母、数字和短横线，且不能以短横线开头（现在是「' + id + '」）');
  }

  const name = String(raw.name == null ? '' : raw.name).trim();
  if (!name) errors.push('缺少 name（面板上显示的名字，例如 番茄钟）');
  else if (name.length > LIMITS.nameLen) errors.push('name 不要超过 ' + LIMITS.nameLen + ' 个字（现在是 ' + name.length + ' 个）');

  const version = String(raw.version == null ? '' : raw.version).trim();
  if (!version) errors.push('缺少 version（例如 1.0.0）');
  else if (!VERSION_RE.test(version)) errors.push('version 要写成 主.次.修 三段数字（现在是「' + version + '」）');

  const host = String(raw.host == null ? '' : raw.host).trim();
  if (!host) errors.push('缺少 host（声明兼容的宿主版本，例如 1.x）');
  else if (!HOST_RE.test(host)) errors.push('host 要写成 1.x 或 1.0 这种形式（现在是「' + host + '」）');
  else if (!hostCompatible(host, hostVersion)) errors.push('这个插件要求宿主 ' + host + '，当前宿主是 ' + hostVersion + '，装上也跑不起来');

  // 权限：未知的一律报错，不静默忽略——否则插件以为自己拿到能力了
  let permissions = [];
  if (raw.permissions !== undefined) {
    if (!Array.isArray(raw.permissions)) {
      errors.push('permissions 应该是数组，例如 ["say", "timer"]');
    } else {
      const unknown = [];
      for (const p of raw.permissions) {
        const k = String(p == null ? '' : p).trim();
        if (!k) continue;
        if (PERMISSIONS.indexOf(k) < 0) unknown.push(k);
        else if (permissions.indexOf(k) < 0) permissions.push(k);
      }
      if (unknown.length) {
        errors.push('有宿主不认识的能力：' + unknown.join('、') + '（可选：' + PERMISSIONS.join('、') + '）');
      }
      if (permissions.length > LIMITS.permissions) {
        errors.push('一次最多申请 ' + LIMITS.permissions + ' 项能力，现在有 ' + permissions.length + ' 项');
      }
    }
  }

  const entry = raw.entry === undefined ? 'index.js' : raw.entry;
  const entryErr = checkRelPath(entry, ['.js'], 'entry');
  if (entryErr) errors.push(entryErr);

  let panelCard = null;
  if (raw.panelCard !== undefined && raw.panelCard !== null && raw.panelCard !== '') {
    const cardErr = checkRelPath(raw.panelCard, ['.html'], 'panelCard');
    if (cardErr) errors.push(cardErr);
    else panelCard = String(raw.panelCard).trim();
  }

  const description = String(raw.description == null ? '' : raw.description).trim();
  if (description.length > LIMITS.descLen) {
    warnings.push('description 超过 ' + LIMITS.descLen + ' 个字，面板里会被截断');
  }

  // 设置项：面板自动画成数字输入框，宿主负责校验和存
  let settings = [];
  if (raw.settings !== undefined && raw.settings !== null) {
    if (!Array.isArray(raw.settings)) errors.push('settings 应该是数组，例如 [{ "key": "focusMin", "label": "专注", "min": 1, "max": 120, "default": 25 }]');
    else if (raw.settings.length > 4) errors.push('一个插件最多 4 个设置项，现在有 ' + raw.settings.length + ' 个');
    else {
      const keys = [];
      raw.settings.forEach((s, i) => {
        const no = '第 ' + (i + 1) + ' 个设置项';
        const n0 = errors.length;
        if (!isPlainObject(s)) { errors.push(no + '应该是一个对象'); return; }
        const key = String(s.key == null ? '' : s.key).trim();
        if (!/^[a-z][a-zA-Z0-9-]{0,31}$/.test(key)) errors.push(no + '的 key 只能用小写字母开头，后面可跟字母/数字/短横线（现在是「' + key + '」）');
        else if (keys.indexOf(key) >= 0) errors.push('设置 key「' + key + '」重复了');
        else keys.push(key);
        const label = String(s.label == null ? '' : s.label).trim();
        if (!label) errors.push(no + '缺少 label（面板上显示的名字）');
        else if (label.length > 8) errors.push(no + '的 label 不要超过 8 个字');
        if (s.type !== undefined && s.type !== 'number') errors.push(no + '的 type 目前只支持 number');
        const min = Number(s.min);
        const max = Number(s.max);
        const def = Number(s.default);
        if (!Number.isFinite(min) || !Number.isFinite(max)) errors.push(no + '的 min/max 必须是数字');
        else if (max <= min) errors.push(no + '的 max 要大于 min');
        else if (max - min > 10000) errors.push(no + '的范围太大（最多 10000）');
        if (!Number.isFinite(def)) errors.push(no + '的 default 必须是数字');
        else if (Number.isFinite(min) && Number.isFinite(max) && (def < min || def > max)) errors.push(no + '的 default 要落在 min–max 之间');
        if (errors.length > n0) return;
        settings.push({ key, label, min, max, default: def });
      });
    }
  }

  const known = ['id', 'name', 'version', 'host', 'permissions', 'entry', 'panelCard', 'settings', 'description', 'author'];
  const extra = Object.keys(raw).filter((k) => known.indexOf(k) < 0);
  if (extra.length) warnings.push('这些字段宿主不认识，会被忽略：' + extra.join('、'));

  const manifest = errors.length ? null : {
    id,
    name,
    version,
    host,
    description,
    author: String(raw.author == null ? '' : raw.author).trim(),
    permissions,
    entry: String(entry).trim(),
    panelCard,
    settings
  };

  return { ok: errors.length === 0, errors, warnings, manifest };
}

/**
 * 从插件目录读并校验 manifest.json。
 * @returns {{ok:boolean, errors:string[], warnings:string[], manifest:object|null, dir:string}}
 */
function readManifest(dir, opts) {
  const file = path.join(dir, 'manifest.json');
  const fallback = { ok: false, errors: [], warnings: [], manifest: null, dir };

  let stat;
  try { stat = fs.statSync(file); } catch (e) {
    fallback.errors = ['插件目录里没有 manifest.json（' + dir + '）'];
    return fallback;
  }
  if (stat.size > LIMITS.manifestBytes) {
    fallback.errors = ['manifest.json 有 ' + Math.round(stat.size / 1024) + ' KB，上限 ' + Math.round(LIMITS.manifestBytes / 1024) + ' KB'];
    return fallback;
  }

  let raw;
  try {
    raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) {
    fallback.errors = ['manifest.json 不是合法 JSON：' + e.message];
    return fallback;
  }

  const r = validate(raw, opts);
  return { ok: r.ok, errors: r.errors, warnings: r.warnings, manifest: r.manifest, dir };
}

/**
 * 扫描一个装着若干插件的目录，坏包不抛出，只标出来。
 * @returns {Array<{id:string, dir:string, name:string, ok:boolean, errors:string[]}>}
 */
function scanPlugins(root, opts) {
  const out = [];
  let names = [];
  try { names = fs.readdirSync(root); } catch (e) { return out; }

  for (const name of names) {
    if (name.startsWith('.')) continue;
    const dir = path.join(root, name);
    let isDir = false;
    try { isDir = fs.lstatSync(dir).isDirectory(); } catch (e) { /* 跳过读不到的项 */ }
    if (!isDir) continue;

    const r = readManifest(dir, opts);
    out.push({
      id: r.manifest ? r.manifest.id : name,
      dir,
      name: r.manifest ? r.manifest.name : name,
      ok: r.ok,
      errors: r.errors
    });
  }
  return out.sort((a, b) => a.id.localeCompare(b.id));
}

module.exports = { validate, readManifest, scanPlugins, hostCompatible, PERMISSIONS, LIMITS };
