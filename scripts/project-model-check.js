'use strict';

/**
 * 项目管理 · 纯逻辑用例（不碰磁盘、不碰 DOM）
 * ---------------------------------------------------------------
 * 运行：node scripts/project-model-check.js
 * 覆盖：按日期归档的目录名、版块表（项目允许 0 版块、不再回退内置三版块）、
 *       版块顺序归一（缺省即 []、不再回退旧全局字段）、显隐只认项目字段、
 *       版块表单校验、移除准入（允许删到 0 个）、删除项目。
 * 这些都是「算错了就会把文件放到错误目录 / 版块顺序错乱」的地方，单独钉死。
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

console.log('[2 版块表：项目允许 0 版块，不再回退内置三版块]');
eq('缺省 / null → 空数组', M.listSections(null), []);
eq('空项目 → 空数组', M.listSections({}), []);
eq('sections 不是数组 → 空数组', M.listSections({ sections: 'x' }), []);
eq('sections 是空数组 → 空数组（0 版块合法）', M.listSections({ sections: [] }), []);
eq('全部项都不可用 → 空数组（不回退内置版块）', M.listSections({ sections: [{ id: '' }, null, { id: 'x' }] }), []);
ok('不再导出内置 SECTIONS 常量', M.SECTIONS === undefined);

const complete = [
  { id: 'sec_a', name: '零件管理', dateFolder: false },
  { id: 'sec_b', name: '环境件管理', dateFolder: true },
  { id: 'sec_1', name: '竞品资料', dateFolder: true },
];
eq(
  '自定义列表按原顺序返回',
  M.listSections({ sections: complete }).map(function (s) { return s.id; }),
  ['sec_a', 'sec_b', 'sec_1']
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

console.log('[3 版块查表：未知 id 返回 null，不崩]');
eq('命中自定义版块', M.sectionById('sec_1', complete).name, '竞品资料');
eq('未知 id → null', M.sectionById('nope', complete), null);
eq('空列表 / 缺省列表 → null', [M.sectionById('env', []), M.sectionById('env'), M.sectionById('env', null)], [null, null, null]);
eq('旧内置 id 已不存在 → null', M.sectionById('parts'), null);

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

console.log('[5 版块顺序归一：缺省即 []，只按给定 ids 归一]');
eq('缺省 ids → []', M.normalizeSectionOrder(undefined), []);
eq('空数组 → []', M.normalizeSectionOrder([]), []);
eq('非数组输入 → []', M.normalizeSectionOrder('env'), []);
eq('无当前版块时任何顺序都归为 []', M.normalizeSectionOrder(['sec_1'], []), []);
eq(
  '给定 ids：原顺序保留 + 非法 id 丢弃 + 缺项按 ids 顺序补在后面',
  M.normalizeSectionOrder(['sec_1', 'nope', 'sec_a'], ['sec_a', 'sec_b', 'sec_1']),
  ['sec_1', 'sec_a', 'sec_b']
);
eq('重复 id 只留第一次', M.normalizeSectionOrder(['sec_b', 'sec_b', 'sec_a'], complete), ['sec_b', 'sec_a', 'sec_1']);
eq('接受版块对象数组作为 ids', M.normalizeSectionOrder(['sec_1'], complete), ['sec_1', 'sec_a', 'sec_b']);
eq('不在版块表里的 id 被丢弃（如已删版块）', M.normalizeSectionOrder(['deleted'], complete), ['sec_a', 'sec_b', 'sec_1']);

console.log('[6 按日期存放的判定]');
eq('自定义勾了日期 → YYYYMMDD', M.dateFolderForSection('sec_b', complete, new Date(2026, 8, 8, 10, 30)), '20260908');
eq('自定义不勾 → 空串', M.dateFolderForSection('sec_a', complete, new Date(2026, 8, 8)), '');
eq(
  '自定义未勾（另一份表）→ 空串',
  M.dateFolderForSection('sec_2', [{ id: 'sec_2', name: '竞品', dateFolder: false }], new Date(2026, 0, 2)),
  ''
);
eq('未知版块 / 0 版块 → 空串（不崩）', [M.dateFolderForSection('nope', complete), M.dateFolderForSection('parts', null)], ['', '']);

console.log('[7 版块表单校验]');
eq('空名称被拒', M.validateSectionInput({ name: '   ' }, []).errors.name, '请填写版块名称');
ok('11 字被拒', M.validateSectionInput({ name: '一二三四五六七八九十多' }, []).ok === false);
ok('正好 10 字通过', M.validateSectionInput({ name: '一二三四五六七八九十' }, []).ok === true);
eq(
  '与本项目现有版块重名被拒（文案保持，preset-model 依赖该子串）',
  M.validateSectionInput({ name: ' 零件管理 ' }, ['零件管理']).errors.name,
  '本项目已有同名版块，请换一个名字'
);
const okInput = M.validateSectionInput({ name: ' 竞品 资料 ' }, ['零件管理']);
eq('正常输入：ok 且名称去首尾空白', [okInput.ok, okInput.value.name], [true, '竞品 资料']);

console.log('[8 移除版块的准入：允许删到 0 个]');
eq('一个都不勾 → 拒绝（保留合理提示）', M.canRemoveSections(complete, []), { ok: false, reason: '请先勾选要移除的版块' });
eq('删空（0 版块合法）→ 放行', M.canRemoveSections(complete, ['sec_a', 'sec_b', 'sec_1']), { ok: true, reason: '' });
eq('删到只剩 1 个 → 放行', M.canRemoveSections(complete, ['sec_a', 'sec_b']), { ok: true, reason: '' });

console.log('[9 顺序 / 显隐：只认项目字段，缺省 []，不再回退旧全局字段]');
const legacyOrder = ['delivery', 'parts', 'env'];
eq('项目缺 sectionOrder → []（旧全局顺序不再兜底）', M.sectionOrderOf({}, legacyOrder), []);
eq('项目缺 sectionOrder → []（即使有版块）', M.sectionOrderOf({ sections: complete }, legacyOrder), ['sec_a', 'sec_b', 'sec_1']);
eq(
  '项目级顺序按当前版块集合归一（删掉的自动消失）',
  M.sectionOrderOf({ sections: complete, sectionOrder: ['sec_1', 'sec_b', 'deleted'] }),
  ['sec_1', 'sec_b', 'sec_a']
);
eq('0 版块项目 → []', M.sectionOrderOf({ sections: [], sectionOrder: ['sec_1'] }, legacyOrder), []);
eq('项目缺 hiddenSections → []（旧全局显隐不再兜底）', M.hiddenSectionsOf({}, ['env', 'delivery']), []);
eq(
  '项目有 hiddenSections → 只留当前有效 id、去重',
  M.hiddenSectionsOf({ sections: complete, hiddenSections: ['sec_b', 'sec_b', 'nope'] }, ['sec_a']),
  ['sec_b']
);
eq('显隐都不存在 → 空数组', M.hiddenSectionsOf({}, undefined), []);

console.log('[10 normalizeProject 副本自带版块表（0 版块不再回退内置）]');
const copy = M.normalizeProject({
  id: 'p1',
  name: 'P',
  rootPath: 'D:/p1',
  sections: [{ id: 'sec_1', name: '竞品' }, null, 'x'],
  tags: [{}],
});
eq('sections 保留，非法元素被过滤', copy.sections, [{ id: 'sec_1', name: '竞品' }]);
eq('tags 的防御口径不变', copy.tags, [{}]);
eq('副本喂给 listSections 能解析出自定义版块', M.listSections(copy).map(function (s) { return s.id; }), ['sec_1']);
eq('缺 sections → 空数组（listSections 也返回 []）', M.normalizeProject({}).sections, []);
eq('sections 不是数组 → 空数组', M.normalizeProject({ sections: 'x' }).sections, []);

console.log('');
if (fail) {
  console.log('失败 ' + fail + ' 项，通过 ' + pass + ' 项');
  process.exit(1);
}
console.log('全部通过：' + pass + ' 项');
