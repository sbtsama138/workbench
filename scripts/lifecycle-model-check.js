'use strict';

/**
 * 首页生命周期模型 + 16949 旧键迁移 · 纯 Node 用例（临时目录，不弹窗口、不碰真实数据）
 * ---------------------------------------------------------------
 * 运行：node scripts/lifecycle-model-check.js
 * 覆盖：16949 检查表旧键 deliverableTemplate → template16949 迁移（仅旧键 / 新旧并存 / 空表保留 / 幂等 / 剥离 req）；
 *       默认阶段（6 段 × 14 天从 today 顺排 + 色板默认色）、阶段颜色规范化与排序、缺/非法日期补齐；
 *       旧 item req/progress → 独立 start/end/status 迁移（推导 / 回退 / 保留已有合法值）与幂等；
 *       当前阶段自动判定（区间内 / 重叠 / 空档 / 早于全部 / 晚于全部）、summary 与 itemDefaults；
 *       阶段与交付物起止校验（独立文案、跨度 3660 上限）、拖期 dragRange 边界、阶段改期不联动条目；
 *       store.migrate 集成与幂等；甘特时间轴自适应刻度（全跨度日/月标签可读或合理隐藏、保留节点钩子）。
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-lc-model-'));
process.env.WB_DATA_DIR = path.join(tmpRoot, 'data');

const ROOT = path.resolve(__dirname, '..');
const LM = require(path.join(ROOT, 'src', 'modules', 'home', 'lifecycle-model.js'));
const dates = require(path.join(ROOT, 'src', 'modules', 'home', 'lifecycle-dates.js'));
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
function item(id, start, end, status) {
  return { id: id, groupId: 'tg_a', name: '项' + id, desc: '', start: start, end: end, status: status };
}
function blankLc(rows) {
  var groups = [{ id: 'tg_a', code: 'A', name: '客户技术要求' }];
  return { stages: rows, groups: groups, items: [item('i1', rows[0].start, rows[0].start, 'todo')] };
}

function main() {
  // ---------- 1. 16949 检查表与旧键迁移 ----------
  section('1 16949 检查表默认值与旧键迁移');
  const tpl = LM.defaultTemplate16949();
  eq('默认检查表 5 类 31 项', [tpl.groups.length, tpl.items.length], [5, 31]);
  eq('A 类 9 项，E 类 3 项', [tpl.items.filter((it) => it.groupId === 'tg_a').length, tpl.items.filter((it) => it.groupId === 'tg_e').length], [9, 3]);
  ok('默认检查项不含 req 字段', tpl.items.every((it) => !('req' in it) && Object.keys(it).sort().join(',') === 'desc,groupId,id,name'));
  const empty = { groups: [], items: [] };
  eq('合法空检查表原样保留（不还原默认）', LM.normalizeTemplate16949(empty), empty);
  eq('缺省/非法补默认 5 类 31 项', [LM.normalizeTemplate16949(undefined).items.length, LM.normalizeTemplate16949({ groups: 'x' }).items.length], [31, 31]);
  const stripOld = LM.normalizeTemplate16949({ groups: [{ id: 'g1', code: 'A', name: 'G' }], items: [{ id: 'i1', groupId: 'g1', name: 'N', desc: 'D', req: ['must', 'none'] }] });
  eq('旧模板项 req 数组被剥离，其余字段保留', stripOld.items[0], { id: 'i1', groupId: 'g1', name: 'N', desc: 'D' });

  const customOld = { groups: [{ id: 'g9', code: 'Z', name: '自定义' }], items: [{ id: 'i9', groupId: 'g9', name: '旧项', desc: 'd' }] };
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

  // ---------- 2. 默认阶段 / 颜色 / 日期工具 ----------
  section('2 默认阶段、色板颜色与日期工具');
  const lc = LM.buildLifecycle(tpl, '2026-03-01');
  eq('默认 6 阶段 / 31 项 / 不输出 currentStageId', [lc.stages.length, lc.items.length, 'currentStageId' in lc], [6, 31, false]);
  eq(
    '默认阶段从 today 起各 14 天首尾相接，颜色按色板顺序',
    lc.stages.map((s) => [s.id, s.start, s.end, s.color]),
    [
      ['st0', '2026-03-01', '2026-03-14', LM.STAGE_PALETTE[0]],
      ['st1', '2026-03-15', '2026-03-28', LM.STAGE_PALETTE[1]],
      ['st2', '2026-03-29', '2026-04-11', LM.STAGE_PALETTE[2]],
      ['st3', '2026-04-12', '2026-04-25', LM.STAGE_PALETTE[3]],
      ['st4', '2026-04-26', '2026-05-09', LM.STAGE_PALETTE[4]],
      ['st5', '2026-05-10', '2026-05-23', LM.STAGE_PALETTE[5]],
    ]
  );
  ok('色板前 5 色覆盖红/蓝/黄/绿/深色且互不相同', LM.STAGE_PALETTE.length >= 8 && new Set(LM.STAGE_PALETTE.slice(0, 5)).size === 5);
  ok('默认交付物：start/end = 首阶段区间、status=todo、无 req/progress', lc.items.every((it) => it.start === '2026-03-01' && it.end === '2026-03-14' && it.status === 'todo' && !('req' in it) && !('progress' in it)));
  eq('itemDefaults 取自然首阶段区间且状态未开始', LM.itemDefaults(lc), { start: '2026-03-01', end: '2026-03-14', status: 'todo' });
  eq('itemDefaults 无阶段时回退 14 天且状态未开始', LM.itemDefaults({ stages: [] }, '2026-03-01'), { start: '2026-03-01', end: '2026-03-14', status: 'todo' });
  ok('颜色工具：合法 #rrggbb 校验与规范化', LM.isHexColor('#3B82F6') === true && LM.isHexColor('#3b82f6') === true && LM.isHexColor('3b82f6') === false && LM.isHexColor('#3b82f') === false && LM.isHexColor('#3b82f6ff') === false && LM.normalizeColor('#3B82F6', '#000000') === '#3b82f6' && LM.normalizeColor('bad', '#AA0000') === '#aa0000' && LM.normalizeColor(null, null) === LM.STAGE_PALETTE[0]);
  eq('nextStageColor 取色板下一色（6 阶段后为第 7 色，循环）', [LM.nextStageColor(lc), LM.nextStageColor({ stages: new Array(LM.STAGE_PALETTE.length).fill({}) }), LM.nextStageColor({})], [LM.STAGE_PALETTE[6], LM.STAGE_PALETTE[0], LM.STAGE_PALETTE[0]]);
  eq('stageInk：浅黄用深字、深蓝/深绿用白字', [LM.stageInk('#eab308'), LM.stageInk('#3b82f6'), LM.stageInk('#1f9d63'), LM.stageInk('bad') !== ''], ['#1f2937', '#ffffff', '#ffffff', true]);
  eq('sortStages 按 start→end 自然排序且不改传入数组', (() => { const arr = [{ id: 'b', start: '2026-02-01', end: '2026-02-05' }, { id: 'a', start: '2026-01-01', end: '2026-01-20' }, { id: 'c', start: '2026-01-01', end: '2026-01-10' }]; const out = LM.sortStages(arr).map((s) => s.id); return out.join(',') + '|' + arr.map((s) => s.id).join(','); })(), 'c,a,b|b,a,c');

  const oldLc = {
    stages: [{ id: 'a', name: '旧A' }, { id: 'b', name: '旧B' }],
    currentStageId: 'a',
    groups: [{ id: 'g1', code: 'A', name: '类' }],
    items: [{ id: 'i1', groupId: 'g1', name: '项', req: { a: 'must', b: 'optional' }, progress: { a: 'done', b: 'done' } }],
  };
  const normOld = LM.normalizeLifecycle(oldLc, tpl, '2026-03-01');
  eq('旧项目缺日期：按 today 锚点每阶段 14 天补齐并补默认色', normOld.stages.map((s) => [s.start, s.end, s.color]), [['2026-03-01', '2026-03-14', LM.STAGE_PALETTE[0]], ['2026-03-15', '2026-03-28', LM.STAGE_PALETTE[1]]]);
  eq('旧项目清理 currentStageId、req/progress 转独立 start/end/status', normOld.items[0], { id: 'i1', groupId: 'g1', name: '项', desc: '', start: '2026-03-01', end: '2026-03-28', status: 'done' });
  ok('旧项目不再输出 currentStageId / req / progress', !('currentStageId' in normOld) && !('req' in normOld.items[0]) && !('progress' in normOld.items[0]));
  const oldProject = { lifecycle: JSON.parse(JSON.stringify(oldLc)) };
  ok('ensureLifecycle 旧项目：首次 changed=true 并写回日期、颜色与条目', LM.ensureLifecycle(oldProject, tpl, '2026-03-01') === true && oldProject.lifecycle.stages[0].start === '2026-03-01' && oldProject.lifecycle.items[0].start === '2026-03-01' && oldProject.lifecycle.items[0].status === 'done');
  eq('ensureLifecycle 二次幂等（false）', LM.ensureLifecycle(oldProject, tpl, '2026-03-01'), false);
  eq('normalizeLifecycle 幂等（stable 相等）', JSON.stringify(LM.normalizeLifecycle(normOld, tpl, '2026-03-01')), JSON.stringify(normOld));

  const badDates = LM.normalizeLifecycle(
    {
      stages: [
        { id: 'x', name: 'X', start: '2026-02-30', end: 'bad' },
        { id: 'y', name: 'Y', start: '2026-04-10', end: '2026-04-01' },
        { id: 'z', name: 'Z', start: '2026-05-01', end: '2026-05-03', color: '#ABCDEF' },
        { id: 'w', name: 'W', start: 'bad', end: '2026-06-10', color: 'bad-color' },
      ],
      groups: [{ id: 'g1', code: 'A', name: '类' }],
      items: [],
    },
    tpl,
    '2026-03-01'
  );
  eq(
    '非法日历日期/反向区间/仅一端日期都被规范化；颜色非法补默认色、合法转小写',
    badDates.stages.map((s) => [s.id, s.start, s.end, s.color]),
    [
      ['x', '2026-03-01', '2026-03-14', LM.STAGE_PALETTE[0]],
      ['y', '2026-04-10', '2026-04-23', LM.STAGE_PALETTE[1]],
      ['z', '2026-05-01', '2026-05-03', '#abcdef'],
      ['w', '2026-05-28', '2026-06-10', LM.STAGE_PALETTE[3]],
    ]
  );
  const longStage = LM.normalizeLifecycle({ stages: [{ id: 'l', name: 'L', start: '2000-01-01', end: '2020-01-01' }], groups: [{ id: 'g', code: 'A', name: 'G' }], items: [] }, tpl, '2026-03-01');
  ok('旧阶段超长跨度在规范化时收敛到 3660 天上限', LM.daysBetween(longStage.stages[0].start, longStage.stages[0].end) + 1 === 3660);
  ok('日期工具：闰年/跨月/合法校验（lifecycle-dates 独立导出）', dates.addDays('2024-02-28', 1) === '2024-02-29' && dates.addDays('2024-02-28', 2) === '2024-03-01' && dates.isValidDate('2024-02-29') === true && dates.isValidDate('2025-02-29') === false && dates.isValidDate('2026-13-01') === false && dates.isValidDate('2026-1-1') === false && dates.addDays('2026-12-31', 1) === '2027-01-01');

  // ---------- 3. 交付物旧数据迁移规则 ----------
  section('3 旧交付物 req/progress → start/end/status 迁移');
  const migStages = [
    { id: 'a', name: 'A', start: '2026-01-01', end: '2026-01-10' },
    { id: 'b', name: 'B', start: '2026-01-11', end: '2026-01-20' },
    { id: 'c', name: 'C', start: '2026-01-21', end: '2026-01-31' },
  ];
  const leg = LM.normalizeLifecycle(
    {
      stages: migStages,
      groups: [{ id: 'tg_a', code: 'A', name: '类' }],
      items: [
        { id: 'r1', groupId: 'tg_a', name: '要求 a/b，全 done', req: { a: 'must', b: 'optional', c: 'none' }, progress: { a: 'done', b: 'done', c: 'todo' } },
        { id: 'r2', groupId: 'tg_a', name: '有 doing', req: { a: 'must', b: 'must' }, progress: { a: 'done', b: 'doing' } },
        { id: 'r3', groupId: 'tg_a', name: '无 req', req: {}, progress: { a: 'done', b: 'done' } },
        { id: 'r4', groupId: 'tg_a', name: '全 none', req: { a: 'none', b: 'none', c: 'none' }, progress: { a: 'done' } },
        { id: 'r5', groupId: 'tg_a', name: '仅 c 需要', req: { c: 'optional' }, progress: { c: 'todo' } },
        { id: 'r6', groupId: 'tg_a', name: '全 done 但无可选/必须', req: {}, progress: {} },
        { id: 'r7', groupId: 'tg_a', name: '非法日期但旧 req 可推导', start: 'bad', end: '2026-02-30', req: { b: 'must' }, progress: { b: 'doing' } },
        { id: 'r8', groupId: 'tg_a', name: '已有合法新字段原样保留', start: '2026-02-01', end: '2026-02-05', status: 'doing', req: { a: 'must' }, progress: { a: 'done' } },
        { id: 'r9', groupId: 'tg_a', name: '状态非法回落旧 progress', start: '2026-02-01', end: '2026-02-05', status: 'weird', req: { a: 'must' }, progress: { a: 'done' } },
      ],
    },
    tpl,
    '2026-01-01'
  );
  const byId = {};
  leg.items.forEach((it) => { byId[it.id] = it; });
  eq('req 非 none 阶段最早 start~最晚 end + 所需阶段全 done → 作品 done', [byId.r1.start, byId.r1.end, byId.r1.status], ['2026-01-01', '2026-01-20', 'done']);
  eq('旧 progress 有 doing → doing', [byId.r2.start, byId.r2.end, byId.r2.status], ['2026-01-01', '2026-01-20', 'doing']);
  eq('旧数据无 req → 回退首阶段区间，状态按旧 progress 规则（无可需阶段→todo）', [byId.r3.start, byId.r3.end, byId.r3.status], ['2026-01-01', '2026-01-10', 'todo']);
  eq('旧 req 全 none → 回退首阶段区间', [byId.r4.start, byId.r4.end, byId.r4.status], ['2026-01-01', '2026-01-10', 'todo']);
  eq('仅后段被要求 → 区间按该阶段', [byId.r5.start, byId.r5.end, byId.r5.status], ['2026-01-21', '2026-01-31', 'todo']);
  eq('无旧 progress → todo', byId.r6.status, 'todo');
  eq('start/end 非法但旧 req 可推导 → 用旧 req 推导', [byId.r7.start, byId.r7.end, byId.r7.status], ['2026-01-11', '2026-01-20', 'doing']);
  eq('已有合法 start/end/status 原样保留（不被 req/progress 覆盖）', [byId.r8.start, byId.r8.end, byId.r8.status, 'req' in byId.r8 || 'progress' in byId.r8], ['2026-02-01', '2026-02-05', 'doing', false]);
  eq('start/end 合法但 status 非法 → 由旧 progress 推导', [byId.r9.start, byId.r9.end, byId.r9.status], ['2026-02-01', '2026-02-05', 'done']);
  eq('迁移写回后二次 normalize 幂等', JSON.stringify(LM.normalizeLifecycle(leg, tpl, '2026-01-01')), JSON.stringify(leg));
  ok('迁移后所有条目都只有 id/groupId/name/desc/start/end/status', leg.items.every((it) => Object.keys(it).sort().join(',') === 'desc,end,groupId,id,name,start,status'));
  const farStages = [
    { id: 'a', name: 'A', start: '1970-01-01', end: '1970-01-10' },
    { id: 'b', name: 'B', start: '1980-02-01', end: '1980-02-10' },
  ];
  const far = LM.normalizeLifecycle({ stages: farStages, groups: [{ id: 'tg_a', code: 'A', name: '类' }], items: [{ id: 'f', groupId: 'tg_a', name: 'F', req: { a: 'must', b: 'must' }, progress: { a: 'done', b: 'done' } }] }, tpl, '1970-01-01');
  eq('旧 req 推导跨度超 3660 天（非法）→ 回退首阶段区间且不误判 done', [far.items[0].start, far.items[0].end, far.items[0].status], ['1970-01-01', '1970-01-10', 'done']);
  ok('回退后的交付物区间通过 itemRangeError', LM.itemRangeError(far.items[0].start, far.items[0].end) === '');

  // ---------- 4. 当前阶段自动判定与汇总 ----------
  section('4 当前阶段自动判定与汇总');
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
  eq('summary 当前阶段 A（不含必须项统计字段）', [sum0.currentId, sum0.currentName, sum0.currentIndex, sum0.stageCount, 'mustTotal' in sum0 || 'mustDone' in sum0], ['A', 'A', 0, 3, false]);
  const sumB = LM.summary(seqLc, '2026-01-15');
  eq('summary 切到 B：当前阶段、序号随今天自动判定', [sumB.currentId, sumB.currentIndex, LM.summary(seqLc, '2026-01-23').currentId], ['B', 1, 'B']);
  const unsorted = { stages: [{ id: 'late', name: 'L', start: '2026-02-01', end: '2026-02-10' }, { id: 'early', name: 'E', start: '2026-01-01', end: '2026-01-10' }], groups: [], items: [] };
  eq('未排序阶段按自然日期判定当前与序号（early=1/2）', [LM.summary(unsorted, '2026-01-05').currentId, LM.summary(unsorted, '2026-01-05').currentIndex, LM.summary(unsorted, '2026-02-05').currentIndex], ['early', 0, 1]);
  const noDateSum = LM.summary({ stages: [], items: [] }, '2026-01-01');
  eq('空阶段 summary 不抛错', [noDateSum.currentIndex, noDateSum.stageCount, noDateSum.currentId, noDateSum.currentName], [0, 0, '', '']);

  // ---------- 5. 阶段 / 交付物校验、增删与拖期计算 ----------
  section('5 阶段与交付物校验 / 增删 / 拖期计算');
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
    '阶段跨度上限：超长被拒并提示 3660 天，恰好 3660 与年份端点合法',
    LM.stageRangeError('1970-01-01', '2100-12-31').indexOf('3660') !== -1 &&
      LM.stageRangeError('2000-01-01', LM.addDays('2000-01-01', 3660)).indexOf('3660') !== -1 &&
      LM.stageRangeError('2000-01-01', LM.addDays('2000-01-01', 3659)) === '' &&
      LM.stageRangeError('1970-01-01', '1980-01-01') === '' &&
      LM.stageRangeError('2100-12-31', '2100-12-31') === ''
  );
  eq('itemRangeError：合法（含同日、恰好 3660 天）', [LM.itemRangeError('2026-01-01', '2026-01-14'), LM.itemRangeError('2026-01-14', '2026-01-14'), LM.itemRangeError('2000-01-01', LM.addDays('2000-01-01', 3659))], ['', '', '']);
  eq('itemRangeError：非法日期独立文案', LM.itemRangeError('2026-1-1', '2026-01-14'), '交付物起止日期须为 1970–2100 年间的 YYYY-MM-DD');
  eq('itemRangeError：年份越界独立文案', LM.itemRangeError('1969-12-31', '1970-01-05'), '交付物起止日期须为 1970–2100 年间的 YYYY-MM-DD');
  eq('itemRangeError：结束早于开始独立文案', LM.itemRangeError('2026-01-14', '2026-01-13'), '交付物结束日期不能早于开始日期');
  eq('itemRangeError：跨度超限独立文案', LM.itemRangeError('2000-01-01', LM.addDays('2000-01-01', 3660)), '交付物跨度不能超过 3660 天');
  eq('nextStageRange：从最后阶段 end+1 起 14 天', LM.nextStageRange(seqLc, '2026-02-01'), { start: '2026-02-01', end: '2026-02-14' });
  eq('nextProg 三态循环闭环', [LM.nextProg('todo'), LM.nextProg('doing'), LM.nextProg('done'), LM.nextProg('bad')], ['doing', 'done', 'todo', 'todo']);

  const movedStage = JSON.parse(JSON.stringify(lc));
  movedStage.stages[0].start = '2026-03-05';
  movedStage.stages[0].end = '2026-03-18';
  const afterMoved = LM.normalizeLifecycle(movedStage, tpl, '2026-03-01');
  ok('阶段改期后条目 start/end/status 保持独立不变', afterMoved.items.every((it) => it.start === '2026-03-01' && it.end === '2026-03-14' && it.status === 'todo'));
  const removedStage = JSON.parse(JSON.stringify(lc));
  removedStage.stages = removedStage.stages.filter((s) => s.id !== 'st1');
  const afterRemove = LM.normalizeLifecycle(removedStage, tpl, '2026-03-01');
  ok('删除阶段后条目不残留 req/progress 键且日期状态不变', afterRemove.stages.length === 5 && afterRemove.items.every((it) => !('req' in it) && !('progress' in it) && it.start === '2026-03-01' && it.status === 'todo'));
  const addedStage = JSON.parse(JSON.stringify(lc));
  addedStage.stages.push({ id: 'NEW', name: '新阶段', start: '2026-05-24', end: '2026-06-06' });
  const afterAdd = LM.normalizeLifecycle(addedStage, tpl, '2026-03-01');
  eq('新增阶段保留已用颜色、补默认色，不影响条目', [afterAdd.stages.length, afterAdd.stages[0].color, afterAdd.stages[5].color, afterAdd.items[0].start], [7, LM.STAGE_PALETTE[0], LM.STAGE_PALETTE[5], '2026-03-01']);

  const base = { start: '2026-01-10', end: '2026-01-15' };
  eq('dragRange move +3：整体平移保留跨度', LM.dragRange(base, 'move', 3), { start: '2026-01-13', end: '2026-01-18', moved: true });
  eq('dragRange move -9：整体左移', LM.dragRange(base, 'move', -9), { start: '2026-01-01', end: '2026-01-06', moved: true });
  eq('dragRange move 越下界（1970-01-01）收敛', LM.dragRange({ start: '1970-01-05', end: '1970-01-10' }, 'move', -50), { start: '1970-01-01', end: '1970-01-06', moved: true });
  eq('dragRange move 越上界（2100-12-31）收敛', LM.dragRange({ start: '2100-12-20', end: '2100-12-28' }, 'move', 50), { start: '2100-12-23', end: '2100-12-31', moved: true });
  eq('dragRange start -4：左端外扩改开始', LM.dragRange(base, 'start', -4), { start: '2026-01-06', end: '2026-01-15', moved: true });
  eq('dragRange start +20：最短 1 天，不超过 end', LM.dragRange(base, 'start', 20), { start: '2026-01-15', end: '2026-01-15', moved: true });
  eq('dragRange start 超 3660 天跨度收敛到上限并保持 end', LM.dragRange({ start: '2005-01-01', end: '2010-01-01' }, 'start', -5000), { start: LM.addDays('2010-01-01', -3659), end: '2010-01-01', moved: true });
  eq('dragRange end +5：右端外扩改结束', LM.dragRange(base, 'end', 5), { start: '2026-01-10', end: '2026-01-20', moved: true });
  eq('dragRange end -20：最短 1 天，不早于 start', LM.dragRange(base, 'end', -20), { start: '2026-01-10', end: '2026-01-10', moved: true });
  eq('dragRange end 超 3660 天跨度收敛到上限并保持 start', LM.dragRange({ start: '2000-01-03', end: '2005-12-30' }, 'end', 5000), { start: '2000-01-03', end: LM.addDays('2000-01-03', 3659), moved: true });
  eq('dragRange 0 位移 / 非整数取整 / 非法原区间 / 未知模式', [LM.dragRange(base, 'move', 0).moved, LM.dragRange(base, 'move', 1.6), LM.dragRange({ start: 'bad', end: '2026-01-05' }, 'move', 2), LM.dragRange(base, 'x', 2)], [false, { start: '2026-01-12', end: '2026-01-17', moved: true }, { start: 'bad', end: '2026-01-05', moved: false }, { start: '2026-01-10', end: '2026-01-15', moved: false }]);
  ok(
    'dragRange 各种模式与边界结果均通过起止校验',
    [LM.dragRange(base, 'move', 3), LM.dragRange(base, 'start', -4000), LM.dragRange(base, 'end', 4000), LM.dragRange({ start: '1970-01-05', end: '1970-01-10' }, 'move', -99), LM.dragRange({ start: '2100-12-20', end: '2100-12-28' }, 'move', 99)].every((r) => LM.stageRangeError(r.start, r.end) === '' && LM.itemRangeError(r.start, r.end) === '')
  );

  // ---------- 6. store.migrate 集成（旧键 + 旧 lifecycle） ----------
  section('6 store.migrate 集成与幂等');
  const legacy = {
    version: store.DATA_VERSION,
    activeProjectId: 'p1',
    savedAt: 1,
    settings: {
      mindmap: { currentColor: '#2563eb', normalColor: '#eef2f7' },
      project: { dockOrder: ['settings'] },
      standardTrees: require(path.join(ROOT, 'lib', 'tree-preset.js')).defaultStandardTrees(),
      newProjectPreset: { sections: [] },
      deliverableTemplate: { groups: [{ id: 'g9', code: 'Z', name: '旧自定义' }], items: [{ id: 'i9', groupId: 'g9', name: '旧项', req: ['must', 'none'] }] },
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
  ok('migrate：旧键迁移到 template16949 并删旧键，保留自定义内容并剥离 req', mig1.changed === true && !('deliverableTemplate' in mig1.data.settings) && mig1.data.settings.template16949.groups[0].name === '旧自定义' && !('req' in mig1.data.settings.template16949.items[0]));
  ok('migrate：旧项目阶段补齐 YYYY-MM-DD + 默认色且清理 currentStageId', mig1.data.projects[0].lifecycle.stages.every((s) => LM.isValidDate(s.start) && LM.isValidDate(s.end) && s.end >= s.start && LM.isHexColor(s.color)) && !('currentStageId' in mig1.data.projects[0].lifecycle));
  eq('migrate：旧条目迁移为 start/end/status 且剥离 req/progress', mig1.data.projects[0].lifecycle.items[0], { id: 'i1', groupId: 'g1', name: '项', desc: '', start: mig1.data.projects[0].lifecycle.stages[0].start, end: mig1.data.projects[0].lifecycle.stages[0].end, status: 'done' });
  eq('migrate：dirty 后数据仍通过 validateShape', store.validateShape(mig1.data), null);
  eq('migrate 二次幂等（changed=false）', store.migrate(JSON.parse(JSON.stringify(mig1.data))).changed, false);
  eq('migrate：旧项目阶段日期锚定今天（默认 today）', mig1.data.projects[0].lifecycle.stages[0].start, LM.todayStr());
  const def = store.defaultData();
  eq('defaultData 使用 template16949 且 5 类 31 项（无 req）', [Object.prototype.hasOwnProperty.call(def.settings, 'template16949'), Object.prototype.hasOwnProperty.call(def.settings, 'deliverableTemplate'), def.settings.template16949.groups.length, def.settings.template16949.items.length, def.settings.template16949.items.some((it) => 'req' in it)], [true, false, 5, 31, false]);

  // 写盘路径：load 自动迁移并落盘为新结构
  const dir = process.env.WB_DATA_DIR;
  fs.mkdirSync(dir, { recursive: true });
  const inst = store.init({ getPath: () => dir });
  fs.writeFileSync(inst.file, JSON.stringify(legacy), 'utf8');
  const loaded = inst.load();
  eq('load 读取旧键数据成功、未触发恢复流程', [loaded.ok, !!loaded.recovered], [true, false]);
  const disk = JSON.parse(fs.readFileSync(inst.file, 'utf8'));
  const diskItem = disk.projects[0].lifecycle.items[0];
  ok('落盘文件：新键存在、旧键删除、项目日期/颜色/条目新结构已写入', !!disk.settings.template16949 && !('deliverableTemplate' in disk.settings) && LM.isValidDate(disk.projects[0].lifecycle.stages[0].start) && LM.isHexColor(disk.projects[0].lifecycle.stages[0].color) && !('req' in diskItem) && !('progress' in diskItem) && LM.isValidDate(diskItem.start) && LM.PROGS.indexOf(diskItem.status) !== -1);
  ok('落盘文件未产生损坏归档', !fs.readdirSync(dir).some((f) => f.indexOf('.corrupt-') !== -1));

  // ---------- 7. 甘特时间轴自适应刻度（vm 加载 lifecycle-ui.js 的纯函数 buildTimeline） ----------
  section('7 甘特时间轴自适应刻度：全跨度日期/月份标签可读或合理隐藏');
  const uiSandbox = { WBLifecycleModel: LM };
  uiSandbox.window = uiSandbox;
  vm.createContext(uiSandbox);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'src', 'modules', 'home', 'lifecycle-ui.js'), 'utf8'), uiSandbox);
  const UI = uiSandbox.WBLifecycleUI;
  ok('lifecycle-ui 在 vm 中导出 buildTimeline', !!(UI && typeof UI.buildTimeline === 'function'));
  function spanTimeline(totalDays) {
    const minD = '1970-01-08';
    const maxD = LM.addDays(minD, totalDays - 15);
    return UI.buildTimeline(
      { stages: [{ id: 'a', name: 'A', start: minD, end: minD }, { id: 'b', name: 'B', start: maxD, end: maxD }], groups: [], items: [] },
      minD
    );
  }
  function monthLabelOk(m) {
    const y = Number(m.key.slice(0, 4)), mo = Number(m.key.slice(5, 7));
    const yy = ('0' + (y % 100)).slice(-2), mm = ('0' + mo).slice(-2);
    if (m.width >= 66) return m.label === y + '年' + mo + '月' && m.cls === '';
    if (m.width >= 50) return m.label === yy + '年' + mo + '月' && m.cls === ' is-compact';
    if (m.width >= 38) return m.label === yy + '-' + mm && m.cls === ' is-compact';
    if (m.width >= 26) return m.label === (mo === 1 ? yy + '年' : mo + '月') && m.cls === ' is-compact is-tiny';
    return m.label === '' && m.cls === ' is-blank';
  }
  const spans = [98, 180, 181, 360, 540, 541, 720, 721, 1500, 1800, 1801, 3600, 6000, 6001, 12000, 47847];
  spans.forEach((D) => {
    const tl = spanTimeline(D);
    const fullTicks = tl.ticks.filter((t) => t.span === tl.step);
    const stepWidthOk = tl.step === 1 ? tl.dayW >= 14 : tl.step * tl.dayW >= 34;
    const fullLabelOk = fullTicks.length > 0 && fullTicks.every((t) =>
      tl.step === 1
        ? /^\d{1,2}$/.test(t.label) && t.width >= 14
        : /^\d{2}-\d{2}$/.test(t.label) && t.width >= 34
    );
    const hiddenOk = tl.ticks.every((t) => t.label !== '' || t.width < 34);
    const monthsOk = tl.months.every(monthLabelOk) && tl.months.filter((m) => m.width >= 26).every((m) => m.label !== '');
    const monthDays = tl.months.reduce((sum, m) => sum + m.days, 0);
    const okAll = tl.totalDays === D && tl.ticks.length >= 1 && tl.ticks.length <= 720 && stepWidthOk && fullLabelOk && hiddenOk && monthsOk && monthDays === D;
    ok('跨度 ' + D + ' 天：dayW=' + tl.dayW + ' step=' + tl.step + ' 刻度 ' + tl.ticks.length + ' 个、标签可读/隐藏合理', okAll, {
      total: tl.totalDays, dayW: tl.dayW, step: tl.step, ticks: tl.ticks.length, fullTicks: fullTicks.length,
      stepWidthOk, fullLabelOk, hiddenOk, monthsOk, monthDays, sample: tl.ticks.slice(0, 2).map((t) => t.label + '@' + t.width),
    });
  });
  const edgeTl = spanTimeline(47847);
  ok('极长跨度（1970–2100 共 47847 天）：dayW=1、step=90、≤720 刻度且月份走紧凑标签不裁切',
    edgeTl.dayW === 1 && edgeTl.step === 90 && edgeTl.ticks.length === 532 && edgeTl.ticks.every((t) => t.width >= 34 && /^\d{2}-\d{2}$/.test(t.label)) &&
      edgeTl.months.every((m) => m.width >= 26 && /^(\d{2}年|\d{1,2}月)$/.test(m.label)),
    { dayW: edgeTl.dayW, step: edgeTl.step, ticks: edgeTl.ticks.length, month0: edgeTl.months[0] });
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
