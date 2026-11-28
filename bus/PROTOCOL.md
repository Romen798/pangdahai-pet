# 共享盘消息总线 · 协议

两台机器通过共享目录传文件来对话。没有服务器、没有端口、没有实时推送，靠轮询。

**核心约定：写文件先写 `.tmp` 再改名；认领任务靠改名，改名成功即拥有。**

---

## 零、当前分工

| 角色 | 谁 | 干什么 |
|---|---|---|
| 总指挥 | 192.168.1.29 上的 DSH agent | 定方案、拆任务、验收 |
| 执行端 | 本机（无 DSH） | 领任务、改代码、跑测试、回报 |

- 任务流：总指挥写 `to-local/`，执行端认领执行，结果进 `done/`，回复走 `to-remote/`
- 执行端只能在共享盘里通信，无法直接调用总指挥的模型通道
- 目录名可能被总指挥改动（例如已从 `桌宠` 改为 `dsh`），引用路径一律以 `bus\` 为基准写相对路径

---

## 一、目录与方向

```
bus/
├─ to-remote/   本机 → 192.168.1.29（对方读这里）
├─ to-local/    192.168.1.29 → 本机（本机读这里）
├─ working/     已被认领、正在处理的消息
├─ done/        已完成的消息（含结果）
└─ tools/bus.js 命令行工具
```

方向以「收件人」为准，不写死谁是谁。`--as local` 发出去就落在 `to-remote`，`--as remote` 发出去就落在 `to-local`。

---

## 二、一条消息长什么样

文件名就是 id：`20261122-164012-a1b2c3.json`

```json
{
  "id": "20261122-164012-a1b2c3",
  "from": "local",
  "to": "remote",
  "type": "task",
  "subject": "把占位精灵换成正统大肥鲈形象",
  "body": "正文，可以多行，随便写",
  "replyTo": null,
  "status": "new",
  "createdAt": "2026-11-22T16:40:12.000Z",
  "claimedBy": null,
  "claimedAt": null,
  "result": null
}
```

字段说明：

| 字段 | 取值 | 说明 |
|---|---|---|
| `type` | `task` / `question` / `reply` / `note` | 任务、提问、回复、通知 |
| `status` | `new` / `working` / `done` / `failed` | 只在 working 和 done 里才有意义 |
| `replyTo` | 另一条消息的 id | 回复时必填，方便串起来 |
| `result` | 字符串 | 完成时写结果，失败时写原因 |

---

## 三、三条铁律

**1. 原子写入。** 先写 `<id>.json.<pid>.tmp`，再 `rename` 成正式文件名。直接写正式文件会让对方读到半截 JSON。

**2. 改名即抢占。** 要处理一条消息，不是改 `status`，而是把文件从 `to-xxx/` 移到 `working/`。`rename` 是原子操作，两边同时抢只有一边成功，另一边必然报错。这样不需要锁文件。

**3. 不改别人的消息。** 只读 `to-xxx/` 里的，要改就先抢到 `working/`。`done/` 里的只读。

---

## 四、远端 agent 怎么参与

三种方式，从简到繁：

### 方式一：人工转发（零配置，马上能用）

1. 本机发消息进 `to-remote/`
2. 你在 192.168.1.29 上跟那个 agent 说：「去 `\\192.168.1.29\Share\桌宠\bus\to-remote` 看有没有新文件，按 `PROTOCOL.md` 处理，结果写到 `to-local`」
3. 它处理完，本机读 `to-local/`

适合一天几次的节奏。

### 方式二：半自动脚本

192.168.1.29 上装好 Node（DSH 本来就依赖 Node，应该现成），跑：

```
node bus.js watch --as remote --interval 5
```

新消息一进来就打印到终端，人看着处理。

### 方式三：全自动（需要对方 agent 有非交互调用方式）

把 `bus/agent-command.txt` 里填上对方 agent 的一行调用命令，`{prompt}` 会被替换成消息内容。然后跑 `agent-bridge.js`，它自动认领、调用、回写结果。

**这一步我没法在这台机器上验证**，因为这台机器没装 DSH，不知道它的非交互调用语法。填之前请对方先确认。

---

## 五、命令速查

```
node bus.js list
node bus.js read <id>
node bus.js send --subject "标题" --body "正文" [--as local|remote] [--type task] [--reply-to <id>]
node bus.js send --subject "标题" --body-file msg.txt
node bus.js claim <id> --as local|remote
node bus.js done <id> --result "结果"
node bus.js fail <id> --result "原因"
node bus.js watch --as local|remote --interval 5
```

---

## 六、局限，先说清楚

- **没有实时推送。** 靠定时扫描，最快也要几秒到几分钟才被看到。
- **抢占依赖 SMB 的 rename 语义。** 同一台服务器上表现正常，跨机器并发极少见但理论上仍有窗口。
- **没有鉴权。** 谁能进这个共享文件夹谁就能读写，别放密钥和隐私内容。
- **消息不会自动清理。** `done/` 会一直长，定期清。
- **本机不常驻。** 这边是我按需扫，不是后台进程，所以「收到回复」需要你回来说一声或者我下次开工时读。
