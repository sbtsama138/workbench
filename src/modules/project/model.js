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

  /** 版块配置：将来加第四个版块只需在这里加一行 */
  var SECTIONS = [
    { id: 'parts', name: '零件管理' },
    { id: 'env', name: '环境件管理' },
    { id: 'delivery', name: '交付物管理' },
  ];

  /** 索引名称：只允许英文、数字、下划线、短横线 */
  var INDEX_NAME_RE = /^[A-Za-z0-9_-]+$/;

  /** md 一级标题：'# 文件名 2026-12-09 18:30' */
  var ENTRY_RE = /^#\s+(.*\S)\s+(\d{4}-\d{2}-\d{2})\s+(\d{2}:\d{2})\s*$/;
  /** 没有时间戳的一级标题也认，归入「未标注日期」 */
  var HEADING_RE = /^#\s+(\S.*)$/;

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

  /** 解析一行 md：命中一级标题返回条目，否则 null */
  function parseEntryLine(line) {
    var raw = String(line === undefined || line === null ? '' : line).trim();
    if (!raw) return null;
    if (raw.indexOf('##') === 0) return null;
    if (raw.charAt(0) !== '#') return null;

    var m = raw.match(ENTRY_RE);
    if (m) {
      return { date: m[2], time: m[3], title: m[1].trim(), raw: raw };
    }
    var h = raw.match(HEADING_RE);
    if (h) {
      return { date: '', time: '', title: h[1].trim(), raw: raw };
    }
    return null;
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

  function sectionById(id) {
    for (var i = 0; i < SECTIONS.length; i++) {
      if (SECTIONS[i].id === id) return SECTIONS[i];
    }
    return SECTIONS[0];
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

  /**
   * 版块顺序：与悬浮按钮同一套口径（过滤非法 + 缺项按默认顺序补在后面）。
   * 传空 / 旧数据缺这个字段时，得到的就是 SECTIONS 的声明顺序。
   */
  function normalizeSectionOrder(order) {
    return normalizeDockOrder(
      order,
      SECTIONS.map(function (s) {
        return s.id;
      })
    );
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
    normalizeDockOrder: normalizeDockOrder,
    normalizeSectionOrder: normalizeSectionOrder,
  };

  if (root) root.WBProjectModel = API;
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
})(typeof window !== 'undefined' ? window : null);
