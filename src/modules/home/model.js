/**
 * 首页纯逻辑：日期、超期判断、颜色、堆叠布局
 * ---------------------------------------------------------------
 * 不碰 DOM、不碰 storage，可被 Node 直接 require 做自检。
 */
(function (root, factory) {
  'use strict';
  var api = factory();
  if (root) {
    root.WBHome = root.WBHome || {};
    root.WBHome.model = api;
  }
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : null, function () {
  'use strict';

  var DAY_MS = 86400000;

  function pad2(n) {
    return String(n).padStart(2, '0');
  }

  /** 本地日期 YYYY-MM-DD（不能用 toISOString，UTC 会在凌晨差一天）。 */
  function toISODate(d) {
    var t = d instanceof Date ? d : new Date();
    return t.getFullYear() + '-' + pad2(t.getMonth() + 1) + '-' + pad2(t.getDate());
  }

  function todayISO() {
    return toISODate(new Date());
  }

  /** 'YYYY-MM-DD' → UTC 毫秒（只用于比较，不做时区换算）。 */
  function parseISO(s) {
    if (typeof s !== 'string') return null;
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
    if (!m) return null;
    return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  }

  function isOverdue(stage, today) {
    if (!stage || stage.status === 'done' || !stage.deadline) return false;
    var deadline = parseISO(stage.deadline);
    var now = parseISO(today || todayISO());
    if (deadline === null || now === null) return false;
    return deadline < now;
  }

  function daysOverdue(stage, today) {
    var deadline = parseISO(stage.deadline);
    var now = parseISO(today || todayISO());
    if (deadline === null || now === null) return 0;
    return Math.max(0, Math.round((now - deadline) / DAY_MS));
  }

  function clamp(v, min, max) {
    var n = Number(v);
    if (!isFinite(n)) return min;
    return Math.min(max, Math.max(min, n));
  }

  function hexToRgb(hex) {
    var m = /^#?([0-9a-fA-F]{6})$/.exec(String(hex || ''));
    if (!m) return { r: 255, g: 255, b: 255 };
    var n = parseInt(m[1], 16);
    return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
  }

  function rgbToHex(r, g, b) {
    var h = function (v) {
      var s = Math.round(clamp(v, 0, 255)).toString(16);
      return s.length === 1 ? '0' + s : s;
    };
    return '#' + h(r) + h(g) + h(b);
  }

  /** 取与背景对比更强的文字色（深色 / 白色）。 */
  function contrastOn(hex) {
    var c = hexToRgb(hex);
    var channel = function (v) {
      var s = v / 255;
      return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
    };
    var lum = 0.2126 * channel(c.r) + 0.7152 * channel(c.g) + 0.0722 * channel(c.b);
    return lum > 0.55 ? '#1b2433' : '#ffffff';
  }

  /** 按高度依次堆叠，返回每个节点的顶部坐标与总高度。 */
  function stackTops(heights, gap) {
    var tops = [];
    var y = 0;
    var g = Number(gap) || 0;
    for (var i = 0; i < heights.length; i++) {
      tops.push(y);
      y += (Number(heights[i]) || 0) + (i < heights.length - 1 ? g : 0);
    }
    return { tops: tops, total: y };
  }

  return {
    toISODate: toISODate,
    todayISO: todayISO,
    parseISO: parseISO,
    isOverdue: isOverdue,
    daysOverdue: daysOverdue,
    clamp: clamp,
    hexToRgb: hexToRgb,
    rgbToHex: rgbToHex,
    contrastOn: contrastOn,
    stackTops: stackTops,
  };
});
