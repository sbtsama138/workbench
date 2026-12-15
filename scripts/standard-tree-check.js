'use strict';

/**
 * 标准目录树 · 纯逻辑用例（不碰磁盘写操作、不碰真实数据）
 * ---------------------------------------------------------------
 * 运行：node scripts/standard-tree-check.js
 * 覆盖：normDirs 不变量（相对路径/正斜杠/非法字符/保留名/尾点空格/去重/补父目录/上限）、
 *       树名校验与大小写判重、结构判重、种子默认树、normalizeStandardTrees 规范化与幂等、
 *       编辑校验（≤3 棵 / 重名 / 重复结构）、删除准入（不能删到 0 棵）。
 */

const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const T = require(path.join(ROOT, 'lib', 'tree-preset.js'));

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

// ---------- normDirs ----------
section('1 normDirs 清洗不变量');
const seed = T.defaultTreeSeed();
const template = JSON.parse(fs.readFileSync(path.join(ROOT, 'assets', 'project-template.json'), 'utf8'));
eq('种子默认树 id/name/dirs 数量', [seed.id, seed.name, seed.dirs.length], ['default', 'Default', 45]);
eq('种子 dirs 与模板完全一致', seed.dirs, T.normDirs(template.dirs));
ok('种子保留中文/空格/括号目录名', seed.dirs.indexOf('4_DOCS/202 项目人员联络信息表（职责分工）') !== -1 && seed.dirs.indexOf('2_WIP/03_Near Parts') !== -1);
ok('种子全部正斜杠相对路径', seed.dirs.every((d) => d.indexOf('\\') === -1 && d.charAt(0) !== '/' && !/^[A-Za-z]:/.test(d)));
ok('defaultTreeSeed 每次返回新数组', T.defaultTreeSeed().dirs !== T.defaultTreeSeed().dirs);
eq('非数组输入 → 空数组', T.normDirs(null), []);
eq('去首尾空白与尾部斜杠', T.normDirs(['  A/B/  ', 'C']), ['A', 'A/B', 'C']);
eq('拒绝绝对路径', T.normDirs(['/A/B', '/A']), []);
eq('拒绝反斜杠', T.normDirs(['A\\B', 'A']), ['A']);
eq('拒绝盘符', T.normDirs(['C:/A', 'D:']), []);
eq('拒绝 .. 与 . 与空段', T.normDirs(['../A', 'A/../B', 'A/./B', 'A//B']), []);
eq('拒绝控制字符', T.normDirs(['A\u0001B', 'A\u007fB']), []);
eq('拒绝 Windows 非法段字符', T.normDirs(['a:b', 'a*b', 'a?b', 'a"b', 'a<b', 'a>b', 'a|b']), []);
eq('拒绝尾点与尾空格', T.normDirs(['A.', 'A/B. ', 'A./B', 'A /B']), []);
eq('首尾空白被清掉后合法', T.normDirs([' A ', 'B/C ']), ['A', 'B', 'B/C']);
eq('拒绝保留设备名（不区分大小写，含扩展名）', T.normDirs(['CON', 'prn', 'aux.txt', 'NUL', 'COM1', 'lpt9', 'sub/COM3/x']), []);
eq('大小写不敏感去重保留首次写法', T.normDirs(['2_WIP/01_2D', '2_wip/01_2d', '2_WIP/01_2D']), ['2_WIP', '2_WIP/01_2D']);
eq('自动补齐父目录（父目录排在前）', T.normDirs(['x/y/z', 'a/b']), ['x', 'x/y', 'x/y/z', 'a', 'a/b']);
eq('已有父目录不重复补', T.normDirs(['a', 'a/b', 'a/c']), ['a', 'a/b', 'a/c']);
eq('单个路径长度 512 通过、513 拒绝', T.normDirs(['a'.repeat(512), 'b'.repeat(513)]), ['a'.repeat(512)]);
const depth12 = Array.from({ length: 12 }, (_, i) => 'd' + i).join('/');
const depth13 = Array.from({ length: 13 }, (_, i) => 'd' + i).join('/');
ok('深度 12 通过', T.normDirs([depth12]).length === 12);
eq('深度 13 拒绝', T.normDirs([depth13]), []);
const many = [];
for (let i = 0; i < 1200; i++) many.push('dir' + i);
const capped = T.normDirs(many);
ok('目录数截断到 MAX_DIRS=1000', capped.length === T.MAX_DIRS && capped[0] === 'dir0' && capped[999] === 'dir999', capped.length);
eq('常量：最多 3 棵 / 目录 1000 / 深度 12 / 路径 512', [T.MAX_TREES, T.MAX_DIRS, T.MAX_DEPTH, T.MAX_PATH_LEN], [3, 1000, 12, 512]);

// ---------- 树名 ----------
section('2 树名校验');
eq('合法名原样返回', T.normalizeTreeName('  Default  '), 'Default');
eq('字母数字混合', T.normalizeTreeName('Tree2'), 'Tree2');
eq('数字开头非法', T.normalizeTreeName('2Tree'), '');
eq('中文非法', T.normalizeTreeName('目录树'), '');
eq('带空格非法', T.normalizeTreeName('My Tree'), '');
eq('带符号非法', T.normalizeTreeName('Tree_1'), '');
eq('空串 / 非字符串非法', [T.normalizeTreeName(''), T.normalizeTreeName(null)], ['', '']);
ok('20 字通过、21 字拒绝', T.normalizeTreeName('A' + 'b'.repeat(19)) !== '' && T.normalizeTreeName('A' + 'b'.repeat(20)) === '');
eq('合法名无错误', T.treeNameError('Mine', ['Other']), '');
ok('重名不区分大小写', T.treeNameError('default', ['Default']).indexOf('同名') !== -1);
ok('空名提示', T.treeNameError('  ', []).indexOf('请填写') !== -1);

// ---------- 结构判重 ----------
section('3 结构判重');
ok('相同集合顺序不同视为相同', T.sameTreeStructure(['a', 'a/b', 'c'], ['c', 'a/b', 'a']));
ok('大小写不同视为相同（Windows 口径）', T.sameTreeStructure(['A/B'], ['a/b']));
ok('补父目录后相同（a/b 隐含 a）', T.sameTreeStructure(['a', 'a/b'], ['a/b']));
ok('不同结构返回 false', T.sameTreeStructure(['a/b'], ['a/c']) === false);
ok('树对象与 dirs 数组可混比', T.sameTreeStructure({ dirs: ['a/b'] }, ['a', 'a/b']));

// ---------- 种子与迁移 ----------
section('4 defaultStandardTrees / normalizeStandardTrees');
const def = T.defaultStandardTrees();
eq('默认 standardTrees：activeId=default 且单棵种子', [def.activeId, def.trees.length, def.trees[0].name], ['default', 1, 'Default']);
const n1 = T.normalizeStandardTrees(undefined);
eq('缺失 standardTrees → 回退种子', [n1.activeId, n1.trees.length, n1.trees[0].id], ['default', 1, 'default']);
const settings = {};
ok('ensureStandardTrees 缺失时补齐并返回 true', T.ensureStandardTrees(settings) === true && settings.standardTrees.trees.length === 1);
ok('ensureStandardTrees 幂等返回 false', T.ensureStandardTrees(settings) === false);

const two = {
  trees: [
    { id: 't1', name: 'First', dirs: ['a', 'a/b'] },
    { id: 't2', name: 'Second', dirs: ['x/y'] },
  ],
  activeId: 't2',
};
const n2 = T.normalizeStandardTrees(two);
eq('合法多树保留顺序与 activeId', [n2.trees.map((t) => t.id), n2.activeId], [['t1', 't2'], 't2']);
eq('dirs 被规范化补父目录', n2.trees[0].dirs, ['a', 'a/b']);
eq('第二棵补出 x', n2.trees[1].dirs, ['x', 'x/y']);

const dirty = {
  trees: [
    { id: 'a', name: 'dup', dirs: ['1'] },
    { id: 'b', name: 'DUP', dirs: ['2'] },
    { id: 'b', name: 'bad name', dirs: ['3'] },
    { id: 'c', name: 'SameStruct', dirs: ['1'] },
    { id: 'd', name: 'Fourth', dirs: ['4'] },
    { id: 'e', name: 'Empty', dirs: [] },
    'not-object',
  ],
  activeId: 'nope',
};
const nd = T.normalizeStandardTrees(dirty);
eq('最多 3 棵；重复结构被丢弃；空树被丢弃', nd.trees.length, 3, nd.trees);
eq('重复树丢弃后保留前 3 个合法项', nd.trees.map((t) => t.id), ['a', 'b', 'b_2']);
ok('重名树名不区分大小写被改写', new Set(nd.trees.map((t) => t.name.toLowerCase())).size === 3, nd.trees.map((t) => t.name));
ok('非法树名被修成合法名', nd.trees.every((t) => T.TREE_NAME_RE.test(t.name)), nd.trees.map((t) => t.name));
eq('activeId 指向不存在 → 落到第一棵', nd.activeId, 'a');
const ndAgain = T.normalizeStandardTrees(JSON.parse(JSON.stringify(nd)));
eq('规范化幂等', ndAgain, nd);

const allBad = T.normalizeStandardTrees({ trees: [{ id: 'x', name: 'x1', dirs: [] }, { id: 'y', name: 'y1', dirs: ['../x'] }], activeId: 'x' });
eq('全部非法 → 回退默认种子', [allBad.activeId, allBad.trees[0].name], ['default', 'Default']);
const single = T.normalizeStandardTrees({ trees: [{ id: 'mine', name: 'Mine', dirs: ['docs'] }], activeId: 'mine' });
eq('默认树可被删除（只剩自定义树时不强行塞回 Default）', single.trees.map((t) => t.id), ['mine']);
eq('activeTree / activeTreeDirs 取当前生效树', [T.activeTree({ standardTrees: two }).id, T.activeTreeDirs({ standardTrees: two })], ['t2', ['x', 'x/y']]);
eq('settings 缺失时 activeTreeDirs 兜底种子', T.activeTreeDirs(null).length, 45);

// ---------- 编辑 / 删除准入 ----------
section('5 编辑与删除准入');
const trees3 = [
  { id: 'a', name: 'Alpha', dirs: ['a'] },
  { id: 'b', name: 'Beta', dirs: ['b'] },
  { id: 'c', name: 'Gamma', dirs: ['c'] },
];
ok('超过 3 棵时新增被拒', T.validateTreeDraft(trees3, { name: 'Delta', dirs: ['d'] }, { exceptId: '' }).error.indexOf('3') !== -1);
ok('编辑现存树不受棵数限制', T.validateTreeDraft(trees3, { id: 'a', name: 'Alpha', dirs: ['a2'] }, { exceptId: 'a' }).ok === true);
ok('重名被拒（大小写不敏感）', T.validateTreeDraft(trees3, { name: 'alpha', dirs: ['z'] }, { exceptId: '' }).error.indexOf('同名') !== -1);
ok('结构重复被拒', T.validateTreeDraft(trees3, { name: 'New', dirs: ['a'] }, { exceptId: '' }).error.indexOf('结构完全相同') !== -1);
ok('编辑自身结构不算重复', T.validateTreeDraft(trees3, { name: 'Alpha', dirs: ['a'] }, { exceptId: 'a' }).ok === true);
ok('空目录被拒', T.validateTreeDraft(trees3, { name: 'New', dirs: ['../x'] }, { exceptId: '' }).error.indexOf('至少') !== -1);
const good = T.validateTreeDraft(trees3, { name: ' Delta ', dirs: ['b/e'] }, { exceptId: 'a' });
eq('合法草稿返回清洗后的 name/dirs', [good.ok, good.value], [true, { name: 'Delta', dirs: ['b', 'b/e'] }]);

ok('只剩 1 棵时不能删除', T.canRemoveTree({ standardTrees: { trees: [trees3[0]], activeId: 'a' } }, 'a').ok === false);
ok('不存在的树不能删除', T.canRemoveTree({ standardTrees: { trees: trees3, activeId: 'a' } }, 'nope').ok === false);
const activeDel = T.canRemoveTree({ standardTrees: { trees: trees3, activeId: 'a' } }, 'a');
ok('删当前生效树需调用方另选（isActive=true）', activeDel.ok === true && activeDel.isActive === true);
ok('删非当前树 isActive=false', T.canRemoveTree({ standardTrees: { trees: trees3, activeId: 'a' } }, 'b').isActive === false);

// ---------- 渲染层 tree-model 与主进程口径一致 ----------
section('6 渲染层 tree-model 与 lib/tree-preset 口径一致');
const TM = require(path.join(ROOT, 'src', 'modules', 'settings', 'tree-model.js'));
ok('常量一致（上限 / 树名正则 / 长度）', TM.MAX_TREES === T.MAX_TREES && TM.MAX_DIRS === T.MAX_DIRS && TM.MAX_DEPTH === T.MAX_DEPTH && TM.MAX_PATH_LEN === T.MAX_PATH_LEN && TM.TREE_NAME_MAX === T.TREE_NAME_MAX && String(TM.TREE_NAME_RE) === String(T.TREE_NAME_RE));
const dirCorpus = [
  null,
  'x',
  [],
  ['  A/B/  ', 'C'],
  ['/A/B', '/A'],
  ['A\\B', 'A'],
  ['C:/A', 'D:'],
  ['../A', 'A/../B', 'A/./B', 'A//B'],
  ['A\u0001B', 'A\u007fB'],
  ['a:b', 'a*b', 'a?b', 'a"b', 'a<b', 'a>b', 'a|b'],
  ['A.', 'A/B. ', 'A./B', 'A /B'],
  ['CON', 'prn', 'aux.txt', 'NUL', 'COM1', 'lpt9', 'sub/COM3/x'],
  ['2_WIP/01_2D', '2_wip/01_2d', '2_WIP/01_2D'],
  ['x/y/z', 'a/b'],
  ['a'.repeat(512), 'b'.repeat(513)],
  [depth12],
  [depth13],
  many,
];
let normSame = true;
dirCorpus.forEach((input, i) => {
  if (JSON.stringify(T.normDirs(input)) !== JSON.stringify(TM.normDirs(input))) {
    normSame = false;
    console.log('    normDirs 差异 corpus[' + i + ']');
  }
});
ok('normDirs 全部语料输出完全一致', normSame);

const nameCorpus = ['  Default  ', 'Tree2', '2Tree', '目录树', 'My Tree', 'Tree_1', '', null, 'A' + 'b'.repeat(19), 'A' + 'b'.repeat(20)];
ok('normalizeTreeName 输出一致', nameCorpus.every((n) => T.normalizeTreeName(n) === TM.normalizeTreeName(n)));
const existingCorpus = [[], ['Default'], ['Other', 'Alpha'], ['x']];
ok(
  'treeNameError 提示逐字一致',
  nameCorpus.every((n) => existingCorpus.every((ex) => T.treeNameError(n, ex) === TM.treeNameError(n, ex)))
);
const structPairs = [
  [['a', 'a/b', 'c'], ['c', 'a/b', 'a']],
  [['A/B'], ['a/b']],
  [['a', 'a/b'], ['a/b']],
  [['a/b'], ['a/c']],
  [{ dirs: ['a/b'] }, ['a', 'a/b']],
];
ok('sameTreeStructure 全部组合一致', structPairs.every((pair) => T.sameTreeStructure(pair[0], pair[1]) === TM.sameTreeStructure(pair[0], pair[1])));

const draftCases = [
  [trees3, { name: 'Delta', dirs: ['d'] }, { exceptId: '' }],
  [trees3, { id: 'a', name: 'Alpha', dirs: ['a2'] }, { exceptId: 'a' }],
  [trees3, { name: 'alpha', dirs: ['z'] }, { exceptId: '' }],
  [trees3, { name: 'New', dirs: ['a'] }, { exceptId: '' }],
  [trees3, { name: 'Alpha', dirs: ['a'] }, { exceptId: 'a' }],
  [trees3, { name: 'New', dirs: ['../x'] }, { exceptId: '' }],
  [trees3, { name: ' Delta ', dirs: ['b/e'] }, { exceptId: 'a' }],
];
ok(
  'validateTreeDraft 结果与提示一致',
  draftCases.every((c) => JSON.stringify(T.validateTreeDraft(c[0], c[1], c[2])) === JSON.stringify(TM.validateTreeDraft(c[0], c[1], c[2])))
);
const removeStates = [
  [{ trees: [trees3[0]], activeId: 'a' }, 'a'],
  [{ trees: trees3, activeId: 'a' }, 'nope'],
  [{ trees: trees3, activeId: 'a' }, 'a'],
  [{ trees: trees3, activeId: 'a' }, 'b'],
];
ok(
  'canRemoveTree 结果一致（含 isActive）',
  removeStates.every((c) => JSON.stringify(T.canRemoveTree({ standardTrees: c[0] }, c[1])) === JSON.stringify(TM.canRemoveTree(c[0], c[1])))
);
const seedState = { trees: [{ id: 'default', name: 'Default', dirs: T.defaultTreeSeed().dirs.slice() }], activeId: 'default' };
eq('defaultState 用种子生成单棵 Default 树', JSON.stringify(TM.defaultState(T.defaultTreeSeed())), JSON.stringify(seedState));
ok('validateState 接受合法单树种子', TM.validateState(seedState).ok === true);

// ---------- 渲染层 CRUD / 目录编辑 / 上传合并 ----------
section('7 渲染层树 CRUD 与校验');
const dirtyState = {
  trees: [
    { id: 'a', name: 'Alpha', dirs: ['a'] },
    { id: 'b', name: 'alpha', dirs: ['b'] },
    { id: 'c', name: 'Beta', dirs: ['a'] },
    { id: 'd', name: 'Gamma', dirs: ['c'] },
    { id: 'e', name: 'Delta', dirs: ['d'] },
    { id: 'f', name: 'Empty', dirs: [] },
  ],
  activeId: 'nope',
};
const ns = TM.normalizeState(dirtyState);
eq('normalizeState 去重名/类重名/重复结构/空树并截断 3 棵', [ns.trees.map((t) => t.id), ns.activeId], [['a', 'd', 'e'], 'a']);
eq('normalizeState 空结构返回空树', TM.normalizeState(null), { trees: [], activeId: '' });
const addUid = (p) => p + '_9';
const addedOne = TM.addTree(trees3, { name: 'Delta', dirs: ['d/e'] }, { uid: addUid });
ok('addTree 超过 3 棵被拒', TM.addTree(trees3, { name: 'Delta', dirs: ['d'] }, {}).ok === false);
const addOnTwo = TM.addTree(trees3.slice(0, 2), { name: 'Delta', dirs: ['d/e'] }, { uid: addUid });
ok('addTree 合法新增：uid 取 id、dirs 补父目录', addOnTwo.ok && addOnTwo.tree.id === 'tree_9' && JSON.stringify(addOnTwo.tree.dirs) === JSON.stringify(['d', 'd/e']), addOnTwo);
ok('addTree 大小写重名被拒', TM.addTree(trees3.slice(0, 2), { name: 'ALPHA', dirs: ['z'] }, {}).error.indexOf('同名') !== -1);
ok('addTree 结构重复被拒', TM.addTree(trees3.slice(0, 2), { name: 'New', dirs: ['a'] }, {}).error.indexOf('结构完全相同') !== -1);
ok('addTree 非法树名被拒', TM.addTree(trees3.slice(0, 2), { name: '2bad', dirs: ['z'] }, {}).error.indexOf('字母') !== -1);
const rn = TM.renameTree(trees3, 'b', ' beta ');
ok('renameTree 合法改名保留 id/结构', rn.ok && rn.trees[1].name === 'beta' && rn.trees[1].id === 'b');
ok('renameTree 与其它树重名被拒（大小写不敏感）', TM.renameTree(trees3, 'b', 'alpha').error.indexOf('同名') !== -1);
ok('renameTree 不存在被拒', TM.renameTree(trees3, 'nope', 'New').ok === false);
const setA = TM.setActive({ trees: trees3, activeId: 'a' }, 'c');
ok('setActive 切换生效树', setA.ok && setA.activeId === 'c');
ok('setActive 不存在被拒', TM.setActive({ trees: trees3, activeId: 'a' }, 'nope').ok === false);
ok('removeTree 只剩 1 棵不能删', TM.removeTree({ trees: [trees3[0]], activeId: 'a' }, 'a').error.indexOf('至少') !== -1);
ok('removeTree 删当前生效树被拒并提示先另选', TM.removeTree({ trees: trees3, activeId: 'a' }, 'a').error.indexOf('先设为') !== -1);
const rmB = TM.removeTree({ trees: trees3, activeId: 'a' }, 'b');
ok('removeTree 删非生效树保留 activeId', rmB.ok && rmB.trees.length === 2 && rmB.activeId === 'a');
const badStates = [
  [{ trees: [], activeId: '' }, '至少'],
  [{ trees: [trees3[0], trees3[1], trees3[2], { id: 'd', name: 'Delta', dirs: ['d'] }], activeId: 'a' }, '最多'],
  [{ trees: [trees3[0], { id: 'b', name: 'alpha', dirs: ['b'] }], activeId: 'a' }, '重复'],
  [{ trees: [trees3[0], { id: 'b', name: 'Beta', dirs: ['a'] }], activeId: 'a' }, '结构完全相同'],
  [{ trees: [trees3[0], { id: 'b', name: 'Beta', dirs: [] }], activeId: 'a' }, '至少'],
  [{ trees: [trees3[0]], activeId: 'nope' }, '生效'],
  [{ trees: [{ id: 'a', name: 'Alpha', dirs: ['../x'] }], activeId: 'a' }, '非法目录'],
];
ok(
  'validateState 各类非法草稿全部拦截',
  badStates.every((c) => {
    const r = TM.validateState(c[0]);
    return r.ok === false && r.error.indexOf(c[1]) !== -1;
  })
);
eq('validateState 合法三树通过', TM.validateState({ trees: trees3, activeId: 'b' }), { ok: true, error: '' });

section('8 渲染层目录编辑与上传合并');
const ad1 = TM.addSubdir(['a'], 'a', 'b');
eq('addSubdir 在子目录下新增并补父目录', [ad1.ok, ad1.path, ad1.dirs], [true, 'a/b', ['a', 'a/b']]);
ok('addSubdir 根目录新增', JSON.stringify(TM.addSubdir([], '', 'Root').dirs) === JSON.stringify(['Root']));
ok('addSubdir 重复目录（大小写不敏感）被拒', TM.addSubdir(['a', 'a/b'], 'a', 'B').error.indexOf('已存在') !== -1);
ok('addSubdir 父目录不存在被拒', TM.addSubdir(['a'], 'x', 'b').ok === false);
ok('addSubdir 空名/斜杠/非法字符/保留名被拒', [
  ['a', '', '  '],
  ['a', 'a', 'b/c'],
  ['a', 'a', 'b:c'],
  ['a', 'a', 'b.'],
  ['a', 'a', 'CON'],
].every((c) => TM.addSubdir(c[0], c[1], c[2]).ok === false));
const deepDirs = T.normDirs([depth12]);
ok('addSubdir 超过 12 层被拒', TM.addSubdir(deepDirs, depth12, 'x').error.indexOf('12') !== -1);
const rd1 = TM.renameDir(['a', 'a/b', 'a/b/c', 'x'], 'a/b', 'z');
eq('renameDir 子孙前缀自动联动', rd1.dirs, ['a', 'a/z', 'a/z/c', 'x']);
ok('renameDir 与同级现有目录重名被拒', TM.renameDir(['a', 'a/b', 'a/c'], 'a/b', 'c').error.indexOf('同名') !== -1);
ok('renameDir 重命名后与外部子树冲突被拒', TM.renameDir(['a', 'a/b', 'c', 'c/b'], 'a', 'c').ok === false);
ok('renameDir 非法目录名被拒', TM.renameDir(['a', 'a/b'], 'a/b', 'x/y').ok === false);
eq('renameDir 仅大小写改名保留新写法', TM.renameDir(['A', 'A/B'], 'A/B', 'b').dirs, ['A', 'A/b']);
const rmD = TM.removeDir(['a', 'a/b', 'a/b/c', 'x'], 'a/b');
eq('removeDir 连带子树删除', [rmD.ok, rmD.dirs, rmD.removed], [true, ['a', 'x'], 2]);
ok('removeDir 删除唯一目录被拒', TM.removeDir(['a'], 'a').error.indexOf('至少') !== -1);
ok('removeDir 不存在被拒', TM.removeDir(['a'], 'x').ok === false);
const oneTree = [{ id: 't0', name: 'Old', dirs: ['a'] }];
const uploadRes = TM.mergeUploadedTree(oneTree, { ok: true, name: 'Mine', dirs: ['x/y', 'x/z'] }, { uid: addUid });
ok('mergeUploadedTree 新增并规范化 dirs', uploadRes.ok && uploadRes.tree.id === 'tree_9' && JSON.stringify(uploadRes.tree.dirs) === JSON.stringify(['x', 'x/y', 'x/z']));
ok('mergeUploadedTree 第 4 棵被拒', TM.mergeUploadedTree(trees3, { ok: true, name: 'D', dirs: ['d'] }, {}).error.indexOf('3') !== -1);
const dupTree = [{ id: 't0', name: 'Old', dirs: ['a', 'a/b'] }];
ok('mergeUploadedTree 结构重复被拒（顺序/大小写不同）', TM.mergeUploadedTree(dupTree, { ok: true, name: 'Dup', dirs: ['A/B', 'A'] }, { uid: addUid }).error.indexOf('结构完全相同') !== -1);
ok('mergeUploadedTree 中文树名被拒', TM.mergeUploadedTree(oneTree, { ok: true, name: '中文树', dirs: ['q'] }, {}).error.indexOf('名称不合法') !== -1);
const mineTree = [{ id: 't0', name: 'Mine', dirs: ['a'] }];
ok('mergeUploadedTree 重名被拒', TM.mergeUploadedTree(mineTree, { ok: true, name: 'MINE', dirs: ['q'] }, {}).error.indexOf('同名') !== -1);
ok('mergeUploadedTree 取消上传返回 canceled', TM.mergeUploadedTree(oneTree, { ok: false, canceled: true }, {}).canceled === true);
ok('mergeUploadedTree 空目录被拒', TM.mergeUploadedTree(oneTree, { ok: true, name: 'Empty', dirs: [] }, {}).ok === false);
ok('mergeUploadedTree 上游失败原样拒绝', TM.mergeUploadedTree(oneTree, { ok: false, error: 'empty-tree' }, {}).error === 'empty-tree');

section('9 大小写口径统一：仅改目录大小写后预设仍有效 / 上传建议树名');
const NP = require(path.join(ROOT, 'src', 'modules', 'settings', 'preset-model.js'));
const SF = require(path.join(ROOT, 'src', 'modules', 'settings', 'settings-file.js'));
const presetCase = {
  sections: [{ name: '设计', dateFolder: false, tags: [
    { name: '设计2D', index: 'design_2d', path: '2_WIP/01_2D' },
    { name: '需求资料', index: 'req_docs', path: '1_INCOMING_DATA' },
  ] }],
};
const renamedCase = TM.renameDir(T.defaultTreeSeed().dirs, '2_WIP', '2_wip');
ok(
  'renameDir 仅改目录大小写成功（子树前缀跟随）',
  renamedCase.ok === true && renamedCase.dirs.indexOf('2_wip') !== -1 && renamedCase.dirs.indexOf('2_WIP') === -1 && renamedCase.dirs.indexOf('2_wip/01_2D') !== -1,
  renamedCase.error
);
const caseCheck = NP.validatePreset(presetCase, renamedCase.dirs);
ok('仅改目录大小写后原预设标签仍通过校验', caseCheck.ok === true, caseCheck.errors);
ok('仅改大小写后 missingPresetTags 不误报缺路径', SF.missingPresetTags(presetCase, renamedCase.dirs).length === 0);
ok('预设路径反斜杠/混合大小写与模板目录视为同一目录', NP.validatePreset({ sections: [{ name: '设计', dateFolder: false, tags: [{ name: '设计2D', index: 'design_2d', path: '2_wip\\01_2d' }] }] }, renamedCase.dirs).ok === true);
eq('normalizePreset 不因大小写差异丢标签', NP.normalizePreset(presetCase, renamedCase.dirs).sections[0].tags.length, 2);
ok('pathKey 统一小写正斜杠', NP.pathKey('2_WIP\\01_2D/') === NP.pathKey('2_wip/01_2d'));
eq('suggestTreeName：合法名原样', TM.suggestTreeName('Mine'), 'Mine');
eq('suggestTreeName：中文/空格/符号取字母数字', [TM.suggestTreeName('My Folder 2D'), TM.suggestTreeName('设计-Default')], ['MyFolder2D', 'Default']);
eq('suggestTreeName：数字开头补 Tree', TM.suggestTreeName('2024设计'), 'Tree2024');
eq('suggestTreeName：纯中文无法生成返回空', TM.suggestTreeName('中文目录'), '');
eq('suggestTreeName：超长截到 20 字', TM.suggestTreeName('A' + 'b'.repeat(30)).length, 20);
ok('suggestTreeName 结果始终满足树名规则或为空', ['Mine', '中文', '2x', 'a b', 'A'.repeat(30), '', null].every((n) => { const s = TM.suggestTreeName(n); return s === '' || TM.normalizeTreeName(s) === s; }));

console.log('');
if (fail) {
  console.log('失败 ' + fail + ' 项，通过 ' + pass + ' 项');
  process.exit(1);
}
console.log('全部通过：' + pass + ' 项');
