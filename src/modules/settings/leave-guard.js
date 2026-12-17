/**
 * 设置页 · 离开未保存守卫（三按钮确认弹窗）
 * ---------------------------------------------------------------
 * 由模块契约 guardLeave 调用（kernel.open 保持同步返回，异步确认后才真正跳转）：
 *   - 复用设置页 hasUnsaved()：无未保存修改直接返回 true（立即放行）；
 *   - 有未保存修改时弹三按钮「继续编辑 / 不保存并离开 / 保存并离开」：
 *       · 继续编辑：关闭弹窗留在设置页，Promise 解析 false；
 *       · 不保存并离开：丢弃草稿（由 kernel 卸载清理），解析 true 跳转；
 *       · 保存并离开：走现有 save() 流程，成功才解析 true；失败留在设置页显示错误；
 *   - 点遮罩 / × / Esc 与「继续编辑」等价（释放锁，不离开）；按钮一次结算，防双击重复。
 * 只处理程序内切换页面，不处理关闭应用窗口。
 * 对外：window.WBSettingsLeaveGuard = { guard(nav, deps) }
 *   deps: { hasUnsaved(), save() → Promise<{ok,error}> }
 */
(function (root) {
  'use strict';

  var O = root.WBOverlay;

  function el(tag, cls, text) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function guard(nav, deps) {
    var d = deps || {};
    var dirty = false;
    try {
      dirty = typeof d.hasUnsaved === 'function' && !!d.hasUnsaved();
    } catch (_) {
      dirty = false;
    }
    if (!dirty) return true;
    if (!O || !O.ui || typeof O.ui.openDialog !== 'function') return true;

    return new Promise(function (resolve) {
      var locked = false;
      var done = false;
      var dialog = null;

      function finish(v) {
        if (done) return;
        done = true;
        resolve(!!v);
      }
      /** 首次点击 / 关闭才结算；之后双击、遮罩、Esc 一律忽略 */
      function lock() {
        if (locked) return false;
        locked = true;
        return true;
      }

      var body = el('div', 'sf-body t16949-leave-dialog');
      body.appendChild(el('p', 'sf-hint', '当前设置页有未保存的修改。要在离开前保存吗？'));
      body.appendChild(
        el('p', 'sf-hint', '「不保存并离开」会丢弃本次草稿并回到已保存的设置；「保存并离开」只有保存成功后才切换页面。')
      );

      function button(label, primary, onClick) {
        return {
          label: label,
          primary: primary,
          onClick: function () {
            if (!lock()) return;
            if (dialog) dialog.close();
            onClick();
          },
        };
      }

      dialog = O.ui.openDialog({
        title: '离开设置页？',
        body: body,
        width: 520,
        footer: [
          button('继续编辑', false, function () {
            finish(false);
          }),
          button('不保存并离开', false, function () {
            finish(true);
          }),
          button('保存并离开', true, function () {
            var p;
            try {
              p = typeof d.save === 'function' ? d.save() : { ok: false, error: '保存流程不可用' };
            } catch (_) {
              finish(false);
              return;
            }
            Promise.resolve(p).then(
              function (res) {
                finish(!!(res && res.ok));
              },
              function () {
                finish(false);
              }
            );
          }),
        ],
        onClose: function () {
          // 遮罩 / × / Esc 且尚未结算：等价继续编辑，释放内核锁
          if (lock()) finish(false);
        },
      });
    });
  }

  root.WBSettingsLeaveGuard = { guard: guard };
})(window);
