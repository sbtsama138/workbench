/**
 * 设置页 · 16949 检查项「关联目录」区与路径选择弹窗
 * ---------------------------------------------------------------
 * 每条检查项按标准目录树分别配置路径（item.paths[treeId] = 相对目录）：
 *   - renderAreaHtml(item) 渲染详情里的「关联目录」区：逐树列出 未设置 / 相对路径 / 失效红标；
 *   - openEditDialog({ item, onSave }) 弹窗：先选目录树（默认当前生效树），再在该树 dirs 中用
 *     树形选择器（顶层 / 嵌套目录）选目录，或「清空路径」；保存回调新的 paths 对象。
 * 只读目录树草稿、只回调，不直接改草稿 / storage；弹窗复用 WBOverlay.ui.openDialog 与 np-tree 样式。
 * 对外：window.WBTemplate16949Path = { create(opts) }
 *   opts.getTrees() → { trees:[{id,name,dirs}], activeId }
 */
(function (root) {
  'use strict';

  var O = root.WBOverlay;
  var CFG = root.WBLifecycleConfig;

  function esc(v) {
    return String(v === undefined || v === null ? '' : v).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function iconHtml(name, cls) {
    return '<img class="ex-ico' + (cls ? ' ' + cls : '') + '" src="../assets/icons/' + name + '.png" alt="" draggable="false">';
  }
  function el(tag, cls, text) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    return node;
  }
  function listOf(state) {
    if (Array.isArray(state)) return state;
    return state && Array.isArray(state.trees) ? state.trees : [];
  }
  function findTree(list, id) {
    for (var i = 0; i < list.length; i++) if (list[i] && list[i].id === id) return list[i];
    return null;
  }
  function hasOwn(obj, key) {
    return !!obj && Object.prototype.hasOwnProperty.call(obj, key);
  }

  function create(opts) {
    var options = opts || {};

    function treesState() {
      var st = typeof options.getTrees === 'function' ? options.getTrees() : null;
      return st && typeof st === 'object' ? st : { trees: [], activeId: '' };
    }
    function activeIdOf(state) {
      if (CFG) return CFG.activeTreeId(state);
      var list = listOf(state);
      return state && state.activeId && findTree(list, state.activeId) ? state.activeId : (list[0] && list[0].id) || '';
    }
    function pathsOf(item) {
      return CFG ? CFG.cleanPaths(item && item.paths) : (item && item.paths) || {};
    }
    function dirOk(tree, rel) {
      if (CFG) return CFG.dirInTree(tree, rel);
      return !!(tree && Array.isArray(tree.dirs) && tree.dirs.indexOf(rel) !== -1);
    }

    function renderAreaHtml(item) {
      if (!item) return '';
      var st = treesState();
      var list = listOf(st);
      var activeId = activeIdOf(st);
      var paths = pathsOf(item);
      var out = [];
      out.push('<div class="t16949-path-sec" data-path-sec>');
      out.push(
        '<div class="t16949-path-head">' +
          '<span class="t16949-path-title">关联目录</span>' +
          '<button class="ex-mini t16949-path-edit" type="button" data-act="edit-path" data-id="' + esc(item.id) + '" title="编辑关联目录路径" aria-label="编辑路径">' +
            iconHtml('edit') + '<span>编辑路径</span></button>' +
        '</div>'
      );
      if (!list.length) {
        out.push('<div class="ex-empty-inline t16949-path-none">尚无标准目录树，无法配置关联目录。</div>');
      } else {
        list.forEach(function (t) {
          var p = hasOwn(paths, t.id) ? paths[t.id] : '';
          var bad = !!p && !dirOk(t, p);
          out.push(
            '<div class="ex-meta-row t16949-path-row' + (bad ? ' is-missing' : '') + '" data-tree-id="' + esc(t.id) + '">' +
              '<span class="ex-meta-label t16949-path-tree-name" title="' + esc(t.name) + '">' + esc(t.name) + (t.id === activeId ? '（当前）' : '') + '</span>' +
              '<span class="ex-meta-value t16949-path-value">' +
                (p
                  ? '<code class="t16949-path-text">' + esc(p) + '</code>' + (bad ? '<span class="np-badge is-missing t16949-path-badge">失效</span>' : '')
                  : '<span class="t16949-path-empty">未设置</span>') +
              '</span>' +
            '</div>'
          );
        });
      }
      out.push('</div>');
      return out.join('');
    }

    function openEditDialog(dialogOpts) {
      var o = dialogOpts || {};
      var item = o.item;
      if (!item) return null;
      var st = treesState();
      var trees = listOf(st);
      var activeId = activeIdOf(st);
      var working = pathsOf(item);
      var selectedTreeId = activeId && findTree(trees, activeId) ? activeId : (trees[0] && trees[0].id) || '';
      var selectedPath = selectedTreeId && hasOwn(working, selectedTreeId) ? working[selectedTreeId] : '';

      var body = el('div', 'sf-body t16949-path-dialog');
      body.appendChild(
        el('p', 'sf-hint', '先选择目录树，再在该树的目录里点选这条检查项的关联目录（相对项目根目录）；可点「清空路径」取消该树下的关联。')
      );
      var treeRow = el('div', 'sf-row');
      treeRow.appendChild(el('span', 'sf-label', '目录树'));
      var select = el('select', 'lc-select t16949-path-tree-select');
      trees.forEach(function (t) {
        var opt = el('option', null, t.name + (t.id === activeId ? '（当前生效）' : ''));
        opt.value = t.id;
        select.appendChild(opt);
      });
      if (selectedTreeId) select.value = selectedTreeId;
      treeRow.appendChild(select);
      body.appendChild(treeRow);

      var box = el('div', 'np-path-box');
      var picked = el('div', 'np-picked t16949-path-picked');
      box.appendChild(picked);
      var treeWrap = el('div', 'np-tree t16949-path-tree');
      box.appendChild(treeWrap);
      var clearBtn = el('button', 'btn btn-sm t16949-path-clear', '清空路径');
      clearBtn.type = 'button';
      box.appendChild(clearBtn);
      var treeHint = el('p', 'sf-hint t16949-path-tree-hint');
      box.appendChild(treeHint);
      body.appendChild(box);
      var err = el('div', 'proj-field-err');
      err.hidden = true;
      body.appendChild(err);

      function showErr(text) {
        err.textContent = text || '';
        err.hidden = !text;
      }
      function treeNow() {
        return findTree(trees, selectedTreeId);
      }
      function updatePicked() {
        var p = selectedPath || '';
        picked.textContent = p || '未设置（不关联目录）';
        picked.classList.toggle('is-empty', !p);
      }
      function commitCurrent() {
        if (!selectedTreeId) return;
        var p = CFG ? CFG.cleanRelPath(selectedPath) : selectedPath;
        if (p) working[selectedTreeId] = p;
        else delete working[selectedTreeId];
        working = CFG ? CFG.cleanPaths(working) : working;
      }
      function markActive() {
        var btns = treeWrap.querySelectorAll('.np-tree-item');
        var key = CFG ? CFG.pathKey(selectedPath) : selectedPath;
        for (var i = 0; i < btns.length; i++) {
          var p = btns[i].dataset.path || '';
          btns[i].classList.toggle('is-active', !!key && (CFG ? CFG.pathKey(p) : p) === key);
        }
      }
      function renderDirTree() {
        treeWrap.innerHTML = '';
        var tree = treeNow();
        var dirs = tree && Array.isArray(tree.dirs) ? tree.dirs : [];
        if (!selectedTreeId || !tree) {
          treeWrap.appendChild(el('div', 'np-tree-empty', '请先选择目录树'));
          treeHint.textContent = '';
          updatePicked();
          return;
        }
        if (!dirs.length) {
          treeWrap.appendChild(el('div', 'np-tree-empty', '该目录树没有可用目录'));
        }
        dirs.forEach(function (rel) {
          var parts = String(rel).split('/');
          var btn = el('button', 'np-tree-item', parts[parts.length - 1]);
          btn.type = 'button';
          btn.dataset.path = rel;
          btn.title = rel;
          btn.style.paddingLeft = 8 + (parts.length - 1) * 16 + 'px';
          if (O && typeof O.pressClick === 'function') {
            O.pressClick(btn, function () {
              selectedPath = rel;
              working[selectedTreeId] = rel;
              showErr('');
              markActive();
              updatePicked();
            });
          } else {
            btn.addEventListener('click', function () {
              selectedPath = rel;
              working[selectedTreeId] = rel;
              showErr('');
              markActive();
              updatePicked();
            });
          }
          treeWrap.appendChild(btn);
        });
        treeHint.textContent = '当前目录树「' + tree.name + '」共 ' + dirs.length + ' 个目录，可选顶层目录或嵌套子目录。';
        markActive();
        updatePicked();
      }
      if (O && typeof O.pressClick === 'function') {
        O.pressClick(clearBtn, function () {
          selectedPath = '';
          if (selectedTreeId) delete working[selectedTreeId];
          showErr('');
          markActive();
          updatePicked();
        });
      } else {
        clearBtn.addEventListener('click', function () {
          selectedPath = '';
          if (selectedTreeId) delete working[selectedTreeId];
          showErr('');
          markActive();
          updatePicked();
        });
      }
      select.addEventListener('change', function () {
        commitCurrent();
        selectedTreeId = select.value;
        selectedPath = selectedTreeId && hasOwn(working, selectedTreeId) ? working[selectedTreeId] : '';
        showErr('');
        renderDirTree();
      });

      renderDirTree();

      function submit() {
        if (!selectedTreeId || !treeNow()) {
          showErr('请选择目录树');
          return;
        }
        commitCurrent();
        var nextPaths = CFG ? CFG.cleanPaths(working) : working;
        var bad = [];
        Object.keys(nextPaths).forEach(function (treeId) {
          var tr = findTree(trees, treeId);
          var p = nextPaths[treeId];
          if (!tr || !dirOk(tr, p)) bad.push((tr ? tr.name : treeId) + '：' + p);
        });
        if (bad.length) {
          showErr('关联目录失效：' + bad.join('；') + '（请重新选择或清空该树路径）');
          return;
        }
        dialog.close();
        if (typeof o.onSave === 'function') o.onSave(nextPaths);
      }

      var dialog = O.ui.openDialog({
        title: '编辑关联目录',
        body: body,
        width: 580,
        footer: [
          {
            label: '取消',
            onClick: function () {
              dialog.close();
            },
          },
          { label: '保存', primary: true, onClick: submit },
        ],
      });
      return dialog;
    }

    return { renderAreaHtml: renderAreaHtml, openEditDialog: openEditDialog };
  }

  root.WBTemplate16949Path = { create: create };
})(window);
