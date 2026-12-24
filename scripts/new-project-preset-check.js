'use strict';

/**
 * 新建项目预设 · 纯逻辑用例（临时目录，不碰真实数据、不弹窗口）
 * ---------------------------------------------------------------
 * 运行：node scripts/new-project-preset-check.js
 * 覆盖：预设版块/标签校验、模板路径限制、跨版块重复拦截、超限拦截与清洗、
 *       展开后的绝对路径（反斜杠口径 / 无混合斜杠）、缺路径跳过、空预设、
 *       store.migrate 补 v4 默认值（预设 + 标准目录树种子）并落盘、模板目录只读通道。
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const TEMPLATE = path.join(ROOT, 'assets', 'project-template.json');
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-preset-check-'));
process.env.WB_DATA_DIR = path.join(tmpRoot, 'data');

const NP = require(path.join(ROOT, 'src', 'modules', 'settings', 'preset-model.js'));
const M = require(path.join(ROOT, 'src', 'modules', 'project', 'model.js'));
const projectFs = require(path.join(ROOT, 'lib', 'project-fs.js'));
const store = require(path.join(ROOT, 'lib', 'store.js'));
const treePreset = require(path.join(ROOT, 'lib', 'tree-preset.js'));
const LM = require(path.join(ROOT, 'src', 'modules', 'home', 'lifecycle-model.js'));

const dirs = projectFs.readTemplate(TEMPLATE);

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

function section(title) {
  console.log('[' + title + ']');
}

function samplePreset() {
  return {
    sections: [
      {
        name: '前期资料',
        dateFolder: false,
        tags: [{ name: '需求清单', index: 'req_docs', path: '1_INCOMING_DATA' }],
      },
      {
        name: '设计资料',
        dateFolder: true,
        tags: [{ name: '2D 图', index: 'design_2d', path: '2_WIP/01_2D' }],
      },
    ],
  };
}

function uidWith(seq) {
  return function (prefix) {
    seq.n++;
    return prefix + '_' + seq.n;
  };
}

async function main() {
  try {
    // ---------- 模板只读目录 ----------
    section('1 模板目录只读能力');
    const pfs = projectFs.createProjectFs({ templatePath: TEMPLATE });
    const td = pfs.templateDirs();
    ok('templateDirs 返回 ok 且目录数与模板一致', !!td && td.ok === true && Array.isArray(td.dirs) && td.dirs.length === dirs.length, td);
    eq('templateDirs 与 readTemplate 完全一致', td.dirs, dirs);
    ok('目录均为正斜杠相对路径', td.dirs.every((d) => d.indexOf('\\') === -1 && d.charAt(0) !== '/'));
    const badPfs = projectFs.createProjectFs({ templatePath: path.join(tmpRoot, 'no-such-template.json') });
    const badTd = badPfs.templateDirs();
    ok('模板缺失时返回 template-missing 而不抛错', !!badTd && badTd.ok === false && badTd.error === 'template-missing' && badTd.dirs.length === 0, badTd);

    // ---------- 版块校验 ----------
    section('2 版块名称校验（沿用 validateSectionInput）');
    const base = samplePreset();
    ok('空版块名被拦截', NP.validateSection(base, { name: '   ' }, -1).ok === false);
    ok('超 10 字被拦截', NP.validateSection(base, { name: '一二三四五六七八九十多' }, -1).ok === false);
    const dupSec = NP.validateSection(base, { name: '前期资料' }, -1);
    ok('重名版块被拦截且提示预设内', dupSec.ok === false && dupSec.errors.name.indexOf('预设内') !== -1, dupSec);
    ok('改自己原名不冲突（排除自身）', NP.validateSection(base, { name: '前期资料' }, 0).ok === true);
    const goodSec = NP.validateSection(base, { name: '  新版本块  ' }, -1);
    ok('合法版块名 trim 后通过', goodSec.ok === true && goodSec.value.name === '新版本块', goodSec);

    // ---------- 标签校验 ----------
    section('3 标签校验与路径 / 重复拦截');
    const emptyTag = NP.validateTag(base, { name: '', index: '', path: '' }, { dirs });
    ok('标签三项必填', !emptyTag.ok && !!emptyTag.errors.name && !!emptyTag.errors.index && !!emptyTag.errors.path, emptyTag);
    ok('标签名超 40 字被拦截', NP.validateTag(base, { name: 'a'.repeat(41), index: 'x', path: '2_WIP/01_2D' }, { dirs }).errors.name !== undefined);
    ok('索引名中文被拦截', NP.validateTag(base, { name: '图', index: '中文', path: '2_WIP/01_2D' }, { dirs }).errors.index !== undefined);
    const notInDirs = NP.validateTag(base, { name: '图', index: 'x1', path: '9_不存在' }, { dirs });
    ok('模板外路径被拦截', notInDirs.ok === false && !!notInDirs.errors.path, notInDirs);
    ok('绝对路径被拦截', NP.validateTag(base, { name: '图', index: 'x1', path: 'D:/Work/2_WIP/01_2D' }, { dirs }).ok === false);
    ok('超过 1024 字符路径被拦截', NP.validateTag(base, { name: '图', index: 'x1', path: 'a'.repeat(1025) }, { dirs }).errors.path !== undefined);
    const backslashTag = NP.validateTag(base, { name: '2D 新', index: 'new_idx', path: '2_WIP\\01_2D' }, { dirs });
    ok('反斜杠输入归一成正斜杠并通过', backslashTag.ok === true && backslashTag.value.path === '2_WIP/01_2D', backslashTag);

    const dupPreset = {
      sections: [
        { name: '甲方', dateFolder: false, tags: [{ name: 'A', index: 'dup_idx', path: '2_WIP/01_2D' }] },
        { name: '乙方', dateFolder: false, tags: [] },
      ],
    };
    const crossDup = NP.validateTag(
      dupPreset,
      { name: 'B', index: 'dup_idx', path: '2_WIP/01_2D' },
      { dirs, except: { section: 1, tag: 0 } }
    );
    ok('跨版块同 path+index 被拦截', crossDup.ok === false && !!crossDup.errors.index, crossDup);
    const selfEdit = NP.validateTag(
      dupPreset,
      { name: 'A2', index: 'dup_idx', path: '2_WIP/01_2D' },
      { dirs, except: { section: 0, tag: 0 } }
    );
    ok('编辑自身不与自己撞重复', selfEdit.ok === true, selfEdit);
    const dirsCase = dirs.concat(['2_wip/01_2d']);
    const casePreset = {
      sections: [
        { name: '甲', tags: [{ name: 'A', index: 'dup_idx', path: '2_WIP/01_2D' }] },
        { name: '乙', tags: [{ name: 'B', index: 'dup_idx', path: '2_wip/01_2d' }] },
      ],
    };
    ok(
      '重复按 pathKey 口径（路径大小写不敏感）判定',
      NP.validateTag(casePreset, { name: 'C', index: 'dup_idx', path: '2_wip/01_2d' }, { dirs: dirsCase, except: { section: 0, tag: 0 } }).ok === false
    );

    // ---------- 整份校验与超限 ----------
    section('4 整份校验与超限拦截');
    eq('合法样例校验通过（无错误）', NP.validatePreset(samplePreset(), dirs).ok, true);
    ok('非对象 / sections 非数组被拦截', NP.validatePreset(null, dirs).ok === false && NP.validatePreset({ sections: 'x' }, dirs).ok === false);
    const tooManySecs = { sections: [] };
    for (let i = 0; i < NP.SECTION_MAX + 1; i++) tooManySecs.sections.push({ name: '版块' + i, dateFolder: false, tags: [] });
    const overSec = NP.validatePreset(tooManySecs, dirs);
    ok('版块超过 50 被拦截', overSec.ok === false && overSec.errors.some((e) => e.message.indexOf('50') !== -1), overSec.errors[0]);

    const manyTags = { sections: [{ name: '大量标签', dateFolder: false, tags: [] }] };
    for (let i = 0; i < NP.TAG_MAX + 1; i++) {
      manyTags.sections[0].tags.push({ name: '标签', index: 'idx_' + i, path: '1_INCOMING_DATA' });
    }
    const overTags = NP.validatePreset(manyTags, dirs);
    ok('标签总数超过 2000 被拦截', overTags.ok === false && overTags.errors.some((e) => e.message.indexOf('2000') !== -1), overTags.errors[0]);
    ok('超过 2000 时错误只报一条总数超限（不刷屏）', overTags.errors.filter((e) => e.message.indexOf('2000') !== -1).length === 1, overTags.errors.length);

    const dupWhole = NP.validatePreset(casePreset, dirsCase);
    ok('整份校验也能拦住跨版块重复', dupWhole.ok === false && dupWhole.errors.some((e) => e.field === 'index'), dupWhole.errors);

    // 整份校验与逐标签校验同口径：重复双方都报错（pathKey 大小写不敏感），自身不与自己冲突（samplePreset 已覆盖）
    const dupBoth = NP.validatePreset(
      {
        sections: [
          { name: '甲', dateFolder: false, tags: [{ name: 'A', index: 'same_idx', path: '2_WIP/01_2D' }] },
          { name: '乙', dateFolder: false, tags: [{ name: 'B', index: 'same_idx', path: '2_wip/01_2d' }] },
        ],
      },
      dirsCase
    );
    eq(
      '整份校验重复双方都报 index 错（大小写不同路径同 key）',
      dupBoth.errors.map((e) => [e.section, e.tag, e.field]),
      [[0, 0, 'index'], [1, 0, 'index']]
    );

    // 复杂度回归：重复判定必须先一次性统计再查表（线性次数的 pathKey 归一），不用脆弱耗时阈值
    const linearPreset = { sections: [{ name: '大量合法标签', dateFolder: false, tags: [] }] };
    for (let i = 0; i < 600; i++) linearPreset.sections[0].tags.push({ name: '标签', index: 'lin_' + i, path: '1_INCOMING_DATA' });
    const rawPathKey = M.pathKey;
    let pathKeyCalls = 0;
    M.pathKey = function (p) {
      pathKeyCalls++;
      return rawPathKey(p);
    };
    let linearRes;
    try {
      linearRes = NP.validatePreset(linearPreset, dirs);
    } finally {
      M.pathKey = rawPathKey;
    }
    ok('600 个互不重复的合法标签整份校验通过', linearRes.ok === true, linearRes.errors.slice(0, 3));
    ok('重复判定按 O(n) 查表（pathKey 调用 ≤ 3n，非平方级扫描）', pathKeyCalls <= 600 * 3, pathKeyCalls);

    // ---------- 清洗 ----------
    section('5 读取清洗（非法项 / 超限项跳过）');
    eq('null → 空预设', NP.normalizePreset(null, dirs), { sections: [] });
    eq('数组 / 字符串 → 空预设', NP.normalizePreset([], dirs), { sections: [] });
    const dirty = {
      sections: [
        null,
        { name: '', tags: [{ name: 'x', index: 'x', path: '1_INCOMING_DATA' }] },
        { name: '超长版块名称超过十个字', dateFolder: false, tags: [{ name: 'y', index: 'y', path: '1_INCOMING_DATA' }] },
        {
          name: '  甲  ',
          dateFolder: 1,
          tags: [
            { name: '正常', index: 'ok_idx', path: '2_WIP\\01_2D' },
            { name: '模板外', index: 'bad_path', path: '9_不存在' },
            { name: '绝对', index: 'abs_idx', path: 'D:/x' },
            { name: '父级', index: 'up_idx', path: '../2_WIP' },
            { name: '同路径重索引', index: 'ok_idx', path: '2_WIP/01_2D' },
            { name: '坏索引', index: '中文', path: '1_INCOMING_DATA' },
            { name: '', index: 'no_name', path: '1_INCOMING_DATA' },
            { name: 'a'.repeat(41), index: 'long_name', path: '1_INCOMING_DATA' },
            'not-object',
          ],
        },
        { name: '甲', dateFolder: true, tags: [{ name: '重版块', index: 'x', path: '1_INCOMING_DATA' }] },
        { name: '乙', dateFolder: false, tags: [{ name: '跨版块重复', index: 'ok_idx', path: '2_WIP/01_2D' }] },
      ],
    };
    const cleaned = NP.normalizePreset(dirty, dirs);
    eq('重名 / 空名 / 超长版块被跳过', cleaned.sections.map((s) => s.name), ['甲', '乙']);
    eq('dateFolder 归布尔', cleaned.sections[0].dateFolder, true);
    eq('非法 / 重复 / 模板外标签被跳过，只留合法项', cleaned.sections[0].tags, [{ name: '正常', index: 'ok_idx', path: '2_WIP/01_2D' }]);
    eq('跨版块重复的标签被跳过（版块保留但无标签）', cleaned.sections[1].tags, []);

    const noDirs = NP.normalizePreset(
      { sections: [{ name: '甲', tags: [{ name: '相对', index: 'rel', path: '2_WIP/01_2D' }, { name: '绝对', index: 'abs', path: 'D:/x' }, { name: '越级', index: 'up', path: '../a' }] }] },
      undefined
    );
    eq('无模板目录时仍保留合法相对路径、拦截绝对/越级路径', noDirs.sections[0].tags.map((t) => t.index), ['rel']);

    const overRaw = { sections: [] };
    for (let i = 0; i < NP.SECTION_MAX + 5; i++) overRaw.sections.push({ name: '版' + i, tags: [] });
    overRaw.sections[0].tags = [];
    for (let i = 0; i < NP.TAG_MAX + 5; i++) overRaw.sections[0].tags.push({ name: '标签', index: 't_' + i, path: '1_INCOMING_DATA' });
    const cleanedOver = NP.normalizePreset(overRaw, dirs);
    eq('清洗时版块截到 50', cleanedOver.sections.length, NP.SECTION_MAX);
    eq('清洗时标签截到 2000', cleanedOver.sections[0].tags.length, NP.TAG_MAX);

    // ---------- 展开 ----------
    section('6 展开为项目台账');
    const seq = { n: 0 };
    const fixedNow = 1765000000000;
    const expanded = NP.expandPreset(samplePreset(), {
      projectRoot: 'D:\\Work\\新项目',
      uid: uidWith(seq),
      now: fixedNow,
      dirs,
    });
    eq('展开出两个版块（name / dateFolder / 新 id）', expanded.sections.map((s) => ({ name: s.name, dateFolder: s.dateFolder })), [
      { name: '前期资料', dateFolder: false },
      { name: '设计资料', dateFolder: true },
    ]);
    ok('版块 id 以 sec_ 开头且互不相同', expanded.sections.every((s) => s.id.indexOf('sec_') === 0) && expanded.sections[0].id !== expanded.sections[1].id);
    ok('标签 id 以 tag_ 开头且互不相同', expanded.tags.every((t) => t.id.indexOf('tag_') === 0) && expanded.tags[0].id !== expanded.tags[1].id);
    eq('标签 section 指向对应版块 id', expanded.tags.map((t) => t.section), [expanded.sections[0].id, expanded.sections[1].id]);
    eq('createdAt 统一写入', expanded.tags.map((t) => t.createdAt), [fixedNow, fixedNow]);
    eq('反斜杠根目录逐段拼出反斜杠绝对路径', expanded.tags.map((t) => t.path), [
      'D:\\Work\\新项目\\1_INCOMING_DATA',
      'D:\\Work\\新项目\\2_WIP\\01_2D',
    ]);
    ok('绝对路径不含混合斜杠', expanded.tags.every((t) => t.path.indexOf('/') === -1));
    const slashExpanded = NP.expandPreset(samplePreset(), { projectRoot: 'C:/Work/P', uid: uidWith({ n: 10 }), now: fixedNow, dirs });
    eq('正斜杠根目录保持一致的分隔符', slashExpanded.tags.map((t) => t.path), [
      'C:/Work/P/1_INCOMING_DATA',
      'C:/Work/P/2_WIP/01_2D',
    ]);

    const missingPath = {
      sections: [
        {
          name: '混合',
          dateFolder: false,
          tags: [
            { name: '合法', index: 'good_idx', path: '2_WIP/01_2D' },
            { name: '缺路径', index: 'missing_idx', path: '' },
            { name: '模板外', index: 'outside_idx', path: '9_不存在' },
          ],
        },
      ],
    };
    const expMissing = NP.expandPreset(missingPath, { projectRoot: 'D:\\P', uid: uidWith({ n: 20 }), now: fixedNow, dirs });
    eq('缺路径 / 非法路径标签被跳过，合法标签保留', expMissing.tags.map((t) => t.index), ['good_idx']);
    eq('版块即使无有效标签也保留', expMissing.sections.map((s) => s.name), ['混合']);
    eq('空预设展开为空结构', NP.expandPreset({ sections: [] }, { projectRoot: 'D:\\P', dirs }), { sections: [], tags: [] });
    eq('defaultPreset 每次返回独立对象', NP.defaultPreset() !== NP.defaultPreset(), true);

    // ---------- store migrate ----------
    section('7 store.migrate 补默认值（v4）并落盘');
    function legacyData() {
      return {
        version: store.DATA_VERSION,
        activeProjectId: '',
        savedAt: 1,
        settings: {
          mindmap: { currentColor: '#2563eb', normalColor: '#eef2f7' },
          project: { dockOrder: ['settings'] },
          standardTrees: treePreset.defaultStandardTrees(),
          template16949: LM.defaultTemplate16949(),
        },
        layout: { home: { panels: { mindmap: { span: 12, height: 600 }, overdue: { span: 12, height: 240 } } } },
        projects: [],
      };
    }
    const mig1 = store.migrate(legacyData());
    eq('旧数据缺预设 → changed=true', mig1.changed, true);
    eq('旧数据补默认 { sections: [] }', mig1.data.settings.newProjectPreset, { sections: [] });
    eq('migrate 后仍通过 validateShape（未改校验）', store.validateShape(mig1.data), null);
    const mig2 = store.migrate(JSON.parse(JSON.stringify(mig1.data)));
    eq('二次 migrate 幂等（changed=false）', mig2.changed, false);
    eq('migrate 不凭空造项目（projects 仍为空）', [mig1.data.projects.length, mig1.data.activeProjectId], [0, '']);

    const kept = legacyData();
    kept.todos = [];
    kept.customers = [];
    kept.meetings = [];
    kept.settings.newProjectPreset = samplePreset();
    const migKept = store.migrate(kept);
    eq('已有合法预设原样保留且不置 changed', [migKept.changed, migKept.data.settings.newProjectPreset], [false, samplePreset()]);

    const badType = legacyData();
    badType.settings.newProjectPreset = { sections: '坏数据' };
    const migBad = store.migrate(badType);
    eq('预设结构坏掉时 migrate 兜底成空预设', [migBad.changed, migBad.data.settings.newProjectPreset], [true, { sections: [] }]);

    const noTrees = legacyData();
    delete noTrees.settings.standardTrees;
    const migTrees = store.migrate(noTrees);
    eq('缺 standardTrees 时补默认树种子并置 changed', [
      migTrees.changed,
      migTrees.data.settings.standardTrees.activeId,
      migTrees.data.settings.standardTrees.trees[0].name,
      migTrees.data.settings.standardTrees.trees[0].dirs.length,
    ], [true, 'default', 'Default', 45]);
    eq('合法 standardTrees 原样保留', store.migrate(migTrees.data).changed, false);

    const emptyDefault = store.defaultData();
    eq('defaultData 自带空预设', emptyDefault.settings.newProjectPreset, { sections: [] });
    eq('defaultData 自带默认树种子且为空工作台', [
      emptyDefault.projects,
      emptyDefault.activeProjectId,
      emptyDefault.settings.standardTrees.trees[0].name,
    ], [[], '', 'Default']);

    const dataDir = process.env.WB_DATA_DIR;
    fs.mkdirSync(dataDir, { recursive: true });
    const inst = store.init({ getPath: () => dataDir });
    fs.writeFileSync(inst.file, JSON.stringify(legacyData()), 'utf8');
    const loaded = inst.load();
    eq('旧文件经 load 迁移成功且未触发恢复流程', [loaded.ok, !!loaded.recovered], [true, false]);
    eq('load 返回内存数据含默认预设', loaded.data.settings.newProjectPreset, { sections: [] });
    const disk = JSON.parse(fs.readFileSync(inst.file, 'utf8'));
    eq('迁移结果已落盘', disk.settings.newProjectPreset, { sections: [] });
    eq('落盘数据为 v4 且带默认树种子', [disk.version, disk.settings.standardTrees.trees[0].name], [4, 'Default']);
    ok('落盘数据未出现损坏归档', !fs.readdirSync(dataDir).some((f) => f.indexOf('.corrupt-') !== -1));
  } finally {
    try {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    } catch (_) {
      /* 清理失败不影响结果 */
    }
  }
}

main()
  .then(() => {
    console.log('');
    if (fail) {
      console.log('失败 ' + fail + ' 项，通过 ' + pass + ' 项');
      process.exit(1);
    }
    console.log('全部通过：' + pass + ' 项');
  })
  .catch((e) => {
    console.log('FAIL 用例执行异常 → ' + (e && e.stack ? e.stack : e));
    process.exit(1);
  });
