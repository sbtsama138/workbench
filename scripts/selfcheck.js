'use strict';

/**
 * 自检脚本（无需 Electron）
 * ---------------------------------------------------------------
 * 覆盖：v1→v3 迁移（含落盘）、数据校验、默认数据、超期判断、画布几何与连线、配色换算。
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
const model = require('../src/modules/home/model');

let passed = 0;
function check(name, fn) {
  fn();
  passed++;
  console.log('  ok  ' + name);
}

function v1Data() {
  return {
    version: 1,
    activeProjectId: 'p_default',
    savedAt: 1765200000000,
    projects: [
      {
        id: 'p_default',
        name: '老项目',
        createdAt: 1765100000000,
        stages: [
          { id: 's1', name: '需求确认', status: 'done' },
          { id: 's2', name: 'DFM', status: 'active' },
          { id: 's3', name: '3D 设计', status: 'pending' },
        ],
      },
    ],
  };
}

console.log('[1] v1 → v3 迁移');
check('版本升到 3', () => {
  const out = store.migrate(v1Data());
  assert.strictEqual(out.data.version, 3);
  assert.strictEqual(out.changed, true);
});

check('active 转为 pending 且标记当前阶段', () => {
  const out = store.migrate(v1Data());
  const stages = out.data.projects[0].stages;
  assert.strictEqual(stages[1].status, 'pending');
  assert.strictEqual(stages[1].isCurrent, true);
  assert.strictEqual(stages[0].isCurrent, false);
  assert.strictEqual(stages[2].isCurrent, false);
});

check('补齐 deadline / values / fields / layout / settings', () => {
  const out = store.migrate(v1Data());
  const p = out.data.projects[0];
  assert.ok(Array.isArray(p.fields) && p.fields.length === 0);
  p.stages.forEach((s) => {
    assert.strictEqual(s.deadline, '');
    assert.deepStrictEqual(s.values, {});
  });
  assert.ok(out.data.layout.home.panels.mindmap.span <= 12);
  assert.strictEqual(out.data.settings.mindmap.currentColor, '#2563eb');
});

check('迁移幂等：二次迁移不再产生变更', () => {
  const once = store.migrate(v1Data()).data;
  const twice = store.migrate(JSON.parse(JSON.stringify(once)));
  assert.strictEqual(twice.changed, false);
});

check('删除字段后残缺字段定义被忽略', () => {
  const data = v1Data();
  data.version = 3;
  data.projects[0].fields = [{ id: 'f1', name: '负责人', type: 'text' }, { name: '无 id' }];
  const out = store.migrate(data);
  assert.strictEqual(out.data.projects[0].fields.length, 1);
});

console.log('[2] 数据校验');
check('v1 数据被拒绝（必须先迁移）', () => {
  assert.ok(store.validateShape(v1Data()));
});

check('迁移结果通过校验', () => {
  assert.strictEqual(store.validateShape(store.migrate(v1Data()).data), null);
});

check('三态旧值不会被误判为损坏', () => {
  const data = v1Data();
  const migrated = store.migrate(data).data;
  assert.strictEqual(store.validateShape(migrated), null);
});

check('默认数据合法', () => {
  assert.strictEqual(store.validateShape(store.defaultData()), null);
  assert.strictEqual(store.defaultData().projects[0].stages.length, 5);
});

console.log('[3] 启动加载：旧文件迁移并落盘');
check('v1 文件加载后为 v3 且数据未丢失', () => {
  const inst = store.init({ getPath: () => path.join(tmpRoot, 'Workbench') });
  fs.mkdirSync(path.join(tmpRoot, 'Workbench'), { recursive: true });
  fs.writeFileSync(inst.file, JSON.stringify(v1Data()), 'utf8');
  const res = inst.load();
  assert.strictEqual(res.ok, true);
  assert.strictEqual(res.data.version, 3);
  assert.strictEqual(res.data.projects[0].name, '老项目');
  assert.strictEqual(res.data.projects[0].stages.length, 3);
  const onDisk = JSON.parse(fs.readFileSync(inst.file, 'utf8'));
  assert.strictEqual(onDisk.version, 3);
});

check('改完能保存并通过校验', () => {
  const inst = store.init({ getPath: () => path.join(tmpRoot, 'Workbench') });
  const data = inst.load().data;
  data.projects[0].stages[0].deadline = '2026-12-01';
  data.projects[0].fields.push({ id: 'f1', name: '负责人', type: 'text' });
  data.projects[0].stages[0].values.f1 = '张三';
  assert.strictEqual(inst.save(data).ok, true);
  assert.strictEqual(inst.load().data.projects[0].stages[0].values.f1, '张三');
});

console.log('[4] 超期与日期');
check('未完成且过期 → 超期', () => {
  assert.strictEqual(model.isOverdue({ deadline: '2026-12-08', status: 'pending' }, '2026-12-09'), true);
  assert.strictEqual(model.isOverdue({ deadline: '2026-12-09', status: 'pending' }, '2026-12-09'), false);
  assert.strictEqual(model.isOverdue({ deadline: '2026-12-01', status: 'done' }, '2026-12-09'), false);
  assert.strictEqual(model.isOverdue({ deadline: '', status: 'pending' }, '2026-12-09'), false);
});

check('逾期天数', () => {
  assert.strictEqual(model.daysOverdue({ deadline: '2026-12-01' }, '2026-12-09'), 8);
  assert.strictEqual(model.daysOverdue({ deadline: '2026-12-20' }, '2026-12-09'), 0);
});

check('使用本地日期，不受 UTC 影响', () => {
  assert.strictEqual(model.toISODate(new Date(2026, 11, 9, 1, 30)), '2026-12-09');
});

console.log('[5] 布局与配色');
check('堆叠坐标', () => {
  const out = model.stackTops([100, 80, 60], 10);
  assert.deepStrictEqual(out.tops, [0, 110, 200]);
  assert.strictEqual(out.total, 260);
});

check('0 阶段不产生负高度', () => {
  const out = model.stackTops([], 14);
  assert.deepStrictEqual(out.tops, []);
  assert.strictEqual(out.total, 0);
});

check('RGB 越界自动收敛', () => {
  assert.strictEqual(model.rgbToHex(-5, 300, 128), '#00ff80');
  assert.strictEqual(model.rgbToHex(37, 99, 235), '#2563eb');
});

check('深色底用白字，浅色底用深字', () => {
  assert.strictEqual(model.contrastOn('#2563eb'), '#ffffff');
  assert.strictEqual(model.contrastOn('#eef2f7'), '#1b2433');
});

console.log('[6] 画布数据不得污染落盘');
function v2WithCanvas() {
  const data = store.migrate(v1Data()).data;
  const p = data.projects[0];
  p.stages[0].x = NaN;
  p.stages[0].y = 'abc';
  p.stages[0].w = -5;
  p.stages[0].h = 99999;
  p.stages[1].x = 300;
  p.stages[1].y = 200;
  p.stages[1].w = 240;
  p.stages[1].h = 96;
  p.links = [
    { id: 'l1', from: 's1', to: 's2', label: '' },
    { id: 'l2', from: 's1', to: 's1' },
    { id: 'l3', from: 's1', to: 's9' },
    { id: 'l4', from: 's1', to: 's2' },
    { id: 'l5', from: 's2', to: 's3', label: 123 },
  ];
  return data;
}

check('非法坐标被修正，整体校验仍通过', () => {
  const data = v2WithCanvas();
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
  const data = v2WithCanvas();
  store.sanitizeProjectCanvas(data.projects[0]);
  const s = data.projects[0].stages[1];
  assert.strictEqual(s.x, 300);
  assert.strictEqual(s.y, 200);
  assert.strictEqual(s.w, 240);
  assert.strictEqual(s.h, 96);
});

check('悬空 / 自环 / 重复连线被丢弃', () => {
  const data = v2WithCanvas();
  store.sanitizeProjectCanvas(data.projects[0]);
  const links = data.projects[0].links;
  assert.deepStrictEqual(
    links.map((l) => l.id),
    ['l1', 'l5']
  );
  assert.strictEqual(links[1].label, '');
  assert.strictEqual(store.validateShape(data), null);
});

check('无画布字段的数据不被改动（不产生无谓落盘）', () => {
  const data = store.migrate(v1Data()).data;
  const before = JSON.stringify(data);
  const changed = store.sanitizeProjectCanvas(data.projects[0]);
  assert.strictEqual(changed, false);
  assert.strictEqual(JSON.stringify(data), before);
});

console.log('[7] 异常数据不覆盖原件');
check('结构损坏时先归档原件，可从 .corrupt-* 找回', () => {
  const dir = path.join(tmpRoot, 'Workbench');
  fs.mkdirSync(dir, { recursive: true });
  const inst = store.init({ getPath: () => dir });
  // 缺 id 的项目：migrate 不会修，validateShape 必然拒绝，触发恢复流程
  const broken = { version: 3, activeProjectId: 'p1', projects: [{ id: '', name: '坏数据', stages: [], fields: [] }] };
  fs.writeFileSync(inst.file, JSON.stringify(broken), 'utf8');
  const res = inst.load();
  assert.strictEqual(res.ok, true);
  const archives = fs.readdirSync(dir).filter((f) => f.indexOf('.corrupt-') !== -1);
  assert.ok(archives.length > 0, '应生成 .corrupt-* 归档');
  const saved = JSON.parse(fs.readFileSync(path.join(dir, archives[archives.length - 1]), 'utf8'));
  assert.strictEqual(saved.projects[0].name, '坏数据');
});

check('面板 id 与持久化主键一致（改名会让旧布局变孤儿）', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'modules', 'home', 'panels.js'), 'utf8');
  const ids = [...src.matchAll(/\{\s*id:\s*'([^']+)'/g)].map((m) => m[1]).sort();
  const keys = Object.keys(store.DEFAULT_PANELS).sort();
  assert.deepStrictEqual(ids, keys);
});

console.log('[8] 画布几何与连线');
const canvas = require('../src/modules/home/canvas-model');

check('旧数据首次打开：按顺序横排一行，互不重叠', () => {
  const out = store.migrate(v1Data());
  const rects = out.data.projects[0].stages.map((s) => ({ x: s.x, y: s.y, w: s.w, h: s.h }));
  assert.strictEqual(new Set(rects.map((r) => r.y)).size, 1);
  for (let i = 1; i < rects.length; i++) {
    assert.ok(rects[i].x >= rects[i - 1].x + rects[i - 1].w, '第 ' + i + ' 个节点与左侧重叠');
  }
});

check('已有坐标不被迁移改写', () => {
  const data = v1Data();
  data.version = 3;
  const s0 = data.projects[0].stages[0];
  Object.assign(s0, { x: 900, y: 400, w: 320, h: 200 });
  const out = store.migrate(data);
  assert.strictEqual(out.data.projects[0].stages[0].x, 900);
  assert.strictEqual(out.data.projects[0].stages[0].y, 400);
  assert.strictEqual(out.data.projects[0].stages[0].w, 320);
  assert.strictEqual(out.data.projects[0].stages[0].h, 200);
});

check('部分节点已有坐标：缺的追加到最右，不叠上去', () => {
  const data = v1Data();
  data.version = 3;
  Object.assign(data.projects[0].stages[1], { x: 2000, y: 300, w: 280, h: 176 });
  store.migrate(data);
  const stages = data.projects[0].stages;
  stages.forEach((s) => {
    if (s === stages[1]) return;
    assert.ok(s.x >= 2000 + 280 + 36 - 1, '应追加到最右节点之后');
  });
});

check('画布默认值与数据层一致', () => {
  assert.deepStrictEqual(store.CANVAS_DEFAULTS, {
    width: canvas.DEFAULT_W,
    height: canvas.DEFAULT_H,
    gap: canvas.GAP,
    originX: canvas.ORIGIN_X,
    originY: canvas.ORIGIN_Y,
  });
});

check('连线从右侧出、左侧入；垂直时走上/下', () => {
  const a = { x: 0, y: 0, w: 100, h: 60 };
  const b = { x: 300, y: 0, w: 100, h: 60 };
  const p = canvas.pickSides(a, b);
  assert.strictEqual(p.x1, 100);
  assert.strictEqual(p.x2, 300);
  assert.strictEqual(p.y1, 30);
  assert.ok(canvas.linkPath(a, b).indexOf('M 100 30') === 0);

  const c = { x: 0, y: 300, w: 100, h: 60 };
  const q = canvas.pickSides(a, c);
  assert.strictEqual(q.y1, 60);
  assert.strictEqual(q.y2, 300);
});

check('网格吸附：默认落点 48 本身就是网格点', () => {
  assert.strictEqual(canvas.GRID, 22);
  assert.strictEqual(canvas.snapToGrid(48), 48);
  assert.strictEqual(canvas.snapToGrid(48 + 22), 70);
  assert.strictEqual(canvas.snapToGrid(47), 48);
  assert.strictEqual(canvas.snapToGrid(40), 48);
  assert.strictEqual(canvas.snapToGrid(26), 26);
  assert.strictEqual(canvas.snapToGrid(25), 26);
  assert.strictEqual(canvas.snapToGrid(249), 246);
});

check('网格吸附：负数与非法值', () => {
  assert.strictEqual(canvas.snapToGrid(-100), -106);
  assert.strictEqual(canvas.snapToGrid(-48), -40); // 相位是 48，-48 不在网格上
  assert.strictEqual(canvas.snapToGrid(-40), -40);
  assert.strictEqual(canvas.snapToGrid(-59), -62);
  assert.strictEqual(canvas.snapToGrid(NaN), canvas.ORIGIN_X);
  assert.strictEqual(canvas.snapToGrid('abc'), canvas.ORIGIN_X);
});

check('snapGeom：先吸附再 clamp（越界与尺寸边界）', () => {
  const g = canvas.snapGeom({ x: 19999.5, y: -19999.5, w: 99999, h: 1 });
  assert.strictEqual(g.x, 20000);
  assert.strictEqual(g.y, -19994);
  assert.strictEqual(g.w, canvas.MAX_W);
  assert.strictEqual(g.h, canvas.MIN_H);

  const phase = canvas.snapGeom({ x: 300, y: 200, w: 240, h: 96 });
  assert.strictEqual((phase.x - canvas.ORIGIN_X) % canvas.GRID, 0);
  assert.strictEqual((phase.y - canvas.ORIGIN_Y) % canvas.GRID, 0);
  assert.strictEqual(phase.w, 240);
  assert.strictEqual(phase.h, 96);

  const empty = canvas.snapGeom({});
  assert.strictEqual(empty.x, canvas.ORIGIN_X);
  assert.strictEqual(empty.y, canvas.ORIGIN_Y);
});

check('新节点落点接在最右侧', () => {
  const slot = canvas.nextSlot([{ x: 0, y: 0, w: 100, h: 50 }]);
  assert.strictEqual(slot.x, 100 + canvas.GAP);
  assert.strictEqual(slot.y, canvas.ORIGIN_Y);
});

check('连线数量与标签长度有上限', () => {
  const data = store.migrate(v1Data()).data;
  const p = data.projects[0];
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

console.log('[9] 数据目录与 userData 分离（%APPDATA%\\Workbench\\data）');
// 本段要验证「没有 WB_DATA_DIR 时的默认路径 + 一次性搬迁」，因此临时清掉全局变量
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

check('首次启动把旧位置的数据搬到 data/ 子目录', () => {
  withoutDataDir(() => {
    const appData = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-migrate-'));
    const legacyDir = path.join(appData, 'Workbench');
    fs.mkdirSync(legacyDir, { recursive: true });
    const raw = JSON.stringify(v1Data(), null, 2);
    fs.writeFileSync(path.join(legacyDir, 'workbench-data.json'), raw, 'utf8');

    const inst = store.init({ getPath: () => appData });
    assert.strictEqual(inst.dataDir, path.join(legacyDir, 'data'));
    assert.strictEqual(inst.file, path.join(legacyDir, 'data', 'workbench-data.json'));
    assert.ok(fs.existsSync(inst.file), '新位置应有数据文件');
    assert.strictEqual(fs.readFileSync(inst.file, 'utf8'), raw, '搬迁不得改动内容');
    assert.ok(!fs.existsSync(path.join(legacyDir, 'workbench-data.json')), '旧位置文件应已搬走');

    // 搬迁后仍能正常加载（旧数据照样走迁移）
    const res = inst.load();
    assert.strictEqual(res.ok, true);
    assert.strictEqual(res.data.projects[0].name, '老项目');
    fs.rmSync(appData, { recursive: true, force: true });
  });
});

check('新旧位置都有文件时以新目录为准，且不删旧文件', () => {
  withoutDataDir(() => {
    const appData = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-migrate-'));
    const legacyDir = path.join(appData, 'Workbench');
    const dataDir = path.join(legacyDir, 'data');
    fs.mkdirSync(dataDir, { recursive: true });
    const fresh = store.migrate(v1Data()).data;
    fresh.projects[0].name = '新目录A';
    const legacy = store.migrate(v1Data()).data;
    legacy.projects[0].name = '旧目录B';
    fs.writeFileSync(path.join(dataDir, 'workbench-data.json'), JSON.stringify(fresh), 'utf8');
    fs.writeFileSync(path.join(legacyDir, 'workbench-data.json'), JSON.stringify(legacy), 'utf8');

    const inst = store.init({ getPath: () => appData });
    assert.strictEqual(inst.dataDir, dataDir);
    assert.strictEqual(inst.load().data.projects[0].name, '新目录A');
    assert.ok(fs.existsSync(path.join(legacyDir, 'workbench-data.json')), '旧文件不应被删除');
    fs.rmSync(appData, { recursive: true, force: true });
  });
});

console.log('[10] 搬迁的完整性：半成品不采信、备份不落下');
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
  fs.writeFileSync(f, JSON.stringify(store.migrate(v1Data()).data), 'utf8');
  assert.strictEqual(store.isValidDataFile(f), true);
  fs.rmSync(dir, { recursive: true, force: true });
});

check('新目录预置 0 字节半成品：不采信，仍能读到旧目录的数据', () => {
  withoutDataDir(() => {
    const appData = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-migrate-'));
    const legacyDir = path.join(appData, 'Workbench');
    const dataDir = path.join(legacyDir, 'data');
    fs.mkdirSync(dataDir, { recursive: true });
    const good = store.migrate(v1Data()).data;
    good.projects[0].name = '旧目录完好数据';
    fs.writeFileSync(path.join(legacyDir, 'workbench-data.json'), JSON.stringify(good), 'utf8');
    // 上次复制被打断留下的残骸：0 字节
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
    const bak = store.migrate(v1Data()).data;
    bak.projects[0].name = '旧目录备份';
    fs.writeFileSync(path.join(legacyDir, 'workbench-data.bak.json'), JSON.stringify(bak), 'utf8');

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
    const bak = store.migrate(v1Data()).data;
    bak.projects[0].name = '旧目录备份';
    fs.writeFileSync(path.join(legacyDir, 'workbench-data.bak.json'), JSON.stringify(bak), 'utf8');

    const inst = store.init({ getPath: () => appData });
    const res = inst.load();
    assert.strictEqual(res.ok, true);
    assert.strictEqual(res.recovered, true);
    assert.strictEqual(res.data.projects[0].name, '旧目录备份');
    fs.rmSync(appData, { recursive: true, force: true });
  });
});

console.log('\n全部通过：' + passed + ' 项');

fs.rmSync(tmpRoot, { recursive: true, force: true });
