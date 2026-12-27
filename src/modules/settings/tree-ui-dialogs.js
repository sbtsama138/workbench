/**
 * 设置页 · 标准目录树弹窗辅助（输入 / 确认）
 * 统一走 WBOverlay.ui.openDialog；onSubmit/onConfirm 里调 fail(msg) 表示留在弹窗并提示。
 */
(function (root) {
  'use strict';
  var el = root.WBOverlay.el;

  var O = root.WBOverlay;
  var errNode = O.form.errNode;
  var showErr = O.form.showErr;


  function input(opts) {
    var o = opts || {};
    var body = el('div', 'sf-body');
    if (o.hint) body.appendChild(el('p', 'sf-hint', o.hint));
    var box = el('input', 'fd-input ' + (o.cls || ''));
    box.type = 'text';
    if (o.initial !== undefined) box.value = o.initial;
    if (o.placeholder) box.placeholder = o.placeholder;
    var err = errNode();
    body.appendChild(box);
    body.appendChild(err);
    var dialog;
    function submit() {
      var stopped = false;
      o.onSubmit(box.value, function (msg) {
        stopped = true;
        showErr(err, msg);
      });
      if (stopped) {
        box.focus();
        return;
      }
      if (dialog) dialog.close();
    }
    box.addEventListener('input', function () {
      showErr(err, '');
    });
    box.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') submit();
    });
    dialog = O.ui.openDialog({
      title: o.title || '',
      body: body,
      width: o.width || 460,
      footer: [
        { label: '取消', onClick: function () { if (dialog) dialog.close(); } },
        { label: o.okLabel || '保存', primary: true, onClick: submit },
      ],
    });
    box.focus();
    if (o.select !== false) box.select();
  }

  function confirm(opts) {
    var o = opts || {};
    var body = el('div', 'sf-body');
    if (o.text) body.appendChild(el('p', 'sf-hint', o.text));
    var err = errNode();
    body.appendChild(err);
    var dialog;
    function submit() {
      var stopped = false;
      o.onConfirm(function (msg) {
        stopped = true;
        showErr(err, msg);
      });
      if (stopped) return;
      if (dialog) dialog.close();
    }
    dialog = O.ui.openDialog({
      title: o.title || '',
      body: body,
      width: o.width || 440,
      footer: [
        { label: '取消', onClick: function () { if (dialog) dialog.close(); } },
        { label: o.okLabel || '确定', danger: !!o.danger, onClick: submit },
      ],
    });
  }

  root.WBTreeUIDialogs = { input: input, confirm: confirm };
})(window);
