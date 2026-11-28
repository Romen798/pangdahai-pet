/*
 * 假 WorkBuddy：给桌宠喂状态，用来肉眼验证互动，不用等真接口
 * 用法：node dev\fake-workbuddy.js [端口，默认 7451]
 * 打开方式：桌宠托盘勾上「接入 WorkBuddy（状态同步）」，
 *          并把 %APPDATA%\desktop-pet\data.json 里 settings.bridge.host 改成 127.0.0.1
 *
 * 状态每 5 秒轮一遍：working → thinking → done → error → idle
 */
const http = require('http');

const PORT = Number(process.argv[2]) || 7451;
const SEQ = [
  { state: 'working',  message: '正在改 main.js' },
  { state: 'thinking', message: '这条要怎么改' },
  { state: 'done',     message: '改完了，跑测试' },
  { state: 'error',    message: '冒烟没过' },
  { state: 'idle',     message: '' }
];

let i = 0;
let hits = 0;

// 假任务：接了就 4 秒后算完成，用来验证"派活 → 汇报"整条链路
const tasks = new Map();
let taskSeq = 0;

const server = http.createServer((req, res) => {
  hits++;

  if (req.method === 'POST' && req.url.indexOf('/feilu/task') === 0) {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      let text = '';
      try { text = String(JSON.parse(body).text || ''); } catch (e) { text = ''; }
      taskSeq += 1;
      const id = 't-' + taskSeq;
      tasks.set(id, { id, text, doneAt: Date.now() + 4000 });
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: true, taskId: id }));
      console.log('[fake-workbuddy] task accepted ' + id + ': ' + text);
    });
    return;
  }

  if (req.method === 'GET' && req.url.indexOf('/feilu/task') === 0) {
    const q = req.url.split('?')[1] || '';
    const id = decodeURIComponent((q.split('&').find(function (p) { return p.indexOf('id=') === 0; }) || 'id=').slice(3));
    const t = tasks.get(id);
    if (!t) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: 'NO_TASK' }));
      return;
    }
    const done = Date.now() >= t.doneAt;
    const result = /构建|打包|编译/.test(t.text) ? '构建通过，用时 9 秒'
      : /测试/.test(t.text) ? '12 个用例全过'
        : '做完了';
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(done ? { state: 'done', result } : { state: 'running', message: '还在跑' }));
    console.log('[fake-workbuddy] task poll ' + id + ' -> ' + (done ? 'done' : 'running'));
    return;
  }

  if (req.method === 'POST' && req.url.indexOf('/feilu/ask') === 0) {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      let text = '';
      let ctx = null;
      try {
        const b = JSON.parse(body);
        text = String(b.text || '');
        ctx = b.context || null;
      } catch (e) { text = ''; }
      const cur = SEQ[i % SEQ.length];
      let reply = '收到「' + text + '」。';
      if (ctx) {
        reply += '（这边在 ' + ctx.state + '，心情 ' + ctx.mood + '）';
        if (ctx.history && ctx.history.length) reply += ' 刚你问的是「' + ctx.history[ctx.history.length - 1].q + '」。';
      }
      reply += cur.state === 'error' ? '不过刚才冒烟没过，先别急。' : '先把手上这条干完再说。';
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: true, reply, model: 'fake-workbuddy' }));
      console.log('[fake-workbuddy] ask "' + text + '" ctx=' + (ctx ? ctx.state + '/' + ctx.mood : 'none') + ' -> reply ' + reply.length + ' 字');
    });
    return;
  }
  const cur = SEQ[i % SEQ.length];
  res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(Object.assign({ ok: true, ts: Date.now() }, cur)));
  console.log('[fake-workbuddy] #' + hits + ' ' + req.method + ' ' + req.url + ' -> ' + cur.state);
});

setInterval(() => { i++; }, 5000);

server.listen(PORT, '0.0.0.0', () => {
  console.log('[fake-workbuddy] listening on ' + PORT + '，5 秒换一个状态');
});
