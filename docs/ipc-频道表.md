# IPC 频道表（契约）

> 冻结于 `main @ 2b6aa1d`：IPC 注册已从 `main.js` 抽到 `app/ipc.js` 的 `registerIpc(ctx)`。
> 本表是**契约**。改频道 = 改本表，三处必须同时改：`app/ipc.js`、`app/preload.js`、`dev/ipc-test.js`。

## 0. 四条铁律

1. **只有 `app/ipc.js` 注册频道。** `main.js` 里不出现 `ipcMain`。新增频道改 `ipc.js` + `preload.js`，不动 `main.js`。
2. **ctx 里的状态一律 getter。** `ctx.petWin` / `ctx.engine` 是函数不是值——窗口随时创建销毁，注册时拷快照会永远拿到 `null`。
3. **渲染端只报告发生了什么，判定全在主进程。** `pet:event` 是唯一的状态入口，别在渲染端写业务判断，否则接 WorkBuddy、闹钟、系统事件时逻辑会分裂成两份。
4. **频道名不加新前缀。** 现有 `skin: / state: / pet: / game: / ring: / app:` 六组够用，插件不要自己造前缀（插件走 `ctx`，不直接开频道，见 M1 插件线）。

---

## 1. 渲染端 → 主进程（28 条）

`invoke` 有返回值，自动 await；`send` 单向，拿不到结果也不该需要。

### 1.1 存档与设置

| 频道 | 方式 | 入参 | 返回 | 调用方 |
|---|---|---|---|---|
| `state:get` | invoke | 无 | `{ alarms, settings, pet }` | `panel.js` |
| `state:set` | send | `{ alarms?, settings? }` | 无 | `panel.js` |
| `setting:set` | send | `(k: string, v: any)` | 无 | `panel.js` |

- `state:get` 会先跑 `ensurePetDay()`，跨天时顺手做日切，调用方不用自己判断日期。
- `setting:set` 的特殊键：`autoStart` 会调用 `app.setLoginItemSettings`；`quiet` / `clickThrough` 走单独分支（除了落盘，还要通知桌宠并立刻重设窗口穿透）；其余键写完一律 `saveData()` + 刷托盘 + 通知面板 `state:changed`。
- 为什么 `quiet` / `clickThrough` 不新开频道：铁律第 4 条不许加前缀。它们本质就是设置项，多两个频道只是多两份契约。

### 1.2 桌宠

| 频道 | 方式 | 入参 | 返回 | 调用方 |
|---|---|---|---|---|
| `pet:state:get` | invoke | 无 | 快照 `{state, mood, line, ts}` | `pet.js` |
| `pet:event` | invoke | `(type, payload)` | `{ changed, state, mood, line }` | `pet.js` |
| `pet:ask` | invoke | `text`（截 200 字） | 见下 | `pet.js` |
| `pet:feed` | invoke | 无 | `{ pet }` | `panel.js` |
| `name:set` | invoke | `raw` | `{ name, changed }` | `panel.js` |
| `skin:metrics` | invoke | 无 | 图层量测结果 | `pet.js` |

- `engine` 未就绪时 `pet:state:get` 返回兜底 `{ state: 'idle', mood: 60, line: '', ts }`，不抛错。
- `pet:event` 的 `type` 白名单由 `petState` 决定，渲染端不要自己枚举。`poke` 有计数：10/25/50/100 次会说一句，每 5 次落盘一次。
- `pet:ask` 返回两种形态：
  - 派活成功：`{ ok: true, task: true, id, ack }`
  - 闲聊成功：`{ ok: true, reply }`
  - 失败：`{ ok: false, offline: true, reason }`。派活侧 `reason` ∈ `EMPTY | NOT_READY | TASK_UNSUPPORTED | TASK_<原因>`；闲聊侧 ∈ `EMPTY | DISABLED | BUSY | COOLDOWN | UNKNOWN`。
  - 两个 `reason` 空间不共用，别在一个 `switch` 里合并处理。
- `name:set` 走 `normalizeName`，名字没变时 `changed: false` 且不说话。
- `skin:metrics` 的量测实现在 `skin.js`，主进程和 `dev/` 测试共用同一份。

### 1.3 小游戏

| 频道 | 方式 | 入参 | 返回 | 调用方 |
|---|---|---|---|---|
| `game:open` | invoke | 无 | `true` | `panel.js` |
| `game:info` | invoke | 无 | `{ best, name }` | `game.js` |
| `game:result` | invoke | `{ score }` | `{ best }` | `game.js` |
| `game:close` | send | 无 | 无 | `game.js` |

- `game:result` 的 `score` 会被夹到 `0..999` 并取整，**不要在渲染端做 clamp**，两边都做会出现「界面显示 12、存档存 999」的分裂。
- 台词分档：`>=15` 手挺稳 / `>=8` 凑合 / 其余 再来一局。

### 1.4 外观

| 频道 | 方式 | 入参 | 返回 | 调用方 |
|---|---|---|---|---|
| `appearance:get` | invoke | 无 | `{ skin, outfit, skins, outfits }` | `panel.js`、`pet.js` |
| `appearance:set` | send | `{ skin?, outfit? }` | 无 | `panel.js` |

### 1.5 WorkBuddy 桥

| 频道 | 方式 | 入参 | 返回 | 调用方 |
|---|---|---|---|---|
| `bridge:config` | send | `{ host?, port? }` | 无 | `panel.js` |
| `bridge:check` | invoke | 无 | `probe` 结果 | `panel.js` |

- `bridge:config` 会落盘，然后 `syncChatConfig()` 重建对话客户端；若桥已启用则 `stop()` + `start()` 重启。
- `bridge:check` 超时 2.5 秒，失败也返回对象（`ok: false`），不 reject。

### 1.5b 插件

| 频道 | 方式 | 入参 | 返回 | 调用方 |
|---|---|---|---|---|
| `plugin:list` | invoke | 无 | `Array<{ id, name, version, description, permissions, status, error }>` | `panel.js` |

- 只读。`status` 为 `active` / `failed`；`failed` 的 `error` 是能直接显示的人话。
- 开关插件、安装卸载走 M2，不在 28 条里。

### 1.6 窗口与拖动

| 频道 | 方式 | 入参 | 返回 | 调用方 |
|---|---|---|---|---|
| `drag:start` | send | 无 | 无 | `pet.js` |
| `drag:end` | send | 无 | 无 | `pet.js` |
| `panel:open` | send | 无 | 无 | `pet.js` |
| `panel:close` | send | 无 | 无 | `panel.js` |
| `pet:context` | send | 无 | 无 | `pet.js` |
| `pet:passthrough` | send | `ignore: boolean` | 无 | `pet.js`（每次 `mousemove`） |
| `pet:hide` | send | 无 | 无 | **无调用方（死接口）** |

- `drag:start` 记下光标与窗口的基准点，`drag:end` 把窗口位置写回 `settings.petX/petY` 并落盘。**必须成对发**，只发 `start` 会导致下次拖动偏移。
- `pet:context` 弹的是**托盘菜单**，不是新菜单，位置由系统决定。
- `pet:passthrough` 是条高频频道（鼠标每动一下都可能发），语义是「我这个窗口要不要让开」：
  - `true` = 整体穿透并带 `forward: true`，把 `mousemove` 转发给渲染端——少了 `forward`，穿透后就再也收不到事件，桌宠变成点不动的贴图；
  - `false` = 恢复交互，否则点不到她；
  - 用户把 `settings.clickThrough` 关掉时，主进程**忽略**一切 `true`，强设 `false`。否则渲染端还在喊，这个开关就关不掉。
  - 渲染端用「鼠标坐标是否落在 `.stage` 的矩形内（内缩一成，避开透明四角）」判断，不是像素级 alpha；宁可多让一点，也不要截走桌面上的点击。

### 1.7 响铃与退出

| 频道 | 方式 | 入参 | 返回 | 调用方 |
|---|---|---|---|---|
| `ring:snooze` | send | `id` | 无 | `ring.html` |
| `ring:dismiss` | send | 无 | 无 | `ring.html` |
| `app:quit` | send | 无 | 无 | `panel.js` |

- `ring:snooze` 把该闹钟的 `snoozeTs` 设为 `+5 分钟` 后关窗；`id` 找不到时只关窗，不报错。
- `app:quit` 会先 `app.isQuitting = true`，避免关窗被 `close` 事件拦下变成「最小化到托盘」。

---

## 2. 主进程 → 渲染端（广播）

这些不在 28 条里（不需要处理器），但**同样属于契约**：改载荷等于改界面。

| 频道 | 载荷 | 发给 | 时机 |
|---|---|---|---|
| `pet:state` | 快照 `{changed, state, mood, line, ts}` | 桌宠 | 状态变化、引擎 tick |
| `pet:say` | `{ text, ms, ... }` | 桌宠 | 说话（气泡） |
| `pet:fx` | `{ kind }` | 桌宠 | 特效，目前只有 `hearts` |
| `pet:ask:open` | 无 | 桌宠 | 托盘点了「跟她说话」 |
| `pet:name` | `{ name }` | 桌宠、游戏、面板 | 改名后广播（逐个窗口 push） |
| `appearance` | 外观对象 | 桌宠、面板 | 换肤/换装 |
| `state:changed` | 无 | 桌宠、面板 | 存档层变了，让窗口重拉 |
| `cursor` | `{ x, y }` | 桌宠 | 主循环里跟光标 |
| `alarm:fire` | 闹钟对象 | 响铃窗 | 到点 |
| `game:best` | `{ best }` | 面板 | 出新纪录 |

约定：广播一律 `try/catch` 包住 `send`，窗口正在销毁时忽略，**不要**因为发送失败去 `quit` 或重建窗口。

---

## 3. `ctx` 契约（`registerIpc(ctx)` 要什么）

新增频道想拿新能力，先加到这里，再在 `main.js` 里装配。

| 名字 | 形态 | 用途 |
|---|---|---|
| `data` | getter | 存档对象（`alarms` / `settings` / `pet`） |
| `petWin` `panelWin` `gameWin` `tray` | getter | 窗口与托盘，可能为 `null` |
| `engine` `talker` `tasker` `chat` `bridge` | getter | 状态机、说话器、任务器、对话、桥 |
| `chatLog` | 引用 | 最近 5 轮对话，`pet:ask` 会写 |
| `dragState` | getter + 可写 | 拖动基准点 |
| `gameLine` | 可写 | 小游戏结算台词，避免重复算 |

函数（按引用传，不走 getter）：`saveData` `ensurePetDay` `petSay` `pushPetState` `sendFx` `feedPet` `refreshTrayMenu` `petName` `applyPetName` `openGame` `openPanel` `dismissRing` `currentAppearance` `setAppearance` `setBridgeEnabled` `syncChatConfig` `shortText` `setQuiet` `setClickThrough`

---

## 4. 加一个新频道的清单

1. `app/ipc.js`：`ipcMain.handle('x:y', ...)` 或 `ipcMain.on('x:y', ...)`
2. `app/preload.js`：`invoke` ↔ `handle`，`send` ↔ `on`，命名对得上
3. `dev/ipc-test.js`：`EXPECT` 列表加一行（频道数、方式都要对）
4. 本表加一行
5. 本地 `cd app && npm test`，CI 也会跑 6 组 62 条断言

**漏第 2 步**的后果是渲染端调用静默失败（`undefined is not a function`），CI 里 `dev/ipc-test.js` 会拦住。
**漏第 3 步**的后果是有人悄悄改名，界面白屏但测试全绿——所以频道表是冻结的。

---

## 5. 已知问题（2026-11-28 核对）

| 问题 | 影响 | 建议 |
|---|---|---|
| `pet:hide` 无人调用 | 死接口，占一条契约 | 要么面板加「隐藏桌宠」，要么删掉 |
| `pet:alarm` 发给桌宠，但 `preload` 没暴露 | 桌宠收不到闹钟提醒（响铃窗是另一条路） | 确认是否需要，不需要就删发送端 |
| `setBridgeEnabled` 传进了 `ctx` 但没用 | 无功能影响，容易误导 | 下一单清理 |
| 频道没有统一前缀规则 | `pet:` 和 `state:` 语义有重叠（`pet:state:get` vs `state:get`） | 冻结现状，不重命名，避免破坏渲染端 |
