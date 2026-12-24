'use strict';
/**
 * 自检脚本（无需 Electron）
 * ---------------------------------------------------------------
 * 覆盖：v1~v3 → v4 升级（旧项目清空、设置保留、标准目录树种子）、结构校验、默认空工作台、
 *       旧画布字段静默修正、损坏归档与 .bak 恢复（同样走升级）、数据目录搬迁完整性、
 *       以及项目管理模块的纯逻辑（模板/种子、标签校验、时间戳、md 解析、日期聚合、失效索引台账）。
 * 全程使用临时目录，不会读写真实的 %APPDATA%\Workbench 数据。
 *
 * 运行：node scripts/selfcheck.js
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert');
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-selfcheck-'));
process.env.WB_DATA_DIR = path.join(tmpRoot, 'Workbench');
const store = require('../lib/store');
const treePreset = require('../lib/tree-preset');
const LM = require('../src/modules/home/lifecycle-model');
let passed = 0;
function check(name, fn) { fn(); passed++; console.log('  ok  ' + name); }
/** 旧版本数据样本（v1~v3 共用；项目内容只用于证明升级时被清空） */
function legacyData(version) {
  return {
    version: version === undefined ? 3 : version,
    activeProjectId: 'p_default',
    savedAt: 1765200000000,
    settings: {
      appName: '老工作台',
      appearance: { sidebarBg: '#f7f9fc', sidebarFg: '#1f2937' },
      mindmap: { currentColor: '#123456', normalColor: '#eef2f7' },
      newProjectPreset: { sections: [{ name: '设计', dateFolder: true, tags: [] }] },
      project: { dockOrder: ['open-root', 'settings'], sectionOrder: ['delivery', 'parts'], hiddenSections: ['env'], hiddenDocks: ['old'] },
    },
    layout: { home: { panels: { mindmap: { span: 6, height: 500 }, overdue: { span: 12, height: 300 } } } },
    projects: [
      {
        id: 'p_default',
        name: '老项目',
        createdAt: 1765100000000,
        rootPath: 'D:\\old',
        fields: [{ id: 'f1', name: '负责人', type: 'text' }],
        links: [],
        sections: [{ id: 'parts', name: '零件管理', dateFolder: false }],
        tags: [{ id: 't1', section: 'parts', name: '旧标签', index: 'old_idx', path: 'D:\\old\\1_INCOMING_DATA' }],
        stages: [
          { id: 's1', name: '需求确认', status: 'done' },
          { id: 's2', name: 'DFM', status: 'active' },
          { id: 's3', name: '3D 设计', status: 'pending' },
        ],
      },
    ],
  };
}
function sampleProject(name, id) {
  const now = Date.now();
  return {
    id: id || 'p1',
    name: name || '项目一',
    customer: '',
    status: 'doing',
    refs: [],
    createdAt: now,
    fields: [{ id: 'f1', name: '负责人', type: 'text' }],
    links: [],
    stages: [
      { id: 's1', name: '需求确认', status: 'done', deadline: '2026-12-01', isCurrent: false, values: { f1: '张三' } },
      { id: 's2', name: 'DFM 分析', status: 'pending', deadline: '', isCurrent: true, values: {} },
      { id: 's3', name: '3D 设计', status: 'pending', deadline: '', isCurrent: false, values: {} },
    ],
  };
}
/** 规范 v4 数据（带一个项目）；opts.projects 可替换 */
function v4Data(opts) {
  const o = opts || {};
  const projects = o.projects === undefined ? [sampleProject(o.name || '项目一')] : o.projects;
  projects.forEach((p) => { if (p && !p.lifecycle && Array.isArray(p.fields)) p.lifecycle = LM.buildLifecycle(LM.defaultTemplate16949()); });
  return {
    version: 4,
    activeProjectId: o.activeProjectId === undefined ? (projects.length ? projects[0].id : '') : o.activeProjectId,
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
    projects,
  };
}
console.log('[1] v1~v3 → v4 升级（清空项目、保留设置、补标准树种子）');
check('旧版本 1/2/3 都升到 v4 并清空 projects / activeProjectId', () => {
  [1, 2, 3].forEach((v) => {
    const out = store.migrate(legacyData(v));
    assert.strictEqual(out.data.version, 4);
    assert.strictEqual(out.changed, true);
    assert.deepStrictEqual(out.data.projects, []);
    assert.strictEqual(out.data.activeProjectId, '');
    assert.strictEqual(store.validateShape(out.data), null);
  });
});
check('设置原样保留：appName / appearance / mindmap / newProjectPreset / layout', () => {
  const out = store.migrate(legacyData(3)).data;
  const s = out.settings;
  assert.strictEqual(s.appName, '老工作台');
  assert.deepStrictEqual(s.appearance, { sidebarBg: '#f7f9fc', sidebarFg: '#1f2937' });
  assert.deepStrictEqual(s.mindmap, { currentColor: '#123456', normalColor: '#eef2f7' });
  assert.deepStrictEqual(s.newProjectPreset, { sections: [{ name: '设计', dateFolder: true, tags: [] }] });
  assert.strictEqual(out.layout.home.panels.mindmap.span, 6);
  assert.strictEqual(out.layout.home.panels.mindmap.height, 500);
  assert.strictEqual(out.layout.home.panels.overdue.height, 300);
});
check('settings.project 只保留 dockOrder（旧全局排序/显隐等字段清除）', () => {
  const out = store.migrate(legacyData(3)).data;
  assert.deepStrictEqual(out.settings.project, { dockOrder: ['open-root', 'settings'] });
});
check('补新版默认：standardTrees 种子 Default（45 条）', () => {
  const out = store.migrate(legacyData(3)).data;
  const st = out.settings.standardTrees;
  assert.strictEqual(st.activeId, 'default');
  assert.strictEqual(st.trees.length, 1);
  assert.strictEqual(st.trees[0].id, 'default');
  assert.strictEqual(st.trees[0].name, 'Default');
  assert.strictEqual(st.trees[0].dirs.length, 45);
  assert.ok(st.trees[0].dirs.indexOf('2_WIP/01_2D') !== -1);
});
check('升级幂等：二次 migrate 不再产生变更', () => {
  const once = store.migrate(legacyData(3)).data;
  const twice = store.migrate(JSON.parse(JSON.stringify(once)));
  assert.strictEqual(twice.changed, false);
  assert.deepStrictEqual(twice.data, once);
});
check('旧 v4 项目缺主机厂/状态 → 迁移补默认 customer 空串 + status doing，非法状态回退 doing', () => {
  const p = sampleProject();
  delete p.customer;
  delete p.status;
  const out = store.migrate(v4Data({ projects: [p] }));
  assert.strictEqual(out.changed, true);
  assert.strictEqual(out.data.projects[0].customer, '');
  assert.strictEqual(out.data.projects[0].status, 'doing');
  assert.deepStrictEqual(out.data.projects[0].refs, []);
  const p2 = sampleProject();
  p2.customer = ' 北汽 ';
  p2.status = 'whatever';
  const out2 = store.migrate(v4Data({ projects: [p2] }));
  assert.strictEqual(out2.data.projects[0].customer, '北汽');
  assert.strictEqual(out2.data.projects[0].status, 'doing');
  const again = store.migrate(JSON.parse(JSON.stringify(out2.data)));
  assert.strictEqual(again.changed, false);
});
check('v4 项目原样保留；缺默认值的坏 settings 被补齐', () => {
  const data = v4Data();
  const same = store.migrate(JSON.parse(JSON.stringify(data)));
  assert.strictEqual(same.changed, false);
  assert.strictEqual(same.data.projects.length, 1);
  const bare = { version: 4, activeProjectId: '', savedAt: 1, settings: {}, projects: [] };
  const out = store.migrate(bare);
  assert.strictEqual(out.changed, true);
  assert.deepStrictEqual(out.data.settings.project, { dockOrder: [] });
  assert.deepStrictEqual(out.data.settings.newProjectPreset, { sections: [] });
  assert.deepStrictEqual(out.data.settings.mindmap, { currentColor: '#2563eb', normalColor: '#eef2f7' });
  assert.strictEqual(out.data.settings.standardTrees.trees[0].name, 'Default');
  assert.strictEqual(out.data.layout.home.panels.mindmap.span, 12);
  assert.strictEqual(store.validateShape(out.data), null);
});
check('手改坏的 settings 被纠偏（dockOrder 过滤 / 预设与标准树兜底）', () => {
  const data = v4Data();
  data.settings.project = { dockOrder: ['a', 5, 'b'], hiddenSections: ['x'] };
  data.settings.newProjectPreset = { sections: '坏数据' };
  data.settings.standardTrees = { trees: 'bad', activeId: 'x' };
  data.settings.mindmap.currentColor = 'red';
  const out = store.migrate(data);
  assert.strictEqual(out.changed, true);
  assert.deepStrictEqual(out.data.settings.project, { dockOrder: ['a', 'b'] });
  assert.deepStrictEqual(out.data.settings.newProjectPreset, { sections: [] });
  assert.strictEqual(out.data.settings.standardTrees.trees[0].id, 'default');
  assert.strictEqual(out.data.settings.mindmap.currentColor, '#2563eb');
});
check('v4 数据的画布异常被静默修正且不丢项目', () => {
  const data = v4Data();
  const p = data.projects[0];
  p.stages[0].x = NaN;
  p.stages[0].w = -5;
  p.links = [{ id: 'bad', from: 's1', to: 's9', label: '' }];
  const out = store.migrate(data);
  assert.strictEqual(out.changed, true);
  assert.strictEqual(out.data.projects.length, 1);
  assert.strictEqual(out.data.projects[0].stages[0].x, 48);
  assert.strictEqual(out.data.projects[0].stages[0].w, 120);
  assert.deepStrictEqual(out.data.projects[0].links, []);
  assert.strictEqual(store.validateShape(out.data), null);
});
check('无法识别的根结构原样返回（交给 validateShape 判损坏）', () => {
  assert.deepStrictEqual(store.migrate(null), { data: null, changed: false });
  assert.deepStrictEqual(store.migrate([]), { data: [], changed: false });
  assert.strictEqual(store.migrate('x').changed, false);
});
console.log('[2] 数据校验与默认空工作台');
check('旧版本数据被拒绝（必须先升级）', () => {
  assert.ok(store.validateShape(legacyData(3)));
  assert.ok(store.validateShape(legacyData(1)));
});
check('升级结果通过校验', () => {
  assert.strictEqual(store.validateShape(store.migrate(legacyData(3)).data), null);
});
check('默认数据：v4 空工作台 + 标准树种子，合法', () => {
  const d = store.defaultData();
  assert.strictEqual(store.validateShape(d), null);
  assert.strictEqual(d.version, 4);
  assert.deepStrictEqual(d.projects, []);
  assert.strictEqual(d.activeProjectId, '');
  assert.deepStrictEqual(d.settings.project, { dockOrder: [] });
  assert.strictEqual(d.settings.standardTrees.trees[0].name, 'Default');
  assert.strictEqual(d.settings.standardTrees.trees[0].dirs.length, 45);
});
check('空工作台自洽校验：空数组必须配空 id；空数组配旧 id 判损坏', () => {
  const d = v4Data({ projects: [], activeProjectId: '' });
  assert.strictEqual(store.validateShape(d), null);
  d.activeProjectId = 'p1';
  assert.strictEqual(store.validateShape(d), '空工作台必须没有当前项目');
});
check('v4 项目结构校验：缺字段给出具体原因', () => {
  const bad = v4Data();
  bad.projects[0].stages[0].status = 'active';
  assert.ok(store.validateShape(bad).indexOf('阶段状态非法') === 0);
  const bad2 = v4Data();
  bad2.projects[0].id = '';
  assert.strictEqual(store.validateShape(bad2), '项目缺少 id');
});
function withDataDir(name, fn) {
  const saved = process.env.WB_DATA_DIR;
  const dir = path.join(tmpRoot, name);
  fs.mkdirSync(dir, { recursive: true });
  process.env.WB_DATA_DIR = dir;
  try {
    return fn(dir);
  } finally {
    process.env.WB_DATA_DIR = saved;
  }
}
console.log('[3] 启动加载：旧文件升级落盘、新文件写默认数据');
check('v3 文件加载后为 v4、项目清空、设置保留并落盘', () => {
  withDataDir('load-legacy', (dir) => {
  const inst = store.init({ getPath: () => dir });
  fs.writeFileSync(inst.file, JSON.stringify(legacyData(3)), 'utf8');
  const res = inst.load();
  assert.strictEqual(res.ok, true);
  assert.strictEqual(res.recovered, false);
  assert.strictEqual(res.data.version, 4);
  assert.deepStrictEqual(res.data.projects, []);
  assert.strictEqual(res.data.activeProjectId, '');
  assert.strictEqual(res.data.settings.appName, '老工作台');
  assert.strictEqual(res.data.settings.standardTrees.trees[0].name, 'Default');
  const onDisk = JSON.parse(fs.readFileSync(inst.file, 'utf8'));
  assert.strictEqual(onDisk.version, 4);
  assert.strictEqual(onDisk.projects.length, 0);
  assert.strictEqual(onDisk.settings.appName, '老工作台');
  assert.strictEqual(onDisk.settings.project.hiddenSections, undefined);
  });
});
check('没有数据文件时首次加载写入默认空工作台', () => {
  withDataDir('load-fresh', (dir) => {
  const inst = store.init({ getPath: () => dir });
  const res = inst.load();
  assert.strictEqual(res.ok, true);
  assert.strictEqual(res.created, true);
  assert.strictEqual(res.data.version, 4);
  assert.deepStrictEqual(res.data.projects, []);
  assert.strictEqual(res.data.activeProjectId, '');
  });
});
check('v4 项目改完能保存并通过校验', () => {
  withDataDir('save-v4', (dir) => {
  const inst = store.init({ getPath: () => dir });
  const data = v4Data();
  data.projects[0].stages[0].values.f1 = '张三';
  assert.strictEqual(inst.validateShape(data), null);
  const saved = inst.save(data);
  assert.strictEqual(saved.ok, true);
  const loaded = inst.load().data;
  assert.strictEqual(loaded.projects[0].stages[0].values.f1, '张三');
  assert.strictEqual(loaded.activeProjectId, 'p1');
  });
});
console.log('[3.5] 首页生命周期模型');
check('默认 16949 检查表 5 类 31 项；显式空检查表保留为空、缺省才补默认', () => {
  const t = LM.defaultTemplate16949();
  assert.strictEqual(t.groups.length, 5);
  assert.strictEqual(t.items.length, 31);
  const empty = LM.normalizeTemplate16949({ groups: [], items: [] });
  assert.deepStrictEqual([empty.groups.length, empty.items.length], [0, 0]);
  assert.strictEqual(LM.normalizeTemplate16949(undefined).items.length, 31);
  const st = { template16949: empty };
  assert.strictEqual(LM.ensureTemplate16949(st), false);
  assert.deepStrictEqual(st.template16949, { groups: [], items: [] });
});
check('检查表展开为项目副本（6 阶段带起止日期与色板色）/ 条目独立起止与整体状态 / 汇总 / 补齐幂等', () => {
  const t = LM.defaultTemplate16949();
  assert.strictEqual(t.items.some((it) => 'req' in it), false);
  const lc = LM.buildLifecycle(t);
  assert.deepStrictEqual([lc.stages.length, lc.items.length, 'currentStageId' in lc, lc.stages.every((s) => LM.isValidDate(s.start) && LM.isValidDate(s.end) && LM.isHexColor(s.color))], [6, 31, false, true]);
  assert.deepStrictEqual([lc.items[0].start, lc.items[0].end, lc.items[0].status, 'req' in lc.items[0]], [lc.stages[0].start, lc.stages[0].end, 'todo', false]);
  assert.deepStrictEqual(LM.PROGS, ['todo', 'done']);
  assert.strictEqual(LM.nextProg, undefined);
  assert.deepStrictEqual(lc.pins, []);
  assert.strictEqual(LM.itemRangeError('2000-01-01', LM.addDays('2000-01-01', 3660)), '交付物跨度不能超过 3660 天');
  assert.strictEqual(LM.itemRangeError('2026-1-1', '2026-01-05'), '交付物起止日期须为 1970–2100 年间的 YYYY-MM-DD');
  assert.deepStrictEqual(LM.dragRange({ start: '2026-01-10', end: '2026-01-15' }, 'move', 3), { start: '2026-01-13', end: '2026-01-18', moved: true });
  const old = LM.normalizeLifecycle({ stages: [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }], groups: [{ id: 'g', code: 'A', name: 'G' }], items: [{ id: 'i', groupId: 'g', name: 'I', req: { a: 'must' }, progress: { a: 'doing' } }] }, t, '2026-03-01');
  assert.deepStrictEqual([old.items[0].start, old.items[0].status, 'req' in old.items[0]], ['2026-03-01', 'todo', false]);
  const project = { lifecycle: lc };
  assert.strictEqual(LM.ensureLifecycle(project, LM.defaultTemplate16949()), false);
  const p2 = {};
  assert.strictEqual(LM.ensureLifecycle(p2, LM.defaultTemplate16949()), true);
  assert.strictEqual(p2.lifecycle.items.length, 31);
  const sum = LM.summary(lc);
  assert.deepStrictEqual([sum.currentIndex, sum.stageCount, 'mustTotal' in sum], [0, 6, false]);
});
console.log('[4] 画布数据不得污染落盘');
function projectWithCanvas() {
  const p = v4Data().projects[0];
  p.stages[0].x = NaN;
  p.stages[0].y = 'abc';
  p.stages[0].w = -5;
  p.stages[0].h = 99999;
  p.stages[1].x = 300;
  p.stages[1].y = 200;
  p.stages[1].w = 240;
  p.stages[1].h = 96;
  p.links = [
    { id: 'l1', from: 's1', to: 's2', label: '' }, { id: 'l2', from: 's1', to: 's1' },
    { id: 'l3', from: 's1', to: 's9' }, { id: 'l4', from: 's1', to: 's2' },
    { id: 'l5', from: 's2', to: 's3', label: 123 },
  ];
  return p;
}
check('非法坐标被修正，整体校验仍通过', () => {
  const data = v4Data();
  data.projects[0] = projectWithCanvas();
  assert.strictEqual(store.validateShape(data), null);
  store.sanitizeProjectCanvas(data.projects[0]);
  const s = data.projects[0].stages[0];
  assert.strictEqual(s.x, 48);
  assert.strictEqual(s.y, 48);
  assert.strictEqual(s.w, 120);
  assert.strictEqual(s.h, 1200);
  assert.strictEqual(store.validateShape(data), null);
});
check('合法坐标不被改写', () => {
  const p = projectWithCanvas();
  store.sanitizeProjectCanvas(p);
  const s = p.stages[1];
  assert.strictEqual(s.x, 300);
  assert.strictEqual(s.y, 200);
  assert.strictEqual(s.w, 240);
  assert.strictEqual(s.h, 96);
});
check('悬空 / 自环 / 重复连线被丢弃', () => {
  const p = projectWithCanvas();
  store.sanitizeProjectCanvas(p);
  assert.deepStrictEqual(
    p.links.map((l) => l.id),
    ['l1', 'l5']
  );
  assert.strictEqual(p.links[1].label, '');
});
check('无画布字段的数据不被改动（不产生无谓落盘）', () => {
  const data = v4Data();
  const before = JSON.stringify(data);
  const changed = store.sanitizeProjectCanvas(data.projects[0]);
  assert.strictEqual(changed, false);
  assert.strictEqual(JSON.stringify(data), before);
});
check('连线数量与标签长度有上限', () => {
  const p = sampleProject();
  p.stages = Array.from({ length: 40 }, (_, i) => ({
    id: 'n' + i,
    name: 'n' + i,
    status: 'pending',
    deadline: '',
    isCurrent: i === 0,
    values: {},
  }));
  p.links = [];
  outer: for (let i = 0; i < 40; i++) {
    for (let j = 0; j < 40; j++) {
      if (i === j) continue;
      p.links.push({ id: 'l' + p.links.length, from: 'n' + i, to: 'n' + j, label: 'y'.repeat(240) });
      if (p.links.length >= 520) break outer;
    }
  }
  store.sanitizeProjectCanvas(p);
  assert.strictEqual(p.links.length, 500);
  assert.strictEqual(p.links[0].label.length, 200);
});
console.log('[5] 异常数据不覆盖原件');
check('结构损坏时先归档原件，可从 .corrupt-* 找回', () => {
  withDataDir('corrupt', (dir) => {
  const inst = store.init({ getPath: () => dir });
  // 缺 id 的项目：migrate 不会修，validateShape 必然拒绝，触发恢复流程
  const broken = { version: 4, activeProjectId: 'p1', projects: [{ id: '', name: '坏数据', stages: [], fields: [] }] };
  fs.writeFileSync(inst.file, JSON.stringify(broken), 'utf8');
  const res = inst.load();
  assert.strictEqual(res.ok, true);
  assert.strictEqual(res.recovered, true);
  const archives = fs.readdirSync(dir).filter((f) => f.indexOf('.corrupt-') !== -1);
  assert.ok(archives.length > 0, '应生成 .corrupt-* 归档');
  const saved = JSON.parse(fs.readFileSync(path.join(dir, archives[archives.length - 1]), 'utf8'));
  assert.strictEqual(saved.projects[0].name, '坏数据');
  assert.deepStrictEqual(res.data.projects, []);
  assert.strictEqual(res.data.version, 4);
  });
});
check('主文件损坏、.bak 是旧版本数据：恢复时同样走升级', () => {
  withDataDir('corrupt-bak', (dir) => {
  const inst = store.init({ getPath: () => dir });
  fs.writeFileSync(inst.file, '{ bad json', 'utf8');
  fs.writeFileSync(path.join(dir, 'workbench-data.bak.json'), JSON.stringify(legacyData(3)), 'utf8');
  const res = inst.load();
  assert.strictEqual(res.ok, true);
  assert.strictEqual(res.recovered, true);
  assert.strictEqual(res.data.version, 4);
  assert.deepStrictEqual(res.data.projects, []);
  assert.strictEqual(res.data.activeProjectId, '');
  assert.strictEqual(res.data.settings.appName, '老工作台');
  assert.strictEqual(res.data.settings.standardTrees.trees[0].name, 'Default');
  });
});
console.log('[6] 数据目录与 userData 分离（%APPDATA%\\Workbench\\data）');
function withoutDataDir(fn) {
  const saved = process.env.WB_DATA_DIR;
  delete process.env.WB_DATA_DIR;
  try {
    return fn();
  } finally {
    process.env.WB_DATA_DIR = saved;
  }
}
check('设置 WB_DATA_DIR 时行为不变（不搬迁、不建 data 子目录）', () => {
  const inst = store.init({ getPath: () => path.join(tmpRoot, 'Workbench') });
  assert.strictEqual(inst.dataDir, process.env.WB_DATA_DIR);
  assert.strictEqual(inst.file, path.join(process.env.WB_DATA_DIR, 'workbench-data.json'));
});
check('首次启动把旧位置的数据搬到 data/ 子目录，加载时照常升级', () => {
  withoutDataDir(() => {
    const appData = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-migrate-'));
    const legacyDir = path.join(appData, 'Workbench');
    fs.mkdirSync(legacyDir, { recursive: true });
    const raw = JSON.stringify(legacyData(1), null, 2);
    fs.writeFileSync(path.join(legacyDir, 'workbench-data.json'), raw, 'utf8');
    const inst = store.init({ getPath: () => appData });
    assert.strictEqual(inst.dataDir, path.join(legacyDir, 'data'));
    assert.strictEqual(inst.file, path.join(legacyDir, 'data', 'workbench-data.json'));
    assert.ok(fs.existsSync(inst.file), '新位置应有数据文件');
    assert.strictEqual(fs.readFileSync(inst.file, 'utf8'), raw, '搬迁不得改动内容');
    assert.ok(!fs.existsSync(path.join(legacyDir, 'workbench-data.json')), '旧位置文件应已搬走');
    const res = inst.load();
    assert.strictEqual(res.ok, true);
    assert.strictEqual(res.data.version, 4);
    assert.deepStrictEqual(res.data.projects, []);
    assert.strictEqual(res.data.settings.appName, '老工作台');
    fs.rmSync(appData, { recursive: true, force: true });
  });
});
check('新旧位置都有文件时以新目录为准，且不删旧文件', () => {
  withoutDataDir(() => {
    const appData = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-migrate-'));
    const legacyDir = path.join(appData, 'Workbench');
    const dataDir = path.join(legacyDir, 'data');
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(path.join(dataDir, 'workbench-data.json'), JSON.stringify(v4Data({ name: '新目录A' })), 'utf8');
    fs.writeFileSync(path.join(legacyDir, 'workbench-data.json'), JSON.stringify(v4Data({ name: '旧目录B' })), 'utf8');
    const inst = store.init({ getPath: () => appData });
    assert.strictEqual(inst.dataDir, dataDir);
    assert.strictEqual(inst.load().data.projects[0].name, '新目录A');
    assert.ok(fs.existsSync(path.join(legacyDir, 'workbench-data.json')), '旧文件不应被删除');
    fs.rmSync(appData, { recursive: true, force: true });
  });
});
console.log('[7] 搬迁的完整性：半成品不采信、备份不落下');
check('半成品数据文件识别：0 字节 / 坏 JSON / null / 数组 一律不可用', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-valid-'));
  const f = path.join(dir, 'x.json');
  fs.writeFileSync(f, '', 'utf8');
  assert.strictEqual(store.isValidDataFile(f), false);
  fs.writeFileSync(f, '{bad json', 'utf8');
  assert.strictEqual(store.isValidDataFile(f), false);
  fs.writeFileSync(f, 'null', 'utf8');
  assert.strictEqual(store.isValidDataFile(f), false);
  fs.writeFileSync(f, '[]', 'utf8');
  assert.strictEqual(store.isValidDataFile(f), false);
  fs.writeFileSync(f, JSON.stringify(v4Data()), 'utf8');
  assert.strictEqual(store.isValidDataFile(f), true);
  fs.rmSync(dir, { recursive: true, force: true });
});
check('新目录预置 0 字节半成品：不采信，仍能读到旧目录的数据', () => {
  withoutDataDir(() => {
    const appData = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-migrate-'));
    const legacyDir = path.join(appData, 'Workbench');
    const dataDir = path.join(legacyDir, 'data');
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(path.join(legacyDir, 'workbench-data.json'), JSON.stringify(v4Data({ name: '旧目录完好数据' })), 'utf8');
    fs.writeFileSync(path.join(dataDir, 'workbench-data.json'), '', 'utf8');
    const inst = store.init({ getPath: () => appData });
    const res = inst.load();
    assert.strictEqual(res.ok, true);
    assert.strictEqual(res.data.projects[0].name, '旧目录完好数据');
    assert.strictEqual(store.isValidDataFile(inst.file), true, '落盘后主文件必须可解析');
    fs.rmSync(appData, { recursive: true, force: true });
  });
});
check('旧目录只剩 .bak 时，备份也要搬到新目录', () => {
  withoutDataDir(() => {
    const appData = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-migrate-'));
    const legacyDir = path.join(appData, 'Workbench');
    fs.mkdirSync(legacyDir, { recursive: true });
    fs.writeFileSync(path.join(legacyDir, 'workbench-data.bak.json'), JSON.stringify(v4Data({ name: '旧目录备份' })), 'utf8');
    const inst = store.init({ getPath: () => appData });
    assert.strictEqual(inst.dataDir, path.join(legacyDir, 'data'));
    const movedBak = path.join(legacyDir, 'data', 'workbench-data.bak.json');
    assert.ok(fs.existsSync(movedBak), '.bak 应搬到新目录');
    assert.strictEqual(JSON.parse(fs.readFileSync(movedBak, 'utf8')).projects[0].name, '旧目录备份');
    fs.rmSync(appData, { recursive: true, force: true });
  });
});
check('新目录主文件损坏且本地 .bak 不可用时，退到旧目录的 .bak', () => {
  withoutDataDir(() => {
    const appData = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-migrate-'));
    const legacyDir = path.join(appData, 'Workbench');
    const dataDir = path.join(legacyDir, 'data');
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(path.join(dataDir, 'workbench-data.json'), '{ bad json', 'utf8');
    fs.writeFileSync(path.join(dataDir, 'workbench-data.bak.json'), 'not json', 'utf8');
    fs.writeFileSync(path.join(legacyDir, 'workbench-data.bak.json'), JSON.stringify(v4Data({ name: '旧目录备份' })), 'utf8');
    const inst = store.init({ getPath: () => appData });
    const res = inst.load();
    assert.strictEqual(res.ok, true);
    assert.strictEqual(res.recovered, true);
    assert.strictEqual(res.data.projects[0].name, '旧目录备份');
    fs.rmSync(appData, { recursive: true, force: true });
  });
});
console.log('[8] 项目管理 · 模板清单与默认树种子');
const projectModel = require('../src/modules/project/model');
const projectTemplate = require('../assets/project-template.json');
const TEMPLATE_TOP_DIRS = ['1_INCOMING_DATA', '2_WIP', '3_DELIVERY', '4_DOCS', '5_MISCELLANEOUS'];
check('模板 45 条目录、无 Thumbs.db、无重复项', () => {
  assert.ok(Array.isArray(projectTemplate.dirs), '模板应有 dirs 数组');
  assert.strictEqual(projectTemplate.dirs.length, 45);
  const lower = projectTemplate.dirs.map((d) => String(d).toLowerCase());
  assert.ok(
    lower.every((d) => d.indexOf('thumbs.db') === -1),
    '模板不应包含 Thumbs.db'
  );
  assert.strictEqual(new Set(projectTemplate.dirs).size, projectTemplate.dirs.length, '模板目录不应重复');
});
check('模板全部为相对路径、正斜杠、以五个顶层目录开头', () => {
  projectTemplate.dirs.forEach((dir) => {
    assert.strictEqual(typeof dir, 'string');
    assert.ok(dir.length > 0 && dir === dir.trim(), '不能有空项或首尾空格: ' + JSON.stringify(dir));
    assert.ok(!path.isAbsolute(dir), '不能是绝对路径: ' + dir);
    assert.ok(!/^[A-Za-z]:/.test(dir), '不能带盘符: ' + dir);
    assert.ok(dir.indexOf('\\') === -1, '必须用正斜杠: ' + dir);
    assert.ok(!dir.endsWith('/'), '不能以斜杠结尾: ' + dir);
    assert.ok(
      dir.split('/').every((seg) => seg && seg !== '.' && seg !== '..'),
      '路径段非法: ' + dir
    );
    assert.ok(TEMPLATE_TOP_DIRS.indexOf(dir.split('/')[0]) !== -1, '顶层目录不合法: ' + dir);
  });
});
check('默认树种子与模板同源同序（45 条，normDirs 清洗后不丢项）', () => {
  const seed = treePreset.defaultTreeSeed();
  assert.strictEqual(seed.id, 'default');
  assert.strictEqual(seed.name, 'Default');
  assert.deepStrictEqual(seed.dirs, projectTemplate.dirs);
});
console.log('[9] 项目管理 · 标签表单校验');
check('名称 / 索引名 / 路径任一为空白都不通过，并指明字段', () => {
  const blank = projectModel.validateTagInput({ name: '  ', index: '\t', path: ' ' });
  assert.strictEqual(blank.ok, false);
  assert.deepStrictEqual(Object.keys(blank.errors).sort(), ['index', 'name', 'path']);
  assert.ok(blank.errors.name && blank.errors.index && blank.errors.path);
  const none = projectModel.validateTagInput();
  assert.strictEqual(none.ok, false);
  assert.deepStrictEqual(Object.keys(none.errors).sort(), ['index', 'name', 'path']);
  const good = projectModel.validateTagInput({ name: '前保险杠', index: 'a-B_9', path: 'D:\\p\\2_WIP\\02_3D' });
  assert.strictEqual(good.ok, true);
  assert.deepStrictEqual(good.errors, {});
  assert.strictEqual(good.value.name, '前保险杠');
});
check('只缺其中两项时只报缺失的字段', () => {
  const r = projectModel.validateTagInput({ name: '前保险杠', index: ' ', path: '   ' });
  assert.strictEqual(r.ok, false);
  assert.deepStrictEqual(Object.keys(r.errors).sort(), ['index', 'path']);
  assert.ok(!r.errors.name, '名称已填不应报错');
});
check('索引名只放行英文数字下划线短横线', () => {
  const mk = (index) => projectModel.validateTagInput({ name: '前保险杠', index: index, path: 'D:\\p' });
  assert.strictEqual(mk('a-B_9').ok, true);
  ['中文', 'a b', 'a.b', '../x', 'a/b', ''].forEach((bad) => {
    const r = mk(bad);
    assert.strictEqual(r.ok, false, '应拒绝索引名: ' + JSON.stringify(bad));
    assert.ok(r.errors.index, '应给出 index 错误: ' + JSON.stringify(bad));
  });
});
console.log('[10] 项目管理 · 时间戳');
check('formatStamp 严格 YYYY-MM-DD HH:mm 且补零', () => {
  assert.strictEqual(projectModel.formatStamp(new Date(2026, 0, 5, 8, 7)), '2026-01-05 08:07');
  assert.strictEqual(projectModel.formatStamp(new Date(2026, 11, 9, 18, 30, 59)), '2026-12-09 18:30');
  assert.strictEqual(projectModel.formatStamp(new Date(2026, 9, 10, 0, 0)), '2026-10-10 00:00');
  assert.strictEqual(projectModel.formatDateTime(0), '');
  assert.strictEqual(projectModel.formatDateTime(NaN), '');
});
console.log('[11] 项目管理 · md 记录解析');
check('带时间戳的记录行解析出 title / date / time', () => {
  const e = projectModel.parseEntryLine('# 前保险杠总成.stp 2026-12-09 18:30');
  assert.ok(e);
  assert.strictEqual(e.title, '前保险杠总成.stp');
  assert.strictEqual(e.date, '2026-12-09');
  assert.strictEqual(e.time, '18:30');
  assert.strictEqual(projectModel.parseEntryLine('## 文件名 2026-12-09 18:30').title, '文件名');
});
check('一级标题（标签名）/ 无时间戳 / 空行 / 表格行 / 正文都不算记录', () => {
  assert.strictEqual(projectModel.parseEntryLine('# 没有时间'), null);
  assert.strictEqual(projectModel.parseEntryLine('## 二级标题'), null);
  assert.strictEqual(projectModel.parseEntryLine(''), null);
  assert.strictEqual(projectModel.parseEntryLine('    '), null);
  assert.strictEqual(projectModel.parseEntryLine(null), null);
  assert.strictEqual(projectModel.parseEntryLine('| 时间 | 文件 |'), null);
  assert.strictEqual(projectModel.parseEntryLine('普通正文 2026-12-09 18:30'), null);
});
console.log('[12] 项目管理 · 按日期聚合');
check('同日期聚合成条数，不同日期分开，组内保持出现顺序', () => {
  const groups = projectModel.groupByDate([
    { date: '2026-12-09', time: '18:30', title: 'A' },
    { date: '2026-12-09', time: '09:05', title: 'B' },
    { date: '2026-12-08', time: '20:00', title: 'C' },
  ]);
  assert.strictEqual(groups.length, 2);
  assert.strictEqual(groups[0].date, '2026-12-09');
  assert.strictEqual(groups[0].count, 2);
  assert.deepStrictEqual(groups[0].items.map((i) => i.title), ['A', 'B']);
  assert.strictEqual(groups[1].date, '2026-12-08');
  assert.strictEqual(groups[1].count, 1);
});
check('未标注日期的分组排最后，空输入不报错', () => {
  const groups = projectModel.groupByDate([
    { date: '', time: '', title: '无日期' },
    { date: '2026-12-09', time: '18:30', title: 'A' },
  ]);
  assert.strictEqual(groups.length, 2);
  assert.strictEqual(groups[groups.length - 1].date, '');
  assert.strictEqual(groups[groups.length - 1].count, 1);
  assert.deepStrictEqual(projectModel.groupByDate([]), []);
  assert.deepStrictEqual(projectModel.groupByDate(null), []);
});
console.log('[13] 项目管理 · 失效索引台账');
check('可清理集合只含台账登记项，未登记的 md 不在其中', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-orphan-'));
  const project = projectModel.normalizeProject({
    id: 'p1',
    name: 'P',
    rootPath: dir,
    orphanIndexes: [
      { path: dir, index: 'OLD_A', removedAt: 1765200000000 },
      { path: dir, index: 'OLD_B', removedAt: 1765200000001 },
    ],
  });
  fs.writeFileSync(path.join(dir, 'OLD_A.md'), '# a', 'utf8');
  fs.writeFileSync(path.join(dir, 'OLD_B.md'), '# b', 'utf8');
  fs.writeFileSync(path.join(dir, '随手笔记.md'), '# keep', 'utf8');
  const cleanable = project.orphanIndexes.map((o) => projectModel.joinPath(o.path, projectModel.mdFileName(o.index)));
  const names = cleanable.map((f) => path.basename(f)).sort();
  assert.strictEqual(cleanable.length, 2);
  assert.deepStrictEqual(names, ['OLD_A.md', 'OLD_B.md']);
  assert.ok(names.indexOf('随手笔记.md') === -1, '未登记的 md 不应进入清理集合');
  assert.strictEqual(
    fs.readdirSync(dir).filter((f) => f.toLowerCase().endsWith('.md')).length,
    3,
    '目录里应有 3 个 md'
  );
  fs.rmSync(dir, { recursive: true, force: true });
});
check('normalizeProject 兜底：缺字段取默认值，非法台账项被过滤', () => {
  const empty = projectModel.normalizeProject();
  assert.strictEqual(empty.rootPath, '');
  assert.deepStrictEqual(empty.tags, []);
  assert.deepStrictEqual(empty.sections, []);
  assert.deepStrictEqual(empty.orphanIndexes, []);
  const messy = projectModel.normalizeProject({
    rootPath: 123,
    tags: [{ id: 't1' }, null, 'x'],
    orphanIndexes: [{ index: 'A' }, 0, null],
  });
  assert.strictEqual(messy.rootPath, '', '非字符串 rootPath 应回落到空串');
  assert.strictEqual(messy.tags.length, 1);
  assert.strictEqual(messy.orphanIndexes.length, 1);
});
console.log('[14] 项目管理 · 清理失效索引的结算（model.summarize / pathKey）');
const orphanOf = (p, index, removedAt) => ({ path: p, index: index, removedAt: removedAt });
const outcomeOf = (key, extra) => Object.assign({ key: key, ok: false, missing: false, error: '' }, extra);
const CLEAN_DIR = 'D:\\proj\\2_WIP';
function threeOrphans() {
  return [orphanOf(CLEAN_DIR, 'A', 1), orphanOf(CLEAN_DIR, 'B', 2), orphanOf(CLEAN_DIR, 'C', 3)];
}
check('全部成功：3 项勾选 3 项 ok → 剩余为空、removedCount=3', () => {
  const list = threeOrphans();
  const keys = list.map((o) => projectModel.orphanKey(o));
  const out = projectModel.summarize(
    list,
    keys,
    keys.map((k) => outcomeOf(k, { ok: true }))
  );
  assert.strictEqual(out.remaining.length, 0);
  assert.strictEqual(out.removedCount, 3);
  assert.deepStrictEqual(out.failed, []);
  assert.strictEqual(out.statusText, '已清理 3 项');
});
check('部分失败：成功的出账，outside-dir 的留在剩余台账并进失败明细', () => {
  const list = threeOrphans();
  const keys = list.map((o) => projectModel.orphanKey(o));
  const out = projectModel.summarize(list, keys, [
    outcomeOf(keys[0], { ok: true }),
    outcomeOf(keys[1], { ok: true }),
    outcomeOf(keys[2], { ok: false, error: 'outside-dir' }),
  ]);
  assert.strictEqual(out.remaining.length, 1);
  assert.strictEqual(out.remaining[0].index, 'C');
  assert.strictEqual(out.removedCount, 2);
  assert.strictEqual(out.failed.length, 1);
  assert.strictEqual(out.failed[0].key, keys[2]);
  assert.strictEqual(out.failed[0].orphan.index, 'C');
  assert.strictEqual(out.failed[0].errorText, '文件不在该目录下，已跳过');
  assert.strictEqual(out.statusText, '已清理 2 项，1 项未处理（见下）');
});
check('missing 计成功：文件本就不在，台账该条同样清掉', () => {
  const list = [orphanOf(CLEAN_DIR, 'GONE', 1)];
  const key = projectModel.orphanKey(list[0]);
  const out = projectModel.summarize(list, [key], [outcomeOf(key, { ok: false, missing: true, error: 'not-found' })]);
  assert.strictEqual(out.remaining.length, 0);
  assert.strictEqual(out.removedCount, 1);
  assert.deepStrictEqual(out.failed, []);
  assert.strictEqual(out.statusText, '已清理 1 项');
});
check('未勾选不动：3 项只勾 1 项，清完后仍剩 2 项（原样保留）', () => {
  const list = threeOrphans();
  const key = projectModel.orphanKey(list[0]);
  const out = projectModel.summarize(list, [key], [outcomeOf(key, { ok: true })]);
  assert.strictEqual(out.remaining.length, 2);
  assert.strictEqual(out.remaining[0], list[1]);
  assert.strictEqual(out.remaining[1], list[2]);
  assert.strictEqual(out.removedCount, 1);
  assert.deepStrictEqual(out.failed, []);
});
check('空勾选：一条都不动，文案为「没有勾选任何条目」', () => {
  const list = threeOrphans();
  const out = projectModel.summarize(list, [], []);
  assert.strictEqual(out.statusText, '没有勾选任何条目');
  assert.strictEqual(out.remaining.length, list.length);
  assert.strictEqual(out.remaining[0], list[0]);
  assert.strictEqual(out.removedCount, 0);
  assert.deepStrictEqual(out.failed, []);
});
check('路径判重同一口径：盘符大小写 / 分隔符 / 尾斜杠都不影响', () => {
  assert.strictEqual(projectModel.pathKey('D:\\A\\b'), projectModel.pathKey('d:/a/b/'));
  assert.strictEqual(projectModel.pathKey('D:\\A\\b'), projectModel.pathKey('d:\\a\\b\\\\'));
  assert.strictEqual(projectModel.pathKey('D:/A/B'), projectModel.pathKey('D:\\a\\b'));
  const a = orphanOf(CLEAN_DIR, 'A', 1);
  const b = orphanOf(CLEAN_DIR, 'A', 2);
  assert.strictEqual(projectModel.orphanKey(a), projectModel.orphanKey(b), '同一目录同一索引名应判为同一条');
  const legacyKeyOf = (o) => [o && o.path, o && o.index, o && o.removedAt].join('|');
  assert.notStrictEqual(legacyKeyOf(a), legacyKeyOf(b), '旧 keyOf 口径确实判不同');
});
check('主进程错误码翻成中文短语，未知码不裸奔', () => {
  assert.strictEqual(projectModel.cleanupErrorText('invalid-index'), '索引名非法，已跳过');
  assert.strictEqual(projectModel.cleanupErrorText('not-a-file'), '目标不是 .md 文件，已跳过');
  assert.strictEqual(projectModel.cleanupErrorText('outside-dir'), '文件不在该目录下，已跳过');
  assert.strictEqual(projectModel.cleanupErrorText('eacces'), '未能移入回收站');
  assert.strictEqual(projectModel.cleanupErrorText(''), '未能移入回收站');
});
console.log('\n全部通过：' + passed + ' 项');
fs.rmSync(tmpRoot, { recursive: true, force: true });
