/**
 * 设置文件导入 · 目录树合并 / 3 选校验 / 预设按所选生效树校验（纯逻辑）
 * ---------------------------------------------------------------
 * 从 settings-file.js 拆出的导入合并部分，供其 re-export；Node 可 require。
 * 依赖：tree-model.js（normDirs/sameDirs/MAX_TREES/validateState）、preset-model.js。
 */
(function (root) {
  'use strict';

  var TM = root && root.WBTreeModel ? root.WBTreeModel : null;
  if (!TM && typeof require === 'function') TM = require('./tree-model.js');
  var NP = root && root.WBNewProjectPresetModel ? root.WBNewProjectPresetModel : null;
  if (!NP && typeof require === 'function') NP = require('./preset-model.js');

  function cleanRel(value) {
    return String(value === undefined || value === null ? '' : value)
      .trim()
      .replace(/\\/g, '/')
      .replace(/^\/+|\/+$/g, '');
  }

  function inDirs(list, p) {
    var key = NP.pathKey(p);
    for (var i = 0; i < list.length; i++) if (NP.pathKey(list[i]) === key) return true;
    return false;
  }

  function missingTags(preset, dirs) {
    var out = [];
    var list = dirs || [];
    var sections = preset && Array.isArray(preset.sections) ? preset.sections : [];
    sections.forEach(function (sec, si) {
      var tags = sec && Array.isArray(sec.tags) ? sec.tags : [];
      tags.forEach(function (t) {
        var p = t && typeof t.path === 'string' ? cleanRel(t.path) : '';
        if (p && !inDirs(list, p)) {
          out.push({
            section: sec && typeof sec.name === 'string' ? sec.name : '版块 ' + (si + 1),
            name: t && typeof t.name === 'string' ? t.name : '标签',
            path: p,
          });
        }
      });
    });
    return out;
  }

  function formatMissing(list) {
    return (list || [])
      .map(function (m) {
        return m.section + ' / ' + m.name + '（' + m.path + '）';
      })
      .join('；');
  }

  // ---------------- 目录树合并 ----------------

  function nextTreeId(candidates, uid, importedId) {
    var used = Object.create(null);
    candidates.forEach(function (c) {
      used[c.id] = true;
    });
    if (typeof uid === 'function') {
      for (var n = 0; n < 100; n++) {
        var id = uid('tree');
        if (id && !used[id]) return String(id);
      }
    }
    if (importedId && !used[importedId]) return importedId;
    var base = importedId || 'tree';
    var cand = base + '_2';
    var k = 2;
    while (used[cand]) {
      k++;
      cand = base + '_' + k;
    }
    return cand;
  }

  /**
   * 把导入的 standardTrees 合并进现有配置（不修改入参）。
   * @returns direct: {ok:true,needsSelection:false,trees,activeId,renames,added,candidates}
   *          need pick: {ok:false,needsSelection:true,candidates,defaultActive,importedActive,renames,added}
   *          reject: {ok:false,error}
   */
  function mergeImportedTrees(existing, imported, opts) {
    var o = opts || {};
    var existingTrees = existing && Array.isArray(existing.trees) ? existing.trees : [];
    var importedTrees = imported && Array.isArray(imported.trees) ? imported.trees : [];
    if (!importedTrees.length) return { ok: false, error: '导入文件没有目录树' };
    var candidates = existingTrees.map(function (t) {
      return {
        id: t.id,
        name: t.name,
        dirs: Array.isArray(t.dirs) ? t.dirs.slice() : [],
        source: 'existing',
        matchedImport: false,
        renamedFrom: '',
      };
    });
    var renames = [];
    var added = [];
    var importToCand = Object.create(null);

    for (var i = 0; i < importedTrees.length; i++) {
      var imp = importedTrees[i];
      var dirs = TM.normDirs(imp.dirs);
      var match = null;
      for (var c = 0; c < candidates.length; c++) {
        if (candidates[c].source === 'existing' && TM.sameDirs(candidates[c].dirs, dirs)) {
          match = candidates[c];
          break;
        }
      }
      if (match) {
        match.matchedImport = true;
        if (match.name.toLowerCase() !== String(imp.name).toLowerCase()) {
          var clashRename = candidates.some(function (x) {
            return x !== match && x.name.toLowerCase() === String(imp.name).toLowerCase();
          });
          if (clashRename) {
            return {
              ok: false,
              error: '导入的目录树「' + imp.name + '」与现有目录树重名（结构不同），无法套用该名称',
            };
          }
          renames.push({ id: match.id, from: match.name, to: imp.name });
          match.renamedFrom = match.name;
          match.name = imp.name;
        }
        importToCand[imp.id] = match.id;
      } else {
        var clashNew = candidates.some(function (x) {
          return x.name.toLowerCase() === String(imp.name).toLowerCase();
        });
        if (clashNew) {
          return {
            ok: false,
            error: '导入的目录树「' + imp.name + '」与现有目录树重名（结构不同），无法新增',
          };
        }
        var id = nextTreeId(candidates, o.uid, imp.id);
        var addedCand = {
          id: id,
          name: imp.name,
          dirs: dirs,
          source: 'imported',
          matchedImport: false,
          renamedFrom: '',
        };
        candidates.push(addedCand);
        importToCand[imp.id] = id;
        added.push({ id: id, name: imp.name });
      }
    }

    var activeImportId = imported && typeof imported.activeId === 'string' ? imported.activeId : '';
    var importedActive = importToCand[activeImportId];
    if (!importedActive) {
      var firstImport = importedTrees[0];
      importedActive = (firstImport && importToCand[firstImport.id]) || (candidates[0] && candidates[0].id) || '';
    }
    var cleanCandidates = candidates.map(function (c) {
      return {
        id: c.id,
        name: c.name,
        dirs: c.dirs.slice(),
        source: c.source,
        matchedImport: c.matchedImport,
        renamedFrom: c.renamedFrom,
      };
    });

    if (candidates.length <= TM.MAX_TREES) {
      return {
        ok: true,
        needsSelection: false,
        trees: cleanCandidates.map(function (c) {
          return { id: c.id, name: c.name, dirs: c.dirs.slice() };
        }),
        activeId: importedActive,
        importedActive: importedActive,
        renames: renames,
        added: added,
        candidates: cleanCandidates,
      };
    }
    return {
      ok: false,
      needsSelection: true,
      error: '',
      candidates: cleanCandidates,
      defaultActive: importedActive || cleanCandidates[0].id,
      importedActive: importedActive,
      renames: renames,
      added: added,
    };
  }

  /**
   * 校验「保留 3 棵」选择结果：恰好 3 棵且互不重复，生效树必须在保留的树中。
   * @returns {{ok:true,trees:Array,activeId:string}|{ok:false,error:string}}
   */
  function validateSelection(candidates, selectedIds, activeId) {
    var cands = Array.isArray(candidates) ? candidates : [];
    var picked = [];
    var raw = Array.isArray(selectedIds) ? selectedIds : [];
    for (var i = 0; i < raw.length; i++) {
      var id = raw[i];
      if (picked.indexOf(id) === -1) picked.push(id);
    }
    if (picked.length !== TM.MAX_TREES) {
      return { ok: false, error: '必须恰好保留 ' + TM.MAX_TREES + ' 棵目录树（当前已选 ' + picked.length + ' 棵）' };
    }
    var ordered = [];
    for (var c = 0; c < cands.length; c++) {
      if (picked.indexOf(cands[c].id) !== -1) ordered.push(cands[c]);
    }
    if (ordered.length !== picked.length) return { ok: false, error: '所选目录树不在候选列表中' };
    if (!activeId || picked.indexOf(activeId) === -1) {
      return { ok: false, error: '请选择 1 棵保留的目录树作为生效树' };
    }
    return {
      ok: true,
      error: '',
      trees: ordered.map(function (t) {
        return { id: t.id, name: t.name, dirs: t.dirs.slice() };
      }),
      activeId: activeId,
    };
  }

  /**
   * 按最终选定的目录树/生效树校验导入预设并产出最终 standardTrees。
   * 生效树缺少预设标签路径时返回 error + affected（阻止套用）。
   */
  function finalizeImport(imported, trees, activeId) {
    var list = Array.isArray(trees) ? trees : [];
    if (!list.length) return { ok: false, error: '请先选择要保留的目录树', affected: [] };
    var active = null;
    for (var i = 0; i < list.length; i++) if (list[i].id === activeId) active = list[i];
    if (!active) return { ok: false, error: '生效目录树不存在', affected: [] };
    var preset = imported && imported.newProjectPreset ? imported.newProjectPreset : { sections: [] };
    var dirs = TM.normDirs(active.dirs);
    var check = NP.validatePreset(preset, dirs);
    var missing = missingTags(preset, dirs);
    if (!check.ok) {
      if (missing.length) {
        return {
          ok: false,
          error: '所选生效目录树「' + active.name + '」缺少以下标签路径：' + formatMissing(missing) + '；请改选包含这些路径的目录树，或取消导入',
          affected: missing,
        };
      }
      var first = check.errors && check.errors[0];
      return {
        ok: false,
        error: '所选生效目录树无法匹配导入的新建项目预设：' + ((first && first.message) || '预设不合法'),
        affected: [],
      };
    }
    var st = TM.validateState({ trees: list, activeId: activeId });
    if (!st.ok) return { ok: false, error: st.error, affected: [] };
    return {
      ok: true,
      error: '',
      standardTrees: {
        trees: list.map(function (t) {
          return { id: t.id, name: t.name, dirs: TM.normDirs(t.dirs) };
        }),
        activeId: activeId,
      },
      affected: [],
    };
  }

  function buildImportSummary(imported, standardTrees, merge) {
    var s = imported || {};
    var st = standardTrees || { trees: [], activeId: '' };
    var active = null;
    st.trees.forEach(function (t) {
      if (t.id === st.activeId) active = t;
    });
    var preset = s.newProjectPreset || { sections: [] };
    return {
      appName: s.appName,
      scheme: s.appearance ? s.appearance.scheme : '',
      mode: s.appearance ? s.appearance.mode : '',
      motion: s.motion || 'normal',
      activeTreeName: active ? active.name : '',
      activeDirCount: active ? active.dirs.length : 0,
      treeNames: st.trees.map(function (t) { return t.name; }),
      sectionCount: Array.isArray(preset.sections) ? preset.sections.length : 0,
      tagCount: NP.countTags(preset),
      renames: (merge && merge.renames) || [],
      added: (merge && merge.added) || [],
    };
  }

  /** 套用导入设置：只改 settings 的 appName/appearance/standardTrees/newProjectPreset 四个键 */

  var API = {
    mergeImportedTrees: mergeImportedTrees,
    validateSelection: validateSelection,
    finalizeImport: finalizeImport,
    buildImportSummary: buildImportSummary,
  };

  if (root) root.WBSettingsTreeMerge = API;
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
})(typeof window !== 'undefined' ? window : null);
