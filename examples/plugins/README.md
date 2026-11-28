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
