# 接 WorkBuddy 的 hook（比轮询快）

现在的接法有两种，可以同时开：

| 方式 | 延迟 | 依赖 | 状态 |
|---|---|---|---|
| 轮询 `/feilu/state`（现有桥） | 2 秒 | WorkBuddy 那边要实现接口 | 已有 |
| 本地 hook（本文） | 毫秒级 | 在 WorkBuddy 的 settings.json 里加 hooks | 本轮新增 |

## 原理

桌宠在 `127.0.0.1:7452` 起一个小服务，收 `POST /hook`。
WorkBuddy 每次「开一轮 / 用工具 / 结束」时，把 Claude Code 格式的 hook JSON 推过来，
`app/agents/registry.js` 按 `app/agents/workbuddy.js` 里的事件表翻译成状态 + 徽标。

事件表：

| hook 事件 | 鲸鱼状态 | 头顶徽标 |
|---|---|---|
| `SessionStart` | idle | WorkBuddy 接上了 |
| `UserPromptSubmit` | thinking | 收到指令 |
| `PreToolUse` / `PostToolUse` | working | 正在用 Bash / Edit / Read… |
| `PostToolUseFailure` | error | 工具报错 |
| `Stop` | idle | 这轮做完了 |
| `StopFailure` | error | 这轮中断了 |
| `SessionEnd` | sleepy | 清空 |
| `Notification` | attention | — |
| `PreCompact` | thinking | 压缩上下文 |

工具名 → 徽标图标：`Bash/Shell` → ⚙、`Read/Grep/Glob/WebSearch` → ⌕、`Edit/Write` → {}、`Task` → ⋯，其余 → ·。

## 装

### 自动（推荐）

```powershell
node tools\install-hooks.js --dry-run   # 先看要改什么
node tools\install-hooks.js             # 写进 settings.json，自动备份
```

- 自动找 `~/.workbuddy-ai/settings.json` → `~/.workbuddy/settings.json` → `~/.codebuddy/settings.json`，用第一个存在的
- 只加/删带 `hook-push` 标记的组，别人的 hook 原样保留；重复跑不会越加越多
- 卸载：`node tools\install-hooks.js --uninstall`
- 写完要重启 WorkBuddy 才会重新读配置

hook 命令指向 `tools\hook-push.cmd`，它用桌宠自带的 Electron 当 Node，
所以**不需要系统装 Node**：

```bat
set "ELECTRON_RUN_AS_NODE=1"
"%LOCALAPPDATA%\DshPet\runtime\electron.exe" "%~dp0hook-push.js"
exit /b 0
```

### 手工

1. 找到 WorkBuddy 的 hook 配置：`%USERPROFILE%\.workbuddy\settings.json`（新版也可能在 `.workbuddy-ai`）。
2. 在 `hooks` 里加（路径换成你的仓库位置）：


```json
{
  "hooks": {
    "SessionStart":     [{ "hooks": [{ "type": "command", "command": "node C:\\Users\\鲸智\\Desktop\\dsh\\tools\\hook-push.js" }] }],
    "UserPromptSubmit": [{ "hooks": [{ "type": "command", "command": "node C:\\Users\\鲸智\\Desktop\\dsh\\tools\\hook-push.js" }] }],
    "PreToolUse":       [{ "matcher": "*", "hooks": [{ "type": "command", "command": "node C:\\Users\\鲸智\\Desktop\\dsh\\tools\\hook-push.js" }] }],
    "PostToolUse":      [{ "matcher": "*", "hooks": [{ "type": "command", "command": "node C:\\Users\\鲸智\\Desktop\\dsh\\tools\\hook-push.js" }] }],
    "Stop":             [{ "hooks": [{ "type": "command", "command": "node C:\\Users\\鲸智\\Desktop\\dsh\\tools\\hook-push.js" }] }]
  }
}
```

3. 重启 WorkBuddy 和桌宠。桌宠日志里会出现 `[hook] hook server 监听 127.0.0.1:7452`。

## 自检

```powershell
# 服务在不在
curl http://127.0.0.1:7452/hook/health

# 假装用一个工具，看徽标变不变
'{"hook_event_name":"PreToolUse","tool_name":"Bash"}' | node tools\hook-push.js
```

鲸鱼头顶应该立刻出现 `⚙ 正在用 Bash`。

## 开关与安全

- 只监听 `127.0.0.1`，局域网连不上。
- 请求体上限 48KB；认不出的事件返回 `204`，不会让 WorkBuddy 报红。
- 想关：`data.json` 的 `settings.hookServer.enabled` 设 `false`，或改端口 `port`。
- 想加口令：`settings.hookServer.token` 设一个值，同时给 hook 命令加环境变量 `DSH_HOOK_TOKEN`。
- `tools/hook-push.js` 打不通一律 `exit 0`——桌宠没开着不该让 WorkBuddy 卡住。

## 加一个新来源

照 `app/agents/workbuddy.js` 复制一份，改 `id` / `eventMap` / `toolKinds`，
再在 `app/agents/registry.js` 的 `AGENTS` 数组里加一行即可，`hookServer` 不用动。
请求时用 `x-dsh-agent: <id>` 头区分来源。
