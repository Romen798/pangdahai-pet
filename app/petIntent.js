/*
 * petIntent.js —— 判断这句话是"闲聊"还是"派活"
 *
 * 纯本地规则：不调模型、不发网络，错了也只是多说一句，不会造成后果。
 * 刻意保守：
 *   1. 带问号 / "吗" 的，一律当闲聊（"帮我看看这个对不对？"不是任务）
 *   2. 显式前缀 "/task" 永远算任务，用来兜住规则漏掉的说法
 *   3. 只在出现祈使结构（帮我+动作、把X跑一下、盯/跑/查一下）时才认
 */

'use strict';

const ACTION = '盯|看|跑|查|整理|生成|做|弄|部署|打包|构建|测试|编译|下载|上传|备份|清理|写|总结|翻译|导出|拉取|提交';

const PATTERNS = [
  // 帮我 / 替我 / 给我 + 动作
  new RegExp('(帮我|替我|给我|帮忙|麻烦你)(一下|把|将)?[^，。！？!?]{0,20}(' + ACTION + ')'),
  // 把 X 跑一下 / 查一下
  new RegExp('(把|将)[^，。！？!?]{1,24}(跑一下|跑一遍|查一下|看一下 |整理一下|生成一下|打包|部署|构建|测试|编译|清理)'),
  // 祈使开头：盯一下构建 / 跑一遍测试
  new RegExp('^(盯|跑|查|整理|生成|部署|打包|构建|测试|编译|下载|上传|备份|清理)(一下|一遍|着|个|完|下)'),
  // 带量词的祈使：生成一份周报 / 整理一下清单
  new RegExp('^(生成|写|整理|导出|总结|备份|清理|下载)(一份|一个|一张|个|下|一下)')
];

function classify(raw) {
  const original = String(raw == null ? '' : raw).trim();
  const text = original.slice(0, 200);
  if (!text) return { task: false, text: '' };

  if (/^\/task\s+/i.test(text)) {
    return { task: true, text: text.replace(/^\/task\s+/i, '').trim() };
  }

  const asksQuestion = /[？?]\s*$/.test(text) || /吗\s*$/.test(text);
  if (asksQuestion) return { task: false, text };

  const hit = PATTERNS.some((re) => re.test(text));
  return { task: hit, text };
}

module.exports = { classify, ACTION, PATTERNS };
