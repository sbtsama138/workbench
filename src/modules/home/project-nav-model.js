/**
 * 首页 · 左侧项目导航栏纯逻辑（UMD，Node 可 require，渲染层挂 window.WBHomeProjectNavModel）
 * ---------------------------------------------------------------
 * 只算数据、不碰 DOM：
 *   - 项目状态自动判定：今天超过最后阶段结束日且交付物全部勾完 → done（已完成），否则 doing（进行中；未完成项照常超期报警）
 *   - 主机厂：project.customer（清洗去空白，空值归「未分组」）
 *   - 卡片摘要：当前阶段、距最后阶段结束的剩余/超期天数、交付物完成数（来自 lifecycle）
 *   - 分组 / 筛选计数 / 搜索筛选（搜索同时匹配主机厂名与项目名）
 * 旧数据里的 project.status 手动手动字段不再读取（迁移时兜底清掉 archived）。
 */
(function (root, factory) {
  'use strict';
  var LM = root && root.WBLifecycleModel ? root.WBLifecycleModel : null;
  if (!LM && typeof module !== 'undefined' && module.exports) LM = require('./lifecycle-model.js');
  var CUST = root && root.WBHomeCustomers ? root.WBHomeCustomers : null;
  if (!CUST && typeof module !== 'undefined' && module.exports) CUST = require('./customers-model.js');
  var AL = root && root.WBLifecycleAlerts ? root.WBLifecycleAlerts : null;
  if (!AL && typeof module !== 'undefined' && module.exports) AL = require('./lifecycle-alerts.js');
  var api = factory(LM, CUST, AL);
  if (root) root.WBHomeProjectNavModel = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : null, function (LM, CUST, AL) {
  'use strict';
  var STATUSES = ['doing', 'done'];
  var STATUS_LABEL = { doing: '进行中', done: '已完成' };
  var UNGROUPED = '未分组';
  var CUSTOMER_MAX = 20;

  function str(v, max) {
    var s = v === undefined || v === null ? '' : String(v).trim();
    return max && s.length > max ? s.slice(0, max) : s;
  }
  /** 兼容旧调用：只认 done，其余（含历史 archived）按 doing */
  function normalizeStatus(v) {
    return v === 'done' ? 'done' : 'doing';
  }
  function cleanCustomer(v) {
    var s = str(v, CUSTOMER_MAX);
    return s === UNGROUPED ? '' : s;
  }
  function groupNameOf(project) {
    return cleanCustomer(project && project.customer) || UNGROUPED;
  }

  /** 单项目卡片摘要 */
  function summaryOf(project, template, today) {
    var p = project || {};
    var lc = LM ? LM.normalizeLifecycle(p.lifecycle, template, today) : null;
    var stages = lc && LM ? LM.sortStages(lc.stages) : [];
    var items = lc && Array.isArray(lc.items) ? lc.items : [];
    var status = AL && lc ? AL.projectStatus(lc, today) : 'doing';
    var doneCount = 0;
    items.forEach(function (it) {
      if (it && it.status === 'done') doneCount++;
    });
    var stageName = '';
    var remainDays = null;
    if (lc && LM) {
      var sum = LM.summary(lc, today);
      stageName = sum.currentName || '';
      var lastEnd = stages.length ? stages[stages.length - 1].end : '';
      if (LM.isValidDate(lastEnd) && LM.isValidDate(today)) remainDays = LM.daysBetween(today, lastEnd);
    }
    var remainText = '';
    if (status === 'done') remainText = '已完成';
    else if (remainDays !== null) remainText = remainDays >= 0 ? '剩 ' + remainDays + ' 天' : '超期 ' + -remainDays + ' 天';
    return {
      id: str(p.id),
      name: str(p.name) || '未命名项目',
      customer: cleanCustomer(p.customer),
      groupName: groupNameOf(p),
      status: status,
      statusLabel: STATUS_LABEL[status],
      stageName: stageName,
      remainDays: remainDays,
      remainText: remainText,
      over: status !== 'done' && remainDays !== null && remainDays < 0,
      doneCount: doneCount,
      itemCount: items.length,
      createdAt: Number(p.createdAt) || 0,
    };
  }

  function normCustomers(raw) {
    if (CUST) return CUST.normalizeCustomers(raw);
    return Array.isArray(raw) ? raw.filter(function (x) { return typeof x === 'string' && x.trim() && x.trim() !== UNGROUPED; }) : [];
  }

  /**
   * 全量导航状态：分组顺序 = 显式主机厂 data.customers（含 0 项目空组）→ 项目中未列入的新名称（首次出现序）→ 未分组（仅当有未分组项目）
   * counts 统计全部项目；customerCount = 有名主机厂分组数（含空组，不含未分组）
   */
  function buildState(projects, template, today, customers) {
    var list = Array.isArray(projects) ? projects : [];
    var counts = { all: 0, doing: 0, done: 0 };
    var named = [];
    var ungrouped = [];
    var byKey = {};
    function ensureGroup(displayName, explicit) {
      var k = displayName.toLowerCase();
      if (byKey[k]) {
        if (explicit) byKey[k].explicit = true;
        return byKey[k];
      }
      var g = { name: displayName, count: 0, projects: [], explicit: !!explicit };
      byKey[k] = g;
      named.push(g);
      return g;
    }
    normCustomers(customers).forEach(function (name) { ensureGroup(name, true); });
    list.forEach(function (p) {
      if (!p || typeof p !== 'object') return;
      var s = summaryOf(p, template, today);
      counts.all++;
      counts[s.status]++;
      var g = s.groupName === UNGROUPED ? null : ensureGroup(s.groupName, false);
      if (!g) {
        if (!ungrouped.length) ungrouped.push({ name: UNGROUPED, count: 0, projects: [], explicit: false });
        g = ungrouped[0];
      }
      g.count++;
      g.projects.push(s);
    });
    var groups = named.concat(ungrouped);
    return { groups: groups, counts: counts, customerCount: named.length, totalProjects: counts.all };
  }

  /**
   * 搜索 + 状态筛选：组内过滤；搜索命中主机厂名时整组保留。
   * 无搜索且筛选「全部」时保留显式空组（count 0，卡片区显示「暂无项目」）；搜索或筛选时隐藏空组。
   */
  function filterGroups(state, query, filter) {
    var st = state || { groups: [] };
    var q = str(query).toLowerCase();
    var f = filter && filter !== 'all' && STATUSES.indexOf(filter) !== -1 ? filter : 'all';
    var out = [];
    (st.groups || []).forEach(function (g) {
      if (!g) return;
      var groupHit = !!q && g.name !== UNGROUPED && g.name.toLowerCase().indexOf(q) !== -1;
      var projects = (g.projects || []).filter(function (p) {
        if (f !== 'all' && p.status !== f) return false;
        if (!q || groupHit) return true;
        return p.name.toLowerCase().indexOf(q) !== -1 || (p.customer && p.customer.toLowerCase().indexOf(q) !== -1);
      });
      if (!projects.length) {
        if (f === 'all' && !q && g.name !== UNGROUPED && g.count === 0) out.push({ name: g.name, count: 0, projects: [] });
        return;
      }
      out.push({ name: g.name, count: projects.length, projects: projects });
    });
    return out;
  }

  return {
    STATUSES: STATUSES,
    STATUS_LABEL: STATUS_LABEL,
    UNGROUPED: UNGROUPED,
    CUSTOMER_MAX: CUSTOMER_MAX,
    normalizeStatus: normalizeStatus,
    cleanCustomer: cleanCustomer,
    groupNameOf: groupNameOf,
    summaryOf: summaryOf,
    buildState: buildState,
    filterGroups: filterGroups,
  };
});
