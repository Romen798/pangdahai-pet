/*
 * 用真宿主 + 真状态机跑一遍番茄钟：命令、徽标、落盘、卸载。
 * 用法：node dev\focus-e2e.js <repo-root>
 */
const path = require('path');
const ROOT = process.argv[2];
const { PluginHost } = require(path.join(ROOT, 'app/plugins/host'));
const { PetEngine } = require(path.join(ROOT, 'app/petState'));
const engine = new PetEngine();
const said = [];
const box = {};
const host = new PluginHost({
  pushPetState: () => {},
  petSay: (l) => said.push(l.text),
  log: (m) => console.log('log:', m),
  storeGet: (id) => box[id] || {},
  storeSet: (id, obj) => { box[id] = obj; }
});
host.bind(engine);
host.loadAll(path.join(ROOT, 'plugins'));
const p = host.list()[0];
console.log('plugin:', p.id, p.name, 'commands=', p.commands.map((c) => c.label).join('/'));
console.log('start25 ->', JSON.stringify(host.invoke('focus-timer', 'start25')));
console.log('badge   ->', JSON.stringify(engine.snapshot().activity));
console.log('data    ->', JSON.stringify(box['focus-timer'].session));
console.log('stop    ->', JSON.stringify(host.invoke('focus-timer', 'stop')));
console.log('badge after stop ->', JSON.stringify(engine.snapshot().activity));
console.log('session cleared  ->', JSON.stringify(box['focus-timer'].session));
console.log('state stays ->', engine.snapshot().state);
host.unloadAll();
process.exit(0);
