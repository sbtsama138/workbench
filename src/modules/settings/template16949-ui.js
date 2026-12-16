/**
 * 设置页 · 16949 检查表区块（左树右详情双栏 + 顶部图标工具条）
 * ---------------------------------------------------------------
 * 只维护草稿：类别（代号 / 名称）与检查项（名称 / 描述 / 所属类别）增删改，
 * 不读写 storage；保存 / 放弃 / 恢复默认由 settings/module.js 统一处理。
 * 左侧可展开类别树（folder / file 图标、展开折叠 chevron、选中高亮），
 * 右侧显示选中类别或检查项的详情、子项列表与编辑 / 删除 / 添加入口。
 * 16949 检查表决定「新建项目」时复制到项目里的初始检查项清单；
 * 项目内的副本各自独立，后续改动不影响检查表，检查表改动也不回溯旧项目。
 * 弹窗走 WBOverlay.ui.openDialog（WBTemplate16949Dialogs）；表单复用 lifecycle.css 的 lc-form 等共享类。
 * 对外：window.WBSettingsTemplate16949UI = { create(opts) }
 */
(function (root) {
  'use strict';

  var O = root.WBOverlay;
  var LM = root.WBLifecycleModel;
  var D = root.WBTemplate16949Dialogs;

  function esc(v) {
    return String(v === undefined || v === null ? '' : v).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function clone(v) {
    return JSON.parse(JSON.stringify(v));
  }

  function iconHtml(name, cls) {
    return '<img class="ex-ico' + (cls ? ' ' + cls : '') + '" src="../assets/icons/' + name + '.png" alt="" draggable="false">';
  }

  function create(opts) {
    var options = opts || {};
    var draft = LM.normalizeTemplate16949(null);
    var selected = { kind: '', id: '' };
    var collapsed = {};

    var rootEl = document.createElement('section');
    rootEl.className = 'set-sec t16949-sec t16949-explorer';

    var head = document.createElement('div');
    head.className = 'ex-head';
    var title = document.createElement('h3');
    title.className = 'set-sec-title';
    title.textContent = '16949 检查表';
    head.appendChild(title);
    var countEl = document.createElement('span');
    countEl.className = 'ex-count t16949-count';
    head.appendChild(countEl);
    var toolbar = document.createElement('div');
    toolbar.className = 'ex-toolbar t16949-toolbar';
    var toolDefs = [
      { act: 'add-group', icon: 'plus', title: '添加类别', cls: 't16949-add-group' },
      { act: 'add-item', icon: 'file', title: '添加检查项', cls: 't16949-add-item' },
      { act: 'edit', icon: 'edit', title: '编辑选中项', cls: 't16949-edit' },
      { act: 'del', icon: 'trash', title: '删除选中项', cls: 't16949-del' },
    ];
    var tools = {};
    toolDefs.forEach(function (d) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'ex-tool t16949-tool ' + d.cls;
      b.title = d.title;
      b.setAttribute('aria-label', d.title);
      b.dataset.act = d.act;
      b.innerHTML = iconHtml(d.icon);
      toolbar.appendChild(b);
      tools[d.act] = b;
    });
    head.appendChild(toolbar);
    rootEl.appendChild(head);
    var lead = document.createElement('p');
    lead.className = 'set-hint';
    lead.textContent = '新建项目时按这份 16949 检查表复制一份检查项清单；项目里的副本各自独立，后续增删改互不影响。';
    rootEl.appendChild(lead);

    var bodyEl = document.createElement('div');
    bodyEl.className = 'ex-body';
    var listPane = document.createElement('div');
    listPane.className = 'ex-list';
    var listTitle = document.createElement('div');
    listTitle.className = 'ex-pane-title';
    listTitle.textContent = '类别 / 检查项';
    listPane.appendChild(listTitle);
    var treeEl = document.createElement('div');
    treeEl.className = 'ex-tree t16949-tree';
    treeEl.setAttribute('role', 'tree');
    listPane.appendChild(treeEl);
    var detailEl = document.createElement('div');
    detailEl.className = 'ex-detail t16949-detail';
    bodyEl.appendChild(listPane);
    bodyEl.appendChild(detailEl);
    rootEl.appendChild(bodyEl);
    var tip = document.createElement('p');
    tip.className = 'set-hint ex-tip';
    tip.textContent = '提示：各阶段「必须 / 可选 / 不需要」的默认要求在项目首页里逐格调整。';
    rootEl.appendChild(tip);

    function notify() {
      if (typeof options.onChange === 'function') options.onChange();
    }

    function normalizeDraft() {
      draft = LM.normalizeTemplate16949(draft);
    }

    function findGroup(id) {
      for (var i = 0; i < draft.groups.length; i++) if (draft.groups[i].id === id) return draft.groups[i];
      return null;
    }

    function findItem(id) {
      for (var i = 0; i < draft.items.length; i++) if (draft.items[i].id === id) return draft.items[i];
      return null;
    }

    function itemsOf(groupId) {
      return draft.items.filter(function (it) {
        return it.groupId === groupId;
      });
    }

    function ensureSelection() {
      if (selected.kind === 'group' && findGroup(selected.id)) return;
      if (selected.kind === 'item' && findItem(selected.id)) return;
      selected = draft.groups.length ? { kind: 'group', id: draft.groups[0].id } : { kind: '', id: '' };
    }

    function openGroupDialog(group) {
      D.openGroup({
        group: group,
        defaultCode: String.fromCharCode(65 + (draft.groups.length % 26)),
        onSave: function (data) {
          if (group) {
            var g = findGroup(group.id);
            if (!g) return;
            g.code = data.code;
            g.name = data.name;
          } else {
            var nid = typeof options.uid === 'function' ? options.uid('tg') : 'tg_' + Date.now();
            draft.groups.push({ id: nid, code: data.code, name: data.name });
            selected = { kind: 'group', id: nid };
            collapsed[nid] = false;
          }
          normalizeDraft();
          ensureSelection();
          render();
          notify();
        },
        onDelete: function () {
          if (!group) return;
          draft.groups = draft.groups.filter(function (x) { return x.id !== group.id; });
          draft.items = draft.items.filter(function (it) { return it.groupId !== group.id; });
          normalizeDraft();
          ensureSelection();
          render();
          notify();
        },
      });
    }

    function deleteItemById(id, skipConfirm) {
      var it = findItem(id);
      if (!it) return;
      if (!skipConfirm && !window.confirm('删除检查项「' + it.name + '」吗？')) return;
      var gid = it.groupId;
      draft.items = draft.items.filter(function (x) { return x.id !== id; });
      if (selected.kind === 'item' && selected.id === id && findGroup(gid)) selected = { kind: 'group', id: gid };
      normalizeDraft();
      ensureSelection();
      render();
      notify();
    }

    function deleteGroupById(id) {
      var g = findGroup(id);
      if (!g) return;
      var count = itemsOf(id).length;
      if (!window.confirm('删除类别「' + g.name + '」会同时移除它下面的 ' + count + ' 个检查项，确定吗？')) return;
      draft.groups = draft.groups.filter(function (x) { return x.id !== id; });
      draft.items = draft.items.filter(function (it) { return it.groupId !== id; });
      normalizeDraft();
      ensureSelection();
      render();
      notify();
    }

    function openItemDialog(item, groupId) {
      D.openItem({
        item: item,
        groups: draft.groups,
        defaultGroupId: groupId,
        onSave: function (data) {
          if (item) {
            var it = findItem(item.id);
            if (!it) return;
            it.name = data.name;
            it.groupId = data.groupId;
            it.desc = data.desc;
          } else {
            var nid = typeof options.uid === 'function' ? options.uid('ti') : 'ti_' + Date.now();
            draft.items.push({
              id: nid,
              groupId: data.groupId,
              name: data.name,
              desc: data.desc,
              req: LM.defaultReqArray16949(),
            });
            selected = { kind: 'item', id: nid };
            collapsed[data.groupId] = false;
          }
          normalizeDraft();
          ensureSelection();
          render();
          notify();
        },
        onDelete: function () {
          if (item) deleteItemById(item.id, true);
        },
      });
    }

    function targetGroupId() {
      if (selected.kind === 'group' && findGroup(selected.id)) return selected.id;
      if (selected.kind === 'item') {
        var it = findItem(selected.id);
        if (it && findGroup(it.groupId)) return it.groupId;
      }
      return draft.groups.length ? draft.groups[0].id : '';
    }

    // ---------------- 渲染 ----------------

    function renderTree() {
      if (!draft.groups.length) {
        return '<div class="ex-empty t16949-empty">还没有类别，点工具栏「＋」添加类别开始搭建 16949 检查表。</div>';
      }
      var out = [];
      draft.groups.forEach(function (g) {
        var items = itemsOf(g.id);
        var open = !collapsed[g.id];
        var sel = selected.kind === 'group' && selected.id === g.id ? ' is-selected' : '';
        out.push('<div class="ex-branch" data-group="' + esc(g.id) + '">');
        out.push('<div class="ex-node ex-branch-node' + sel + '" data-kind="group" data-id="' + esc(g.id) + '" data-name="' + esc(g.name) + '">');
        out.push(
          '<button class="ex-toggle" type="button" data-act="toggle" data-kind="group" data-id="' + esc(g.id) + '" title="' + (open ? '折叠' : '展开') + '">' +
            iconHtml('chevron-down', 'ex-chev' + (open ? ' is-open' : '')) +
            '</button>'
        );
        out.push(
          '<button class="ex-node-main" type="button" data-act="select" data-kind="group" data-id="' + esc(g.id) + '" title="查看类别「' + esc(g.name) + '」">' +
            iconHtml('folder', 'ex-folder') +
            '<span class="ex-code">' + esc(g.code) + '</span>' +
            '<span class="ex-node-label">' + esc(g.name) + '</span>' +
            '<span class="ex-node-count">' + items.length + '</span>' +
            '</button>'
        );
        out.push('</div>');
        if (open) {
          out.push('<div class="ex-children">');
          items.forEach(function (it) {
            var isel = selected.kind === 'item' && selected.id === it.id ? ' is-selected' : '';
            out.push(
              '<div class="ex-node ex-leaf' + isel + '" data-kind="item" data-id="' + esc(it.id) + '" data-group="' + esc(g.id) + '" data-name="' + esc(it.name) + '">' +
                '<span class="ex-toggle-gap"></span>' +
                '<button class="ex-node-main" type="button" data-act="select" data-kind="item" data-id="' + esc(it.id) + '" title="查看检查项「' + esc(it.name) + '」">' +
                  iconHtml('file', 'ex-file') +
                  '<span class="ex-node-label">' + esc(it.name) + '</span>' +
                  '</button>' +
                '</div>'
            );
          });
          out.push('</div>');
        }
        out.push('</div>');
      });
      return out.join('');
    }

    function childRow(it, selectedId, withGroup) {
      var sel = selectedId === it.id ? ' is-selected' : '';
      var g = withGroup ? findGroup(it.groupId) : null;
      return (
        '<div class="ex-child t16949-child' + sel + '" data-kind="item" data-id="' + esc(it.id) + '" data-group="' + esc(it.groupId) + '">' +
          '<button class="ex-child-main" type="button" data-act="select" data-kind="item" data-id="' + esc(it.id) + '" title="查看检查项「' + esc(it.name) + '」">' +
            iconHtml('file') +
            '<span class="ex-child-info">' +
              '<span class="ex-child-name">' + esc(it.name) + (g ? '<span class="ex-child-group">' + esc(g.code + ' ' + g.name) + '</span>' : '') + '</span>' +
              '<span class="ex-child-desc">' + esc(it.desc || '（无描述）') + '</span>' +
            '</span>' +
          '</button>' +
          '<span class="ex-child-tools">' +
            '<button class="ex-mini t16949-edit-item" type="button" data-act="edit-item" data-id="' + esc(it.id) + '" title="编辑检查项" aria-label="编辑检查项">' + iconHtml('edit') + '</button>' +
            '<button class="ex-mini is-danger t16949-del-item" type="button" data-act="del-item" data-id="' + esc(it.id) + '" title="删除检查项" aria-label="删除检查项">' + iconHtml('trash') + '</button>' +
          '</span>' +
        '</div>'
      );
    }

    function renderDetail() {
      if (!selected.kind) {
        return '<div class="ex-empty t16949-detail-empty">左侧选择一个类别或检查项查看详情。</div>';
      }
      if (selected.kind === 'group') {
        var g = findGroup(selected.id);
        if (!g) return '<div class="ex-empty">请选择左侧的类别。</div>';
        var items = itemsOf(g.id);
        var out = [];
        out.push('<div class="ex-detail-head">');
        out.push(
          '<div class="ex-detail-title-row">' + iconHtml('folder', 'ex-detail-ico') +
            '<h4 class="ex-detail-title t16949-detail-title" data-kind="group" data-id="' + esc(g.id) + '">' + esc(g.name) + '</h4>' +
            '<span class="np-badge t16949-detail-code">' + esc(g.code) + '</span></div>'
        );
        out.push(
          '<div class="ex-detail-actions">' +
            '<button class="ex-act t16949-detail-add-item" type="button" data-act="add-item">' + iconHtml('plus') + '<span>添加检查项</span></button>' +
            '<button class="ex-act t16949-detail-edit" type="button" data-act="edit">' + iconHtml('edit') + '<span>编辑类别</span></button>' +
            '<button class="ex-act is-danger t16949-detail-del" type="button" data-act="del">' + iconHtml('trash') + '<span>删除类别</span></button>' +
            '</div>'
        );
        out.push('</div>');
        out.push('<div class="ex-meta">');
        out.push('<div class="ex-meta-row"><span class="ex-meta-label">代号</span><span class="ex-meta-value">' + esc(g.code) + '</span></div>');
        out.push('<div class="ex-meta-row"><span class="ex-meta-label">名称</span><span class="ex-meta-value">' + esc(g.name) + '</span></div>');
        out.push('<div class="ex-meta-row"><span class="ex-meta-label">检查项</span><span class="ex-meta-value">' + items.length + ' 项</span></div>');
        out.push('</div>');
        out.push('<div class="ex-children-title">检查项列表（' + items.length + '）</div>');
        out.push('<div class="ex-child-list">');
        if (!items.length) out.push('<div class="ex-empty-inline">该类别下还没有检查项，点上方「添加检查项」开始搭建。</div>');
        items.forEach(function (it) {
          out.push(childRow(it));
        });
        out.push('</div>');
        return out.join('');
      }
      var item = findItem(selected.id);
      if (!item) return '<div class="ex-empty">请选择左侧的检查项。</div>';
      var group = findGroup(item.groupId);
      var siblings = group ? itemsOf(group.id) : [];
      var html = [];
      html.push('<div class="ex-detail-head">');
      html.push(
        '<div class="ex-detail-title-row">' + iconHtml('file', 'ex-detail-ico') +
          '<h4 class="ex-detail-title t16949-detail-title" data-kind="item" data-id="' + esc(item.id) + '">' + esc(item.name) + '</h4>' +
          (group ? '<span class="np-badge t16949-detail-code">' + esc(group.code) + '</span>' : '') +
          '</div>'
      );
      html.push(
        '<div class="ex-detail-actions">' +
          '<button class="ex-act t16949-detail-edit" type="button" data-act="edit-item" data-id="' + esc(item.id) + '">' + iconHtml('edit') + '<span>编辑检查项</span></button>' +
          '<button class="ex-act is-danger t16949-detail-del" type="button" data-act="del-item" data-id="' + esc(item.id) + '">' + iconHtml('trash') + '<span>删除检查项</span></button>' +
          '</div>'
      );
      html.push('</div>');
      html.push('<div class="ex-meta">');
      html.push('<div class="ex-meta-row"><span class="ex-meta-label">名称</span><span class="ex-meta-value">' + esc(item.name) + '</span></div>');
      html.push('<div class="ex-meta-row"><span class="ex-meta-label">所属类别</span><span class="ex-meta-value">' + esc(group ? group.code + '  ' + group.name : '') + '</span></div>');
      html.push('<div class="ex-meta-row"><span class="ex-meta-label">描述</span><span class="ex-meta-value">' + esc(item.desc || '（无描述）') + '</span></div>');
      html.push('</div>');
      html.push('<div class="ex-children-title">同类别检查项（' + siblings.length + '）</div>');
      html.push('<div class="ex-child-list">');
      siblings.forEach(function (it) {
        html.push(childRow(it, item.id));
      });
      html.push('</div>');
      return html.join('');
    }

    function render() {
      ensureSelection();
      countEl.textContent = draft.groups.length + ' 类 · ' + draft.items.length + ' 项';
      var hasSel = !!selected.kind;
      tools['add-item'].disabled = !draft.groups.length;
      tools.edit.disabled = !hasSel;
      tools.del.disabled = !hasSel;
      treeEl.innerHTML = renderTree();
      detailEl.innerHTML = renderDetail();
    }

    // ---------------- 事件（pressClick 委托） ----------------

    function onAction(e) {
      var btn = e.target && e.target.closest ? e.target.closest('[data-act]') : null;
      if (!btn || !rootEl.contains(btn) || btn.disabled) return;
      var act = btn.dataset.act;
      var id = btn.dataset.id || '';
      var kind = btn.dataset.kind || '';
      if (act === 'select') {
        if (kind === 'group' && findGroup(id)) selected = { kind: 'group', id: id };
        else if (kind === 'item' && findItem(id)) selected = { kind: 'item', id: id };
        render();
      } else if (act === 'toggle') {
        collapsed[id] = !collapsed[id];
        render();
      } else if (act === 'add-group') {
        openGroupDialog(null);
      } else if (act === 'add-item') {
        var gid = targetGroupId();
        if (gid) openItemDialog(null, gid);
      } else if (act === 'edit') {
        if (selected.kind === 'group') {
          var g = findGroup(selected.id);
          if (g) openGroupDialog(g);
        } else if (selected.kind === 'item') {
          var it = findItem(selected.id);
          if (it) openItemDialog(it, it.groupId);
        }
      } else if (act === 'del') {
        if (selected.kind === 'group') deleteGroupById(selected.id);
        else if (selected.kind === 'item') deleteItemById(selected.id);
      } else if (act === 'edit-item') {
        var item = findItem(id);
        if (item) openItemDialog(item, item.groupId);
      } else if (act === 'del-item') {
        deleteItemById(id);
      }
    }

    O.pressClick(rootEl, onAction);
    ensureSelection();
    render();

    return {
      el: rootEl,
      get: function () {
        return clone(LM.normalizeTemplate16949(draft));
      },
      set: function (template) {
        draft = clone(LM.normalizeTemplate16949(template));
        selected = { kind: '', id: '' };
        collapsed = {};
        ensureSelection();
        render();
      },
    };
  }

  root.WBSettingsTemplate16949UI = { create: create };
})(window);
