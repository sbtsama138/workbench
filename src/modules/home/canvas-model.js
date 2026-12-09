/**
 * 工作流画布纯逻辑
 * ---------------------------------------------------------------
 * 只做数学：横排布局、连接点选择、贝塞尔路径、命中检测、包围盒。
 * 不碰 DOM、不碰 storage，可被 Node 直接 require 做自检。
 *
 * 坐标一律为「世界坐标」（画布内容坐标），屏幕坐标由 canvas.js 换算。
 */
(function (root, factory) {
  'use strict';
  var api = factory();
  if (root) {
    root.WBHome = root.WBHome || {};
    root.WBHome.canvasModel = api;
  }
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : null, function () {
  'use strict';

  var DEFAULT_W = 280;
  var DEFAULT_H = 200;
  var GAP = 36;
  var ORIGIN_X = 48;
  var ORIGIN_Y = 48;

  var MIN_W = 120;
  var MAX_W = 1600;
  var MIN_H = 56;
  var MAX_H = 1200;
  var MAX_POS = 20000;

  function clamp(v, min, max) {
    var n = Number(v);
    if (!isFinite(n)) return min;
    return Math.min(max, Math.max(min, Math.round(n)));
  }

  function complete(stage) {
    return !!(stage && 'x' in stage && 'y' in stage && 'w' in stage && 'h' in stage);
  }

  /**
   * 一键整理：按数组顺序横排一行，直接写回 stages。
   * 返回是否发生了改变（用于判断要不要落盘）。
   */
  function arrange(stages, opts) {
    if (!Array.isArray(stages) || !stages.length) return false;
    opts = opts || {};
    var gap = opts.gap === undefined ? GAP : Number(opts.gap);
    var changed = false;
    var x = ORIGIN_X;
    stages.forEach(function (s) {
      if (!s || typeof s !== 'object') return;
      var w = clamp(s.w === undefined ? DEFAULT_W : s.w, MIN_W, MAX_W);
      var h = clamp(s.h === undefined ? DEFAULT_H : s.h, MIN_H, MAX_H);
      if (s.x !== x || s.y !== ORIGIN_Y || s.w !== w || s.h !== h) {
        s.x = x;
        s.y = ORIGIN_Y;
        s.w = w;
        s.h = h;
        changed = true;
      }
      x += w + gap;
    });
    return changed;
  }

  function center(r) {
    return { x: r.x + r.w / 2, y: r.y + r.h / 2 };
  }

  /**
   * 选连接边：横向距离更远就走左右，否则走上下。
   * 返回两端锚点与控制点（控制点沿出边方向外推，形成平滑曲线）。
   */
  function pickSides(a, b) {
    var ca = center(a);
    var cb = center(b);
    var dx = cb.x - ca.x;
    var dy = cb.y - ca.y;
    var horizontal = Math.abs(dx) >= Math.abs(dy);
    var out = {};
    if (horizontal) {
      var toRight = dx >= 0;
      out.x1 = toRight ? a.x + a.w : a.x;
      out.y1 = ca.y;
      out.x2 = toRight ? b.x : b.x + b.w;
      out.y2 = cb.y;
      var hoff = Math.min(160, Math.max(36, Math.abs(out.x2 - out.x1) * 0.45));
      out.cx1 = out.x1 + (toRight ? hoff : -hoff);
      out.cy1 = out.y1;
      out.cx2 = out.x2 + (toRight ? -hoff : hoff);
      out.cy2 = out.y2;
    } else {
      var down = dy >= 0;
      out.x1 = ca.x;
      out.y1 = down ? a.y + a.h : a.y;
      out.x2 = cb.x;
      out.y2 = down ? b.y : b.y + b.h;
      var voff = Math.min(160, Math.max(36, Math.abs(out.y2 - out.y1) * 0.45));
      out.cx1 = out.x1;
      out.cy1 = out.y1 + (down ? voff : -voff);
      out.cx2 = out.x2;
      out.cy2 = out.y2 + (down ? -voff : voff);
    }
    return out;
  }

  /** 贝塞尔连线路径（世界坐标）。 */
  function linkPath(a, b) {
    if (!a || !b) return '';
    var p = pickSides(a, b);
    return (
      'M ' + p.x1 + ' ' + p.y1 + ' C ' + p.cx1 + ' ' + p.cy1 + ', ' + p.cx2 + ' ' + p.cy2 + ', ' + p.x2 + ' ' + p.y2
    );
  }

  function rectsOverlap(a, b) {
    return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
  }

  /** 多个矩形的包围盒；空数组返回零尺寸。 */
  function bounds(rects, pad) {
    var p = pad || 0;
    if (!rects.length) return { x: 0, y: 0, w: 0, h: 0 };
    var minX = Infinity;
    var minY = Infinity;
    var maxX = -Infinity;
    var maxY = -Infinity;
    rects.forEach(function (r) {
      if (r.x < minX) minX = r.x;
      if (r.y < minY) minY = r.y;
      if (r.x + r.w > maxX) maxX = r.x + r.w;
      if (r.y + r.h > maxY) maxY = r.y + r.h;
    });
    return { x: minX - p, y: minY - p, w: maxX - minX + p * 2, h: maxY - minY + p * 2 };
  }

  function clampGeom(g) {
    return {
      x: clamp(g.x, -MAX_POS, MAX_POS),
      y: clamp(g.y, -MAX_POS, MAX_POS),
      w: clamp(g.w, MIN_W, MAX_W),
      h: clamp(g.h, MIN_H, MAX_H),
    };
  }

  /** 新节点落点：现有内容最右侧再往右一格，避免叠在已有卡片上。 */
  function nextSlot(stages) {
    var count = Array.isArray(stages) ? stages.length : 0;
    if (!count) return { x: ORIGIN_X, y: ORIGIN_Y, w: DEFAULT_W, h: DEFAULT_H };
    var maxRight = ORIGIN_X;
    stages.forEach(function (s) {
      if (!s || !complete(s)) return;
      var right = Number(s.x) + Number(s.w);
      if (right > maxRight) maxRight = right;
    });
    return { x: maxRight + GAP, y: ORIGIN_Y, w: DEFAULT_W, h: DEFAULT_H };
  }

  return {
    DEFAULT_W: DEFAULT_W,
    DEFAULT_H: DEFAULT_H,
    GAP: GAP,
    ORIGIN_X: ORIGIN_X,
    ORIGIN_Y: ORIGIN_Y,
    MIN_W: MIN_W,
    MAX_W: MAX_W,
    MIN_H: MIN_H,
    MAX_H: MAX_H,
    clamp: clamp,
    complete: complete,
    arrange: arrange,
    pickSides: pickSides,
    linkPath: linkPath,
    rectsOverlap: rectsOverlap,
    bounds: bounds,
    clampGeom: clampGeom,
    nextSlot: nextSlot,
  };
});
