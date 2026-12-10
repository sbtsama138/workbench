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

console.log('');
if (fail) {
  console.log('失败 ' + fail + ' 项，通过 ' + pass + ' 项');
  process.exit(1);
}
console.log('全部通过：' + pass + ' 项');
