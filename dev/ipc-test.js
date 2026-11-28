/*
 * IPC 频道契约测试：抽离到 app/ipc.js 之后，确保频道一个不多一个不少，
 * 且 preload 里暴露的每个 invoke/send 都有对应处理器（否则渲染端点下去会静默失效）
 * 用法：node dev\ipc-test.js
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');

const ROOT = path.join(__dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-ipc-'));

// 用假的 electron 把 main.js 整个模块体跑起来：能顺带查出 ctx 里漏了哪个名字
const handled = {};
const listed = {};
const fake = {
  app: {
    commandLine: { appendSwitch() {} },
    getPath: () => tmp,
    getAppPath: () => ROOT,
    requestSingleInstanceLock: () => true,
    on() {},
    whenReady: () => new Promise(() => {}), // 永不 resolve：不进入建窗口、起循环
    quit() {},
    setLoginItemSettings() {}
  },
  ipcMain: {
    handle: (ch, fn) => { handled[ch] = fn; },
    on: (ch, fn) => { listed[ch] = fn; }
  },
  screen: {
    getPrimaryDisplay: () => ({ bounds: { x: 0, y: 0, width: 1920, height: 1080 } }),
    getCursorScreenPoint: () => ({ x: 0, y: 0 })
  },
  BrowserWindow: function () {},
  Tray: function () {},
  Menu: { buildFromTemplate: () => ({}) },
  nativeImage: { createFromPath: () => null, createEmpty: () => ({}) }
};
const origLoad = Module._load;
Module._load = function (request) {
  if (request === 'electron') return fake;
  return origLoad.apply(this, arguments);
};

let pass = 0;
const fails = [];
function check(name, fn) {
  try { fn(); pass++; console.log('ok   ' + name); }
  catch (e) { fails.push(name + ' :: ' + e.message); console.log('FAIL ' + name + ' :: ' + e.message); }
}

// 冻结的频道表：增删频道必须同时改这里和 preload.js，防止改名后渲染端静默失效
const EXPECT = {
  handle: [
    'skin:metrics', 'state:get', 'pet:feed', 'pet:state:get', 'pet:event', 'pet:ask',
    'name:set', 'game:open', 'game:info', 'game:result', 'appearance:get', 'bridge:check'
  ],
  on: [
    'state:set', 'setting:set', 'appearance:set', 'bridge:config',
    'drag:start', 'drag:end', 'panel:open', 'panel:close', 'pet:hide', 'pet:context',
    'ring:snooze', 'ring:dismiss', 'game:close', 'app:quit'
  ]
};

check('main.js 能加载，且注册了 26 个频道', () => {
  require('../app/main.js');
  assert.strictEqual(Object.keys(handled).length, 12, 'handle 数量不对');
  assert.strictEqual(Object.keys(listed).length, 14, 'on 数量不对');
});

check('handle 频道与契约表一致', () => {
  assert.deepStrictEqual(Object.keys(handled).sort(), EXPECT.handle.slice().sort());
});

check('on 频道与契约表一致', () => {
  assert.deepStrictEqual(Object.keys(listed).sort(), EXPECT.on.slice().sort());
});

check('没有同名频道同时注册 handle 和 on', () => {
  const dupe = Object.keys(handled).filter((ch) => listed[ch]);
  assert.deepStrictEqual(dupe, []);
});

check('preload 暴露的每个 invoke/send 都有处理器', () => {
  const src = fs.readFileSync(path.join(ROOT, 'app', 'preload.js'), 'utf8');
  const used = [];
  for (const m of src.matchAll(/ipcRenderer\.(invoke|send)\('([^']+)'/g)) used.push([m[1], m[2]]);
  assert.ok(used.length > 20, 'preload 里没抓到频道，正则可能失效');
  const naked = used.filter((kv) => !(kv[0] === 'invoke' ? handled : listed)[kv[1]]).map((kv) => kv[1]);
  assert.deepStrictEqual(naked, [], 'preload 用了但主进程没接：' + naked.join(', '));
});

const e = {};
const data = () => JSON.parse(fs.readFileSync(path.join(tmp, 'data.json'), 'utf8'));

check('state:get 返回 alarms/settings/pet 三段', () => {
  const r = handled['state:get'](e);
  assert.ok(Array.isArray(r.alarms));
  assert.ok(r.settings && typeof r.settings.mute === 'boolean');
  assert.ok(r.pet && typeof r.pet.pokes === 'number');
});

check('game:result 记最高分并封顶 999', () => {
  assert.strictEqual(handled['game:result'](e, { score: 12 }).best, 12);
  assert.strictEqual(handled['game:result'](e, { score: 5000 }).best, 999);
  assert.strictEqual(handled['game:result'](e, { score: 'x' }).best, 999);
  assert.strictEqual(data().pet.games, 3);
});

check('setting:set 落盘，panel 不在也不报错', () => {
  listed['setting:set'](e, 'mute', true);
  assert.strictEqual(data().settings.mute, true);
  listed['setting:set'](e, 'mute', false);
  assert.strictEqual(data().settings.mute, false);
});

check('pet:feed 受 20 秒冷却限制，第二次不再加数', () => {
  const first = handled['pet:feed'](e).pet.feeds;
  const second = handled['pet:feed'](e).pet.feeds;
  assert.strictEqual(first, 1);
  assert.strictEqual(second, first, '连喂不该累加');
});

check('窗口不在时，窗口类频道不崩', () => {
  listed['drag:end'](e);
  listed['panel:close'](e);
  listed['game:close'](e);
  listed['ring:dismiss'](e);
  listed['pet:hide'](e);
  listed['pet:context'](e);
});

fs.rmSync(tmp, { recursive: true, force: true });

console.log('\n---- ' + pass + ' passed, ' + fails.length + ' failed ----');
if (fails.length) { console.log(fails.join('\n')); process.exit(1); }
