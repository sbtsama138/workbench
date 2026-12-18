/**
 * 首页 · 生命周期日期工具（UMD，Node 可 require，渲染层挂 window.WBLifecycleDates）
 * ---------------------------------------------------------------
 * 从 lifecycle-model.js 拆出的纯日期帮助：本地 YYYY-MM-DD 字符串运算（不做 UTC 解析）。
 * 年份限 1970–2100，所有非法输入返回空串 / NaN / null，绝不产出非四位年份。
 * manifest.js 必须登记在 lifecycle-model.js 之前。
 */
(function (root, factory) {
  'use strict';
  var api = factory();
  if (root) root.WBLifecycleDates = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : null, function () {
  'use strict';
  var DAY_MS = 86400000;
  var MIN_YEAR = 1970;
  var MAX_YEAR = 2100;
  var MAX_SPAN_DAYS = 3660; // 单阶段 / 单交付物跨度上限（约 10 年），防止时间轴展开过长

  function pad2(n) {
    return (n < 10 ? '0' : '') + n;
  }
  /** 年份始终补足 4 位，避免小年份产出 '100-01-01' 这类坏字符串 */
  function pad4(n) {
    return ('000' + n).slice(-4);
  }
  /** 严格解析 YYYY-MM-DD；年份限 1970–2100，非法日历日期（如 2026-02-30）返回 null */
  function dateParts(s) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(typeof s === 'string' ? s : '');
    if (!m) return null;
    var y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
    if (y < MIN_YEAR || y > MAX_YEAR || mo < 1 || mo > 12 || d < 1 || d > 31) return null;
    var dt = new Date(y, mo - 1, d);
    if (dt.getFullYear() !== y || dt.getMonth() !== mo - 1 || dt.getDate() !== d) return null;
    return { y: y, m: mo, d: d };
  }
  function isValidDate(s) {
    return !!dateParts(s);
  }
  function formatDate(dt) {
    return pad4(dt.getFullYear()) + '-' + pad2(dt.getMonth() + 1) + '-' + pad2(dt.getDate());
  }
  /** 本地今天（或传入 Date）的 YYYY-MM-DD */
  function todayStr(now) {
    var d = now instanceof Date ? now : now !== undefined ? new Date(now) : new Date();
    if (isNaN(d.getTime())) d = new Date();
    return formatDate(d);
  }
  /** 把 YYYY-MM-DD 或 Date 规整成合法日期字符串，无效回落本地今天 */
  function anchorDate(today) {
    if (typeof today === 'string' && isValidDate(today)) return today;
    if (today instanceof Date && !isNaN(today.getTime())) return formatDate(today);
    return todayStr();
  }
  function addDays(ymd, n) {
    var p = dateParts(ymd);
    if (!p) return '';
    var dt = new Date(p.y, p.m - 1, p.d);
    dt.setDate(dt.getDate() + (Number(n) || 0));
    if (dt.getFullYear() < MIN_YEAR) return MIN_YEAR + '-01-01';
    if (dt.getFullYear() > MAX_YEAR) return MAX_YEAR + '-12-31';
    return formatDate(dt);
  }
  /** 相差天数（b - a），按日历日算，不受时区/夏令时影响 */
  function daysBetween(a, b) {
    var pa = dateParts(a), pb = dateParts(b);
    if (!pa || !pb) return NaN;
    return Math.round((Date.UTC(pb.y, pb.m - 1, pb.d) - Date.UTC(pa.y, pa.m - 1, pa.d)) / DAY_MS);
  }

  /** ISO 8601 周：周一为一周开始，含当年第一个周四的那一周为第 1 周；返回 { year, week }，非法日期返回 null */
  function isoWeek(ymd) {
    var p = dateParts(ymd);
    if (!p) return null;
    var t = Date.UTC(p.y, p.m - 1, p.d);
    var dow = (new Date(t).getUTCDay() + 6) % 7; // 周一=0 … 周日=6
    var thu = t + (3 - dow) * DAY_MS; // 该周周四
    var ty = new Date(thu).getUTCFullYear();
    var week = Math.floor((thu - Date.UTC(ty, 0, 1)) / (7 * DAY_MS)) + 1;
    return { year: ty, week: week };
  }

  return {
    DAY_MS: DAY_MS,
    MIN_YEAR: MIN_YEAR,
    MAX_YEAR: MAX_YEAR,
    MAX_SPAN_DAYS: MAX_SPAN_DAYS,
    pad2: pad2,
    pad4: pad4,
    dateParts: dateParts,
    isValidDate: isValidDate,
    formatDate: formatDate,
    todayStr: todayStr,
    anchorDate: anchorDate,
    addDays: addDays,
    daysBetween: daysBetween,
    isoWeek: isoWeek,
  };
});
