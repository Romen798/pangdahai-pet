# 任务书 · M1-B 插件宿主 v0

> 给协作方。先读 `docs/优化路线与分工.md` 第 2、3、5.1 节，再看本文。
> 目标不是做商店，是先把「装一个包、启停、给权限、能跑」这条链路做通。

## 1. 你负责什么

一句话：**做一个不依赖主程序的插件宿主**，让 `main.js` 以后只需要调用它，不用自己管插件细节。

交付物：

1. `app/plugins/host.js`：`PluginHost` 类，提供 `list / installFromZip / enable / disable / uninstall`。
2. `app/plugins/schema.js`：`plugin.json` 校验（id、version、host、entry、permissions）。
3. `app/plugins/package.js`：安全解压 zip（拒绝 `..`、绝对路径、符号链接、超大包）。
4. 沙箱运行时：每个启用的插件一个隐藏窗口，`sandbox:true`、无 Node、只挂宿主 preload；插件脚本用 `pet.register({ activate, deactivate })` 注册。
5. `app/plugin-page.html` + `app/plugin-page.js`：一个独立页面，能列出已装插件、拖 zip 安装、启用/停用/卸载、显示权限说明。
6. `dev/plugin-test.js` + `dev/plugin-harness.js`：纯逻辑测试 + 可单独跑的 Electron 演示。
7. 三个样例插件：`hello`（启用时说话）、`focus-timer-lite`（25 分钟设活动 + 说话）、`bad-manifest`（故意缺 `id`，用来测拒绝）。

## 2. 不许碰的文件

只改这些范围：

- `app/plugins/**`
- `app/plugin-page.html`、`app/plugin-page.js`
- `dev/plugin-test.js`、`dev/plugin-harness.js`

**不要改** `app/main.js`、`app/preload.js`、`app/panel.*`、`app/pet.*`、`app/petState.js`、`package.json`。接线是 M2-A，由内核侧做。需要新增 IPC 或改接口时，开 `[contract]` Issue 说清楚，不要直接改。

## 3. 宿主 API（v0，已冻结）

插件通过 `ctx` 调用：

| API | 权限 | 行为 |
|---|---|---|
| `ctx.on(event, fn)` | 无 | 订阅 `state.changed / activity.changed / interaction / alarm.fire / task.update` |
| `ctx.say(text, {ms,force})` | `say` | 走现有气泡；宿主转发给主程序 |
| `ctx.fx('hearts'|'spout')` | `fx` | 特效 |
| `ctx.activity.set({kind,label,ttlMs,progress?})` | `activity` | 设置头顶徽标 |
| `ctx.mood.add(n)` | `mood` | ±10 以内 |
| `ctx.storage.get/set` | `storage` | 每插件独立命名空间，≤256KB |
| `ctx.every/after` | `timer` | 停用时必须全部清掉 |
| `ctx.log(msg)` | 无 | 写 `userData/logs/plugins.log` |
| `ctx.window.open(...)` | `window` | v1 再做，v0 可以只留接口不实现 |

权限校验必须在主进程做：`event.sender.id` 必须属于该插件，再查 manifest 的 `permissions`。越权返回错误并记日志，不能静默成功。

## 4. 必须处理的边界

- 装重复 `id`：提示「已存在，覆盖还是取消」，不能直接覆盖用户数据。
- `host` 不兼容：比如 manifest 写 `2.x`，当前宿主 1.x，要拒绝并说人话。
- 坏包：缺 `plugin.json`、JSON 语法错、`entry` 不存在、zip 里有 `../`、解压后超过 200 个文件或 10MB，全部拒绝，主程序不崩。
- 插件窗口崩溃：自动 `disable`，记日志，可选弹一句「XX 插件崩了，已停用」。
- 禁用：清定时器、销毁窗口、断开事件订阅；重新启用要能干净重来。
- 卸载：删插件目录；插件数据默认保留，页面提供「同时清除数据」勾选。

## 5. 验收（缺一条就不算完成）

- [ ] `dev/plugin-harness.js` 能在不启动主程序的情况下装/启/停/卸三个样例插件
- [ ] `hello` 启用后能触发一次说话（harness 里用假的主程序回调即可）
- [ ] `focus-timer-lite` 启用后能设置 `activity`，停用后定时器不再触发
- [ ] `bad-manifest` 安装被拒，错误信息能指出缺哪个字段
- [ ] 构造一个含 `../evil.js` 的 zip，安装被拒且没有文件写到插件目录外
- [ ] 越权调用（manifest 没 `say` 却调 `ctx.say`）被拒并写日志
- [ ] 插件窗口崩溃后状态变为停用，再次启用能恢复
- [ ] `app/plugin-page.html` 能独立打开，列表/安装/启停可用（截图放 PR）
- [ ] `dev/plugin-test.js` 覆盖 schema、zip 安全、权限、生命周期
- [ ] PR 描述按交接卡模板写全

## 6. 建议的目录

```
app/plugins/
  host.js
  schema.js
  package.js
  sandbox-preload.js
  sandbox.html
  builtin/
    hello/{plugin.json,index.js}
    focus-timer-lite/{plugin.json,index.js}
    bad-manifest/{plugin.json,index.js}
app/plugin-page.html
app/plugin-page.js
dev/plugin-test.js
dev/plugin-harness.js
```

`sandbox.html` 由宿主加载，负责把 `entry` 脚本注入并把 `pet.register` 暴露给插件；不要给插件 `require`。

## 7. 流程与回报

1. 先在本 Issue/PR 下回一句「认领 + 你的实现思路一句话 + 预计首个可运行版本」，让我们知道方向没跑偏。
2. 从最新 `main` 切 `feat/plugin-host`，尽早开 Draft PR，别憋到最后。
3. 单个 PR 控制在 10 个文件、300 行左右；大了就拆。
4. CI 绿了再请 `@Romen798` review；**不要自己 merge**。
5. PR 描述必须回答：

```markdown
## 做了什么
## 最短验证路径（命令 + 预期）
## 接口 / 文件有没有变化
## 已知问题 / 这轮没做的
## 想请对方重点看
## 设计取舍
```

6. 如果你觉得接口有问题，先提 `[contract]` Issue，列「现在怎样 / 想改成怎样 / 代价」，不要直接改核心文件。

## 8. 这轮明确不做

- 不做远程商店、账号、评分、自动更新。
- 不做任意 Node 代码执行。
- 不把现有闹钟/吃小鱼迁进插件（M2 再议）。
- 不做插件签名。
