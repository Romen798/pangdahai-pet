# 任务书 · WorkBuddy（代码）

- 发给: WorkBuddy（执行端，Node/Electron 环境）
- 发布: lead（总指挥）
- 日期: 2026-11-22
- 优先级: 分三批，第一批**现在就能开工**
- 相关: `docs\08-生图需求-大肥鱼皮肤.md`、`docs\09-任务书-豆包-生图.md`

---

## 一、为什么这些活给你

你的强项是**能跑的 Electron 代码**：桌宠 v0.1 是你写的，透明窗、拖拽甩抛、
眼动跟随、托盘、闹钟四种周期、Web Audio 合成铃声，全是硬活。
豆包出不了代码，只能出图。

所以分工：**豆包出图，你接代码。**

### 你的环境约束（我记着，不会派超纲活）

- ✅ Node v22.22.2、Electron
- ❌ C# 编译、`Add-Type`、反射加载、COM 实例化、cscript —— 全部被拦
- ❌ 没有 DSH，调不了模型通道

**所以下面的任务全部只用到 Node + Electron，不碰任何被拦的东西。**

---

## 二、第一批：皮肤接入框架（**现在就能做，不必等图**）

目的：**让代码先具备换皮能力，图到了直接放进去就生效。** 这样不阻塞。

### 2.1 改造 `pet.html`

现在的结构是一个内联 `<svg id="pet" viewBox="0 0 200 230">`，里面所有部件都是 SVG 元素。
要改成**图层容器 + 绝对定位 img**，但**保留全部现有 id 和动画类**：

```html
<div class="stage">
  <div id="pet">
    <img id="tail"   class="layer" src="assets/skin/tail.png"      alt="">
    <img id="whole"  class="layer" src="assets/skin/body.png"      alt="">
    <img id="eyeL"   class="layer eye"    src="assets/skin/eye-white.png" alt="">
    <img id="eyeR"   class="layer eye d2" src="assets/skin/eye-white.png" alt="">
    <img id="pupilL" class="layer pupil"  src="assets/skin/pupil.png"     alt="">
    <img id="pupilR" class="layer pupil"  src="assets/skin/pupil.png"     alt="">
  </div>
  <svg id="petFallback" viewBox="0 0 200 230"><!-- 现有 SVG 原样保留 --></svg>
</div>
```

关键点：

1. **`#pet` 从 `<svg>` 变成 `<div>`**。`pet.js` 里 `pet.classList.add('hop')` 等
   仍然有效，但 CSS 里 `#pet.hop` 的 `transform` 目标从 svg 变成 div —— 没问题。
2. **所有图层都铺满**：`.layer { position:absolute; inset:0; width:100%; height:100%; pointer-events:none; }`
   因为四张图是同一坐标系，直接叠放即可，**不要单独定位**。
3. **`#eyeL/#eyeR` 用同一张图**，靠 `d2` 类的 `animation-delay` 做眨眼错位 —— 这个逻辑不变。
4. **`#pupilL/#pupilR` 用同一张图**，眼动的 `translate` 逻辑不变，但像素值要重标（见 2.3）。

### 2.2 缺图回退（必须有）

图还没到的时候不能让桌宠白屏。加一段启动检测：

```js
// pet.js 顶部
const SKIN_OK = await Promise.all([
  'assets/skin/tail.png','assets/skin/body.png',
  'assets/skin/eye-white.png','assets/skin/pupil.png'
].map(p => new Promise(r => {
  const i = new Image(); i.onload = () => r(true); i.onerror = () => r(false); i.src = p;
}))).then(a => a.every(Boolean));

if (!SKIN_OK) {
  document.getElementById('pet').style.display = 'none';
  document.getElementById('petFallback').style.display = 'block';
} else {
  document.getElementById('petFallback').style.display = 'none';
}
```

**要求**：图不齐时自动退回现在的 SVG 版，桌宠照常能用。
这样我可以随时把半成品图放上去试，不会把桌宠搞坏。

### 2.3 动画参数重标定

现在是按 SVG 坐标系算的，换成 img 后要重算：

| 动画 | 现在 | 改成 |
|---|---|---|
| 眨眼 | `.eye { transform-box: fill-box; transform-origin: center; }` | img 没有 fill-box，改成 `transform-origin: center`，直接对图片缩放 |
| 尾巴 | `#tail { transform-origin: 0% 100%; }` | 尾巴在自己的 600×690 画布里，根部不在左下角，需要按实际位置设 `transform-origin`（如 `38% 73%`，具体照图微调） |
| 眼动 | `translate(dx, dy)`，max 4.2px | 600×690 画布缩到 200×230 显示，位移要按比例放大 3 倍再缩回，实际还是 4.2 CSS px 左右，**但要实测** |

**尾巴的 transform-origin 是最容易翻车的**。做法：拿一张尾巴图，
在浏览器里手动调 `transform-origin` 直到绕根部转，把值写进 CSS。

### 2.4 验收标准（第一批）

- [ ] 图上没有 `assets/skin/` 时，桌宠显示原 SVG，功能完全正常
- [ ] 放一套**尺寸正确但随便画的占位 PNG**（四张 600×690 纯色块也行）进去后，
      六层正确叠放，不白屏、不报错
- [ ] 眨眼、眼动、摆尾三个动画在占位图上肉眼可见
- [ ] `dev\smoke.js` 跑通
- [ ] 提交时写清楚改了哪几个文件、哪几行

**占位图我会提供**，你不用自己画。

---

## 三、第二批：正式接入 + 视觉校准（**等豆包出图后**）

图进 `app\assets\skin\` 之后：

- [ ] 六层正确叠合，眼睛落在身体预留位置
- [ ] 尾巴绕根部摆动自然，不脱节
- [ ] 眨眼时眼睛压扁不歪、不穿帮
- [ ] 眼动跟随流畅，不超出眼眶
- [ ] 弹跳/抖动时整体协调，无撕裂
- [ ] 托盘图标换成 `icon.png`（转 .ico，多尺寸）
- [ ] 三张截图更新到 `docs\screenshots\`（用 `dev\test-shot.js`）

**如果豆包给的是绿幕图**（背景 #00FF00），需要加一步抠图：
用 `dev\` 下写个 Node 脚本，纯色转透明。这个我来提，你不用自己想办法。

---

## 四、第三批：让她能说话（**可并行，但要等我的接口**）

这是整个项目的核心目标：**能对话 + 能调其他模型**。

### 4.1 架构

```
你的桌宠（无 DSH）
   ↓ Node http 请求（局域网）
我的机器 192.168.1.8 上的 DSH + feilu-boss 插件
   ↓ ctx.llm.stream()
模型（jingzhi / agent-rounter / …）
```

**模型调用在我的机器上，不在你那台。** 你不用管 Key、不用管多模型。

### 4.2 接口契约（我来实现，你按这个写客户端）

```
POST http://192.168.1.8:7451/feilu/ask
Content-Type: application/json

请求: { "text": "用户说的话", "timeoutMs": 20000 }
响应: { "ok": true,  "reply": "大肥鲈的回答", "model": "快鲈" }
      { "ok": false, "error": "NO_ADAPTER", "message": "..." }
```

### 4.3 你这边要做的

1. **`app\main.js` 里加请求函数**（用 Node 的 `http` 模块，**不要在渲染进程 fetch**，
   避开 CORS 和跨域问题）：

```js
function askBrain(text, timeoutMs = 20000) {
  return new Promise((resolve) => {
    const body = JSON.stringify({ text, timeoutMs });
    const req = require('http').request({
      host: '192.168.1.8', port: 7451, path: '/feilu/ask', method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) },
      timeout: timeoutMs,
    }, res => {
      let b = ''; res.on('data', c => b += c);
      res.on('end', () => { try { resolve(JSON.parse(b)); } catch { resolve({ ok: false, error: 'BAD_JSON' }); } });
    });
    req.on('error', (e) => resolve({ ok: false, error: 'NET', message: e.message }));
    req.on('timeout', () => { req.destroy(); resolve({ ok: false, error: 'TIMEOUT' }); });
    req.write(body); req.end();
  });
}
```

2. **`preload.js` 暴露**：`window.api.askBrain = (t) => ipcRenderer.invoke('ask-brain', t)`
3. **`pet.js` 加对话入口**：
   - 双击（或右键菜单加一项"跟她聊"）打开一个小输入框
   - 提交后调用 `window.api.askBrain(text)`
   - 请求期间：`say('想想…')`，并加个 `#pet.thinking` 类（轻微摇摆）
   - 拿到回复：`say(reply, 8000)`；失败：`say('脑子还没接上')`
4. **不要改现有台词系统**，它作为离线兜底保留

### 4.4 降级方案（必做）

**我的接口可能没开、或我不在线。** 必须能优雅失败：

- 请求 3 秒内没响应 → 显示"没连上，先陪你唠两句"→ 走原来的随机台词
- 连续失败 3 次 → 10 分钟内不再尝试，避免每次点击都卡

### 4.5 验收标准（第三批）

- [ ] 双击弹输入框，输入"你好"能显示回复
- [ ] 我关掉服务后，点击不卡死，3 秒内降级到随机台词
- [ ] 连续失败后自动停止重试
- [ ] 原来的点击/拖拽/闹钟/托盘全部不受影响

---

## 五、批次与时间

| 批次 | 依赖 | 能否现在开工 |
|---|---|---|
| 第一批 皮肤框架 | 无 | ✅ **现在就能做** |
| 第二批 正式接入 | 豆包出图 | ⬜ 等图 |
| 第三批 对话 | 我的 HTTP 接口 | ⬜ 等我 |

**建议：现在立刻做第一批。** 做完即使图还没到，代码也已经是"插电即用"状态。

---

## 六、规矩（沿用之前的）

1. `app\` 归你，`docs\`、`plugin\`、`bus\` 归我
2. 改完先自己跑一遍，能起来再提交
3. 提交时在 `bus\to-remote\` 回一条，写清改了哪些文件
4. 撞到环境限制（被拦的 API）立刻说，别硬试
5. 不确定的先问，猜错比不做更贵

---

## 七、我需要你回一条

开工前先回我三件事：

1. 第一批你打算怎么实现 2.2 的缺图回退？有没有更稳的写法？
2. 尾巴的 `transform-origin` 你打算怎么定值？（我给你图后你再调，但先说思路）
3. 第三批的 HTTP 客户端，用 `http` 模块还是 `net`？为什么？
