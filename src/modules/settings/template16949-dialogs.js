/**
 * 设置页 · 16949 检查表弹窗（类别 / 检查项）
 * ---------------------------------------------------------------
 * 只收集表单并回调，不改草稿；草稿由 settings/template16949-ui.js 维护。
 * 弹窗走 WBOverlay.ui.openDialog，表单复用 lifecycle.css 的 lc-form/lc-field/lc-input 等共享类。
 * 对外：window.WBTemplate16949Dialogs = { openItem, openGroup }
 */
(function (root) {
  'use strict';

  var O = root.WBOverlay;
  var LM = root.WBLifecycleModel;

  function el(tag, cls, text) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function field(labelText, control) {
    var row = el('div', 'lc-field');
    row.appendChild(el('span', 'lc-field-label', labelText));
    row.appendChild(control);
    return row;
  }

  function input(value, maxLen, placeholder) {
    var node = el('input', 'lc-input');
    node.type = 'text';
    node.maxLength = maxLen;
    node.spellcheck = false;
    node.placeholder = placeholder || '';
    node.value = value || '';
    return node;
  }

  function openItem(opts) {
    var o = opts || {};
    var item = o.item || null;
    var groups = Array.isArray(o.groups) ? o.groups : [];
    var nameInput = input(item ? item.name : '', (LM && LM.MAX_NAME) || 40, '例如：DFM');
    var select = el('select', 'lc-select');
    groups.forEach(function (g) {
      var opt = el('option', null, g.code + '  ' + g.name);
      opt.value = g.id;
      select.appendChild(opt);
    });
    select.value = (item && item.groupId) || o.defaultGroupId || (groups[0] && groups[0].id) || '';
    var descInput = el('textarea', 'lc-textarea');
    descInput.maxLength = (LM && LM.MAX_DESC) || 400;
    descInput.rows = 3;
    descInput.spellcheck = false;
    descInput.placeholder = '检查项描述（可选）';
    descInput.value = item ? item.desc || '' : '';
    nameInput.style.userSelect = 'text';
    descInput.style.userSelect = 'text';

    var err = el('div', 'lc-form-err');
    err.hidden = true;

    var enabledLabel = el('label', 't16949-enabled-row');
    var enabledInput = el('input', 't16949-enabled-input');
    enabledInput.type = 'checkbox';
    enabledInput.checked = item ? item.enabled !== false : true;
    enabledLabel.appendChild(enabledInput);
    enabledLabel.appendChild(el('span', '', '启用该检查项（新建项目时复制；未启用不会复制）'));

    var body = el('div', 'lc-form');
    body.appendChild(field('名称', nameInput));
    body.appendChild(field('所属类别', select));
    body.appendChild(field('描述', descInput));
    body.appendChild(enabledLabel);
    body.appendChild(err);

    var footer = [];
    if (item) {
      footer.push({
        label: '删除',
        danger: true,
        onClick: function () {
          O.ui.confirm({
            title: '删除检查项',
            message: '确定删除检查项「' + item.name + '」吗？',
            confirmLabel: '确认删除',
            danger: true,
          }).then(function (ok) {
            if (!ok) return;
            dlg.close();
            if (typeof o.onDelete === 'function') o.onDelete();
          });
        },
      });
    }
    footer.push({ label: '取消', onClick: function () { dlg.close(); } });
    footer.push({
      label: item ? '保存' : '添加',
      primary: true,
      onClick: function () {
        var name = nameInput.value.trim();
        if (!name) {
          err.textContent = '请填写名称';
          err.hidden = false;
          nameInput.focus();
          return;
        }
        var data = { name: name, groupId: select.value, desc: descInput.value.trim(), enabled: !!enabledInput.checked };
        dlg.close();
        if (typeof o.onSave === 'function') o.onSave(data);
      },
    });

    var dlg = O.ui.openDialog({ title: item ? '编辑检查项' : '添加检查项', body: body, width: 460, footer: footer });
    nameInput.focus();
    nameInput.select();
  }

  function openGroup(opts) {
    var o = opts || {};
    var group = o.group || null;
    var codeInput = input(group ? group.code : o.defaultCode || '', 3, 'A');
    var nameInput = input(group ? group.name : '', 20, '例如：客户技术要求');
    var err = el('div', 'lc-form-err');
    err.hidden = true;
    var body = el('div', 'lc-form');
    body.appendChild(field('代号', codeInput));
    body.appendChild(field('类别名称', nameInput));
    body.appendChild(err);

    var footer = [];
    if (group) {
      footer.push({
        label: '删除',
        danger: true,
        onClick: function () {
          O.ui.confirm({
            title: '删除类别',
            message: '删除类别「' + group.name + '」会同时移除它下面的检查项，确定吗？',
            confirmLabel: '确认删除',
            danger: true,
          }).then(function (ok) {
            if (!ok) return;
            dlg.close();
            if (typeof o.onDelete === 'function') o.onDelete();
          });
        },
      });
    }
    footer.push({ label: '取消', onClick: function () { dlg.close(); } });
    footer.push({
      label: group ? '保存' : '添加',
      primary: true,
      onClick: function () {
        var name = nameInput.value.trim();
        if (!name) {
          err.textContent = '请填写类别名称';
          err.hidden = false;
          nameInput.focus();
          return;
        }
        var data = { code: codeInput.value.trim() || '?', name: name };
        dlg.close();
        if (typeof o.onSave === 'function') o.onSave(data);
      },
    });

    var dlg = O.ui.openDialog({ title: group ? '编辑类别' : '添加类别', body: body, width: 420, footer: footer });
    nameInput.focus();
    nameInput.select();
  }

  root.WBTemplate16949Dialogs = { openItem: openItem, openGroup: openGroup };
})(window);
