/**
 * 项目管理 · 纯逻辑层
 * ---------------------------------------------------------------
 * 不依赖 DOM，可直接在 Node 下 require 做自检：
 *   const M = require('./src/modules/project/model');
 * 同时挂到 window.WBProjectModel 供渲染层使用。
 *
 * 只放「数据怎么算」，不放任何界面与文件 IO。
 */
(function (root) {
  'use strict';

  /**
   * 内置版块（老项目没有 project.sections 时用的就是这份）。
   * dateFolder 决定拖文件时是否落到 `标签路径\YYYYMMDD\`：
   * 环境件一直按日期归档，零件与交付物不归档。
   */
  var SECTIONS = [
    { id: 'parts', name: '零件管理', dateFolder: false },
    { id: 'env', name: '环境件管理', dateFolder: true },
    { id: 'delivery', name: '交付物管理', dateFolder: false },
  ];

  /**
   * 版块名称上限（不建磁盘目录，所以只卡长度与重名）。
   * 10 字：版块名会进索引 md 的 `# 标题` 与看板列头，过长会在窄列里折行、也让
   * 「曾经删除的同名版块」这类比对更容易撞名；索引里更长的旧名导入时一律截断。
   */
  var SECTION_NAME_MAX = 10;

  /** 索引名称：只允许英文、数字、下划线、短横线 */
  var INDEX_NAME_RE = /^[A-Za-z0-9_-]+$/;

  /**
   * md 归档条目：`# 文件名 2026-12-09 18:30` 或 `## 文件名 2026-12-09 18:30`。
   * 一级标题现在是标签名，新记录都写成二级；两种都认以兼容旧文件。
   */
  var ENTRY_RE = /^#{1,2}\s+(.+?)\s+(\d{4}-\d{2}-\d{2})\s+(\d{2}:\d{2})\s*$/;

  function pad2(n) {
    return String(n).padStart(2, '0');
  }

  function toDate(value) {
    if (value instanceof Date) return isNaN(value.getTime()) ? new Date() : value;
    var d = value === undefined || value === null ? new Date() : new Date(value);
    return isNaN(d.getTime()) ? new Date() : d;
  }

  /** 本地时间到分钟：'2026-12-09 18:30' */
  function formatStamp(date) {
    var d = toDate(date);
    return (
      d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) + ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes())
    );
  }

  /** 时间戳 → 'YYYY-MM-DD HH:mm'；空值返回 '' */
  function formatDateTime(ts) {
    if (!ts) return '';
    var d = new Date(ts);
    if (isNaN(d.getTime())) return '';
    return formatStamp(d);
  }

  function mdFileName(index) {
    return String(index || '').trim() + '.md';
  }

  /**
   * 按日期归档的文件夹名：'20260908'（本机日历，不用 UTC）。
   * 与 lib/project-fs.js 的 DATE_FOLDER_RE 同口径，两边必须一致。
   */
  function dateFolderName(date) {
    var d = toDate(date);
    return String(d.getFullYear()) + pad2(d.getMonth() + 1) + pad2(d.getDate());
  }

  /** Windows 优先用反斜杠，保证与主进程拼出的路径一致 */
  function joinPath(dir, name) {
    var base = String(dir || '');
    var child = String(name || '');
    if (!base) return child;
    var sep = base.indexOf('\\') >= 0 ? '\\' : '/';
    if (base.charAt(base.length - 1) === '\\' || base.charAt(base.length - 1) === '/') base = base.slice(0, -1);
    return base + sep + child;
  }

  /** 路径末段：'D:\\a\\b\\01_2D\\' → '01_2D' */
  function lastSegment(path) {
    var parts = String(path || '')
      .split(/[\\/]+/)
      .filter(Boolean);
    return parts.length ? parts[parts.length - 1] : String(path || '');
  }

  /**
   * 路径归一化比较键：全模块唯一的路径判重口径（台账去重、清理结算都用它）。
   * 规则：转字符串 → 去首尾空白 → 去尾部斜杠/反斜杠 → 反斜杠统一成斜杠 → 统一小写。
   * 本应用只跑在 Windows（不区分大小写），`D:\A\b` 与 `d:/a/b/` 视为同一目录。
   */
  function pathKey(p) {
    var s = String(p === undefined || p === null ? '' : p).trim();
    s = s.replace(/[\\/]+$/, '');
    s = s.replace(/\\/g, '/');
    return s.toLowerCase();
  }

  /** 台账项比较键：'<pathKey>|<索引名>'，与 cleanup 的勾选键同源 */
  function orphanKey(o) {
    var item = o || {};
    var index = item.index === undefined || item.index === null ? '' : item.index;
    return pathKey(item.path) + '|' + String(index);
  }

  /**
   * 标签表单校验：三项必填，索引名走正则。
   * @returns {{ok:boolean, errors:Object, value:{name:string,index:string,path:string}}}
   */
  function validateTagInput(input) {
    var src = input || {};
    var name = String(src.name === undefined || src.name === null ? '' : src.name).trim();
    var index = String(src.index === undefined || src.index === null ? '' : src.index).trim();
    var path = String(src.path === undefined || src.path === null ? '' : src.path).trim();
    var errors = {};

    if (!name) errors.name = '请填写标签名称';
    else if (name.length > 40) errors.name = '标签名称不要超过 40 个字';

    if (!index) errors.index = '请填写索引名称';
    else if (!INDEX_NAME_RE.test(index)) errors.index = '只能使用英文、数字、下划线、短横线';

    if (!path) errors.path = '请选择目标路径';

    return {
      ok: Object.keys(errors).length === 0,
      errors: errors,
      value: { name: name, index: index, path: path },
    };
  }

  /** 解析一行 md：只有带时间戳的 # / ## 行算归档条目，其余（含标签名标题）一律 null */
  function parseEntryLine(line) {
    var raw = String(line === undefined || line === null ? '' : line).trim();
    if (!raw) return null;
    var m = raw.match(ENTRY_RE);
    if (!m) return null;
    return { date: m[2], time: m[3], title: m[1].trim(), raw: raw };
  }

  /** 整份 md 文本 → 条目数组（按文件顺序） */
  function parseHistory(text) {
    var lines = String(text === undefined || text === null ? '' : text).split(/\r?\n/);
    var out = [];
    for (var i = 0; i < lines.length; i++) {
      var entry = parseEntryLine(lines[i]);
      if (entry) out.push(entry);
    }
    return out;
  }

  /** 按日期聚合：[{date, count, items}]，日期新的在前，「未标注日期」排最后 */
  function groupByDate(entries) {
    var list = Array.isArray(entries) ? entries : [];
    var map = {};
    var order = [];
    list.forEach(function (e) {
      var key = (e && e.date) || '';
      if (!map[key]) {
        map[key] = { date: key, count: 0, items: [] };
        order.push(key);
      }
      map[key].count++;
      map[key].items.push(e);
    });
    var groups = order.map(function (k) {
      return map[k];
    });
    groups.sort(function (a, b) {
      if (!a.date) return 1;
      if (!b.date) return -1;
      return a.date < b.date ? 1 : a.date > b.date ? -1 : 0;
    });
    return groups;
  }

  function isConflictReason(reason) {
    var r = String(reason || '').toLowerCase();
    return r === 'exists' || r === 'eexist' || r === 'eeexist' || r.indexOf('exist') !== -1 || String(reason || '').indexOf('同名') !== -1;
  }

  /**
   * 拆分 moveFiles 的 skipped 结果：同名冲突 vs 其它跳过（占用、无权限等）。
   * @param {Array<{path:string, reason:string}>|{skipped:Array}} report
   * @returns {{conflicts:Array, skipped:Array, conflictCount:number}}
   */
  function resolveNameConflict(report) {
    var list = Array.isArray(report) ? report : (report && report.skipped) || [];
    var conflicts = [];
    var skipped = [];
    list.forEach(function (item) {
      var path = item && item.path ? String(item.path) : '';
      var reason = (item && item.reason) || '';
      var entry = { path: path, name: lastSegment(path), reason: reason };
      if (isConflictReason(reason)) conflicts.push(entry);
      else skipped.push(entry);
    });
    return { conflicts: conflicts, skipped: skipped, conflictCount: conflicts.length };
  }

  /** 旧数据可能缺字段：读的时候一律按缺省值兜底 */
  function normalizeProject(project) {
    var p = project || {};
    return {
      id: p.id || '',
      name: p.name || '',
      rootPath: typeof p.rootPath === 'string' ? p.rootPath : '',
      tags: Array.isArray(p.tags)
        ? p.tags.filter(function (t) {
            return t && typeof t === 'object';
          })
        : [],
      // 版块表也带进副本：设置面板 / 改名都拿这份副本解析版块，
      // 掉了 sections 就只剩内置三版块（自定义的看不见、内置的删不掉）。
      // 这里只做「数组 + 对象」这层，id/name 的清洗仍交给 listSections。
      sections: Array.isArray(p.sections)
        ? p.sections.filter(function (s) {
            return s && typeof s === 'object';
          })
        : [],
      orphanIndexes: Array.isArray(p.orphanIndexes)
        ? p.orphanIndexes.filter(function (o) {
            return o && typeof o === 'object';
          })
        : [],
    };
  }

  /** 主进程错误码 → 给用户看的中文短语（只在这里翻，别把错误码甩给用户） */
  var CLEANUP_ERROR_TEXT = {
    'invalid-index': '索引名非法，已跳过',
    'outside-dir': '文件不在该目录下，已跳过',
    'not-a-file': '目标不是 .md 文件，已跳过',
  };

  function cleanupErrorText(code) {
    var key = String(code === undefined || code === null ? '' : code);
    return CLEANUP_ERROR_TEXT[key] || '未能移入回收站';
  }

  /**
   * 清理失效索引的结算：按勾选筛目标，再按每项执行结果算出剩余台账。
   * 不碰 DOM / window / bridge，可直接在 Node 下断言。
   *
   * @param {Array<{path:string, index:string, removedAt:number}>} orphans 台账项
   * @param {Array<string>} selectedKeys 本次勾选的键（orphanKey(项)）
   * @param {Array<{key:string, ok:boolean, missing:boolean, error:string}>} outcomes 每项执行结果
   * @returns {{remaining:Array, removedCount:number, failed:Array, statusText:string}}
   *   remaining 只留未勾选 + 失败的项；failed 每条 {key, orphan, errorText}
   */
  function summarize(orphans, selectedKeys, outcomes) {
    var list = Array.isArray(orphans) ? orphans : [];
    var keys = Array.isArray(selectedKeys) ? selectedKeys : [];

    var chosen = {};
    keys.forEach(function (k) {
      chosen[String(k)] = true;
    });

    var byKey = {};
    (Array.isArray(outcomes) ? outcomes : []).forEach(function (r) {
      if (!r) return;
      byKey[String(r.key)] = r;
    });

    var remaining = [];
    var failed = [];
    var removedCount = 0;

    list.forEach(function (o) {
      var key = orphanKey(o);
      if (!chosen[key]) {
        remaining.push(o);
        return;
      }
      var res = byKey[key];
      // missing（文件本就不在）按成功处理，台账里该条也该清掉
      if (res && (res.ok || res.missing)) {
        removedCount++;
        return;
      }
      remaining.push(o);
      failed.push({ key: key, orphan: o, errorText: cleanupErrorText(res && res.error) });
    });

    var statusText;
    if (!keys.length) statusText = '没有勾选任何条目';
    else if (failed.length) statusText = '已清理 ' + removedCount + ' 项，' + failed.length + ' 项未处理（见下）';
    else statusText = '已清理 ' + removedCount + ' 项';

    return { remaining: remaining, removedCount: removedCount, failed: failed, statusText: statusText };
  }

  /** 内置三版块的一份拷贝：调用方改返回值也不会污染 SECTIONS */
  function builtinSections() {
    return SECTIONS.map(function (s) {
      return { id: s.id, name: s.name, dateFolder: !!s.dateFolder };
    });
  }

  /** 单版块的类型兜底：只卡 id / name 两项，结构可用的项一律保留（丢了标签就看不见） */
  function cleanSection(raw) {
    if (!raw || typeof raw !== 'object') return null;
    var id = typeof raw.id === 'string' ? raw.id.trim() : '';
    var name = typeof raw.name === 'string' ? raw.name.trim() : '';
    if (!id || !name) return null;
    return { id: id, name: name, dateFolder: !!raw.dateFolder };
  }

  /**
   * 当前项目的版块表（完整列表，含内置项）：project.sections 缺失 / 不是数组 /
   * 一项都不可用时等同内置三版块；按 id 去重保留第一个。
   */
  function listSections(project) {
    var raw = (project || {}).sections;
    if (!Array.isArray(raw) || !raw.length) return builtinSections();
    var out = [];
    var seen = {};
    raw.forEach(function (item) {
      var sec = cleanSection(item);
      if (!sec || seen[sec.id]) return;
      seen[sec.id] = true;
      out.push(sec);
    });
    return out.length ? out : builtinSections();
  }

  /** 版块 id 列表：id 数组与版块对象数组都接受（口径统一在这里） */
  function sectionIds(list) {
    var arr = Array.isArray(list) && list.length ? list : builtinSections();
    return arr
      .map(function (s) {
        return typeof s === 'string' ? s : (s && s.id) || '';
      })
      .filter(Boolean);
  }

  /** list 可省略：缺省走内置三版块（老调用方语义不变） */
  function sectionById(id, list) {
    var arr = Array.isArray(list) && list.length ? list : SECTIONS;
    for (var i = 0; i < arr.length; i++) {
      if (arr[i] && arr[i].id === id) return arr[i];
    }
    return arr[0];
  }

  /** 版块要不要按日期存放：是则返回 'YYYYMMDD'，否则 '' */
  function dateFolderForSection(id, list, date) {
    var sec = sectionById(id, list);
    return sec && sec.dateFolder ? dateFolderName(date) : '';
  }

  /** 版块表单校验：trim 后非空、≤10 字、不与现有版块重名；不卡 Windows 非法字符（不建目录） */
  function validateSectionInput(input, existingNames) {
    var src = input || {};
    var raw = src.name === undefined || src.name === null ? '' : src.name;
    var name = String(raw).trim();
    var names = Array.isArray(existingNames) ? existingNames : [];
    var errors = {};

    if (!name) errors.name = '请填写版块名称';
    else if (name.length > SECTION_NAME_MAX) errors.name = '版块名称不要超过 ' + SECTION_NAME_MAX + ' 个字';
    else if (
      names.some(function (n) {
        return String(n).trim() === name;
      })
    )
      errors.name = '本项目已有同名版块，请换一个名字';

    return { ok: Object.keys(errors).length === 0, errors: errors, value: { name: name } };
  }

  /** 移除版块的准入：不能一个不勾，也不能把版块删空 */
  function canRemoveSections(list, ids) {
    var arr = Array.isArray(list) ? list : [];
    var chosen = Array.isArray(ids) ? ids : [];
    if (!chosen.length) return { ok: false, reason: '请先勾选要移除的版块' };
    var remain = arr.filter(function (s) {
      return chosen.indexOf(s.id) === -1;
    });
    if (!remain.length) return { ok: false, reason: '至少要保留一个版块' };
    return { ok: true, reason: '' };
  }

  /** 悬浮按钮顺序：过滤非法项，缺少的默认项按原顺序补在后面 */
  function normalizeDockOrder(order, ids) {
    var allowed = Array.isArray(ids) ? ids.slice() : [];
    var seen = {};
    var out = [];
    (Array.isArray(order) ? order : []).forEach(function (id) {
      if (allowed.indexOf(id) === -1 || seen[id]) return;
      seen[id] = true;
      out.push(id);
    });
    allowed.forEach(function (id) {
      if (!seen[id]) out.push(id);
    });
    return out;
  }

  /** 版块顺序：与悬浮按钮同一口径；ids 可省略（缺省仍按内置三版块，老调用方语义不变） */
  function normalizeSectionOrder(order, ids) {
    return normalizeDockOrder(order, sectionIds(ids));
  }

  /** 项目级顺序优先，缺字段才回退旧全局 settings.project.sectionOrder；按当前项目版块集合归一 */
  function sectionOrderOf(project, legacyOrder) {
    var p = project || {};
    var list = listSections(p);
    var src = Array.isArray(p.sectionOrder) ? p.sectionOrder : legacyOrder;
    return normalizeSectionOrder(src, list);
  }

  /** 显隐同理：项目字段优先，缺字段回退全局；只留当前项目有效的 id */
  function hiddenSectionsOf(project, legacyHidden) {
    var p = project || {};
    var ids = sectionIds(listSections(p));
    var src = Array.isArray(p.hiddenSections) ? p.hiddenSections : legacyHidden;
    var out = [];
    (Array.isArray(src) ? src : []).forEach(function (id) {
      if (ids.indexOf(id) === -1 || out.indexOf(id) !== -1) return;
      out.push(id);
    });
    return out;
  }

  /**
   * 从草稿里删掉一个项目（只动工作台数据，不碰磁盘）。
   * 当前项目被删时下沉到剩余第一个；删空时把 activeProjectId 置为空串——
   * 空数组必须配空 id，否则 lib/store.js 的 validateShape 会判整份数据损坏。
   * 找不到就抛错：storage.update 只认抛错，返回 {ok:false} 会被当成写盘成功。
   */
  function removeProject(draft, id) {
    var list = Array.isArray(draft.projects) ? draft.projects : [];
    var index = -1;
    for (var i = 0; i < list.length; i++) {
      if (list[i] && list[i].id === id) {
        index = i;
        break;
      }
    }
    if (index === -1) throw new Error('项目不存在');
    var removed = list[index];
    list.splice(index, 1);
    if (draft.activeProjectId === id) {
      draft.activeProjectId = list.length ? list[0].id : '';
    }
    return { name: removed && typeof removed.name === 'string' ? removed.name : '', rootPath: (removed && removed.rootPath) || '' };
  }

  var API = {
    SECTIONS: SECTIONS,
    SECTION_NAME_MAX: SECTION_NAME_MAX,
    INDEX_NAME_RE: INDEX_NAME_RE,
    formatStamp: formatStamp,
    formatDateTime: formatDateTime,
    mdFileName: mdFileName,
    dateFolderName: dateFolderName,
    joinPath: joinPath,
    lastSegment: lastSegment,
    pathKey: pathKey,
    orphanKey: orphanKey,
    cleanupErrorText: cleanupErrorText,
    validateTagInput: validateTagInput,
    parseEntryLine: parseEntryLine,
    parseHistory: parseHistory,
    groupByDate: groupByDate,
    resolveNameConflict: resolveNameConflict,
    normalizeProject: normalizeProject,
    removeProject: removeProject,
    summarize: summarize,
    sectionById: sectionById,
    listSections: listSections,
    dateFolderForSection: dateFolderForSection,
    validateSectionInput: validateSectionInput,
    canRemoveSections: canRemoveSections,
    normalizeDockOrder: normalizeDockOrder,
    normalizeSectionOrder: normalizeSectionOrder,
    sectionOrderOf: sectionOrderOf,
    hiddenSectionsOf: hiddenSectionsOf,
  };

  if (root) root.WBProjectModel = API;
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
})(typeof window !== 'undefined' ? window : null);
