'use strict';

/**
 * 项目管理 · 项目索引 md 用例（纯 Node，只写 os.tmpdir() 下的临时目录）
 * ---------------------------------------------------------------
 * 运行：node scripts/project-index-check.js
 * 覆盖：序列化/解析往返、噪声行容忍、缺属性丢弃、三种合并、真写盘读回、
 *       .work 自动创建、二次写不残留 tmp、非法 rootPath 拒绝、清洗上限。
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const PI = require(path.join(ROOT, 'lib', 'project-index.js'));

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

const SAMPLE = [
  {
    name: '零件管理',
    dateFolder: false,
    tags: [
      { name: '前保险杠 2D 图', index: 'front_bumper_2d', path: 'D:\\项目\\A1234\\2_WIP\\01_2D' },
      { name: '支架', index: 'bracket', path: 'D:\\项目\\A 1234\\2_WIP\\02_3D' },
    ],
  },
  { name: '环境件管理', dateFolder: true, tags: [] },
  {
    name: '交付物管理',
    dateFolder: false,
    tags: [{ name: '总成', index: 'assembly', path: 'D:\\项目\\A1234\\3_DELIVERY' }],
  },
];

function listTmpFiles(dir) {
  try {
    return fs.readdirSync(dir).filter((n) => /\.tmp$/i.test(n));
  } catch (_) {
    return [];
  }
}

function main() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-project-index-'));
  try {
    // ---------- 序列化 / 解析往返 ----------
    section('1 序列化 / 解析往返');
    const text = PI.serializeIndex(SAMPLE);
    ok('首行是第一个版块名', text.indexOf('# 零件管理\n') === 0, text);
    ok('日期分类写成「是/否」', text.indexOf('- 日期分类：否') !== -1 && text.indexOf('- 日期分类：是') !== -1);
    ok('标签写成二级标题 + 索引 + 路径', /## 前保险杠 2D 图\n- 索引：front_bumper_2d\n- 路径：D:\\项目\\A1234\\2_WIP\\01_2D/.test(text));
    ok('版块之间有空行', text.indexOf('- 日期分类：否\n\n## 前保险杠') !== -1);

    const parsed = PI.parseIndex(text);
    eq('往返后结构一致（含中文 / 空格路径 / 空版块 / 多版块）', parsed, SAMPLE);
    eq('空数组序列化为空串', PI.serializeIndex([]), '');
    eq('空串解析为空数组', PI.parseIndex(''), []);
    eq('null 解析为空数组', PI.parseIndex(null), []);

    // ---------- 噪声行与缺属性 ----------
    section('2 噪声行容忍 / 缺属性丢弃');
    const noisy = [
      '',
      '  # 版块A  ',
      '- 日期分类：是 ',
      '',
      '一行没人认得的正文',
      '## 完整标签',
      '- 索引：idx_a',
      '- 路径：D:\\a\\b',
      '- 备注：忽略我',
      '## 缺路径',
      '- 索引：idx_b',
      '## 缺索引',
      '- 路径：D:\\c',
      '## 多一个属性',
      '- 索引：idx_c',
      '- 路径：D:\\d\\e',
      '- 备注：仍然忽略',
      '',
    ].join('\n');
    const noisyParsed = PI.parseIndex(noisy);
    eq('只保留一个版块', noisyParsed.length, 1, noisyParsed);
    eq('版块名去首尾空格', noisyParsed[0].name, '版块A');
    eq('日期分类：是 → true', noisyParsed[0].dateFolder, true);
    eq('缺索引 / 缺路径的标签被丢弃', noisyParsed[0].tags.map((t) => t.index), ['idx_a', 'idx_c'], noisyParsed[0].tags);

    const colon = PI.parseIndex('# B\n- 日期分类: 否\n## T\n- 索引: t1\n- 路径: D:/x\n');
    eq('英文冒号也认，其余值当 false', [colon[0].dateFolder, colon[0].tags.length], [false, 1]);
    eq('无日期分类行默认 false', PI.parseIndex('# C\n## T\n- 索引：t\n- 路径：D:/y\n')[0].dateFolder, false);
    eq('二级标题出现在版块之前时丢弃', PI.parseIndex('## 孤儿\n- 索引：x\n- 路径：D:/z\n# S\n')[0].tags, []);

    // ---------- 合并 ----------
    section('3 mergeIndex');
    const oldA = { name: 'A', dateFolder: false, tags: [{ name: 'a1', index: 'a1', path: 'D:/a1' }] };
    const oldB = { name: 'B', dateFolder: true, tags: [{ name: 'b1', index: 'b1', path: 'D:/b1' }] };
    const newA = { name: 'A', dateFolder: false, tags: [{ name: 'a2', index: 'a2', path: 'D:/a2' }] };
    const newC = { name: 'C', dateFolder: false, tags: [] };

    const merged1 = PI.mergeIndex([oldA, oldB], [newA, newC]);
    eq('同名覆盖：A 用新标签', merged1[0], newA);
    eq('保留孤儿：旧 B 原样留在后面', merged1.map((s) => s.name), ['A', 'C', 'B']);
    eq('孤儿标签不丢', merged1[2].tags, oldB.tags);

    const merged2 = PI.mergeIndex([oldA, oldB], [newA], ['B']);
    eq('dropNames 清掉旧名节点', merged2.map((s) => s.name), ['A']);

    const merged3 = PI.mergeIndex([oldA], [newA], ['B']);
    eq('dropNames 不影响仍存在的版块', merged3.length, 1);

    // 版块名撞上 Object 原型链上的键：普通对象当 seen / drops 会把留档节点吞掉
    const protoOld = { name: 'constructor', dateFolder: false, tags: [{ name: 'p1', index: 'p1', path: 'D:/p1' }] };
    const protoNew = { name: '__proto__', dateFolder: true, tags: [] };
    const plain = { name: '普通版块', dateFolder: false, tags: [] };
    const protoMerged = PI.mergeIndex([protoOld, plain], [protoNew, plain]);
    eq(
      'constructor / __proto__ 版块既不被吞也不改名',
      protoMerged.map((s) => s.name),
      ['__proto__', '普通版块', 'constructor']
    );
    eq('数量正确（2 新 + 1 留档）', protoMerged.length, 3, protoMerged);
    ok('constructor 留档的标签没丢', protoMerged[2].tags.length === 1 && protoMerged[2].tags[0].index === 'p1', protoMerged[2]);
    eq('dropNames 里的 constructor 能正常清掉', PI.mergeIndex([protoOld], [plain], ['constructor']).map((s) => s.name), [
      '普通版块',
    ]);
    ok('不污染 Object 原型与普通对象', Object.keys({}).length === 0 && typeof {}.p1 === 'undefined');

    // ---------- 真写盘 ----------
    section('4 writeIndex / readIndex 真写盘');
    const before = PI.readIndex(path.join(tmp, 'no-such-project'));
    eq('不存在的目录 → exists:false（不算错误）', { ok: before.ok, exists: before.exists, sections: before.sections }, {
      ok: true,
      exists: false,
      sections: [],
    });

    const root = path.join(tmp, '项目 一号');
    fs.mkdirSync(root, { recursive: true });
    const w1 = PI.writeIndex(root, SAMPLE);
    ok('首次写入 ok', w1.ok === true, w1);
    eq('版块数 = 3、无保留项', [w1.sectionCount, w1.keptCount], [3, 0]);
    eq('文件落在 <root>/.work/项目索引.md', w1.path, path.join(root, '.work', '项目索引.md'));
    ok('.work 自动创建且文件存在', fs.existsSync(path.join(root, '.work', '项目索引.md')));
    eq('写入后没有残留 tmp', listTmpFiles(path.join(root, '.work')), []);

    const r1 = PI.readIndex(root);
    eq('readIndex 读回同样的结构', r1.sections, SAMPLE);
    eq('readIndex 报告 exists:true', [r1.ok, r1.exists], [true, true]);

    // 第二次写：删掉 B 版块（不传 dropNames）→ 索引里留档
    const next = [SAMPLE[0], SAMPLE[2]];
    const w2 = PI.writeIndex(root, next);
    eq('二次写：版块数 3（留档 1 个）', [w2.sectionCount, w2.keptCount], [3, 1]);
    eq('二次写不残留 tmp', listTmpFiles(path.join(root, '.work')), []);
    const r2 = PI.readIndex(root);
    eq('留档的环境件仍在文件里', r2.sections.map((s) => s.name), ['零件管理', '交付物管理', '环境件管理']);

    // 改名：dropNames 清旧名
    const renamed = [{ name: '零件资料', dateFolder: false, tags: SAMPLE[0].tags }];
    const w3 = PI.writeIndex(root, renamed, { dropNames: ['零件管理'] });
    eq('dropNames 清掉旧名，其余节点保留', w3.sectionCount, 3);
    eq('旧名不再出现', PI.readIndex(root).sections.map((s) => s.name), ['零件资料', '交付物管理', '环境件管理']);

    // ---------- 非法入参 ----------
    section('5 非法 rootPath / 清洗上限');
    for (const bad of ['', '   ', null, undefined, 42, 'relative/dir']) {
      const r = PI.writeIndex(bad, SAMPLE);
      ok('writeIndex(' + JSON.stringify(bad) + ') 被拒', r && r.ok === false && r.error === 'invalid-path', r);
    }
    const ghost = PI.writeIndex(path.join(tmp, 'ghost-root'), SAMPLE);
    eq('根目录不存在 → dir-missing（不替调用方造目录）', { ok: ghost.ok, error: ghost.error }, {
      ok: false,
      error: 'dir-missing',
    });
    ok('根目录确实没被创建', !fs.existsSync(path.join(tmp, 'ghost-root')));
    eq('readIndex 空路径 → invalid-path', PI.readIndex('').error, 'invalid-path');

    const longName = '标'.repeat(100);
    const longPath = 'D:\\' + 'x'.repeat(1100);
    const cleaned = PI.parseIndex(
      PI.serializeIndex([
        {
          name: longName,
          tags: [
            { name: 'a', index: 'a', path: 'D:/ok' },
            { name: 'b', index: 'b', path: longPath },
            { name: '   ', index: 'c', path: 'D:/c' },
            { name: '', index: '', path: '' },
          ],
        },
      ])
    );
    eq('版块名截断到 80 字', cleaned[0].name.length, 80);
    eq('超长路径 / 空名标签被丢弃', cleaned[0].tags.map((t) => t.index), ['a']);

    // ---------- 0 版块：空合并跳过，不建 .work / 空文件 ----------
    section('7 空结果跳过与旧索引留档');
    const rootZero = path.join(tmp, '零版块项目');
    fs.mkdirSync(rootZero, { recursive: true });
    const wz = PI.writeIndex(rootZero, []);
    eq('空版块 + 索引不存在 → ok 且 skipped（不报错）', [wz.ok, wz.skipped, wz.sectionCount, wz.keptCount], [true, true, 0, 0]);
    eq('返回路径仍指向 .work/项目索引.md', wz.path, path.join(rootZero, '.work', '项目索引.md'));
    ok('不创建 .work 目录、不写空文件', !fs.existsSync(path.join(rootZero, '.work')));
    eq('空版块 + 索引不存在（无 .work）readIndex 仍是 exists:false', [PI.readIndex(rootZero).ok, PI.readIndex(rootZero).exists], [true, false]);

    const wz2 = PI.writeIndex(rootZero, [{ name: '空标签版块', dateFolder: false, tags: [] }]);
    ok('非空结果照常写盘（未被跳过逻辑误伤）', wz2.ok === true && !wz2.skipped && fs.existsSync(wz2.path), wz2);
    const onlyFile = path.join(rootZero, '.work', '项目索引.md');
    const wEmptyExisting = PI.writeIndex(rootZero, [], { dropNames: ['空标签版块'] });
    eq('旧索引存在时即使合并结果为空仍留档写入（ok，不跳过）', [wEmptyExisting.ok, wEmptyExisting.skipped === true, wEmptyExisting.sectionCount], [true, false, 0]);
    ok('旧索引文件仍在（被写为空内容，而不是删除或跳过）', fs.existsSync(onlyFile));
    eq('读回为空数组', PI.readIndex(rootZero).sections, []);

    // ---------- 空版块边界 ----------
    section('6 空版块与空标签');
    const rootEmpty = path.join(tmp, '空项目');
    fs.mkdirSync(rootEmpty, { recursive: true });
    const we = PI.writeIndex(rootEmpty, [{ name: '只有一个版块', dateFolder: false, tags: [] }]);
    ok('空标签版块也能写', we.ok === true, we);
    eq('读回空标签数组', PI.readIndex(rootEmpty).sections, [
      { name: '只有一个版块', dateFolder: false, tags: [] },
    ]);
    eq('没有标签时只有两行', PI.serializeIndex([{ name: 'X', dateFolder: true, tags: [] }]), '# X\n- 日期分类：是\n');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

main();
console.log('');
if (fail) {
  console.log('失败 ' + fail + ' 项，通过 ' + pass + ' 项');
  process.exit(1);
}
console.log('全部通过：' + pass + ' 项');
