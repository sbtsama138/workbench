'use strict';

/**
 * 设置文件导出 / 导入 · 纯 Node 用例（不弹窗、不碰真实数据）
 * ---------------------------------------------------------------
 * 运行：node scripts/settings-io-check.js
 * 覆盖：导出形状（只含 5 个设置键，含动效速度）、parse 严格校验各拒绝分支、未知字段忽略、
 *       目录树合并全分支（复用/改名/重名冲突/新增/≤3/>3/active 映射）、
 *       3 选校验（恰好 3 棵 + active + 预设缺路径阻止）、覆写只改 4 键、
 *       8MB/UTF-8 BOM/UTF-16 拒绝、lib/settings-io 注入 fs/dialog 的原子写与失败清理。
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const SF = require(path.join(ROOT, 'src', 'modules', 'settings', 'settings-file.js'));
const SIO = require(path.join(ROOT, 'lib', 'settings-io.js'));
const T = require(path.join(ROOT, 'lib', 'tree-preset.js'));
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-settings-io-check-'));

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

const DEFAULT_DIRS = T.defaultTreeSeed().dirs;

function validSettings() {
  return {
    appName: '我的工作台',
    appearance: { scheme: 'b', mode: 'dark' },
    motion: 'fast',
    standardTrees: {
      trees: [
        { id: 'default', name: 'Default', dirs: DEFAULT_DIRS.slice() },
        { id: 't2', name: 'Design', dirs: ['2_WIP', '2_WIP/01_2D', '4_DOCS'] },
      ],
      activeId: 'default',
    },
    newProjectPreset: {
      sections: [
        { name: '前期', dateFolder: false, tags: [{ name: '需求', index: 'req', path: '1_INCOMING_DATA' }] },
        { name: '设计', dateFolder: true, tags: [{ name: '设计2D', index: 'design_2d', path: '2_WIP/01_2D' }] },
      ],
    },
  };
}

function wrap(settings, extra) {
  const base = { kind: 'workbench-settings', version: 2, exportedAt: '2026-12-16T10:00:00.000Z', settings };
  return JSON.stringify(Object.assign(base, extra || {}));
}

function parseMut(name, mutator, expectInError) {
  const s = validSettings();
  mutator(s);
  const res = SF.parseSettingsFile(wrap(s));
  ok(name, res.ok === false && res.error.indexOf(expectInError) !== -1, res);
}

// ---------- 导出形状 ----------
section('1 导出形状与解析回读');
const exportedText = SF.serializeSettings(validSettings(), { now: Date.UTC(2026, 11, 16, 10, 0, 0) });
const exp = JSON.parse(exportedText);
eq('顶层键只有 kind/version/exportedAt/settings', Object.keys(exp), ['kind', 'version', 'exportedAt', 'settings']);
eq('kind/version/exportedAt 正确', [exp.kind, exp.version, exp.exportedAt], ['workbench-settings', 2, '2026-12-16T10:00:00.000Z']);
eq('外观只导出 scheme/mode 两键', Object.keys(exp.settings.appearance), ['scheme', 'mode']);
eq('外观导出值', exp.settings.appearance, { scheme: 'b', mode: 'dark' });
eq('动效速度导出值', exp.settings.motion, 'fast');
eq('settings 只含 5 个设置键（不含项目/画布配色/dockOrder/layout）', Object.keys(exp.settings), ['appName', 'appearance', 'motion', 'standardTrees', 'newProjectPreset']);
ok('导出 JSON 不含 projects/mindmap/dockOrder/layout', ['"projects"', '"mindmap"', '"dockOrder"', '"layout"'].every((k) => exportedText.indexOf(k) === -1));
ok('导出文本可被 parseSettingsFile 回读', SF.parseSettingsFile(exportedText).ok === true);
const parsedValid = SF.parseSettingsFile(wrap(validSettings()));
ok('合法文件解析通过并保留方案/明暗/动效', parsedValid.ok && parsedValid.settings.appearance.scheme === 'b' && parsedValid.settings.appearance.mode === 'dark' && parsedValid.settings.motion === 'fast', parsedValid);
ok('缺少 motion 的旧版文件按 normal 处理', (() => { const old = validSettings(); delete old.motion; const r = SF.parseSettingsFile(wrap(old)); return r.ok === true && r.settings.motion === 'normal'; })());
ok('v1 旧文件可导入并按 A 浅色处理', (() => {
  const legacy = validSettings();
  legacy.appearance = { sidebarBg: '#141B27', sidebarFg: '#CDD5E0' };
  const r = SF.parseSettingsFile(JSON.stringify({ kind: 'workbench-settings', version: 1, exportedAt: '2026-12-16T10:00:00.000Z', settings: legacy }));
  return r.ok === true && r.settings.appearance.scheme === 'a' && r.settings.appearance.mode === 'light' && r.settings.motion === 'normal';
})());
ok('v1 旧文件颜色非法也拒绝', (() => {
  const legacy = validSettings();
  legacy.appearance = { sidebarBg: 'red', sidebarFg: '#CDD5E0' };
  const r = SF.parseSettingsFile(JSON.stringify({ kind: 'workbench-settings', version: 1, exportedAt: '2026-12-16T10:00:00.000Z', settings: legacy }));
  return r.ok === false && r.error.indexOf('sidebarBg') !== -1;
})());
eq('解析结果只保留规范字段（未知字段忽略）', Object.keys(parsedValid.settings.standardTrees.trees[0]), ['id', 'name', 'dirs']);
ok('UTF-8 BOM 前缀可解析', SF.parseSettingsFile('\uFEFF' + wrap(validSettings())).ok === true);

const withUnknown = validSettings();
withUnknown.extraTop = 1;
withUnknown.appearance.extra = 'x';
withUnknown.standardTrees.extra = true;
withUnknown.standardTrees.trees[0].extra = { a: 1 };
withUnknown.newProjectPreset.extra = 1;
withUnknown.newProjectPreset.sections[0].extra = 1;
withUnknown.newProjectPreset.sections[0].tags[0].extra = 1;
const parsedUnknown = SF.parseSettingsFile(JSON.stringify(Object.assign({}, exp, { extra: 'ignored', settings: withUnknown })));
ok(
  '未知字段忽略且不进入解析结果',
  parsedUnknown.ok === true &&
    !('extra' in parsedUnknown.settings) &&
    !('extra' in parsedUnknown.settings.appearance) &&
    !('extra' in parsedUnknown.settings.standardTrees) &&
    !('extra' in parsedUnknown.settings.standardTrees.trees[0]) &&
    !('extra' in parsedUnknown.settings.newProjectPreset.sections[0]) &&
    !('extra' in parsedUnknown.settings.newProjectPreset.sections[0].tags[0]),
  parsedUnknown
);

// ---------- parse 拒绝分支 ----------
section('2 parseSettingsFile 严格校验拒绝分支');
ok('非字符串拒绝', SF.parseSettingsFile(null).ok === false && SF.parseSettingsFile({}).ok === false);
ok('空文本/纯空白拒绝', SF.parseSettingsFile('').ok === false && SF.parseSettingsFile('   ').ok === false);
ok('坏 JSON 拒绝并提示', SF.parseSettingsFile('{bad').error.indexOf('JSON') !== -1);
ok('根为数组拒绝', SF.parseSettingsFile('[]').error.indexOf('对象') !== -1);
ok('根为 null 拒绝', SF.parseSettingsFile('null').ok === false);
ok('kind 错误拒绝', SF.parseSettingsFile(JSON.stringify({ kind: 'other', version: 1 })).error.indexOf('kind') !== -1);
ok('version 非 1/2 拒绝', SF.parseSettingsFile(wrap(validSettings(), { version: 3 })).error.indexOf('版本') !== -1);
ok('version 字符串 "2" 拒绝', SF.parseSettingsFile(wrap(validSettings(), { version: '2' })).ok === false);
ok('exportedAt 缺失/非法拒绝', SF.parseSettingsFile(wrap(validSettings(), { exportedAt: undefined })).ok === false && SF.parseSettingsFile(wrap(validSettings(), { exportedAt: 'not-a-date' })).ok === false);
ok('settings 缺失/数组拒绝', SF.parseSettingsFile(wrap(null)).ok === false && SF.parseSettingsFile(wrap([])).ok === false);
parseMut('appName 非字符串拒绝', (s) => { s.appName = 123; }, '工作台名称');
parseMut('appName 为空拒绝', (s) => { s.appName = '   '; }, '工作台名称');
parseMut('appName 首尾空白拒绝', (s) => { s.appName = ' 工作台 '; }, '空白');
parseMut('appName 超 20 字拒绝', (s) => { s.appName = '一'.repeat(21); }, '20');
parseMut('appName 控制字符拒绝', (s) => { s.appName = '工作\t台'; }, '控制字符');
parseMut('appearance 非对象拒绝', (s) => { s.appearance = 'x'; }, 'appearance');
parseMut('scheme 非法值拒绝', (s) => { s.appearance.scheme = 'z'; }, 'scheme');
parseMut('scheme 大写拒绝', (s) => { s.appearance.scheme = 'A'; }, 'scheme');
parseMut('scheme 缺失拒绝', (s) => { delete s.appearance.scheme; }, 'scheme');
parseMut('mode 非法值拒绝', (s) => { s.appearance.mode = 'auto'; }, 'mode');
parseMut('mode 缺失拒绝', (s) => { delete s.appearance.mode; }, 'mode');
parseMut('motion 非法值拒绝', (s) => { s.motion = 'warp'; }, 'motion');
parseMut('standardTrees 非对象拒绝', (s) => { s.standardTrees = null; }, 'standardTrees');
parseMut('trees 非数组拒绝', (s) => { s.standardTrees.trees = {}; }, 'trees');
parseMut('0 棵目录树拒绝', (s) => { s.standardTrees.trees = []; }, '至少');
parseMut('超过 3 棵目录树拒绝', (s) => {
  s.standardTrees.trees = [
    { id: 'a', name: 'A', dirs: ['a'] },
    { id: 'b', name: 'B', dirs: ['b'] },
    { id: 'c', name: 'C', dirs: ['c'] },
    { id: 'd', name: 'D', dirs: ['d'] },
  ];
}, '最多');
parseMut('目录树非对象拒绝', (s) => { s.standardTrees.trees[0] = 'x'; }, '必须是对象');
parseMut('目录树 ID 缺失拒绝', (s) => { delete s.standardTrees.trees[0].id; }, 'ID');
parseMut('目录树 ID 重复拒绝', (s) => { s.standardTrees.trees[1].id = 'default'; }, 'ID 重复');
parseMut('目录树名称缺失拒绝', (s) => { delete s.standardTrees.trees[0].name; }, '名称');
parseMut('目录树名称非法（中文）拒绝', (s) => { s.standardTrees.trees[0].name = '默认树'; }, '名称不合法');
parseMut('目录树名称非法（数字开头）拒绝', (s) => { s.standardTrees.trees[0].name = '2Tree'; }, '名称不合法');
parseMut('目录树名称首尾空白拒绝', (s) => { s.standardTrees.trees[0].name = ' Default '; }, '空白');
parseMut('目录树名称超 20 字拒绝', (s) => { s.standardTrees.trees[0].name = 'A' + 'b'.repeat(20); }, '名称不合法');
parseMut('目录树重名不区分大小写拒绝', (s) => { s.standardTrees.trees[1].name = 'DEFAULT'; }, '重复');
parseMut('dirs 非数组拒绝', (s) => { s.standardTrees.trees[0].dirs = 'a'; }, 'dirs');
parseMut('dirs 为空拒绝', (s) => { s.standardTrees.trees[0].dirs = []; }, '至少');
parseMut('dirs 含非法路径（..）拒绝', (s) => {
  s.standardTrees.trees[0].dirs = ['a', '../bad'];
}, '非法目录');
['../x', '/abs', 'C:/x', 'A\\B', 'CON', 'a:b', 'a.', 'a'.repeat(513), Array.from({ length: 13 }, (_, i) => 'd' + i).join('/')].forEach((bad) => {
  const r = parseMut('dirs 非法项拒绝：' + (bad.length > 20 ? bad.slice(0, 12) + '…' : bad), (s) => {
    s.standardTrees.trees[0].dirs = [bad];
  }, '非法目录');
  return r;
});
parseMut('dirs 超过 1000 个拒绝', (s) => {
  s.standardTrees.trees[0].dirs = Array.from({ length: 1001 }, (_, i) => 'd' + i);
}, '超过上限');
parseMut('文件内结构重复（顺序/大小写不同）拒绝', (s) => {
  s.standardTrees.trees[1].dirs = DEFAULT_DIRS.slice().reverse().map((d) => d.toUpperCase());
}, '结构完全相同');
parseMut('activeId 无效拒绝', (s) => { s.standardTrees.activeId = 'nope'; }, 'activeId');
parseMut('preset 非对象拒绝', (s) => { s.newProjectPreset = []; }, 'newProjectPreset');
parseMut('preset.sections 非数组拒绝', (s) => { s.newProjectPreset.sections = {}; }, 'sections');
parseMut('版块名缺失拒绝', (s) => { delete s.newProjectPreset.sections[0].name; }, '版块名称');
parseMut('版块名超 10 字拒绝', (s) => { s.newProjectPreset.sections[0].name = '这个名字超过十个字了啊'; }, '版块名称');
parseMut('dateFolder 非布尔拒绝', (s) => { s.newProjectPreset.sections[0].dateFolder = 'false'; }, 'dateFolder');
parseMut('tags 非数组拒绝', (s) => { s.newProjectPreset.sections[0].tags = {}; }, 'tags');
parseMut('标签 name 空拒绝', (s) => { s.newProjectPreset.sections[0].tags[0].name = ''; }, '标签');
parseMut('标签 index 非法拒绝', (s) => { s.newProjectPreset.sections[0].tags[0].index = 'bad index'; }, '只能使用英文');
parseMut('标签 path 反斜杠拒绝', (s) => { s.newProjectPreset.sections[0].tags[0].path = '2_WIP\\01_2D'; }, '路径');
parseMut('标签 path 绝对路径拒绝', (s) => { s.newProjectPreset.sections[0].tags[0].path = '/2_WIP'; }, '路径');
parseMut('标签 path 不在生效目录树拒绝并写受影响标签', (s) => {
  s.newProjectPreset.sections[0].tags[0].path = '9_NOT_IN_TREE';
  s.newProjectPreset.sections[0].tags[0].name = '迷路标签';
}, '迷路标签');
parseMut('标签 path 只在非生效树中仍拒绝（按生效树校验）', (s) => {
  s.newProjectPreset.sections[0].tags[0].path = '4_DOCS';
  s.standardTrees.activeId = 'default';
  delete s.standardTrees.trees[0].dirs;
  s.standardTrees.trees[0].dirs = ['1_INCOMING_DATA'];
}, '生效目录树');
parseMut('同路径同索引跨版块重复拒绝', (s) => {
  s.newProjectPreset.sections[1].tags.push({ name: '重复', index: 'req', path: '1_INCOMING_DATA' });
}, '不能重复');
parseMut('标签总数超过 2000 拒绝', (s) => {
  s.newProjectPreset.sections[0].tags = Array.from({ length: 2001 }, (_, i) => ({ name: 'T' + i, index: 't' + i, path: '1_INCOMING_DATA' }));
}, '2000');
parseMut('版块数超过 50 拒绝', (s) => {
  s.newProjectPreset.sections = Array.from({ length: 51 }, (_, i) => ({ name: '版' + i, dateFolder: false, tags: [] }));
}, '50');
ok('过大文本先被 8MB 限制拒绝', SF.parseSettingsFile('x'.repeat(SF.MAX_FILE_BYTES + 1)).error.indexOf('8MB') !== -1);
eq('渲染层与主进程大小上限一致（8MB）', SF.MAX_FILE_BYTES, SIO.MAX_FILE_BYTES);

// ---------- mergeImportedTrees ----------
section('3 mergeImportedTrees 全分支');
function treesState(trees, activeId) {
  return { trees, activeId };
}
const exA = { id: 'a', name: 'Alpha', dirs: ['a', 'a/b'] };
const exB = { id: 'b', name: 'Beta', dirs: ['b'] };
let seq = 0;
const uidGen = () => (p) => p + '_' + ++seq;

// 同结构同名（大小写不敏感）复用，不新增不改名
const sameNameImp = { trees: [{ id: 'i1', name: 'ALPHA', dirs: ['A/B', 'A'] }], activeId: 'i1' };
const mSame = SF.mergeImportedTrees(treesState([exA], 'a'), sameNameImp, { uid: uidGen() });
ok('同结构同名复用现有（id 保留，不新增不改名）', mSame.ok === true && mSame.trees.length === 1 && mSame.trees[0].id === 'a' && mSame.renames.length === 0 && mSame.added.length === 0, mSame);
eq('导入 active 映射到复用后的现有 id', mSame.activeId, 'a');

// 同结构不同名 → 现有改名不新增
const renameImp = { trees: [{ id: 'i1', name: 'Renamed', dirs: ['a/b', 'a'] }], activeId: 'i1' };
const mRename = SF.mergeImportedTrees(treesState([exA, exB], 'a'), renameImp, { uid: uidGen() });
ok('同结构不同名：现有树改名（不新增，id 保留）', mRename.ok === true && mRename.trees.length === 2 && mRename.trees[0].id === 'a' && mRename.trees[0].name === 'Renamed' && mRename.added.length === 0 && mRename.renames.length === 1 && mRename.renames[0].from === 'Alpha' && mRename.renames[0].to === 'Renamed', mRename);

// 改名后与其他不同结构树重名 → 整份拒绝
const clashImp = { trees: [{ id: 'i1', name: 'Beta', dirs: ['a', 'a/b'] }], activeId: 'i1' };
const mClash = SF.mergeImportedTrees(treesState([exA, exB], 'a'), clashImp, { uid: uidGen() });
ok('改名撞其它现有树名时整份拒绝', mClash.ok === false && !mClash.needsSelection && mClash.error.indexOf('重名') !== -1, mClash);

// 新结构按导入名新增（id 用 uid('tree')）
const addImp = { trees: [{ id: 'i9', name: 'NewOne', dirs: ['n', 'n/x'] }], activeId: 'i9' };
seq = 0;
const mAdd = SF.mergeImportedTrees(treesState([exA], 'a'), addImp, { uid: (p) => { seq++; return p + '_' + seq; } });
ok('新结构按导入名新增，id 走 uid("tree")', mAdd.ok === true && mAdd.trees.length === 2 && mAdd.trees[1].id === 'tree_1' && mAdd.trees[1].name === 'NewOne' && mAdd.added.length === 1 && mAdd.added[0].id === 'tree_1', mAdd);
eq('新结构生效树映射到新 id', mAdd.activeId, 'tree_1');

// 新结构撞现有不同结构树名 → 拒绝
const clashNew = SF.mergeImportedTrees(treesState([exA], 'a'), { trees: [{ id: 'i1', name: 'Alpha', dirs: ['z'] }], activeId: 'i1' }, { uid: uidGen() });
ok('新增树名撞现有不同结构树时整份拒绝', clashNew.ok === false && clashNew.error.indexOf('重名') !== -1, clashNew);

// 超过 3 棵 → needsSelection 候选带现有/导入标记
const existing3 = [
  { id: 'a', name: 'Alpha', dirs: ['a'] },
  { id: 'b', name: 'Beta', dirs: ['b'] },
  { id: 'c', name: 'Gamma', dirs: ['c'] },
];
const impOver = {
  trees: [
    { id: 'i1', name: 'Delta', dirs: ['d', 'd/1'] },
    { id: 'i2', name: 'Echo', dirs: ['e'] },
  ],
  activeId: 'i2',
};
seq = 0;
const mOver = SF.mergeImportedTrees(treesState(existing3, 'a'), impOver, { uid: (p) => { seq++; return p + '_' + seq; } });
ok('合并后 4+ 棵返回 needsSelection 而非直接应用', mOver.ok === false && mOver.needsSelection === true, mOver);
eq('候选 5 棵（3 现有 + 2 导入）', mOver.candidates.length, 5);
eq('候选来源标记：现有 3 导入 2', mOver.candidates.map((c) => c.source), ['existing', 'existing', 'existing', 'imported', 'imported']);
eq('候选元数据含目录数信息（dirs 保留）', [mOver.candidates[3].dirs, mOver.candidates[4].dirs], [['d', 'd/1'], ['e']]);
ok('默认生效树为导入生效树映射（Echo）', mOver.defaultActive === mOver.candidates[4].id && mOver.importedActive === mOver.candidates[4].id, mOver);
eq('added 记录 2 棵新树', mOver.added.length, 2);

// 混合：导入里 1 棵同结构改名 + 2 棵新增 → 超过 3 也要选
const impMixed = {
  trees: [
    { id: 'i1', name: 'AlphaTwo', dirs: ['a/b', 'a'] },
    { id: 'i2', name: 'NewA', dirs: ['na'] },
    { id: 'i3', name: 'NewB', dirs: ['nb'] },
  ],
  activeId: 'i3',
};
const mMixed = SF.mergeImportedTrees(treesState([exA, exB], 'a'), impMixed, { uid: uidGen() });
ok('改名 + 新增混合超过 3 棵也进入选择', mMixed.needsSelection === true && mMixed.candidates.length === 4 && mMixed.candidates[0].name === 'AlphaTwo' && mMixed.candidates[0].renamedFrom === 'Alpha', mMixed);

// ---------- 3 选校验 ----------
section('4 3 选校验与最终预设校验');
const cands = mOver.candidates;
const validSel = SF.validateSelection(cands, [cands[0].id, cands[1].id, cands[4].id], cands[4].id);
ok('恰好 3 棵 + active 在保留内 → 通过', validSel.ok === true && validSel.trees.length === 3 && validSel.trees.map((t) => t.name).join(',') === 'Alpha,Beta,Echo' && validSel.activeId === cands[4].id, validSel);
ok('只勾 2 棵 → 拒绝', SF.validateSelection(cands, [cands[0].id, cands[1].id], cands[0].id).error.indexOf('恰好') !== -1);
ok('勾 4 棵 → 拒绝', SF.validateSelection(cands, cands.slice(0, 4).map((c) => c.id), cands[0].id).error.indexOf('恰好') !== -1);
ok('重复 id 只算一棵（不足 3）→ 拒绝', SF.validateSelection(cands, [cands[0].id, cands[0].id, cands[1].id], cands[0].id).ok === false);
ok('active 不在保留 3 棵中 → 拒绝', SF.validateSelection(cands, [cands[0].id, cands[1].id, cands[2].id], cands[4].id).error.indexOf('生效') !== -1);
ok('active 为空/不在候选 → 拒绝', SF.validateSelection(cands, [cands[0].id, cands[1].id, cands[2].id], 'nope').ok === false && SF.validateSelection(cands, [cands[0].id, cands[1].id, cands[2].id], '').ok === false);

const importedWithPreset = {
  newProjectPreset: {
    sections: [
      { name: '设计', dateFolder: false, tags: [{ name: 'Echo 标签', index: 'echo_idx', path: 'e' }] },
    ],
  },
};
const selTrees = validSel.trees;
const selOther = SF.finalizeImport(importedWithPreset, selTrees, cands[0].id);
ok('所选生效树缺少预设路径 → 阻止并列出受影响标签', selOther.ok === false && selOther.error.indexOf('Echo 标签') !== -1 && selOther.error.indexOf('e') !== -1 && selOther.affected.length === 1, selOther);
const selOk = SF.finalizeImport(importedWithPreset, selTrees, cands[4].id);
ok('改选包含路径的生效树 → 通过并返回最终 standardTrees', selOk.ok === true && selOk.standardTrees.trees.length === 3 && selOk.standardTrees.activeId === cands[4].id, selOk);
ok('直接合并时生效树缺路径同样阻止', SF.finalizeImport(importedWithPreset, mAdd.trees, mAdd.trees[0].id).ok === false);
ok('finalizeImport 拒绝不存在的生效树', SF.finalizeImport(importedWithPreset, selTrees, 'nope').ok === false);

// ---------- 覆写只改 4 键 ----------
section('5 套用只覆写 5 个设置键');
const data = {
  version: 4,
  activeProjectId: 'p1',
  savedAt: 111,
  settings: {
    mindmap: { currentColor: '#111111', normalColor: '#222222' },
    project: { dockOrder: ['settings', 'project'] },
    appName: '旧名',
    appearance: { scheme: 'a', mode: 'light' },
    motion: 'slow',
    standardTrees: { trees: [{ id: 'old', name: 'Old', dirs: ['old'] }], activeId: 'old' },
    newProjectPreset: { sections: [] },
    extraSetting: 'keep-me',
  },
  layout: { home: { panels: { mindmap: { span: 6, height: 500 } } } },
  projects: [{ id: 'p1', name: '项目一', stages: [], fields: [] }],
};
const before = JSON.parse(JSON.stringify(data));
const newSettings = {
  appName: '新名',
  appearance: { scheme: 'c', mode: 'system' },
  motion: 'fast',
  standardTrees: selOk.standardTrees,
  newProjectPreset: importedWithPreset.newProjectPreset,
};
const returned = SF.applySettingsToData(data, newSettings);
ok('applySettingsToData 返回同一数据对象', returned === data);
eq('appName/appearance/motion/standardTrees/newProjectPreset 已覆写', [
  data.settings.appName,
  data.settings.appearance,
  data.settings.motion,
  data.settings.standardTrees.activeId,
  data.settings.newProjectPreset.sections[0].tags[0].index,
], ['新名', { scheme: 'c', mode: 'system' }, 'fast', selOk.standardTrees.activeId, 'echo_idx']);
eq('保留 mindmap / dockOrder / extraSetting', [data.settings.mindmap, data.settings.project, data.settings.extraSetting], [before.settings.mindmap, before.settings.project, 'keep-me']);
eq('保留 layout / projects / activeProjectId / version', [data.layout, data.projects, data.activeProjectId, data.version], [before.layout, before.projects, 'p1', 4]);
ok('覆写后引用不共享（改结果不影响源对象）', (() => {
  data.settings.standardTrees.trees[0].dirs.push('mutated');
  data.settings.newProjectPreset.sections[0].name = 'mutated';
  return newSettings.standardTrees.trees[0].dirs.indexOf('mutated') === -1 && newSettings.newProjectPreset.sections[0].name !== 'mutated';
})());

// ---------- 大小写不敏感目录合并 / 预设路径 ----------
section('5.1 目录树结构判重与预设路径：大小写 / 反斜杠同口径');
const caseExisting = { trees: [{ id: 'a', name: 'Alpha', dirs: ['2_WIP', '2_WIP/01_2D', '1_INCOMING_DATA'] }], activeId: 'a' };
const caseImport = { trees: [{ id: 'i1', name: 'Alpha2', dirs: ['2_wip/01_2d', '1_incoming_data', '2_wip'] }], activeId: 'i1' };
const mCase = SF.mergeImportedTrees(caseExisting, caseImport, { uid: uidGen() });
ok('导入树与现有树仅大小写不同：结构判重命中、复用改名不新增', mCase.ok === true && mCase.trees.length === 1 && mCase.added.length === 0 && mCase.renames.length === 1 && mCase.trees[0].id === 'a' && mCase.trees[0].name === 'Alpha2', mCase);
const casePreset = { sections: [{ name: '设计', dateFolder: false, tags: [{ name: '设计2D', index: 'design_2d', path: '2_WIP/01_2D' }] }] };
const finCase = SF.finalizeImport({ newProjectPreset: casePreset }, mCase.trees, mCase.activeId);
ok('合并后按生效树校验导入预设：仅大小写不同不误报缺路径', finCase.ok === true && finCase.standardTrees.activeId === 'a', finCase);
ok('missingPresetTags 仅大小写不同不报缺失', SF.missingPresetTags(casePreset, caseImport.trees[0].dirs).length === 0);
const caseSettings = validSettings();
caseSettings.standardTrees.trees[0].dirs = ['2_wip', '2_wip/01_2d', '1_incoming_data'];
caseSettings.standardTrees.trees[1].dirs = ['other'];
caseSettings.newProjectPreset = casePreset;
const caseParsed = SF.parseSettingsFile(wrap(caseSettings));
ok('设置文件：生效树小写、预设路径大写仍解析通过', caseParsed.ok === true, caseParsed);
const dupCaseSettings = validSettings();
dupCaseSettings.standardTrees.trees[0].dirs = ['2_wip/01_2d', '2_wip', '1_incoming_data'];
dupCaseSettings.standardTrees.trees[1].dirs = ['2_WIP', '2_WIP/01_2D', '1_INCOMING_DATA'];
ok('设置文件：两棵树结构仅大小写不同仍判结构重复拒绝', SF.parseSettingsFile(wrap(dupCaseSettings)).error.indexOf('结构完全相同') !== -1);

// ---------- lib/settings-io ----------
section('6 lib/settings-io 导出 / 导入（注入 fs/dialog）');
eq('默认文件名带时间戳', SIO.defaultFileName(new Date(2026, 11, 16, 9, 5, 7)), 'workbench-settings-20261216-090507.json');

let dialogCalls = [];
function fakeDialog(saveRes, openRes) {
  return {
    showSaveDialog: (...args) => {
      dialogCalls.push({ type: 'save', args });
      return Promise.resolve(saveRes);
    },
    showOpenDialog: (...args) => {
      dialogCalls.push({ type: 'open', args });
      return Promise.resolve(openRes);
    },
  };
}

(async function () {
  const outDir = path.join(tmpRoot, 'out');
  fs.mkdirSync(outDir, { recursive: true });
  const target = path.join(outDir, 'exported.json');
  const text = wrap(validSettings());
  dialogCalls = [];
  const io = SIO.createSettingsIo({
    dialog: fakeDialog({ canceled: false, filePath: target }),
    defaultDir: outDir,
    now: () => new Date(2026, 11, 16, 9, 5, 7),
  });
  const expRes = await io.exportFile(text, { fakeWin: true });
  ok('导出成功返回 {ok:true,path}', expRes.ok === true && expRes.path === target, expRes);
  ok('导出文件内容与传入文本一致', fs.readFileSync(target, 'utf8') === text);
  const saveCall = dialogCalls[0];
  ok('保存框带 parentWindow 与默认文档目录文件名', saveCall.type === 'save' && saveCall.args.length === 2 && saveCall.args[1].defaultPath === path.join(outDir, 'workbench-settings-20261216-090507.json'));
  ok('保存框过滤 json', saveCall.args[1].filters[0].extensions.join(',') === 'json');
  ok('导出后目录无残留临时文件', fs.readdirSync(outDir).every((n) => n.indexOf('.tmp-') === -1), fs.readdirSync(outDir));

  // 覆写已有文件
  fs.writeFileSync(target, 'old-content', 'utf8');
  const exp2 = await io.exportFile(text + '\n', { fakeWin: true });
  ok('导出可原子覆写已有目标', exp2.ok === true && fs.readFileSync(target, 'utf8') === text + '\n');

  // 取消导出
  let canceledCalls = 0;
  const ioc = SIO.createSettingsIo({ dialog: fakeDialog({ canceled: true }), defaultDir: outDir });
  const rCancel = await ioc.exportFile(text);
  ok('保存框取消 → {canceled:true}', rCancel.canceled === true && rCancel.ok === undefined, rCancel);

  // 写失败不破坏已有目标且清 tmp
  const beforeErrList = fs.readdirSync(outDir);
  fs.writeFileSync(target, 'keep-me', 'utf8');
  const failFs = Object.assign({}, fs, {
    renameSync: () => {
      const e = new Error('rename blocked');
      e.code = 'EACCES';
      throw e;
    },
  });
  const ioFail = SIO.createSettingsIo({ fs: failFs, dialog: fakeDialog({ canceled: false, filePath: target }), defaultDir: outDir });
  const rFail = await ioFail.exportFile(text);
  ok('替换失败返回中文可读错误', rFail.ok === false && rFail.error.indexOf('写入设置文件失败') !== -1, rFail);
  ok('替换失败不破坏已有目标且清理临时文件', fs.readFileSync(target, 'utf8') === 'keep-me' && fs.readdirSync(outDir).every((n) => n.indexOf('.tmp-') === -1), fs.readdirSync(outDir));

  // 写入失败（磁盘满）也清 tmp
  const failWriteFs = Object.assign({}, fs, {
    writeFileSync: () => {
      const e = new Error('no space');
      e.code = 'ENOSPC';
      throw e;
    },
  });
  const ioFail2 = SIO.createSettingsIo({ fs: failWriteFs, dialog: fakeDialog({ canceled: false, filePath: path.join(outDir, 'never.json') }), defaultDir: outDir });
  const rFail2 = await ioFail2.exportFile(text);
  ok('写入失败提示磁盘空间不足且无残留文件', rFail2.ok === false && rFail2.error.indexOf('磁盘空间不足') !== -1 && !fs.existsSync(path.join(outDir, 'never.json')), rFail2);

  // 导出参数守卫
  let guardCalled = 0;
  const ioGuard = SIO.createSettingsIo({ dialog: { showSaveDialog: () => { guardCalled++; return Promise.resolve({ canceled: true }); } }, defaultDir: outDir });
  ok('导出空/非文本被拒且不弹框', (await ioGuard.exportFile('')).ok === false && (await ioGuard.exportFile(null)).ok === false && guardCalled === 0);
  const rHuge = await ioGuard.exportFile('x'.repeat(SIO.MAX_FILE_BYTES + 1));
  ok('导出超过 8MB 被拒且不弹框', rHuge.ok === false && rHuge.error.indexOf('8MB') !== -1 && guardCalled === 0, rHuge);

  // 导入成功（UTF-8 无 BOM / 有 BOM）
  const src = path.join(tmpRoot, 'settings-src.json');
  fs.writeFileSync(src, text, 'utf8');
  dialogCalls = [];
  const ioImport = SIO.createSettingsIo({ dialog: fakeDialog(null, { canceled: false, filePaths: [src] }) });
  const rImp = await ioImport.importFile({ fakeWin: true });
  ok('导入成功返回文本', rImp.ok === true && rImp.text === text, rImp);
  const openCall = dialogCalls[0];
  ok('打开框带 parentWindow / openFile / json 过滤', openCall.type === 'open' && openCall.args.length === 2 && openCall.args[1].properties.join(',') === 'openFile' && openCall.args[1].filters[0].extensions.join(',') === 'json');
  const bomPath = path.join(tmpRoot, 'bom.json');
  fs.writeFileSync(bomPath, Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(text, 'utf8')]));
  const ioBom = SIO.createSettingsIo({ dialog: fakeDialog(null, { canceled: false, filePaths: [bomPath] }) });
  const rBom = await ioBom.importFile();
  ok('UTF-8 BOM 被剥掉后返回正文', rBom.ok === true && rBom.text.charCodeAt(0) !== 0xfeff && rBom.text === text, rBom.ok ? rBom.text.slice(0, 10) : rBom);

  // 导入取消
  const ioc2 = SIO.createSettingsIo({ dialog: fakeDialog(null, { canceled: true }) });
  ok('打开框取消 → {canceled:true}', (await ioc2.importFile()).canceled === true);

  // UTF-16 明确拒绝
  const u16le = path.join(tmpRoot, 'u16le.json');
  fs.writeFileSync(u16le, Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, 'utf16le')]));
  const io16 = SIO.createSettingsIo({ dialog: fakeDialog(null, { canceled: false, filePaths: [u16le] }) });
  const r16 = await io16.importFile();
  ok('UTF-16LE BOM 明确拒绝并提示用 UTF-8', r16.ok === false && r16.error.indexOf('UTF-16') !== -1 && r16.error.indexOf('UTF-8') !== -1, r16);
  const u16be = path.join(tmpRoot, 'u16be.json');
  fs.writeFileSync(u16be, Buffer.concat([Buffer.from([0xfe, 0xff]), Buffer.from(text, 'utf16le')]));
  const io16be = SIO.createSettingsIo({ dialog: fakeDialog(null, { canceled: false, filePaths: [u16be] }) });
  ok('UTF-16BE BOM 明确拒绝', (await io16be.importFile()).error.indexOf('UTF-16') !== -1);
  const nulPath = path.join(tmpRoot, 'nul.json');
  fs.writeFileSync(nulPath, Buffer.from('not utf8\0text', 'latin1'));
  const ioNul = SIO.createSettingsIo({ dialog: fakeDialog(null, { canceled: false, filePaths: [nulPath] }) });
  ok('无 BOM 但含 NUL 字节（疑似 UTF-16/二进制）拒绝', (await ioNul.importFile()).error.indexOf('UTF-8') !== -1);

  // 超 8MB（注入 stat 避免写大文件）
  const bigPath = path.join(tmpRoot, 'big.json');
  const bigFs = Object.assign({}, fs, {
    statSync: (p) => {
      if (String(p) === bigPath) return { size: SIO.MAX_FILE_BYTES + 1, isFile: () => true };
      return fs.statSync(p);
    },
  });
  const ioBig = SIO.createSettingsIo({ fs: bigFs, dialog: fakeDialog(null, { canceled: false, filePaths: [bigPath] }) });
  ok('导入超过 8MB 被拒绝', (await ioBig.importFile()).error.indexOf('8MB') !== -1);

  // 缺失文件 / 目录 / 异常
  const ioMissing = SIO.createSettingsIo({ dialog: fakeDialog(null, { canceled: false, filePaths: [path.join(tmpRoot, 'nope.json')] }) });
  ok('不存在的源文件返回可读错误', (await ioMissing.importFile()).error.indexOf('不存在') !== -1);
  const ioDir = SIO.createSettingsIo({ dialog: fakeDialog(null, { canceled: false, filePaths: [tmpRoot] }) });
  ok('选择目录而非文件被拒', (await ioDir.importFile()).error.indexOf('不是文件') !== -1);
  const ioTrow = SIO.createSettingsIo({ dialog: { showOpenDialog: () => Promise.reject(new Error('boom')) } });
  ok('打开对话框异常返回中文错误', (await ioTrow.importFile()).error.indexOf('打开文件选择对话框失败') !== -1);
  const ioSaveThrow = SIO.createSettingsIo({ dialog: { showSaveDialog: () => Promise.reject(new Error('boom')) } });
  ok('保存对话框异常返回中文错误', (await ioSaveThrow.exportFile(text)).error.indexOf('打开保存对话框失败') !== -1);

  // 输出收尾
  console.log('');
  try {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  } catch (_) {}
  if (fail) {
    console.log('失败 ' + fail + ' 项，通过 ' + pass + ' 项');
    process.exitCode = 1;
  } else {
    console.log('全部通过：' + pass + ' 项');
  }
})().catch((e) => {
  console.log('  FAIL 用例执行异常 → ' + (e && e.stack ? e.stack : e));
  try {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  } catch (_) {}
  process.exitCode = 1;
});
