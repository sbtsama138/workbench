/**
 * 首页 · 日期表头点击与 pin 交互控制器（事件委托；只回调，不读写 storage）
 * ---------------------------------------------------------------
 *   - 点击 .lc-day 任意日期格：按点击 x 相对格左边缘与 chart 的 --lc-day-w 换算成具体某一天
 *     （多日刻度按日宽取整并夹在格跨度 data-span 内），回调 onDayClick(date)；
 *   - 点击 .lc-pin 图钉：回调 onPinClick(date)（由上层打开编辑弹窗）；
 *   - 右键 .lc-pin：preventDefault 后回调 onPinMenu(date, event)（由上层弹 WBOverlay 菜单）。
 * 纯换算 dayAt(start, span, dayW, offsetX) 可由 Node require 直接测。
 * 对外：window.WBLifecyclePinUI = { attach(rootEl, { onDayClick, onPinClick, onPinMenu }) -> { detach() }, dayAt }
 */
(function (root, factory) {
  'use strict';
  var LM = root && root.WBLifecycleModel ? root.WBLifecycleModel : null;
  if (!LM && typeof module !== 'undefined' && module.exports) LM = require('./lifecycle-model.js');
  var api = factory(LM);
  if (root) root.WBLifecyclePinUI = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : null, function (LM) {
  'use strict';

  /** 日期格内 x 偏移（px）→ 具体某天；多日刻度按日宽取整并夹在格跨度内 */
  function dayAt(start, span, dayW, offsetX) {
    if (!LM || !LM.isValidDate(start)) return '';
    var sp = Number(span) > 0 ? Math.round(Number(span)) : 1;
    var w = Number(dayW) > 0 ? Number(dayW) : 16;
    var idx = Math.floor((Number(offsetX) || 0) / w);
    if (!(idx >= 0)) idx = 0;
    if (idx > sp - 1) idx = sp - 1;
    return LM.addDays(start, idx);
  }

  function attach(rootEl, opts) {
    var o = opts || {};
    function chartOf() {
      return rootEl.querySelector('.lc-chart');
    }
    function dayWidthOf(chart) {
      if (!chart) return 16;
      var v = parseFloat(getComputedStyle(chart).getPropertyValue('--lc-day-w'));
      if (!(v > 0)) v = parseFloat(chart.style.getPropertyValue('--lc-day-w'));
      return v > 0 ? v : 16;
    }
    function dayFromCell(cell, clientX) {
      var chart = chartOf();
      var rect = cell.getBoundingClientRect();
      return dayAt(cell.dataset.date || '', cell.dataset.span || 1, dayWidthOf(chart), clientX - rect.left);
    }
    function onClick(e) {
      var t = e.target;
      if (!t || !t.closest) return;
      var pinEl = t.closest('.lc-pin');
      if (pinEl && rootEl.contains(pinEl)) {
        var pd = pinEl.dataset.pinDate || '';
        if (pd && typeof o.onPinClick === 'function') {
          e.preventDefault();
          o.onPinClick(pd);
        }
        return;
      }
      var cell = t.closest('.lc-day');
      if (cell && rootEl.contains(cell)) {
        var date = dayFromCell(cell, e.clientX);
        if (date && typeof o.onDayClick === 'function') o.onDayClick(date);
      }
    }
    function onContextMenu(e) {
      var t = e.target;
      var pinEl = t && t.closest ? t.closest('.lc-pin') : null;
      if (!pinEl || !rootEl.contains(pinEl)) return;
      e.preventDefault();
      var pd = pinEl.dataset.pinDate || '';
      if (pd && typeof o.onPinMenu === 'function') o.onPinMenu(pd, e);
    }
    function pinOf(e) {
      var t = e.target;
      var p = t && t.closest ? t.closest('.lc-pin') : null;
      return p && rootEl.contains(p) ? p : null;
    }
    function onFocusIn(e) {
      var p = pinOf(e);
      if (p) p.classList.add('is-tip');
    }
    function onFocusOut(e) {
      var p = pinOf(e);
      if (p) p.classList.remove('is-tip');
    }
    rootEl.addEventListener('click', onClick);
    rootEl.addEventListener('contextmenu', onContextMenu);
    rootEl.addEventListener('focusin', onFocusIn);
    rootEl.addEventListener('focusout', onFocusOut);
    return {
      detach: function () {
        rootEl.removeEventListener('click', onClick);
        rootEl.removeEventListener('contextmenu', onContextMenu);
        rootEl.removeEventListener('focusin', onFocusIn);
        rootEl.removeEventListener('focusout', onFocusOut);
      },
    };
  }

  return { attach: attach, dayAt: dayAt };
});
