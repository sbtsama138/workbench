'use strict';

/**
 * 空工作台用例（无需 Electron，不碰真实数据）
 * ---------------------------------------------------------------
 * 运行：node scripts/store-empty-check.js
 * 背景：项目允许被全部删光，此时 projects 为空、activeProjectId 为空串。
 * 这里钉死两件事：
 *   1. 这种「自洽的空工作台」必须能正常读写，不触发恢复流程（否则用户删完项目重启就复活）；
 *   2. 项目被截断丢失、却还留着旧 activeProjectId 的文件，仍必须判为损坏（保留恢复能力）。
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-empty-'));
process.env.WB_DATA_DIR = path.join(tmpRoot, 'Workbench');

const store = require('../lib/store');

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

function emptyData(activeId) {
  return {
    version: store.DATA_VERSION,
    activeProjectId: activeId,
    savedAt: Date.now(),
    settings: {},
    layout: { home: { panels: {} } },
    projects: [],
  };
}

console.log('[1 结构校验：空的边界]');
eq('空数组 + 空 currentId → 合法', store.validateShape(emptyData('')), null);
eq('空数组 + 旧 currentId → 判损坏', store.validateShape(emptyData('p1')), '空工作台必须没有当前项目');
eq('projects 非数组 → 判损坏', store.validateShape({ version: store.DATA_VERSION, activeProjectId: '', projects: 'x' }), 'projects 必须是数组');

console.log('[2 读：空工作台能正常加载]');
const dir = path.join(tmpRoot, 'Workbench');
fs.mkdirSync(dir, { recursive: true });
const inst = store.init({ getPath: () => dir });
fs.writeFileSync(inst.file, JSON.stringify(emptyData('')), 'utf8');
const loaded = inst.load();
eq('加载成功', loaded.ok, true);
eq('项目数为 0', loaded.data.projects.length, 0);
eq('当前项目仍为空串', loaded.data.activeProjectId, '');
eq('没有触发恢复流程', !!loaded.recovered, false);
eq(
  '没有产生损坏归档',
  fs.readdirSync(dir).filter(function (f) {
    return f.indexOf('.corrupt-') !== -1;
  }).length,
  0
);

console.log('[3 写：空工作台能保存]');
const saved = inst.save(emptyData(''));
ok('保存成功', !!saved && saved.ok === true, saved);
eq('落盘后仍是 0 个项目', JSON.parse(fs.readFileSync(inst.file, 'utf8')).projects.length, 0);

console.log('[4 防线：项目被截断丢失仍判损坏并归档]');
// 同一实例、同一目录（WB_DATA_DIR 会覆盖 getPath）：先清掉备份，让恢复流程无路可退
fs.writeFileSync(inst.file, JSON.stringify(emptyData('p1')), 'utf8');
const bakFile = path.join(dir, 'workbench-data.bak.json');
if (fs.existsSync(bakFile)) fs.unlinkSync(bakFile);
const recovered = inst.load();
eq('加载被恢复流程接管', !!recovered.recovered, true);
ok('原件已归档为 .corrupt-*', fs.readdirSync(dir).some(function (f) {
  return f.indexOf('.corrupt-') !== -1;
}));
ok('恢复后不是空的（不允许悄悄丢光项目）', recovered.data.projects.length > 0, recovered.data.projects.length);

console.log('[5 迁移不会凭空造项目]');
const mig = store.migrate(emptyData(''));
eq('migrate 后项目数仍为 0', mig.data.projects.length, 0);
eq('migrate 不动当前项目 id', mig.data.activeProjectId, '');

console.log('');
if (fail) {
  console.log('失败 ' + fail + ' 项，通过 ' + pass + ' 项');
  process.exit(1);
}
console.log('全部通过：' + pass + ' 项');
