/**
 * 设置页 · 全局交付物模板区块
 * ---------------------------------------------------------------
 * 只维护草稿：类别（代号 / 名称）与检查项（名称 / 描述 / 所属类别）增删改，
 * 不读写 storage；保存 / 放弃 / 恢复默认由 settings/module.js 统一处理。
 * 预览要点：模板决定「新建项目」时复制到项目里的初始交付物清单；
 * 项目内的副本各自独立，后续改动不影响模板，模板改动也不回溯旧项目。
 * 弹窗走 WBOverlay.ui.openDialog。对外：window.WBSettingsTemplateUI = { create(opts) }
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

  function clone(v) {
    return JSON.parse(JSON.stringify(v));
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


  function create(opts) {
    var options = opts || {};
    var draft = LM.normalizeTemplate(null);
    var rootEl = el('section', 'set-sec tpl-sec');

    function notify() {
      if (typeof options.onChange === 'function') options.onChange();
    }

    function normalizeDraft() {
      draft = LM.normalizeTemplate(draft);
    }

    function openItemDialog(groupId, item) {
      var nameInput = input(item ? item.name : '', LM.MAX_NAME, '例如：DFM');
      var select = el('select', 'lc-select');
      draft.groups.forEach(function (g) {
        var opt = el('option', null, g.code + '  ' + g.name);
        opt.value = g.id;
        select.appendChild(opt);
      });
      select.value = item ? item.groupId : groupId;
      var descInput = el('textarea', 'lc-textarea');
      descInput.rows = 3;
      descInput.maxLength = LM.MAX_DESC;
      descInput.placeholder = '检查项描述（可选）';
      descInput.value = item ? item.desc || '' : '';
      var err = el('div', 'lc-form-err');
      err.hidden = true;
      var body = el('div', 'lc-form');
      body.appendChild(field('名称', nameInput));
      body.appendChild(field('所属类别', select));
      body.appendChild(field('描述', descInput));
      body.appendChild(err);

      var dlg = O.ui.openDialog({
        title: item ? '编辑检查项' : '添加检查项',
        body: body,
        width: 460,
        footer: [
          { label: '取消', onClick: function () { dlg.close(); } },
          {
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
              var data = { name: name, groupId: select.value, desc: descInput.value.trim() };
              dlg.close();
              if (item) {
                item.name = data.name;
                item.groupId = data.groupId;
                item.desc = data.desc;
              } else {
                draft.items.push({
                  id: typeof options.uid === 'function' ? options.uid('ti') : 'ti_' + Date.now(),
                  groupId: data.groupId,
                  name: data.name,
                  desc: data.desc,
                  req: LM.defaultReqArray(),
                });
              }
              normalizeDraft();
              render();
              notify();
            },
          },
        ],
      });
      nameInput.focus();
      nameInput.select();
    }

    function openGroupDialog(group) {
      var codeInput = input(group ? group.code : String.fromCharCode(65 + (draft.groups.length % 26)), 3, 'A');
      var nameInput = input(group ? group.name : '', 20, '例如：客户技术要求');
      var err = el('div', 'lc-form-err');
      err.hidden = true;
      var body = el('div', 'lc-form');
      body.appendChild(field('代号', codeInput));
      body.appendChild(field('类别名称', nameInput));
      body.appendChild(err);

      var dlg = O.ui.openDialog({
        title: group ? '编辑类别' : '添加类别',
        body: body,
        width: 420,
        footer: [
          { label: '取消', onClick: function () { dlg.close(); } },
          {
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
              var code = codeInput.value.trim() || '?';
              dlg.close();
              if (group) {
                group.code = code;
                group.name = name;
              } else {
                draft.groups.push({
                  id: typeof options.uid === 'function' ? options.uid('tg') : 'tg_' + Date.now(),
                  code: code,
                  name: name,
                });
              }
              normalizeDraft();
              render();
              notify();
            },
          },
        ],
      });
      nameInput.focus();
      nameInput.select();
    }

    function render() {
      rootEl.innerHTML = '';
      var head = el('div', 'tpl-head');
      head.appendChild(el('h3', 'set-sec-title', '交付物模板'));
      head.appendChild(el('span', 'tpl-count', draft.groups.length + ' 类 · ' + draft.items.length + ' 项'));
      var addGroupBtn = el('button', 'btn btn-sm', '添加类别');
      addGroupBtn.type = 'button';
      addGroupBtn.addEventListener('click', function () {
        openGroupDialog(null);
      });
      head.appendChild(addGroupBtn);
      rootEl.appendChild(head);
      rootEl.appendChild(
        el('p', 'set-hint', '新建项目时按这份模板复制一份交付物清单；项目里的副本各自独立，后续增删改互不影响。')
      );

      if (!draft.groups.length) {
        rootEl.appendChild(el('div', 'tpl-empty', '还没有类别，点「添加类别」开始搭建模板。'));
        return;
      }

      var list = el('div', 'tpl-list');
      draft.groups.forEach(function (g) {
        var card = el('div', 'tpl-card');
        var cardHead = el('div', 'tpl-card-head');
        cardHead.appendChild(el('span', 'np-badge', g.code));
        cardHead.appendChild(el('span', 'tpl-group-name', g.name));
        var items = draft.items.filter(function (it) {
          return it.groupId === g.id;
        });
        cardHead.appendChild(el('span', 'tpl-group-count', items.length + ' 项'));
        var tools = el('span', 'tpl-tools');
        var addItem = el('button', 'btn btn-sm', '添加检查项');
        addItem.type = 'button';
        addItem.addEventListener('click', function () {
          openItemDialog(g.id, null);
        });
        var editGroup = el('button', 'tpl-mini', '编辑');
        editGroup.type = 'button';
        editGroup.addEventListener('click', function () {
          openGroupDialog(g);
        });
        var delGroup = el('button', 'tpl-mini is-danger', '删除');
        delGroup.type = 'button';
        delGroup.addEventListener('click', function () {
          if (!window.confirm('删除类别「' + g.name + '」会同时移除它下面的 ' + items.length + ' 个检查项，确定吗？')) return;
          draft.groups = draft.groups.filter(function (x) {
            return x.id !== g.id;
          });
          draft.items = draft.items.filter(function (it) {
            return it.groupId !== g.id;
          });
          normalizeDraft();
          render();
          notify();
        });
        tools.appendChild(addItem);
        tools.appendChild(editGroup);
        tools.appendChild(delGroup);
        cardHead.appendChild(tools);
        card.appendChild(cardHead);

        if (!items.length) {
          card.appendChild(el('div', 'tpl-item-empty', '该类别下还没有检查项'));
        }
        items.forEach(function (it) {
          var row = el('div', 'tpl-item-row');
          var info = el('span', 'tpl-item-info');
          info.appendChild(el('span', 'tpl-item-name', it.name));
          if (it.desc) info.appendChild(el('span', 'tpl-item-desc', it.desc));
          row.appendChild(info);
          var edit = el('button', 'tpl-mini', '编辑');
          edit.type = 'button';
          edit.addEventListener('click', function () {
            openItemDialog(g.id, it);
          });
          var del = el('button', 'tpl-mini is-danger', '删除');
          del.type = 'button';
          del.addEventListener('click', function () {
            if (!window.confirm('删除检查项「' + it.name + '」吗？')) return;
            draft.items = draft.items.filter(function (x) {
              return x.id !== it.id;
            });
            render();
            notify();
          });
          row.appendChild(edit);
          row.appendChild(del);
          card.appendChild(row);
        });
        list.appendChild(card);
      });
      rootEl.appendChild(list);
      rootEl.appendChild(el('p', 'set-hint tpl-tip', '提示：各阶段「必须 / 可选 / 不需要」的默认要求在项目首页里逐格调整。'));
    }

    render();

    return {
      el: rootEl,
      get: function () {
        return clone(LM.normalizeTemplate(draft));
      },
      set: function (template) {
        draft = clone(LM.normalizeTemplate(template));
        render();
      },
    };
  }

  root.WBSettingsTemplateUI = { create: create };
})(window);
