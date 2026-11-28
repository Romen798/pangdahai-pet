# 插件示例与安装方法

目录里每个子目录就是一个插件：`manifest.json` + `index.js`。

## 装

把整个插件目录拷到桌宠的 `plugins/` 目录（和 `data.json` 同级），重启桌宠：

```
%APPDATA%\DshPet\plugins\hello-activity\
├── manifest.json
└── index.js
```

装上没装上，看面板里的「插件」卡：`名字 版本 · 申请的能力`，没装上会直接写原因。

## manifest.json

| 字段 | 必填 | 说明 |
|---|---|---|
| `id` | 是 | 小写字母/数字/短横线，2–40 位，唯一 |
| `name` | 是 | 面板上显示的名字，≤24 字 |
| `version` | 是 | `主.次.修` |
| `host` | 是 | 兼容的宿主大版本，写 `1.x` |
| `permissions` | 否 | 想要的能力数组。**宿主 1.x 只实现了 `say`、`activity`**，申请别的会装不上 |
| `entry` | 否 | 入口文件，默认 `index.js` |
| `panelCard` | 否 | 面板卡片 HTML，1.x 还没接，先别用 |
| `description` / `author` | 否 | 面板里展示 |

## index.js

```js
exports.activate = function (ctx) {
  // 装上时调一次。ctx 只有你在 permissions 里申请过的能力
  ctx.activity.set({ kind: 'focus', label: '专注中', progress: 30, ttlMs: 25000 });
  ctx.say('开始专注。', 3000);

  return {
    deactivate() { ctx.activity.clear(); }   // 卸载时宿主会调
  };
};
```

### `ctx.activity`

- `set({ kind, label, progress?, ttlMs? })`
  - `kind`：`code / build / test / search / wait / chat / focus / done / custom`，不认识的一律落到 `custom`
  - `label`：≤40 字，超了截断；空字符串直接拒收
  - `progress`：0–100，不传就不显示进度条
  - `ttlMs`：≤5 分钟，到了自动消失；不传 30 秒
- `clear()` 清掉活动
- 来源一律记为「插件」，插件改不了；表情不会因为插件动
- **限流**：每个插件每分钟最多 60 次调用，超了这次直接丢

### `ctx.say(text, ms)`

- ≤60 字；时长 1.2–8 秒
- 安静模式下会被吞掉（插件没有 `force`）

## 在面板上挂按钮（`commands`）

申请 `commands` 权限后，插件可以注册最多 6 个按钮，面板「插件」卡会逐个画出来：

```js
ctx.commands.register('start', '开始专注', () => session.start());
ctx.commands.register('stop', '停止', () => session.stop());
```

- id 只能用小写字母/数字/短横线；label ≤12 字
- 点击后宿主调 `fn()`，返回值会原样回给面板；抛错只会让这个按钮报错，不影响桌宠
- 现在没有参数、没有返回值协议，够用就好

## 自己的小抽屉（`storage`）

申请 `storage` 后拿到 `ctx.storage`，宿主把键值写进 `data.json` 的 `plugins.<id>`，重启还在：

```js
const left = ctx.storage.get('left', 0);
ctx.storage.set('left', left + 1);
ctx.storage.remove('left');
```

- key 只能是小写字母/数字/`._-`，≤32 字；单个值 ≤800 字符、整个抽屉 ≤2 KB
- 写失败（超限/坏 key）返回 `false`，不会抛错
- 值必须是能 JSON 序列化的；读出来是副本，改它不会污染抽屉

## 让面板画设置框（`settings`）

在清单里声明 `settings`，面板会自动画数字输入框，宿主负责 clamp 和落盘（`data.json` 的 `pluginSettings.<id>`）：

```json
"permissions": ["settings"],
"settings": [
  { "key": "focusMin", "label": "专注分钟", "min": 1, "max": 120, "default": 25 }
]
```

插件里用 `ctx.settings.get('focusMin')` / `ctx.settings.all()` 读，改完立刻生效（当前这一段不会跳，下一段用新值）。
一个插件最多 4 项，只支持 `number`。

## 面板小柱图（`ctx.panel.bars`）

```js
ctx.panel.bars([{ label: '11-27', value: 3 }, { label: '11-28', value: 1 }]);
```

最多 14 根，标签 ≤8 字，值取整到 0–9999；面板按最大值缩放画成迷你柱图，0 也会留一根短柱。

## 台词池（`ctx.lines`）

插件把每个说话场景的默认句子传给宿主，宿主负责「默认 + 用户在面板台词库里加的句子」混着挑，并保证同一场景不连着重复：

```js
exports.LINE_SCENES = { start: '开始专注', complete: '完成一个' };   // 面板会列出这两个场景
exports.LINES = {
  start: ['开始专注。', '这 {min} 分钟归你。'],
  complete: ['第 {n} 个番茄到手。']
};   // 可选：面板「默认台词」会列出来，点一句能试说

const line = ctx.lines.pick('start', exports.LINES.start, { min: 25 });
ctx.say(line, 4500);
```

`LINE_SCENES` 的 key 就是 `pick` 的第一个参数；句子里的 `{min}`、`{n}` 这类占位符由插件传的第三个参数填。
导出 `LINES` 不是必须的，但导出了面板才能把默认句列出来试听；不导出就只列场景。
每个场景用户最多加 8 句、单句 60 字。

## 自带的两个真插件

`plugins/focus-timer`：专注/休息分钟在面板里自己填（默认 25 + 5），徽标显示 `专注 18:40` 和进度条，
休息时带今日番茄数 `休息 04:12 · 🍅3`；面板卡里有近 7 天番茄数小柱图；计时每分钟落盘，重启后接着倒计时。

`plugins/water-reminder`：按间隔喊你喝水（默认 60 分钟、一杯 250 ml、目标 2000 ml，都能在面板改）；
提醒时挂一条 `喝水 750/2000 ml` 徽标；按钮是「喝一杯 / 延后 10 分 / 今日」；
记今日杯数、近 14 天喝水量并在面板画 7 天柱图；23:00–07:00 不主动喊。

装法同上，把目录拷到 `%APPDATA%\desktop-pet\plugins\`。



