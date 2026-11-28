// 贴边收纳的纯计算：判断落在哪条边、算出收起后窗口该在哪。
// 主进程只负责动画和计时，几何都在这儿，方便单测。

const EDGE_TRIGGER = 44;   // 松手时离屏幕边这么近就算贴边
const PEEK_WIDTH = 140;    // 收起后露在外面的宽度（鲸鱼的脸大概这么宽）

function detectEdge(bounds, area, trigger) {
  if (!bounds || !area) return null;
  const t = Number.isFinite(trigger) ? trigger : EDGE_TRIGGER;
  const right = area.x + area.width;
  if (bounds.x - area.x <= t) return 'left';
  if (right - (bounds.x + bounds.width) <= t) return 'right';
  return null;
}

// 收起时只留 PEEK_WIDTH 在屏幕里：左边贴边就往左挪出去大半个身子
function dockPosition(edge, area, size, hidden, visibleWidth) {
  if (!edge || !area || !size) return null;
  const peek = Math.max(0, Math.min(size.width, Number.isFinite(visibleWidth) ? visibleWidth : PEEK_WIDTH));
  const x = edge === 'left'
    ? (hidden ? area.x - (size.width - peek) : area.x)
    : (hidden ? area.x + area.width - peek : area.x + area.width - size.width);
  // 竖向尽量整个人在屏幕里；屏幕比窗口还矮时才允许贴边
  const minY = area.y;
  const maxY = area.y + Math.max(0, area.height - size.height);
  const y = Math.min(maxY, Math.max(minY, size.y));
  return { x, y };
}

exports.EDGE_TRIGGER = EDGE_TRIGGER;
exports.PEEK_WIDTH = PEEK_WIDTH;
exports.detectEdge = detectEdge;
exports.dockPosition = dockPosition;
