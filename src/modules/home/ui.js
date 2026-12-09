/**
 * 通用浮层：对话框、下拉菜单（首页别名）
 * ---------------------------------------------------------------
 * 实现已抽到 core/overlay.js（index.html 里先于 modules/manifest.js 加载），
 * 本文件只把同一组能力转发到 WBHome.ui，保证首页原调用点一字不改。
 * 对外键位与行为保持：openDialog / dropdown / closeMenus / closeTransient。
 */
(function (root) {
  'use strict';
  var H = (root.WBHome = root.WBHome || {});
  var overlay = root.WBOverlay;

  if (!overlay || !overlay.ui) {
    console.error('[home] core/overlay.js 未加载，浮层不可用');
    var fail = function () {
      throw new Error('浮层组件未加载（core/overlay.js）');
    };
    H.ui = {
      openDialog: fail,
      dropdown: fail,
      closeMenus: function () {},
      closeTransient: function () {},
    };
    return;
  }

  H.ui = overlay.ui;
})(window);
