'use strict';

/**
 * 设置模块 · 纯逻辑用例（不碰磁盘、不碰 DOM）
 * ---------------------------------------------------------------
 * 运行：node scripts/appearance-check.js
 * 覆盖：名称归一/截断、四色归一与非法值回退、RGB 越界、对比度判定与推导色。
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

console.log('[2 导航栏配色归一]');
eq('空对象 → 全默认', S.normalizeAppearance({}), S.DEFAULT_APPEARANCE);
eq('缺一项只补那一项', S.normalizeAppearance({ sidebarBg: '#ffffff' }), {
  sidebarBg: '#ffffff',
  sidebarFg: S.DEFAULT_APPEARANCE.sidebarFg,
});
eq('非法值回退默认', S.normalizeAppearance({ sidebarBg: 'red' }).sidebarBg, S.DEFAULT_APPEARANCE.sidebarBg);
eq('大写统一成小写', S.normalizeAppearance({ sidebarFg: '#AABBCC' }).sidebarFg, '#aabbcc');
eq('非对象输入 → 全默认', S.normalizeAppearance(null), S.DEFAULT_APPEARANCE);
eq(
  '旧版本的 brand/bg/panel/text 被忽略',
  S.normalizeAppearance({ brand: '#ff0000', bg: '#000000', panel: '#111111', text: '#222222' }),
  S.DEFAULT_APPEARANCE
);

console.log('[3 RGB 换算]');
eq('rgbToHex 基本换算', S.rgbToHex(37, 99, 235), '#2563eb');
eq('越界向上夹到 255', S.rgbToHex(300, 99, 235), '#ff63eb');
eq('越界向下夹到 0', S.rgbToHex(-20, 99, 235), '#0063eb');
eq('小数四舍五入', S.rgbToHex(37.6, 99.2, 235.5), '#2663ec');
eq('非数字按 0', S.rgbToHex('x', 0, 0), '#000000');
eq('hexToRgb 往返一致', S.rgbToHex(S.hexToRgb('#2563eb').r, S.hexToRgb('#2563eb').g, S.hexToRgb('#2563eb').b), '#2563eb');

console.log('[4 对比度]');
ok('白底黑字远高于 4.5', S.contrastRatio('#000000', '#ffffff') > 20);
eq('同色对比度为 1', Math.round(S.contrastRatio('#ffffff', '#ffffff')), 1);
ok('默认侧栏文字/背景可读', S.isReadable(S.DEFAULT_APPEARANCE.sidebarFg, S.DEFAULT_APPEARANCE.sidebarBg) === true);
ok('白底白字判为不可读', S.isReadable('#ffffff', '#ffffff') === false);
ok('默认组合对比度 > 4.5', S.contrastRatio(S.DEFAULT_APPEARANCE.sidebarFg, S.DEFAULT_APPEARANCE.sidebarBg) > 4.5);
eq('对比度与顺序无关', S.contrastRatio('#000000', '#ffffff'), S.contrastRatio('#ffffff', '#000000'));

console.log('[5 推导色]');
eq('ratio=0 保持原色', S.blend('#123456', '#ffffff', 0), '#123456');
eq('ratio=1 完全变成目标', S.blend('#123456', '#ffffff', 1), '#ffffff');
eq('中间比例介于两者', S.blend('#000000', '#ffffff', 0.5), '#808080');
ok('darken 后比原色更暗（与黑的对比度更低）', S.contrastRatio(S.darken('#2563eb', 0.18), '#000000') < S.contrastRatio('#2563eb', '#000000'));
ok('深底配白字', S.contrastOn('#2563eb') === '#ffffff');
ok('浅底配深字', S.contrastOn('#f4f6f9') === '#1b2433');

console.log('[6 侧栏派生变量]');
const dark = S.deriveSidebar({ sidebarBg: '#141b27', sidebarFg: '#cdd5e0' });
eq('背景原样', dark.bg, '#141b27');
eq('主文字原样', dark.fg, '#cdd5e0');
ok('次级文字比主文字更接近背景', S.contrastRatio(dark.fg2, dark.bg) < S.contrastRatio(dark.fg, dark.bg));
eq('深色侧栏悬停加白', dark.hover, 'rgba(255, 255, 255, 0.06)');
eq('深色侧栏选中项用白字', dark.activeFg, '#ffffff');

const light = S.deriveSidebar({ sidebarBg: '#f7f9fc', sidebarFg: '#1f2937' });
eq('浅色侧栏悬停改加黑', light.hover, 'rgba(0, 0, 0, 0.06)');
eq('浅色侧栏选中项用深字', light.activeFg, '#1b2433');
ok('默认组合可读（≥4.5）', S.isReadable(dark.fg, dark.bg) === true);
ok('白底白字判为不可读', S.isReadable('#ffffff', '#ffffff') === false);

console.log('');
if (fail) {
  console.log('失败 ' + fail + ' 项，通过 ' + pass + ' 项');
  process.exit(1);
}
console.log('全部通过：' + pass + ' 项');
