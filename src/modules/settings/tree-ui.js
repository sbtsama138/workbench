/**
 * 设置页 · 「标准目录树」可视化编辑区块
 * ---------------------------------------------------------------
 * 只操作设置页草稿（draft = { trees, activeId }），不读写 storage；
 * 保存 / 放弃 / 恢复默认由 settings/module.js 统一编排。
 * 目录编辑（逐行加子目录、重命名联动子孙、连带删除子树）、树 CRUD（重命名 / 删除 /
 * 设为当前）、上传本地文件夹（wbProject.pickTreeFolder）都在这里；
 * 每棵树的结构/名称/上限规则来自纯逻辑 WBTreeModel。
 * 对外：window.WBTreeUI = { create(opts) }
 *   opts: { uid: Function, onChange: Function(state) }
 */
(function (root) {
  'use strict';

  var O = root.WBOverlay;
  var TM = root.WBTreeModel;
  var D = root.WBTreeUIDialogs;

  function el(tag, cls, text) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function press(node, fn) {
    if (node.tagName === 'BUTTON') node.type = 'button';
    O.pressClick(node, fn);
    return node;
  }

  function cloneTrees(trees) {
    return trees.map(function (t) {
      return { id: t.id, name: t.name, dirs: t.dirs.slice() };
    });
  }

  function uploadErrorText(code) {
    var map = {
      'empty-tree': '所选文件夹里没有可用子目录，无法创建目录树',
      'no-permission': '没有权限读取该文件夹',
      'not-a-directory': '所选路径不是有效文件夹',
      'invalid-path': '所选路径无效',
      'dialog-failed': '无法打开文件夹选择窗口',
      canceled: '已取消上传',
    };
    if (typeof code === 'string' && map[code]) return map[code];
    return typeof code === 'string' && code ? code : '未知错误';
  }

  function create(opts) {
    var options = opts || {};
    var draft = { trees: [], activeId: '' };
    var editingId = '';
    var uploadBusy = false;
    var destroyed = false;
    var message = { text: '', kind: '' };

    var rootEl = el('section', 'set-sec st-sec');
    var head = el('div', 'np-head');
    head.appendChild(el('h3', 'set-sec-title', '标准目录树'));
    var uploadBtn = el('button', 'btn btn-sm st-upload', '上传本地文件夹');
    head.appendChild(uploadBtn);
    rootEl.appendChild(head);
    var lead = el(
      'p',
      'set-hint',
      '新建项目按当前生效的目录树建目录，新建项目预设的标签路径也从当前生效树里选。最多保留 ' +
        TM.MAX_TREES +
        ' 棵；结构完全相同（清洗排序后的目录集合）的树不能并存；结构判重不区分大小写。'
    );
    rootEl.appendChild(lead);
    var uploadHint = el('p', 'set-hint st-upload-hint', '');
    rootEl.appendChild(uploadHint);
    var msgEl = el('div', 'st-msg');
    msgEl.hidden = true;
    rootEl.appendChild(msgEl);
    var listEl = el('div', 'st-tree-list');
    rootEl.appendChild(listEl);
    var editorEl = el('div', 'st-editor');
    rootEl.appendChild(editorEl);

    function findTree(id) {
      for (var i = 0; i < draft.trees.length; i++) if (draft.trees[i].id === id) return draft.trees[i];
      return null;
    }

    function editingTree() {
      return findTree(editingId) || TM.activeTree(draft) || draft.trees[0] || null;
    }

    function getState() {
      return { trees: cloneTrees(draft.trees), activeId: draft.activeId };
    }

    function setMessage(text, kind) {
      message = { text: text || '', kind: kind || '' };
    }

    function emitChange() {
      render();
      if (typeof options.onChange === 'function') options.onChange(getState());
    }

    function replaceTree(id, nextTree) {
      draft.trees = draft.trees.map(function (t) {
        return t.id === id ? { id: nextTree.id, name: nextTree.name, dirs: nextTree.dirs.slice() } : { id: t.id, name: t.name, dirs: t.dirs.slice() };
      });
    }

    // ---------------- 渲染 ----------------

    function renderMessage() {
      msgEl.hidden = !message.text;
      msgEl.textContent = message.text || '';
      msgEl.dataset.kind = message.kind || '';
    }

    function renderUpload() {
      var full = draft.trees.length >= TM.MAX_TREES;
      uploadBtn.disabled = full || uploadBusy || destroyed;
      uploadHint.textContent = uploadBusy
        ? '正在读取文件夹…'
        : full
          ? '已达 ' + TM.MAX_TREES + ' 棵上限，删除一棵目录树后才能继续上传'
          : '从本地文件夹扫描子目录生成一棵新目录树（只新增，不改已有树）';
    }

    function renderList() {
      listEl.innerHTML = '';
      if (!draft.trees.length) {
        listEl.appendChild(el('div', 'np-empty', '还没有目录树。'));
        return;
      }
      draft.trees.forEach(function (t) {
        var active = t.id === draft.activeId;
        var card = el('div', 'st-tree' + (active ? ' is-active' : '') + (t.id === editingId ? ' is-editing' : ''));
        card.dataset.id = t.id;
        card.dataset.name = t.name;
        var rowHead = el('div', 'st-tree-head');
        rowHead.appendChild(el('span', 'st-tree-name', t.name));
        if (active) rowHead.appendChild(el('span', 'np-badge st-badge-active', '当前生效'));
        rowHead.appendChild(el('span', 'st-dir-count', t.dirs.length + ' 个目录'));
        var actions = el('div', 'np-card-actions');
        var editBtn = press(el('button', 'np-mini st-edit-dirs', '目录'), function () {
          editingId = t.id;
          render();
        });
        editBtn.disabled = t.id === editingId;
        var actBtn = press(el('button', 'np-mini st-activate', active ? '已生效' : '设为当前'), function () {
          activateTree(t.id);
        });
        actBtn.disabled = active;
        var renameBtn = press(el('button', 'np-mini st-rename', '重命名'), function () {
          openRenameTreeDialog(t.id);
        });
        var delBtn = press(el('button', 'np-mini is-danger st-delete', '删除'), function () {
          askDeleteTree(t.id);
        });
        delBtn.disabled = draft.trees.length <= 1;
        actions.appendChild(editBtn);
        actions.appendChild(actBtn);
        actions.appendChild(renameBtn);
        actions.appendChild(delBtn);
        rowHead.appendChild(actions);
        card.appendChild(rowHead);
        listEl.appendChild(card);
      });
    }

    function renderEditor() {
      editorEl.innerHTML = '';
      var tree = editingTree();
      if (!tree) {
        editorEl.appendChild(el('div', 'st-empty', '暂无目录树，请先恢复默认或上传本地文件夹。'));
        return;
      }
      editingId = tree.id;
      var headRow = el('div', 'st-editor-head');
      headRow.appendChild(el('strong', 'st-editor-title', '目录清单：' + tree.name));
      headRow.appendChild(el('span', 'set-hint', '共 ' + tree.dirs.length + ' 个目录'));
      var addRootBtn = press(el('button', 'btn btn-sm st-add-root', '添加根目录'), function () {
        openAddDirDialog('');
      });
      headRow.appendChild(addRootBtn);
      editorEl.appendChild(headRow);
      var list = el('div', 'st-dir-list');
      tree.dirs.forEach(function (rel) {
        var parts = rel.split('/');
        var row = el('div', 'st-dir-row');
        row.dataset.path = rel;
        row.dataset.depth = String(parts.length);
        row.style.paddingLeft = 8 + (parts.length - 1) * 16 + 'px';
        row.appendChild(el('span', 'st-dir-name', parts[parts.length - 1]));
        row.appendChild(el('span', 'st-dir-path', rel));
        var acts = el('span', 'st-dir-actions');
        acts.appendChild(
          press(el('button', 'np-mini st-add-sub', '添加子目录'), function () {
            openAddDirDialog(rel);
          })
        );
        acts.appendChild(
          press(el('button', 'np-mini st-rename-dir', '重命名'), function () {
            openRenameDirDialog(rel);
          })
        );
        acts.appendChild(
          press(el('button', 'np-mini is-danger st-del-dir', '删除'), function () {
            askDeleteDir(rel);
          })
        );
        row.appendChild(acts);
        list.appendChild(row);
      });
      editorEl.appendChild(list);
    }

    function render() {
      renderMessage();
      renderUpload();
      renderList();
      renderEditor();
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
      editingId = id;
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
          if (editingId === id) editingId = draft.activeId;
          setMessage('已删除目录树「' + t.name + '」', 'ok');
          emitChange();
        },
      });
    }

    // ---------------- 上传 ----------------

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
          editingId = merged.tree.id;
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
              setMessage('上传失败：' + uploadErrorText(res.error), 'error');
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

    function openAddDirDialog(parentRel) {
      var tree = editingTree();
      if (!tree) return;
      D.input({
        title: '添加子目录',
        hint: parentRel
          ? '在「' + parentRel + '」下添加子目录。只填单级目录名，不能包含斜杠与非法字符。'
          : '添加根目录。只填单级目录名，不能包含斜杠与非法字符。',
        cls: 'st-dir-input',
        placeholder: '例如：01_Drawing',
        width: 460,
        okLabel: '添加',
        onSubmit: function (value, fail) {
          var res = TM.addSubdir(tree.dirs, parentRel, value);
          if (!res.ok) return fail(res.error);
          replaceTree(tree.id, { id: tree.id, name: tree.name, dirs: res.dirs });
          setMessage('已添加目录「' + res.path + '」', 'ok');
          emitChange();
        },
      });
    }

    function openRenameDirDialog(rel) {
      var tree = editingTree();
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
          setMessage('已将目录「' + rel + '」重命名为「' + res.path + '」', 'ok');
          emitChange();
        },
      });
    }

    function askDeleteDir(rel) {
      var tree = editingTree();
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
          setMessage('已删除目录「' + rel + '」' + (res.removed > 1 ? '及其子目录' : ''), 'ok');
          emitChange();
        },
      });
    }

    // ---------------- 对外 ----------------

    function setState(next) {
      var norm = TM.normalizeState(next);
      draft = norm;
      if (!draft.trees.some(function (t) { return t.id === editingId; })) {
        editingId = draft.activeId || (draft.trees[0] ? draft.trees[0].id : '');
      }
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

    uploadBtn.addEventListener('click', uploadFolder);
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
