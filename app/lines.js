// 台词池的公共规则：哪些场景、怎么校验、怎么把用户自己写的句子混进默认池。
// 本体、主动开口、插件共用这一套，避免三处各写一份「去重 + 60 字 + 最多几条」。

const MAX_PER_SCENE = 8;      // 一个场景最多加 8 句，再多就不是「补两句」了
const MAX_CHARS = 60;         // 和 say 的上限对齐，超了会被截断，不如直接拒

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

// 面板要的目录：场景 + 已经加过的句子
function catalog(scenes, custom) {
  const c = normalizeMap(custom);
  return scenes.map((s) => ({
    key: s.key,
    label: s.label,
    hint: s.hint || '',
    custom: (c[s.key] || []).slice()
  }));
}

exports.MAX_PER_SCENE = MAX_PER_SCENE;
exports.MAX_CHARS = MAX_CHARS;
exports.PET_SCENES = PET_SCENES;
exports.TALK_SCENES = TALK_SCENES;
exports.clean = clean;
exports.normalizeMap = normalizeMap;
exports.mergePool = mergePool;
exports.addLine = addLine;
exports.removeLine = removeLine;
exports.catalog = catalog;
