/**
 * 首页 · 项目生命线纯逻辑（Node 可 require，渲染层挂 window.WBLifecycleModel）
 * ---------------------------------------------------------------
 * 日期工具在 lifecycle-dates.js（window.WBLifecycleDates / require('./lifecycle-dates.js')）。
 * settings.template16949 = { groups[], items[{ id, groupId, name, desc }] }（全局 16949 检查表，不含阶段要求）
 * project.lifecycle = { stages[{id,name,start,end,color}], groups[], items[] }
 *   start/end 本地日期 YYYY-MM-DD 含端点（end >= start、跨度 ≤3660 天）；当前阶段不持久化，由今天自动判定。
 *   stage.color 为 #rrggbb，缺失/非法按阶段自然顺序补色板默认色。
 *   item = { id, groupId, name, desc, start, end, status }；持久化 status 仅 todo（未完成）|done（已完成），
 *   旧 doing 迁为 todo；展示进度（未开始/进行中/已完成）由 lifecycle-alerts.js 按今天自动判定。
 *   pins = [{ date, name, done }] 日期标记（lifecycle-pins.js 规范化，旧数据缺省补 []）。
 * 旧兼容：deliverableTemplate 迁到 template16949 并删旧键；currentStageId 清理；旧阶段缺日期按今天补齐；
 *   旧 item 的 req/progress 迁为 start/end/status 后剥离。item 可选 doneAt（完成 ISO 时刻）与 reschedules（改期历史），缺省不补键。
 */
(function (root, factory) {
  'use strict';
  var dates = root && root.WBLifecycleDates ? root.WBLifecycleDates : null;
  if (!dates && typeof module !== 'undefined' && module.exports) dates = require('./lifecycle-dates.js');
  var cfg = root && root.WBLifecycleConfig ? root.WBLifecycleConfig : null;
  if (!cfg && typeof module !== 'undefined' && module.exports) cfg = require('./lifecycle-config.js');
  var pins = root && root.WBLifecyclePins ? root.WBLifecyclePins : null;
  if (!pins && typeof module !== 'undefined' && module.exports) pins = require('./lifecycle-pins.js');
  var rec = root && root.WBLifecycleRecord ? root.WBLifecycleRecord : null;
  if (!rec && typeof module !== 'undefined' && module.exports) rec = require('./lifecycle-record.js');
  var api = factory(dates, cfg, pins, rec);
  if (root) root.WBLifecycleModel = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : null, function (D, Cfg, Pins, Rec) {
  'use strict';
  var PROGS = ['todo', 'done'];
  var MAX_NAME = 40;
  var MAX_DESC = 400;
  var STAGE_DAYS = 14;
  var MAX_SPAN_DAYS = D.MAX_SPAN_DAYS;
  var MIN_DATE = '1970-01-01';
  var MAX_DATE = '2100-12-31';
  // 阶段色板：红 / 蓝 / 黄 / 绿 / 深色 + 备用色；按阶段自然顺序分配默认色
  var STAGE_PALETTE = ['#90a8b9', '#a6b4a3', '#c9b89d', '#a3abbe', '#b7a9b2', '#8eadaf', '#c7a59e', '#b4b18d', '#9fa9bd', '#b9a6bd'];
  var DEFAULT_STAGES = [
    { id: 'st0', name: 'M0' },
    { id: 'st1', name: 'M1EM' },
    { id: 'st2', name: 'M1' },
    { id: 'st3', name: 'M2EM' },
    { id: 'st4', name: 'M2' },
    { id: 'st5', name: 'Freeze' },
  ];
  var GROUPS = [
    { id: 'tg_a', code: 'A', name: '客户技术要求' },
    { id: 'tg_b', code: 'B', name: '设计质量要求' },
    { id: 'tg_c', code: 'C', name: '设计装配可行性' },
    { id: 'tg_d', code: 'D', name: '设计制造可行性' },
    { id: 'tg_e', code: 'E', name: '其他' },
  ];
  // [组, 名称, 描述]
  var ITEM_SPECS = [
    ['A', '人机', '设计阶段反馈人机相关建议，主要以客户提需求为主'],
    ['A', '法规', '设计满足法规要求，输出法规校核清单，最终判定由客户确认'],
    ['A', '造型', '输出A面符合性检查，包括圆角、皮纹角度要求、分型线外漏、老鼠洞等'],
    ['A', 'DTS', '数据满足DTS要求，与制造评审并输出DTS校核反馈'],
    ['A', '重量', '满足客户零部件重量要求'],
    ['A', '储物', '满足客户储物空间要求'],
    ['A', '维修', '满足客户售后维修要求，拆卸维修次数及便利性等'],
    ['A', '通用', '满足客户的平台化或通用化要求，满足制造工厂的通用化或沿用件要求'],
    ['A', '专利排查', '根据客户要求，针对所有供货级产品进行专利排查'],
    ['B', 'DFMEA', '输出DFMEA报告'],
    ['B', 'KPC', '输出特殊特性及关键特性表，需要工程对接并共同完成'],
    ['B', 'CAE', '满足客户的仿真要求，输出合格的仿真分析报告'],
    ['B', '历史问题', '结合客户、工程提供的历史问题，校核是否已全部规避，并提供相关输出物'],
    ['B', '异响', '校核产品异响风险区域，并输出优化结果'],
    ['C', '安装流程', '输出总成、分总成的装配顺序及安装方式'],
    ['C', '定位策略', '输出总成、分总成及单件的定位策略'],
    ['C', '动态DMU', '校核产品在装配过程是否存在干涉或安全间隙不足并输出校核报告，包括功能件的运动过程'],
    ['C', '静态DMU', '校核所有单件之间的静态间隙是否满足安全间隙并输出校核报告'],
    ['C', 'ICD', '校核与周边环境件包括匹配点、紧固要求、装配空间等并输出报告'],
    ['C', '工具空间', '校核装配过程的所有工具及设备空间，输出报告'],
    ['C', '防错', '装配防错，左右舵防错，设备防错'],
    ['C', 'CNC', '软硬件问题清单及优化跟踪并输出记录'],
    ['C', '尺寸链', '尺寸链计算'],
    ['D', 'DFM', '模具厂提供DFM报告，数据按要求反馈调整进度及结论'],
    ['D', '模流', '模具厂提供'],
    ['D', '工艺', '供应商提供工艺可行性报告，数据按要求反馈调整进度及结论'],
    ['D', '紧固件', '按设计要求，结合工厂需求，输出紧固件清单'],
    ['D', '设备', '工厂提供数据是否满足设备要求，包括其工艺产能、工序、胎膜尺寸影响等'],
    ['E', '数据规范', '按客户输入的数据目录树格式、数据文件格式输出3D、2D数据'],
    ['E', '供应商责任件', '供应商输入分析报告'],
    ['E', '内/外部评审', '汇总内/外部问题报告及优化结果'],
  ];

  var isValidDate = D.isValidDate, todayStr = D.todayStr, anchorDate = D.anchorDate;
  var addDays = D.addDays, daysBetween = D.daysBetween, isoWeek = D.isoWeek;
  function str(v, max) {
    var s = v === undefined || v === null ? '' : String(v).trim();
    return max && s.length > max ? s.slice(0, max) : s;
  }
  function own(obj, key) {
    return !!obj && Object.prototype.hasOwnProperty.call(obj, key);
  }
  /** 键顺序无关的序列化：迁移幂等判断不能因对象键序不同而反复置 changed */
  function stable(v) {
    if (v === null || typeof v !== 'object') return JSON.stringify(v);
    if (Array.isArray(v)) return '[' + v.map(stable).join(',') + ']';
    return '{' + Object.keys(v).sort().map(function (k) {
      return JSON.stringify(k) + ':' + stable(v[k]);
    }).join(',') + '}';
  }

  function isHexColor(v) {
    return typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v);
  }
  function normalizeColor(v, fallback) {
    if (isHexColor(v)) return v.toLowerCase();
    return isHexColor(fallback) ? fallback.toLowerCase() : STAGE_PALETTE[0];
  }
  function defaultStageColor(index) {
    var n = Number(index) || 0;
    return STAGE_PALETTE[((n % STAGE_PALETTE.length) + STAGE_PALETTE.length) % STAGE_PALETTE.length];
  }
  function stageColor(stage, index) {
    return normalizeColor(stage && stage.color, defaultStageColor(index));
  }
  /** 新阶段默认色：按当前阶段数取色板下一色 */
  function nextStageColor(lifecycle) {
    var stages = lifecycle && Array.isArray(lifecycle.stages) ? lifecycle.stages : [];
    return defaultStageColor(stages.length);
  }
  /** 阶段色块上的文字颜色：与深字/白字比对比度，深色有 4.5:1 才用深字，否则白字 */
  function stageInk(color) {
    var c = normalizeColor(color, STAGE_PALETTE[0]), r = parseInt(c.slice(1, 3), 16), g = parseInt(c.slice(3, 5), 16), b = parseInt(c.slice(5, 7), 16);
    var f = function (v) { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
    var lum = 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
    return (lum + 0.05) / 0.0716 >= 4.5 ? '#1f2937' : '#ffffff';
  }
  function durationDays(stage) {
    if (!stage || !isValidDate(stage.start) || !isValidDate(stage.end)) return STAGE_DAYS;
    var d = daysBetween(stage.start, stage.end) + 1;
    return d > 0 ? d : STAGE_DAYS;
  }
  /** 阶段起止校验：返回错误文案，合法返回空串 */
  function stageRangeError(start, end) {
    if (!isValidDate(start) || !isValidDate(end)) return '起止日期须为 1970–2100 年间的 YYYY-MM-DD';
    if (end < start) return '结束日期不能早于开始日期';
    if (daysBetween(start, end) + 1 > MAX_SPAN_DAYS) return '阶段跨度不能超过 3660 天（约 10 年）';
    return '';
  }
  /** 交付物起止校验：独立错误文案 */
  function itemRangeError(start, end) {
    if (!isValidDate(start) || !isValidDate(end)) return '交付物起止日期须为 1970–2100 年间的 YYYY-MM-DD';
    if (end < start) return '交付物结束日期不能早于开始日期';
    if (daysBetween(start, end) + 1 > MAX_SPAN_DAYS) return '交付物跨度不能超过 3660 天';
    return '';
  }
  /** 按起止日期自然排序（start 升序 → end 升序 → 原顺序稳定）；不改传入数组 */
  function sortStages(list) {
    var arr = Array.isArray(list) ? list : [];
    return arr
      .map(function (s, i) {
        return { s: s, i: i };
      })
      .sort(function (a, b) {
        var sa = a.s && isValidDate(a.s.start) ? a.s.start : '9999';
        var sb = b.s && isValidDate(b.s.start) ? b.s.start : '9999';
        if (sa !== sb) return sa < sb ? -1 : 1;
        var ea = a.s && isValidDate(a.s.end) ? a.s.end : '9999';
        var eb = b.s && isValidDate(b.s.end) ? b.s.end : '9999';
        if (ea !== eb) return ea < eb ? -1 : 1;
        return a.i - b.i;
      })
      .map(function (x) { return x.s; });
  }

  function defaultTemplate16949() {
    var gid = {};
    GROUPS.forEach(function (g) { gid[g.code] = g.id; });
    return {
      groups: GROUPS.map(function (g) { return { id: g.id, code: g.code, name: g.name }; }),
      items: ITEM_SPECS.map(function (spec, i) {
        return { id: 'ti_' + (i + 1), groupId: gid[spec[0]], name: spec[1], desc: spec[2], enabled: true, paths: {} };
      }),
    };
  }
  /** 类别表规范化：检查表与项目副本共用同一套规则 */
  function normGroups(list) {
    var seen = {};
    var groups = [];
    (Array.isArray(list) ? list : []).forEach(function (g, i) {
      if (!g || typeof g !== 'object') return;
      var id = str(g.id) || 'tg_' + (i + 1);
      if (seen[id]) id = id + '_' + (i + 1);
      seen[id] = true;
      groups.push({ id: id, code: str(g.code, 3) || String.fromCharCode(65 + (i % 26)), name: str(g.name, 20) || '未命名类别' });
    });
    return groups;
  }
  function normalizeTemplate16949(raw) {
    // 缺省 / 结构非法才补默认；合法的空检查表 { groups: [], items: [] } 原样保留（用户可删光类别）
    if (!raw || typeof raw !== 'object' || !Array.isArray(raw.groups)) return defaultTemplate16949();
    var groups = normGroups(raw.groups);
    var gset = {};
    groups.forEach(function (g) { gset[g.id] = true; });
    var seenI = {};
    var items = [];
    (Array.isArray(raw.items) ? raw.items : []).forEach(function (it, i) {
      if (!it || typeof it !== 'object' || !gset[it.groupId]) return;
      var id = str(it.id) || 'ti_' + (i + 1);
      if (seenI[id]) id = id + '_' + (i + 1);
      seenI[id] = true;
      // 旧模板项的 req 数组直接剥离（不再按阶段设要求）；新字段 enabled/paths 补默认并稳定键序
      var ext = Cfg.normalizeItemExtras(it);
      items.push({ id: id, groupId: it.groupId, name: str(it.name, MAX_NAME) || '未命名检查项', desc: str(it.desc, MAX_DESC), enabled: ext.enabled, paths: ext.paths });
    });
    return { groups: groups, items: items };
  }
  /**
   * settings.template16949 缺失/不合法时补默认，并迁移旧键 deliverableTemplate：
   * 只有旧键搬到新键、删旧键；新旧并存以新键为准、删旧键；迁移后再 normalize 校验；返回是否改动，幂等。
   */
  function ensureTemplate16949(settings) {
    if (!settings || typeof settings !== 'object') return false;
    var changed = false;
    if (own(settings, 'deliverableTemplate')) {
      if (!own(settings, 'template16949')) settings.template16949 = settings.deliverableTemplate;
      delete settings.deliverableTemplate;
      changed = true;
    }
    var cur = settings.template16949;
    var norm = normalizeTemplate16949(cur);
    if (stable(norm) !== stable(cur)) {
      settings.template16949 = norm;
      changed = true;
    }
    return changed;
  }

  function buildLifecycle(template, today, activeTreeId) {
    var tpl = normalizeTemplate16949(template);
    var anchor = anchorDate(today);
    var stages = DEFAULT_STAGES.map(function (s, i) {
      var start = addDays(anchor, i * STAGE_DAYS);
      return { id: s.id, name: s.name, start: start, end: addDays(start, STAGE_DAYS - 1), color: defaultStageColor(i) };
    });
    var groupIds = {};
    tpl.groups.forEach(function (g) { groupIds[g.id] = g.id; });
    var picked = tpl.items.filter(function (it) { return it.enabled !== false && groupIds[it.groupId]; });
    var used = {};
    picked.forEach(function (it) { used[it.groupId] = true; });
    var groups = tpl.groups.filter(function (g) { return used[g.id]; }).map(function (g) { return { id: g.id, code: g.code, name: g.name }; });
    var items = picked.map(function (it) {
      return { id: it.id, groupId: it.groupId, name: it.name, desc: it.desc, start: stages[0].start, end: stages[0].end, status: 'todo', path: Cfg.itemPath(it, activeTreeId) };
    });
    return { stages: stages, groups: groups, items: items, pins: [] };
  }
  /** 阶段日期补齐：缺/非法从今天锚点顺序每段 14 天；已有合法日期保留并收敛跨度；color 缺失/非法留空待排序后补默认色 */
  function normStages(list, today) {
    var cursor = anchorDate(today);
    var seen = {};
    var stages = [];
    (Array.isArray(list) ? list : []).forEach(function (s, i) {
      if (!s || typeof s !== 'object') return;
      var id = str(s.id) || 'ls_' + (i + 1);
      if (seen[id]) id = id + '_' + (i + 1);
      seen[id] = true;
      var start = isValidDate(s.start) ? s.start : '';
      var end = isValidDate(s.end) ? s.end : '';
      if (start && end && end < start) end = '';
      if (start && !end) end = addDays(start, STAGE_DAYS - 1);
      if (!start && end) start = addDays(end, -(STAGE_DAYS - 1));
      if (!start && !end) {
        start = cursor;
        end = addDays(start, STAGE_DAYS - 1);
      }
      if (daysBetween(start, end) + 1 > MAX_SPAN_DAYS) end = addDays(start, MAX_SPAN_DAYS - 1);
      cursor = addDays(end, 1);
      stages.push({ id: id, name: str(s.name, 16) || '阶段' + (i + 1), start: start, end: end, color: isHexColor(s.color) ? s.color.toLowerCase() : '' });
    });
    return sortStages(stages).map(function (s, i) {
      s.color = stageColor(s, i);
      return { id: s.id, name: s.name, start: s.start, end: s.end, color: s.color };
    });
  }
  /** 旧 item：合法 start/end 原样保留；否则按旧 req 非 none 阶段最早 start / 最晚 end 推导；无 req/全 none/非法回退首阶段区间 */
  function itemDates(it, stages) {
    if (isValidDate(it.start) && isValidDate(it.end) && !itemRangeError(it.start, it.end)) return { start: it.start, end: it.end };
    var reqSrc = it.req && typeof it.req === 'object' ? it.req : {};
    var start = '';
    var end = '';
    stages.forEach(function (s) {
      var r = reqSrc[s.id];
      if (r !== 'must' && r !== 'optional') return;
      if (!start || s.start < start) start = s.start;
      if (!end || s.end > end) end = s.end;
    });
    if (start && end && !itemRangeError(start, end)) return { start: start, end: end };
    return { start: stages[0].start, end: stages[0].end };
  }
  /** item 状态：done→done；todo/doing→todo；非法才按旧 progress 推导（所有所需阶段 done→done，其余含 doing 统一为 todo） */
  function itemStatus(it, stages) {
    if (it.status === 'done') return 'done';
    if (it.status === 'todo' || it.status === 'doing') return 'todo';
    var progSrc = it.progress && typeof it.progress === 'object' ? it.progress : {};
    var reqSrc = it.req && typeof it.req === 'object' ? it.req : {};
    var required = stages.filter(function (s) { return reqSrc[s.id] === 'must' || reqSrc[s.id] === 'optional'; });
    if (required.length && required.every(function (s) { return progSrc[s.id] === 'done'; })) return 'done';
    return 'todo';
  }
  function normalizeLifecycle(raw, template, today) {
    if (!raw || typeof raw !== 'object') return buildLifecycle(template, today);
    var stages = normStages(raw.stages, today);
    if (!stages.length) return buildLifecycle(template, today);
    var groups = normGroups(raw.groups);
    var gset = {};
    groups.forEach(function (g) { gset[g.id] = true; });
    var seenI = {};
    var items = [];
    (Array.isArray(raw.items) ? raw.items : []).forEach(function (it, i) {
      if (!it || typeof it !== 'object') return;
      var id = str(it.id) || 'li_' + (i + 1);
      if (seenI[id]) id = id + '_' + (i + 1);
      seenI[id] = true;
      var groupId = gset[it.groupId] ? it.groupId : groups.length ? groups[0].id : '';
      if (!groupId) return;
      var range = itemDates(it, stages);
      var st = itemStatus(it, stages);
      var recItem = {
        id: id, groupId: groupId, name: str(it.name, MAX_NAME) || '未命名交付物',
        desc: str(it.desc, MAX_DESC), start: range.start, end: range.end, status: st,
        path: Cfg.cleanRelPath(it.path),
      };
      if (st === 'done' && Rec && Rec.isValidStamp(it.doneAt)) recItem.doneAt = it.doneAt;
      var history = Rec ? Rec.normalizeReschedules(it.reschedules, 'item') : [];
      if (history.length) recItem.reschedules = history;
      items.push(recItem);
    });
    // 不输出 currentStageId / req / progress：旧字段清理后 stable 比较会置一次 changed，之后幂等
    return { stages: stages, groups: groups, items: items, pins: Pins ? Pins.normalizePins(raw.pins) : [] };
  }
  /** project.lifecycle 缺失/不合法时补齐（原地写回 project）；返回是否改动 */
  function ensureLifecycle(project, template, today) {
    if (!project || typeof project !== 'object') return false;
    var norm = normalizeLifecycle(project.lifecycle, template, today);
    if (stable(norm) === stable(project.lifecycle)) return false;
    project.lifecycle = norm;
    return true;
  }

  /**
   * 当前阶段自动判定（按自然日期排序后比较）：
   * 今天落在阶段区间内取最近开始者（同开始取靠后）；空档取最近已开始阶段；早于全部取最早开始者；晚于全部取最晚结束者。
   */
  function currentOf(lifecycle, today) {
    var stages = sortStages(lifecycle && Array.isArray(lifecycle.stages) ? lifecycle.stages : []);
    if (!stages.length) return { stage: null, index: -1 };
    var d = anchorDate(today);
    var i, s;
    var last = -1, lastEnd = '';
    for (i = 0; i < stages.length; i++) {
      s = stages[i];
      if (!s || !isValidDate(s.end)) continue;
      if (last < 0 || s.end > lastEnd || (s.end === lastEnd && i > last)) {
        last = i;
        lastEnd = s.end;
      }
    }
    if (last >= 0 && d > lastEnd) return { stage: stages[last], index: last };
    var best = -1, bestStart = '';
    for (i = 0; i < stages.length; i++) {
      s = stages[i];
      if (!s || !isValidDate(s.start) || !isValidDate(s.end)) continue;
      if (s.start <= d && d <= s.end) {
        if (best < 0 || s.start > bestStart || (s.start === bestStart && i > best)) {
          best = i;
          bestStart = s.start;
        }
      }
    }
    if (best >= 0) return { stage: stages[best], index: best };
    var started = -1, startedStart = '';
    for (i = 0; i < stages.length; i++) {
      s = stages[i];
      if (!s || !isValidDate(s.start) || s.start > d) continue;
      if (started < 0 || s.start > startedStart || (s.start === startedStart && i > started)) {
        started = i;
        startedStart = s.start;
      }
    }
    if (started >= 0) return { stage: stages[started], index: started };
    var first = -1, firstStart = '';
    for (i = 0; i < stages.length; i++) {
      s = stages[i];
      if (!s || !isValidDate(s.start)) continue;
      if (first < 0 || s.start < firstStart) {
        first = i;
        firstStart = s.start;
      }
    }
    if (first < 0) return { stage: stages[0], index: 0 };
    return { stage: stages[first], index: first };
  }
  function currentStage(lifecycle, today) {
    return currentOf(lifecycle, today).stage;
  }
  /** 新增阶段默认区间：从现有最后一天 end+1 起 14 天（空阶段从今天起） */
  function nextStageRange(lifecycle, today) {
    var stages = lifecycle && Array.isArray(lifecycle.stages) ? lifecycle.stages : [];
    var maxEnd = '';
    stages.forEach(function (s) {
      if (s && isValidDate(s.end) && (!maxEnd || s.end > maxEnd)) maxEnd = s.end;
    });
    var start = maxEnd ? addDays(maxEnd, 1) : anchorDate(today);
    return { start: start, end: addDays(start, STAGE_DAYS - 1) };
  }
  /** 顶栏汇总：按今天自动判定的当前阶段（阶段序号按自然日期排序） */
  function summary(lifecycle, today) {
    var cur = currentOf(lifecycle, today);
    var stages = lifecycle && Array.isArray(lifecycle.stages) ? lifecycle.stages : [];
    var stage = cur.stage;
    return {
      currentIndex: cur.index < 0 ? 0 : cur.index, stageCount: stages.length,
      currentId: stage ? stage.id : '', currentName: stage ? stage.name : '', today: anchorDate(today),
    };
  }
  /** 新增交付物默认区间：首个阶段（按自然日期排序）的 start..end，状态未开始 */
  function itemDefaults(lifecycle, today) {
    var stages = sortStages(lifecycle && Array.isArray(lifecycle.stages) ? lifecycle.stages : []);
    var t = anchorDate(today);
    if (stages.length && isValidDate(stages[0].start) && isValidDate(stages[0].end)) return { start: stages[0].start, end: stages[0].end, status: 'todo', path: '' };
    return { start: t, end: addDays(t, STAGE_DAYS - 1), status: 'todo', path: '' };
  }
  /**
   * 拖拽改期纯计算：mode = 'move' 整体平移（保留跨度）| 'start' 改开始 | 'end' 改结束；
   * 按天吸附（deltaDays 取整）、最短 1 天、起止限 1970-01-01..2100-12-31、跨度 ≤3660 天；超界收敛到合法边界。
   */
  function dragRange(orig, mode, deltaDays) {
    var start = orig && orig.start;
    var end = orig && orig.end;
    if (!isValidDate(start) || !isValidDate(end) || end < start) return { start: start, end: end, moved: false };
    var d = Math.round(Number(deltaDays) || 0);
    var ns = start;
    var ne = end;
    if (mode === 'move') {
      var loMove = daysBetween(start, MIN_DATE); // 允许的最小位移（负数）
      var hiMove = daysBetween(end, MAX_DATE);
      d = Math.max(loMove, Math.min(hiMove, d));
      ns = addDays(start, d);
      ne = addDays(end, d);
    } else if (mode === 'start') {
      var loStart = Math.max(daysBetween(start, MIN_DATE), daysBetween(start, addDays(end, -(MAX_SPAN_DAYS - 1))));
      var hiStart = daysBetween(start, end); // 最短 1 天：start 不能晚于 end
      d = Math.max(loStart, Math.min(hiStart, d));
      ns = addDays(start, d);
      ne = end;
    } else if (mode === 'end') {
      var hiEnd = Math.min(daysBetween(end, MAX_DATE), daysBetween(end, addDays(start, MAX_SPAN_DAYS - 1)));
      var loEnd = daysBetween(end, start); // 最短 1 天：end 不能早于 start
      d = Math.max(loEnd, Math.min(hiEnd, d));
      ns = start;
      ne = addDays(end, d);
    } else {
      return { start: start, end: end, moved: false };
    }
    return { start: ns, end: ne, moved: d !== 0 };
  }

  return {
    MAX_NAME: MAX_NAME,
    MAX_DESC: MAX_DESC,
    STAGE_DAYS: STAGE_DAYS,
    MAX_SPAN_DAYS: MAX_SPAN_DAYS,
    MIN_DATE: MIN_DATE,
    MAX_DATE: MAX_DATE,
    STAGE_PALETTE: STAGE_PALETTE,
    PROGS: PROGS,
    defaultTemplate16949: defaultTemplate16949,
    normalizeTemplate16949: normalizeTemplate16949,
    ensureTemplate16949: ensureTemplate16949,
    buildLifecycle: buildLifecycle,
    normalizeLifecycle: normalizeLifecycle,
    ensureLifecycle: ensureLifecycle,
    todayStr: todayStr,
    isValidDate: isValidDate,
    addDays: addDays,
    daysBetween: daysBetween,
    isoWeek: isoWeek,
    durationDays: durationDays,
    stageRangeError: stageRangeError,
    itemRangeError: itemRangeError,
    isHexColor: isHexColor,
    normalizeColor: normalizeColor,
    defaultStageColor: defaultStageColor,
    stageColor: stageColor,
    nextStageColor: nextStageColor,
    stageInk: stageInk,
    sortStages: sortStages,
    nextStageRange: nextStageRange,
    currentStage: currentStage,
    summary: summary,
    itemDefaults: itemDefaults,
    dragRange: dragRange,
  };
});
