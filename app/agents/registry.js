/*
 * agent 注册表：加一个新来源 = 在 agents/ 下加一个描述文件 + 这里加一行。
 *
 * 对外只给两个动作：
 *   route(id, hookPayload) → { state, message, activity }，交给状态机
 *   list()                 → 已注册来源，给面板/文档用
 */
'use strict';

const workbuddy = require('./workbuddy');

const AGENTS = [workbuddy];
const MAP = new Map(AGENTS.map((a) => [a.id, a]));

const STATE_WHITELIST = ['idle', 'sleepy', 'attention', 'annoyed', 'happy', 'thinking', 'working', 'error'];

function text(v, max) {
  return String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, max);
}

/**
 * 把一条 hook 事件翻译成大肥鲸的状态 + 活动。
 * 认不出的事件返回 null —— 宁可不理，也不乱摆表情。
 *
 * @param {string} agentId
 * @param {object} payload Claude Code 风格的 hook JSON
 * @returns {{state:string, message:string, activity:object|null, event:string}|null}
 */
function route(agentId, payload) {
  const agent = MAP.get(String(agentId || 'workbuddy'));
  if (!agent) return null;
  const event = text(payload && (payload.hook_event_name || payload.event), 40);
  const rule = agent.eventMap[event];
  if (!rule) return null;

  const state = STATE_WHITELIST.indexOf(rule.state) >= 0 ? rule.state : 'idle';
  let activity = rule.activity || null;

  // 工具类事件：用工具名拼一条「正在用 Bash」这种徽标
  if (rule.activityFromTool) {
    const tool = text(payload && payload.tool_name, 24);
    if (tool) {
      const kind = agent.toolKinds[tool] || 'custom';
      activity = { kind, label: '正在用 ' + tool, ttlMs: 60000, source: agent.id };
    }
  }
  if (activity) activity = Object.assign({ source: agent.id }, activity);

  return {
    state,
    message: text(rule.message, 60),
    activity: activity || null,
    clearActivity: !!rule.clearActivity,
    event
  };
}

function list() {
  return AGENTS.map((a) => ({
    id: a.id,
    name: a.name,
    events: Object.keys(a.eventMap)
  }));
}

function get(id) { return MAP.get(String(id || '')) || null; }

module.exports = { route, list, get, AGENTS, STATE_WHITELIST };
