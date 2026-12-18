/**
 * 工作台左下角日期（侧栏底部，替代已删除的状态栏）
 * ---------------------------------------------------------------
 * 在 #sidebar-date 中显示「今天 YYYY-MM-DD」；跨零点自动刷新（定时器对齐到下一天 00:00:05），
 * 窗口重新可见时补一次刷新。纯展示，不读写 storage。
 */
(function () {
  'use strict';

  function pad(n) {
    return n < 10 ? '0' + n : '' + n;
  }
  function todayStr(d) {
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  }
  function render() {
    var el = document.getElementById('sidebar-date');
    if (!el) return;
    var text = '今天 ' + todayStr(new Date());
    if (el.textContent !== text) el.textContent = text;
    el.title = text;
  }
  function schedule() {
    var now = new Date();
    var next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 5);
    var ms = Math.max(1000, next.getTime() - now.getTime());
    setTimeout(function () {
      render();
      schedule();
    }, ms);
  }
  render();
  schedule();
  document.addEventListener('visibilitychange', function () {
    if (!document.hidden) render();
  });
  window.WBClock = { todayStr: todayStr, refresh: render };
})();
