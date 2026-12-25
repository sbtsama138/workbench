'use strict';

/**
 * 设置模块 · 纯逻辑用例（不碰磁盘、不碰 DOM）
 * ---------------------------------------------------------------
 * 运行：node scripts/appearance-check.js
 * 覆盖：名称归一/截断、外观（方案 + 明暗）归一与旧 RGB 字段回落、明暗解析、显示名与摘要。
 */

const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const S = require(path.join(ROOT, 'src', 'modules', 'settings', 'model.js'));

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

console.log('[1 工作台名称]');
eq('空值 → 默认名', S.normalizeName(''), '工作台');
eq('全空白 → 默认名', S.normalizeName('   '), '工作台');
eq('undefined → 默认名', S.normalizeName(undefined), '工作台');
eq('去首尾空白', S.normalizeName('  我的台  '), '我的台');
eq('去掉换行与制表', S.normalizeName('工作\n台\t'), '工作台');
eq('超 20 字截断到 20', S.normalizeName('一二三四五六七八九十一二三四五六七八九十多出来'), '一二三四五六七八九十一二三四五六七八九十');
ok('20 字原样保留', S.normalizeName('一二三四五六七八九十一二三四五六七八九十') === '一二三四五六七八九十一二三四五六七八九十');
ok('超长判定为真', S.nameTooLong('一二三四五六七八九十一二三四五六七八九十多') === true);
ok('不超判定为假', S.nameTooLong('一二三') === false);

console.log('[2 外观归一（方案 + 明暗）]');
eq('默认外观 = A 浅色', S.DEFAULT_APPEARANCE, { scheme: 'a', mode: 'light' });
eq('空对象 → 默认', S.normalizeAppearance({}), S.DEFAULT_APPEARANCE);
eq('合法方案与明暗原样保留', S.normalizeAppearance({ scheme: 'c', mode: 'dark' }), { scheme: 'c', mode: 'dark' });
eq('跟随系统保留', S.normalizeAppearance({ scheme: 'd', mode: 'system' }), { scheme: 'd', mode: 'system' });
eq('大写统一小写', S.normalizeAppearance({ scheme: 'B', mode: 'DARK' }), { scheme: 'b', mode: 'dark' });
eq('非法方案回落 a', S.normalizeAppearance({ scheme: 'z', mode: 'dark' }).scheme, 'a');
eq('非法明暗回落 light', S.normalizeAppearance({ scheme: 'c', mode: 'auto' }).mode, 'light');
eq('缺一项只补那一项', S.normalizeAppearance({ scheme: 'd' }), { scheme: 'd', mode: 'light' });
eq('非对象输入 → 默认', S.normalizeAppearance(null), S.DEFAULT_APPEARANCE);
eq('旧 RGB 结构（sidebarBg/sidebarFg）回落 A 浅色', S.normalizeAppearance({ sidebarBg: '#141b27', sidebarFg: '#cdd5e0' }), S.DEFAULT_APPEARANCE);
eq('旧版 brand/bg/panel/text 被忽略', S.normalizeAppearance({ brand: '#ff0000', bg: '#000000', panel: '#111111', text: '#222222' }), S.DEFAULT_APPEARANCE);
eq('结果只含 scheme/mode 两个键', Object.keys(S.normalizeAppearance({ scheme: 'b', mode: 'dark', extra: 1 })), ['scheme', 'mode']);
ok('四套方案 id 齐全且不重复', S.SCHEME_IDS.length === 4 && new Set(S.SCHEME_IDS).size === 4 && S.SCHEMES.length === 4 && S.SCHEMES.every((x) => S.SCHEME_IDS.indexOf(x.id) !== -1));
ok('三种明暗 id 齐全', JSON.stringify(S.MODE_IDS) === JSON.stringify(['light', 'dark', 'system']) && S.MODES.length === 3);

console.log('[3 明暗解析]');
eq('light → light', S.resolveTheme('light', true), 'light');
eq('dark → dark', S.resolveTheme('dark', false), 'dark');
eq('system + 系统深色 → dark', S.resolveTheme('system', true), 'dark');
eq('system + 系统浅色 → light', S.resolveTheme('system', false), 'light');
eq('非法 mode 按浅色', S.resolveTheme('bad', true), 'light');

console.log('[4 显示名与摘要]');
eq('浅色方案名', S.schemeDisplayName('a', 'light'), '晨雾蓝灰');
eq('深色方案名', S.schemeDisplayName('a', 'dark'), '夜雾蓝灰');
eq('摘要：A 浅色', S.appearanceLabel({ scheme: 'a', mode: 'light' }), '晨雾蓝灰 · 浅色');
eq('摘要：C 深色用夜名', S.appearanceLabel({ scheme: 'c', mode: 'dark' }), '夜鼠尾草 · 深色');
eq('摘要：D 跟随系统', S.appearanceLabel({ scheme: 'd', mode: 'system' }), '藕荷 · 跟随系统');
eq('摘要容错非法值', S.appearanceLabel({ scheme: 'x', mode: 'y' }), '晨雾蓝灰 · 浅色');

console.log('');
if (fail) {
  console.log('失败 ' + fail + ' 项，通过 ' + pass + ' 项');
  process.exit(1);
}
console.log('全部通过：' + pass + ' 项');
