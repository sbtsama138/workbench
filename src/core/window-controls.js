/**
 * 顶栏自绘窗口按钮（core）
 * ---------------------------------------------------------------
 * 主窗口去掉系统标题栏与右上角原生按钮后，由本脚本把顶栏三个按钮接到主进程
 * （preload 暴露的 window.wbWindow，能力在 lib/window-controls.js）；并同步最大化 / 还原图标。
 * 主进程通道缺失时（如无宿主的最小测试窗口）隐藏按钮，避免出现点不动的假按钮。
 */
(function (root) {
  'use strict';
  var doc = root.document;
  var box = doc.getElementById('wb-winbtns');
  if (!box) return;
  var api = root.wbWindow;
  if (!api) {
    box.hidden = true;
    return;
  }
  function maxBtn() { return box.querySelector('[data-win="maximize"]'); }
  function setMax(on) {
    var b = maxBtn();
    if (!b) return;
    b.classList.toggle('is-max', !!on);
    var label = on ? '还原' : '最大化';
    b.setAttribute('title', label);
    b.setAttribute('aria-label', label);
  }
  box.addEventListener('click', function (e) {
    var btn = e.target && e.target.closest ? e.target.closest('.wb-win-btn') : null;
    if (!btn) return;
    var act = btn.getAttribute('data-win');
    if (act === 'minimize' && typeof api.minimize === 'function') api.minimize();
    else if (act === 'maximize' && typeof api.toggleMaximize === 'function') api.toggleMaximize();
    else if (act === 'close' && typeof api.close === 'function') api.close();
  });
  if (typeof api.onMaximizedChange === 'function') api.onMaximizedChange(setMax);
})(window);
