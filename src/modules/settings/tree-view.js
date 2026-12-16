/**
 * 设置页 · 标准目录树资源管理器视图（纯 DOM 字符串拼装，不读写 storage）
 * ---------------------------------------------------------------
 * 与 settings/tree-ui.js 配合：本文件只管「左树右详情」两栏的 HTML 生成，
 * 状态（草稿 / 选中项 / 折叠表）与操作由 tree-ui.js 持有。
 * 目录层级从扁平的 tree.dirs（相对正斜杠路径）按段重建，供左侧可展开树与右侧子项列表使用。
 * 对外：window.WBTreeView = { uploadErrorText, cloneTrees, buildDirTree, renderTreeHtml, renderDetailHtml }
 */
(function (root) {
  'use strict';

  function esc(v) {
    return String(v === undefined || v === null ? '' : v).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function iconHtml(name, cls) {
    return '<img class="ex-ico' + (cls ? ' ' + cls : '') + '" src="../assets/icons/' + name + '.png" alt="" draggable="false">';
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

  function cloneTrees(trees) {
    return (Array.isArray(trees) ? trees : []).map(function (t) {
      return { id: t.id, name: t.name, dirs: Array.isArray(t.dirs) ? t.dirs.slice() : [] };
    });
  }

  /** 扁平 dirs → 嵌套节点树；rootNode.flat[完整相对路径] 可直接查节点 */
  function buildDirTree(dirs) {
    var rootNode = { name: '', path: '', children: [], index: {}, flat: {} };
    (Array.isArray(dirs) ? dirs : []).forEach(function (rel) {
      var segs = String(rel).split('/');
      var cur = rootNode;
      var acc = '';
      segs.forEach(function (seg) {
        acc = acc ? acc + '/' + seg : seg;
        if (!cur.index[acc]) {
          var node = { name: seg, path: acc, children: [], index: {} };
          cur.index[acc] = node;
          cur.children.push(node);
        }
        cur = cur.index[acc];
        rootNode.flat[acc] = cur;
      });
    });
    return rootNode;
  }

  function findTree(trees, id) {
    for (var i = 0; i < trees.length; i++) if (trees[i].id === id) return trees[i];
    return null;
  }

  function renderDirNode(tree, node, depth, selected, collapsed) {
    var key = 'd:' + tree.id + ':' + node.path;
    var open = !collapsed[key];
    var hasKids = node.children.length > 0;
    var isSel = selected.kind === 'dir' && selected.treeId === tree.id && selected.path === node.path;
    var out =
      '<div class="ex-node ex-leaf st-node st-dir-node' + (isSel ? ' is-selected' : '') + '" data-kind="dir" data-tree="' + esc(tree.id) +
      '" data-path="' + esc(node.path) + '" data-name="' + esc(node.name) + '" data-depth="' + depth + '" style="padding-left:' + (depth * 14) + 'px">';
    if (hasKids) {
      out +=
        '<button class="ex-toggle st-toggle" type="button" data-act="st-toggle" data-kind="dir" data-tree="' + esc(tree.id) + '" data-path="' + esc(node.path) +
        '" title="' + (open ? '折叠' : '展开') + '">' + iconHtml('chevron-down', 'ex-chev' + (open ? ' is-open' : '')) + '</button>';
    } else {
      out += '<span class="ex-toggle-gap"></span>';
    }
    out +=
      '<button class="ex-node-main st-select" type="button" data-act="st-select" data-kind="dir" data-tree="' + esc(tree.id) + '" data-path="' + esc(node.path) +
      '" title="查看目录 ' + esc(node.path) + '">' + iconHtml('folder', 'ex-folder') + '<span class="ex-node-label">' + esc(node.name) + '</span></button>';
    out += '</div>';
    if (hasKids && open) {
      node.children.forEach(function (ch) {
        out += renderDirNode(tree, ch, depth + 1, selected, collapsed);
      });
    }
    return out;
  }

  function renderTreeHtml(trees, activeId, selected, collapsed) {
    if (!trees.length) {
      return '<div class="ex-empty st-empty">暂无目录树，请先恢复默认或上传本地文件夹。</div>';
    }
    var out = [];
    trees.forEach(function (t) {
      var isActive = t.id === activeId;
      var selTree = selected.kind === 'tree' && selected.treeId === t.id;
      var open = !collapsed['t:' + t.id];
      out.push('<div class="ex-branch st-tree' + (isActive ? ' is-active' : '') + '" data-id="' + esc(t.id) + '" data-name="' + esc(t.name) + '">');
      out.push('<div class="ex-node ex-branch-node st-node st-tree-node' + (selTree ? ' is-selected' : '') + '" data-kind="tree" data-id="' + esc(t.id) + '" data-name="' + esc(t.name) + '">');
      out.push(
        '<button class="ex-toggle st-toggle" type="button" data-act="st-toggle" data-kind="tree" data-id="' + esc(t.id) + '" title="' + (open ? '折叠' : '展开') + '">' +
          iconHtml('chevron-down', 'ex-chev' + (open ? ' is-open' : '')) +
          '</button>'
      );
      out.push(
        '<button class="ex-node-main st-select" type="button" data-act="st-select" data-kind="tree" data-id="' + esc(t.id) + '" title="查看目录树 ' + esc(t.name) + '">' +
          iconHtml('folder', 'ex-folder') +
          '<span class="ex-node-label st-tree-name">' + esc(t.name) + '</span>' +
          (isActive ? '<span class="np-badge st-badge-active">当前生效</span>' : '') +
          '<span class="ex-node-count st-dir-count">' + t.dirs.length + '</span>' +
          '</button>'
      );
      out.push('</div>');
      if (open) {
        var rootNode = buildDirTree(t.dirs);
        rootNode.children.forEach(function (n) {
          out.push(renderDirNode(t, n, 1, selected, collapsed));
        });
      }
      out.push('</div>');
    });
    return out.join('');
  }

  function childDirRow(tree, node) {
    return (
      '<div class="ex-child st-child" data-path="' + esc(node.path) + '" data-tree="' + esc(tree.id) + '">' +
        '<button class="ex-child-main st-select" type="button" data-act="st-select" data-kind="dir" data-tree="' + esc(tree.id) + '" data-path="' + esc(node.path) + '">' +
          iconHtml('folder') +
          '<span class="ex-child-info"><span class="ex-child-name">' + esc(node.name) + '</span><span class="ex-child-desc">' + esc(node.path) + '</span></span>' +
        '</button>' +
        '<span class="ex-child-tools">' +
          '<button class="ex-mini st-rename-dir" type="button" data-act="st-rename-dir" data-tree="' + esc(tree.id) + '" data-path="' + esc(node.path) + '" title="重命名目录" aria-label="重命名目录">' + iconHtml('edit') + '</button>' +
          '<button class="ex-mini is-danger st-del-dir" type="button" data-act="st-del-dir" data-tree="' + esc(tree.id) + '" data-path="' + esc(node.path) + '" title="删除目录" aria-label="删除目录">' + iconHtml('trash') + '</button>' +
        '</span>' +
      '</div>'
    );
  }

  function renderDetailHtml(trees, activeId, selected) {
    var tree = findTree(trees, selected.treeId);
    if (!tree) return '<div class="ex-empty st-detail-empty">左侧选择一棵目录树或目录查看详情与子项。</div>';
    var isActive = tree.id === activeId;
    var rootNode = buildDirTree(tree.dirs);
    if (selected.kind === 'dir') {
      var node = rootNode.flat[selected.path];
      if (!node) return '<div class="ex-empty st-detail-empty">该目录已不存在。</div>';
      var out = [];
      out.push('<div class="ex-detail-head">');
      out.push(
        '<div class="ex-detail-title-row">' + iconHtml('folder', 'ex-detail-ico') +
          '<h4 class="ex-detail-title st-detail-title" data-path="' + esc(node.path) + '">' + esc(node.name) + '</h4>' +
          '<span class="np-badge">' + esc(tree.name) + (isActive ? ' · 当前生效' : '') + '</span></div>'
      );
      out.push(
        '<div class="ex-detail-actions">' +
          '<button class="ex-act st-add-sub" type="button" data-act="st-add-sub" data-tree="' + esc(tree.id) + '" data-path="' + esc(node.path) + '">' + iconHtml('plus') + '<span>添加子目录</span></button>' +
          '<button class="ex-act st-rename st-rename-dir" type="button" data-act="st-rename-dir" data-tree="' + esc(tree.id) + '" data-path="' + esc(node.path) + '">' + iconHtml('edit') + '<span>重命名</span></button>' +
          '<button class="ex-act is-danger st-delete st-del-dir" type="button" data-act="st-del-dir" data-tree="' + esc(tree.id) + '" data-path="' + esc(node.path) + '">' + iconHtml('trash') + '<span>删除</span></button>' +
          '</div>'
      );
      out.push('</div>');
      out.push('<div class="ex-meta">');
      out.push('<div class="ex-meta-row"><span class="ex-meta-label">所属目录树</span><span class="ex-meta-value">' + esc(tree.name) + (isActive ? '（当前生效）' : '') + '</span></div>');
      out.push('<div class="ex-meta-row"><span class="ex-meta-label">目录路径</span><span class="ex-meta-value">' + esc(node.path) + '</span></div>');
      out.push('<div class="ex-meta-row"><span class="ex-meta-label">子目录</span><span class="ex-meta-value">' + node.children.length + ' 个</span></div>');
      out.push('</div>');
      out.push('<div class="ex-children-title">子目录（' + node.children.length + '）</div>');
      out.push('<div class="ex-child-list">');
      if (!node.children.length) out.push('<div class="ex-empty-inline">该目录下没有子目录，点上方「添加子目录」继续。</div>');
      node.children.forEach(function (ch) {
        out.push(childDirRow(tree, ch));
      });
      out.push('</div>');
      return out.join('');
    }
    // 选中目录树本身：详情 + 根目录列表 + 树级增删改 / 生效入口
    var html = [];
    html.push('<div class="ex-detail-head">');
    html.push(
      '<div class="ex-detail-title-row">' + iconHtml('folder', 'ex-detail-ico') +
        '<h4 class="ex-detail-title st-detail-title st-tree-title">' + esc(tree.name) + '</h4>' +
        (isActive ? '<span class="np-badge">当前生效</span>' : '') + '</div>'
    );
    html.push(
      '<div class="ex-detail-actions">' +
        '<button class="ex-act st-add-root" type="button" data-act="st-add-root" data-tree="' + esc(tree.id) + '">' + iconHtml('plus') + '<span>添加根目录</span></button>' +
        (isActive
          ? ''
          : '<button class="ex-act st-activate" type="button" data-act="st-activate" data-id="' + esc(tree.id) + '">' + iconHtml('check') + '<span>设为当前生效</span></button>') +
        '<button class="ex-act st-rename" type="button" data-act="st-rename" data-kind="tree" data-id="' + esc(tree.id) + '">' + iconHtml('edit') + '<span>重命名目录树</span></button>' +
        '<button class="ex-act is-danger st-delete" type="button" data-act="st-delete" data-kind="tree" data-id="' + esc(tree.id) + '"' + (trees.length <= 1 ? ' disabled' : '') + '>' + iconHtml('trash') + '<span>删除目录树</span></button>' +
        '</div>'
    );
    html.push('</div>');
    html.push('<div class="ex-meta">');
    html.push('<div class="ex-meta-row"><span class="ex-meta-label">名称</span><span class="ex-meta-value">' + esc(tree.name) + '</span></div>');
    html.push('<div class="ex-meta-row"><span class="ex-meta-label">状态</span><span class="ex-meta-value">' + (isActive ? '当前生效（新建项目按这棵树建目录）' : '未生效') + '</span></div>');
    html.push('<div class="ex-meta-row"><span class="ex-meta-label">目录数</span><span class="ex-meta-value">' + tree.dirs.length + ' 个目录 / ' + rootNode.children.length + ' 个根目录</span></div>');
    html.push('</div>');
    html.push('<div class="ex-children-title">根目录（' + rootNode.children.length + '）</div>');
    html.push('<div class="ex-child-list">');
    if (!rootNode.children.length) html.push('<div class="ex-empty-inline">该目录树还没有目录，点上方「添加根目录」开始搭建。</div>');
    rootNode.children.forEach(function (ch) {
      html.push(childDirRow(tree, ch));
    });
    html.push('</div>');
    return html.join('');
  }

  root.WBTreeView = {
    uploadErrorText: uploadErrorText,
    cloneTrees: cloneTrees,
    buildDirTree: buildDirTree,
    renderTreeHtml: renderTreeHtml,
    renderDetailHtml: renderDetailHtml,
  };
})(window);
