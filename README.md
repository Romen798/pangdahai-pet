[![CI](https://github.com/Romen798/pangdahai-pet/actions/workflows/ci.yml/badge.svg)](https://github.com/Romen798/pangdahai-pet/actions/workflows/ci.yml)

# 大肥鲸 · 桌面宠物

一只住在 Windows 桌面上的透明置顶小鲸鱼：会跟着鼠标转眼珠、被点了会弹一下、偶尔自己开口说两句，也能帮你记闹钟、陪你玩「吃小鱼」。

Electron + 原生 HTML/CSS/JS，没有框架、没有构建步骤，改完代码直接重启就生效。

## 现在能做什么

- **桌面常驻**：透明无边框、始终置顶，可拖拽、可甩到屏幕边缘，托盘菜单控制显示/隐藏、静音、开机自启
- **桌面巡游**：托盘或面板打开“自己游”，她会沿当前屏幕的工作区慢慢游，尾鳍摆得更快；游的时候透明处仍可点穿
- **桌面鱼塘**：面板打开“小鱼群”，小鱼会从桌面图标旁边孵出来、贴着桌面游；胖鱼巡游时嘴碰到就吃掉，面板和托盘记今天吃了几条。真实桌面图标不会被替换或隐藏
- **有反应**：点击弹跳 + 随机台词，戳头喷水、戳身体吐泡泡、戳尾巴拍水；眼睛跟随鼠标，会 peek、压扁、甩尾
- **会说话**：接入 WorkBuddy 的 `/feilu/ask`，失败自动降级为本地台词；带上下文记忆与主动开口
- **闹钟**：单次 / 每天 / 工作日 / 周末，到点全屏响铃，可贪睡 5 分钟
- **皮肤系统**：内置 `fish` / `whale` 两套，支持外挂 `packs/` 目录，面板里一键切换
- **投喂**：鱼食从头顶掉到嘴边，吃完冒泡泡、拍尾巴、飘爱心，面板里有当日小账本
- **改名**：面板里直接改，最多 8 个字，气泡、输入条、游戏标题全端同步
- **吃小鱼小游戏**：独立窗口，越吃越大；能不能吃只看体型——没有任何高亮、数值或提示，全靠眼睛估

## 目录

```
app/                桌宠本体（Electron 主进程 + 三个窗口）
  main.js           主进程：窗口、托盘、闹钟、IPC
  preload.js        渲染层桥
  pet.html/js       桌面上的鲸鱼
  panel.html/js     控制面板
  game.html/js      吃小鱼小游戏
  fish.html         桌面鱼塘里每条小鱼的透明页
  desktop-icons.ps1 读取真实桌面图标坐标，决定小鱼在哪里孵
  ring.html         闹钟响铃页
  pet*.js           状态机 / 桥 / 上下文 / 台词 / 意图 / 任务 / 改名
  fishGame.js       游戏规则与尺寸判定
  skins.js skin.js  皮肤加载与量测
  assets/skin/      鲸鱼素材与皮肤配置
dev/                自测脚本与截图工具（非运行时依赖）
docs/               方案、接口说明、任务书、协作规范
plugin/             WorkBuddy 插件 feilu-boss
bus/                多机协作消息与协议
启动桌宠.bat/.vbs   一键启动（同步到 %LOCALAPPDATA%\DshPet 后拉起）
```

## 跑起来

仓库里不含 Electron 运行时（`runtime/` 约 258MB，不放进 Git）。

```bash
cd app
npm install        # 只装 electron
npm start
```

Windows 上也可以直接双击 `启动桌宠.bat`：它会把 `app/` 同步到 `%LOCALAPPDATA%\DshPet\app`，再从本地 `runtime\electron.exe` 启动。没有 runtime 时用上面的 npm 方式。

> 改完源码要**托盘退出再启动**才生效；只关窗口不算退出。

## 数据

闹钟、心情、投喂记录、名字、今天吃掉的小鱼数都存在 `%APPDATA%\desktop-pet\data.json`，删掉即恢复默认。

## 小游戏规则

开局是小鲸鱼，海里随机游着各种鱼。碰到比自己小的鱼就吃掉、体型变大；碰到更大的鱼会被撞一下扣分。判定完全按体型数值，画面上不给任何“能吃/危险”的标记，玩家只能靠目测对方大小来决定冲不冲。

## 测试

每个 PR 都会自动跑语法检查和四个纯逻辑单测（状态机、改名、吃小鱼规则、皮肤扫描）。本地也可以直接跑：

```bash
node dev/state-test.js
node dev/name-test.js
node dev/fish-test.js
node dev/skins-test.js
```

## 说明

`docs/`、`plugin/`、`bus/` 是协作层的方案、接口与消息记录，保留在这里方便追溯；桌宠本体只依赖 `app/`。
