const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  getState: () => ipcRenderer.invoke('state:get'),
  setState: (s) => ipcRenderer.send('state:set', s),
  skinMetrics: () => ipcRenderer.invoke('skin:metrics'),

  onCursor: (cb) => ipcRenderer.on('cursor', (e, p) => cb(p)),
  onAlarm: (cb) => ipcRenderer.on('alarm:fire', (e, a) => cb(a)),
  onStateChanged: (cb) => ipcRenderer.on('state:changed', () => cb()),

  // 状态机：渲染端上报事件，主进程推结果
  petEvent: (type, payload) => ipcRenderer.invoke('pet:event', type, payload),
  petStateGet: () => ipcRenderer.invoke('pet:state:get'),
  petAsk: (text) => ipcRenderer.invoke('pet:ask', text),
  onPetState: (cb) => ipcRenderer.on('pet:state', (e, s) => cb(s)),
  onAskOpen: (cb) => ipcRenderer.on('pet:ask:open', () => cb()),
  onSay: (cb) => ipcRenderer.on('pet:say', (e, p) => cb(p)),
  onFx: (cb) => ipcRenderer.on('pet:fx', (e, p) => cb(p)),
  onSwim: (cb) => ipcRenderer.on('pet:swim', (e, p) => cb(p)),

  dragStart: () => ipcRenderer.send('drag:start'),
  dragEnd: () => ipcRenderer.send('drag:end'),

  openPanel: () => ipcRenderer.send('panel:open'),
  closePanel: () => ipcRenderer.send('panel:close'),
  petMenu: () => ipcRenderer.send('pet:context'),
  hidePet: () => ipcRenderer.send('pet:hide'),

  snooze: (id) => ipcRenderer.send('ring:snooze', id),
  dismiss: () => ipcRenderer.send('ring:dismiss'),

  setSetting: (k, v) => ipcRenderer.send('setting:set', k, v),
  appearanceGet: () => ipcRenderer.invoke('appearance:get'),
  petFeed: () => ipcRenderer.invoke('pet:feed'),
  gameOpen: () => ipcRenderer.invoke('game:open'),
  gameInfo: () => ipcRenderer.invoke('game:info'),
  gameResult: (r) => ipcRenderer.invoke('game:result', r),
  gameClose: () => ipcRenderer.send('game:close'),
  onGameBest: (cb) => ipcRenderer.on('game:best', (e, p) => cb(p)),
  setName: (name) => ipcRenderer.invoke('name:set', name),
  onName: (cb) => ipcRenderer.on('pet:name', (e, p) => cb(p)),
  appearanceSet: (patch) => ipcRenderer.send('appearance:set', patch),
  onAppearance: (cb) => ipcRenderer.on('appearance', (e, a) => cb(a)),
  bridgeSetConfig: (cfg) => ipcRenderer.send('bridge:config', cfg),
  bridgeCheck: () => ipcRenderer.invoke('bridge:check'),
  pluginList: () => ipcRenderer.invoke('plugin:list'),
  pluginCommand: (id, cmdId) => ipcRenderer.invoke('plugin:command', id, cmdId),
  pluginSetting: (id, key, value) => ipcRenderer.invoke('plugin:setting', id, key, value),
  lineCatalog: () => ipcRenderer.invoke('lines:catalog'),
  lineAdd: (scope, scene, text) => ipcRenderer.invoke('lines:add', scope, scene, text),
  lineAddMany: (scope, scene, texts) => ipcRenderer.invoke('lines:add-many', scope, scene, texts),
  lineRemove: (scope, scene, index) => ipcRenderer.invoke('lines:remove', scope, scene, index),
  lineExport: () => ipcRenderer.invoke('lines:export'),
  lineImport: (payload) => ipcRenderer.invoke('lines:import', payload),
  lineSay: (scope, scene, text) => ipcRenderer.invoke('lines:say', scope, scene, text),
  // 穿透由桌宠按"鼠标在不在她身上"自己喊；安静模式走现成的 setSetting
  petPassthrough: (ignore) => ipcRenderer.send('pet:passthrough', ignore),
  quit: () => ipcRenderer.send('app:quit')
});
