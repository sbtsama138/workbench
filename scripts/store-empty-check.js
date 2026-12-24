'use strict';

/**
 * 空工作台用例（无需 Electron，不碰真实数据）
 * ---------------------------------------------------------------
 * 运行：node scripts/store-empty-check.js
 * 背景：全新默认数据与「项目全部删光」都是 projects=[]、activeProjectId=''（v4）。
 * 这里钉死四件事：
 *   1. 全新默认数据就是空工作台（不再预置默认项目），且通过校验；
 *   2. 「空数组 + 空 id」能正常读写，不触发恢复流程（否则重启就复活默认项目）；
 *   3. 项目被截断丢失、却还留着旧 activeProjectId 的文件仍判损坏，恢复先归档并兜底默认空工作台；
 *   4. 本地 .bak 可用时按备份恢复（并走同一 v4 升级路径）。
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-empty-'));
process.env.WB_DATA_DIR = path.join(tmpRoot, 'Workbench');

const store = require('../lib/store');
const treePreset = require('../lib/tree-preset');
const LM = require('../src/modules/home/lifecycle-model');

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

function projectData(name) {
  const now = Date.now();
  return {
    version: store.DATA_VERSION,
    activeProjectId: 'p1',
    savedAt: 1,
    settings: {
      mindmap: { currentColor: '#2563eb', normalColor: '#eef2f7' },
      newProjectPreset: { sections: [] },
      project: { dockOrder: ['settings'] },
      standardTrees: treePreset.defaultStandardTrees(),
      template16949: LM.defaultTemplate16949(),
    },
    layout: { home: { panels: { mindmap: { span: 12, height: 600 }, overdue: { span: 12, height: 240 } } } },
    todos: [],
    customers: [],
    meetings: [],
    projects: [
      {
        id: 'p1',
        name: name || '项目一',
        customer: '',
        status: 'doing',
        refs: [],
        createdAt: now,
        fields: [],
        links: [],
        stages: [],
        lifecycle: LM.buildLifecycle(LM.defaultTemplate16949()),
      },
    ],
  };
}

console.log('[1 全新默认数据与结构校验：空的边界]');
const def = store.defaultData();
eq('默认数据版本为 v4 且校验通过', [def.version, store.validateShape(def)], [4, null]);
eq('默认数据不预置项目（projects=[]、activeId=""）', [def.projects, def.activeProjectId], [[], '']);
eq('默认数据自带标准目录树种子', [def.settings.standardTrees.trees.length, def.settings.standardTrees.trees[0].name], [1, 'Default']);
eq('空数组 + 空 currentId → 合法', store.validateShape(emptyData('')), null);
eq('空数组 + 旧 currentId → 判损坏', store.validateShape(emptyData('p1')), '空工作台必须没有当前项目');
eq('projects 非数组 → 判损坏', store.validateShape({ version: store.DATA_VERSION, activeProjectId: '', projects: 'x' }), 'projects 必须是数组');

console.log('[2 读：首次启动写入空工作台]');
const dir = path.join(tmpRoot, 'Workbench');
const inst = store.init({ getPath: () => dir });
const first = inst.load();
eq('首次加载成功且为新建默认数据', [first.ok, first.created, first.recovered], [true, true, false]);
eq('项目数为 0、当前 id 为空串', [first.data.projects.length, first.data.activeProjectId], [0, '']);
const onDisk = JSON.parse(fs.readFileSync(inst.file, 'utf8'));
eq('落盘文件同样是 v4 空工作台', [onDisk.version, onDisk.projects.length, onDisk.activeProjectId], [4, 0, '']);

console.log('[3 读：空工作台能正常加载且不触发恢复]');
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

console.log('[4 写：空工作台能保存]');
const saved = inst.save(emptyData(''));
ok('保存成功', !!saved && saved.ok === true, saved);
eq('落盘后仍是 0 个项目', JSON.parse(fs.readFileSync(inst.file, 'utf8')).projects.length, 0);

console.log('[5 防线：项目被截断丢失仍判损坏并归档]');
// 同一实例、同一目录：先清掉备份，让恢复流程无路可退
fs.writeFileSync(inst.file, JSON.stringify(emptyData('p1')), 'utf8');
const bakFile = path.join(dir, 'workbench-data.bak.json');
if (fs.existsSync(bakFile)) fs.unlinkSync(bakFile);
const recovered = inst.load();
eq('加载被恢复流程接管', !!recovered.recovered, true);
ok('原件已归档为 .corrupt-*', fs.readdirSync(dir).some(function (f) {
  return f.indexOf('.corrupt-') !== -1;
}));
eq('兜底回全新默认空工作台（没有默认项目复活）', [recovered.data.version, recovered.data.projects.length, recovered.data.activeProjectId], [4, 0, '']);
eq('恢复后的默认数据校验通过且带种子树', [store.validateShape(recovered.data), recovered.data.settings.standardTrees.trees[0].name], [null, 'Default']);

console.log('[6 恢复：本地 .bak 可用时按备份恢复]');
fs.writeFileSync(inst.file, JSON.stringify(emptyData('p1')), 'utf8');
fs.writeFileSync(bakFile, JSON.stringify(projectData('备份里的项目')), 'utf8');
const fromBak = inst.load();
eq('从 .bak 恢复成功', [fromBak.ok, !!fromBak.recovered, fromBak.data.projects.length, fromBak.data.activeProjectId], [true, true, 1, 'p1']);
eq('恢复的是备份里的项目', fromBak.data.projects[0].name, '备份里的项目');

console.log('[7 迁移不会凭空造项目，也不会删已有 v4 项目]');
const migEmpty = store.migrate(emptyData(''));
eq('空数据 migrate 后项目数仍为 0', migEmpty.data.projects.length, 0);
eq('空数据 migrate 不动当前项目 id', migEmpty.data.activeProjectId, '');
const migKeep = store.migrate(projectData('留存项目'));
eq('v4 项目 migrate 后保留', [migKeep.changed, migKeep.data.projects.length, migKeep.data.projects[0].name], [false, 1, '留存项目']);
eq(
  'v4 项目新格式生命周期（阶段 color / 条目 start,end,status,path）原样保留不触发改动',
  [migKeep.data.projects[0].lifecycle.stages[0].color === LM.STAGE_PALETTE[0], Object.keys(migKeep.data.projects[0].lifecycle.items[0]).sort().join(','), migKeep.data.projects[0].lifecycle.items[0].status],
  [true, 'desc,end,groupId,id,name,path,start,status', 'todo']
);

console.log('[8 版本边界：仅数字 1/2/3 升级，缺/非法/"4"/5+ 不改数据并交校验拒绝]');
const rawKeep = (ver) => ({
  version: ver,
  activeProjectId: 'p1',
  settings: { appName: '原设置', appearance: { sidebarBg: '#112233', sidebarFg: '#ffffff' } },
  projects: [{ id: 'p1', name: '不能清空的项目', stages: [], fields: [], links: [] }],
});
const badVersions = [
  ['缺 version', undefined],
  ['字符串 "4"', '4'],
  ['版本 5', 5],
];
badVersions.forEach(([label, ver]) => {
  const raw = rawKeep(ver);
  if (ver === undefined) delete raw.version;
  const before = JSON.stringify(raw);
  const mig = store.migrate(raw);
  ok(label + '：不升级、不清空项目、不改任何数据', mig.changed === false && JSON.stringify(raw) === before && raw.projects.length === 1 && raw.projects[0].name === '不能清空的项目', mig.changed);
  const err = store.validateShape(mig.data);
  ok(label + '：交给 validateShape 拒绝（版本错误）', typeof err === 'string' && err.indexOf('版本') !== -1, err);
});
{
  const savedEnv = process.env.WB_DATA_DIR;
  const badDir = path.join(tmpRoot, 'Workbench-badver');
  fs.mkdirSync(badDir, { recursive: true });
  process.env.WB_DATA_DIR = badDir;
  const badInst = store.init({ getPath: () => tmpRoot });
  process.env.WB_DATA_DIR = savedEnv;
  const raw = rawKeep(5);
  fs.writeFileSync(badInst.file, JSON.stringify(raw), 'utf8');
  const res = badInst.load();
  const archives = fs.readdirSync(badDir).filter((f) => f.indexOf('.corrupt-') !== -1);
  const archived = archives.length ? JSON.parse(fs.readFileSync(path.join(badDir, archives[0]), 'utf8')) : null;
  ok('v5 文件 load 走恢复流程并保留原文件归档（未按旧版清空项目）', res.ok === true && res.recovered === true && archives.length === 1 && !!archived && archived.projects.length === 1 && archived.projects[0].name === '不能清空的项目' && archived.version === 5, { recovered: res.recovered, archives });
  ok('v5 恢复后落盘为可用的 v4 默认数据（不是丢失原件的空壳）', res.data.version === 4 && res.data.projects.length === 0 && store.validateShape(res.data) === null);
}
[1, 2, 3].forEach((ver) => {
  const raw = rawKeep(ver);
  const mig = store.migrate(raw);
  ok('v' + ver + '：仍走 v4 升级（清空旧项目、保留设置）', mig.changed === true && mig.data.version === 4 && mig.data.projects.length === 0 && mig.data.activeProjectId === '' && mig.data.settings.appName === '原设置' && JSON.stringify(mig.data.settings.appearance) === JSON.stringify({ sidebarBg: '#112233', sidebarFg: '#ffffff' }), mig.data);
});

console.log('');
if (fail) {
  console.log('失败 ' + fail + ' 项，通过 ' + pass + ' 项');
  process.exit(1);
}
console.log('全部通过：' + pass + ' 项');
