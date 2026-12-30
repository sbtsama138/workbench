/**
 * 动效纯逻辑（Node 可 require，渲染层挂 window.WBMotionModel）
 * ---------------------------------------------------------------
 * 速度档位用「速度倍数」表达：时长 = 基准时长 ÷ 速度倍数。
 * 舒缓 0.75× → 时长变长（更慢）；轻快 1.35× → 时长变短（更快）；关闭 0 → 无过渡。
 */
(function (root) {
  'use strict';

  var DEFAULT = 'normal';
  var LEVELS = [
    { id: 'off', name: '关闭', speed: 0 },
    { id: 'slow', name: '舒缓 0.75×', speed: 0.75 },
    { id: 'normal', name: '标准 1×', speed: 1 },
    { id: 'fast', name: '轻快 1.35×', speed: 1.35 },
  ];
  var NAMES = { off: '关闭', slow: '舒缓 0.75×', normal: '标准 1×', fast: '轻快 1.35×' };

  function normalize(level) {
    var s = String(level === undefined || level === null ? '' : level).trim().toLowerCase();
    for (var i = 0; i < LEVELS.length; i++) if (LEVELS[i].id === s) return s;
    return DEFAULT;
  }

  function speedOf(level) {
    var id = normalize(level);
    for (var i = 0; i < LEVELS.length; i++) if (LEVELS[i].id === id) return LEVELS[i].speed;
    return 1;
  }

  /** 按速度档位把基准时长换算为实际时长（ms）；关闭返回 0 */
  function durationFor(baseMs, level) {
    var sp = speedOf(level);
    if (!sp) return 0;
    return Math.max(0, Math.round(Number(baseMs) / sp));
  }

  /** 错峰延迟：第 index 块（最多按第 5 块算）的延迟毫秒数；关闭或减弱动态返回 0 */
  function staggerFor(baseMs, index, level) {
    var sp = speedOf(level);
    if (!sp) return 0;
    var i = Math.max(0, Math.min(5, Number(index) || 0));
    return Math.round((Number(baseMs) * i) / sp);
  }

  function labelOf(level) {
    return NAMES[normalize(level)];
  }

  var API = {
    DEFAULT: DEFAULT,
    LEVELS: LEVELS,
    IDS: ['off', 'slow', 'normal', 'fast'],
    normalize: normalize,
    speedOf: speedOf,
    durationFor: durationFor,
    staggerFor: staggerFor,
    labelOf: labelOf,
  };

  if (root) root.WBMotionModel = API;
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
})(typeof window !== 'undefined' ? window : null);
