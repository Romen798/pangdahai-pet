const path = require('path');
const ROOT = process.argv[2];
const { PluginHost } = require(path.join(ROOT, 'app/plugins/host'));
const { PetEngine } = require(path.join(ROOT, 'app/petState'));
const engine = new PetEngine();
const host = new PluginHost({
  pushPetState: (r, o) => console.log('push quiet=%s activityChanged=%s state=%s', !!(o && o.quiet), r.activityChanged, r.state),
  petSay: (l) => console.log('say:', l.text),
  log: (m) => console.log('log:', m)
});
host.bind(engine);
const res = host.loadAll(path.join(ROOT, 'examples', 'plugins'));
console.log('loadAll =>', JSON.stringify(res.map((r) => ({ ok: r.ok, id: r.id }))));
setTimeout(() => {
  console.log('activity =>', JSON.stringify(engine.snapshot().activity));
  console.log('state =>', engine.snapshot().state);
  console.log('list =>', JSON.stringify(host.list()));
  host.unloadAll();
  console.log('after unload activity =>', JSON.stringify(engine.snapshot().activity));
}, 10500);
