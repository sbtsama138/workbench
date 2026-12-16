/**
 * 首页 · 项目生命线纯逻辑（Node 可 require，渲染层挂 window.WBLifecycleModel）
 * ---------------------------------------------------------------
 * 数据口径：
 *   全局模板 settings.deliverableTemplate = { groups[], items[{ id, groupId, name, desc, req[6] }] }
 *     req 按 DEFAULT_STAGES 顺序对齐（模板阶段固定为默认 6 个）。
 *   项目副本 project.lifecycle = { stages[{id,name}], currentStageId, groups[], items[] }
 *     item.req[stageId]      = must | optional | none   （本阶段该交付物的要求）
 *     item.progress[stageId] = todo | doing | done      （实际推进，首页只展示当前阶段）
 * 所有规范化都返回全新对象；ensure* 原地补齐并返回是否 changed，供 store.migrate 判定落盘。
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

  // [组, 名称, 描述, 六阶段默认要求（M/A/O/- 对应 must/optional/none）]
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

  function clone(v) {
    return v === undefined ? undefined : JSON.parse(JSON.stringify(v));
  }

  function str(v, max) {
    var s = v === undefined || v === null ? '' : String(v).trim();
    return max && s.length > max ? s.slice(0, max) : s;
  }

  function has(arr, v) {
    return arr.indexOf(v) !== -1;
  }

  /** 键顺序无关的序列化：迁移幂等判断不能因对象键序不同而反复置 changed */
  function stable(v) {
    if (v === null || typeof v !== 'object') return JSON.stringify(v);
    if (Array.isArray(v)) return '[' + v.map(stable).join(',') + ']';
    return (
      '{' +
      Object.keys(v)
        .sort()
        .map(function (k) {
          return JSON.stringify(k) + ':' + stable(v[k]);
        })
        .join(',') +
      '}'
    );
  }

  function reqArrayFromCode(code) {
    return DEFAULT_STAGES.map(function (_, i) {
      var c = String(code || '')[i];
      return c === 'M' ? 'must' : c === 'O' ? 'optional' : 'none';
    });
  }

  function defaultTemplate() {
    var gid = {};
    GROUPS.forEach(function (g) {
      gid[g.code] = g.id;
    });
    return {
      groups: GROUPS.map(function (g) {
        return { id: g.id, code: g.code, name: g.name };
      }),
      items: ITEM_SPECS.map(function (spec, i) {
        return {
          id: 'ti_' + (i + 1),
          groupId: gid[spec[0]],
          name: spec[1],
          desc: spec[2],
          req: reqArrayFromCode(spec[3]),
        };
      }),
    };
  }

  function defaultReqArray() {
    return ['none', 'optional', 'must', 'optional', 'must', 'optional'];
  }

  /** 类别表规范化：模板与项目副本共用同一套规则 */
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

  function normalizeTemplate(raw) {
    // 缺省 / 结构非法才补默认；合法的空模板 { groups: [], items: [] } 原样保留（用户可删光类别）
    if (!raw || typeof raw !== 'object' || !Array.isArray(raw.groups)) return defaultTemplate();
    var groups = normGroups(raw.groups);
    var gset = {};
    groups.forEach(function (g) {
      gset[g.id] = true;
    });
    var seenI = {};
    var items = [];
    (Array.isArray(raw.items) ? raw.items : []).forEach(function (it, i) {
      if (!it || typeof it !== 'object' || !gset[it.groupId]) return;
      var id = str(it.id) || 'ti_' + (i + 1);
      if (seenI[id]) id = id + '_' + (i + 1);
      seenI[id] = true;
      var req = Array.isArray(it.req) && it.req.length === DEFAULT_STAGES.length
        ? it.req.map(function (r) {
            return has(REQS, r) ? r : 'none';
          })
        : defaultReqArray();
      items.push({ id: id, groupId: it.groupId, name: str(it.name, MAX_NAME) || '未命名交付物', desc: str(it.desc, MAX_DESC), req: req });
    });
    return { groups: groups, items: items };
  }

  /** settings.deliverableTemplate 缺失/不合法时补默认；返回是否改动（原地写回 settings） */
  function ensureTemplate(settings) {
    var norm = normalizeTemplate(settings.deliverableTemplate);
    if (stable(norm) === stable(settings.deliverableTemplate)) return false;
    settings.deliverableTemplate = norm;
    return true;
  }

  /** 模板首次展开到项目：req 数组转成按阶段 id 的映射，progress 全空 */
  function buildLifecycle(template) {
    var tpl = normalizeTemplate(template);
    var stages = DEFAULT_STAGES.map(function (s) {
      return { id: s.id, name: s.name };
    });
    var groups = tpl.groups.map(function (g) {
      return { id: g.id, code: g.code, name: g.name };
    });
    var groupIds = {};
    groups.forEach(function (g) {
      groupIds[g.id] = g.id;
    });
    var items = tpl.items
      .filter(function (it) {
        return groupIds[it.groupId];
      })
      .map(function (it) {
        var req = {};
        var progress = {};
        stages.forEach(function (s, i) {
          req[s.id] = has(REQS, it.req[i]) ? it.req[i] : 'none';
          progress[s.id] = 'todo';
        });
        return { id: it.id, groupId: it.groupId, name: it.name, desc: it.desc, req: req, progress: progress };
      });
    return { stages: stages, currentStageId: stages[0].id, groups: groups, items: items };
  }

  function normalizeLifecycle(raw, template) {
    if (!raw || typeof raw !== 'object') return buildLifecycle(template);
    var stages = [];
    var seenS = {};
    (Array.isArray(raw.stages) ? raw.stages : []).forEach(function (s, i) {
      if (!s || typeof s !== 'object') return;
      var id = str(s.id) || 'ls_' + (i + 1);
      if (seenS[id]) id = id + '_' + (i + 1);
      seenS[id] = true;
      stages.push({ id: id, name: str(s.name, 16) || '阶段' + (i + 1) });
    });
    if (!stages.length) return buildLifecycle(template);
    var sids = stages.map(function (s) {
      return s.id;
    });
    var currentStageId = has(sids, raw.currentStageId) ? raw.currentStageId : sids[0];

    var groups = normGroups(raw.groups);
    var gset = {};
    groups.forEach(function (g) {
      gset[g.id] = true;
    });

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
      items.push({
        id: id,
        groupId: groupId,
        name: str(it.name, MAX_NAME) || '未命名交付物',
        desc: str(it.desc, MAX_DESC),
        req: req,
        progress: progress,
      });
    });
    return { stages: stages, currentStageId: currentStageId, groups: groups, items: items };
  }

  /** project.lifecycle 缺失/不合法时补齐（原地写回 project）；返回是否改动 */
  function ensureLifecycle(project, template) {
    var norm = normalizeLifecycle(project.lifecycle, template);
    if (stable(norm) === stable(project.lifecycle)) return false;
    project.lifecycle = norm;
    return true;
  }

  function nextReq(v) {
    var i = REQS.indexOf(v);
    return REQS[(i + 1) % REQS.length];
  }

  function nextProg(v) {
    var i = PROGS.indexOf(v);
    return PROGS[(i + 1) % PROGS.length];
  }

  function stageIndexOf(lifecycle) {
    var idx = lifecycle.stages.findIndex(function (s) {
      return s.id === lifecycle.currentStageId;
    });
    return idx < 0 ? 0 : idx;
  }

  /** 顶栏汇总：阶段进度 + 当前阶段必须项交付情况 */
  function summary(lifecycle) {
    var idx = stageIndexOf(lifecycle);
    var cur = lifecycle.stages[idx];
    var mustTotal = 0;
    var mustDone = 0;
    var optTotal = 0;
    lifecycle.items.forEach(function (it) {
      var r = cur ? it.req[cur.id] : 'none';
      if (r === 'must') {
        mustTotal++;
        if (it.progress[cur.id] === 'done') mustDone++;
      } else if (r === 'optional') optTotal++;
    });
    return {
      currentIndex: idx,
      stageCount: lifecycle.stages.length,
      currentId: cur ? cur.id : '',
      currentName: cur ? cur.name : '',
      mustTotal: mustTotal,
      mustDone: mustDone,
      optTotal: optTotal,
    };
  }

  /** 新增交付物的默认要求：默认全不需要，仅当前阶段设为必须 */
  function blankReq(lifecycle, stageId) {
    var req = {};
    lifecycle.stages.forEach(function (s) {
      req[s.id] = s.id === stageId ? 'must' : 'none';
    });
    return req;
  }

  function blankProgress(lifecycle) {
    var p = {};
    lifecycle.stages.forEach(function (s) {
      p[s.id] = 'todo';
    });
    return p;
  }

  return {
    MAX_NAME: MAX_NAME,
    MAX_DESC: MAX_DESC,
    defaultTemplate: defaultTemplate,
    defaultReqArray: defaultReqArray,
    normalizeTemplate: normalizeTemplate,
    ensureTemplate: ensureTemplate,
    buildLifecycle: buildLifecycle,
    normalizeLifecycle: normalizeLifecycle,
    ensureLifecycle: ensureLifecycle,
    nextReq: nextReq,
    nextProg: nextProg,
    summary: summary,
    blankReq: blankReq,
    blankProgress: blankProgress,
  };
});
