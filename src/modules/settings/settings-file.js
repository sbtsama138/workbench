/**
 * 设置文件导出 / 导入 · 渲染层纯逻辑
 * ---------------------------------------------------------------
 * 不依赖 DOM，可直接在 Node 下 require：
 *   const SF = require('./src/modules/settings/settings-file');
 * 同时挂到 window.WBSettingsFile 供设置页使用。
 *
 * 文件格式（kind/version 固定，未知字段忽略，已知字段严格校验不兜底）：
 *   { kind:'workbench-settings', version:2, exportedAt:ISO,
 *     settings:{ appName, appearance:{scheme:'a'|'b'|'c'|'d', mode:'light'|'dark'|'system'},
 *                standardTrees:{trees:[{id,name,dirs}],activeId},
 *                newProjectPreset:{sections:[...]} } }
 * 兼容导入旧版 version:1 文件（appearance={sidebarBg,sidebarFg}），按默认 A 浅色处理。
 * 不含项目数据 / 画布配色 / dockOrder / layout。
 *
 * 导入目录树合并规则：结构（清洗后排序、大小写不敏感）相同则复用现有树；
 * 同名保持原样，不同名把现有树改名（id 保留、不新增）；新结构按导入名新增
 * （id 走注入的 uid('tree')）；改名/新增与其他树重名整份拒绝；合并后超过 3 棵
 * 返回候选列表让用户恰好勾 3 棵并选 1 棵生效，再按所选生效树校验导入预设。
 */
(function (root) {
  'use strict';

  var TM = root && root.WBTreeModel ? root.WBTreeModel : null;
  if (!TM && typeof require === 'function') TM = require('./tree-model.js');
  var NP = root && root.WBNewProjectPresetModel ? root.WBNewProjectPresetModel : null;
  if (!NP && typeof require === 'function') NP = require('./preset-model.js');
  var MG = root && root.WBSettingsTreeMerge ? root.WBSettingsTreeMerge : null;
  if (!MG && typeof require === 'function') MG = require('./settings-tree-merge.js');

  var MAX_FILE_BYTES = 8 * 1024 * 1024;
  var APP_NAME_MAX = 20;
  var FILE_VERSION = 2;
  var HEX_RE = /^#[0-9a-fA-F]{6}$/;
  var SCHEME_RE = /^[abcd]$/;
  var MODE_VALUES = ['light', 'dark', 'system'];
  var MOTION_VALUES = ['off', 'slow', 'normal', 'fast'];
  var CTRL_RE = /[\u0000-\u001f\u007f]/;
  var SECTION_MAX = (NP && NP.SECTION_MAX) || 50;
  var TAG_MAX = (NP && NP.TAG_MAX) || 2000;

  function isPlainObject(v) {
    return !!v && typeof v === 'object' && !Array.isArray(v);
  }

  function utf8ByteLength(text) {
    if (typeof TextEncoder !== 'undefined') {
      try {
        return new TextEncoder().encode(text).length;
      } catch (_) {
        /* 继续走手算 */
      }
    }
    var n = 0;
    for (var i = 0; i < text.length; i++) {
      var c = text.charCodeAt(i);
      if (c < 0x80) n += 1;
      else if (c < 0x800) n += 2;
      else if (c >= 0xd800 && c <= 0xdbff) {
        n += 4;
        i++;
      } else n += 3;
    }
    return n;
  }

  function cleanRel(value) {
    return String(value === undefined || value === null ? '' : value)
      .trim()
      .replace(/\\/g, '/')
      .replace(/^\/+|\/+$/g, '');
  }

  function cloneTree(t) {
    return {
      id: t.id,
      name: t.name,
      dirs: Array.isArray(t.dirs) ? t.dirs.slice() : [],
    };
  }

  function cloneTreeState(st) {
    return {
      trees: (st && Array.isArray(st.trees) ? st.trees : []).map(cloneTree),
      activeId: st && typeof st.activeId === 'string' ? st.activeId : '',
    };
  }

  function fail(msg) {
    return { ok: false, error: msg };
  }

  // ---------------- 导出 ----------------

  function serializeSettings(settings, opts) {
    var s = settings || {};
    var appr = isPlainObject(s.appearance) ? s.appearance : {};
    var st = cloneTreeState(s.standardTrees);
    var now = opts && opts.now !== undefined ? new Date(opts.now) : new Date();
    var exportedAt = opts && typeof opts.exportedAt === 'string' ? opts.exportedAt : now.toISOString();
    var out = {
      kind: 'workbench-settings',
      version: FILE_VERSION,
      exportedAt: exportedAt,
      settings: {
        appName: s.appName,
        appearance: {
          scheme: appr.scheme,
          mode: appr.mode,
        },
        motion: MOTION_VALUES.indexOf(s.motion) !== -1 ? s.motion : 'normal',
        standardTrees: {
          trees: st.trees.map(function (t) {
            return { id: t.id, name: t.name, dirs: t.dirs.slice() };
          }),
          activeId: st.activeId,
        },
        newProjectPreset: NP.clonePreset(s.newProjectPreset || { sections: [] }),
      },
    };
    return JSON.stringify(out, null, 2);
  }

  // ---------------- 严格校验 ----------------

  function validateAppName(v) {
    if (typeof v !== 'string') return '工作台名称（appName）必须是字符串';
    if (CTRL_RE.test(v)) return '工作台名称（appName）不能包含控制字符';
    if (v !== v.trim()) return '工作台名称（appName）首尾不能有空白';
    if (!v) return '工作台名称（appName）不能为空';
    if (Array.from(v).length > APP_NAME_MAX) return '工作台名称（appName）不能超过 ' + APP_NAME_MAX + ' 个字符';
    return '';
  }

  /** 新版外观（version 2）：scheme ∈ a/b/c/d、mode ∈ light/dark/system，严格校验 */
  function validateAppearance(v) {
    if (!isPlainObject(v)) return { error: '外观配置（appearance）必须是对象' };
    if (typeof v.scheme !== 'string' || !SCHEME_RE.test(v.scheme)) {
      return { error: '配色方案（appearance.scheme）不合法，仅支持 a / b / c / d' };
    }
    if (typeof v.mode !== 'string' || MODE_VALUES.indexOf(v.mode) === -1) {
      return { error: '明暗模式（appearance.mode）不合法，仅支持 light / dark / system' };
    }
    return { error: '', value: { scheme: v.scheme, mode: v.mode } };
  }

  /** 动效速度：可缺省（旧设置文件按 normal 处理），出现时必须是 off/slow/normal/fast */
  function validateMotion(v) {
    if (v === undefined) return { error: '', value: 'normal' };
    if (typeof v !== 'string' || MOTION_VALUES.indexOf(v) === -1) {
      return { error: '动效速度（motion）不合法，仅支持 off / slow / normal / fast' };
    }
    return { error: '', value: v };
  }

  /** 旧版外观（version 1）：保留旧的 #RRGGBB 校验，合法即按默认 A 浅色 */
  function validateLegacyAppearance(v) {
    if (!isPlainObject(v)) return { error: '配色配置（appearance）必须是对象' };
    if (typeof v.sidebarBg !== 'string' || !HEX_RE.test(v.sidebarBg)) {
      return { error: '导航栏背景色（appearance.sidebarBg）不合法，需为 #RRGGBB' };
    }
    if (typeof v.sidebarFg !== 'string' || !HEX_RE.test(v.sidebarFg)) {
      return { error: '导航栏文字色（appearance.sidebarFg）不合法，需为 #RRGGBB' };
    }
    return { error: '', value: { scheme: 'a', mode: 'light' } };
  }

  function validateStandardTrees(st) {
    if (!isPlainObject(st)) return { error: '标准目录树配置（standardTrees）必须是对象', value: null };
    if (!Array.isArray(st.trees)) return { error: '标准目录树配置的 trees 必须是数组', value: null };
    if (st.trees.length < 1) return { error: '标准目录树至少需要 1 棵', value: null };
    if (st.trees.length > TM.MAX_TREES) return { error: '标准目录树最多只能有 ' + TM.MAX_TREES + ' 棵', value: null };
    var ids = Object.create(null);
    var names = Object.create(null);
    var trees = [];
    var structs = [];
    for (var i = 0; i < st.trees.length; i++) {
      var t = st.trees[i];
      var label = '第 ' + (i + 1) + ' 棵目录树';
      if (!isPlainObject(t)) return { error: label + '必须是对象', value: null };
      if (typeof t.id !== 'string' || !t.id || t.id !== t.id.trim() || t.id.length > 64 || CTRL_RE.test(t.id)) {
        return { error: label + '的 ID 不合法', value: null };
      }
      if (ids[t.id]) return { error: '目录树 ID 重复：' + t.id, value: null };
      ids[t.id] = true;
      if (typeof t.name !== 'string') return { error: label + '缺少名称（name）', value: null };
      var nameErr = TM.treeNameError(t.name, []);
      if (nameErr) return { error: label + '名称不合法：' + nameErr, value: null };
      if (TM.normalizeTreeName(t.name) !== t.name) return { error: label + '名称不合法：首尾不能有空白', value: null };
      if (names[t.name.toLowerCase()]) return { error: '目录树名称重复：' + t.name + '（不区分大小写）', value: null };
      names[t.name.toLowerCase()] = true;
      if (!Array.isArray(t.dirs)) return { error: label + '（' + t.name + '）的目录列表（dirs）必须是数组', value: null };
      if (!t.dirs.length) return { error: label + '（' + t.name + '）至少要有一个目录', value: null };
      if (t.dirs.length > TM.MAX_DIRS) return { error: label + '（' + t.name + '）目录数量超过上限 ' + TM.MAX_DIRS, value: null };
      for (var j = 0; j < t.dirs.length; j++) {
        var d = t.dirs[j];
        if (typeof d !== 'string' || TM.cleanOneDir(d) !== d) {
          return { error: label + '（' + t.name + '）包含非法目录：' + String(d), value: null };
        }
      }
      var dirs = TM.normDirs(t.dirs);
      if (!dirs.length) return { error: label + '（' + t.name + '）至少要有一个有效目录', value: null };
      if (dirs.length > TM.MAX_DIRS) return { error: label + '（' + t.name + '）目录数量超过上限 ' + TM.MAX_DIRS, value: null };
      for (var k = 0; k < structs.length; k++) {
        if (TM.sameDirs(structs[k], dirs)) {
          return { error: label + '（' + t.name + '）与第 ' + (k + 1) + ' 棵目录树结构完全相同', value: null };
        }
      }
      structs.push(dirs);
      trees.push({ id: t.id, name: t.name, dirs: dirs });
    }
    if (typeof st.activeId !== 'string' || !ids[st.activeId]) {
      return { error: '生效目录树（activeId）无效，必须指向文件内某棵目录树的 id', value: null };
    }
    return { error: '', value: { trees: trees, activeId: st.activeId } };
  }

  function inDirList(list, p) {
    var key = NP.pathKey(p);
    for (var i = 0; i < list.length; i++) if (NP.pathKey(list[i]) === key) return true;
    return false;
  }

  function missingPresetTags(preset, dirs) {
    var out = [];
    var list = dirs || [];
    var sections = preset && Array.isArray(preset.sections) ? preset.sections : [];
    sections.forEach(function (sec, si) {
      var tags = sec && Array.isArray(sec.tags) ? sec.tags : [];
      tags.forEach(function (t) {
        var p = t && typeof t.path === 'string' ? cleanRel(t.path) : '';
        if (p && !inDirList(list, p)) {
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

  function formatMissingTags(missing) {
    return (missing || [])
      .map(function (m) {
        return m.section + ' / ' + m.name + '（' + m.path + '）';
      })
      .join('；');
  }

  function validatePresetStrict(preset, dirs) {
    if (!isPlainObject(preset)) return { error: '新建项目预设（newProjectPreset）必须是对象', value: null };
    if (!Array.isArray(preset.sections)) return { error: '新建项目预设的 sections 必须是数组', value: null };
    if (preset.sections.length > SECTION_MAX) {
      return { error: '新建项目预设的版块数量不能超过 ' + SECTION_MAX + ' 个', value: null };
    }
    var totalTags = 0;
    for (var i = 0; i < preset.sections.length; i++) {
      var sec = preset.sections[i];
      if (!isPlainObject(sec)) return { error: '第 ' + (i + 1) + ' 个版块必须是对象', value: null };
      if (typeof sec.name !== 'string' || !sec.name.trim() || sec.name !== sec.name.trim()) {
        return { error: '第 ' + (i + 1) + ' 个版块名称（name）不合法', value: null };
      }
      if (typeof sec.dateFolder !== 'boolean') {
        return { error: '第 ' + (i + 1) + ' 个版块的 dateFolder 必须是布尔值', value: null };
      }
      if (!Array.isArray(sec.tags)) return { error: '第 ' + (i + 1) + ' 个版块的 tags 必须是数组', value: null };
      for (var j = 0; j < sec.tags.length; j++) {
        totalTags++;
        if (totalTags > TAG_MAX) return { error: '新建项目预设的标签总数不能超过 ' + TAG_MAX + ' 个', value: null };
        var t = sec.tags[j];
        var tl = '版块「' + sec.name + '」第 ' + (j + 1) + ' 个标签';
        if (!isPlainObject(t)) return { error: tl + '必须是对象', value: null };
        if (typeof t.name !== 'string' || !t.name.trim() || t.name !== t.name.trim()) {
          return { error: tl + '的名称（name）不合法', value: null };
        }
        if (typeof t.index !== 'string' || !t.index.trim() || t.index !== t.index.trim()) {
          return { error: tl + '的索引名称（index）不合法', value: null };
        }
        if (
          typeof t.path !== 'string' ||
          !t.path ||
          t.path !== t.path.trim() ||
          t.path.indexOf('\\') !== -1 ||
          t.path.charAt(0) === '/' ||
          /\/$/.test(t.path) ||
          CTRL_RE.test(t.path)
        ) {
          return { error: tl + '的路径（path）必须是规范的相对路径', value: null };
        }
      }
    }
    var check = NP.validatePreset(preset, dirs);
    if (!check.ok) {
      var missing = missingPresetTags(preset, dirs);
      if (missing.length) {
        return {
          error: '新建项目预设的标签路径不在生效目录树中：' + formatMissingTags(missing),
          value: null,
          affected: missing,
        };
      }
      var first = check.errors && check.errors[0];
      var msg = first ? first.message : '预设不合法';
      return { error: '新建项目预设不合法：' + msg, value: null };
    }
    var canonical = {
      sections: preset.sections.map(function (sec) {
        return {
          name: sec.name,
          dateFolder: sec.dateFolder,
          tags: sec.tags.map(function (t) {
            return { name: t.name, index: t.index, path: t.path };
          }),
        };
      }),
    };
    return { error: '', value: canonical };
  }

  /**
   * 解析并严格校验设置文件文本。任一已知字段不合法整份拒绝。
   * @returns {{ok:true,settings:Object,exportedAt:string}|{ok:false,error:string}}
   */
  function parseSettingsFile(text) {
    if (typeof text !== 'string') return fail('设置文件内容必须是文本');
    if (!text) return fail('设置文件为空');
    if (utf8ByteLength(text) > MAX_FILE_BYTES) return fail('设置文件过大（超过 8MB）');
    var body = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
    if (!body.trim()) return fail('设置文件为空');
    var obj;
    try {
      obj = JSON.parse(body);
    } catch (e) {
      return fail('设置文件不是有效的 JSON：' + ((e && e.message) || '解析失败'));
    }
    if (!isPlainObject(obj)) return fail('设置文件根节点必须是对象');
    if (obj.kind !== 'workbench-settings') return fail('这不是工作台设置文件（kind 必须为 workbench-settings）');
    if (obj.version !== 1 && obj.version !== 2) {
      return fail('不支持的设置文件版本（仅支持 version: 1 或 2）');
    }
    var legacy = obj.version === 1;
    if (typeof obj.exportedAt !== 'string' || !obj.exportedAt.trim() || isNaN(Date.parse(obj.exportedAt))) {
      return fail('导出时间（exportedAt）缺失或不是有效的 ISO 时间');
    }
    if (!isPlainObject(obj.settings)) return fail('设置文件缺少 settings 对象');
    var s = obj.settings;
    var nameErr = validateAppName(s.appName);
    if (nameErr) return fail(nameErr);
    var appr = legacy ? validateLegacyAppearance(s.appearance) : validateAppearance(s.appearance);
    if (appr.error) return fail(appr.error);
    var motionRes = legacy ? { error: '', value: 'normal' } : validateMotion(s.motion);
    if (motionRes.error) return fail(motionRes.error);
    var treesRes = validateStandardTrees(s.standardTrees);
    if (treesRes.error) return fail(treesRes.error);
    var active = null;
    var trees = treesRes.value.trees;
    for (var i = 0; i < trees.length; i++) if (trees[i].id === treesRes.value.activeId) active = trees[i];
    var presetRes = validatePresetStrict(s.newProjectPreset, active ? active.dirs : []);
    if (presetRes.error) return fail(presetRes.error);
    return {
      ok: true,
      exportedAt: obj.exportedAt,
      settings: {
        appName: s.appName,
        appearance: appr.value,
        motion: motionRes.value,
        standardTrees: treesRes.value,
        newProjectPreset: presetRes.value,
      },
    };
  }

  function applySettingsToData(data, settings) {
    if (!data || typeof data !== 'object') throw new Error('数据对象无效');
    if (!data.settings || typeof data.settings !== 'object') data.settings = {};
    var s = settings || {};
    data.settings.appName = s.appName;
    data.settings.appearance = {
      scheme: s.appearance.scheme,
      mode: s.appearance.mode,
    };
    data.settings.motion = MOTION_VALUES.indexOf(s.motion) !== -1 ? s.motion : 'normal';
    data.settings.standardTrees = {
      trees: (s.standardTrees && s.standardTrees.trees ? s.standardTrees.trees : []).map(cloneTree),
      activeId: s.standardTrees ? s.standardTrees.activeId : '',
    };
    data.settings.newProjectPreset = NP.clonePreset(s.newProjectPreset || { sections: [] });
    return data;
  }

  var API = {
    FILE_VERSION: FILE_VERSION,
    MAX_FILE_BYTES: MAX_FILE_BYTES,
    utf8ByteLength: utf8ByteLength,
    serializeSettings: serializeSettings,
    parseSettingsFile: parseSettingsFile,
    missingPresetTags: missingPresetTags,
    formatMissingTags: formatMissingTags,
    mergeImportedTrees: MG.mergeImportedTrees,
    validateSelection: MG.validateSelection,
    finalizeImport: MG.finalizeImport,
    buildImportSummary: MG.buildImportSummary,
    applySettingsToData: applySettingsToData,
    validateStandardTrees: validateStandardTrees,
  };

  if (root) root.WBSettingsFile = API;
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
})(typeof window !== 'undefined' ? window : null);
