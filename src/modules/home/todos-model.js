/**
 * 首页 · 全局待办清单纯逻辑（UMD，Node 可 require，渲染层挂 window.WBLifecycleTodos）
 * ---------------------------------------------------------------
 * 顶层 data.todos = [{ id, text, done }]（全工作台共用，不随项目切换；不进 validateShape、不升 DATA_VERSION）。
 *   - text 去首尾空白后非空且最长 200 字；done 仅严格 true 为已完成；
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
      out.push({ id: id, text: text, done: t.done === true });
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
  /** 新增待办并置顶；空白不添加（返回规范化后的原列表） */
  function addTodo(list, text, id) {
    var arr = normalizeTodos(list);
    var t = cleanText(text);
    if (!t) return arr;
    return [{ id: uniqueId(arr, id), text: t, done: false }].concat(arr);
  }
  /** 切换完成状态；显式传布尔 done 时按传入值设置 */
  function toggleTodo(list, id, done) {
    var key = cleanId(id);
    return normalizeTodos(list).map(function (t) {
      if (t.id !== key) return t;
      return { id: t.id, text: t.text, done: typeof done === 'boolean' ? done : !t.done };
    });
  }
  /** 改名；空白不改（原样返回规范化列表） */
  function renameTodo(list, id, text) {
    var arr = normalizeTodos(list);
    var key = cleanId(id);
    var next = cleanText(text);
    if (!next) return arr;
    return arr.map(function (t) {
      return t.id === key ? { id: t.id, text: next, done: t.done } : t;
    });
  }
  function removeTodo(list, id) {
    var key = cleanId(id);
    return normalizeTodos(list).filter(function (t) {
      return t.id !== key;
    });
  }

  return { MAX_TEXT: MAX_TEXT, normalizeTodos: normalizeTodos, addTodo: addTodo, toggleTodo: toggleTodo, renameTodo: renameTodo, removeTodo: removeTodo };
});
