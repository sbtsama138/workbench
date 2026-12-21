/**
 * 首页 · 自动进度与超期报警纯逻辑（UMD，Node 可 require，渲染层挂 window.WBLifecycleAlerts）
 * ---------------------------------------------------------------
 * 进度自动判定（持久化 status 只有 todo 未完成 / done 已完成）：
 *   - status === 'done' → done（绿色）；
 *   - 未完成且 today < start → todo（未开始，灰虚线）；
 *   - 未完成且 today >= start → doing（进行中，琥珀）；today > end 仍为 doing 并计入超期。
 * 超期：未完成且 today > end 的交付物 + 未完成且 today > date 的 pin；按超期天数倒序（同天数交付物在前、原顺序稳定）。
 * 只依赖 lifecycle-dates.js。
 */
(function (root, factory) {
  'use strict';
  var D = root && root.WBLifecycleDates ? root.WBLifecycleDates : null;
  if (!D && typeof module !== 'undefined' && module.exports) D = require('./lifecycle-dates.js');
  var api = factory(D);
  if (root) root.WBLifecycleAlerts = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : null, function (D) {
  'use strict';

  function progressOf(item, today) {
    if (!item) return 'todo';
    if (item.status === 'done') return 'done';
    var t = D.isValidDate(today) ? today : D.todayStr();
    if (D.isValidDate(item.start) && t >= item.start) return 'doing';
    return 'todo';
  }
  function sortAlerts(list) {
    return list.sort(function (a, b) {
      if (b.days !== a.days) return b.days - a.days;
      if (a.kind !== b.kind) return a.kind === 'item' ? -1 : 1;
      return a.order - b.order;
    });
  }
  function overdueItems(lc, today) {
    var t = D.isValidDate(today) ? today : D.todayStr();
    var items = lc && Array.isArray(lc.items) ? lc.items : [];
    var out = [];
    items.forEach(function (it, i) {
      if (!it || it.status === 'done' || !D.isValidDate(it.end)) return;
      var days = D.daysBetween(it.end, t);
      if (!(days > 0)) return;
      out.push({ kind: 'item', typeLabel: '交付物', id: String(it.id || ''), name: String(it.name || '未命名交付物'), date: it.end, days: days, order: i });
    });
    return sortAlerts(out);
  }
  function overduePins(lc, today) {
    var t = D.isValidDate(today) ? today : D.todayStr();
    var pins = lc && Array.isArray(lc.pins) ? lc.pins : [];
    var out = [];
    pins.forEach(function (p, i) {
      if (!p || p.done === true || !D.isValidDate(p.date)) return;
      var days = D.daysBetween(p.date, t);
      if (!(days > 0)) return;
      out.push({ kind: 'pin', typeLabel: '标记', id: '', name: String(p.name || '未命名标记'), date: p.date, days: days, order: i });
    });
    return sortAlerts(out);
  }
  /** 当前项目的全部超期项（交付物 + 标记），按超期天数倒序 */
  /**
   * 项目状态自动判定：今天超过最后阶段结束日且所有交付物都已勾完成 → done；
   * 其余（含过了结束日但还有未勾交付物）→ doing（未勾项继续进超期报警）。
   */
  function projectStatus(lc, today) {
    var stages = lc && Array.isArray(lc.stages) ? lc.stages : [];
    var lastEnd = '';
    stages.forEach(function (s) {
      if (s && D.isValidDate(s.end) && (!lastEnd || s.end > lastEnd)) lastEnd = s.end;
    });
    var t = D.isValidDate(today) ? today : D.todayStr();
    if (!lastEnd || !(t > lastEnd)) return 'doing';
    var items = lc && Array.isArray(lc.items) ? lc.items : [];
    for (var i = 0; i < items.length; i++) {
      if (!items[i] || items[i].status !== 'done') return 'doing';
    }
    return 'done';
  }
  function collectAlerts(lc, today) {
    var items = overdueItems(lc, today);
    var pins = overduePins(lc, today);
    pins.forEach(function (p) {
      p.order += 100000;
    });
    return sortAlerts(items.concat(pins)).map(function (a) {
      return { kind: a.kind, typeLabel: a.typeLabel, id: a.id, name: a.name, date: a.date, days: a.days };
    });
  }

  return { progressOf: progressOf, projectStatus: projectStatus, overdueItems: overdueItems, overduePins: overduePins, collectAlerts: collectAlerts };
});
