/**
 * 首页 · 主机厂列表纯逻辑（UMD，Node 可 require，渲染层挂 window.WBHomeCustomers）
 * ---------------------------------------------------------------
 * 顶层 data.customers = ['北汽', ...]：显式主机厂顺序列表（含 0 项目空组）。
 *   - 名称 trim、最长 20 字；空串与保留分组「未分组」不入列表；
 *   - 不区分大小写去重（保留首次出现的写法与顺序）；
 *   - 与项目中自由填写的 customer 兼容：导航分组时显式列表在前，项目里的新名称随后。
 * lib/store.js 直接 require 本模块做迁移补齐；manifest.js 登记在 project-nav-model.js 之前。
 */
(function (root, factory) {
  'use strict';
  var api = factory();
  if (root) root.WBHomeCustomers = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : null, function () {
  'use strict';
  var MAX_NAME = 20;
  var UNGROUPED = '未分组';

  function rawName(v) {
    return v === undefined || v === null ? '' : String(v).trim();
  }
  function keyOf(v) {
    return rawName(v).toLowerCase();
  }
  /** 规范化列表：丢弃非法/空/未分组/重复（大小写不敏感），截断超长名称并保持顺序 */
  function normalizeCustomers(raw) {
    var seen = {};
    var out = [];
    (Array.isArray(raw) ? raw : []).forEach(function (v) {
      if (typeof v !== 'string') return;
      var name = v.trim();
      if (name.length > MAX_NAME) name = name.slice(0, MAX_NAME);
      if (!name || name === UNGROUPED) return;
      var k = name.toLowerCase();
      if (seen[k]) return;
      seen[k] = true;
      out.push(name);
    });
    return out;
  }
  function hasCustomer(list, name) {
    var k = keyOf(name);
    if (!k) return false;
    return normalizeCustomers(list).some(function (x) { return x.toLowerCase() === k; });
  }
  /** 新增校验：非空 / 非保留分组 / ≤20 字 / 不区分大小写查重；成功返回 { ok:true, list, name } */
  function addCustomer(list, raw) {
    var base = normalizeCustomers(list);
    var name = rawName(raw);
    if (!name) return { ok: false, list: base, error: '请输入主机厂名称' };
    if (name === UNGROUPED) return { ok: false, list: base, error: '「未分组」为系统保留分组，不能作为主机厂名称' };
    if (name.length > MAX_NAME) return { ok: false, list: base, error: '主机厂名称不能超过 ' + MAX_NAME + ' 个字' };
    if (base.some(function (x) { return x.toLowerCase() === name.toLowerCase(); })) {
      return { ok: false, list: base, error: '主机厂「' + name + '」已存在' };
    }
    return { ok: true, name: name, list: base.concat([name]) };
  }
  /** 移除（不区分大小写；保留其顺序与其他项） */
  function removeCustomer(list, raw) {
    var k = keyOf(raw);
    return normalizeCustomers(list).filter(function (x) { return !k || x.toLowerCase() !== k; });
  }

  return {
    MAX_NAME: MAX_NAME,
    UNGROUPED: UNGROUPED,
    normalizeCustomers: normalizeCustomers,
    hasCustomer: hasCustomer,
    addCustomer: addCustomer,
    removeCustomer: removeCustomer,
  };
});
