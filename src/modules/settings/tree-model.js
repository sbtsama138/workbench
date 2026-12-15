/**
 * 标准目录树 · 渲染层纯逻辑
 * ---------------------------------------------------------------
 * 不依赖 DOM，可直接在 Node 下 require：
 *   const TM = require('./src/modules/settings/tree-model');
 * 同时挂到 window.WBTreeModel 供设置页使用。
 *
 * 规则与主进程 lib/tree-preset.js 保持同一口径（scripts/standard-tree-check.js
 * 逐项对比两个文件，防两套规则漂移）：
 *   - normDirs 清洗（相对正斜杠路径、拒绝绝对路径/盘符/.. /非法字符/保留名、
 *     自动补父目录、大小写不敏感去重、上限）
 *   - 树名 ^[A-Za-z][A-Za-z0-9]*$（1–20，大小写不敏感重名）
 *   - 最多 3 棵、至少 1 棵，结构（排序后小写 dirs 集合）不能重复
 * 额外提供设置页草稿需要的 CRUD / 目录编辑 / 上传合并（不读写 storage）。
 */
(function (root) {
  'use strict';

  var MAX_TREES = 3;
  var MAX_DIRS = 1000;
  var MAX_DEPTH = 12;
  var MAX_PATH_LEN = 512;
  var TREE_NAME_MAX = 20;
  var TREE_NAME_RE = /^[A-Za-z][A-Za-z0-9]*$/;
  var RESERVED_RE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;
  var SEG_ILLEGAL_RE = /[:*?"<>|]/;
  var CTRL_RE = /[\u0000-\u001f\u007f]/;
  function dirKey(rel) {
    return String(rel).toLowerCase();
  }
  function validSegment(seg) {
    if (!seg || seg === '.' || seg === '..') return false;
    if (CTRL_RE.test(seg) || SEG_ILLEGAL_RE.test(seg) || seg.indexOf('\\') !== -1) return false;
    if (/[. ]$/.test(seg)) return false;
    if (RESERVED_RE.test(seg.split('.')[0].trim())) return false;
    return true;
  }
  function cleanOneDir(raw) {
    if (typeof raw !== 'string') return null;
    var s = raw.trim();
    if (!s) return null;
    if (s.charAt(0) === '/' || s.charAt(0) === '\\') return null;
    if (/^[A-Za-z]:/.test(s)) return null;
    if (s.indexOf('\\') !== -1) return null;
    if (CTRL_RE.test(s)) return null;
    var rel = s.replace(/\/+$/, '');
    if (!rel || rel.length > MAX_PATH_LEN) return null;
    var segs = rel.split('/');
    if (segs.length > MAX_DEPTH) return null;
    for (var i = 0; i < segs.length; i++) if (!validSegment(segs[i])) return null;
    return segs.join('/');
  }
  function normDirs(raw) {
    var out = [];
    var seen = Object.create(null);
    function add(rel) {
      var key = dirKey(rel);
      if (seen[key]) return;
      if (out.length >= MAX_DIRS) return;
      seen[key] = true;
      out.push(rel);
    }
    var list = Array.isArray(raw) ? raw : [];
    for (var i = 0; i < list.length; i++) {
      if (out.length >= MAX_DIRS) break;
      var rel = cleanOneDir(list[i]);
      if (!rel) continue;
      var segs = rel.split('/');
      for (var j = 1; j < segs.length; j++) add(segs.slice(0, j).join('/'));
      add(rel);
    }
    return out;
  }
  function normalizeTreeName(raw) {
    if (typeof raw !== 'string') return '';
    var s = raw.trim();
    if (!s || s.length > TREE_NAME_MAX || !TREE_NAME_RE.test(s)) return '';
    return s;
  }
  /** 上传文件夹名 → 建议树名：已合法原样用；否则取字母数字、数字开头补 Tree、截到 20 字；无法生成返回 '' */
  function suggestTreeName(raw) {
    var s = typeof raw === 'string' ? raw.trim() : '';
    if (normalizeTreeName(s)) return s;
    var alnum = s.replace(/[^A-Za-z0-9]/g, '');
    if (!alnum) return '';
    if (/^[0-9]/.test(alnum)) alnum = 'Tree' + alnum;
    return normalizeTreeName(alnum.slice(0, TREE_NAME_MAX));
  }
  function treeNameError(raw, existingNames) {
    var s = typeof raw === 'string' ? raw.trim() : '';
    if (!s) return '请填写目录树名称';
    if (s.length > TREE_NAME_MAX) return '目录树名称不能超过 ' + TREE_NAME_MAX + ' 个字符';
    if (!TREE_NAME_RE.test(s)) return '目录树名称只能使用英文字母和数字，且必须以字母开头';
    var lower = s.toLowerCase();
    var names = Array.isArray(existingNames) ? existingNames : [];
    var clash = names.some(function (n) { return typeof n === 'string' && n.trim().toLowerCase() === lower; });
    if (clash) return '已有同名目录树，请换一个名字';
    return '';
  }
  function sameDirs(a, b) {
    var ka = normDirs(a).map(dirKey).sort();
    var kb = normDirs(b).map(dirKey).sort();
    if (ka.length !== kb.length) return false;
    for (var i = 0; i < ka.length; i++) if (ka[i] !== kb[i]) return false;
    return true;
  }
  function sameTreeStructure(a, b) {
    var da = Array.isArray(a) ? a : a && Array.isArray(a.dirs) ? a.dirs : [];
    var db = Array.isArray(b) ? b : b && Array.isArray(b.dirs) ? b.dirs : [];
    return sameDirs(da, db);
  }
  function cloneTree(t) {
    return {
      id: typeof t.id === 'string' ? t.id : '',
      name: typeof t.name === 'string' ? t.name : '',
      dirs: Array.isArray(t.dirs) ? t.dirs.slice() : [],
    };
  }
  function listOf(trees) {
    return Array.isArray(trees) ? trees : [];
  }
  /** 设置页草稿的防御性清洗：只收合法项；全部不合法时返回空结构（由调用方补种子） */
  function normalizeState(raw) {
    var input = raw && typeof raw === 'object' && Array.isArray(raw.trees) ? raw.trees : [];
    var trees = [];
    var ids = Object.create(null);
    var names = Object.create(null);
    for (var i = 0; i < input.length && trees.length < MAX_TREES; i++) {
      var item = input[i];
      if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
      var id = typeof item.id === 'string' ? item.id.trim() : '';
      var name = normalizeTreeName(item.name);
      var dirs = normDirs(item.dirs);
      if (!id || !name || !dirs.length) continue;
      if (ids[id] || names[name.toLowerCase()]) continue;
      if (
        trees.some(function (t) {
          return sameDirs(t.dirs, dirs);
        })
      )
        continue;
      ids[id] = true;
      names[name.toLowerCase()] = true;
      trees.push({ id: id, name: name, dirs: dirs });
    }
    if (!trees.length) return { trees: [], activeId: '' };
    var wanted = raw && typeof raw.activeId === 'string' ? raw.activeId : '';
    var activeId = trees.some(function (t) {
      return t.id === wanted;
    })
      ? wanted
      : trees[0].id;
    return { trees: trees, activeId: activeId };
  }
  function cleanState(state) {
    var src = state && Array.isArray(state.trees) ? state.trees : [];
    var trees = src.map(function (t) {
      return {
        id: t.id,
        name: normalizeTreeName(t.name) || String(t.name || '').trim(),
        dirs: normDirs(t.dirs),
      };
    });
    var activeId = state && trees.some(function (t) {
      return t.id === state.activeId;
    })
      ? state.activeId
      : trees[0]
        ? trees[0].id
        : '';
    return { trees: trees, activeId: activeId };
  }
  function defaultState(seed) {
    var dirs = normDirs(seed && seed.dirs);
    if (!dirs.length) return { trees: [], activeId: '' };
    var name = normalizeTreeName(seed && seed.name) || 'Default';
    var id = seed && typeof seed.id === 'string' && seed.id.trim() ? seed.id.trim() : 'default';
    var tree = { id: id, name: name, dirs: dirs };
    return { trees: [tree], activeId: id };
  }
  function stateOf(st) {
    if (st && typeof st === 'object' && st.standardTrees) return st.standardTrees;
    return st && typeof st === 'object' ? st : { trees: [], activeId: '' };
  }
  function activeTree(state) {
    var s = stateOf(state);
    var list = Array.isArray(s.trees) ? s.trees : [];
    for (var i = 0; i < list.length; i++) if (list[i].id === s.activeId) return list[i];
    return list[0] || null;
  }

  function activeDirs(state) {
    var t = activeTree(state);
    return t ? t.dirs.slice() : [];
  }

  /** 保存前整份草稿校验（与主进程 normalizeStandardTrees 的校验口径一致但更严格：不静默修复） */
  function validateState(state) {
    if (!state || typeof state !== 'object' || !Array.isArray(state.trees)) {
      return { ok: false, error: '目录树配置结构不合法' };
    }
    var trees = state.trees;
    if (!trees.length) return { ok: false, error: '至少要保留一棵目录树' };
    if (trees.length > MAX_TREES) return { ok: false, error: '最多只能保留 ' + MAX_TREES + ' 棵目录树' };
    var ids = Object.create(null);
    var names = Object.create(null);
    var structs = [];
    for (var i = 0; i < trees.length; i++) {
      var t = trees[i];
      if (!t || typeof t !== 'object' || Array.isArray(t)) return { ok: false, error: '第 ' + (i + 1) + ' 棵目录树数据不合法' };
      if (typeof t.id !== 'string' || !t.id.trim()) return { ok: false, error: '第 ' + (i + 1) + ' 棵目录树缺少 ID' };
      if (ids[t.id]) return { ok: false, error: '目录树 ID 重复：' + t.id };
      ids[t.id] = true;
      var nameErr = treeNameError(t.name, []);
      if (nameErr) return { ok: false, error: '第 ' + (i + 1) + ' 棵目录树：' + nameErr };
      var name = normalizeTreeName(t.name);
      if (names[name.toLowerCase()]) return { ok: false, error: '目录树名称重复：' + name };
      names[name.toLowerCase()] = true;
      if (!Array.isArray(t.dirs)) return { ok: false, error: '目录树「' + name + '」的目录列表不合法' };
      for (var j = 0; j < t.dirs.length; j++) {
        if (cleanOneDir(t.dirs[j]) === null) {
          return { ok: false, error: '目录树「' + name + '」包含非法目录：' + String(t.dirs[j]) };
        }
      }
      var dirs = normDirs(t.dirs);
      if (!dirs.length) return { ok: false, error: '目录树「' + name + '」至少要保留一个有效目录' };
      if (dirs.length > MAX_DIRS) return { ok: false, error: '目录树「' + name + '」目录数量超过上限 ' + MAX_DIRS };
      var dup = structs.some(function (s) {
        return sameDirs(s, dirs);
      });
      if (dup) return { ok: false, error: '已有结构完全相同的目录树：' + name };
      structs.push(dirs);
    }
    var activeId = state.activeId;
    if (typeof activeId !== 'string' || !trees.some(function (x) { return x.id === activeId; })) {
      return { ok: false, error: '当前生效目录树不存在' };
    }
    return { ok: true, error: '' };
  }

  function validateTreeDraft(trees, draft, opts) {
    var list = listOf(trees);
    var exceptId = opts && opts.exceptId ? String(opts.exceptId) : '';
    var others = list.filter(function (t) {
      return t && t.id !== exceptId;
    });
    var isNew = !exceptId || !list.some(function (t) { return t && t.id === exceptId; });
    var nameErr = treeNameError(
      draft && draft.name,
      others.map(function (t) { return t.name; })
    );
    if (nameErr) return { ok: false, error: nameErr };
    var dirs = normDirs(draft && draft.dirs);
    if (!dirs.length) return { ok: false, error: '目录树至少要保留一个有效目录' };
    var dupStruct = others.some(function (t) {
      return sameTreeStructure(t.dirs, dirs);
    });
    if (dupStruct) return { ok: false, error: '已有结构完全相同的目录树' };
    if (isNew && list.length >= MAX_TREES) return { ok: false, error: '最多只能保留 ' + MAX_TREES + ' 棵目录树' };
    return { ok: true, error: '', value: { name: normalizeTreeName(draft && draft.name), dirs: dirs } };
  }

  function uniqueTreeId(trees, uid, exceptId) {
    var used = Object.create(null);
    listOf(trees).forEach(function (t) { if (t && t.id) used[t.id] = true; });
    if (exceptId) delete used[exceptId];
    if (typeof uid === 'function') {
      for (var n = 0; n < 100; n++) {
        var id = uid('tree');
        if (id && !used[id]) return String(id);
      }
    }
    var i = 1;
    while (used['tree' + i]) i++;
    return 'tree' + i;
  }

  function addTree(trees, draft, opts) {
    var o = opts || {};
    var list = listOf(trees);
    if (list.length >= MAX_TREES) return { ok: false, error: '最多只能保留 ' + MAX_TREES + ' 棵目录树' };
    var check = validateTreeDraft(list, draft, { exceptId: '' });
    if (!check.ok) return check;
    var id = o.id !== undefined ? String(o.id) : uniqueTreeId(list, o.uid);
    if (!id) return { ok: false, error: '目录树 ID 不合法' };
    if (list.some(function (t) { return t.id === id; })) return { ok: false, error: '目录树 ID 重复：' + id };
    var tree = { id: id, name: check.value.name, dirs: check.value.dirs };
    return {
      ok: true,
      tree: tree,
      trees: list.map(cloneTree).concat([tree]),
    };
  }

  function renameTree(trees, id, name) {
    var list = listOf(trees);
    var idx = -1;
    for (var i = 0; i < list.length; i++) if (list[i] && list[i].id === id) idx = i;
    if (idx === -1) return { ok: false, error: '目录树不存在' };
    var others = list.filter(function (_, i2) { return i2 !== idx; }).map(function (t) { return t.name; });
    var err = treeNameError(name, others);
    if (err) return { ok: false, error: err };
    var clean = normalizeTreeName(name);
    var out = list.map(function (t, i2) {
      var c = cloneTree(t);
      if (i2 === idx) c.name = clean;
      return c;
    });
    return { ok: true, error: '', name: clean, trees: out };
  }

  function canRemoveTree(st, id) {
    var s = stateOf(st);
    var list = Array.isArray(s.trees) ? s.trees : [];
    if (list.length <= 1) return { ok: false, error: '至少要保留一棵目录树' };
    if (!list.some(function (t) { return t && t.id === id; })) return { ok: false, error: '目录树不存在' };
    return { ok: true, error: '', isActive: s.activeId === id };
  }

  function removeTree(st, id) {
    var s = stateOf(st);
    var chk = canRemoveTree(s, id);
    if (!chk.ok) return chk;
    if (chk.isActive) return { ok: false, error: '当前生效的目录树不能删除，请先设为其它目录树生效' };
    var list = Array.isArray(s.trees) ? s.trees : [];
    return {
      ok: true,
      trees: list.filter(function (t) { return t && t.id !== id; }).map(cloneTree),
      activeId: s.activeId,
    };
  }

  function setActive(st, id) {
    var s = stateOf(st);
    var list = Array.isArray(s.trees) ? s.trees : [];
    if (!list.some(function (t) { return t && t.id === id; })) return { ok: false, error: '目录树不存在' };
    return { ok: true, error: '', trees: list.map(cloneTree), activeId: id };
  }

  // ---------------- 目录编辑 ----------------

  function depthOf(rel) {
    return rel ? String(rel).split('/').length : 0;
  }

  function leafOf(rel) {
    var parts = String(rel || '').split('/');
    return parts[parts.length - 1] || '';
  }

  function parentOf(rel) {
    var parts = String(rel || '').split('/');
    parts.pop();
    return parts.join('/');
  }

  function addSubdir(dirs, parentRel, leafName) {
    var list = normDirs(dirs);
    var parent = typeof parentRel === 'string' ? parentRel.trim().replace(/\/+$/, '') : '';
    var matched = '';
    if (parent) {
      for (var i = 0; i < list.length; i++) if (dirKey(list[i]) === dirKey(parent)) matched = list[i];
      if (!matched) return { ok: false, error: '父目录不存在：' + parent };
    }
    var raw = typeof leafName === 'string' ? leafName.trim() : '';
    if (!raw) return { ok: false, error: '请填写目录名称' };
    if (raw.indexOf('/') !== -1 || raw.indexOf('\\') !== -1) return { ok: false, error: '目录名不能包含斜杠' };
    var leaf = cleanOneDir(raw);
    if (!leaf || leaf.indexOf('/') !== -1) {
      return { ok: false, error: '目录名不合法（不能含 : * ? " < > |、不能以点或空格结尾，也不能是 Windows 保留名）' };
    }
    var candidate = matched ? matched + '/' + leaf : leaf;
    if (depthOf(candidate) > MAX_DEPTH) return { ok: false, error: '目录层级不能超过 ' + MAX_DEPTH + ' 层' };
    if (candidate.length > MAX_PATH_LEN) return { ok: false, error: '目录路径过长（最多 ' + MAX_PATH_LEN + ' 个字符）' };
    if (list.some(function (d) { return dirKey(d) === dirKey(candidate); })) {
      return { ok: false, error: '目录已存在：' + candidate };
    }
    if (list.length >= MAX_DIRS) return { ok: false, error: '目录数量已达上限 ' + MAX_DIRS + ' 个' };
    var next = normDirs(list.concat([candidate]));
    if (next.indexOf(candidate) === -1) return { ok: false, error: '目录数量已达上限 ' + MAX_DIRS + ' 个' };
    return { ok: true, error: '', dirs: next, path: candidate };
  }

  function renameDir(dirs, rel, newLeafName) {
    var list = normDirs(dirs);
    var oldRel = '';
    for (var i = 0; i < list.length; i++) if (dirKey(list[i]) === dirKey(rel)) oldRel = list[i];
    if (!oldRel) return { ok: false, error: '目录不存在：' + String(rel) };
    var raw = typeof newLeafName === 'string' ? newLeafName.trim() : '';
    if (!raw) return { ok: false, error: '请填写目录名称' };
    if (raw.indexOf('/') !== -1 || raw.indexOf('\\') !== -1) return { ok: false, error: '目录名不能包含斜杠' };
    var leaf = cleanOneDir(raw);
    if (!leaf || leaf.indexOf('/') !== -1) {
      return { ok: false, error: '目录名不合法（不能含 : * ? " < > |、不能以点或空格结尾，也不能是 Windows 保留名）' };
    }
    var parent = parentOf(oldRel);
    var newRel = parent ? parent + '/' + leaf : leaf;
    if (newRel === oldRel) return { ok: true, error: '', dirs: list, path: newRel, oldPath: oldRel };
    var oldKey = dirKey(oldRel);
    var newKey = dirKey(newRel);
    for (var k = 0; k < list.length; k++) {
      var dk = dirKey(list[k]);
      if (dk === oldKey || dk.indexOf(oldKey + '/') === 0) continue;
      if (dk === newKey) return { ok: false, error: '同级已存在同名目录：' + leaf };
    }
    var mapped = list.map(function (d) {
      var k = dirKey(d);
      if (k === oldKey) return newRel;
      if (k.indexOf(oldKey + '/') === 0) return newRel + d.slice(oldRel.length);
      return d;
    });
    for (var m = 0; m < mapped.length; m++) {
      if (cleanOneDir(mapped[m]) === null) return { ok: false, error: '重命名后的目录路径不合法或过长' };
    }
    var next = normDirs(mapped);
    if (next.length !== list.length) return { ok: false, error: '重命名后与已有目录冲突' };
    return { ok: true, error: '', dirs: next, path: newRel, oldPath: oldRel };
  }

  function removeDir(dirs, rel) {
    var list = normDirs(dirs);
    var target = '';
    for (var i = 0; i < list.length; i++) if (dirKey(list[i]) === dirKey(rel)) target = list[i];
    if (!target) return { ok: false, error: '目录不存在：' + String(rel) };
    var key = dirKey(target);
    var next = list.filter(function (d) {
      var k = dirKey(d);
      return !(k === key || k.indexOf(key + '/') === 0);
    });
    if (!next.length) return { ok: false, error: '目录树至少要保留一个有效目录' };
    return { ok: true, error: '', dirs: next, removed: list.length - next.length };
  }

  /**
   * 上传本地文件夹合并进草稿：校验棵数/树名/非空/结构重复后新增一棵。
   * 上传扫描结果来自主进程 wb-tree:pick-folder：{ok:true,name,dirs,stats,skipped}。
   */
  function mergeUploadedTree(trees, upload, opts) {
    var o = opts || {};
    var list = listOf(trees);
    if (list.length >= MAX_TREES) return { ok: false, error: '最多只能保留 ' + MAX_TREES + ' 棵目录树' };
    if (!upload || typeof upload !== 'object') return { ok: false, error: '上传结果无效' };
    if (upload.canceled) return { ok: false, canceled: true, error: '已取消上传' };
    if (upload.ok === false) return { ok: false, error: upload.error || '读取文件夹失败' };
    var dirs = normDirs(upload.dirs);
    if (!dirs.length) return { ok: false, error: '所选文件夹里没有可用子目录，无法创建目录树' };
    var name = normalizeTreeName(upload.name);
    if (!name) {
      return {
        ok: false,
        error: '目录树名称不合法（只能英文字母开头、字母数字，最多 20 个字符）：' + String(upload.name === undefined ? '' : upload.name),
      };
    }
    var check = validateTreeDraft(list, { name: name, dirs: dirs }, { exceptId: '' });
    if (!check.ok) return { ok: false, error: check.error };
    var id = o.id !== undefined ? String(o.id) : uniqueTreeId(list, o.uid);
    if (!id || list.some(function (t) { return t.id === id; })) return { ok: false, error: '目录树 ID 不合法' };
    var tree = { id: id, name: check.value.name, dirs: check.value.dirs };
    return { ok: true, error: '', tree: tree, trees: list.map(cloneTree).concat([tree]) };
  }

  var API = {
    MAX_TREES: MAX_TREES,
    MAX_DIRS: MAX_DIRS,
    MAX_DEPTH: MAX_DEPTH,
    MAX_PATH_LEN: MAX_PATH_LEN,
    TREE_NAME_MAX: TREE_NAME_MAX,
    TREE_NAME_RE: TREE_NAME_RE,
    cleanOneDir: cleanOneDir,
    normDirs: normDirs,
    dirKey: dirKey,
    normalizeTreeName: normalizeTreeName,
    suggestTreeName: suggestTreeName,
    treeNameError: treeNameError,
    sameDirs: sameDirs,
    sameTreeStructure: sameTreeStructure,
    normalizeState: normalizeState,
    cleanState: cleanState,
    defaultState: defaultState,
    activeTree: activeTree,
    activeDirs: activeDirs,
    validateState: validateState,
    validateTreeDraft: validateTreeDraft,
    addTree: addTree,
    renameTree: renameTree,
    canRemoveTree: canRemoveTree,
    removeTree: removeTree,
    setActive: setActive,
    depthOf: depthOf,
    leafOf: leafOf,
    parentOf: parentOf,
    addSubdir: addSubdir,
    renameDir: renameDir,
    removeDir: removeDir,
    mergeUploadedTree: mergeUploadedTree,
  };

  if (root) root.WBTreeModel = API;
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
})(typeof window !== 'undefined' ? window : null);
