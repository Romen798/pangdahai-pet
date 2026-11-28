/*
 * 桌宠名字的小工具：默认名、清洗、长度限制
 * 单独拆出来是为了能直接单测（dev\name-test.js）
 */
const DEFAULT_NAME = '大肥鲸';
const MAX_LEN = 8;

function normalizeName(v) {
  if (typeof v !== 'string') return DEFAULT_NAME;
  // 去掉首尾空白、换行、控制字符；连续空格压成一个
  let s = v.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!s) return DEFAULT_NAME;
  // 按可见字符数截断（中文、emoji 都算一个）
  const chars = Array.from(s);
  if (chars.length > MAX_LEN) s = chars.slice(0, MAX_LEN).join('');
  return s;
}

module.exports = { DEFAULT_NAME, MAX_LEN, normalizeName };
