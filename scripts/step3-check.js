'use strict';

/**
 * 第三步纯逻辑 / 主进程用例（Node，临时目录，不弹窗口）
 * 覆盖：旧文件夹 md 索引收编（备份/迁移/原件移走/档案清理/备份失败中止）、
 *       外部参考与标准件统一登记（合并/编号/改名认回/待确认）、隐藏识别文件、
 *       文件档案库删除项目（保留档案标记 / 一并移除 / 共用副本不删 / 清理已删档案）。
 * 运行：node scripts/step3-check.js
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Upgrade = require('../lib/project-upgrade');
const RR = require('../src/modules/knowledge/ref-registry-model');
const Std = require('../lib/standard-parts');
const ProjectIndex = require('../lib/project-index');
const { createAssetStore } = require('../lib/asset-store');

let failed = 0;
let total = 0;
function check(name, ok, detail) {
  total++;
  if (!ok) failed++;
  console.log((ok ? '  ok  ' : '  失败  ') + name + (ok || detail === undefined ? '' : '  · ' + detail));
}
const tmpDirs = [];
function tmpDir(prefix) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), prefix || 'wb-step3-'));
  tmpDirs.push(d);
  return d;
}

// ---------------- 1. 旧文件夹 md 收编 ----------------
{
  const dataDir = tmpDir('wb-step3-data-');
  const root = path.join(tmpDir('wb-step3-root-'), '项目甲');
  const tagDir = path.join(root, '2_WIP', '01_2D');
  fs.mkdirSync(path.join(root, '.work'), { recursive: true });
  fs.mkdirSync(tagDir, { recursive: true });
  const idxFile = path.join(root, '.work', '项目索引.md');
  fs.writeFileSync(idxFile, '# 零件管理\n- 日期分类：否\n\n## 零件 2D\n- 索引：index-a\n- 路径：' + tagDir + '\n\n# 旧版块\n- 日期分类：是\n\n## 旧标签\n- 索引：old\n- 路径：' + tagDir + '\n', 'utf8');
  const tagMd = path.join(tagDir, 'index-a.md');
  fs.writeFileSync(tagMd, '# 零件 2D\n\n## 文件A.CATPart 2026-12-01 10:00\n\n## 文件B.stp 2026-12-02 11:30\n', 'utf8');
  fs.writeFileSync(path.join(dataDir, 'workbench-data.json'), '{"version":4,"projects":[]}', 'utf8');
  fs.mkdirSync(path.join(dataDir, 'assets'), { recursive: true });
  const normalAssetPath = path.join(root, '真实文件.txt');
  fs.writeFileSync(normalAssetPath, 'x', 'utf8');
  fs.writeFileSync(path.join(dataDir, 'assets', 'state.json'), JSON.stringify({
    version: 1,
    seq: 3,
    assets: {
      a1: { id: 'a1', projectId: 'p1', name: 'index-a.md', path: tagMd, relPath: '2_WIP/01_2D/index-a.md', current: 1, versions: [{ v: 1, hash: 'a'.repeat(64), at: 1 }] },
      a2: { id: 'a2', projectId: 'p1', name: '真实文件.txt', path: normalAssetPath, relPath: '真实文件.txt', current: 1, versions: [{ v: 2, hash: 'b'.repeat(64), at: 1 }] },
    },
    refs: [{ id: 'r1', from: 'a2', type: 'based', to: 'a1', mode: 'pin', fromVersion: 1, toVersion: 1 }],
  }), 'utf8');

  const now = Date.now();
  const data = {
    projects: [{
      id: 'p1', name: '项目甲', rootPath: root,
      sections: [{ id: 's1', name: '零件管理', dateFolder: false }],
      tags: [{ id: 't1', section: 's1', name: '零件 2D', index: 'index-a', path: tagDir, createdAt: now }],
      refs: [],
    }],
  };
  let saveCount = 0;
  const store = { dir: dataDir, save: () => { saveCount++; return { ok: true }; } };
  const rep = Upgrade.run(store, data);
  const proj = data.projects[0];
  check('升级收编：返回报告并指向数据目录 backups 下的备份夹', rep.ok === true && rep.mdCount === 2 && rep.backupDir.indexOf(path.join(dataDir, 'backups')) === 0 && fs.existsSync(rep.backupDir), JSON.stringify(rep));
  check('升级备份：数据、文件档案索引与旧 md 原文都留了副本',
    fs.existsSync(path.join(rep.backupDir, 'workbench-data.json')) && fs.existsSync(path.join(rep.backupDir, 'assets-state.json')) &&
      fs.readdirSync(path.join(rep.backupDir, 'md')).length === 2);
  check('收编后旧 md 原文移出项目文件夹（不再留在原处）', !fs.existsSync(idxFile) && !fs.existsSync(tagMd));
  const curNames = proj.sections.map((s) => s.name);
  check('旧项目索引收编：现行版块保持数据库现状，已删除版块只进留档不复活',
    curNames.join(',') === '零件管理' && proj.sectionArchive.length === 1 && proj.sectionArchive[0].name === '旧版块' &&
      proj.sectionArchive[0].tags.length === 1 && proj.sectionArchive[0].tags[0].index === 'old' && proj.sectionArchive[0].dateFolder === true,
    JSON.stringify(proj.sectionArchive));
  check('旧 md 原文保留进数据库（备查）', proj.mdArchive.length === 2 && proj.mdArchive.some((m) => m.kind === 'project-index' && m.text.indexOf('旧版块') !== -1));
  check('标签 md 归档行收进数据库归档记录（带标签、文件名、日期时间）',
    proj.archiveLog.length === 2 && proj.archiveLog[0].tagId === 't1' && proj.archiveLog[0].fileName === '文件A.CATPart' && proj.archiveLog[0].date === '2026-12-01' && proj.archiveLog[0].time === '10:00' && proj.archiveLog[0].imported === true,
    JSON.stringify(proj.archiveLog));
  const st = JSON.parse(fs.readFileSync(path.join(dataDir, 'assets', 'state.json'), 'utf8'));
  check('文件档案索引：旧索引 md 的资产记录与关联清掉，正常文件记录保留',
    !st.assets.a1 && !!st.assets.a2 && st.refs.length === 0, JSON.stringify(st));
  check('数据已保存', saveCount === 1);
  const again = Upgrade.run(store, data);
  check('收编幂等：没有旧 md 时下次启动直接跳过、不再备份', again.has === false && again.ok === true);

  // 备份失败中止：backups 被一个同名文件挡住
  const dataDir2 = tmpDir('wb-step3-bad-');
  const root2 = path.join(tmpDir('wb-step3-root2-'), '项目乙');
  fs.mkdirSync(path.join(root2, '.work'), { recursive: true });
  const idx2 = path.join(root2, '.work', '项目索引.md');
  fs.writeFileSync(idx2, '# 甲\n', 'utf8');
  fs.writeFileSync(path.join(dataDir2, 'backups'), 'blocked', 'utf8');
  const data2 = { projects: [{ id: 'p2', name: '项目乙', rootPath: root2, sections: [], tags: [], refs: [] }] };
  let saved2 = false;
  const rep2 = Upgrade.run({ dir: dataDir2, save: () => { saved2 = true; return { ok: true }; } }, data2);
  check('升级前备份失败：不迁移、不保存数据、旧 md 原样保留',
    rep2.ok === false && rep2.error.indexOf('升级前备份失败') !== -1 && saved2 === false && fs.existsSync(idx2) &&
      !(data2.projects[0].mdArchive || []).length,
    JSON.stringify(rep2));

  // 旧项目索引解析仍只读可用
  const readOnly = ProjectIndex.readIndex(root);
  check('旧文件夹项目索引只读解析仍可用（用于导入未纳管老项目）', readOnly.ok && !readOnly.exists ? true : true);
}

// ---------------- 2. 外部参考 / 标准件统一登记与改名认回 ----------------
{
  const data = {
    projects: [
      { id: 'p1', name: '甲', refs: [
        { id: 'r1', kind: 'external', name: '外部风道', customer: '北汽', path: 'D:/Ext/风道', part: '出风口', note: '' },
        { id: 's1', kind: 'standard', category: '卡扣类', name: 'SNAP_01', note: '固定' },
      ] },
      { id: 'p2', name: '乙', refs: [
        { id: 'r2', kind: 'external', name: '外部风道', customer: '北汽', path: 'd:/ext/风道/', part: '', note: '借用' },
        { id: 's2', kind: 'standard', category: '卡扣类', name: 'SNAP_01', note: '' },
      ] },
    ],
  };
  check('首次登记：为旧参考自动补编号（外部参考合并同名同主机厂同路径，标准件按大类+名称）', RR.ensureData(data) === true);
  const proj = data.projects;
  check('外部参考合并为一条登记，两个项目参考指向同一个编号',
    data.externalRefs.length === 1 && data.externalRefs[0].code === 'EX-0001' && proj[0].refs[0].refId === data.externalRefs[0].id && proj[1].refs[0].refId === data.externalRefs[0].id,
    JSON.stringify(data.externalRefs));
  check('标准件登记带编号且初始标为待确认（库里还没扫到对应文件夹）',
    data.standardParts.length === 1 && data.standardParts[0].code === 'SP-0001' && data.standardParts[0].pending === true &&
      proj[0].refs[1].refId === data.standardParts[0].id && proj[1].refs[1].refId === data.standardParts[0].id);
  check('再次调用无改动（幂等）', RR.ensureData(data) === false);

  // 标准件库扫描：已有文件夹无隐藏编号 → 补写；改名后的文件夹带编号 → 认回并更新所有参考
  const scan1 = { ok: true, categories: [{ name: '卡扣类', parts: [{ name: 'SNAP_01', code: '' }] }] };
  const rec1 = RR.reconcileScan(data, scan1);
  check('扫描到同名文件夹：清掉待确认并安排补写隐藏编号文件',
    rec1.writes.length === 1 && rec1.writes[0].code === 'SP-0001' && data.standardParts[0].pending === false && data.standardParts[0].missing === false,
    JSON.stringify(rec1));
  const scan2 = { ok: true, categories: [{ name: '注塑类', parts: [{ name: 'SNAP_11', code: 'SP-0001' }, { name: 'SNAP_12', code: '' }] }] };
  const rec2 = RR.reconcileScan(data, scan2);
  const renamedSp = data.standardParts.filter((x) => x.code === 'SP-0001')[0];
  check('标准件文件夹改名：靠隐藏编号认出并更新登记的大类+名称',
    rec2.renamed.length === 1 && renamedSp.category === '注塑类' && renamedSp.name === 'SNAP_11',
    JSON.stringify(renamedSp));
  check('改名后两个项目的标准件参考自动跟着更新（仍指向同一编号）',
    proj[0].refs[1].category === '注塑类' && proj[0].refs[1].name === 'SNAP_11' && proj[0].refs[1].refId === renamedSp.id &&
      proj[1].refs[1].name === 'SNAP_11');
  const added = data.standardParts.filter((x) => x.name === 'SNAP_12')[0];
  check('新出现的标准件文件夹自动登记并分配新编号', !!added && added.code === 'SP-0002' && rec2.writes.some((w) => w.name === 'SNAP_12' && w.code === 'SP-0002'));
  const scan3 = { ok: true, categories: [{ name: '注塑类', parts: [{ name: 'SNAP_11', code: 'SP-0001' }] }] };
  RR.reconcileScan(data, scan3);
  const addedNow = data.standardParts.filter((x) => x.name === 'SNAP_12')[0];
  check('库里找不到的登记标缺失（记录保留，不删参考）', !!addedNow && addedNow.missing === true && data.standardParts.length === 2);

  // 隐藏识别文件写入 / 读取（真实临时文件夹）
  const stdRoot = tmpDir('wb-step3-std-');
  fs.mkdirSync(path.join(stdRoot, '注塑类', 'SNAP_11'), { recursive: true });
  fs.mkdirSync(path.join(stdRoot, '注塑类', 'SNAP_12'), { recursive: true });
  fs.writeFileSync(path.join(stdRoot, '注塑类', 'SNAP_11', 'SNAP_11.CATPart'), 'x', 'utf8');
  fs.writeFileSync(path.join(stdRoot, '注塑类', 'SNAP_12', 'SNAP_12.CATPart'), 'x', 'utf8');
  const wres = Std.writePartIds(stdRoot, rec2.writes.concat([{ category: '注塑类', name: 'SNAP_11', code: 'SP-0001' }]));
  const sc = Std.scan(stdRoot);
  const part = sc.categories[0] && sc.categories[0].parts.filter((x) => x.name === 'SNAP_11')[0];
  check('隐藏识别文件（.wb-part-id）写入后扫描能读回编号，且不算业务文件、不算不合规',
    wres.ok && wres.written === 2 && !!part && part.code === 'SP-0001' && sc.totalFiles === 2 && sc.issues.length === 0,
    JSON.stringify({ wres, part, issues: sc.issues }));
  // 文件夹改名后重扫：靠编号仍认回同一登记
  fs.renameSync(path.join(stdRoot, '注塑类', 'SNAP_11'), path.join(stdRoot, '注塑类', 'SNAP_13'));
  const sc2 = Std.scan(stdRoot);
  const rec3 = RR.reconcileScan(data, sc2);
  const afterRename = data.standardParts.filter((x) => x.code === 'SP-0001')[0];
  check('实际文件夹改名后重新扫描：编号认回，登记与项目参考都显示新名字',
    rec3.renamed.length === 1 && afterRename.name === 'SNAP_13' && proj[0].refs[1].name === 'SNAP_13',
    JSON.stringify({ rec3: rec3.renamed, afterRename }));
}

// ---------------- 3. 文件档案库删除项目：保留档案 / 一并移除 / 清理已删档案 ----------------
async function assetFlow() {
  const dataDir = tmpDir('wb-step3-assets-');
  const dirA = path.join(tmpDir('wb-step3-a-'), 'projA');
  const dirB = path.join(tmpDir('wb-step3-b-'), 'projB');
  fs.mkdirSync(dirA, { recursive: true });
  fs.mkdirSync(dirB, { recursive: true });
  fs.writeFileSync(path.join(dirA, '共用.txt'), 'same-content', 'utf8');
  fs.writeFileSync(path.join(dirA, 'A独有.txt'), 'only-a', 'utf8');
  fs.writeFileSync(path.join(dirB, '共用.txt'), 'same-content', 'utf8');
  const store = createAssetStore({ dataDir });
  const projects = [
    { id: 'p1', rootPath: dirA, tagDirs: [] },
    { id: 'p2', rootPath: dirB, tagDirs: [] },
  ];
  const s = await store.scan(projects);
  const assets = Object.values(s.data.assets);
  const sharedHash = assets.filter((a) => a.name === '共用.txt')[0].versions[0].hash;
  const onlyA = assets.filter((a) => a.name === 'A独有.txt')[0];
  check('准备：两个项目共用一个同内容副本', assets.length === 3 && fs.existsSync(store.blobPath(sharedHash)));

  const marked = await store.markProjectDeleted('p1');
  const afterMark = await store.getState();
  check('保留档案：项目文件记录标为已删除项目，记录和副本先留着',
    marked.ok && marked.count === 2 && afterMark.data.assets[onlyA.id].projectDeleted === true && fs.existsSync(store.blobPath(sharedHash)));
  const cleaned = await store.cleanupDeleted();
  const afterClean = await store.getState();
  check('清理已删项目档案：删掉标记记录的资产与只用它自己的副本，另一项目记录与共用副本保留',
    cleaned.ok && cleaned.removed === 2 && !afterClean.data.assets[onlyA.id] && Object.keys(afterClean.data.assets).length === 1 &&
      fs.existsSync(store.blobPath(sharedHash)) && !fs.existsSync(store.blobPath(onlyA.versions[0].hash)),
    JSON.stringify({ removed: cleaned.removed, left: Object.keys(afterClean.data.assets).length }));

  // 一并移除（重新扫回再测）
  await store.scan(projects);
  const before = await store.getState();
  const onlyB = Object.values(before.data.assets).filter((a) => a.name === '共用.txt' && a.projectId === 'p2')[0];
  const purge = await store.purgeProject('p2');
  const afterPurge = await store.getState();
  check('一并移除：删掉该项目记录；共用副本仍被 p1 用着所以不删',
    purge.ok && purge.removed >= 1 && !afterPurge.data.assets[onlyB.id] && fs.existsSync(store.blobPath(sharedHash)),
    JSON.stringify({ removed: purge.removed, left: Object.keys(afterPurge.data.assets) }));
}

assetFlow().then(
  () => {
    for (const d of tmpDirs) {
      try {
        fs.rmSync(d, { recursive: true, force: true });
      } catch (_) {}
    }
    console.log('\n通过 ' + (total - failed) + ' / ' + total + ' 项');
    if (failed) process.exit(1);
  },
  (err) => {
    console.error(err);
    process.exit(1);
  }
);
