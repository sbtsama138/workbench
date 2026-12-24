'use strict';

/**
 * 项目管理 · 项目索引导入用例（纯 Node，不碰磁盘、不开窗口）
 * ---------------------------------------------------------------
 * 运行：node scripts/project-index-import-check.js
 * 覆盖：版块名清洗与 10 字截断、导入映射（版块/标签/日期分类）、
 *       超长名截断与截断后撞名、非法索引名 / 缺 path 的标签丢弃、
 *       跨版块同 path+index 去重、空索引与读失败、同名旧版块检测。
 */

const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const II = require(path.join(ROOT, 'src', 'modules', 'project', 'index-import.js'));
const M = require(path.join(ROOT, 'src', 'modules', 'project', 'model.js'));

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

const P = 'D:\\项目\\A1234\\2_WIP\\01_2D';
const Q = 'D:\\项目\\A1234\\2_WIP\\02_3D';

// ---------------- 1 名称清洗 ----------------
section('1 版块名清洗');
eq('上限是 10 字', M.SECTION_NAME_MAX, 10);
eq('去首尾空白', II.cleanSectionName('  竞品资料  '), '竞品资料');
eq('超 10 字截断', II.cleanSectionName('一二三四五六七八九十十一'), '一二三四五六七八九十');
eq('空名 → 空串', II.cleanSectionName('   '), '');
eq('非字符串 → 空串', II.cleanSectionName(null), '');

// ---------------- 2 导入映射 ----------------
section('2 读索引结果 → 台账形状');
const full = {
  ok: true,
  exists: true,
  sections: [
    {
      name: '竞品资料',
      dateFolder: true,
      tags: [
        { name: '竞品 2D', index: 'comp_2d', path: P },
        { name: '竞品 3D', index: 'comp_3d', path: Q },
      ],
    },
    { name: '手工样件', dateFolder: false, tags: [] },
  ],
};
const plan = II.planImport(full);
eq('版块数 / 标签数', [plan.sectionCount, plan.tagCount], [2, 2]);
eq('日期分类透传', plan.sections[0].dateFolder, true);
eq('标签原样保留', plan.sections[0].tags[1], { name: '竞品 3D', index: 'comp_3d', path: Q });
eq('空标签版块也保留', plan.sections[1], { name: '手工样件', dateFolder: false, tags: [] });
ok('没有跳过项', plan.skippedSections === 0 && plan.skippedTags === 0, plan);

// ---------------- 3 清洗与跳过 ----------------
section('3 清洗、截断与去重');
const dirty = {
  ok: true,
  exists: true,
  sections: [
    {
      name: '一二三四五六七八九十多出来',
      dateFolder: false,
      tags: [
        { name: '合法', index: 'ok_1', path: P },
        { name: '非法索引名', index: '中文', path: P },
        { name: '缺路径', index: 'no_path', path: '  ' },
        { name: '', index: 'no_name', path: P },
        { name: '重复同目录同索引', index: 'ok_1', path: 'd:/项目/a1234/2_WIP/01_2D/' },
      ],
    },
    // 截断后与上一个版块撞名（前 10 字相同）
    { name: '一二三四五六七八九十另一个', dateFolder: true, tags: [] },
    { name: '   ', dateFolder: false, tags: [] },
  ],
};
const p2 = II.planImport(dirty);
eq('截断到 10 字', p2.sections.length === 1 ? p2.sections[0].name : '', '一二三四五六七八九十');
eq('只留 1 个合法标签', p2.sectionCount === 1 ? p2.sections[0].tags.length : -1, 1);
eq('跳过 1 个版块（截断后撞名；空名直接忽略不计）', p2.skippedSections, 1);
eq('跳过 4 个标签（非法索引名 / 缺路径 / 空名 / 重复）', p2.skippedTags, 4);
eq('记录 1 个超长名', p2.truncatedNames, 1);
ok('撞名版块只保留第一个', p2.sections.length === 1 && p2.sections[0].dateFolder === false, p2.sections);

// ---------------- 4 跨版块重复 tag ----------------
section('4 跨版块同 path+index 只收一条');
const cross = {
  ok: true,
  exists: true,
  sections: [
    { name: '甲', dateFolder: false, tags: [{ name: '共用', index: 'shared', path: P }] },
    { name: '乙', dateFolder: false, tags: [{ name: '共用', index: 'shared', path: P }] },
  ],
};
const p3 = II.planImport(cross);
eq('两个版块都在', p3.sectionCount, 2);
eq('标签只收一条', p3.tagCount, 1);
eq('第二个版块标签为空', p3.sections[1].tags, []);
eq('计入跳过', p3.skippedTags, 1);

// ---------------- 5 空 / 读失败 ----------------
section('5 空索引与读失败');
const emptyPlan = II.planImport({ ok: true, exists: true, sections: [] });
eq('空索引 → 0 版块', [emptyPlan.ok, emptyPlan.sectionCount], [true, 0]);
const failPlan = II.planImport({ ok: false, exists: false, sections: [] });
eq('读失败 → ok:false 的空计划', [failPlan.ok, failPlan.sections], [false, []]);
eq('null 输入不抛错', II.planImport(null).sectionCount, 0);

// ---------------- 6 同名旧版块检测 ----------------
section('6 同名旧版块检测');
const res = {
  ok: true,
  exists: true,
  sections: [{ name: '旧版块', dateFolder: true, tags: [{ name: 't', index: 'i', path: P }] }],
};
const node = II.findIndexNode(res, '旧版块', ['零件管理']);
eq('索引里有、当前项目没有 → 命中', node, {
  name: '旧版块',
  rawName: '旧版块',
  dateFolder: true,
  tags: [{ name: 't', index: 'i', path: P }],
});
eq('已属于当前项目 → 不算旧版块', II.findIndexNode(res, '旧版块', ['旧版块']), null);
eq('名字不匹配 → null', II.findIndexNode(res, '新版块', []), null);
eq('索引读失败 → null', II.findIndexNode({ ok: false, sections: res.sections }, '旧版块', []), null);
eq('空名 → null', II.findIndexNode(res, '   ', []), null);

// 索引 md 允许比台账更长的旧名：按 10 字口径两侧比对，否则同名版块永远警告不到
const longRes = { ok: true, exists: true, sections: [{ name: '一二三四五六七八九十多出来', dateFolder: false, tags: [] }] };
const longNode = II.findIndexNode(longRes, '一二三四五六七八九十', []);
eq('超长旧名按截断后命中', [longNode && longNode.name, longNode && longNode.rawName], ['一二三四五六七八九十', '一二三四五六七八九十多出来']);
eq('用户填原名也能命中（同样截断后比对）', II.findIndexNode(longRes, '一二三四五六七八九十别的', []).name, '一二三四五六七八九十');
eq('当前项目已有同名（截断后同）→ 不算旧版块', II.findIndexNode(longRes, '一二三四五六七八九十', ['一二三四五六七八九十']), null);

// ---------------- 7 恢复时按现有台账过滤 ----------------
section('7 usableTags 按现有台账过滤');
const existing = [{ name: '已有', index: 'ok_1', path: 'd:/项目/a1234/2_wip/01_2d' }];
eq(
  '同 path+index（大小写 / 斜杠不同）算重复',
  II.usableTags([{ name: '新名', index: 'ok_1', path: P }], existing),
  { list: [], skipped: 1 }
);
eq(
  '合法条目通过',
  II.usableTags([{ name: '别的', index: 'other', path: P }], []),
  { list: [{ name: '别的', index: 'other', path: P }], skipped: 0 }
);


// ---------------- 8 子版块导入 / 恢复 ----------------
section('8 子版块导入 / 恢复');
const subRes = {
  ok: true,
  exists: true,
  sections: [
    {
      name: '零件管理',
      dateFolder: false,
      subsections: ['前保', '  前保 ', '', '一二三四五六七八九十十一'],
      tags: [
        { name: '前保 2D', index: 'fb_2d', path: P, subsection: '前保' },
        { name: '超长子版块标签', index: 'long_sub', path: Q + '\\x', subsection: '一二三四五六七八九十十一' },
        { name: '未声明归属', index: 'implied', path: Q + '\\y', subsection: '临时组' },
        { name: '无归属', index: 'none', path: Q + '\\z' },
      ],
    },
  ],
};
const subPlan = II.planImport(subRes);
eq('子版块去重 / 截到 10 字 / 隐式补入保序', subPlan.sections[0].subsections, ['前保', '一二三四五六七八九十', '临时组']);
eq(
  '标签归属透传并指向截断后的名称',
  subPlan.sections[0].tags.map((t) => t.subsection || ''),
  ['前保', '一二三四五六七八九十', '临时组', '']
);
eq('无归属标签不出现 subsection 字段', 'subsection' in subPlan.sections[0].tags[3], false);
const subNode = II.findIndexNode(
  { ok: true, exists: true, sections: [Object.assign({}, subRes.sections[0], { name: '旧版块' })] },
  '旧版块',
  []
);
eq('findIndexNode 带出旧节点的子版块', subNode.subsections, subRes.sections[0].subsections);
eq('旧节点无子版块时不额外加字段', 'subsections' in node, false);
eq('usableTags 保留 subsection', II.usableTags([{ name: 'x', index: 'x', path: P, subsection: '组' }], []).list, [
  { name: 'x', index: 'x', path: P, subsection: '组' },
]);
console.log('');
if (fail) {
  console.log('失败 ' + fail + ' 项，通过 ' + pass + ' 项');
  process.exit(1);
}
console.log('全部通过：' + pass + ' 项');
