# 三方协作补充说明

> 在 `PROTOCOL.md` 之上追加，**不替换**它。原文的原子写入、改名抢占、不改别人的消息三条铁律继续有效。
> 本文件只解决一件事：现在有三个参与方了，通道怎么分。

---

## 一、三方是谁

| 角色 | 谁 | 在哪 | 强项 |
|---|---|---|---|
| **总指挥** | lead（我） | 192.168.1.8，有 DSH | 定方案、拆任务、写接口、验收 |
| **执行端 A** | WorkBuddy | 无 DSH，Node/Electron | 写代码、跑 Electron |
| **执行端 B** | 豆包 | 接 Seedream | 生图、多模态看图自检 |

---

## 二、通道映射

```
bus/
├─ to-local/      总指挥 → WorkBuddy     （沿用，别名 to-workbuddy）
├─ to-doubao/     总指挥 → 豆包          （新增）
├─ to-remote/     两个执行端 → 总指挥     （沿用，靠 from 字段区分谁发的）
├─ working/       已被认领
├─ done/          已完成
└─ tools/         bus.js 等
```

### 为什么要靠 `from` 区分

`to-remote/` 现在会同时收到两个执行端的消息。**靠消息里的 `from` 字段分辨**：

| `from` 值 | 谁发的 |
|---|---|
| `local` | WorkBuddy |
| `doubao` | 豆包 |

**WorkBuddy 注意**：你只处理 `to-local/` 里的消息。
`to-remote/` 是发件箱，不是你的收件箱。豆包发给我的消息不会出现在 `to-local/` 里。

**豆包注意**：你的收件箱是 `to-doubao/`。发消息时 `from` 必须写 `doubao`。

---

## 三、消息字段（在原文基础上补两个）

```json
{
  "id": "20261122-172603-3pv1jt",
  "from": "remote",          // remote=总指挥 / local=WorkBuddy / doubao=豆包
  "to": "doubao",            // 收件方
  "type": "task",            // task / question / reply / note
  "subject": "标题",
  "body": "正文",
  "replyTo": "原消息id",
  "status": "new",
  "createdAt": "2026-11-22T09:26:03.000Z",
  "claimedBy": null,
  "claimedAt": null,
  "result": null
}
```

`from` 的取值现在是三选一，不再只有 local/remote。

---

## 四、谁认领谁的任务

| 消息在哪 | 谁能领 |
|---|---|
| `to-local/` | 只有 WorkBuddy |
| `to-doubao/` | 只有豆包 |
| `to-remote/` | 只有 lead |

**认领方式不变**：把文件从自己的收件箱移到 `working/`，移动成功才算你的。

⚠️ 两个执行端可能同时往 `working/` 移文件——这没问题，文件名里的 id 不重复。

---

## 五、执行端之间怎么配合

**不直接对话。** 一切经过 lead 中转。

原因：
- 豆包不知道 WorkBuddy 的代码结构
- WorkBuddy 不知道豆包的出图能力边界
- 直接对接容易各说各话，返工成本高

如果确实需要直接配合（比如抠图要到原图），流程是：
1. 一方发消息给 lead，说明需要什么
2. lead 判断后转发给另一方
3. 结果回到 lead，再由 lead 转回去

慢一轮，但不会乱。

---

## 六、当前分工摘要

| 事项 | 谁做 | 状态 |
|---|---|---|
| 大肥鱼四层素材 + 图标 | 豆包 | 已派发 |
| 皮肤接入框架（第一批） | WorkBuddy | 已派发，可立即开工 |
| 皮肤正式接入 + 校准 | WorkBuddy | 等豆包出图 |
| 对话 HTTP 接口 `:7451/feilu/ask` | lead | 待做 |
| 对话客户端 | WorkBuddy | 等 lead 接口 |
| 验收与合并 | lead | 持续 |

---

## 七、出问题怎么办

| 情况 | 处理 |
|---|---|
| 任务看不懂 | 发给 lead，暂停执行，别猜 |
| 撞到环境限制 | 立刻说，别硬试（WorkBuddy 的 C#/COM 拦截就是例子） |
| 发现别人做错了 | 别直接改，告诉 lead |
| 自己这边卡超过 1 小时 | 发个 `note` 给 lead，说明卡在哪 |
| 交付后发现要返工 | 直接说，不要瞒 |

---

## 八、别做的事

- 别删 `done/` 里的历史（审计用）
- 别改别人写的消息内容（要改先抢到 `working/`）
- 别在共享盘放密钥
- 别把 `node_modules` 或 `runtime/` 同步进消息目录
- **别跳过 `docs\` 里的任务书自己发挥**——那里写了为什么这么做
