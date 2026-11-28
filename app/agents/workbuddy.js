/*
 * WorkBuddy 描述文件。
 *
 * 结构照 Clawd on Desk 的 agents/*.js（一个来源一个文件、一张事件表），
 * 代码按大肥鲸自己的 8 种状态重写；Clawd 是 AGPL-3.0，不能抄。
 *
 * 事件名是 Claude Code 兼容的那套 PascalCase —— WorkBuddy 的 hook 走
 * ~/.workbuddy-ai/settings.json，stdin 就是 claudeCodeHookJson。
 */
'use strict';

module.exports = {
  id: 'workbuddy',
  name: 'WorkBuddy',
  // 进程名只用来判断「这个来源在不在」，不参与状态判定
  processNames: { win: ['WorkBuddy.exe', 'workbuddy.exe'], mac: ['WorkBuddy AI Helper'], linux: ['workbuddy'] },

  // 事件 → 状态 + 徽标。每条都可以不给 activity，给了就顺手更新头顶
  eventMap: {
    SessionStart: { state: 'idle', activity: { kind: 'wait', label: 'WorkBuddy 接上了', ttlMs: 10000 } },
    UserPromptSubmit: { state: 'thinking', activity: { kind: 'chat', label: '收到指令', ttlMs: 60000 }, message: '' },
    PreToolUse: { state: 'working', activityFromTool: true },
    PostToolUse: { state: 'working', activityFromTool: true },
    PostToolUseFailure: { state: 'error', activity: { kind: 'done', label: '工具报错', ttlMs: 12000 } },
    Stop: { state: 'idle', activity: { kind: 'done', label: '这轮做完了', ttlMs: 8000 } },
    StopFailure: { state: 'error', activity: { kind: 'done', label: '这轮中断了', ttlMs: 12000 } },
    SessionEnd: { state: 'sleepy', clearActivity: true },
    Notification: { state: 'attention' },
    PreCompact: { state: 'thinking', activity: { kind: 'wait', label: '压缩上下文', ttlMs: 30000 } }
  },

  // 工具名 → 徽标 kind。认不出来的落到 custom，不用猜
  toolKinds: {
    Bash: 'build', Shell: 'build', Terminal: 'build',
    Read: 'search', Grep: 'search', Glob: 'search', WebSearch: 'search', WebFetch: 'search',
    Edit: 'code', Write: 'code', MultiEdit: 'code', NotebookEdit: 'code',
    Task: 'wait', TodoWrite: 'focus'
  }
};
