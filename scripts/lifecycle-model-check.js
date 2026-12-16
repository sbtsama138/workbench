'use strict';

/**
 * 首页生命周期模型 + 16949 旧键迁移 · 纯 Node 用例（临时目录，不弹窗口、不碰真实数据）
 * ---------------------------------------------------------------
 * 运行：node scripts/lifecycle-model-check.js
 * 覆盖：16949 检查表旧键 deliverableTemplate → template16949 迁移（仅旧键 / 新旧并存 / 空表保留 / 幂等）；
 *       默认阶段日期（6 段 × 14 天从 today 顺排）、缺/非法日期补齐、normalize / ensureLifecycle 幂等；
 *       当前阶段自动判定（区间内 / 重叠 / 空档 / 早于全部 / 晚于全部）、summary 统计；
 *       阶段拖拽重排（保留时长、从最早开始日顺延、无间隙、id 保留）、新增默认区间、阶段起止校验；
 *       删除/新增阶段后 req / progress 按 stageId 保留与清理；store.migrate 集成与幂等。
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-lc-model-'));
process.env.WB_DATA_DIR = path.join(tmpRoot, 'data');

const ROOT = path.resolve(__dirname, '..');
const LM = require(path.join(ROOT, 'src', 'modules', 'home', 'lifecycle-model.js'));
const store = require(path.join(ROOT, 'lib', 'store.js'));

let pass = 0;
let fail = 0;
function ok(name, cond, detail) {
  if (cond) {
    pass++;
    console.log('  ok  ' + name);
  } else {
    fail++;
    console.log('  FAIL ' + name + (detail === undefined ? '' : ' → ' + JSON.stringify(detail)));
  }
}
function eq(name, actual, expected) {
  ok(name, JSON.stringify(actual) === JSON.stringify(expected), { actual, expected });
}
function section(title) {
  console.log('[' + title + ']');
}
function stagesOf(rows) {
  return rows.map(function (s) {
    return { id: s.id, name: s.name, start: s.start, end: s.end };
  });
}
function blankLc(rows) {
  var groups = [{ id: 'tg_a', code: 'A', name: '客户技术要求' }];
  var items = [
    { id: 'ti_1', groupId: 'tg_a', name: '人机', desc: '', req: {}, progress: {} },
    { id: 'ti_2', groupId: 'tg_a', name: '法规', desc: '', req: {}, progress: {} },
  ];
  rows.forEach(function (s) {
    items[0].req[s.id] = 'must';
    items[0].progress[s.id] = 'doing';
    items[1].req[s.id] = 'optional';
    items[1].progress[s.id] = 'todo';
  });
  return { stages: stagesOf(rows), groups: groups, items: items };
}

function main() {
  // ---------- 1. 16949 检查表与旧键迁移 ----------
  section('1 16949 检查表默认值与旧键迁移');
  const tpl = LM.defaultTemplate16949();
  eq('默认检查表 5 类 31 项', [tpl.groups.length, tpl.items.length], [5, 31]);
  eq('A 类 9 项，E 类 3 项', [tpl.items.filter((it) => it.groupId === 'tg_a').length, tpl.items.filter((it) => it.groupId === 'tg_e').length], [9, 3]);
  const empty = { groups: [], items: [] };
  eq('合法空检查表原样保留（不还原默认）', LM.normalizeTemplate16949(empty), empty);
  eq('缺省/非法补默认 5 类 31 项', [LM.normalizeTemplate16949(undefined).items.length, LM.normalizeTemplate16949({ groups: 'x' }).items.length], [31, 31]);
  eq('req 非法长度/取值回落默认数组', LM.normalizeTemplate16949({ groups: [{ id: 'g1', code: 'A', name: 'G' }], items: [{ id: 'i1', groupId: 'g1', name: 'N', req: ['must'] }] }).items[0].req, LM.defaultReqArray16949());

  const customOld = { groups: [{ id: 'g9', code: 'Z', name: '自定义' }], items: [{ id: 'i9', groupId: 'g9', name: '旧项', desc: 'd', req: LM.defaultReqArray16949() }] };
  const s1 = { deliverableTemplate: JSON.parse(JSON.stringify(customOld)) };
  ok('仅旧键：迁移返回 changed=true', LM.ensureTemplate16949(s1) === true);
  ok('仅旧键：旧键已删除', !Object.prototype.hasOwnProperty.call(s1, 'deliverableTemplate'));
  eq('仅旧键：值搬到 template16949 且保留自定义内容', s1.template16949, customOld);
  eq('仅旧键：二次调用幂等（false）', LM.ensureTemplate16949(s1), false);

  const s2 = { deliverableTemplate: customOld, template16949: { groups: [], items: [] } };
  ok('新旧并存：返回 changed=true 且删旧键', LM.ensureTemplate16949(s2) === true && !('deliverableTemplate' in s2));
  eq('新旧并存：以新键（合法空表）为准', s2.template16949, empty);
  eq('新旧并存：二次调用幂等', LM.ensureTemplate16949(s2), false);

  const s3 = {};
  ok('都没有：补默认检查表并返回 true', LM.ensureTemplate16949(s3) === true);
  eq('都没有：默认 5 类 31 项', [s3.template16949.groups.length, s3.template16949.items.length], [5, 31]);
  eq('都没有：二次调用 false', LM.ensureTemplate16949(s3), false);

  const s4 = { deliverableTemplate: { groups: '坏' } };
  ok('旧键值非法：迁移后 normalize 补默认（一次 changed）', LM.ensureTemplate16949(s4) === true && !('deliverableTemplate' in s4));
  eq('旧键值非法：新键为默认 31 项', s4.template16949.items.length, 31);
  eq('旧键值非法：二次调用幂等', LM.ensureTemplate16949(s4), false);

  // ---------- 2. 默认阶段日期与补齐 ----------
  section('2 默认阶段日期与旧数据补齐');
  const lc = LM.buildLifecycle(tpl, '2026-03-01');
  eq('默认 6 阶段 / 31 项 / 不输出 currentStageId', [lc.stages.length, lc.items.length, 'currentStageId' in lc], [6, 31, false]);
  eq(
    '默认阶段从 today 起各 14 天首尾相接',
    lc.stages.map((s) => [s.id, s.start, s.end]),
    [
      ['st0', '2026-03-01', '2026-03-14'],
      ['st1', '2026-03-15', '2026-03-28'],
      ['st2', '2026-03-29', '2026-04-11'],
      ['st3', '2026-04-12', '2026-04-25'],
      ['st4', '2026-04-26', '2026-05-09'],
      ['st5', '2026-05-10', '2026-05-23'],
    ]
  );
  ok('阶段首尾相接无重叠无空档', lc.stages.every((s, i, arr) => i === 0 || arr[i - 1].end < s.start && LM.addDays(arr[i - 1].end, 1) === s.start));
  eq('每个交付物 req/progress 覆盖 6 阶段', [Object.keys(lc.items[0].req).length, Object.keys(lc.items[0].progress).length, lc.items.every((it) => it.progress.st0 === 'todo')], [6, 6, true]);

  const oldLc = {
    stages: [{ id: 'a', name: '旧A' }, { id: 'b', name: '旧B' }],
    currentStageId: 'a',
    groups: [{ id: 'g1', code: 'A', name: '类' }],
    items: [{ id: 'i1', groupId: 'g1', name: '项', req: { a: 'must' }, progress: { a: 'done' } }],
  };
  const normOld = LM.normalizeLifecycle(oldLc, tpl, '2026-03-01');
  eq('旧项目缺日期：按 today 锚点每阶段 14 天补齐', normOld.stages.map((s) => [s.start, s.end]), [['2026-03-01', '2026-03-14'], ['2026-03-15', '2026-03-28']]);
  eq('旧项目清理 currentStageId、保留按 stageId 的 req/progress', ['currentStageId' in normOld, normOld.items[0].req.a, normOld.items[0].progress.a, normOld.items[0].req.b], [false, 'must', 'done', 'none']);
  const oldProject = { lifecycle: JSON.parse(JSON.stringify(oldLc)) };
  ok('ensureLifecycle 旧项目：首次 changed=true 并写入日期、清 currentStageId', LM.ensureLifecycle(oldProject, tpl, '2026-03-01') === true && oldProject.lifecycle.stages[0].start === '2026-03-01' && !('currentStageId' in oldProject.lifecycle));
  eq('ensureLifecycle 二次幂等（false）', LM.ensureLifecycle(oldProject, tpl, '2026-03-01'), false);
  eq('normalizeLifecycle 幂等（stable 相等）', JSON.stringify(LM.normalizeLifecycle(normOld, tpl, '2026-03-01')), JSON.stringify(normOld));

  const badDates = LM.normalizeLifecycle(
    {
      stages: [
        { id: 'x', name: 'X', start: '2026-02-30', end: 'bad' },
        { id: 'y', name: 'Y', start: '2026-04-10', end: '2026-04-01' },
        { id: 'z', name: 'Z', start: '2026-05-01', end: '2026-05-03' },
        { id: 'w', name: 'W', start: 'bad', end: '2026-06-10' },
      ],
      groups: [{ id: 'g1', code: 'A', name: '类' }],
      items: [],
    },
    tpl,
    '2026-03-01'
  );
  eq(
    '非法日历日期/反向区间/仅一端日期都被规范化',
    badDates.stages.map((s) => [s.id, s.start, s.end]),
    [
      ['x', '2026-03-01', '2026-03-14'],
      ['y', '2026-04-10', '2026-04-23'],
      ['z', '2026-05-01', '2026-05-03'],
      ['w', '2026-05-28', '2026-06-10'],
    ]
  );
  ok('日期工具：闰年/跨月/合法校验', LM.addDays('2024-02-28', 1) === '2024-02-29' && LM.addDays('2024-02-28', 2) === '2024-03-01' && LM.isValidDate('2024-02-29') === true && LM.isValidDate('2025-02-29') === false && LM.isValidDate('2026-13-01') === false && LM.isValidDate('2026-1-1') === false && LM.addDays('2026-12-31', 1) === '2027-01-01');

  // ---------- 3. 当前阶段自动判定 ----------
  section('3 当前阶段自动判定与汇总');
  const seqLc = blankLc([
    { id: 'A', name: 'A', start: '2026-01-01', end: '2026-01-10' },
    { id: 'B', name: 'B', start: '2026-01-11', end: '2026-01-20' },
    { id: 'C', name: 'C', start: '2026-01-25', end: '2026-01-31' },
  ]);
  eq('早于全部取第一个', LM.currentStage(seqLc, '2025-12-31').id, 'A');
  eq('区间起点/终点含端点', [LM.currentStage(seqLc, '2026-01-01').id, LM.currentStage(seqLc, '2026-01-10').id, LM.currentStage(seqLc, '2026-01-11').id, LM.currentStage(seqLc, '2026-01-20').id], ['A', 'A', 'B', 'B']);
  eq('空档取最近已开始阶段', [LM.currentStage(seqLc, '2026-01-21').id, LM.currentStage(seqLc, '2026-01-24').id], ['B', 'B']);
  eq('晚于全部取最后一个', [LM.currentStage(seqLc, '2026-01-31').id, LM.currentStage(seqLc, '2026-02-05').id], ['C', 'C']);

  const overlapLc = blankLc([
    { id: 'X', name: 'X', start: '2026-01-01', end: '2026-01-20' },
    { id: 'Y', name: 'Y', start: '2026-01-10', end: '2026-01-28' },
    { id: 'Z', name: 'Z', start: '2026-01-15', end: '2026-01-18' },
  ]);
  eq('重叠区间取最近开始者（按开始日期）', [LM.currentStage(overlapLc, '2026-01-05').id, LM.currentStage(overlapLc, '2026-01-12').id, LM.currentStage(overlapLc, '2026-01-16').id, LM.currentStage(overlapLc, '2026-01-19').id], ['X', 'Y', 'Z', 'Y']);
  eq('重叠时晚于全部取结束最晚者', LM.currentStage(overlapLc, '2026-02-01').id, 'Y');
  eq('开始日期相同取靠后阶段', LM.currentStage(blankLc([{ id: 'P', name: 'P', start: '2026-01-01', end: '2026-01-10' }, { id: 'Q', name: 'Q', start: '2026-01-01', end: '2026-01-10' }]), '2026-01-05').id, 'Q');

  const sum0 = LM.summary(seqLc, '2026-01-05');
  eq('summary 当前阶段 A：must 1 项进行中 → 完成 0；可选 1 项', [sum0.currentId, sum0.currentName, sum0.currentIndex, sum0.stageCount, sum0.mustTotal, sum0.mustDone, sum0.optTotal], ['A', 'A', 0, 3, 1, 0, 1]);
  const doneLc = JSON.parse(JSON.stringify(seqLc));
  doneLc.items[0].progress.A = 'done';
  const sumDone = LM.summary(doneLc, '2026-01-05');
  eq('summary 当前阶段必须项已交付数随进度变化', [sumDone.mustTotal, sumDone.mustDone], [1, 1]);
  const sumB = LM.summary(seqLc, '2026-01-15');
  eq('summary 切到 B（今天自动判定，含空档也取 B）', [sumB.currentId, sumB.currentIndex, LM.summary(seqLc, '2026-01-23').currentId], ['B', 1, 'B']);
  const noDateSum = LM.summary({ stages: [], items: [] }, '2026-01-01');
  eq('空阶段 summary 不抛错', [noDateSum.currentIndex, noDateSum.stageCount, noDateSum.currentId, noDateSum.currentName], [0, 0, '', '']);

  // ---------- 4. 阶段校验、新增默认区间、拖拽重排 ----------
  section('4 阶段校验 / 新增默认区间 / 拖拽重排');
  eq('stageRangeError：合法返回空串', LM.stageRangeError('2026-01-01', '2026-01-14'), '');
  ok('stageRangeError：格式非法', LM.stageRangeError('2026-1-1', '2026-01-14').indexOf('YYYY-MM-DD') !== -1 && LM.stageRangeError('2026-02-30', '2026-03-01').indexOf('YYYY-MM-DD') !== -1);
  ok('stageRangeError：结束早于开始', LM.stageRangeError('2026-01-14', '2026-01-13').indexOf('不能早于') !== -1);
  eq('同日阶段合法（耗时 1 天）', [LM.stageRangeError('2026-01-14', '2026-01-14'), LM.durationDays({ start: '2026-01-14', end: '2026-01-14' })], ['', 1]);
  eq(
    '阶段校验：年份限 1970–2100，越界（1969/2101/0100/9999）均拒绝',
    [LM.isValidDate('1969-12-31'), LM.isValidDate('2101-01-01'), LM.isValidDate('0100-01-01'), LM.isValidDate('9999-12-31'), LM.isValidDate('1970-01-01'), LM.isValidDate('2100-12-31')],
    [false, false, false, false, true, true]
  );
  ok(
    '阶段校验：年份越界返回中文可读提示且保留 YYYY-MM-DD',
    LM.stageRangeError('1969-12-31', '1970-01-05').indexOf('1970–2100') !== -1 &&
      LM.stageRangeError('2101-01-01', '2101-01-05').indexOf('YYYY-MM-DD') !== -1 &&
      LM.stageRangeError('0100-01-01', '0100-01-05').indexOf('YYYY-MM-DD') !== -1 &&
      LM.stageRangeError('9999-12-31', '9999-12-31').indexOf('1970–2100') !== -1
  );
  ok(
    '小年份补零：非法年份计算返回空/NaN，合法日期始终输出四位年份',
    LM.addDays('0100-01-01', 1) === '' &&
      LM.addDays('0999-12-31', 1) === '' &&
      LM.addDays('9999-12-31', 1) === '' &&
      Number.isNaN(LM.daysBetween('0100-01-01', '0100-01-10')) &&
      LM.addDays('1970-01-03', -6) === '1970-01-01' &&
      LM.addDays('2100-12-30', 6) === '2100-12-31' &&
      /^\d{4}-\d{2}-\d{2}$/.test(LM.addDays('1970-01-01', 10)) &&
      LM.buildLifecycle(tpl, '0100-01-01').stages[0].start !== '100-01-01' &&
      /^\d{4}-\d{2}-\d{2}$/.test(LM.buildLifecycle(tpl, '0100-01-01').stages[0].start)
  );
  ok(
    '跨度上限：1970-01-01~2100-12-31 超长被拒并提示 3660 天',
    LM.stageRangeError('1970-01-01', '2100-12-31').indexOf('3660') !== -1 &&
      LM.stageRangeError('2000-01-01', LM.addDays('2000-01-01', 3660)).indexOf('3660') !== -1
  );
  eq(
    '跨度上限边界：恰好 3660 天与年份端点（1970/2100）合法通过',
    [
      LM.stageRangeError('2000-01-01', LM.addDays('2000-01-01', 3659)),
      LM.stageRangeError('1970-01-01', '1980-01-01'),
      LM.stageRangeError('1970-01-01', '1970-01-01'),
      LM.stageRangeError('2100-12-31', '2100-12-31'),
      LM.durationDays({ start: '1970-01-01', end: '1970-01-01' }),
    ],
    ['', '', '', '', 1]
  );
  eq('nextStageRange：从最后阶段 end+1 起 14 天', LM.nextStageRange(seqLc, '2026-02-01'), { start: '2026-02-01', end: '2026-02-14' });

  const ganttLc = blankLc([
    { id: 'A', name: 'A', start: '2026-01-05', end: '2026-01-08' },
    { id: 'B', name: 'B', start: '2026-01-10', end: '2026-01-24' },
    { id: 'C', name: 'C', start: '2026-02-01', end: '2026-02-03' },
  ]);
  const reordered = LM.reorderStages(ganttLc.stages, ['C', 'A', 'B']);
  eq(
    '重排 [C,A,B]：从最早开始日 01-05 起按原时长顺延无间隙',
    reordered.map((s) => [s.id, s.start, s.end]),
    [
      ['C', '2026-01-05', '2026-01-07'],
      ['A', '2026-01-08', '2026-01-11'],
      ['B', '2026-01-12', '2026-01-26'],
    ]
  );
  eq('重排保留各阶段时长', reordered.map((s) => LM.durationDays(s)), [3, 4, 15]);
  ok('重排后首尾相接', reordered.every((s, i, arr) => i === 0 || LM.addDays(arr[i - 1].end, 1) === s.start));
  const movedLc = Object.assign({}, ganttLc, { stages: reordered });
  const movedNorm = LM.normalizeLifecycle(movedLc, tpl, '2026-01-05');
  eq('重排后 req/progress 按 stageId 保留（item0 全 must/doing）', [movedNorm.items[0].req.C, movedNorm.items[0].progress.A, movedNorm.items[1].req.B], ['must', 'doing', 'optional']);
  eq('重排未知/缺失 id 容错：忽略未知、漏掉的按原顺序补末尾', LM.reorderStages(ganttLc.stages, ['X', 'B', 'B']).map((s) => s.id), ['B', 'A', 'C']);
  eq('空阶段重排返回空数组', LM.reorderStages([], ['a']), []);
  eq('重排不修改传入原阶段对象', ganttLc.stages.map((s) => s.start), ['2026-01-05', '2026-01-10', '2026-02-01']);

  // 删除阶段后规范化清理键；新增阶段只给新键默认值
  const cut = blankLc([
    { id: 'A', name: 'A', start: '2026-01-05', end: '2026-01-08' },
    { id: 'B', name: 'B', start: '2026-01-10', end: '2026-01-24' },
  ]);
  cut.items[0].progress.A = 'done';
  cut.items[1].req.B = 'optional';
  const removed = JSON.parse(JSON.stringify(cut));
  removed.stages = removed.stages.filter((s) => s.id !== 'B');
  const removedNorm = LM.normalizeLifecycle(removed, tpl, '2026-01-05');
  eq('删除阶段后对应 req/progress 键被清理且不残留', ['B' in removedNorm.items[0].req, 'B' in removedNorm.items[0].progress, 'B' in removedNorm.items[1].req], [false, false, false]);
  eq('删除阶段后剩余阶段的数据保留', [removedNorm.items[0].req.A, removedNorm.items[0].progress.A], ['must', 'done']);
  const added = JSON.parse(JSON.stringify(cut));
  added.stages.push({ id: 'NEW', name: '新阶段', start: '2026-01-25', end: '2026-02-07' });
  const addedNorm = LM.normalizeLifecycle(added, tpl, '2026-01-05');
  eq('新增阶段在已有条目上补齐默认 req=none / progress=todo', [addedNorm.items[0].req.NEW, addedNorm.items[0].progress.NEW, addedNorm.items[1].req.NEW], ['none', 'todo', 'none']);
  eq('blankReq 仅当前阶段必须、其余不需要；blankProgress 全未开始', [LM.blankReq(addedNorm, 'NEW'), LM.blankProgress(addedNorm)], [{ A: 'none', B: 'none', NEW: 'must' }, { A: 'todo', B: 'todo', NEW: 'todo' }]);
  eq('nextReq / nextProg 三态循环闭环', [LM.nextReq('must'), LM.nextReq('optional'), LM.nextReq('none'), LM.nextProg('todo'), LM.nextProg('doing'), LM.nextProg('done')], ['optional', 'none', 'must', 'doing', 'done', 'todo']);

  // ---------- 5. store.migrate 集成（旧键 + 旧 lifecycle） ----------
  section('5 store.migrate 集成与幂等');
  const legacy = {
    version: store.DATA_VERSION,
    activeProjectId: 'p1',
    savedAt: 1,
    settings: {
      mindmap: { currentColor: '#2563eb', normalColor: '#eef2f7' },
      project: { dockOrder: ['settings'] },
      standardTrees: require(path.join(ROOT, 'lib', 'tree-preset.js')).defaultStandardTrees(),
      newProjectPreset: { sections: [] },
      deliverableTemplate: { groups: [{ id: 'g9', code: 'Z', name: '旧自定义' }], items: [] },
    },
    layout: { home: { panels: { mindmap: { span: 12, height: 600 }, overdue: { span: 12, height: 240 } } } },
    projects: [
      {
        id: 'p1',
        name: '旧项目',
        createdAt: 1,
        fields: [],
        stages: [],
        links: [],
        sections: [],
        tags: [],
        lifecycle: {
          stages: [{ id: 's0', name: '旧阶段一' }, { id: 's1', name: '旧阶段二' }],
          currentStageId: 's0',
          groups: [{ id: 'g1', code: 'A', name: '类' }],
          items: [{ id: 'i1', groupId: 'g1', name: '项', req: { s0: 'must' }, progress: { s0: 'done' } }],
        },
      },
    ],
  };
  const mig1 = store.migrate(JSON.parse(JSON.stringify(legacy)));
  ok('migrate：旧键迁移到 template16949 并删旧键，保留自定义内容', mig1.changed === true && !('deliverableTemplate' in mig1.data.settings) && mig1.data.settings.template16949.groups[0].name === '旧自定义');
  ok('migrate：旧项目阶段补齐 YYYY-MM-DD 且清理 currentStageId', mig1.data.projects[0].lifecycle.stages.every((s) => LM.isValidDate(s.start) && LM.isValidDate(s.end) && s.end >= s.start) && !('currentStageId' in mig1.data.projects[0].lifecycle));
  eq('migrate：dirty 后数据仍通过 validateShape', store.validateShape(mig1.data), null);
  eq('migrate 二次幂等（changed=false）', store.migrate(JSON.parse(JSON.stringify(mig1.data))).changed, false);
  eq('migrate：项目条目按 stageId 保留旧数据', [mig1.data.projects[0].lifecycle.items[0].req.s0, mig1.data.projects[0].lifecycle.items[0].progress.s0, mig1.data.projects[0].lifecycle.items[0].req.s1], ['must', 'done', 'none']);
  eq('migrate：旧项目阶段日期锚定今天（默认 today）', mig1.data.projects[0].lifecycle.stages[0].start, LM.todayStr());
  const def = store.defaultData();
  eq('defaultData 使用 template16949 且 5 类 31 项', [Object.prototype.hasOwnProperty.call(def.settings, 'template16949'), Object.prototype.hasOwnProperty.call(def.settings, 'deliverableTemplate'), def.settings.template16949.groups.length, def.settings.template16949.items.length], [true, false, 5, 31]);

  // 写盘路径：load 自动迁移并落盘为新键
  const dir = process.env.WB_DATA_DIR;
  fs.mkdirSync(dir, { recursive: true });
  const inst = store.init({ getPath: () => dir });
  fs.writeFileSync(inst.file, JSON.stringify(legacy), 'utf8');
  const loaded = inst.load();
  eq('load 读取旧键数据成功、未触发恢复流程', [loaded.ok, !!loaded.recovered], [true, false]);
  const disk = JSON.parse(fs.readFileSync(inst.file, 'utf8'));
  ok('落盘文件：新键存在、旧键删除、项目日期已补齐', !!disk.settings.template16949 && !('deliverableTemplate' in disk.settings) && LM.isValidDate(disk.projects[0].lifecycle.stages[0].start));
  ok('落盘文件未产生损坏归档', !fs.readdirSync(dir).some((f) => f.indexOf('.corrupt-') !== -1));
}

try {
  main();
} catch (e) {
  fail++;
  console.log('FAIL 用例执行异常 → ' + (e && e.stack ? e.stack : e));
} finally {
  try {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  } catch (_) {}
}
console.log('');
if (fail) {
  console.log('失败 ' + fail + ' 项，通过 ' + pass + ' 项');
  process.exit(1);
}
console.log('全部通过：' + pass + ' 项');
