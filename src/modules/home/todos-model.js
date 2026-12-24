/**
 * 首页 · 全局待办清单纯逻辑（UMD，Node 可 require，渲染层挂 window.WBLifecycleTodos）
 * ---------------------------------------------------------------
 * 顶层 data.todos = [{ id, text, done }]（全工作台共用，不随项目切换；不进 validateShape、不升 DATA_VERSION）。
 *   - text 去首尾空白后非空且最长 200 字；done 仅严格 true 为已完成；
 *   - 可选 createdAt（创建 ISO 时刻）/ doneAt（完成 ISO 时刻；未完成时丢弃）；旧数据缺省不补键；
 *   - 勾选完成当天留在待办面板「已完成」，doneAt 的本地日期早于今天 → 次日归档（面板隐藏、进日历）；
 *   - id 缺失或重复时补稳定 id（td_序号），保证规范化幂等；
 *   - 所有写操作返回新数组、不改传入数组；addTodo 新增置顶（未完成列表顶部）。
 * lib/store.js 直接 require 本模块做迁移补齐；manifest.js 登记在 home/module.js 之前。
 */
(function (root, factory) {
  'use strict';
  var api = factory();
  if (root) root.WBLifecycleTodos = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : null, function () {
  'use strict';
  var MAX_TEXT = 200;

  function stamp(v) {
    if (typeof v !== 'string' || !v.trim()) return '';
    return isNaN(new Date(v).getTime()) ? '' : v;
  }
  function pad2(n) { return String(n).padStart(2, '0'); }
  /** 本地日期 YYYY-MM-DD */
  function localDate(value) {
    var d = value instanceof Date ? value : new Date(value);
    if (isNaN(d.getTime())) return '';
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }
  function cleanText(v) {
    var s = v === undefined || v === null ? '' : String(v).trim();
    return s.length > MAX_TEXT ? s.slice(0, MAX_TEXT) : s;
  }
  function cleanId(v) {
    return v === undefined || v === null ? '' : String(v).trim();
  }
  function normalizeTodos(raw) {
    var seen = {};
    var out = [];
    (Array.isArray(raw) ? raw : []).forEach(function (t, i) {
      if (!t || typeof t !== 'object') return;
      var text = cleanText(t.text);
      if (!text) return;
      var id = cleanId(t.id);
      if (!id || seen[id]) id = 'td_' + (i + 1);
      while (seen[id]) id = id + '_';
      seen[id] = true;
      var done = t.done === true;
      var item = { id: id, text: text, done: done };
      var created = stamp(t.createdAt);
      if (created) item.createdAt = created;
      if (done) {
        var doneAt = stamp(t.doneAt);
        if (doneAt) item.doneAt = doneAt;
      }
      out.push(item);
    });
    return out;
  }
  function uniqueId(list, wanted) {
    var id = cleanId(wanted);
    if (id && !list.some(function (t) { return t.id === id; })) return id;
    var n = list.length + 1;
    id = 'td_' + n;
    while (list.some(function (t) { return t.id === id; })) {
      n++;
      id = 'td_' + n;
    }
    return id;
  }
  /** 新增待办并置顶；空白不添加（返回规范化后的原列表）；now 为 ISO 时刻（省略不记 createdAt） */
  function addTodo(list, text, id, now) {
    var arr = normalizeTodos(list);
    var t = cleanText(text);
    if (!t) return arr;
    var item = { id: uniqueId(arr, id), text: t, done: false };
    var at = stamp(now);
    if (at) item.createdAt = at;
    return [item].concat(arr);
  }
  /** 切换完成状态；显式传布尔 done 时按传入值设置；now 为完成 ISO 时刻（省略保留原 doneAt，旧测试不增键） */
  function toggleTodo(list, id, done, now) {
    var key = cleanId(id);
    return normalizeTodos(list).map(function (t) {
      if (t.id !== key) return t;
      var nextDone = typeof done === 'boolean' ? done : !t.done;
      var out = { id: t.id, text: t.text, done: nextDone };
      if (t.createdAt) out.createdAt = t.createdAt;
      if (nextDone) {
        var at = stamp(now) || (t.done ? t.doneAt || '' : '');
        if (at) out.doneAt = at;
      }
      return out;
    });
  }
  /** 已完成且完成日期早于今天 → 次日归档（待办面板隐藏，日历仍可见） */
  function isArchived(todo, today) {
    if (!todo || todo.done !== true || !stamp(todo.doneAt)) return false;
    var day = localDate(todo.doneAt);
    return !!day && !!today && day < today;
  }
  function visibleTodos(list, today) {
    return normalizeTodos(list).filter(function (t) { return !isArchived(t, today); });
  }
  /** 改名；空白不改（原样返回规范化列表） */
  function renameTodo(list, id, text) {
    var arr = normalizeTodos(list);
    var key = cleanId(id);
    var next = cleanText(text);
    if (!next) return arr;
    return arr.map(function (t) {
      if (t.id !== key) return t;
      return Object.assign({}, t, { text: next });
    });
  }
  function removeTodo(list, id) {
    var key = cleanId(id);
    return normalizeTodos(list).filter(function (t) {
      return t.id !== key;
    });
  }

  return {
    MAX_TEXT: MAX_TEXT, normalizeTodos: normalizeTodos, addTodo: addTodo, toggleTodo: toggleTodo, renameTodo: renameTodo, removeTodo: removeTodo,
    isArchived: isArchived, visibleTodos: visibleTodos, localDate: localDate,
  };
});
