/**
 * 首页 / 日历 · 完成时间与改期记录纯逻辑（UMD，Node 可 require，挂 window.WBLifecycleRecord）
 * ---------------------------------------------------------------
 * 只放「完成情况判定 + 改期历史规范化 + 本地日期换算」，不碰 DOM / storage。
 * 完成：doneAt 为 ISO 时间戳（精确到分钟展示）；计划日期 <= 完成日期算按时（当天算按时），
 *       否则超期 N 天 = 完成日期 - 计划日期。未完成且 today > 计划日期 → 已超期 N 天。
 * 改期：pin = [{ at, from, to }]；item = [{ at, fromStart, fromEnd, toStart, toEnd }]；按时间正序追加，最多 200 条。
 * 旧数据没有这些字段时保持原对象（不补空键），保证既有规范化幂等。
 */
(function (root, factory) {
  'use strict';
  var D = root && root.WBLifecycleDates ? root.WBLifecycleDates : null;
  if (!D && typeof module !== 'undefined' && module.exports) D = require('./lifecycle-dates.js');
  var api = factory(D);
  if (root) root.WBLifecycleRecord = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : null, function (D) {
  'use strict';
  var MAX_RESCHEDULES = 200;

  function pad2(n) {
    return String(n).padStart(2, '0');
  }
  function nowIso() {
    return new Date().toISOString();
  }
  function isValidStamp(v) {
    if (typeof v !== 'string' || !v.trim()) return false;
    return !isNaN(new Date(v).getTime());
  }
  /** ISO 时间戳 → 本地 { date:'YYYY-MM-DD', time:'HH:mm', label:'YYYY-MM-DD HH:mm' }；非法返回 null */
  function localParts(stamp) {
    if (!isValidStamp(stamp)) return null;
    var d = new Date(stamp);
    if (isNaN(d.getTime())) return null;
    var date = d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
    var time = pad2(d.getHours()) + ':' + pad2(d.getMinutes());
    return { date: date, time: time, label: date + ' ' + time };
  }
  function localDateOf(stamp) {
    var p = localParts(stamp);
    return p ? p.date : '';
  }
  function formatDateTime(stamp) {
    var p = localParts(stamp);
    return p ? p.label : '';
  }
  function isValidDate(v) {
    return D && D.isValidDate(v);
  }

  /**
   * 交付物 / 标记完成情况（展示用，不写回数据）
   * @returns {{state:'done'|'overdue'|'doing'|'todo', onTime?:boolean, days:number, doneDate:string, label:string, short:string}}
   */
  function completionOf(plannedDate, done, doneAt, today) {
    if (done === true) {
      var p = localParts(doneAt);
      if (p && isValidDate(plannedDate)) {
        var diff = D.daysBetween(plannedDate, p.date);
        var late = diff > 0 ? diff : 0;
        return {
          state: 'done',
          onTime: late === 0,
          days: late,
          doneDate: p.date,
          label: late === 0 ? '按时完成' : '超期 ' + late + ' 天完成',
          short: late === 0 ? '按时' : '超期' + late + '天',
        };
      }
      return { state: 'done', onTime: null, days: 0, doneDate: p ? p.date : '', label: '已完成', short: '已完成' };
    }
    if (isValidDate(plannedDate)) {
      var t = isValidDate(today) ? today : D.todayStr();
      var over = D.daysBetween(plannedDate, t);
      if (over > 0) return { state: 'overdue', days: over, doneDate: '', label: '已超期 ' + over + ' 天', short: '超期' + over + '天' };
      if (t >= plannedDate) return { state: 'doing', days: 0, doneDate: '', label: '进行中', short: '进行中' };
    }
    return { state: 'todo', days: 0, doneDate: '', label: '未开始', short: '未开始' };
  }

  function cleanPinRecord(raw) {
    if (!raw || typeof raw !== 'object') return null;
    if (!isValidStamp(raw.at) || !isValidDate(raw.from) || !isValidDate(raw.to)) return null;
    if (raw.from === raw.to) return null;
    return { at: raw.at, from: raw.from, to: raw.to };
  }
  function cleanItemRecord(raw) {
    if (!raw || typeof raw !== 'object') return null;
    if (!isValidStamp(raw.at)) return null;
    if (!isValidDate(raw.fromStart) || !isValidDate(raw.fromEnd) || !isValidDate(raw.toStart) || !isValidDate(raw.toEnd)) return null;
    if (raw.fromStart === raw.toStart && raw.fromEnd === raw.toEnd) return null;
    if (raw.toEnd < raw.toStart) return null;
    return { at: raw.at, fromStart: raw.fromStart, fromEnd: raw.fromEnd, toStart: raw.toStart, toEnd: raw.toEnd };
  }
  /** 改期历史规范化：kind='pin'|'item'；非法项丢弃；按 at 升序（稳定）；最多 200 条；空 → [] */
  function normalizeReschedules(raw, kind) {
    var clean = kind === 'item' ? cleanItemRecord : cleanPinRecord;
    var list = [];
    (Array.isArray(raw) ? raw : []).forEach(function (r) {
      var c = clean(r);
      if (c) list.push(c);
    });
    list.sort(function (a, b) {
      return a.at < b.at ? -1 : a.at > b.at ? 1 : 0;
    });
    if (list.length > MAX_RESCHEDULES) list = list.slice(list.length - MAX_RESCHEDULES);
    return list;
  }
  function pinRecord(now, from, to) {
    return cleanPinRecord({ at: now, from: from, to: to });
  }
  function itemRecord(now, fromStart, fromEnd, toStart, toEnd) {
    return cleanItemRecord({ at: now, fromStart: fromStart, fromEnd: fromEnd, toStart: toStart, toEnd: toEnd });
  }
  function appendReschedule(list, entry, kind) {
    var arr = Array.isArray(list) ? list.slice() : [];
    if (entry) arr.push(entry);
    return normalizeReschedules(arr, kind);
  }
  /** 改期记录展示文案：pin → '2026-12-24 10:00 记录：计划 12-20 → 12-23' */
  function describeRecord(rec, kind) {
    var p = localParts(rec && rec.at);
    if (!p || !rec) return '';
    if (kind === 'item') {
      return p.label + ' 记录：计划 ' + rec.fromStart + '~' + rec.fromEnd + ' → ' + rec.toStart + '~' + rec.toEnd;
    }
    return p.label + ' 记录：计划 ' + rec.from + ' → ' + rec.to;
  }

  return {
    MAX_RESCHEDULES: MAX_RESCHEDULES,
    nowIso: nowIso,
    isValidStamp: isValidStamp,
    localParts: localParts,
    localDateOf: localDateOf,
    formatDateTime: formatDateTime,
    completionOf: completionOf,
    normalizeReschedules: normalizeReschedules,
    pinRecord: pinRecord,
    itemRecord: itemRecord,
    appendReschedule: appendReschedule,
    describeRecord: describeRecord,
  };
});
