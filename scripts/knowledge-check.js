'use strict';

/**
 * 记忆宫殿纯逻辑 / 仓库同步 / Obsidian 衔接检查（Node，临时目录，无 Electron 窗口）
 * ---------------------------------------------------------------
 * 覆盖：参考关系与配置规范化、笔记布局与内容（自动双链、项目索引接文件档案、待办/会议只读页）、
 *       同步写入/手改恢复/手写保护/我的笔记、升级备份与旧笔记迁移、Obsidian 仓库登记与 URI、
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
const LibraryModel = require('../src/modules/library/library-model');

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
function readAll(dir) {
  const out = {};
  function walk(d) {
    if (!fs.existsSync(d)) return;
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.md$/i.test(e.name)) out[p] = fs.readFileSync(p, 'utf8');
    }
  }
  walk(dir);
  return out;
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

  const cfg = KM.normalizeConfig({ vaultPath: '  D:/kb  ', standardPartsPath: ' E:/标准件 ', autoSync: false, lastSyncAt: 'bad', layout: 2, myNotes: { p1: '我的笔记/项目/我的笔记-a.md', '': 'x' }, digests: { '记忆宫殿/主页.md': 'abc' } });
  check('记忆宫殿配置规范化：autoSync 仅严格 false 关闭、非法时间归 0、新布局/我的笔记/指纹保留',
    cfg.vaultPath === 'D:/kb' && cfg.standardPartsPath === 'E:/标准件' && cfg.autoSync === false && cfg.lastSyncAt === 0 && cfg.layout === 2 &&
    cfg.myNotes.p1 === '我的笔记/项目/我的笔记-a.md' && !cfg.myNotes[''] && cfg.digests['记忆宫殿/主页.md'] === 'abc',
    JSON.stringify(cfg));
  check('记忆宫殿配置规范化：旧配置缺 layout 归 0（触发升级迁移）', KM.normalizeConfig({ vaultPath: 'D:/kb' }).layout === 0);

  const libGroups = LibraryModel.externalGroups({
    projects: [
      {
        id: 'p1', name: '前保险杠项目',
        refs: [
          { id: 'e1', kind: 'external', name: '外部风道项目', customer: '北汽', path: 'D:/External/风道', part: '出风口', note: '借用风道' },
          { id: 's1', kind: 'standard', category: '卡扣类', name: '门板卡扣' },
        ],
      },
      {
        id: 'p2', name: '门板项目',
        refs: [
          { id: 'e2', kind: 'external', name: ' 外部风道项目 ', customer: '北汽', path: 'd:/external/风道/', note: '' },
          { id: 'e3', kind: 'external', name: '另一个项目', customer: '零跑', path: 'E:/x', note: '备注' },
        ],
      },
    ],
  });
  check('资料库外部参考汇总：同名同主机厂同路径合并，忽略斜杠方向/大小写/末尾斜杠，保留引用项目与备注、不含标准件',
    libGroups.length === 2 && libGroups[0].name === '外部风道项目' && libGroups[0].uses.length === 2 &&
    libGroups[0].uses[0].projectName === '前保险杠项目' && libGroups[0].uses[0].part === '出风口' && libGroups[0].uses[0].note === '借用风道' &&
    libGroups[0].uses[1].projectName === '门板项目' && libGroups[0].uses[1].note === '' && libGroups[1].uses.length === 1,
    JSON.stringify(libGroups));
}

// ---------------- 2. 笔记生成（新布局：记忆宫殿/ + 自动双链 + 项目索引 + 待办/会议） ----------------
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
  a.sections = [{ id: 's1', name: '结构数据', dateFolder: 'structure' }];
  a.tags = [{ id: 't1', section: 's1', name: '前保卡扣', index: 'buckle', path: 'D:\\Projects\\p1\\structure' }];
  return {
    settings: { template16949: tpl },
    customers: ['北汽', '空组'],
    projects: [a, b],
    activeProjectId: 'p1',
    todos: [
      { id: 'td1', text: '发 DFM 报告给常源', done: false },
      { id: 'td2', text: '确认门板卡扣颜色', done: true },
    ],
    meetings: [
      { id: 'm1', title: '前保评审', type: 'video', start: '2026-12-20 10:00', end: '2026-12-20 11:00', place: '飞书', attendees: '张三、李四', projectId: 'p1', notes: '确认卡扣布置', notesAt: '2026-12-20 11:30', createdAt: '2026-12-19 09:00' },
      { id: 'm2', title: '周会', type: 'offline', start: '2026-12-21 09:00', end: '2026-12-21 09:30', place: '', attendees: '', projectId: '', notes: '', notesAt: '', createdAt: '2026-12-19 09:00' },
    ],
  };
}
function makeAssets() {
  return {
    version: 1,
    seq: 9,
    assets: {
      a1: { id: 'a1', projectId: 'p1', name: '前保结构.CATPart', path: 'D:/Projects/p1/structure/前保结构.CATPart', relPath: 'structure/前保结构.CATPart', current: 2, versions: [{ v: 1, hash: 'a', at: 1 }, { v: 2, hash: 'b', at: 2 }], dirty: true, missing: false },
      a2: { id: 'a2', projectId: 'p1', name: 'DFM报告.docx', path: 'D:/Projects/p1/structure/DFM报告.docx', relPath: 'structure/DFM报告.docx', current: 1, versions: [{ v: 1, hash: 'c', at: 3 }], dirty: false, missing: false },
      a3: { id: 'a3', projectId: 'p2', name: '门板.igs', path: 'D:/Projects/p2/门板.igs', relPath: '门板.igs', current: 1, versions: [{ v: 1, hash: 'd', at: 4 }], dirty: false, missing: true },
    },
    refs: [
      { id: 'raf1', from: 'a1', type: 'based', to: 'a2', mode: 'pin', fromVersion: 2, toVersion: 1, note: '结构数据用于出报告' },
    ],
  };
}
{
  const data = makeData();
  const assets = makeAssets();
  const built = Notes.buildNotes(data, {
    today: '2026-12-20',
    assetsState: assets,
    myNotes: { p1: '我的笔记/项目/我的笔记-前保险杠项目-p1.md' },
  });
  const byRel = Object.create(null);
  built.notes.forEach((n) => { byRel[n.rel] = n.content; });
  const a = built.projectNotes.p1;
  const b = built.projectNotes.p2;
  check('新布局：主页 / 待办 / 项目页 / 项目索引页 / 会议页都在「记忆宫殿/」下，不再生成主机厂页与参考关系总览',
    !!byRel['记忆宫殿/主页.md'] && !!byRel['记忆宫殿/待办.md'] && byRel[a.page] && byRel[a.index] && !byRel['记忆宫殿/主机厂/主机厂-北汽.md'] &&
      !Object.keys(byRel).some((r) => r.indexOf('参考关系总览') !== -1 || r.indexOf('主机厂/') !== -1) &&
      built.meetingNotes.length === 2 && built.meetingNotes.every((m) => byRel[m.rel]),
    JSON.stringify(Object.keys(byRel)));
  check('项目页文件名带短编号且与索引页不重名', a.page === '记忆宫殿/项目/前保险杠项目-p1.md' && a.index === '记忆宫殿/项目/项目索引-前保险杠项目-p1.md' && a.key === '前保险杠项目-p1', JSON.stringify(a));
  check('自动页都带生成标记，且不写每天变化的「生成日期」', built.notes.every((n) => n.content.indexOf(Notes.GEN_MARK) !== -1) && built.notes.every((n) => n.content.indexOf('生成日期') === -1));
  check('项目页含主机厂、状态、当前阶段、资料目录、回工作台链接与自动说明',
    byRel[a.page].includes('北汽') && byRel[a.page].includes('进行中') && byRel[a.page].includes('当前阶段') && byRel[a.page].includes('D:\\Projects\\p1') &&
      byRel[a.page].includes('workbench://project/p1') && byRel[a.page].includes('此页由工作台自动生成'),
    byRel[a.page].slice(0, 400));
  check('状态自动判定（忽略旧手动 status）：未过期进行中，过期且交付物全勾已完成',
    byRel[a.page].includes('- 状态：进行中') && byRel[b.page].includes('- 状态：已完成') && byRel['记忆宫殿/主页.md'].includes('门板项目]] — 已完成'),
    byRel[b.page].slice(0, 300));
  check('项目页合并检查表：按类别列出交付物与自动状态', byRel[a.page].includes('## 交付物检查表') && byRel[a.page].includes('客户技术要求') && byRel[a.page].includes('**进行中** 人机') && byRel[a.page].includes('DFMEA'));
  check('参考项目自动双链：A 页链到 B 页、B 页自动反链 A，带零件/说明',
    byRel[a.page].includes('[[门板项目-p2|门板项目]]') && byRel[a.page].includes('前保卡扣') && byRel[b.page].includes('[[前保险杠项目-p1|前保险杠项目]]') && byRel[b.page].includes('沿用了卡扣布置'),
    byRel[a.page].slice(-600));
  check('项目页「我的笔记」：已有登记时链到个人笔记，没有时提示如何新建',
    byRel[a.page].includes('[[我的笔记-前保险杠项目-p1|前保险杠项目 - 我的笔记]]') && byRel[b.page].includes('可在工作台「记忆宫殿」页点「我的笔记」新建'));
  check('项目页含项目索引双链与相关会议双链，会议页反链项目',
    byRel[a.page].includes('[[项目索引-前保险杠项目-p1|') && built.meetingNotes.some((m) => byRel[m.rel].includes('[[前保险杠项目-p1|前保险杠项目]]') && byRel[m.rel].includes('确认卡扣布置')) &&
      byRel[a.page].includes('前保评审'), byRel[a.page].slice(-500));
  const idx = byRel[a.index];
  check('项目索引页：目录结构（版块/标签）来自数据库',
    idx.includes('## 目录结构') && idx.includes('版块：结构数据') && idx.includes('标签：前保卡扣') && idx.includes('buckle') && idx.includes('D:\\Projects\\p1\\structure'),
    idx.slice(0, 600));
  check('项目索引页：文件清单列出当前版本、状态与位置（来自文件档案库），只列本项目文件',
    idx.includes('前保结构.CATPart') && idx.includes('v2（共 2 版）') && idx.includes('有改动（待升版）') && idx.includes('DFM报告.docx') && !idx.includes('门板.igs'),
    idx.slice(idx.indexOf('## 文件与版本')));
  check('项目索引页：文件关联列出类型、目标与钉住版本', idx.includes('## 文件关联') && idx.includes('前保结构.CATPart') && idx.includes('**基于**') && idx.includes('DFM报告.docx') && idx.includes('钉在 v1') && idx.includes('结构数据用于出报告'));
  check('待办页：未完成 / 已完成分列，勾选状态一致', byRel['记忆宫殿/待办.md'].includes('## 未完成（1）') && byRel['记忆宫殿/待办.md'].includes('- [ ] 发 DFM 报告给常源') && byRel['记忆宫殿/待办.md'].includes('- [x] 确认门板卡扣颜色'));
  check('主页按主机厂分组列项目、空组保留、含待办/外部参考/标准件/会议入口，旧主机厂页被合并',
    byRel['记忆宫殿/主页.md'].includes('### 北汽') && byRel['记忆宫殿/主页.md'].includes('### 空组') && byRel['记忆宫殿/主页.md'].includes('暂无项目') &&
      byRel['记忆宫殿/主页.md'].includes('[[待办|待办清单]]') && byRel['记忆宫殿/主页.md'].includes('前保评审') && byRel['记忆宫殿/主页.md'].includes('周会'));
  check('safeName 清洗 Windows 非法字符并避开保留名', Notes.safeName('A/B:C*D?') === 'A-B-C-D-' && Notes.safeName('CON') === '_CON');

  // 外链 / 标准件
  const extData = makeData();
  extData.projects[0].refs.push(
    { id: 're1', kind: 'external', name: '外部风道项目', customer: '北汽', path: 'D:/External/风道', part: '出风口', note: '借用风道', createdAt: 1 },
    { id: 'rs1', kind: 'standard', category: '卡扣类', name: '门板卡扣', note: '固定用', createdAt: 2 }
  );
  extData.projects[1].refs.push({ id: 're2', kind: 'external', name: '外部风道项目', customer: '北汽', path: 'd:/external/风道/', part: '', note: '', createdAt: 3 });
  const extBuilt = Notes.buildNotes(extData, { today: '2026-12-20', standardPartsPath: 'E:/标准件库' });
  const extByRel = Object.create(null);
  extBuilt.notes.forEach((n) => { extByRel[n.rel] = n.content; });
  const extRels = Object.keys(extByRel).filter((r) => r.indexOf('记忆宫殿/外部参考/') === 0);
  const stdRels = Object.keys(extByRel).filter((r) => r.indexOf('记忆宫殿/标准件/') === 0);
  check('外部参考页：同名同主机厂同路径合并为一页，文件名带前缀与短编号，被多项目引用只生成一次',
    extRels.length === 1 && /^记忆宫殿\/外部参考\/外部参考-北汽-外部风道项目-[a-z0-9]+\.md$/.test(extRels[0]) &&
      extByRel[extRels[0]].includes('[[前保险杠项目-p1|前保险杠项目]]') && extByRel[extRels[0]].includes('[[门板项目-p2|门板项目]]') && extByRel[extRels[0]].includes('D:/External/风道'),
    JSON.stringify(extRels));
  check('项目页自动双链三类参考；外部参考/标准件页反链项目，且不再有「主机厂」页',
    extByRel[extBuilt.projectNotes.p1.page].includes(extRels[0].slice(0).replace('记忆宫殿/外部参考/', '').replace('.md', '')) &&
      extByRel[extBuilt.projectNotes.p1.page].includes('[[标准件-卡扣类-门板卡扣-') &&
      extByRel['记忆宫殿/主页.md'].includes('## 外部参考') && extByRel['记忆宫殿/主页.md'].includes('## 标准件') &&
      extByRel[stdRels[0]].includes('固定用') && extByRel[stdRels[0]].includes('E:/标准件库'),
    extByRel[extBuilt.projectNotes.p1.page].slice(-500));

  const dup = makeData();
  dup.projects[1].name = '前保险杠项目';
  const dupBuilt = Notes.buildNotes(dup, { today: '2026-12-20' });
  const keys = dup.projects.map((p) => dupBuilt.projectNotes[p.id].key);
  check('同名项目靠短编号保持文件名唯一，不冲突', keys[0] === '前保险杠项目-p1' && keys[1] === '前保险杠项目-p2' && keys[0] !== keys[1], keys.join(' / '));
  check('legacyExperienceRel 兼容旧布局路径（升级迁移旧经验总结用）',
    Notes.legacyExperienceRel(data.projects[0], data.projects) === '项目/前保险杠项目/前保险杠项目-经验总结.md' &&
      Notes.legacyExperienceRel(dup.projects[0], dup.projects) === '项目/前保险杠项目（p1）/前保险杠项目（p1）-经验总结.md' &&
      Notes.legacyExperienceRel(dup.projects[1], dup.projects) === '项目/前保险杠项目（p2）/前保险杠项目（p2）-经验总结.md',
    Notes.legacyExperienceRel(dup.projects[0], dup.projects));
}

// ---------------- 3. 仓库同步 / 手改恢复 / 手写保护 / 我的笔记 ----------------
{
  const vault = path.join(tmpDir(), 'kb');
  const dataDir = tmpDir();
  const cfg = { vaultPath: vault, autoSync: true };
  const data = makeData();
  const r1 = Vault.syncVault(data, cfg, { today: '2026-12-20', assetsState: makeAssets(), dataDir });
  check('首次同步（升级布局）：先备份再生成新布局自动页，返回自动页与项目索引路径',
    r1.ok && r1.layout === 2 && !!r1.upgradeBackup && fs.existsSync(r1.upgradeBackup) && r1.writtenCount > 0 &&
      r1.projectNotes.p1 === path.join(vault, '记忆宫殿', '项目', '前保险杠项目-p1.md') &&
      r1.projectIndexNotes.p1 === path.join(vault, '记忆宫殿', '项目', '项目索引-前保险杠项目-p1.md') &&
      fs.existsSync(r1.homeNote) && fs.existsSync(r1.todosNote) && Object.keys(r1.meetingNotes).length === 2 &&
      !fs.existsSync(path.join(vault, '主页.md')) && !fs.existsSync(path.join(vault, '项目')),
    JSON.stringify({ ok: r1.ok, w: r1.writtenCount, err: r1.error }));

  const cfg2 = Object.assign({}, cfg, { layout: r1.layout, myNotes: r1.myNotes, digests: r1.digests });
  const r2 = Vault.syncVault(data, cfg2, { today: '2026-12-20', assetsState: makeAssets() });
  check('再次同步无变化不重复写盘（只读取比对，不落盘）', r2.ok && r2.writtenCount === 0 && r2.unchangedCount === r1.noteCount && r2.removedCount === 0, JSON.stringify({ w: r2.writtenCount, u: r2.unchangedCount }));

  // 手改自动页（标记还在）→ 恢复并记入 restored
  const pageAbs = path.join(vault, '记忆宫殿', '项目', '前保险杠项目-p1.md');
  const standard = fs.readFileSync(pageAbs, 'utf8');
  fs.writeFileSync(pageAbs, standard + '\n手写补了一句\n', 'utf8');
  const r3 = Vault.syncVault(data, Object.assign({}, cfg2, { digests: r2.digests }), { today: '2026-12-20', assetsState: makeAssets() });
  check('手改自动页（标记仍在）：恢复标准内容并记入 restored 提示一次',
    r3.ok && r3.written.includes('记忆宫殿/项目/前保险杠项目-p1.md') && r3.restored.includes('记忆宫殿/项目/前保险杠项目-p1.md') && fs.readFileSync(pageAbs, 'utf8') === standard,
    JSON.stringify({ restored: r3.restored, written: r3.written }));

  // 标记被删 → 手写保护：不覆盖、不删除；可转为我的笔记或恢复自动生成
  fs.writeFileSync(pageAbs, '# 我自己写的\n', 'utf8');
  const r4 = Vault.syncVault(data, Object.assign({}, cfg2, { digests: r3.digests }), { today: '2026-12-20', assetsState: makeAssets() });
  check('标记被删的自动页：不覆盖不删除，记入手写保护',
    r4.ok && r4.protectedFiles.includes('记忆宫殿/项目/前保险杠项目-p1.md') && r4.writtenCount === 0 && fs.readFileSync(pageAbs, 'utf8') === '# 我自己写的\n',
    JSON.stringify({ p: r4.protectedFiles, w: r4.writtenCount }));
  const adopted = Vault.resolveProtected(vault, '记忆宫殿/项目/前保险杠项目-p1.md', 'adopt');
  const r5 = Vault.syncVault(data, Object.assign({}, cfg2, { digests: r4.digests }), { today: '2026-12-20', assetsState: makeAssets() });
  check('手写保护页「转为我的笔记」：移到 我的笔记/保留/，下次同步重新生成标准自动页',
    adopted.ok && adopted.movedTo.indexOf('我的笔记/保留/') === 0 && fs.existsSync(path.join(vault, adopted.movedTo)) &&
      fs.readFileSync(path.join(vault, adopted.movedTo), 'utf8') === '# 我自己写的\n' && fs.readFileSync(pageAbs, 'utf8') === standard,
    JSON.stringify(adopted));
  fs.writeFileSync(pageAbs, 'again hand', 'utf8');
  const restored = Vault.resolveProtected(vault, '记忆宫殿/项目/前保险杠项目-p1.md', 'restore');
  const r6 = Vault.syncVault(data, Object.assign({}, cfg2, { digests: r5.digests }), { today: '2026-12-20', assetsState: makeAssets() });
  check('手写保护页「恢复自动生成」：删掉手写占位后同步写回标准页',
    restored.ok && r6.ok && fs.readFileSync(pageAbs, 'utf8') === standard && r6.written.includes('记忆宫殿/项目/前保险杠项目-p1.md'));
  check('resolveProtected 拒绝自动区外的路径', Vault.resolveProtected(vault, '../outside.md', 'restore').ok === false && Vault.resolveProtected(vault, '我的笔记/x.md', 'adopt').ok === false);

  // 我的笔记：只创建一次，不覆盖用户内容；项目改名不搬动个人笔记
  const my1 = Vault.createMyNote(vault, cfg2, { id: 'p1', name: '前保险杠项目' });
  const rel = my1.rel;
  check('新建我的笔记：落到 我的笔记/项目/，带项目模板', my1.ok && rel.indexOf('我的笔记/项目/我的笔记-前保险杠项目-p1.md') === 0 && fs.readFileSync(my1.abs, 'utf8').includes('# 前保险杠项目 - 我的笔记'));
  fs.writeFileSync(my1.abs, '我的心得很重要\n', 'utf8');
  const my2 = Vault.createMyNote(vault, Object.assign({}, cfg2, { myNotes: my1.myNotes }), { id: 'p1', name: '前保险杠项目改名' });
  check('「我的笔记」已存在时不覆盖、不搬家，重复点返回原文件', my2.ok && my2.existed === true && my2.rel === rel && fs.readFileSync(my2.abs, 'utf8') === '我的心得很重要\n');
  const cfg3 = Object.assign({}, cfg2, { myNotes: my1.myNotes, digests: r6.digests });
  const renamed = makeData();
  renamed.projects[0].name = '前保险杠项目二期';
  const r7 = Vault.syncVault(renamed, cfg3, { today: '2026-12-20', assetsState: makeAssets() });
  const newPageAbs = path.join(vault, '记忆宫殿', '项目', '前保险杠项目二期-p1.md');
  check('项目改名：自动页按新名字生成并清理旧自动页；个人笔记原地不动，新项目页仍链到它',
    r7.ok && fs.existsSync(newPageAbs) && !fs.existsSync(pageAbs) && fs.existsSync(my1.abs) && fs.readFileSync(my1.abs, 'utf8') === '我的心得很重要\n' &&
      fs.readFileSync(newPageAbs, 'utf8').includes('[[' + Notes.mdKey(rel) + '|前保险杠项目二期 - 我的笔记]]') && r7.removed.includes('记忆宫殿/项目/前保险杠项目-p1.md'),
    JSON.stringify({ renamed: r7.removed, my: my1.rel }));

  // 旧手写文件在记忆宫殿/自动区与我的笔记里都不被清理
  const stray = path.join(vault, '我的笔记', '随手写.md');
  fs.mkdirSync(path.dirname(stray), { recursive: true });
  fs.writeFileSync(stray, '随手写\n', 'utf8');
  const strayAuto = path.join(vault, '记忆宫殿', '项目', '我自己加的.md');
  fs.writeFileSync(strayAuto, '自动区里我自己加的\n', 'utf8');
  // 删除项目：清理自动页，保留自动区里的非标记文件与我的笔记
  const oneProject = renamed;
  oneProject.projects = [oneProject.projects[1]];
  const r8 = Vault.syncVault(oneProject, Object.assign({}, cfg3, { digests: r7.digests }), { today: '2026-12-20', assetsState: makeAssets() });
  check('删除项目：清理它的自动页与索引页，不删自动区里的非标记手写文件、我的笔记与保留区',
    r8.ok && !fs.existsSync(newPageAbs) && !fs.existsSync(path.join(vault, '记忆宫殿', '项目', '项目索引-前保险杠项目二期-p1.md')) &&
      fs.existsSync(strayAuto) && fs.existsSync(stray) && fs.existsSync(my1.abs) && fs.existsSync(path.join(vault, adopted.movedTo)) &&
      fs.existsSync(path.join(vault, '记忆宫殿', '项目', '门板项目-p2.md')),
    JSON.stringify({ removed: r8.removed }));

  // 外部参考 / 标准件页随引用消失自动清理
  const vault2 = path.join(tmpDir(), 'kb-ext');
  const extData = makeData();
  extData.projects[0].refs.push({ id: 're1', kind: 'external', name: '外部风道项目', customer: '北汽', path: 'D:/External/风道', part: '', note: '', createdAt: 1 });
  extData.projects[0].refs.push({ id: 'rs1', kind: 'standard', category: '卡扣类', name: '门板卡扣', note: '', createdAt: 2 });
  const s1 = Vault.syncVault(extData, { vaultPath: vault2, layout: 2 }, { today: '2026-12-20' });
  const extFiles = fs.existsSync(path.join(vault2, '记忆宫殿', '外部参考')) ? fs.readdirSync(path.join(vault2, '记忆宫殿', '外部参考')) : [];
  const stdFiles = fs.existsSync(path.join(vault2, '记忆宫殿', '标准件')) ? fs.readdirSync(path.join(vault2, '记忆宫殿', '标准件')) : [];
  const s2 = Vault.syncVault(makeData(), { vaultPath: vault2, layout: 2, digests: s1.digests }, { today: '2026-12-20' });
  check('外部参考 / 标准件页随引用移除自动清理并删除空目录',
    s1.ok && extFiles.length === 1 && stdFiles.length === 1 && s2.ok && !fs.existsSync(path.join(vault2, '记忆宫殿', '外部参考')) && !fs.existsSync(path.join(vault2, '记忆宫殿', '标准件')),
    JSON.stringify({ extFiles, stdFiles, removed: s2.removed }));

  // 日期变化：状态/超期随 today 重算；内容没变（不会因缺「生成日期」而每天重写）
  const day2 = Vault.syncVault(makeData(), { vaultPath: vault2, layout: 2, digests: s2.digests }, { today: '2026-12-21' });
  check('跨天重算比对：不写生成日期，状态没变时不落盘；状态变了才更新',
    day2.ok && day2.restored.length === 0 && day2.protectedFiles.length === 0 &&
      !(day2.written.includes('记忆宫殿/项目/前保险杠项目-p1.md') && day2.restored.length),
    JSON.stringify({ w: day2.written }));

  check('未设置仓库返回明确错误', Vault.syncVault(data, { vaultPath: '' }).ok === false);
  check('resolveInVault 拒绝越界路径', Vault.resolveInVault(vault, '../outside.md') === '' && Vault.resolveInVault(vault, '项目/x.md').startsWith(path.resolve(vault)));
}

// ---------------- 3.2 升级：旧笔记迁移与备份失败中止 ----------------
{
  const vault = path.join(tmpDir(), 'old-kb');
  fs.mkdirSync(path.join(vault, '项目', '前保险杠项目'), { recursive: true });
  fs.writeFileSync(path.join(vault, '主页.md'), Notes.GEN_MARK + '\n# 旧主页\n', 'utf8');
  fs.writeFileSync(path.join(vault, '参考关系总览.md'), Notes.GEN_MARK + '\n# 旧总览\n', 'utf8');
  fs.writeFileSync(path.join(vault, '项目', '前保险杠项目', '前保险杠项目-总览.md'), Notes.GEN_MARK + '\n# 旧总览页\n', 'utf8');
  fs.writeFileSync(path.join(vault, '项目', '前保险杠项目', '前保险杠项目-经验总结.md'), '老经验：卡扣要加强\n', 'utf8');
  fs.writeFileSync(path.join(vault, '项目', '前保险杠项目', '手写备注.md'), '手写备注不能动\n', 'utf8');
  fs.mkdirSync(path.join(vault, '主机厂'), { recursive: true });
  fs.writeFileSync(path.join(vault, '主机厂', '主机厂-北汽.md'), Notes.GEN_MARK + '\n# 旧主机厂页\n', 'utf8');
  const dataDir = tmpDir();
  fs.writeFileSync(path.join(dataDir, 'workbench-data.json'), '{"version":4,"projects":[]}', 'utf8');
  fs.mkdirSync(path.join(dataDir, 'assets'), { recursive: true });
  fs.writeFileSync(path.join(dataDir, 'assets', 'state.json'), '{"version":1,"assets":{},"refs":[]}', 'utf8');
  // 备份失败：备份根目录指向一个文件 → 必须中止迁移、不改任何笔记
  const blocker = path.join(tmpDir(), 'not-a-dir');
  fs.writeFileSync(blocker, 'x', 'utf8');
  const failed = Vault.syncVault(makeData(), { vaultPath: vault }, { today: '2026-12-20', dataDir, backupRoot: blocker });
  check('升级前备份失败：返回错误、不迁移、不生成新页、旧笔记原样保留',
    failed.ok === false && failed.error.indexOf('升级前备份失败') !== -1 && !fs.existsSync(path.join(vault, '记忆宫殿')) &&
      fs.existsSync(path.join(vault, '主页.md')) && fs.existsSync(path.join(vault, '项目', '前保险杠项目', '前保险杠项目-经验总结.md')),
    failed.error);

  const done = Vault.syncVault(makeData(), { vaultPath: vault }, { today: '2026-12-20', dataDir });
  const bdir = done.upgradeBackup;
  check('升级备份：配置/数据/文件档案索引与旧 .md 原文都备份到数据目录 backups 下',
    done.ok && !!bdir && bdir.indexOf(path.join(dataDir, 'backups')) === 0 && fs.existsSync(path.join(bdir, 'workbench-data.json')) &&
      fs.existsSync(path.join(bdir, 'assets-state.json')) && fs.existsSync(path.join(bdir, 'vault', '主页.md')) &&
      fs.existsSync(path.join(bdir, 'vault', '项目', '前保险杠项目', '前保险杠项目-经验总结.md')),
    JSON.stringify({ bdir, err: done.error }));
  check('升级迁移：旧自动页被清理并重建到「记忆宫殿/」；旧主机厂页清理；旧自动标记副本删掉',
    !fs.existsSync(path.join(vault, '主页.md')) && !fs.existsSync(path.join(vault, '参考关系总览.md')) &&
      !fs.existsSync(path.join(vault, '主机厂', '主机厂-北汽.md')) && !fs.existsSync(path.join(vault, '项目', '前保险杠项目', '前保险杠项目-总览.md')) &&
      fs.existsSync(path.join(vault, '记忆宫殿', '主页.md')) && fs.existsSync(path.join(vault, '记忆宫殿', '项目', '前保险杠项目-p1.md')));
  const movedExp = path.join(vault, '项目', '前保险杠项目', '前保险杠项目-经验总结.md');
  const pageText = done.projectNotes.p1 ? fs.readFileSync(done.projectNotes.p1, 'utf8') : '';
  check('旧手写经验总结原地保留，并登记为对应项目的「我的笔记」入口；旧手写备注原地不动',
    fs.existsSync(movedExp) && fs.readFileSync(movedExp, 'utf8') === '老经验：卡扣要加强\n' && fs.existsSync(path.join(vault, '项目', '前保险杠项目', '手写备注.md')) &&
      done.myNotes.p1 === '项目/前保险杠项目/前保险杠项目-经验总结.md' && pageText.includes('[[前保险杠项目-经验总结|前保险杠项目 - 我的笔记]]'),
    JSON.stringify({ myNotes: done.myNotes }));
}

// ---------------- 3.5 标准件库扫描与工作台内整理 ----------------
{
  const root = tmpDir();
  function put(rel, text) {
    const abs = path.join(root, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, text || 'x', 'utf8');
  }
  put('卡扣类/SNAP_01/SNAP_01.CATPart');
  put('卡扣类/SNAP_01/SNAP_01.CATDrawing');
  put('卡扣类/SNAP_01/SNAP_01-说明.pdf');
  put('卡扣类/SNAP_03.CATPart');
  put('卡扣类/SNAP_03-说明.pdf');
  put('卡扣类/SNAP_08.stp');
  put('SNAP_09.stp');
  put('支架类/SNAP_02/SNAP_02.CATPart');
  put('支架类/SNAP_02/子目录/SNAP_02-说明.pdf');
  put('卡扣类/Thumbs.db');
  put('Thumbs.db');

  const sc = Std.scan(root);
  const types = sc.issues.map((i) => i.type).sort();
  check('扫描标准件库：识别大类/标准件/文件，系统文件被忽略', sc.ok && sc.totalCategories === 2 && sc.totalParts === 2 && sc.totalFiles === 4 && types.join(',') === 'flat-files,flat-files,nested-dir,root-files', JSON.stringify({ c: sc.totalCategories, p: sc.totalParts, f: sc.totalFiles, types }));
  const flatGroups = sc.issues.filter((i) => i.type === 'flat-files');
  const loose = flatGroups.filter((i) => i.name === 'SNAP_03')[0];
  check('散落同名文件按主文件名归为一组（主数据+同标准件资料），不同名分开', !!loose && loose.files.length === 2 && flatGroups.some((i) => i.name === 'SNAP_08' && i.files.length === 1));
  const nested = sc.issues.filter((i) => i.type === 'nested-dir')[0];
  check('标准件文件夹里的子文件夹被报为不合规', !!nested && nested.category === '支架类' && nested.name === 'SNAP_02' && nested.subDirs[0] === '子目录');

  const made = Std.createCategory(root, '弹簧类');
  check('新建大类：创建文件夹并拒绝非法名称', made.ok && fs.existsSync(path.join(root, '弹簧类')) && Std.createCategory(root, 'a/b').ok === false && Std.createCategory(root, '弹簧类').ok === false && Std.createCategory(root, 'CON').ok === false && Std.createCategory(root, '杂项').ok === false);

  const rootIssue = sc.issues.filter((i) => i.type === 'root-files')[0];
  const orgRoot = Std.organizeFiles(root, { source: 'root', category: '卡扣类', name: rootIssue.name, files: rootIssue.files });
  check('整理根目录散落文件：移入目标大类并建标准件文件夹', orgRoot.ok && fs.existsSync(path.join(root, '卡扣类', 'SNAP_09', 'SNAP_09.stp')) && !fs.existsSync(path.join(root, 'SNAP_09.stp')));

  const orgFlat = Std.organizeFiles(root, { source: 'category', sourceCategory: '卡扣类', category: '弹簧类', name: 'SNAP_03', files: loose.files });
  check('把大类下散落文件整理成标准件（支持另选大类）', orgFlat.ok && fs.existsSync(path.join(root, '弹簧类', 'SNAP_03', 'SNAP_03.CATPart')) && fs.existsSync(path.join(root, '弹簧类', 'SNAP_03', 'SNAP_03-说明.pdf')) && !fs.existsSync(path.join(root, '卡扣类', 'SNAP_03.CATPart')));

  put('卡扣类/SNAP_01/SNAP_08.stp', 'occupied');
  const conflict = Std.organizeFiles(root, { source: 'category', sourceCategory: '卡扣类', category: '卡扣类', name: 'SNAP_01', files: ['SNAP_08.stp'] });
  check('整理时目标里已有同名文件：拒绝并保持原文件不动', conflict.ok === false && conflict.error.indexOf('同名') !== -1 && fs.existsSync(path.join(root, '卡扣类', 'SNAP_08.stp')));
  fs.unlinkSync(path.join(root, '卡扣类', 'SNAP_01', 'SNAP_08.stp'));
  const orgSingle = Std.organizeFiles(root, { source: 'category', sourceCategory: '卡扣类', category: '卡扣类', name: 'SNAP_08', files: ['SNAP_08.stp'] });
  check('目标文件夹不存在同名文件时正常移动', orgSingle.ok && fs.existsSync(path.join(root, '卡扣类', 'SNAP_08', 'SNAP_08.stp')));

  const flat = Std.flattenPart(root, { category: '支架类', part: 'SNAP_02' });
  check('整理标准件里的子文件夹：文件移到本层并清理空子目录', flat.ok && fs.existsSync(path.join(root, '支架类', 'SNAP_02', 'SNAP_02-说明.pdf')) && !fs.existsSync(path.join(root, '支架类', 'SNAP_02', '子目录')));

  const badName = Std.organizeFiles(root, { source: 'category', sourceCategory: '卡扣类', category: '卡扣类', name: '../逃逸', files: ['SNAP_08/SNAP_08.stp'] });
  check('整理拒绝非法名称与越界路径', badName.ok === false);
  const after = Std.scan(root);
  check('整理后合规：不合规项清零，结构正确', after.ok && after.issues.length === 0 && after.categories.some((c) => c.name === '卡扣类' && c.parts.some((pt) => pt.name === 'SNAP_09' && pt.files.length === 1)));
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
  fs.mkdirSync(path.join(stdRoot, '卡扣类', 'SNAP_01'), { recursive: true });
  fs.writeFileSync(path.join(stdRoot, '卡扣类', 'SNAP_01', 'SNAP_01.CATPart'), 'x', 'utf8');
  fs.mkdirSync(path.join(stdRoot, '支架类'), { recursive: true });
  fs.writeFileSync(path.join(stdRoot, '支架类', 'SNAP_02.stp'), 'x', 'utf8');
  // 文件档案索引放在数据目录，供项目索引页读取
  fs.mkdirSync(path.join(dir, 'assets'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'assets', 'state.json'), JSON.stringify(makeAssets()), 'utf8');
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
  const cfgFile = path.join(dir, 'knowledge-prefs.json');
  const mgr = createKnowledgeManager({
    ipcMain, dialog, shell, getMainWindow: () => mw, dataDir: dir,
    configPath: cfgFile, env: { APPDATA: path.join(dir, 'appdata'), LOCALAPPDATA: path.join(dir, 'local') },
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
  check('同步通道生成新布局笔记：返回项目页/项目索引/主页/待办绝对路径，并读入文件档案写索引页',
    syncRes.ok && syncRes.layout === 2 && syncRes.projectNotes.p1 && fs.existsSync(syncRes.projectNotes.p1) &&
      syncRes.projectIndexNotes.p1 && fs.readFileSync(syncRes.projectIndexNotes.p1, 'utf8').includes('前保结构.CATPart') &&
      fs.existsSync(syncRes.homeNote) && fs.existsSync(syncRes.todosNote) && fs.readFileSync(syncRes.todosNote, 'utf8').includes('- [ ] 发 DFM 报告给常源'),
    JSON.stringify({ ok: syncRes.ok, err: syncRes.error }));
  check('同步后把新布局标记、我的笔记登记与内容指纹写回配置', mgr.getConfig().layout === 2 && !!mgr.getConfig().digests['记忆宫殿/主页.md']);

  const myNote = await handlers['wb-knowledge:create-my-note'](evt, { id: 'p1', name: '前保险杠项目' });
  check('新建我的笔记通道：写模板并登记到配置', myNote.ok && myNote.rel.indexOf('我的笔记/项目/') === 0 && fs.existsSync(myNote.abs) && mgr.getConfig().myNotes.p1 === myNote.rel);
  const myDenied = await handlers['wb-knowledge:create-my-note']({ sender: { other: true } }, { id: 'p1', name: 'x' });
  check('非主窗口不能创建我的笔记', myDenied.ok === false);

  // 手写保护恢复通道：删掉标记后同步被保护 → restore 通道删占位 → 再同步恢复
  const projPage = syncRes.projectNotes.p1;
  fs.writeFileSync(projPage, '# 手写\n', 'utf8');
  const protSync = await handlers['wb-knowledge:sync'](evt, makeData());
  check('同步发现手写页面进入保护列表，不覆盖', protSync.protectedFiles.indexOf('记忆宫殿/项目/前保险杠项目-p1.md') !== -1 && fs.readFileSync(projPage, 'utf8') === '# 手写\n');
  const denyResolve = await handlers['wb-knowledge:resolve-protected']({ sender: { other: true } }, '记忆宫殿/项目/前保险杠项目-p1.md', 'restore');
  check('非主窗口不能调用手写保护处理通道', denyResolve.ok === false);
  const resolved = await handlers['wb-knowledge:resolve-protected'](evt, '记忆宫殿/项目/前保险杠项目-p1.md', 'restore');
  const afterSync = await handlers['wb-knowledge:sync'](evt, makeData());
  check('恢复自动生成通道：再同步写回标准项目页', resolved.ok && afterSync.ok && fs.readFileSync(projPage, 'utf8').indexOf(Notes.GEN_MARK) !== -1 && afterSync.protectedFiles.length === 0);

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
  check('扫描通道返回大类与待整理项', scanRes.ok && scanRes.categories.some((c) => c.name === '卡扣类' && c.parts[0].name === 'SNAP_01') && scanRes.issues.some((i) => i.type === 'flat-files'), JSON.stringify({ issues: scanRes.issues && scanRes.issues.length }));
  const catRes = handlers['wb-knowledge:create-standard-category'](evt, '弹簧类');
  check('新建大类通道在工作台内创建文件夹', catRes.ok && fs.existsSync(path.join(stdRoot, '弹簧类')));
  const flatIssue = scanRes.issues.filter((i) => i.type === 'flat-files')[0];
  const orgRes = handlers['wb-knowledge:organize-standard-files'](evt, { source: 'category', sourceCategory: flatIssue.sourceCategory, category: '弹簧类', name: flatIssue.name, files: flatIssue.files });
  check('整理散落文件通道移动文件并建标准件文件夹', orgRes.ok && fs.existsSync(path.join(stdRoot, '弹簧类', flatIssue.name, flatIssue.files[0])) && handlers['wb-knowledge:scan-standard-parts'](evt).issues.length === 0, JSON.stringify(orgRes));

  const vaultB = path.join(dir, 'vault-b');
  const switched = handlers['wb-knowledge:set-config'](evt, { vaultPath: vaultB });
  check('更换记忆宫殿文件夹：重置新布局标记/我的笔记登记/内容指纹，新仓库重新走升级备份与生成',
    switched.ok && switched.config.vaultPath === path.resolve(vaultB) && switched.config.layout === 0 && Object.keys(switched.config.myNotes).length === 0 && Object.keys(switched.config.digests).length === 0,
    JSON.stringify({ layout: switched.config.layout, myNotes: switched.config.myNotes }));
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
