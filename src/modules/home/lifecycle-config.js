/**
 * 首页 · 16949 检查项扩展配置纯逻辑（UMD，Node 可 require，渲染层挂 window.WBLifecycleConfig）
 * ---------------------------------------------------------------
 * 只放检查项新字段的规范化与校验，不依赖 lifecycle-model.js（由 model / 设置页共用）：
 *   - template16949.items[] 扩展字段：enabled（boolean，默认 true）与 paths（{ [treeId]: 相对目录 }，默认 {}）
 *   - project.lifecycle.items[] 扩展字段：path（相对目录，默认 ''）
 *   - 生效树解析（settings.standardTrees.activeId）与按当前目录树清理 / 校验 paths
 * 输出键顺序稳定：paths 的键按字典序重建，保证 stable/JSON 比较不误判脏。
 */
(function (root, factory) {
  'use strict';
  var api = factory();
  if (root) root.WBLifecycleConfig = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : null, function () {
  'use strict';
  function skipKey(key) {
    return key === '__proto__' || key === 'constructor' || key === 'prototype';
  }

  /** 相对目录清洗：拒绝 UNC / 绝对路径 / 盘符，反斜杠转正斜杠、去尾斜杠；. 与 .. 段一律丢弃 */
  function cleanRelPath(raw) {
    if (typeof raw !== 'string') return '';
    var t = raw.trim();
    if (!t || t.indexOf('\0') !== -1 || /^[\\/]/.test(t) || /^[A-Za-z]:/.test(t)) return '';
    var s = t.replace(/\\/g, '/').replace(/\/+$/, '');
    if (!s) return '';
    var segs = s.split('/');
    for (var i = 0; i < segs.length; i++) {
      if (!segs[i] || segs[i] === '.' || segs[i] === '..') return '';
    }
    return segs.join('/');
  }
  /** 目录比较键（Windows 口径大小写不敏感） */
  function pathKey(raw) {
    var p = cleanRelPath(raw);
    return p ? p.toLowerCase() : '';
  }
  /** paths 规范化：只保留合法相对目录，键按字典序重建（稳定输出顺序） */
  function cleanPaths(raw) {
    var out = {};
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
    var keys = Object.keys(raw).sort();
    for (var i = 0; i < keys.length; i++) {
      var key = String(keys[i]).trim();
      if (!key || skipKey(key)) continue;
      var rel = cleanRelPath(raw[keys[i]]);
      if (!rel) continue;
      out[key] = rel;
    }
    return out;
  }
  /** 检查项扩展字段规范化：enabled 仅严格 false 视为停用，其它缺省/非法一律 true */
  function normalizeItemExtras(raw) {
    return {
      enabled: !(raw && raw.enabled === false),
      paths: cleanPaths(raw && raw.paths),
    };
  }
  /** 当前生效树 id：activeId 命中任一树取它，否则回退第一棵树（与 tree-model.activeTree 同口径） */
  function activeTreeId(standardTrees) {
    var state = standardTrees && typeof standardTrees === 'object' ? standardTrees : null;
    var trees = state && Array.isArray(state.trees) ? state.trees : Array.isArray(state) ? state : [];
    var wanted = state && typeof state.activeId === 'string' ? state.activeId : '';
    for (var i = 0; i < trees.length; i++) {
      if (trees[i] && trees[i].id === wanted && wanted) return wanted;
    }
    return trees.length && trees[0] && typeof trees[0].id === 'string' ? trees[0].id : '';
  }
  function treeList(state) {
    if (Array.isArray(state)) return state;
    return state && Array.isArray(state.trees) ? state.trees : [];
  }
  function treeById(state, id) {
    var list = treeList(state);
    for (var i = 0; i < list.length; i++) if (list[i] && list[i].id === id) return list[i];
    return null;
  }
  /** 该项在某棵树下的相对目录；未配置返回 '' */
  function itemPath(item, activeId) {
    if (!activeId) return '';
    var paths = cleanPaths(item && item.paths);
    return Object.prototype.hasOwnProperty.call(paths, activeId) ? paths[activeId] : '';
  }
  /** 目录是否属于某棵树（大小写不敏感） */
  function dirInTree(tree, rel) {
    var key = pathKey(rel);
    if (!key || !tree || !Array.isArray(tree.dirs)) return false;
    for (var i = 0; i < tree.dirs.length; i++) {
      if (pathKey(tree.dirs[i]) === key) return true;
    }
    return false;
  }
  /** 清理已不存在树的 paths 配置：结构与键顺序与 normalizeTemplate16949 输出一致（稳定比较） */
  function cleanTemplatePaths(template, treesState) {
    if (!template || typeof template !== 'object' || !Array.isArray(template.items)) return template;
    var ids = {};
    treeList(treesState).forEach(function (t) {
      if (t && typeof t.id === 'string' && t.id) ids[t.id] = true;
    });
    var items = template.items.map(function (it) {
      if (!it || typeof it !== 'object') return it;
      var src = cleanPaths(it.paths);
      var paths = {};
      Object.keys(src)
        .sort()
        .forEach(function (id) {
          if (ids[id]) paths[id] = src[id];
        });
      return {
        id: it.id,
        groupId: it.groupId,
        name: it.name,
        desc: it.desc,
        enabled: it.enabled !== false,
        paths: paths,
      };
    });
    return { groups: template.groups, items: items };
  }
  /**
   * 保存前校验：只校验启用项；其 paths 中每棵树必须仍存在且保留的目录仍在树 dirs 里。
   * @returns {Array<{itemId,itemName,treeId,treeName,path}>}
   */
  /** 目录重命名后的路径跟随：等于旧目录或位于其子目录（大小写不敏感）时替换为相对新目录，其余原样 */
  function remapRelPath(rel, oldRel, newRel) {
    var r = cleanRelPath(rel);
    var o = cleanRelPath(oldRel);
    var n = cleanRelPath(newRel);
    if (!r || !o || !n) return r;
    var kr = r.toLowerCase(), ko = o.toLowerCase();
    if (kr === ko) return n;
    if (kr.indexOf(ko + '/') === 0) {
      var mapped = cleanRelPath(n + r.slice(o.length));
      return mapped || r;
    }
    return r;
  }
  /** 检查项各树路径：某棵树下的路径跟随目录重命名 */
  function remapItemPaths(paths, treeId, oldRel, newRel) {
    var src = cleanPaths(paths);
    var out = {};
    Object.keys(src).forEach(function (id) {
      out[id] = id === treeId ? remapRelPath(src[id], oldRel, newRel) || src[id] : src[id];
    });
    return cleanPaths(out);
  }
  /** 检查项各树路径：某棵树删除目录后，清掉等于该目录或位于其子目录下的路径 */
  function clearItemPathsUnder(paths, treeId, rel) {
    var src = cleanPaths(paths);
    var out = {};
    var key = pathKey(rel);
    Object.keys(src).forEach(function (id) {
      if (id === treeId && key) {
        var k = pathKey(src[id]);
        if (k === key || k.indexOf(key + '/') === 0) return;
      }
      out[id] = src[id];
    });
    return cleanPaths(out);
  }
  function validateTemplatePaths(template, treesState) {
    var errors = [];
    var items = template && Array.isArray(template.items) ? template.items : [];
    items.forEach(function (it) {
      if (!it || it.enabled === false) return;
      var paths = cleanPaths(it.paths);
      Object.keys(paths).forEach(function (treeId) {
        var tree = treeById(treesState, treeId);
        var path = paths[treeId];
        if (!tree || !dirInTree(tree, path)) {
          errors.push({
            itemId: it.id || '',
            itemName: it.name || '未命名检查项',
            treeId: treeId,
            treeName: tree ? tree.name || treeId : treeId,
            path: path,
          });
        }
      });
    });
    return errors;
  }
  function formatPathErrors(errors) {
    return (errors || [])
      .map(function (e) {
        return '检查项「' + e.itemName + '」在目录树「' + e.treeName + '」中的关联目录「' + e.path + '」不存在';
      })
      .join('；');
  }

  return {
    cleanRelPath: cleanRelPath,
    pathKey: pathKey,
    cleanPaths: cleanPaths,
    normalizeItemExtras: normalizeItemExtras,
    activeTreeId: activeTreeId,
    itemPath: itemPath,
    dirInTree: dirInTree,
    remapRelPath: remapRelPath,
    remapItemPaths: remapItemPaths,
    clearItemPathsUnder: clearItemPathsUnder,
    cleanTemplatePaths: cleanTemplatePaths,
    validateTemplatePaths: validateTemplatePaths,
    formatPathErrors: formatPathErrors,
  };
});
