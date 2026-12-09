'use strict';

/**
 * 自检脚本（无需 Electron）
 * ---------------------------------------------------------------
 * 覆盖：v1→v3 迁移（含落盘）、数据校验、默认数据、超期判断、画布几何与连线、配色换算，
 *       以及项目管理模块的纯逻辑（模板清单、标签校验、时间戳、md 解析、日期聚合、
 *       项目级字段迁移、失效索引台账）。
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

console.log('[11] 项目管理 · 模板清单');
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

console.log('[12] 项目管理 · 标签表单校验');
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

console.log('[13] 项目管理 · 时间戳');
check('formatStamp 严格 YYYY-MM-DD HH:mm 且补零', () => {
  assert.strictEqual(projectModel.formatStamp(new Date(2026, 0, 5, 8, 7)), '2026-01-05 08:07');
  assert.strictEqual(projectModel.formatStamp(new Date(2026, 11, 9, 18, 30, 59)), '2026-12-09 18:30');
  assert.strictEqual(projectModel.formatStamp(new Date(2026, 9, 10, 0, 0)), '2026-10-10 00:00');
  assert.strictEqual(projectModel.formatDateTime(0), '');
  assert.strictEqual(projectModel.formatDateTime(NaN), '');
});

console.log('[14] 项目管理 · md 记录解析');
check('带时间戳的记录行解析出 title / date / time', () => {
  const e = projectModel.parseEntryLine('# 前保险杠总成.stp 2026-12-09 18:30');
  assert.ok(e);
  assert.strictEqual(e.title, '前保险杠总成.stp');
  assert.strictEqual(e.date, '2026-12-09');
  assert.strictEqual(e.time, '18:30');
});

check('二级标题 / 空行 / 表格行 / 正文不被误判为记录', () => {
  assert.strictEqual(projectModel.parseEntryLine('## 二级标题'), null);
  assert.strictEqual(projectModel.parseEntryLine(''), null);
  assert.strictEqual(projectModel.parseEntryLine('    '), null);
  assert.strictEqual(projectModel.parseEntryLine(null), null);
  assert.strictEqual(projectModel.parseEntryLine('| 时间 | 文件 |'), null);
  assert.strictEqual(projectModel.parseEntryLine('普通正文 2026-12-09 18:30'), null);
  // 设计约定（见 model.js 注释）：没有时间戳的一级标题仍算条目，归入「未标注日期」
  const undated = projectModel.parseEntryLine('# 没有时间');
  assert.ok(undated, '一级标题应被识别');
  assert.strictEqual(undated.date, '');
  assert.strictEqual(undated.time, '');
  assert.strictEqual(undated.title, '没有时间');
});

console.log('[15] 项目管理 · 按日期聚合');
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

console.log('[16] 项目管理 · 旧数据的项目级字段迁移');
function legacyProjectData() {
  const data = store.migrate(v1Data()).data;
  data.settings.mindmap.currentColor = '#123456';
  const p = data.projects[0];
  p.name = '老项目';
  delete p.rootPath;
  delete p.tags;
  delete p.orphanIndexes;
  delete data.settings.project;
  return data;
}

check('migrate 补齐 rootPath / tags / orphanIndexes / settings.project，原值不动', () => {
  const out = store.migrate(legacyProjectData());
  assert.strictEqual(out.changed, true);
  const p = out.data.projects[0];
  assert.strictEqual(p.rootPath, '');
  assert.deepStrictEqual(p.tags, []);
  assert.deepStrictEqual(p.orphanIndexes, []);
  assert.ok(Array.isArray(out.data.settings.project.dockOrder), 'settings.project.dockOrder 应为数组');
  assert.strictEqual(p.name, '老项目');
  assert.strictEqual(p.stages.length, 3);
  assert.strictEqual(out.data.settings.mindmap.currentColor, '#123456');
  assert.strictEqual(store.validateShape(out.data), null);
});

check('旧数据经 load 落盘后同样带上默认值', () => {
  withoutDataDir(() => {
    const appData = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-proj-'));
    const legacyDir = path.join(appData, 'Workbench');
    fs.mkdirSync(legacyDir, { recursive: true });
    fs.writeFileSync(path.join(legacyDir, 'workbench-data.json'), JSON.stringify(legacyProjectData()), 'utf8');

    const inst = store.init({ getPath: () => appData });
    const res = inst.load();
    assert.strictEqual(res.ok, true);
    assert.strictEqual(res.data.version, 3);
    const p = res.data.projects[0];
    assert.strictEqual(p.rootPath, '');
    assert.deepStrictEqual(p.tags, []);
    assert.deepStrictEqual(p.orphanIndexes, []);
    assert.ok(Array.isArray(res.data.settings.project.dockOrder));

    const onDisk = JSON.parse(fs.readFileSync(inst.file, 'utf8'));
    assert.strictEqual(onDisk.projects[0].rootPath, '');
    assert.deepStrictEqual(onDisk.projects[0].tags, []);
    assert.deepStrictEqual(onDisk.projects[0].orphanIndexes, []);
    assert.ok(Array.isArray(onDisk.settings.project.dockOrder));
    assert.strictEqual(onDisk.projects[0].name, '老项目');
    assert.strictEqual(onDisk.settings.mindmap.currentColor, '#123456');
    fs.rmSync(appData, { recursive: true, force: true });
  });
});

console.log('[17] 项目管理 · 失效索引台账');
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
  // 目录里另有 1 个未登记的 md：只用于证明它不会被纳入清理集合
  fs.writeFileSync(path.join(dir, 'OLD_A.md'), '# a', 'utf8');
  fs.writeFileSync(path.join(dir, 'OLD_B.md'), '# b', 'utf8');
  fs.writeFileSync(path.join(dir, '随手笔记.md'), '# keep', 'utf8');

  // 与 cleanup.js 一致：清理目标只由 project.orphanIndexes 推导，不扫描目录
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

console.log('[18] 项目管理 · 清理失效索引的结算（model.summarize / pathKey）');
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
  // 旧的两套口径（cleanup.keyOf 连 removedAt 一起比、sameOrphan 要求 removedAt 相等）会把同一条判成不同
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
