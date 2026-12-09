/**
 * 应用引导
 * ---------------------------------------------------------------
 * 只做三件事：校验宿主桥 → 读取清单 → 交给 kernel 启动。
 * 这里不写任何业务逻辑。
 */
(function () {
  'use strict';

  function fatal(message, detail) {
    document.getElementById('view').innerHTML =
      '<div class="crash-panel">' +
      '<div class="crash-icon">!</div>' +
      '<h2>工作台启动失败</h2>' +
      '<p class="crash-desc">' +
      String(message).replace(/</g, '&lt;') +
      '</p>' +
      (detail ? '<pre class="fatal-detail">' + String(detail).replace(/</g, '&lt;') + '</pre>' : '') +
      '</div>';
    var st = document.getElementById('save-state');
    if (st) {
      st.textContent = '启动失败';
      st.dataset.kind = 'error';
    }
  }

  if (!window.wbHost) {
    fatal('未检测到桌面宿主环境。请通过桌面入口启动工作台，不要用浏览器直接打开页面。');
    return;
  }

  var WB = window.Workbench;
  if (!WB || !WB.kernel) {
    fatal('核心框架未加载，请检查 src/core 下的脚本是否完整。');
    return;
  }

  var manifest = window.WorkbenchManifest || { modules: [] };

  WB.kernel.boot(manifest).catch(function (err) {
    console.error('[boot]', err);
    fatal(err && err.message ? err.message : String(err), err && err.stack);
  });
})();
