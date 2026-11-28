# 参与开发

先谢谢你来一起养这条鲸鱼。这个仓库的目标很简单：**main 随时能跑，改动小而清楚，谁改的什么一眼能看出来**。

## 先跑起来

```powershell
git clone git@ssh.github.com:443/Romen798/pangdahai-pet.git
cd pangdahai-pet\app
npm install
npm start
```

仓库里没有 `runtime/`（约 258MB 的 Electron 运行时），所以第一次用 `npm install` 装 Electron；本机已有的可以直接双击根目录的 `启动桌宠.bat`。

改完代码要**托盘退出再启动**才生效，只关窗口不算退出。

## 目录边界

| 目录 | 归谁 | 说明 |
|---|---|---|
| `app/` | 桌宠本体 | 只改这里就能改产品 |
| `dev/` | 测试与工具 | 加测试脚本放这里，命名 `<模块>-test.js` |
| `docs/` | 方案与规范 | 改流程、写设计放这里 |
| `plugin/`、`bus/` | 协作层 | 非必要不动，动了要在 PR 里说明 |
| `runtime/` | 不进仓库 | 本地运行时，已在 `.gitignore` 里 |

**不要在别人负责的文件上直接开分支改。** 需要跨模块时，先开 Issue 说清楚，再约时间。

## 分支与提交

- 不直接推 `main`，一律开分支 + PR
- 分支名：`feat/简短描述`、`fix/简短描述`、`skin/简短描述`、`docs/简短描述`、`chore/简短描述`
- 提交信息用中文或英文都行，但要有类型前缀：

```
feat: 吃小鱼按体型判定
fix: 面板改名后输入条不同步
skin: 换鲸鱼尾巴素材
docs: 补协作规范
```

- 一个 PR 只做一件事；顺手改的格式、重命名请单独开 PR

## PR 要求

- 标题写清楚改了什么，描述里写**怎么验证**
- 改视觉的必须附截图（桌宠 / 面板 / 小游戏）
- 改逻辑的写一句跑了哪个 `dev` 脚本
- 至少 1 个 approve 才能合并；合并用 **Squash merge**
- 合并前先 `git fetch origin && git rebase origin/main`

## 测试

```powershell
# 状态机、桥、命名、皮肤、游戏规则等
node dev\state-test.js
node dev\name-test.js
node dev\fish-test.js
node dev\skins-test.js
```

需要 Electron 的 smoke / 截图脚本（`dev\smoke.js`、`dev\test-shot.js`）在本机有桌宠实例运行时会因单实例锁提前退出，这是正常的，不要当成崩溃。

## 素材规范

- 皮肤图放 `app/assets/skin/`，新皮肤另开 `packs/<名字>/`，不要覆盖内置 `fish`、`whale`
- PNG 保持透明底、不要带白边；替换前先跑 `node dev\check-skin.js` 看量测是否还对
- 大图（>500KB）先压再提，`reference/`、`_preview/`、`_verify/` 这类过程图不进 PR

## 行为准则

- 不提交任何密钥、内网地址、个人路径
- 不把别人的素材直接拿来商用；新增素材在 PR 里注明来源和授权
- 讨论对事不对人，review 提问题给建议，不否决风格偏好
