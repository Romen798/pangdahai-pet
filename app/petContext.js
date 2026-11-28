/*
 * petContext.js —— 给对话准备"她现在什么情况"
 *
 * 只做一件事：把状态机快照 + 时间 + 最近几轮聊天拼成一个小对象，
 * 随 /feilu/ask 一起发给 WorkBuddy。WorkBuddy 不认这个字段也没关系（多余键会被忽略），
 * 认了就能从"通用客服"变成"知道你在忙什么的那只鱼"。
 *
 * 刻意保持小：这是随每次请求发的，不能把整份数据文件塞过去。
 */

'use strict';

const MAX_HISTORY = 3;
const MAX_REPLY_CHARS = 160;   // 历史里的回复只留开头，避免 context 越滚越大

function cleanHistory(history, max) {
  if (!Array.isArray(history)) return [];
  return history
    .filter((h) => h && (h.q || h.a))
    .slice(-max)
    .map((h) => ({
      q: String(h.q || '').slice(0, 80),
      a: String(h.a || '').slice(0, MAX_REPLY_CHARS)
    }));
}

function buildContext(opts = {}) {
  const snap = opts.snapshot || {};
  const t = opts.now instanceof Date ? opts.now : new Date(opts.now || Date.now());
  const mood = Number.isFinite(Number(snap.mood)) ? Math.round(Number(snap.mood)) : 60;

  return {
    state: String(snap.state || 'idle'),
    mood: Math.max(0, Math.min(100, mood)),
    hour: t.getHours(),
    weekday: t.getDay(),
    history: cleanHistory(opts.history, opts.maxHistory || MAX_HISTORY)
  };
}

module.exports = { buildContext, MAX_HISTORY, MAX_REPLY_CHARS };
