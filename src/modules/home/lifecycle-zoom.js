/**
 * 首页甘特图 · Ctrl+滚轮横向无级缩放（纯逻辑，Node 可直接 require）
 * ---------------------------------------------------------------
 * 约定：1× 为默认档，也是最小档（不可再缩小）；连续放大到 4×，只改横向时间刻度。
 * 锚点换算：缩放前后让鼠标所指的那一天仍停在鼠标位置。
 * 对渲染层：window.WBLifecycleZoom = { MIN_FACTOR, MAX_FACTOR, clampFactor, nextFactor, percent, label, anchorDayIndex, scrollLeftForAnchor }
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.WBLifecycleZoom = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  var MIN_FACTOR = 1;
  var MAX_FACTOR = 4;
  var WHEEL_RATE = 0.0015; // 滚轮一格（deltaY≈100）约放大 16%，连续平滑

  function clampFactor(f) {
    var n = Number(f);
    if (!isFinite(n) || n < MIN_FACTOR) return MIN_FACTOR;
    if (n > MAX_FACTOR) return MAX_FACTOR;
    return n;
  }
  /** 连续倍率：向上滚（deltaY<0）放大，向下滚缩小；结果限制在 [1, 4] 并保留 3 位小数 */
  function nextFactor(cur, deltaY) {
    var f = clampFactor(cur);
    var d = Number(deltaY) || 0;
    var next = f * Math.exp(-d * WHEEL_RATE);
    return Math.round(clampFactor(next) * 1000) / 1000;
  }
  function percent(f) {
    return Math.round(clampFactor(f) * 100);
  }
  function label(f) {
    return percent(f) + '%';
  }
  /** 鼠标横坐标换算成时间轴上的「第几天」位置（含小数，以时间轴起点为 0；左侧冻结列不算） */
  function anchorDayIndex(opts) {
    var o = opts || {};
    var x = (Number(o.cursorX) || 0) - (Number(o.scrollRectLeft) || 0) + (Number(o.scrollLeft) || 0) - (Number(o.labelW) || 0);
    var dayW = Number(o.dayW) || 0;
    var idx = dayW > 0 ? x / dayW : 0;
    var total = Number(o.totalDays) || 0;
    if (idx < 0) idx = 0;
    if (total > 0 && idx > total) idx = total;
    return idx;
  }
  /** 按锚点与新的日宽算出应设置的 scrollLeft，让锚点仍停在鼠标位置 */
  function scrollLeftForAnchor(opts) {
    var o = opts || {};
    var sl = (Number(o.labelW) || 0) + (Number(o.dayIndex) || 0) * (Number(o.newDayW) || 0) - (Number(o.cursorOffset) || 0);
    if (sl < 0) sl = 0;
    var max = Number(o.maxScroll);
    if (isFinite(max) && max >= 0 && sl > max) sl = max;
    return sl;
  }
  return {
    MIN_FACTOR: MIN_FACTOR,
    MAX_FACTOR: MAX_FACTOR,
    WHEEL_RATE: WHEEL_RATE,
    clampFactor: clampFactor,
    nextFactor: nextFactor,
    percent: percent,
    label: label,
    anchorDayIndex: anchorDayIndex,
    scrollLeftForAnchor: scrollLeftForAnchor,
  };
});
