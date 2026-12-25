/**
 * 左侧功能导航栏排序 · 纯逻辑（UMD，Node 可测）
 * ---------------------------------------------------------------
 * 排序只影响左侧导航显示顺序：
 *  - 数据源是 settings.navOrder（模块 id 数组），不进 validateShape、不升数据版本；
 *  - 过滤未知项 / 重复项；缺失的模块（含以后新增的）按默认（模块注册）顺序补在末尾；
 *  - 不改模块加载/挂载顺序，也不改启动时默认进入的首页。
 */
(function (root) {
  'use strict';

  /** 按已保存顺序整理模块 id；永远返回包含全部默认 id 的新数组（不修改入参） */
  function arrange(defaultIds, saved) {
    var base = Array.isArray(defaultIds) ? defaultIds.filter(isId) : [];
    var known = Object.create(null);
    base.forEach(function (id) {
      known[id] = true;
    });
    var out = [];
    var seen = Object.create(null);
    (Array.isArray(saved) ? saved : []).forEach(function (id) {
      if (typeof id !== 'string') return;
      if (!known[id] || seen[id]) return;
      seen[id] = true;
      out.push(id);
    });
    base.forEach(function (id) {
      if (!seen[id]) {
        seen[id] = true;
        out.push(id);
      }
    });
    return out;
  }

  function isId(v) {
    return typeof v === 'string' && v.length > 0;
  }

  /** 把 from 位置的项移到 to 位置（返回新数组；越界/原位返回原顺序副本） */
  function move(ids, from, to) {
    var arr = Array.isArray(ids) ? ids.slice() : [];
    var n = arr.length;
    if (!Number.isInteger(from) || !Number.isInteger(to)) return arr;
    if (from < 0 || from >= n || to < 0 || to >= n || from === to) return arr;
    var item = arr.splice(from, 1)[0];
    arr.splice(to, 0, item);
    return arr;
  }

  function indexOf(ids, id) {
    return Array.isArray(ids) ? ids.indexOf(id) : -1;
  }

  function moveUp(ids, id) {
    var i = indexOf(ids, id);
    return i <= 0 ? (Array.isArray(ids) ? ids.slice() : []) : move(ids, i, i - 1);
  }

  function moveDown(ids, id) {
    var i = indexOf(ids, id);
    return i < 0 || i >= ids.length - 1 ? (Array.isArray(ids) ? ids.slice() : []) : move(ids, i, i + 1);
  }

  /** 恢复默认：按模块注册顺序 */
  function reset(defaultIds) {
    return Array.isArray(defaultIds) ? defaultIds.slice() : [];
  }

  function sameOrder(a, b) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    for (var i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
    return true;
  }

  var API = {
    arrange: arrange,
    move: move,
    moveUp: moveUp,
    moveDown: moveDown,
    reset: reset,
    sameOrder: sameOrder,
  };

  if (root) root.WBNavOrder = API;
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
})(typeof window !== 'undefined' ? window : null);
