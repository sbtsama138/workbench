'use strict';

/**
 * 项目管理 · 纯逻辑用例（不碰磁盘、不碰 DOM）
 * ---------------------------------------------------------------
 * 运行：node scripts/project-model-check.js
 * 覆盖：按日期归档的目录名、版块顺序归一、版块查表回退。
 * 这些都是「算错了就会把文件放到错误目录 / 版块消失」的地方，单独钉死。
 */

const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const M = require(path.join(ROOT, 'src', 'modules', 'project', 'model.js'));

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

console.log('[1 按日期归档的目录名]');
eq('单数字月日补零', M.dateFolderName(new Date(2026, 8, 8, 10, 30)), '20260908');
eq('双数字月日', M.dateFolderName(new Date(2026, 11, 31, 23, 59)), '20261231');
eq('跨年零点取本地日期', M.dateFolderName(new Date(2027, 0, 1, 0, 0)), '20270101');
ok('结果恒为 8 位数字', /^\d{8}$/.test(M.dateFolderName(new Date(2026, 4, 6))));
ok('同一输入两次调用一致', M.dateFolderName(new Date(2026, 2, 3)) === M.dateFolderName(new Date(2026, 2, 3)));
ok('传入非法值不抛错（回退到当前时间）', /^\d{8}$/.test(M.dateFolderName('不是日期')));

console.log('[2 版块顺序归一]');
eq('缺字段 → 声明顺序', M.normalizeSectionOrder(undefined), ['parts', 'env', 'delivery']);
eq('空数组 → 声明顺序', M.normalizeSectionOrder([]), ['parts', 'env', 'delivery']);
eq('用户顺序原样保留', M.normalizeSectionOrder(['delivery', 'parts', 'env']), ['delivery', 'parts', 'env']);
eq('非法 id 被丢弃', M.normalizeSectionOrder(['env', 'nope', 'parts']), ['env', 'parts', 'delivery']);
eq('缺项按声明顺序补在后面', M.normalizeSectionOrder(['delivery']), ['delivery', 'parts', 'env']);
eq('重复 id 只留第一次', M.normalizeSectionOrder(['env', 'env', 'parts']), ['env', 'parts', 'delivery']);
eq('非数组输入 → 声明顺序', M.normalizeSectionOrder('env'), ['parts', 'env', 'delivery']);

console.log('[3 版块查表]');
eq('正常 id 命中自己', M.sectionById('env').name, '环境件管理');
eq('未知 id 回退第一项（不返回 undefined）', M.sectionById('nope').id, 'parts');

console.log('[4 删除项目（只动工作台数据）]');
function draft(ids, active) {
  return {
    activeProjectId: active,
    projects: ids.map(function (id) { return { id: id, name: '项目 ' + id, rootPath: 'D:/' + id }; }),
  };
}

let d1 = draft(['p1', 'p2', 'p3'], 'p2');
let r1 = M.removeProject(d1, 'p2');
eq('删掉当前项目后，当前项目落到剩余第一个', d1.activeProjectId, 'p1');
eq('返回被删项目的名字与目录', [r1.name, r1.rootPath], ['项目 p2', 'D:/p2']);
eq('剩余项目顺序不变', d1.projects.map(function (p) { return p.id; }), ['p1', 'p3']);

let d2 = draft(['p1', 'p2'], 'p1');
M.removeProject(d2, 'p2');
eq('删非当前项目时，当前项目不变', d2.activeProjectId, 'p1');

let d3 = draft(['p1'], 'p1');
M.removeProject(d3, 'p1');
eq('删最后一个项目：项目清空', d3.projects.length, 0);
eq('删最后一个项目：当前 id 置空（与空数组自洽）', d3.activeProjectId, '');

let d4 = draft(['p1', 'p2'], 'p1');
let threw = '';
try {
  M.removeProject(d4, 'nope');
} catch (e) {
  threw = e.message;
}
eq('删不存在的项目要抛错（storage.update 只认抛错）', threw, '项目不存在');
eq('抛错时数据不被改动', d4.projects.length, 2);

let d5 = { activeProjectId: 'p1' };
let threw5 = '';
try {
  M.removeProject(d5, 'p1');
} catch (e) {
  threw5 = e.message;
}
eq('projects 缺失时也抛错而不是静默成功', threw5, '项目不存在');

console.log('[5 版块表（项目自定义）]');
eq('缺省 → 内置三版块 id', M.listSections(null).map(function (s) { return s.id; }), ['parts', 'env', 'delivery']);
eq('缺省 → 内置 dateFolder 标记', M.listSections(null).map(function (s) { return s.dateFolder; }), [false, true, false]);
eq('sections 不是数组 → 内置三版块', M.listSections({ sections: 'x' }).length, 3);
eq('sections 是空数组 → 内置三版块', M.listSections({ sections: [] }).length, 3);

const complete = [
  { id: 'parts', name: '零件管理', dateFolder: false },
  { id: 'env', name: '环境件管理', dateFolder: true },
  { id: 'sec_1', name: '竞品资料', dateFolder: true },
];
eq(
  '自定义追加：完整列表按原顺序返回',
  M.listSections({ sections: complete }).map(function (s) { return s.id; }),
  ['parts', 'env', 'sec_1']
);
eq(
  'dateFolder 转布尔：1 → true、0 → false',
  M.listSections({
    sections: [
      { id: 'a', name: 'A', dateFolder: 1 },
      { id: 'b', name: 'B', dateFolder: 0 },
    ],
  }).map(function (s) { return s.dateFolder; }),
  [true, false]
);
eq(
  '非法项兜底：空 id / 缺 name / 空 name / null 被丢弃，id 与 name 去首尾空白',
  M.listSections({
    sections: [
      { id: '', name: '空 id' },
      { id: 'n1' },
      { id: 'n2', name: '   ' },
      null,
      { id: ' good ', name: ' 好版块 ', dateFolder: 'yes' },
    ],
  }),
  [{ id: 'good', name: '好版块', dateFolder: true }]
);
eq(
  'id 去重保留第一个',
  M.listSections({
    sections: [
      { id: 'a', name: '先来的' },
      { id: 'a', name: '后来的' },
    ],
  }).map(function (s) { return s.name; }),
  ['先来的']
);
eq(
  '全部项都不可用 → 仍回退内置三版块（不让版块整体消失）',
  M.listSections({ sections: [{ id: '' }, null] }).length,
  3
);

console.log('[6 版块查表（带自定义列表）]');
eq('自定义列表里命中自定义版块', M.sectionById('sec_1', complete).name, '竞品资料');
eq('自定义列表里未知 id 回退该列表第一项', M.sectionById('nope', complete).id, 'parts');
eq('省略列表时仍走内置三版块', M.sectionById('env').name, '环境件管理');

console.log('[7 顺序归一（带自定义 ids）]');
eq(
  '自定义 ids：过滤非法项 + 缺项补在后面',
  M.normalizeSectionOrder(['sec_1', 'nope', 'parts'], ['parts', 'env', 'sec_1']),
  ['sec_1', 'parts', 'env']
);
eq('自定义 ids 接受版块对象数组', M.normalizeSectionOrder(['sec_1'], complete), ['sec_1', 'parts', 'env']);
eq('不在版块表里的 id 被丢弃（如已删版块）', M.normalizeSectionOrder(['delivery'], complete), ['parts', 'env', 'sec_1']);

console.log('[8 按日期存放的判定]');
eq('内置 env 勾了日期 → YYYYMMDD', M.dateFolderForSection('env', null, new Date(2026, 8, 8, 10, 30)), '20260908');
eq('内置 parts 不勾 → 空串', M.dateFolderForSection('parts', null, new Date(2026, 8, 8)), '');
eq('自定义勾选 → YYYYMMDD', M.dateFolderForSection('sec_1', complete, new Date(2026, 11, 31)), '20261231');
eq(
  '自定义未勾 → 空串',
  M.dateFolderForSection(
    'sec_2',
    [{ id: 'sec_2', name: '竞品', dateFolder: false }],
    new Date(2026, 0, 2)
  ),
  ''
);

console.log('[9 版块表单校验]');
eq('空名称被拒', M.validateSectionInput({ name: '   ' }, []).errors.name, '请填写版块名称');
ok('21 字被拒', M.validateSectionInput({ name: '一二三四五六七八九十一二三四五六七八九十一' }, []).ok === false);
ok('正好 20 字通过', M.validateSectionInput({ name: '一二三四五六七八九十一二三四五六七八九十' }, []).ok === true);
eq(
  '与本项目现有版块重名被拒',
  M.validateSectionInput({ name: ' 零件管理 ' }, ['零件管理']).errors.name,
  '本项目已有同名版块，请换一个名字'
);
const okInput = M.validateSectionInput({ name: ' 竞品 资料 ' }, ['零件管理']);
eq('正常输入：ok 且名称去首尾空白', [okInput.ok, okInput.value.name], [true, '竞品 资料']);

console.log('[10 移除版块的准入]');
eq('一个都不勾 → 拒绝', M.canRemoveSections(complete, []), { ok: false, reason: '请先勾选要移除的版块' });
eq('删空 → 拒绝', M.canRemoveSections(complete, ['parts', 'env', 'sec_1']), { ok: false, reason: '至少要保留一个版块' });
eq('删到只剩 1 个 → 放行', M.canRemoveSections(complete, ['parts', 'env']), { ok: true, reason: '' });

console.log('[11 顺序 / 显隐的项目级回退]');
const legacyOrder = ['delivery', 'parts', 'env'];
eq('项目缺 sectionOrder → 用旧全局顺序', M.sectionOrderOf({}, legacyOrder), legacyOrder);
eq(
  '项目有 sectionOrder → 以项目为准',
  M.sectionOrderOf({ sectionOrder: ['env'] }, legacyOrder),
  ['env', 'parts', 'delivery']
);
eq(
  '项目级顺序按当前版块集合归一（删掉的自动消失）',
  M.sectionOrderOf({ sections: complete, sectionOrder: ['sec_1', 'env', 'deleted'] }, legacyOrder),
  ['sec_1', 'env', 'parts']
);
eq('项目缺 hiddenSections → 用旧全局显隐', M.hiddenSectionsOf({}, ['env', 'delivery']), ['env', 'delivery']);
eq(
  '项目有 hiddenSections → 以项目为准，且只留当前有效 id、去重',
  M.hiddenSectionsOf({ hiddenSections: ['env', 'env', 'nope'] }, ['delivery']),
  ['env']
);
eq('显隐都不存在 → 空数组', M.hiddenSectionsOf({}, undefined), []);

console.log('[12 normalizeProject 副本自带版块表]');
const copy = M.normalizeProject({
  id: 'p1',
  name: 'P',
  rootPath: 'D:/p1',
  sections: [{ id: 'sec_1', name: '竞品' }, null, 'x'],
  tags: [{}],
});
// 副本掉了 sections，设置面板就只解析出内置三版块（自定义的看不见、已删的内置还留着）
eq('sections 保留，非法元素被过滤', copy.sections, [{ id: 'sec_1', name: '竞品' }]);
eq('tags 的防御口径不变', copy.tags, [{}]);
eq('副本喂给 listSections 能解析出自定义版块', M.listSections(copy).map(function (s) { return s.id; }), ['sec_1']);
eq('缺 sections → 空数组（listSections 再回退内置三版块）', M.normalizeProject({}).sections, []);
eq('sections 不是数组 → 空数组', M.normalizeProject({ sections: 'x' }).sections, []);

console.log('');
if (fail) {
  console.log('失败 ' + fail + ' 项，通过 ' + pass + ' 项');
  process.exit(1);
}
console.log('全部通过：' + pass + ' 项');
