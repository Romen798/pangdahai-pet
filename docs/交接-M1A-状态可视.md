# 交接卡 · M1-A 状态可视化 v2

> 分支：`feat/state-v2`　关联：`docs/优化路线与分工.md` 第 1、2、5.1 节
> 状态：可演示、测试通过；代码在本地工作树，补丁另存 `docs/M1A-代码变更.patch`（未入库），GitHub 认证恢复后提交。

## 1. 做了什么

把「情绪」和「在干什么」拆成两层：

- `state` 还是原来 8 个，管表情和动作，优先级逻辑没动。
- 新增 `activity`，管头顶徽标和面板「现在」卡，独立 TTL，不参与抢占。
- 桌宠头顶出现一个 22px 小徽标，按活动类型换字形与颜色，`pointer-events:none`，不挡点击。
- 面板顶部新增「现在」卡：情绪、活动文字、已持续多久、来源（WorkBuddy / 任务 / 插件 / 本地）。
- 面板打开着也能实时更新，不用重新打开。

## 2. 改了什么文件

| 文件 | 改动 |
|---|---|
| `app/petState.js` | 新增 activity 归一化、TTL、`activityChanged`、idle 30 秒清空；`remote` 支持 `activity` |
| `app/petBridge.js` | 把远端 `activity` 透传；去重 key 带上 activity，避免状态没变时漏更新 |
| `app/main.js` | `pushPetState` 放行 `activityChanged`；同时推给面板；loop 里也认活动过期 |
| `app/pet.js` | 徽标渲染；状态没变时不再 remove/add 状态类，避免动画每 30 秒重播 |
| `app/pet.html` | 徽标 DOM + 22px 样式 + 各活动字形/颜色 |
| `app/panel.html` | 新增「现在」卡与状态点样式 |
| `app/panel.js` | 渲染情绪/活动/时长/来源；订阅 `pet:state` |
| `dev/state-test.js` | 新增 8 条活动层断言，总数 22 |
| `dev/state-demo-server.js` | 新增：假的 `/feilu/state`，用来本地验证徽标 |

没有动 `app/plugins/**`、`app/preload.js`、`package.json`。

## 3. 接口变化

新增/扩展的字段只有这些，其他保持原样：

```js
snapshot() => {
  state, mood, line, ts,
  activity: null | {
    kind,        // code|build|test|search|wait|chat|focus|done|custom
    label,       // ≤60 字
    progress,    // null | 0-100
    source,      // workbuddy|task|plugin|local
    since        // 这个活动第一次出现的时间
  }
}
```

- `push('remote', { state, message, activity })`：有 `activity` 字段才处理；没有就保持原活动，兼容老接口。
- 结果对象多一个 `activityChanged`：只换徽标时置真，`changed` 仍表示情绪状态变化。
- `pet:state` 现在也会发给面板窗口（以前只发桌宠窗口）。

## 4. 最短验证路径

```powershell
# 1) 纯逻辑
node dev\state-test.js
# 预期：22 passed, 0 failed

# 2) 视觉（另开一个用户目录，不影响正在运行的桌宠）
$env:DSH_DEMO_KIND='build'; node dev\state-demo-server.js
# 另开一个终端：
& 'C:\Users\鲸智\AppData\Local\DshPet\runtime\electron.exe' `
  'C:\Users\鲸智\Desktop\dsh\app' `
  --user-data-dir="$env:TEMP\dsh-m1a-user"
```

需要在 `%TEMP%\dsh-m1a-user\data.json` 里把 `settings.bridge` 指向 `127.0.0.1:7451` 并 `enabled:true`，`petX/petY` 设成 30，方便截图。预期：鲸鱼头顶出现「⚙ 正在构建桌宠」，面板「现在」卡显示「干活 / 正在构建桌宠 / WorkBuddy · 40% / N 秒」。

## 5. 已知问题 / 这轮没做

- 徽标实际 22px，比文档原来写的 18px 大 4px；小字号在透明背景上可读性差，优先可读。
- `progress` 只在面板和 tooltip 里显示，徽标本身没画进度环。
- `source` 目前只有 `workbuddy` 会真的写进来；任务、闹钟、插件要等 M2 接线。
- 面板只显示活动的持续时长，不显示情绪状态持续了多久（快照里没有 `stateSince`）。
- 没有「隐藏徽标」的设置开关，默认只要有活动就显示。
- 没做点击穿透、大小/透明度，那些属于 M2/M3。
- 长标签会被截断成省略号，tooltip 里是全文。

## 6. 想请对方重点看

1. `activityChanged` 这个语义是否够插件宿主用：插件设置活动时，宿主能不能只转发徽标、不重播表情？
2. `activity.kind` 白名单够不够：番茄钟会用到 `focus` 和 `done`，如果还需要 `break` 之类，现在提，别等 M2 再改。
3. `source` 用字符串还是枚举：我暂定字符串，插件可以写自己的来源名。
4. `pet:state` 多发一份给面板，会不会和插件宿主的事件流重复？如果重复，M2 接线时二选一。

## 7. 设计取舍

- **为什么不把活动塞进 state**：塞进去就要给每个活动配优先级，`build` 和 `test` 谁高？最后会变成 20 个状态的排序题。拆开后，情绪只回答「她现在什么心情」，活动只回答「她在干什么」，两边都能独立演化。
- **为什么 TTL 必须存在**：WorkBuddy 断线时不会发「我停了」，没有 TTL 就会永远显示「正在构建」。TTL 是断线兜底，不是装饰。
- **为什么面板也收 `pet:state`**：面板原来只在状态变化时拉一次 `state:get`，不包含活动。加一个专用 IPC 更干净，但会多一条协议；直接复用 `pet:state` 成本最低，M2 再决定要不要收敛。

## 8. 代码落库方式（临时）

当前 GitHub 认证不可用（网页登录与 SSH 公钥都未就绪），代码还在本地工作树，完整差异另存 `docs/M1A-代码变更.patch`（未入库）。认证恢复后：

```bash
git checkout -b feat/state-v2 origin/main
git apply /path/to/M1A-代码变更.patch
git add -A
git commit -m "feat(state): activity layer + badge + panel now card"
node dev/state-test.js   # 22 passed
git push origin feat/state-v2
```

补丁只含 9 个文件的差异，不含构建产物；应用后在 `C:\Users\鲸智\Desktop\dsh` 本地跑一遍测试即可。不要长期保留补丁与正式提交两套来源。
