/**
 * 设置页 · 「标准目录树」资源管理器区块（左树右详情双栏 + 顶部图标工具条）
 * ---------------------------------------------------------------
 * 只操作设置页草稿（draft = { trees, activeId }），不读写 storage；
 * 保存 / 放弃 / 恢复默认由 settings/module.js 统一编排。
 * 布局：顶部图标工具条（添加根目录 / 上传本地文件夹 / 设为当前生效 / 重命名 / 删除）+
 *       左侧可展开目录树（folder 图标、chevron 折叠、选中高亮）+ 右侧选中项详情与子项列表。
 * 目录编辑（逐行加子目录、重命名联动子孙、连带删除子树）、树 CRUD（重命名 / 删除 /
 * 设为当前生效）、上传本地文件夹（wbProject.pickTreeFolder）都在这里；
 * 每棵树的结构 / 名称 / 上限规则来自纯逻辑 WBTreeModel，视图拼装来自 WBTreeView。
 * 对外：window.WBTreeUI = { create(opts) }
 *   opts: { uid: Function, onChange: Function(state) }
 */
(function (root) {
  'use strict';

  var O = root.WBOverlay;
  var TM = root.WBTreeModel;
  var D = root.WBTreeUIDialogs;
  var V = root.WBTreeView;

  function el(tag, cls, text) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function iconEl(name, cls) {
    var img = el('img', 'ex-ico' + (cls ? ' ' + cls : ''));
    img.src = '../assets/icons/' + name + '.png';
    img.alt = '';
    img.draggable = false;
    return img;
  }

  function create(opts) {
    var options = opts || {};
    var draft = { trees: [], activeId: '' };
    var selected = { kind: '', treeId: '', path: '' };
    var collapsed = {};
    var uploadBusy = false;
    var destroyed = false;
    var message = { text: '', kind: '' };

    var rootEl = el('section', 'set-sec st-sec st-explorer');
    var head = el('div', 'ex-head st-head');
    head.appendChild(el('h3', 'set-sec-title', '标准目录树'));
    var countEl = el('span', 'ex-count st-count');
    head.appendChild(countEl);
    var toolbar = el('div', 'ex-toolbar st-toolbar');
    var tools = {};
    var toolDefs = [
      { act: 'st-add-root', icon: 'plus', title: '添加根目录', cls: 'st-tool-add-root' },
      { act: 'st-upload', icon: 'upload', title: '上传本地文件夹', cls: 'st-upload' },
      { act: 'st-activate', icon: 'check', title: '设为当前生效', cls: 'st-tool-activate' },
      { act: 'st-rename', icon: 'edit', title: '重命名选中项', cls: 'st-tool-rename' },
      { act: 'st-delete', icon: 'trash', title: '删除选中项', cls: 'st-tool-delete' },
    ];
    toolDefs.forEach(function (d) {
      var b = el('button', 'ex-tool st-tool ' + d.cls);
      b.type = 'button';
      b.title = d.title;
      b.setAttribute('aria-label', d.title);
      b.dataset.act = d.act;
      b.appendChild(iconEl(d.icon));
      toolbar.appendChild(b);
      tools[d.act] = b;
    });
    head.appendChild(toolbar);
    rootEl.appendChild(head);
    rootEl.appendChild(
      el(
        'p',
        'set-hint',
        '新建项目按当前生效的目录树建目录，新建项目预设的标签路径也从当前生效树里选。最多保留 ' +
          TM.MAX_TREES +
          ' 棵；结构完全相同（清洗排序后的目录集合）的树不能并存；结构判重不区分大小写。'
      )
    );
    var uploadHint = el('p', 'set-hint st-upload-hint', '');
    rootEl.appendChild(uploadHint);
    var msgEl = el('div', 'st-msg');
    msgEl.hidden = true;
    rootEl.appendChild(msgEl);

    var bodyEl = el('div', 'ex-body');
    var listPane = el('div', 'ex-list');
    listPane.appendChild(el('div', 'ex-pane-title', '目录树 / 目录'));
    var treeEl = el('div', 'ex-tree st-tree-pane');
    treeEl.setAttribute('role', 'tree');
    listPane.appendChild(treeEl);
    var detailEl = el('div', 'ex-detail st-detail');
    bodyEl.appendChild(listPane);
    bodyEl.appendChild(detailEl);
    rootEl.appendChild(bodyEl);

    function findTree(id) {
      for (var i = 0; i < draft.trees.length; i++) if (draft.trees[i].id === id) return draft.trees[i];
      return null;
    }

    function selectedTree() {
      return selected.treeId ? findTree(selected.treeId) : null;
    }

    function currentTree() {
      return selectedTree() || TM.activeTree(draft) || draft.trees[0] || null;
    }

    function getState() {
      return { trees: V.cloneTrees(draft.trees), activeId: draft.activeId };
    }

    function setMessage(text, kind) {
      message = { text: text || '', kind: kind || '' };
    }

    function emitChange(change) {
      render();
      if (typeof options.onChange === 'function') options.onChange(getState(), change || null);
    }

    function ensureSelection() {
      if (selected.kind === 'tree' && findTree(selected.treeId)) return;
      if (selected.kind === 'dir') {
        var t = findTree(selected.treeId);
        if (t && t.dirs.indexOf(selected.path) !== -1) return;
      }
      var fallback = TM.activeTree(draft) || draft.trees[0] || null;
      selected = fallback ? { kind: 'tree', treeId: fallback.id, path: '' } : { kind: '', treeId: '', path: '' };
    }

    function replaceTree(id, nextTree) {
      draft.trees = draft.trees.map(function (t) {
        return t.id === id
          ? { id: nextTree.id, name: nextTree.name, dirs: nextTree.dirs.slice() }
          : { id: t.id, name: t.name, dirs: t.dirs.slice() };
      });
    }

    // ---------------- 渲染 ----------------

    function renderMessage() {
      msgEl.hidden = !message.text;
      msgEl.textContent = message.text || '';
      msgEl.dataset.kind = message.kind || '';
    }

    function render() {
      ensureSelection();
      var active = findTree(draft.activeId);
      countEl.textContent = draft.trees.length + ' 棵树 · 当前 ' + (active ? active.name : '无');
      var full = draft.trees.length >= TM.MAX_TREES;
      var selTree = selectedTree();
      tools['st-add-root'].disabled = !selTree;
      tools['st-upload'].disabled = full || uploadBusy || destroyed;
      tools['st-activate'].disabled = !selTree || selTree.id === draft.activeId;
      tools['st-rename'].disabled = !selTree;
      tools['st-delete'].disabled = !selTree || (selected.kind === 'tree' && draft.trees.length <= 1);
      uploadHint.textContent = uploadBusy
        ? '正在读取文件夹…'
        : full
          ? '已达 ' + TM.MAX_TREES + ' 棵上限，删除一棵目录树后才能继续上传'
          : '从本地文件夹扫描子目录生成一棵新目录树（只新增，不改已有树）';
      renderMessage();
      treeEl.innerHTML = V.renderTreeHtml(draft.trees, draft.activeId, selected, collapsed);
      detailEl.innerHTML = V.renderDetailHtml(draft.trees, draft.activeId, selected);
    }

    // ---------------- 树操作 ----------------

    function activateTree(id) {
      var res = TM.setActive({ trees: draft.trees, activeId: draft.activeId }, id);
      if (!res.ok) {
        setMessage(res.error, 'error');
        render();
        return;
      }
      var t = findTree(id);
      if (res.activeId === draft.activeId) {
        setMessage('已经是当前生效目录树', 'info');
        render();
        return;
      }
      draft.trees = res.trees;
      draft.activeId = res.activeId;
      selected = { kind: 'tree', treeId: id, path: '' };
      setMessage('已将「' + (t ? t.name : id) + '」设为当前生效目录树', 'ok');
      emitChange();
    }

    function openRenameTreeDialog(id) {
      var t = findTree(id);
      if (!t) return;
      D.input({
        title: '重命名目录树',
        hint: '目录树名称只能使用英文字母和数字、字母开头，最多 ' + TM.TREE_NAME_MAX + ' 个字符；重名不区分大小写。',
        initial: t.name,
        cls: 'st-name-input',
        placeholder: '例如：Default',
        width: 440,
        onSubmit: function (value, fail) {
          var res = TM.renameTree(draft.trees, id, value);
          if (!res.ok) return fail(res.error);
          draft.trees = res.trees;
          setMessage('目录树已重命名为「' + res.name + '」', 'ok');
          emitChange();
        },
      });
    }

    function askDeleteTree(id) {
      var t = findTree(id);
      if (!t) return;
      var chk = TM.canRemoveTree({ trees: draft.trees, activeId: draft.activeId }, id);
      if (!chk.ok) {
        setMessage(chk.error, 'error');
        render();
        return;
      }
      if (chk.isActive) {
        setMessage('当前生效的目录树不能删除，请先设为其它目录树生效', 'error');
        render();
        return;
      }
      D.confirm({
        title: '删除目录树',
        text: '确定删除目录树「' + t.name + '」吗？它的 ' + t.dirs.length + ' 个目录配置会一并移除（点「保存」后生效）。',
        okLabel: '删除',
        danger: true,
        onConfirm: function (fail) {
          var res = TM.removeTree({ trees: draft.trees, activeId: draft.activeId }, id);
          if (!res.ok) return fail(res.error);
          draft.trees = res.trees;
          draft.activeId = res.activeId;
          if (selected.treeId === id) selected = { kind: '', treeId: '', path: '' };
          setMessage('已删除目录树「' + t.name + '」', 'ok');
          emitChange();
        },
      });
    }

    // ---------------- 上传本地文件夹 ----------------

    function openUploadNameDialog(res) {
      var scanned = Array.isArray(res.dirs) ? res.dirs.length : 0;
      setMessage('请为扫描到的文件夹填写目录树名称', 'info');
      render();
      D.input({
        title: '上传本地文件夹',
        hint:
          '已扫描文件夹「' + String(res.name || '') + '」共 ' + scanned + ' 个目录。目录树名称只能使用英文字母和数字、字母开头，最多 ' +
          TM.TREE_NAME_MAX + ' 个字符；重名不区分大小写，结构不能与已有树相同。',
        initial: TM.suggestTreeName(res.name),
        cls: 'st-name-input',
        placeholder: '例如：Mine',
        width: 480,
        okLabel: '添加',
        onSubmit: function (value, fail) {
          var merged = TM.mergeUploadedTree(draft.trees, Object.assign({}, res, { name: value }), { uid: options.uid });
          if (!merged.ok) return fail(merged.error);
          draft.trees = merged.trees;
          if (!draft.trees.some(function (t) { return t.id === draft.activeId; })) {
            draft.activeId = draft.trees[0].id;
          }
          selected = { kind: 'tree', treeId: merged.tree.id, path: '' };
          delete collapsed['t:' + merged.tree.id];
          setMessage('已添加目录树「' + merged.tree.name + '」（' + merged.tree.dirs.length + ' 个目录）', 'ok');
          emitChange();
        },
      });
    }

    function uploadFolder() {
      if (uploadBusy || destroyed) return;
      if (draft.trees.length >= TM.MAX_TREES) {
        setMessage('最多只能保留 ' + TM.MAX_TREES + ' 棵目录树', 'error');
        render();
        return;
      }
      var bridge = window.wbProject;
      if (!bridge || typeof bridge.pickTreeFolder !== 'function') {
        setMessage('文件接口未就绪，无法上传文件夹', 'error');
        render();
        return;
      }
      uploadBusy = true;
      setMessage('正在读取文件夹…', 'info');
      render();
      Promise.resolve()
        .then(function () {
          return bridge.pickTreeFolder();
        })
        .then(
          function (res) {
            if (destroyed) return;
            uploadBusy = false;
            if (!res || res.canceled || (res.ok === false && res.canceled)) {
              setMessage('已取消上传', 'info');
              render();
              return;
            }
            if (!res.ok) {
              setMessage('上传失败：' + V.uploadErrorText(res.error), 'error');
              render();
              return;
            }
            openUploadNameDialog(res);
          },
          function (err) {
            if (destroyed) return;
            uploadBusy = false;
            setMessage('上传失败：' + ((err && err.message) || '接口异常'), 'error');
            render();
          }
        );
    }

    // ---------------- 目录操作 ----------------

    function openAddDirDialog(parentRel, treeArg) {
      var tree = treeArg || currentTree();
      if (!tree) return;
      D.input({
        title: parentRel ? '添加子目录' : '添加根目录',
        hint: parentRel
          ? '在「' + parentRel + '」下添加子目录。只填单级目录名，不能包含斜杠与非法字符。'
          : '添加根目录。只填单级目录名，不能包含斜杠与非法字符。',
        cls: 'st-dir-input',
        placeholder: '例如：01_Drawing',
        width: 460,
        okLabel: '添加',
        onSubmit: function (value, fail) {
          var res = TM.addSubdir(tree.dirs, parentRel || '', value);
          if (!res.ok) return fail(res.error);
          replaceTree(tree.id, { id: tree.id, name: tree.name, dirs: res.dirs });
          selected = { kind: 'dir', treeId: tree.id, path: res.path };
          delete collapsed['d:' + tree.id + ':' + res.path];
          setMessage('已添加目录「' + res.path + '」', 'ok');
          emitChange();
        },
      });
    }

    function openRenameDirDialog(rel, treeArg) {
      var tree = treeArg || selectedTree();
      if (!tree) return;
      var parts = rel.split('/');
      D.input({
        title: '重命名目录',
        hint: '重命名「' + rel + '」：它的所有子目录前缀会自动跟着改；只填单级目录名。',
        initial: parts[parts.length - 1],
        cls: 'st-dir-input',
        placeholder: '例如：01_2D',
        width: 460,
        onSubmit: function (value, fail) {
          var res = TM.renameDir(tree.dirs, rel, value);
          if (!res.ok) return fail(res.error);
          replaceTree(tree.id, { id: tree.id, name: tree.name, dirs: res.dirs });
          if (selected.kind === 'dir' && selected.treeId === tree.id) {
            if (selected.path === rel) selected.path = res.path;
            else if (selected.path.indexOf(rel + '/') === 0) selected.path = res.path + selected.path.slice(rel.length);
          }
          setMessage('已将目录「' + rel + '」重命名为「' + res.path + '」', 'ok');
          emitChange(res.path !== res.oldPath ? { type: 'rename-dir', treeId: tree.id, oldPath: res.oldPath, newPath: res.path } : null);
        },
      });
    }

    function askDeleteDir(rel, treeArg) {
      var tree = treeArg || selectedTree();
      if (!tree) return;
      var key = TM.dirKey(rel);
      var childCount = tree.dirs.filter(function (d) {
        var k = TM.dirKey(d);
        return k === key || k.indexOf(key + '/') === 0;
      }).length;
      D.confirm({
        title: '删除目录',
        text:
          childCount > 1
            ? '确定删除目录「' + rel + '」及其 ' + (childCount - 1) + ' 个子目录吗？'
            : '确定删除目录「' + rel + '」吗？',
        okLabel: '删除',
        danger: true,
        onConfirm: function (fail) {
          var res = TM.removeDir(tree.dirs, rel);
          if (!res.ok) return fail(res.error);
          replaceTree(tree.id, { id: tree.id, name: tree.name, dirs: res.dirs });
          if (
            selected.kind === 'dir' &&
            selected.treeId === tree.id &&
            (selected.path === rel || selected.path.indexOf(rel + '/') === 0)
          ) {
            var parent = rel.indexOf('/') === -1 ? '' : rel.slice(0, rel.lastIndexOf('/'));
            selected = parent ? { kind: 'dir', treeId: tree.id, path: parent } : { kind: 'tree', treeId: tree.id, path: '' };
          }
          setMessage('已删除目录「' + rel + '」' + (res.removed > 1 ? '及其子目录' : ''), 'ok');
          emitChange({ type: 'remove-dir', treeId: tree.id, path: rel });
        },
      });
    }

    // ---------------- 事件（pressClick 委托） ----------------

    function onAction(e) {
      var btn = e.target && e.target.closest ? e.target.closest('[data-act]') : null;
      if (!btn || !rootEl.contains(btn) || btn.disabled) return;
      var act = btn.dataset.act;
      var kind = btn.dataset.kind || '';
      if (act === 'st-select') {
        if (kind === 'tree' && findTree(btn.dataset.id)) {
          selected = { kind: 'tree', treeId: btn.dataset.id, path: '' };
        } else if (kind === 'dir' && findTree(btn.dataset.tree)) {
          selected = { kind: 'dir', treeId: btn.dataset.tree, path: btn.dataset.path };
        }
        setMessage('', '');
        render();
      } else if (act === 'st-toggle') {
        if (kind === 'tree') {
          var kt = 't:' + btn.dataset.id;
          collapsed[kt] = !collapsed[kt];
        } else {
          var kd = 'd:' + btn.dataset.tree + ':' + btn.dataset.path;
          collapsed[kd] = !collapsed[kd];
        }
        render();
      } else if (act === 'st-add-root') {
        var tr = findTree(btn.dataset.tree) || selectedTree();
        if (tr) openAddDirDialog('', tr);
      } else if (act === 'st-add-sub') {
        var ta = findTree(btn.dataset.tree) || selectedTree();
        if (ta) openAddDirDialog(btn.dataset.path || '', ta);
      } else if (act === 'st-upload') {
        uploadFolder();
      } else if (act === 'st-activate') {
        var id = btn.dataset.id || (selectedTree() ? selectedTree().id : '');
        if (id) activateTree(id);
      } else if (act === 'st-rename') {
        if (selected.kind === 'dir') openRenameDirDialog(selected.path, selectedTree());
        else if (selected.kind === 'tree') openRenameTreeDialog(selected.treeId);
        else if (btn.dataset.id) openRenameTreeDialog(btn.dataset.id);
      } else if (act === 'st-rename-dir') {
        var t1 = findTree(btn.dataset.tree);
        if (t1) openRenameDirDialog(btn.dataset.path, t1);
      } else if (act === 'st-delete') {
        if (selected.kind === 'dir') askDeleteDir(selected.path, selectedTree());
        else if (selected.kind === 'tree') askDeleteTree(selected.treeId);
        else if (btn.dataset.id) askDeleteTree(btn.dataset.id);
      } else if (act === 'st-del-dir') {
        var t2 = findTree(btn.dataset.tree);
        if (t2) askDeleteDir(btn.dataset.path, t2);
      }
    }

    O.pressClick(rootEl, onAction);

    // ---------------- 对外 ----------------

    function setState(next) {
      draft = TM.normalizeState(next);
      if (selected.kind === 'tree' && !findTree(selected.treeId)) selected = { kind: '', treeId: '', path: '' };
      if (selected.kind === 'dir') {
        var t = findTree(selected.treeId);
        if (!t || t.dirs.indexOf(selected.path) === -1) selected = { kind: '', treeId: '', path: '' };
      }
      ensureSelection();
      setMessage('', '');
      render();
    }

    function activeDirs() {
      return TM.activeDirs(draft);
    }

    function activeName() {
      var t = TM.activeTree(draft);
      return t ? t.name : '';
    }

    function destroy() {
      destroyed = true;
      rootEl.innerHTML = '';
    }

    render();

    return {
      el: rootEl,
      set: setState,
      get: getState,
      activeDirs: activeDirs,
      activeName: activeName,
      destroy: destroy,
    };
  }

  root.WBTreeUI = { create: create };
})(window);
