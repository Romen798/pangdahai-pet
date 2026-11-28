// 台词池的公共规则：哪些场景、怎么校验、怎么把用户自己写的句子混进默认池。
// 本体、主动开口、插件共用这一套，避免三处各写一份「去重 + 60 字 + 最多几条」。

const MAX_PER_SCENE = 8;      // 一个场景最多加 8 句，再多就不是「补两句」了
const MAX_CHARS = 60;         // 和 say 的上限对齐，超了会被截断，不如直接拒
const MAX_SCOPES = 20;        // 备份导入的 scope 上限，防止手滑粘进来一大坨
const MAX_BACKUP_LINES = 400; // 整库备份的总行数上限
const DEFAULT_COOLDOWN = 2;   // 刚说过的 2 句先冷却，别刚说完又撞上
const SCOPE_RE = /^[a-z0-9][a-z0-9-]{0,23}$/i;

const PET_SCENES = [
  { key: 'attention', label: '戳一下', hint: '被戳时的回应' },
  { key: 'happy', label: '摸头', hint: '摸头、被哄的时候' },
  { key: 'feed', label: '喂鱼干', hint: '吃东西时' },
  { key: 'annoyed', label: '戳烦了', hint: '连着戳、碰尾巴' },
  { key: 'sleepy', label: '困了', hint: '深夜/没精神' },
  { key: 'working', label: '干活中', hint: '有任务在跑' },
  { key: 'thinking', label: '思考中', hint: '等结果的时候' },
  { key: 'error', label: '出错了', hint: '任务失败/卡住' },
  { key: 'low', label: '心情差', hint: '心情低于 30 时' }
];

const TALK_SCENES = [
  { key: 'done', label: '活干完了', hint: '任务收尾时主动说' },
  { key: 'errorRecover', label: '缓过来了', hint: '报错后恢复' },
  { key: 'nudge', label: '久没动静', hint: '很久没互动' },
  { key: 'late', label: '熬夜提醒', hint: '深夜还亮着屏' },
  { key: 'morning', label: '早上打招呼', hint: '每天第一次见' }
];

function clean(text) {
  return String(text == null ? '' : text)
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_CHARS);
}

// 存档里的自定义台词可能被手改坏：只认字符串数组，逐条清洗，同场景去重
function normalizeMap(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const scene of Object.keys(raw)) {
    const list = Array.isArray(raw[scene]) ? raw[scene] : [];
    const kept = [];
    for (const item of list) {
      if (typeof item !== 'string') continue;
      const t = clean(item);
      if (!t || kept.indexOf(t) >= 0) continue;
      kept.push(t);
      if (kept.length >= MAX_PER_SCENE) break;
    }
    if (kept.length) out[scene] = kept;
  }
  return out;
}

// 默认池 + 自定义池：默认在前，自定义在后；重复的只留一份
function mergePool(defaults, custom) {
  const base = Array.isArray(defaults) ? defaults.map(clean).filter(Boolean) : [];
  const extra = Array.isArray(custom) ? custom.map(clean).filter(Boolean) : [];
  const out = [];
  for (const t of base.concat(extra)) {
    if (out.indexOf(t) < 0) out.push(t);
  }
  return out;
}

// 从池子里挑一句，避开最近 cooldown 句；池子太小被避空时，至少避开上一句。
// 返回 { text, recent }，recent 由调用方按场景存着，下一次再传回来。
function pickLine(pool, recent, cooldown) {
  const list = (Array.isArray(pool) ? pool : []).map(clean).filter(Boolean);
  if (!list.length) return { text: '', recent: [] };
  const keep = Math.max(0, Math.min(8, Number(cooldown) || 0));
  const hist = (Array.isArray(recent) ? recent : []).filter((x) => typeof x === 'string');
  const avoid = new Set(keep ? hist.slice(-keep) : []);
  let candidates = list.filter((t) => !avoid.has(t));
  if (!candidates.length) {
    const last = hist[hist.length - 1];
    candidates = list.filter((t) => t !== last);
  }
  if (!candidates.length) candidates = list;
  const text = candidates[Math.floor(Math.random() * candidates.length)];
  const next = keep ? hist.concat([text]).slice(-keep) : [];
  return { text, recent: next };
}

function addLine(map, scene, text) {
  const cur = normalizeMap(map);
  const t = clean(text);
  if (!scene || typeof scene !== 'string') return { ok: false, error: '没有场景' };
  if (!t) return { ok: false, error: '写点什么再添加' };
  const list = cur[scene] || [];
  if (list.length >= MAX_PER_SCENE) return { ok: false, error: '这个场景最多加 ' + MAX_PER_SCENE + ' 句' };
  if (list.indexOf(t) >= 0) return { ok: false, error: '这句已经在了' };
  const next = Object.assign({}, cur, { [scene]: list.concat([t]) });
  return { ok: true, map: next, text: t };
}

// 一次粘多行：能加的加，重复/超上限的原样回报，不要整批失败
function addLines(map, scene, texts) {
  const cur = normalizeMap(map);
  const list = (Array.isArray(texts) ? texts : []).slice(0, 50);
  let work = cur;
  const added = [];
  const rejected = [];
  for (const raw of list) {
    const r = addLine(work, scene, raw);
    if (r.ok) {
      work = r.map;
      added.push(r.text);
    } else {
      rejected.push({ text: clean(raw) || '（空）', error: r.error });
    }
  }
  if (!added.length) {
    return { ok: false, error: rejected.length ? rejected[0].error : '没有可加的句子', map: cur, added, rejected };
  }
  return { ok: true, map: work, added, rejected };
}

function removeLine(map, scene, index) {
  const cur = normalizeMap(map);
  const list = (cur[scene] || []).slice();
  const i = Number(index);
  if (!Number.isInteger(i) || i < 0 || i >= list.length) return { ok: false, error: '没有这一句' };
  list.splice(i, 1);
  const next = Object.assign({}, cur);
  if (list.length) next[scene] = list;
  else delete next[scene];
  return { ok: true, map: next };
}

// 整库备份：只带合法 scope + 清洗后的句子，别把 settings 之类的东西卷进来
function exportPayload(custom) {
  const map = {};
  const src = custom && typeof custom === 'object' ? custom : {};
  for (const scope of Object.keys(src)) {
    if (!SCOPE_RE.test(scope)) continue;
    const m = normalizeMap(src[scope]);
    if (Object.keys(m).length) map[scope] = m;
  }
  return {
    app: 'desktop-pet',
    kind: 'lines',
    version: 1,
    exportedAt: new Date().toISOString(),
    customLines: map
  };
}

// 导入：接受整库 JSON，也接受只有 { pet, talk, 插件id } 的裸 map
function importPayload(input) {
  let obj = input;
  if (typeof obj === 'string') {
    try { obj = JSON.parse(obj); } catch (e) { return { ok: false, error: '不是有效的 JSON' }; }
  }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return { ok: false, error: '备份格式不对' };
  if (obj.version != null && Number(obj.version) !== 1) return { ok: false, error: '版本不认识：' + obj.version };
  const raw = obj.customLines && typeof obj.customLines === 'object' ? obj.customLines : obj;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, error: '备份里没有台词' };

  const map = {};
  let count = 0;
  let scopes = 0;
  for (const scope of Object.keys(raw)) {
    if (!SCOPE_RE.test(scope)) continue;
    if (scopes >= MAX_SCOPES) return { ok: false, error: '备份里的分组太多（上限 ' + MAX_SCOPES + '）' };
    const m = normalizeMap(raw[scope]);
    const n = Object.keys(m).reduce((sum, k) => sum + m[k].length, 0);
    if (!n) continue;
    count += n;
    if (count > MAX_BACKUP_LINES) return { ok: false, error: '备份里的台词太多（上限 ' + MAX_BACKUP_LINES + ' 句）' };
    map[scope] = m;
    scopes += 1;
  }
  return { ok: true, map, count, scopes };
}

// 面板要的目录：场景 + 已经加过的句子 + 默认池（给「默认台词」折叠区用）
function catalog(scenes, custom, defaults) {
  const c = normalizeMap(custom);
  const d = defaults && typeof defaults === 'object' ? defaults : null;
  return scenes.map((s) => {
    const raw = d ? d[s.key] : (Array.isArray(s.defaults) ? s.defaults : []);
    return {
      key: s.key,
      label: s.label,
      hint: s.hint || '',
      custom: (c[s.key] || []).slice(),
      defaults: mergePool(raw, null)
    };
  });
}

exports.MAX_PER_SCENE = MAX_PER_SCENE;
exports.MAX_CHARS = MAX_CHARS;
exports.PET_SCENES = PET_SCENES;
exports.TALK_SCENES = TALK_SCENES;
exports.clean = clean;
exports.normalizeMap = normalizeMap;
exports.mergePool = mergePool;
exports.pickLine = pickLine;
exports.DEFAULT_COOLDOWN = DEFAULT_COOLDOWN;
exports.addLine = addLine;
exports.addLines = addLines;
exports.removeLine = removeLine;
exports.exportPayload = exportPayload;
exports.importPayload = importPayload;
exports.catalog = catalog;
