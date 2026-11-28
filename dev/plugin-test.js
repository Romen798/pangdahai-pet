/*
 * 插件清单校验测试：好包、缺字段、坏 id、未知权限、host 不兼容、路径穿越、坏 JSON
 * 用法：node dev\plugin-test.js
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const mod = require('../app/plugins/manifest');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-plugin-'));

let pass = 0;
const fails = [];
function check(name, fn) {
  try { fn(); pass++; console.log('ok   ' + name); }
  catch (e) { fails.push(name + ' :: ' + e.message); console.log('FAIL ' + name + ' :: ' + e.message); }
}

// 一份合法清单，各用例只改自己关心的字段
function good(over) {
  return Object.assign({
    id: 'focus-timer',
    name: '番茄钟',
    version: '1.0.0',
    host: '1.x',
    description: '25 分钟专注 + 5 分钟休息',
    author: 'Romen798',
    permissions: ['say', 'timer', 'activity'],
    entry: 'index.js',
    panelCard: 'card.html'
  }, over || {});
}

// 往临时目录写一个插件包
function plugin(dirName, manifest) {
  const dir = path.join(tmp, dirName);
  fs.mkdirSync(dir, { recursive: true });
  if (manifest !== undefined) {
    fs.writeFileSync(path.join(dir, 'manifest.json'), typeof manifest === 'string' ? manifest : JSON.stringify(manifest));
  }
  return dir;
}

check('合法清单通过，字段被收窄成白名单', () => {
  const r = mod.validate(good());
  assert.strictEqual(r.ok, true, r.errors.join('; '));
  assert.strictEqual(r.manifest.id, 'focus-timer');
  assert.deepStrictEqual(r.manifest.permissions, ['say', 'timer', 'activity']);
  assert.deepStrictEqual(Object.keys(r.manifest).sort(),
    ['author', 'description', 'entry', 'host', 'id', 'name', 'panelCard', 'permissions', 'settings', 'version']);
});

check('缺什么报什么，一次列全而不是只报第一个', () => {
  const r = mod.validate({});
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.errors.length, 4, r.errors.join('; '));
  assert.ok(r.errors.join(' ').includes('id'));
  assert.ok(r.errors.join(' ').includes('host'));
});

check('id 不规范时说清规则', () => {
  const cases = ['Focus Timer', '-focus', 'focus_timer', 'a'];
  for (const id of cases) {
    const r = mod.validate(good({ id }));
    assert.strictEqual(r.ok, false, id + ' 本该被拒');
    assert.ok(/id/.test(r.errors.join(' ')), id + ' 的报错没提到 id：' + r.errors.join('; '));
  }
  assert.strictEqual(mod.validate(good({ id: 'a'.repeat(41) })).ok, false);
  assert.strictEqual(mod.validate(good({ id: 'a1' })).ok, true);
});

check('版本号必须是三段数字', () => {
  assert.strictEqual(mod.validate(good({ version: '1.0' })).ok, false);
  assert.strictEqual(mod.validate(good({ version: 'v1.0.0' })).ok, false);
  assert.strictEqual(mod.validate(good({ version: '2.3.4' })).ok, true);
});

check('host 只校验主版本：1.x 收，2.x 拒', () => {
  assert.strictEqual(mod.validate(good({ host: '1.x' })).ok, true);
  assert.strictEqual(mod.validate(good({ host: '1.4' })).ok, true);
  assert.strictEqual(mod.validate(good({ host: '2.x' })).ok, false);
  assert.strictEqual(mod.validate(good({ host: 'latest' })).ok, false);
  assert.strictEqual(mod.hostCompatible('1.x', '1.9.3'), true);
  assert.strictEqual(mod.hostCompatible('1.x', '2.0.0'), false);
});

check('运行时宿主版本参与判定', () => {
  const r = mod.validate(good({ host: '1.x' }), { hostVersion: '2.1.0' });
  assert.strictEqual(r.ok, false);
  assert.ok(r.errors.join(' ').includes('2.1.0'));
});

check('未知权限报错，重复权限去重', () => {
  const bad = mod.validate(good({ permissions: ['say', 'root', 'fs'] }));
  assert.strictEqual(bad.ok, false);
  assert.ok(bad.errors.join(' ').includes('root'));
  const dup = mod.validate(good({ permissions: ['say', 'say', 'timer'] }));
  assert.strictEqual(dup.ok, true);
  assert.deepStrictEqual(dup.manifest.permissions, ['say', 'timer']);
  assert.strictEqual(mod.validate(good({ permissions: 'say' })).ok, false);
});

check('permissions 不写等于什么能力都没有，不是报错', () => {
  const r = mod.validate(good({ permissions: undefined }));
  assert.strictEqual(r.ok, true);
  assert.deepStrictEqual(r.manifest.permissions, []);
});

check('entry 默认 index.js，但不能是绝对路径或跳出目录', () => {
  assert.strictEqual(mod.validate(good({ entry: undefined })).manifest.entry, 'index.js');
  const traps = ['../evil.js', 'C:/evil.js', '/etc/passwd.js', 'sub/../../evil.js', 'index.txt'];
  for (const entry of traps) {
    const r = mod.validate(good({ entry }));
    assert.strictEqual(r.ok, false, entry + ' 本该被拒');
    assert.ok(/entry/.test(r.errors.join(' ')), entry + '：' + r.errors.join('; '));
  }
  assert.strictEqual(mod.validate(good({ entry: 'src/main.js' })).ok, true);
});

check('panelCard 必须是 .html', () => {
  assert.strictEqual(mod.validate(good({ panelCard: 'card.js' })).ok, false);
  assert.strictEqual(mod.validate(good({ panelCard: null })).manifest.panelCard, null);
});

check('不认识的字段给提醒但不算错', () => {
  const r = mod.validate(good({ icon: 'x.png', minimap: true }));
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.warnings.length, 1);
  assert.ok(r.warnings[0].includes('icon'));
});

check('readManifest：缺文件、坏 JSON、超大都能说人话', () => {
  const empty = plugin('empty');
  assert.strictEqual(mod.readManifest(empty).ok, false);
  assert.ok(/没有 manifest\.json/.test(mod.readManifest(empty).errors[0]));

  const broken = plugin('broken', '{"id": "x", }');
  assert.strictEqual(mod.readManifest(broken).ok, false);
  assert.ok(/不是合法 JSON/.test(mod.readManifest(broken).errors[0]));

  const huge = plugin('huge', JSON.stringify(good({ description: 'x'.repeat(40 * 1024) })));
  assert.strictEqual(mod.readManifest(huge).ok, false);
  assert.ok(/上限/.test(mod.readManifest(huge).errors[0]));
});

check('scanPlugins：好坏混装不抛错，坏包连同原因一起列出', () => {
  plugin('p1-ok', good({ id: 'focus-timer' }));
  plugin('p2-bad', good({ id: 'Focus Timer' }));
  plugin('p3-nometa');
  plugin('.hidden', good({ id: 'hidden-one' }));
  fs.writeFileSync(path.join(tmp, 'loose.txt'), 'x');

  const list = mod.scanPlugins(tmp);
  assert.deepStrictEqual(list.map((p) => p.id), ['broken', 'empty', 'focus-timer', 'huge', 'p2-bad', 'p3-nometa']);
  assert.deepStrictEqual(list.filter((p) => p.ok).map((p) => p.id), ['focus-timer']);
  assert.ok(list.every((p) => p.ok || p.errors.length > 0), '坏包必须带原因');
});

/* ================= 宿主：加载 / 受限 ctx / 出错不拖垮桌宠 ================= */

const { PluginHost, PLUGIN_LABEL_MAX, RATE_PER_MIN } = require('../app/plugins/host');
const { PetEngine } = require('../app/petState');

const tmp2 = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-host-'));
let clock = 1000000;
const pushed = [];
const said = [];
function newHost(store, cfgStore, lineStore) {
  const engine = new PetEngine({ now: () => clock });
  const box = store || {};
  const cfg = cfgStore || {};
  const lines = lineStore || {};
  const host = new PluginHost({
    pushPetState: (r, o) => pushed.push({ r, o }),
    petSay: (l) => said.push(l),
    now: () => clock,
    storeGet: (id) => box[id] || {},
    storeSet: (id, obj) => { box[id] = obj; },
    settingsGet: (id) => cfg[id] || {},
    settingsSet: (id, obj) => { cfg[id] = obj; },
    linesGet: (id, scene) => (lines[id] || {})[scene] || []
  });
  host.bind(engine);
  return { host, engine, box, cfg };
}
function write(dirName, manifest, code) {
  const dir = path.join(tmp2, dirName);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(manifest));
  fs.writeFileSync(path.join(dir, 'index.js'), code);
  return dir;
}

check('合法插件：activate 拿到 ctx，只看见申请过的能力', () => {
  const dir = write('ok-plugin', good({ id: 'hello', permissions: ['say', 'activity'] }),
    'exports.activate = (ctx) => { global.__ctx = ctx; return { deactivate() { global.__off = true; } }; };');
  const { host } = newHost();
  const r = host.load(dir);
  assert.strictEqual(r.ok, true, r.errors && r.errors.join(';'));
  assert.strictEqual(global.__ctx.id, 'hello');
  assert.strictEqual(typeof global.__ctx.say, 'function');
  assert.strictEqual(typeof global.__ctx.activity.set, 'function');
  assert.strictEqual(global.__ctx.storage, undefined, '没申请的能力不能出现在 ctx 上');
  assert.strictEqual(host.list().length, 1);
  assert.strictEqual(host.list()[0].status, 'active');
  assert.strictEqual(host.unload('hello'), true);
  assert.strictEqual(global.__off, true, '卸载要调 deactivate');
  assert.strictEqual(host.list().length, 0);
});

check('台词池：默认句和用户自定义混着取，场景能被面板列出来', () => {
  const dir = write('line-plugin', good({ id: 'line-p', permissions: ['say'] }),
    "exports.LINE_SCENES = { start: '开始', done: '完成' };\nexports.activate = (ctx) => { global.__lp = ctx; };");
  const { host } = newHost(null, null, { 'line-p': { start: ['用户写的这句'] } });
  assert.strictEqual(host.load(dir).ok, true);
  const got = [];
  for (let i = 0; i < 20; i++) got.push(global.__lp.lines.pick('start', ['默认这句'], {}));
  assert.ok(got.indexOf('用户写的这句') >= 0, '20 次都没轮到自定义句：' + got.join('|'));
  assert.ok(got.every((t) => t === '默认这句' || t === '用户写的这句'));
  assert.strictEqual(global.__lp.lines.pick('done', ['第 {n} 个完成'], { n: 3 }), '第 3 个完成');
  const meta = host.lineScenes();
  assert.strictEqual(meta.length, 1);
  assert.strictEqual(meta[0].id, 'line-p');
  assert.deepStrictEqual(meta[0].scenes.map((s) => s.key), ['start', 'done']);
  assert.strictEqual(meta[0].scenes[0].label, '开始');
});

check('没申请 activity 的插件：ctx.activity 不存在', () => {
  const dir = write('say-only', good({ id: 'say-only', permissions: ['say'] }),
    'exports.activate = (ctx) => { global.__c2 = ctx; };');
  const { host } = newHost();
  assert.strictEqual(host.load(dir).ok, true);
  assert.strictEqual(global.__c2.activity, undefined);
  assert.strictEqual(typeof global.__c2.say, 'function');
});

check('申请了宿主还没实现的能力：拒绝加载，并说明是哪项', () => {
  const dir = write('want-window', good({ id: 'want-window', permissions: ['window'] }), 'exports.activate = () => {};');
  const { host } = newHost();
  const r = host.load(dir);
  assert.strictEqual(r.ok, false);
  assert.ok(r.errors[0].includes('window'), r.errors[0]);
  assert.strictEqual(host.list().length, 0);
});

check('activate 抛错：标记 failed，宿主不炸，别的插件照常', () => {
  const bad = write('boom', good({ id: 'boom', permissions: ['say'] }), 'exports.activate = () => { throw new Error("我不会写插件"); };');
  const ok = write('fine', good({ id: 'fine', permissions: ['say'] }), 'exports.activate = () => {};');
  const { host } = newHost();
  assert.strictEqual(host.load(bad).ok, false);
  assert.strictEqual(host.load(ok).ok, true);
  const st = host.list().map((p) => p.id + ':' + p.status).sort();
  assert.deepStrictEqual(st, ['boom:failed', 'fine:active']);
});

check('入口没导出 activate：算失败', () => {
  const dir = write('noapi', good({ id: 'noapi', permissions: ['say'] }), 'module.exports = { hello: 1 };');
  const { host } = newHost();
  const r = host.load(dir);
  assert.strictEqual(r.ok, false);
  assert.ok(r.errors[0].includes('activate'));
});

check('activity.set：写进活动层，来源钉死为 plugin，表情不变', () => {
  const dir = write('act', good({ id: 'act', permissions: ['activity'] }),
    'exports.activate = (ctx) => { global.__c3 = ctx; };');
  const { host, engine } = newHost();
  host.load(dir);
  assert.strictEqual(global.__c3.activity.set({ kind: 'focus', label: '专注中', progress: 30 }), true);
  assert.strictEqual(engine.activity.label, '专注中');
  assert.strictEqual(engine.activity.kind, 'focus');
  assert.strictEqual(engine.activity.progress, 30);
  assert.strictEqual(engine.activity.source, 'plugin', '插件改不了来源');
  assert.strictEqual(engine.state, 'idle', '插件没有资格让鲸鱼换脸');
  assert.ok(pushed.length >= 1 && pushed[pushed.length - 1].o.quiet === true, '插件活动要静默推');
  // 插件硬塞 source 也没用
  global.__c3.activity.set({ kind: '什么玩意', label: 'x', source: 'workbuddy' });
  assert.strictEqual(engine.activity.kind, 'custom', '未知 kind 落到 custom');
  assert.strictEqual(engine.activity.source, 'plugin');
});

check('activity.set：文字超长截断，空文字拒收', () => {
  const dir = write('act2', good({ id: 'act2', permissions: ['activity'] }),
    'exports.activate = (ctx) => { global.__c4 = ctx; };');
  const { host, engine } = newHost();
  host.load(dir);
  assert.strictEqual(global.__c4.activity.set({ label: '很'.repeat(80) }), true);
  assert.strictEqual(engine.activity.label.length, PLUGIN_LABEL_MAX);
  assert.strictEqual(global.__c4.activity.set({ label: '   ' }), false);
  assert.strictEqual(global.__c4.activity.set(null), false);
});

check('限流：一分钟内超过 ' + RATE_PER_MIN + ' 次的调用被丢掉', () => {
  const dir = write('spam', good({ id: 'spam', permissions: ['activity'] }),
    'exports.activate = (ctx) => { global.__c5 = ctx; };');
  const { host } = newHost();
  host.load(dir);
  let okCount = 0;
  for (let i = 0; i < RATE_PER_MIN + 5; i++) if (global.__c5.activity.set({ label: 'n' + i })) okCount++;
  assert.strictEqual(okCount, RATE_PER_MIN);
  clock += 61000;   // 过一分钟又恢复
  assert.strictEqual(global.__c5.activity.set({ label: 'again' }), true);
});

check('卸载时清掉插件挂的活动', () => {
  const dir = write('tmp-act', good({ id: 'tmp-act', permissions: ['activity'] }),
    'exports.activate = (ctx) => { ctx.activity.set({ label: "临时" }); };');
  const { host, engine } = newHost();
  host.load(dir);
  assert.ok(engine.activity);
  host.unload('tmp-act');
  assert.strictEqual(engine.activity, null);
});

check('say：没申请就调不到；申请了长度和时长都被卡', () => {
  const dir = write('talky', good({ id: 'talky', permissions: ['say'] }),
    'exports.activate = (ctx) => { ctx.say("你好呀".repeat(30), 999999); ctx.say(""); };');
  const { host } = newHost();
  const before = said.length;
  host.load(dir);
  assert.strictEqual(said.length, before + 1, '空文字不该说');
  assert.strictEqual(said[before].text.length, 60);
  assert.strictEqual(said[before].ms, 8000, '时长上限 8 秒');
  assert.strictEqual(said[before].force, false, '插件不能强闯安静模式');
});

check('同一 id 重复加载：第二份不覆盖第一份', () => {
  const dir = write('dup', good({ id: 'dup', permissions: ['say'] }), 'exports.activate = () => {};');
  const { host } = newHost();
  assert.strictEqual(host.load(dir).ok, true);
  assert.strictEqual(host.load(dir).ok, false);
  assert.strictEqual(host.list().length, 1);
});

check('commands：插件注册按钮，面板能列出来', () => {
  const dir = write('cmd', good({ id: 'cmd', permissions: ['commands'] }),
    'exports.activate = (ctx) => {' +
    '  ctx.commands.register("start", "开始", () => "ok");' +
    '  ctx.commands.register("stop", "停止", () => { throw new Error("不想停"); });' +
    '};');
  const { host } = newHost();
  assert.strictEqual(host.load(dir).ok, true);
  const p = host.list()[0];
  assert.deepStrictEqual(p.commands, [{ id: 'start', label: '开始' }, { id: 'stop', label: '停止' }]);
  assert.deepStrictEqual(host.invoke('cmd', 'start'), { ok: true, result: 'ok' });
  const bad = host.invoke('cmd', 'stop');
  assert.strictEqual(bad.ok, false);
  assert.ok(bad.error.includes('不想停'));
});

check('commands：坏 id / 超 6 个 / 不存在的能力都会失败', () => {
  const dir = write('cmdbad', good({ id: 'cmdbad', permissions: ['commands'] }),
    'exports.activate = (ctx) => {' +
    '  ctx.commands.register("Bad ID", "x", () => {});' +
    '  for (let i = 0; i < 7; i++) ctx.commands.register("c" + i, "按钮" + i, () => {});' +
    '  ctx.storage = true;' +
    '};');
  const { host } = newHost();
  host.load(dir);
  assert.strictEqual(host.list()[0].commands.length, 6, '最多 6 个');
  assert.strictEqual(host.invoke('cmdbad', 'nope').ok, false);
  assert.strictEqual(host.invoke('没有这个插件', 'x').ok, false);
});

check('storage：写完能读回来，重启后还在（同一个抽屉）', () => {
  const dir = write('kv', good({ id: 'kv', permissions: ['storage'] }),
    'exports.activate = (ctx) => {' +
    '  global.__ctx = ctx;' +
    '  ctx.storage.set("count", { n: 3 });' +
    '};');
  const box = {};
  const h1 = newHost(box);
  assert.strictEqual(h1.host.load(dir).ok, true);
  assert.deepStrictEqual(box.kv, { count: { n: 3 } });

  const h2 = newHost(box);
  h2.host.load(dir);
  assert.deepStrictEqual(global.__ctx.storage.get('count'), { n: 3 }, '新宿主读得到上一次的');
  assert.strictEqual(global.__ctx.storage.get('missing', '默认'), '默认');
});

check('storage：坏 key、超大值、超 2KB 总量都写不进去', () => {
  const dir = write('kvbad', good({ id: 'kvbad', permissions: ['storage'] }),
    'exports.activate = (ctx) => {' +
    '  ctx.storage.set("Bad Key", 1);' +
    '  ctx.storage.set("big", "x".repeat(900));' +
    '  for (let i = 0; i < 10; i++) ctx.storage.set("k" + i, "y".repeat(300));' +
    '};');
  const box = {};
  const { host } = newHost(box);
  host.load(dir);
  const saved = box.kvbad || {};
  assert.ok(!('big' in saved), '超长值不写');
  assert.ok(!Object.keys(saved).some((k) => k === 'Bad Key'), '坏 key 不写');
  assert.ok(Object.keys(saved).length <= 6, '总量卡在 2KB，只进了 ' + Object.keys(saved).length + ' 个');
  assert.ok(JSON.stringify(saved).length <= 2048, '抽屉不超 2KB');
});

check('storage：没申请就没有这个抽屉', () => {
  const dir = write('kvno', good({ id: 'kvno', permissions: ['say'] }), 'exports.activate = (ctx) => { global.__ctx = ctx; };');
  const { host } = newHost();
  host.load(dir);
  assert.strictEqual(global.__ctx.storage, undefined);
});

check('settings：清单声明两个数，面板拿到默认值，改完 clamp 并存盘', () => {
  const dir = write('cfg', good({
    id: 'cfg',
    permissions: ['settings'],
    settings: [
      { key: 'a', label: '甲', min: 1, max: 10, default: 3 },
      { key: 'b', label: '乙', min: 0, max: 100, default: 50 }
    ]
  }), 'exports.activate = (ctx) => { global.__cfgctx = ctx; global.__changed = []; ctx.settings.onChange((k, v) => global.__changed.push([k, v])); };');
  const cfg = {};
  const { host } = newHost(null, cfg);
  assert.strictEqual(host.load(dir).ok, true);
  const p = host.list()[0];
  assert.deepStrictEqual(p.settings, [
    { key: 'a', label: '甲', min: 1, max: 10, value: 3 },
    { key: 'b', label: '乙', min: 0, max: 100, value: 50 }
  ]);
  assert.strictEqual(global.__cfgctx.settings.get('a'), 3);
  assert.deepStrictEqual(host.setSetting('cfg', 'a', '99'), { ok: true, value: 10 }, '超过上限就 clamp');
  assert.deepStrictEqual(cfg.cfg, { a: 10, b: 50 });
  assert.strictEqual(host.setSetting('cfg', 'a', 'abc').ok, false);
  assert.strictEqual(host.setSetting('cfg', 'nope', 1).ok, false);
  assert.strictEqual(global.__cfgctx.settings.get('a'), 10, '插件立刻读得到新值');
  assert.deepStrictEqual(global.__changed, [['a', 10]], '改完要通知插件，好回一句话');
});

check('settings：清单写了设置但没申请 settings 能力 → 装不上', () => {
  const dir = write('cfgno', good({ id: 'cfgno', permissions: ['say'], settings: [{ key: 'a', label: '甲', min: 0, max: 5, default: 1 }] }), 'exports.activate = () => {};');
  const { host } = newHost();
  const r = host.load(dir);
  assert.strictEqual(r.ok, false);
  assert.ok(r.errors[0].indexOf('settings') >= 0, r.errors[0]);
});

check('bars：面板柱图最多 14 根，坏数据丢掉', () => {
  const dir = write('bars', good({ id: 'bars', permissions: ['say'] }),
    'exports.activate = (ctx) => {' +
    '  ctx.panel.bars([{ label: "一", value: 2 }, { label: "", value: 3 }, null, { label: "二", value: -1 }]);' +
    '  ctx.panel.bars(Array.from({ length: 20 }, (_, i) => ({ label: "d" + i, value: i })));' +
    '};');
  const { host } = newHost();
  host.load(dir);
  const bars = host.list()[0].bars;
  assert.strictEqual(bars.length, 14, '最多 14 根');
  assert.deepStrictEqual(bars[0], { label: 'd0', value: 0 });
});

check('settings 字段校验：坏 key、重复、min>max、default 越界都拦下', () => {
  const bad = [
    [{ key: 'Bad Key', label: '甲', min: 1, max: 5, default: 1 }],
    [{ key: 'a', label: '甲', min: 1, max: 5, default: 1 }, { key: 'a', label: '乙', min: 1, max: 5, default: 1 }],
    [{ key: 'a', label: '甲', min: 9, max: 5, default: 6 }],
    [{ key: 'a', label: '甲', min: 1, max: 5, default: 99 }]
  ];
  for (const s of bad) {
    const r = mod.validate(good({ settings: s }), { hostVersion: '1.0.0' });
    assert.strictEqual(r.ok, false, JSON.stringify(s));
  }
});
check('番茄钟 1.2：两个设置项、三个按钮、能存计时、能画柱图', () => {
  const dir = path.join(ROOT, 'plugins', 'focus-timer');
  const r = mod.readManifest(dir, { hostVersion: '1.0.0' });
  assert.strictEqual(r.ok, true, r.errors.join(';'));
  assert.deepStrictEqual(r.manifest.permissions, ['activity', 'say', 'commands', 'storage', 'settings']);
  const box = {};
  const cfg = {};
  const { host, engine } = newHost(box, cfg);
  const l = host.load(dir);
  assert.strictEqual(l.ok, true, l.errors && l.errors.join(';'));
  const p = host.list()[0];
  assert.deepStrictEqual(p.commands.map((c) => c.id), ['start', 'stop', 'skip']);
  assert.deepStrictEqual(p.settings, [
    { key: 'focusMin', label: '专注分钟', min: 1, max: 120, value: 25 },
    { key: 'breakMin', label: '休息分钟', min: 1, max: 60, value: 5 }
  ]);
  assert.deepStrictEqual(p.bars, [{ label: new Date().toISOString().slice(5, 10), value: 0 }], '没做过也画一根 0');

  assert.deepStrictEqual(host.setSetting('focus-timer', 'focusMin', 45), { ok: true, value: 45 });
  assert.deepStrictEqual(host.invoke('focus-timer', 'start'), { ok: true, result: '开始专注 45 分钟' });
  assert.strictEqual(engine.activity.label, '专注 45:00');
  assert.ok(box['focus-timer'] && box['focus-timer'].session, '计时立刻落盘');
  assert.strictEqual(box['focus-timer'].session.duration, 45 * 60000);
  host.unload('focus-timer');   // 插件开的是真 interval，用完必须关掉
});

check('喝水提醒：三个设置、三个按钮，喝一杯能记上并刷柱图', () => {
  const dir = path.join(ROOT, 'plugins', 'water-reminder');
  const r = mod.readManifest(dir, { hostVersion: '1.0.0' });
  assert.strictEqual(r.ok, true, r.errors.join(';'));
  const box = {};
  const cfg = {};
  const { host } = newHost(box, cfg);
  assert.strictEqual(host.load(dir).ok, true);
  const p = host.list()[0];
  assert.deepStrictEqual(p.commands.map((c) => c.id), ['drink', 'snooze', 'today']);
  assert.deepStrictEqual(p.settings.map((s) => [s.key, s.value]), [['intervalMin', 60], ['cupMl', 250], ['goalMl', 2000]]);
  assert.deepStrictEqual(host.invoke('water-reminder', 'drink'), { ok: true, result: '今天 1 杯 · 250 / 2000 ml。' });
  assert.strictEqual(box['water-reminder'].water.ml, 250);
  assert.deepStrictEqual(host.list()[0].bars, [{ label: new Date().toISOString().slice(5, 10), value: 250 }]);
  host.unload('water-reminder');   // 插件开的是真 interval，用完必须关掉
});

fs.rmSync(tmp2, { recursive: true, force: true });

console.log('\n---- ' + pass + ' passed, ' + fails.length + ' failed ----');
if (fails.length) { console.log(fails.join('\n')); process.exit(1); }
