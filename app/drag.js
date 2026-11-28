// 拖拽用的纯计算，方便单测：光标在屏幕上动了多少，窗口就该挪多少。
// 只做取整和「没变就不动」的判断——这两件事决定了拖动时有多少次真正调
// SetWindowPos。没有状态、不碰窗口，主进程和测试共用同一份逻辑。

function round(n) {
  return Math.round(Number.isFinite(n) ? n : 0);
}

// 按下那一刻：记光标原点和窗口原点，之后都按偏移量走
function startDrag(bounds, cursor) {
  const b = bounds || {};
  return {
    cx: round(cursor && cursor.x),
    cy: round(cursor && cursor.y),
    wx: round(b.x),
    wy: round(b.y)
  };
}

// 每次光标采样：算出窗口该在的位置；和上次一样就返回 null，免得白挪一次
function nextPosition(state, cursor, last) {
  if (!state || !cursor) return null;
  const x = state.wx + round(cursor.x) - state.cx;
  const y = state.wy + round(cursor.y) - state.cy;
  if (last && last.x === x && last.y === y) return null;
  return { x, y };
}

// 拖完贴边时至少留一点在屏幕里，别把鱼丢到看不见的地方
function clampToWorkArea(pos, area, size) {
  if (!pos || !area) return pos;
  const w = Math.max(0, round(size && size.width));
  const h = Math.max(0, round(size && size.height));
  const minX = area.x - Math.round(w * 0.25);
  const maxX = area.x + area.width - Math.round(w * 0.75);
  const minY = area.y - Math.round(h * 0.1);
  const maxY = area.y + area.height - Math.round(h * 0.5);
  return {
    x: Math.min(maxX, Math.max(minX, pos.x)),
    y: Math.min(maxY, Math.max(minY, pos.y))
  };
}

exports.startDrag = startDrag;
exports.nextPosition = nextPosition;
exports.clampToWorkArea = clampToWorkArea;
