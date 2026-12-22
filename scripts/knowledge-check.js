'use strict';

/**
 * 知识库纯逻辑 / 仓库同步 / Obsidian 衔接检查（Node，临时目录，无 Electron 窗口）
 * ---------------------------------------------------------------
 * 覆盖：参考关系与配置规范化、project-meta 默认 refs、笔记布局与内容（参考链双向、唯一文件名）、
 *       同步写入/覆盖保护/手写经验保留/项目改名与删除清理、Obsidian 仓库登记与 URI、
 *       主进程管理器 IPC 的路径校验与同步队列。
 * 运行：node scripts/knowledge-check.js
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const KM = require('../src/modules/knowledge/knowledge-model');
const Notes = require('../src/modules/knowledge/knowledge-notes');
const Vault = require('../lib/knowledge-vault');
const Obs = require('../lib/knowledge-obsidian');
const PM = require('../lib/project-meta');
const LM = require('../src/modules/home/lifecycle-model');
const { createKnowledgeManager } = require('../lib/knowledge-manager');
const Std = require('../lib/standard-parts');

let failed = 0;
let total = 0;
function check(name, ok, detail) {
  total++;
  if (!ok) failed++;
  console.log((ok ? '  ok  ' : '  失败  ') + name + (ok || detail === undefined ? '' : '  · ' + detail));
}
const tmpDirs = [];
function tmpDir(prefix) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), prefix || 'wb-knowledge-check-'));
  tmpDirs.push(d);
  return d;
}

// ---------------- 1. 数据规范化 ----------------
{
  const refs = KM.normalizeRefs(
    [
      { id: 'r1', targetId: 'p2', part: '  前保卡扣  ', note: '   ', createdAt: 123 },
      { id: 'r1', targetId: 'p3', part: '重复 id 丢弃' },
      { id: 'r2', targetId: 'p1', part: '自引用丢弃' },
      { id: '', targetId: 'p2' },
      { id: 'r3', targetId: 'p2', part: 'x'.repeat(80) },
      null,
    ],
    'p1'
  );
  check(
    '参考关系规范化：丢弃自引用/重复 id/空 id，字段 trim 并截断',
    refs.length === 2 && refs[0].id === 'r1' && refs[0].part === '前保卡扣' && refs[0].note === '' &&
      refs[1].id === 'r3' && refs[1].part.length === KM.MAX_PART && refs[1].createdAt === 0,
    JSON.stringify(refs)
  );
  const made = KM.makeRef({ targetId: 'p2', part: ' 卡扣 ', note: ' 沿用 ' }, 'ref_1', 1700000000000);
  check('makeRef 生成带 id/时间戳的规范项', !!made && made.id === 'ref_1' && made.part === '卡扣' && made.createdAt === 1700000000000);
  check('makeRef 缺目标返回 null', KM.makeRef({ part: 'x' }, 'id', 1) === null);
  const mixed = KM.normalizeRefs(
    [
      { id: 'e1', kind: 'external', name: ' 外部项目 ', customer: ' 北汽 ', path: ' D:/Ext ', part: '风道', note: '说明' },
      { id: 'e2', kind: 'external', name: '', path: 'D:/x' },
      { id: 's1', kind: 'standard', category: ' 卡扣类 ', name: ' 门板卡扣 ', note: '固定' },
      { id: 's2', kind: 'standard', category: '卡扣类', name: '' },
      { id: 'p1', kind: 'external', name: '自引用仅对项目类生效', path: 'D:/y', customer: '' },
    ],
    'p1'
  );
  check('参考规范化：支持外部参考与标准件、外部/标准件不按自引用丢弃、缺字段丢弃',
    mixed.length === 3 && mixed[0].kind === 'external' && mixed[0].name === '外部项目' && mixed[0].customer === '北汽' && mixed[0].part === '风道' &&
    mixed[1].kind === 'standard' && mixed[1].category === '卡扣类' && mixed[1].name === '门板卡扣' && mixed[2].id === 'p1',
    JSON.stringify(mixed));
  const madeExt = KM.makeRef({ kind: 'external', name: '外', path: 'D:/a', customer: '北汽' }, 'e3', 5);
  check('makeRef 生成外部参考', !!madeExt && madeExt.kind === 'external' && madeExt.path === 'D:/a' && madeExt.createdAt === 5);

  const proj = { id: 'p1', customer: ' 北汽 ', status: 'bad' };
  const changed = PM.ensureProjectMeta(proj);
  check('project-meta 静默补 refs 数组并修正基础字段', changed && Array.isArray(proj.refs) && proj.refs.length === 0 && proj.customer === '北汽' && proj.status === 'doing');
  check('project-meta 第二次调用幂等', PM.ensureProjectMeta(proj) === false);

  const cfg = KM.normalizeConfig({ vaultPath: '  D:/kb  ', standardPartsPath: ' E:/标准件 ', autoSync: 0, lastSyncAt: 'bad', projectFolders: { p1: '项目/A', bad: '' } });
  check('知识库配置规范化：autoSync 仅严格 false 关闭、非法时间归 0、标准件库路径保留', cfg.vaultPath === 'D:/kb' && cfg.standardPartsPath === 'E:/标准件' && cfg.autoSync === true && cfg.lastSyncAt === 0 && cfg.projectFolders.p1 === '项目/A' && !cfg.projectFolders.bad);
}

// ---------------- 2. 笔记生成 ----------------
function makeData() {
  const base = 1765000000000;
  const tpl = LM.defaultTemplate16949();
  const curLc = LM.buildLifecycle(tpl, '2026-12-20');
  const pastLc = LM.buildLifecycle(tpl, '2026-09-01');
  pastLc.items.forEach((it) => { it.status = 'done'; });
  function mk(id, name, customer, status, lc) {
    return {
      id: id,
      name: name,
      customer: customer,
      status: status,
      createdAt: base,
      rootPath: 'D:\\Projects\\' + id,
      fields: [],
      stages: [],
      links: [],
      tags: [],
      sections: [],
      orphanIndexes: [],
      lifecycle: lc,
      refs: [],
    };
  }
  // 旧手动 status 故意写反：a 写 done 但今天未过最后阶段 → 进行中；b 写 doing 但过期且交付物全勾 → 已完成
  const a = mk('p1', '前保险杠项目', '北汽', 'done', curLc);
  const b = mk('p2', '门板项目', '北汽', 'doing', pastLc);
  a.refs = [{ id: 'r1', targetId: 'p2', part: '前保卡扣', note: '沿用了卡扣布置', createdAt: base }];
  return { settings: { template16949: tpl }, customers: ['北汽', '空组'], projects: [a, b], activeProjectId: 'p1' };
}
{
  const data = makeData();
  const built = Notes.buildNotes(data, { today: '2026-12-20' });
  const byRel = Object.create(null);
  built.notes.forEach((n) => {
    byRel[n.rel] = n.content;
  });
  const a = built.projectNotes.p1;
  const b = built.projectNotes.p2;
  check('布局：主页 / 主机厂 / 项目笔记路径齐全，且不再生成参考关系总览', !!byRel['主页.md'] && !byRel['参考关系总览.md'] && !!byRel['主机厂/主机厂-北汽.md'] && !!byRel[a.overview] && !!byRel[a.checklist] && !!byRel[a.references] && !built.notes.some((n) => n.rel === '参考关系总览.md'));
  check('主机厂笔记文件名与 wikilink 目标一致（Obsidian 可按文件名解析）', byRel['主页.md'].includes('[[主机厂-北汽|北汽]]') && byRel[a.overview].includes('[[主机厂-北汽|北汽]]'));
  check('自动笔记都带生成标记', built.notes.every((n) => n.content.indexOf(Notes.GEN_MARK) !== -1));
  check('项目总览包含客户、状态、资料目录、回工作台链接和当前阶段', byRel[a.overview].includes('北汽') && byRel[a.overview].includes('进行中') && byRel[a.overview].includes('D:\\Projects\\p1') && byRel[a.overview].includes('workbench://project/p1') && byRel[a.overview].includes('当前阶段') && byRel[a.overview].includes('[[主机厂-北汽|北汽]]'), byRel[a.overview].slice(0, 400));
  check('知识库状态自动判定（忽略旧手动 status）：未过期进行中，过期且交付物全勾已完成', byRel[a.overview].includes('- 状态：进行中') && byRel[b.overview].includes('- 状态：已完成') && byRel['主页.md'].includes('门板项目]] — 已完成'), byRel[b.overview].slice(0, 400));
  check('参考项目双向写入：参考方→被参考方，被参考方列出被参考，不再链接参考关系总览', byRel[a.references].includes('门板项目') && byRel[a.references].includes('前保卡扣') && byRel[b.references].includes('前保险杠项目') && byRel[b.references].includes('沿用了卡扣布置') && !byRel[a.overview].includes('参考关系总览') && !byRel[a.references].includes('参考关系总览') && !byRel['主页.md'].includes('参考关系总览'));
  check('检查表按类别列出交付物状态', byRel[a.checklist].includes('客户技术要求') && byRel[a.checklist].includes('**进行中** 人机') && byRel[a.checklist].includes('DFMEA'));
  check('主页含空主机厂占位与项目条目', byRel['主页.md'].includes('空组') && byRel['主页.md'].includes('暂无项目') && byRel['主页.md'].includes('门板项目'));
  check('经验总结模板存在且不带自动标记', built.experiences.length === 2 && built.experiences[0].content.includes('可复用的结构与方案') && built.experiences[0].content.indexOf(Notes.GEN_MARK) === -1);

  const dup = makeData();
  dup.projects[1].name = '前保险杠项目';
  const dupBuilt = Notes.buildNotes(dup, { today: '2026-12-20' });
  const keys = dup.projects.map((p) => dupBuilt.projectNotes[p.id].key);
  check('同名项目自动追加短 ID，笔记文件名不冲突', keys[0] !== keys[1] && keys[0].includes('p1') && keys[1].includes('p2'), keys.join(' / '));
  check('safeName 清洗 Windows 非法字符并避开保留名', Notes.safeName('A/B:C*D?') === 'A-B-C-D-' && Notes.safeName('CON') === '_CON');

  const extData = makeData();
  extData.projects[0].refs.push(
    { id: 're1', kind: 'external', name: '外部风道项目', customer: '北汽', path: 'D:/External/风道', part: '出风口', note: '借用风道', createdAt: 1 },
    { id: 'rs1', kind: 'standard', category: '卡扣类', name: '门板卡扣', note: '固定用', createdAt: 2 }
  );
  extData.projects[1].refs.push({ id: 're2', kind: 'external', name: '外部风道项目', customer: '北汽', path: 'd:/external/风道/', part: '', note: '', createdAt: 3 });
  const extBuilt = Notes.buildNotes(extData, { today: '2026-12-20', standardPartsPath: 'E:/标准件库' });
  const extByRel = Object.create(null);
  extBuilt.notes.forEach((n) => { extByRel[n.rel] = n.content; });
  const extRels = Object.keys(extByRel).filter((r) => r.indexOf('外部参考/') === 0);
  const stdRels = Object.keys(extByRel).filter((r) => r.indexOf('标准件/') === 0);
  check('外部参考同名同主机厂同路径合并为一篇笔记，被多个项目引用只生成一次', extRels.length === 1 && extRels[0] === '外部参考/外部参考-北汽-外部风道项目.md' && extByRel[extRels[0]].includes('前保险杠项目') && extByRel[extRels[0]].includes('门板项目') && extByRel[extRels[0]].includes('D:/External/风道'), JSON.stringify(extRels));
  check('项目参考资料分列外部参考与标准件链接；主页新增两个分类', extByRel[extBuilt.projectNotes.p1.references].includes('[[外部参考-北汽-外部风道项目|北汽 / 外部风道项目]]') && extByRel[extBuilt.projectNotes.p1.references].includes('[[标准件-卡扣类-门板卡扣|卡扣类 / 门板卡扣]]') && extByRel['主页.md'].includes('## 外部参考') && extByRel['主页.md'].includes('## 标准件') && extByRel['主页.md'].includes('外部参考-北汽-外部风道项目'));
  check('标准件只为被项目用到的生成笔记，带大类/位置并反链项目', stdRels.length === 1 && stdRels[0] === '标准件/标准件-卡扣类-门板卡扣.md' && extByRel[stdRels[0]].includes('卡扣类') && extByRel[stdRels[0]].includes('前保险杠项目') && extByRel[stdRels[0]].includes('E:/标准件库') && extByRel[stdRels[0]].includes('固定用'), JSON.stringify(stdRels));
}

// ---------------- 3. 仓库同步 / 保护 / 改名删除 ----------------
{
  const vault = path.join(tmpDir(), 'kb');
  const cfg = { vaultPath: vault, autoSync: true, projectFolders: {} };
  const data = makeData();
  const r1 = Vault.syncVault(data, cfg);
  const created = r1.ok && r1.writtenCount > 0;
  check('首次同步：创建仓库与全部自动笔记、经验总结模板', created && fs.existsSync(path.join(vault, '.obsidian', 'app.json')) && fs.existsSync(r1.homeNote) && fs.existsSync(r1.projectNotes.p1) && r1.createdExperience === 2 && !!r1.projectNotes.p1 && r1.projectFolders.p1 === '项目/前保险杠项目', JSON.stringify({ ok: r1.ok, w: r1.writtenCount, exp: r1.createdExperience }));

  const expPath = path.join(vault, '项目', '前保险杠项目', '前保险杠项目-经验总结.md');
  fs.writeFileSync(expPath, '手写经验：卡扣结构很稳。', 'utf8');
  const r2 = Vault.syncVault(data, Object.assign({}, cfg, { projectFolders: r1.projectFolders }));
  check('再次同步无变化时不重复写盘，手写经验不被覆盖', r2.ok && r2.writtenCount === 0 && r2.createdExperience === 0 && fs.readFileSync(expPath, 'utf8') === '手写经验：卡扣结构很稳。', JSON.stringify({ w: r2.writtenCount, c: r2.createdExperience }));

  const data2 = makeData();
  data2.projects[0].name = '前保险杠项目二期';
  data2.projects[0].refs = [];
  data2.projects[0].status = 'done';
  const r3 = Vault.syncVault(data2, Object.assign({}, cfg, { projectFolders: r2.projectFolders }));
  const movedExp = path.join(vault, '项目', '前保险杠项目二期', '前保险杠项目二期-经验总结.md');
  check('项目改名：文件夹与手写经验一起搬迁，新名字笔记生成、旧自动笔记清理', r3.ok && fs.existsSync(movedExp) && fs.readFileSync(movedExp, 'utf8') === '手写经验：卡扣结构很稳。' && !fs.existsSync(path.join(vault, '项目', '前保险杠项目')) && r3.removedCount >= 3 && r3.renamed.length === 1, JSON.stringify({ removed: r3.removedCount, renamed: r3.renamed, conflicts: r3.skippedConflicts }));

  // 冲突保护：把生成的总览换成同名手写文件
  const ovPath = path.join(vault, '项目', '门板项目', '门板项目-总览.md');
  fs.writeFileSync(ovPath, '手写同名文件', 'utf8');
  const r4 = Vault.syncVault(data2, Object.assign({}, cfg, { projectFolders: r3.projectFolders }));
  check('同名非自动文件不被覆盖并记入冲突', r4.skippedConflicts.includes('项目/门板项目/门板项目-总览.md') && fs.readFileSync(ovPath, 'utf8') === '手写同名文件', JSON.stringify(r4.skippedConflicts));
  fs.unlinkSync(ovPath);

  const data3 = makeData();
  data3.projects = [data3.projects[0]];
  data3.projects[0].name = '前保险杠项目二期';
  data3.projects[0].refs = [];
  const r5 = Vault.syncVault(data3, Object.assign({}, cfg, { projectFolders: r3.projectFolders }));
  check('删除项目：清理其自动笔记但保留手写经验文件', r5.ok && !fs.existsSync(path.join(vault, '项目', '门板项目', '门板项目-总览.md')) && fs.existsSync(path.join(vault, '项目', '门板项目', '门板项目-经验总结.md')), JSON.stringify({ removed: r5.removedCount }));

  // 旧版自动生成的「参考关系总览」清理；手写同名文件不动
  const legacyPath = path.join(vault, '参考关系总览.md');
  fs.writeFileSync(legacyPath, Notes.GEN_MARK + '\n# 旧总览', 'utf8');
  const r6 = Vault.syncVault(data3, Object.assign({}, cfg, { projectFolders: r5.projectFolders }));
  check('旧版自动生成的参考关系总览在同步时清理', r6.ok && !fs.existsSync(legacyPath) && r6.removed.includes('参考关系总览.md'));
  fs.writeFileSync(legacyPath, '手写总览内容', 'utf8');
  const r7 = Vault.syncVault(data3, Object.assign({}, cfg, { projectFolders: r5.projectFolders }));
  check('手写同名参考关系总览不被清理', r7.ok && fs.existsSync(legacyPath) && fs.readFileSync(legacyPath, 'utf8') === '手写总览内容');
  fs.unlinkSync(legacyPath);

  // 外部参考 / 标准件笔记随引用消失自动清理
  const vault2 = path.join(tmpDir(), 'kb-ext');
  const extSyncData = makeData();
  extSyncData.projects[0].refs.push(
    { id: 're1', kind: 'external', name: '外部风道项目', customer: '北汽', path: 'D:/External/风道', part: '', note: '', createdAt: 1 },
    { id: 'rs1', kind: 'standard', category: '卡扣类', name: '门板卡扣', note: '', createdAt: 2 }
  );
  const s1 = Vault.syncVault(extSyncData, { vaultPath: vault2, standardPartsPath: 'E:/标准件库', projectFolders: {} });
  const extNoteAbs = path.join(vault2, '外部参考', '外部参考-北汽-外部风道项目.md');
  const stdNoteAbs = path.join(vault2, '标准件', '标准件-卡扣类-门板卡扣.md');
  check('同步生成外部参考与标准件笔记到各自分类文件夹', s1.ok && fs.existsSync(extNoteAbs) && fs.existsSync(stdNoteAbs), JSON.stringify({ ok: s1.ok, w: s1.written }));
  const s2 = Vault.syncVault(makeData(), { vaultPath: vault2, projectFolders: s1.projectFolders });
  check('引用移除后自动清理外部参考与标准件笔记并删除空分类目录', s2.ok && !fs.existsSync(extNoteAbs) && !fs.existsSync(stdNoteAbs) && !fs.existsSync(path.join(vault2, '外部参考')) && !fs.existsSync(path.join(vault2, '标准件')), JSON.stringify({ removed: s2.removed }));

  check('未设置仓库返回明确错误', Vault.syncVault(data, { vaultPath: '' }).ok === false);
  check('resolveInVault 拒绝越界路径', Vault.resolveInVault(vault, '../outside.md') === '' && Vault.resolveInVault(vault, '项目/x.md').startsWith(path.resolve(vault)));
}

// ---------------- 3.5 标准件库扫描与工作台内整理 ----------------
{
  const root = tmpDir();
  function put(rel, text) {
    const abs = path.join(root, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, text || 'x', 'utf8');
  }
  put('卡扣类/门板卡扣/门板卡扣.CATPart');
  put('卡扣类/门板卡扣/门板卡扣.CATDrawing');
  put('卡扣类/门板卡扣/门板卡扣.pdf');
  put('卡扣类/散落.CATPart');
  put('卡扣类/散落.pdf');
  put('卡扣类/单独.stp');
  put('根文件.stp');
  put('支架类/支架/支架.CATPart');
  put('支架类/支架/子目录/说明.pdf');
  put('卡扣类/Thumbs.db');
  put('Thumbs.db');

  const sc = Std.scan(root);
  const types = sc.issues.map((i) => i.type).sort();
  check('扫描标准件库：识别大类/标准件/文件，系统文件被忽略', sc.ok && sc.totalCategories === 2 && sc.totalParts === 2 && sc.totalFiles === 4 && types.join(',') === 'flat-files,flat-files,nested-dir,root-files', JSON.stringify({ c: sc.totalCategories, p: sc.totalParts, f: sc.totalFiles, types, issues: sc.issues.map((i) => i.id) }));
  const flatGroups = sc.issues.filter((i) => i.type === 'flat-files');
  const loose = flatGroups.filter((i) => i.name === '散落')[0];
  check('散落同名文件按主文件名归为一组（CATPart+PDF），不同名分开', !!loose && loose.files.length === 2 && flatGroups.some((i) => i.name === '单独' && i.files.length === 1), JSON.stringify(flatGroups));
  const nested = sc.issues.filter((i) => i.type === 'nested-dir')[0];
  check('标准件文件夹里的子文件夹被报为不合规', !!nested && nested.category === '支架类' && nested.name === '支架' && nested.subDirs[0] === '子目录');

  const made = Std.createCategory(root, '弹簧类');
  check('新建大类：创建文件夹并拒绝非法名称', made.ok && fs.existsSync(path.join(root, '弹簧类')) && Std.createCategory(root, 'a/b').ok === false && Std.createCategory(root, '弹簧类').ok === false && Std.createCategory(root, 'CON').ok === false);

  const rootIssue = sc.issues.filter((i) => i.type === 'root-files')[0];
  const orgRoot = Std.organizeFiles(root, { source: 'root', category: '卡扣类', name: rootIssue.name, files: rootIssue.files });
  check('整理根目录散落文件：移入目标大类并建标准件文件夹', orgRoot.ok && fs.existsSync(path.join(root, '卡扣类', '根文件', '根文件.stp')) && !fs.existsSync(path.join(root, '根文件.stp')), JSON.stringify(orgRoot));

  const orgFlat = Std.organizeFiles(root, { source: 'category', sourceCategory: '卡扣类', category: '弹簧类', name: '散落卡扣', files: loose.files });
  check('把大类下散落文件整理成标准件（支持另选大类）', orgFlat.ok && fs.existsSync(path.join(root, '弹簧类', '散落卡扣', '散落.CATPart')) && fs.existsSync(path.join(root, '弹簧类', '散落卡扣', '散落.pdf')) && !fs.existsSync(path.join(root, '卡扣类', '散落.CATPart')), JSON.stringify(orgFlat));

  put('卡扣类/门板卡扣/单独.stp', 'occupied');
  const conflict = Std.organizeFiles(root, { source: 'category', sourceCategory: '卡扣类', category: '卡扣类', name: '门板卡扣', files: ['单独.stp'] });
  check('整理时目标里已有同名文件：拒绝并保持原文件不动', conflict.ok === false && conflict.error.indexOf('同名') !== -1 && fs.existsSync(path.join(root, '卡扣类', '单独.stp')), JSON.stringify(conflict));
  const orgSingle = Std.organizeFiles(root, { source: 'category', sourceCategory: '卡扣类', category: '卡扣类', name: '单独件', files: ['单独.stp'] });
  check('目标文件夹不存在同名文件时正常移动', orgSingle.ok && fs.existsSync(path.join(root, '卡扣类', '单独件', '单独.stp')));

  const flat = Std.flattenPart(root, { category: '支架类', part: '支架' });
  check('整理标准件里的子文件夹：文件移到本层并清理空子目录', flat.ok && fs.existsSync(path.join(root, '支架类', '支架', '说明.pdf')) && !fs.existsSync(path.join(root, '支架类', '支架', '子目录')), JSON.stringify(flat));

  const badName = Std.organizeFiles(root, { source: 'category', sourceCategory: '卡扣类', category: '卡扣类', name: '../逃逸', files: ['单独件/单独.stp'] });
  check('整理拒绝非法名称与越界路径', badName.ok === false);
  const after = Std.scan(root);
  check('整理后合规：不合规项清零，结构正确', after.ok && after.issues.length === 0 && after.categories.some((c) => c.name === '卡扣类' && c.parts.some((pt) => pt.name === '根文件' && pt.files.length === 1)), JSON.stringify({ issues: after.issues.map((i) => i.id), cats: after.categories.map((c) => c.name + ':' + c.parts.length) }));
  check('扫描不存在的文件夹返回明确错误', Std.scan(path.join(root, '不存在')).ok === false && Std.scan('').ok === false);
}

// ---------------- 4. Obsidian 检测 / 登记 / URI ----------------
{
  const env = { LOCALAPPDATA: 'C:\\Users\\u\\AppData\\Local', APPDATA: 'C:\\Users\\u\\AppData\\Roaming', ProgramFiles: 'C:\\PF' };
  const det = Obs.detectObsidian(env, (p) => p === path.join('C:\\Users\\u\\AppData\\Local', 'Obsidian', 'Obsidian.exe'));
  check('检测 Obsidian 安装路径（命中 %LOCALAPPDATA%\\Obsidian）', det.found && det.exePath.indexOf('Obsidian.exe') !== -1, JSON.stringify(det));

  const dir = tmpDir();
  const cfgPath = path.join(dir, 'obsidian.json');
  const vaultA = path.join(dir, 'Vault A');
  const vaultB = path.join(dir, 'Vault B');
  fs.writeFileSync(cfgPath, JSON.stringify({ vaults: { old: { path: vaultA, ts: 1 } } }), 'utf8');
  check('只读检查已登记仓库', Obs.isVaultRegistered(cfgPath, vaultA) === true && Obs.isVaultRegistered(cfgPath, vaultB) === false);
  const blocked = Obs.registerVault({ configPath: cfgPath, vaultPath: vaultB, running: true });
  check('Obsidian 运行时拒绝写仓库登记', blocked.ok === false && blocked.reason === 'running');
  const reg = Obs.registerVault({ configPath: cfgPath, vaultPath: vaultB, running: false });
  const saved = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
  check('登记新仓库：写入 vault id/path 并留备份，旧仓库保留', reg.ok && !reg.existed && reg.vaultId.length === 16 && saved.vaults[reg.vaultId].path === vaultB && saved.vaults.old && fs.existsSync(cfgPath + '.wb-backup'));
  const again = Obs.registerVault({ configPath: cfgPath, vaultPath: vaultB, running: false });
  check('重复登记返回已有 id 不重复加', again.ok && again.existed && again.vaultId === reg.vaultId);

  const uri = Obs.buildObsidianUri('D:\\知识 库\\主页.md');
  check('Obsidian URI 使用正斜杠并整体编码', uri === 'obsidian://open?path=' + encodeURIComponent('D:/知识 库/主页.md'), uri);
  const wbUri = Obs.buildWorkbenchUri('p 1');
  check('workbench URI 生成与解析', wbUri === 'workbench://project/p%201' && Obs.parseWorkbenchUri(wbUri).projectId === 'p 1');
  check('从命令行参数提取 workbench 目标', Obs.extractOpenTarget(['electron', '.', '--flag', '"workbench://project/p1"']).projectId === 'p1' && Obs.extractOpenTarget(['a', 'b']) === null);
}

// ---------------- 5. 主进程管理器（假 IPC） ----------------
async function managerFlow() {
  const dir = tmpDir();
  const vault = path.join(dir, 'vault');
  const stdRoot = path.join(dir, '标准件库');
  fs.mkdirSync(path.join(stdRoot, '卡扣类', '门板卡扣'), { recursive: true });
  fs.writeFileSync(path.join(stdRoot, '卡扣类', '门板卡扣', '门板卡扣.CATPart'), 'x', 'utf8');
  fs.mkdirSync(path.join(stdRoot, '支架类'), { recursive: true });
  fs.writeFileSync(path.join(stdRoot, '支架类', '散落.stp'), 'x', 'utf8');
  const handlers = {};
  const ipcMain = { handle: (ch, fn) => { handlers[ch] = fn; } };
  const opened = [];
  const dialog = {
    showOpenDialog: async (mwOrOpts, maybeOpts) => {
      const opts = maybeOpts || mwOrOpts || {};
      const picked = String(opts.title || '').indexOf('标准件') !== -1 ? stdRoot : vault;
      return { canceled: false, filePaths: [picked] };
    },
  };
  const shell = { openExternal: async (uri) => { opened.push(uri); } };
  const mainWC = { id: 'main-wc' };
  const mw = { isDestroyed: () => false, webContents: mainWC };
  const mgr = createKnowledgeManager({
    ipcMain, dialog, shell, getMainWindow: () => mw, dataDir: dir,
    configPath: path.join(dir, 'knowledge-prefs.json'), env: { APPDATA: path.join(dir, 'appdata'), LOCALAPPDATA: path.join(dir, 'local') },
    runningProbe: () => '',
  });
  mgr.registerIpc();
  const evt = { sender: mainWC };
  const bad = await handlers['wb-knowledge:sync']({ sender: { other: true } }, makeData());
  check('管理器 IPC：非主窗口来源被拒绝', bad.ok === false);

  const picked = await handlers['wb-knowledge:pick-vault'](evt);
  check('选择文件夹通道返回路径', picked.ok && picked.vaultPath === vault);
  const set = handlers['wb-knowledge:set-config'](evt, { vaultPath: picked.vaultPath, autoSync: true });
  check('保存配置会创建仓库与 .obsidian', set.ok && set.config.vaultPath === path.resolve(vault) && fs.existsSync(path.join(vault, '.obsidian')), JSON.stringify(set));
  const syncRes = await handlers['wb-knowledge:sync'](evt, makeData());
  check('同步通道生成笔记并返回项目笔记绝对路径', syncRes.ok && syncRes.projectNotes.p1 && fs.existsSync(syncRes.projectNotes.p1) && fs.existsSync(syncRes.homeNote));

  const openOk = await handlers['wb-knowledge:open-note'](evt, syncRes.projectNotes.p1);
  const openEsc = await handlers['wb-knowledge:open-note'](evt, path.join(dir, 'outside.md'));
  check('打开笔记只允许仓库内存在的 .md，并调用 obsidian://open?path=', openOk.ok && opened.length === 1 && opened[0].startsWith('obsidian://open?path=') && openEsc.ok === false && opened.length === 1);

  const cfg2 = handlers['wb-knowledge:get-config'](evt);
  check('读取配置返回上次同步时间与 Obsidian 状态', cfg2.ok && cfg2.config.lastSyncAt > 0 && typeof cfg2.obsidian.found === 'boolean');

  // 标准件库：选文件夹 → 保存配置白名单 → 扫描 → 新建大类 → 整理
  const badStd = handlers['wb-knowledge:scan-standard-parts']({ sender: { other: true } });
  check('标准件库 IPC：非主窗口来源被拒绝', badStd.ok === false && badStd.error === '无权限');
  const pickedStd = await handlers['wb-knowledge:pick-standard-dir'](evt);
  check('选择标准件库文件夹通道返回路径', pickedStd.ok && pickedStd.path === stdRoot, JSON.stringify(pickedStd));
  const setStdBad = handlers['wb-knowledge:set-config'](evt, { standardPartsPath: path.join(dir, '不存在') });
  check('保存不存在的标准件库文件夹被拒绝', setStdBad.ok === false && setStdBad.error.indexOf('不存在') !== -1);
  const setStd = handlers['wb-knowledge:set-config'](evt, { standardPartsPath: pickedStd.path });
  check('保存标准件库路径进入配置白名单', setStd.ok && setStd.config.standardPartsPath === path.resolve(stdRoot) && handlers['wb-knowledge:get-config'](evt).config.standardPartsPath === path.resolve(stdRoot), JSON.stringify(setStd));
  const scanRes = handlers['wb-knowledge:scan-standard-parts'](evt);
  check('扫描通道返回大类与待整理项', scanRes.ok && scanRes.categories.some((c) => c.name === '卡扣类' && c.parts[0].name === '门板卡扣') && scanRes.issues.some((i) => i.type === 'flat-files'), JSON.stringify({ issues: scanRes.issues && scanRes.issues.length }));
  const catRes = handlers['wb-knowledge:create-standard-category'](evt, '弹簧类');
  check('新建大类通道在工作台内创建文件夹', catRes.ok && fs.existsSync(path.join(stdRoot, '弹簧类')));
  const flatIssue = scanRes.issues.filter((i) => i.type === 'flat-files')[0];
  const orgRes = handlers['wb-knowledge:organize-standard-files'](evt, { source: 'category', sourceCategory: flatIssue.sourceCategory, category: '弹簧类', name: flatIssue.name, files: flatIssue.files });
  check('整理散落文件通道移动文件并建标准件文件夹', orgRes.ok && fs.existsSync(path.join(stdRoot, '弹簧类', flatIssue.name, '散落.stp')) && handlers['wb-knowledge:scan-standard-parts'](evt).issues.length === 0, JSON.stringify(orgRes));
}

managerFlow().then(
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
