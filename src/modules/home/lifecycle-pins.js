/**
 * 首页 · 日期标记（pin）纯逻辑（UMD，Node 可 require，渲染层挂 window.WBLifecyclePins）
 * ---------------------------------------------------------------
 * project.lifecycle.pins = [{ date, name, done }]（每个日期最多一个 pin）：
 *   - date 必须为合法 YYYY-MM-DD（1970–2100），name 去空白后非空且最长 40 字，否则丢弃；
 *   - done 仅严格 true 视为已完成，其余一律 false；
 *   - 重复日期保留第一个，输出按 date 升序；所有写操作返回新数组，不改传入数组。
 * 只依赖 lifecycle-dates.js；manifest.js 登记在 lifecycle-model.js 之前。
 */
(function (root, factory) {
  'use strict';
  var D = root && root.WBLifecycleDates ? root.WBLifecycleDates : null;
  if (!D && typeof module !== 'undefined' && module.exports) D = require('./lifecycle-dates.js');
  var R = root && root.WBLifecycleRecord ? root.WBLifecycleRecord : null;
  if (!R && typeof module !== 'undefined' && module.exports) R = require('./lifecycle-record.js');
  var api = factory(D, R);
  if (root) root.WBLifecyclePins = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : null, function (D, R) {
  'use strict';
  var MAX_NAME = 40;

  function cleanName(v) {
    var s = v === undefined || v === null ? '' : String(v).trim();
    return s.length > MAX_NAME ? s.slice(0, MAX_NAME) : s;
  }
  function cleanPin(raw) {
    if (!raw || typeof raw !== 'object') return null;
    if (!D.isValidDate(raw.date)) return null;
    var name = cleanName(raw.name);
    if (!name) return null;
    var out = { date: raw.date, name: name, done: raw.done === true };
    if (out.done && R && R.isValidStamp(raw.doneAt)) out.doneAt = raw.doneAt;
    if (R) {
      var hist = R.normalizeReschedules(raw.reschedules, 'pin');
      if (hist.length) out.reschedules = hist;
    }
    return out;
  }
  function byDate(a, b) {
    return a.date < b.date ? -1 : a.date > b.date ? 1 : 0;
  }
  /** 规范化：丢弃非法日期/空名、重复日期保留第一个、done 仅 true 为真、按日期升序 */
  function normalizePins(list) {
    var seen = {};
    var out = [];
    (Array.isArray(list) ? list : []).forEach(function (p) {
      var c = cleanPin(p);
      if (!c || seen[c.date]) return;
      seen[c.date] = true;
      out.push(c);
    });
    out.sort(byDate);
    return out;
  }
  function findPin(list, date) {
    var arr = Array.isArray(list) ? list : [];
    for (var i = 0; i < arr.length; i++) if (arr[i] && arr[i].date === date) return arr[i];
    return null;
  }
  /** 新增或按日期覆盖（同名日期绝不产生第二个）；非法输入返回规范化后的原列表 */
  function upsertPin(list, pin) {
    var arr = normalizePins(list);
    var c = cleanPin(pin);
    if (!c) return arr;
    var found = false;
    arr = arr.map(function (p) {
      if (p.date !== c.date) return p;
      found = true;
      return c;
    });
    if (!found) arr.push(c);
    return normalizePins(arr);
  }
  /** 切换完成：now 为 ISO 时刻（省略则保留原 doneAt，旧测试无 now 不新增键）；取消完成清掉 doneAt */
  function setPinDone(list, date, done, now) {
    return normalizePins(list).map(function (p) {
      if (p.date !== date) return p;
      var on = done === true;
      var out = { date: p.date, name: p.name, done: on };
      if (on) {
        var at = R && R.isValidStamp(now) ? now : p.doneAt || '';
        if (at) out.doneAt = at;
      }
      if (p.reschedules && p.reschedules.length) out.reschedules = p.reschedules.slice();
      return out;
    });
  }
  /** 改期：移除旧日期并写入新日期（新日期已有 pin 时返回原列表，不覆盖；同步保留 doneAt / 改期历史） */
  function movePin(list, fromDate, toDate, record) {
    var arr = normalizePins(list);
    if (!D.isValidDate(fromDate) || !D.isValidDate(toDate)) return arr;
    var src = findPin(arr, fromDate);
    if (!src) return arr;
    if (fromDate === toDate) return arr;
    if (findPin(arr, toDate)) return arr;
    var moved = { date: toDate, name: src.name, done: src.done === true };
    if (src.done && src.doneAt) moved.doneAt = src.doneAt;
    var hist = R ? R.normalizeReschedules(src.reschedules, 'pin') : [];
    if (record && R) hist = R.appendReschedule(hist, record, 'pin');
    if (hist.length) moved.reschedules = hist;
    return normalizePins(arr.map(function (p) { return p.date === fromDate ? moved : p; }));
  }
  function removePin(list, date) {
    return normalizePins(list).filter(function (p) {
      return p.date !== date;
    });
  }

  return { MAX_NAME: MAX_NAME, normalizePins: normalizePins, findPin: findPin, upsertPin: upsertPin, setPinDone: setPinDone, movePin: movePin, removePin: removePin };
});
