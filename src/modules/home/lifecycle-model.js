/**
 * 首页 · 项目生命线纯逻辑（Node 可 require，渲染层挂 window.WBLifecycleModel）
 * ---------------------------------------------------------------
 * settings.template16949 = { groups[], items[{ id, groupId, name, desc, req[6] }] }（全局 16949 检查表）
 * project.lifecycle = { stages[{id,name,start,end}], groups[], items[] }
 *   start/end 本地日期 YYYY-MM-DD 含端点（end >= start）；当前阶段不持久化，由今天自动判定。
 *   item.req[stageId] = must|optional|none；item.progress[stageId] = todo|doing|done。
 * 旧兼容：settings.deliverableTemplate 一次性迁到 template16949 并删旧键；
 *   lifecycle.currentStageId 规范化时清理；旧项目阶段缺日期按今天锚点顺序补齐。
 */
(function (root, factory) {
  'use strict';
  var api = factory();
  if (root) root.WBLifecycleModel = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : null, function () {
  'use strict';
  var REQS = ['must', 'optional', 'none'];
  var PROGS = ['todo', 'doing', 'done'];
  var MAX_NAME = 40;
  var MAX_DESC = 400;
  var STAGE_DAYS = 14;
  var DAY_MS = 86400000;
  var MIN_YEAR = 1970;
  var MAX_YEAR = 2100;
  var MAX_SPAN_DAYS = 3660; // 单阶段跨度上限（约 10 年），防止按天展开时节点爆炸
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
  // [组, 名称, 描述, 六阶段默认要求（M/O/- 对应 must/optional/none）]
  var ITEM_SPECS = [
    ['A', '人机', '设计阶段反馈人机相关建议，主要以客户提需求为主', 'OOOMM-'],
    ['A', '法规', '设计满足法规要求，输出法规校核清单，最终判定由客户确认', '-OOMM-'],
    ['A', '造型', '输出A面符合性检查，包括圆角、皮纹角度要求、分型线外漏、老鼠洞等', 'OMMMM-'],
    ['A', 'DTS', '数据满足DTS要求，与制造评审并输出DTS校核反馈', '-OOMM-'],
    ['A', '重量', '满足客户零部件重量要求', '--OOM-'],
    ['A', '储物', '满足客户储物空间要求', '--OOM-'],
    ['A', '维修', '满足客户售后维修要求，拆卸维修次数及便利性等', '--OOM-'],
    ['A', '通用', '满足客户的平台化或通用化要求，满足制造工厂的通用化或沿用件要求', '-OOOM-'],
    ['A', '专利排查', '根据客户要求，针对所有供货级产品进行专利排查', '-O-OO-'],
    ['B', 'DFMEA', '输出DFMEA报告', '--OMMO'],
    ['B', 'KPC', '输出特殊特性及关键特性表，需要工程对接并共同完成', '--OMM-'],
    ['B', 'CAE', '满足客户的仿真要求，输出合格的仿真分析报告', '-OOMMO'],
    ['B', '历史问题', '结合客户、工程提供的历史问题，校核是否已全部规避，并提供相关输出物', '--OMM-'],
    ['B', '异响', '校核产品异响风险区域，并输出优化结果', '--OMM-'],
    ['C', '安装流程', '输出总成、分总成的装配顺序及安装方式', 'OMMMM-'],
    ['C', '定位策略', '输出总成、分总成及单件的定位策略', 'OMMMM-'],
    ['C', '动态DMU', '校核产品在装配过程是否存在干涉或安全间隙不足并输出校核报告，包括功能件的运动过程', 'OMMMM-'],
    ['C', '静态DMU', '校核所有单件之间的静态间隙是否满足安全间隙并输出校核报告', '-MMMM-'],
    ['C', 'ICD', '校核与周边环境件包括匹配点、紧固要求、装配空间等并输出报告', '--OMM-'],
    ['C', '工具空间', '校核装配过程的所有工具及设备空间，输出报告', '--OMM-'],
    ['C', '防错', '装配防错，左右舵防错，设备防错', '--OMM-'],
    ['C', 'CNC', '软硬件问题清单及优化跟踪并输出记录', '--OMM-'],
    ['C', '尺寸链', '尺寸链计算', '--OMMO'],
    ['D', 'DFM', '模具厂提供DFM报告，数据按要求反馈调整进度及结论', '--OMMO'],
    ['D', '模流', '模具厂提供', '--OMMO'],
    ['D', '工艺', '供应商提供工艺可行性报告，数据按要求反馈调整进度及结论', '-OOMMO'],
    ['D', '紧固件', '按设计要求，结合工厂需求，输出紧固件清单', '--OMM-'],
    ['D', '设备', '工厂提供数据是否满足设备要求，包括其工艺产能、工序、胎膜尺寸影响等', '--OOM-'],
    ['E', '数据规范', '按客户输入的数据目录树格式、数据文件格式输出3D、2D数据', '-OOMMM'],
    ['E', '供应商责任件', '供应商输入分析报告', '--OMM-'],
    ['E', '内/外部评审', '汇总内/外部问题报告及优化结果', '-OOMMO'],
  ];

  function str(v, max) {
    var s = v === undefined || v === null ? '' : String(v).trim();
    return max && s.length > max ? s.slice(0, max) : s;
  }
  function has(arr, v) {
    return arr.indexOf(v) !== -1;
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

  // ---------------- 日期工具（纯本地日期字符串，不做 UTC 解析） ----------------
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
  /** 阶段时长（含起止端点），缺日期/非法回落 14 天 */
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

  // ---------------- 16949 检查表 ----------------
  function reqArrayFromCode(code) {
    return DEFAULT_STAGES.map(function (_, i) {
      var c = String(code || '')[i];
      return c === 'M' ? 'must' : c === 'O' ? 'optional' : 'none';
    });
  }
  function defaultTemplate16949() {
    var gid = {};
    GROUPS.forEach(function (g) { gid[g.code] = g.id; });
    return {
      groups: GROUPS.map(function (g) { return { id: g.id, code: g.code, name: g.name }; }),
      items: ITEM_SPECS.map(function (spec, i) {
        return { id: 'ti_' + (i + 1), groupId: gid[spec[0]], name: spec[1], desc: spec[2], req: reqArrayFromCode(spec[3]) };
      }),
    };
  }
  function defaultReqArray16949() {
    return ['none', 'optional', 'must', 'optional', 'must', 'optional'];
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
      var req = Array.isArray(it.req) && it.req.length === DEFAULT_STAGES.length
        ? it.req.map(function (r) { return has(REQS, r) ? r : 'none'; })
        : defaultReqArray16949();
      items.push({ id: id, groupId: it.groupId, name: str(it.name, MAX_NAME) || '未命名检查项', desc: str(it.desc, MAX_DESC), req: req });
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

  // ---------------- 项目生命周期 ----------------
  /** 模板首次展开到项目：阶段默认 6 个各 14 天从 today 起顺排；req 转按阶段 id 映射，progress 全 todo */
  function buildLifecycle(template, today) {
    var tpl = normalizeTemplate16949(template);
    var anchor = anchorDate(today);
    var stages = DEFAULT_STAGES.map(function (s, i) {
      var start = addDays(anchor, i * STAGE_DAYS);
      return { id: s.id, name: s.name, start: start, end: addDays(start, STAGE_DAYS - 1) };
    });
    var groups = tpl.groups.map(function (g) { return { id: g.id, code: g.code, name: g.name }; });
    var groupIds = {};
    groups.forEach(function (g) { groupIds[g.id] = g.id; });
    var items = tpl.items.filter(function (it) { return groupIds[it.groupId]; }).map(function (it) {
      var req = {};
      var progress = {};
      stages.forEach(function (s, i) {
        req[s.id] = has(REQS, it.req[i]) ? it.req[i] : 'none';
        progress[s.id] = 'todo';
      });
      return { id: it.id, groupId: it.groupId, name: it.name, desc: it.desc, req: req, progress: progress };
    });
    return { stages: stages, groups: groups, items: items };
  }
  /** 阶段日期补齐：缺/非法从今天锚点顺序每段 14 天；已有合法日期保留 */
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
      cursor = addDays(end, 1);
      stages.push({ id: id, name: str(s.name, 16) || '阶段' + (i + 1), start: start, end: end });
    });
    return stages;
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
      var reqSrc = it.req && typeof it.req === 'object' ? it.req : {};
      var progSrc = it.progress && typeof it.progress === 'object' ? it.progress : {};
      var req = {};
      var progress = {};
      stages.forEach(function (s) {
        req[s.id] = has(REQS, reqSrc[s.id]) ? reqSrc[s.id] : 'none';
        progress[s.id] = has(PROGS, progSrc[s.id]) ? progSrc[s.id] : 'todo';
      });
      items.push({ id: id, groupId: groupId, name: str(it.name, MAX_NAME) || '未命名交付物', desc: str(it.desc, MAX_DESC), req: req, progress: progress });
    });
    // 不输出 currentStageId：旧字段清理后 stable 比较会置一次 changed，之后幂等
    return { stages: stages, groups: groups, items: items };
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
   * 当前阶段自动判定（日期字符串比较）：
   * 今天落在阶段区间内取最近开始者（同开始取靠后）；空档取最近已开始阶段；早于全部取最早开始者；晚于全部取最晚开始者。
   */
  function currentOf(lifecycle, today) {
    var stages = lifecycle && Array.isArray(lifecycle.stages) ? lifecycle.stages : [];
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
  /**
   * 阶段拖拽重排（纯函数）：按 orderedIds 新顺序保留各阶段原时长（end-start+1 天），
   * 从所有阶段最早 start 起依次无间隙顺延；未知/重复 id 忽略，漏掉的阶段按原顺序补末尾。
   */
  function reorderStages(stages, orderedIds) {
    var list = Array.isArray(stages) ? stages : [];
    if (!list.length) return [];
    var byId = {};
    list.forEach(function (s) {
      if (s && typeof s === 'object') byId[s.id] = s;
    });
    var ids = [];
    (Array.isArray(orderedIds) ? orderedIds : []).forEach(function (id) {
      if (own(byId, id) && ids.indexOf(id) === -1) ids.push(id);
    });
    list.forEach(function (s) {
      if (s && typeof s === 'object' && ids.indexOf(s.id) === -1) ids.push(s.id);
    });
    var cursor = '';
    list.forEach(function (s) {
      if (!s || !isValidDate(s.start)) return;
      if (!cursor || s.start < cursor) cursor = s.start;
    });
    if (!cursor) cursor = anchorDate();
    return ids.map(function (id) {
      var s = byId[id];
      var start = cursor;
      var end = addDays(start, durationDays(s) - 1);
      cursor = addDays(end, 1);
      return { id: s.id, name: s.name, start: start, end: end };
    });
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
  function nextReq(v) {
    return REQS[(REQS.indexOf(v) + 1) % REQS.length];
  }
  function nextProg(v) {
    return PROGS[(PROGS.indexOf(v) + 1) % PROGS.length];
  }
  /** 顶栏汇总：按今天自动判定的当前阶段；统计该阶段必须项完成数与可选项总数 */
  function summary(lifecycle, today) {
    var cur = currentOf(lifecycle, today);
    var stages = lifecycle && Array.isArray(lifecycle.stages) ? lifecycle.stages : [];
    var stage = cur.stage;
    var mustTotal = 0, mustDone = 0, optTotal = 0;
    (lifecycle && Array.isArray(lifecycle.items) ? lifecycle.items : []).forEach(function (it) {
      var r = stage ? it.req[stage.id] : 'none';
      if (r === 'must') {
        mustTotal++;
        if (it.progress && it.progress[stage.id] === 'done') mustDone++;
      } else if (r === 'optional') optTotal++;
    });
    return {
      currentIndex: cur.index < 0 ? 0 : cur.index,
      stageCount: stages.length,
      currentId: stage ? stage.id : '',
      currentName: stage ? stage.name : '',
      today: anchorDate(today),
      mustTotal: mustTotal,
      mustDone: mustDone,
      optTotal: optTotal,
    };
  }
  /** 新增交付物的默认要求：默认全不需要，仅当前阶段设为必须 */
  function blankReq(lifecycle, stageId) {
    var req = {};
    var stages = lifecycle && Array.isArray(lifecycle.stages) ? lifecycle.stages : [];
    stages.forEach(function (s) {
      req[s.id] = s.id === stageId ? 'must' : 'none';
    });
    return req;
  }
  function blankProgress(lifecycle) {
    var p = {};
    var stages = lifecycle && Array.isArray(lifecycle.stages) ? lifecycle.stages : [];
    stages.forEach(function (s) {
      p[s.id] = 'todo';
    });
    return p;
  }

  return {
    MAX_NAME: MAX_NAME,
    MAX_DESC: MAX_DESC,
    STAGE_DAYS: STAGE_DAYS,
    MAX_SPAN_DAYS: MAX_SPAN_DAYS,
    defaultTemplate16949: defaultTemplate16949,
    defaultReqArray16949: defaultReqArray16949,
    normalizeTemplate16949: normalizeTemplate16949,
    ensureTemplate16949: ensureTemplate16949,
    buildLifecycle: buildLifecycle,
    normalizeLifecycle: normalizeLifecycle,
    ensureLifecycle: ensureLifecycle,
    todayStr: todayStr,
    isValidDate: isValidDate,
    addDays: addDays,
    daysBetween: daysBetween,
    durationDays: durationDays,
    stageRangeError: stageRangeError,
    reorderStages: reorderStages,
    nextStageRange: nextStageRange,
    currentStage: currentStage,
    nextReq: nextReq,
    nextProg: nextProg,
    summary: summary,
    blankReq: blankReq,
    blankProgress: blankProgress,
  };
});
