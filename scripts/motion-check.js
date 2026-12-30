'use strict';

/**
 * 动效纯逻辑检查（Node 直接运行，不依赖 Electron）
 * 运行：node scripts/motion-check.js
 */
const path = require('node:path');
const ROOT = path.resolve(__dirname, '..');
const M = require(path.join(ROOT, 'src', 'core', 'motion-model.js'));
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
function eq(name, a, b) {
  ok(name, JSON.stringify(a) === JSON.stringify(b), { actual: a, expected: b });
}

console.log('[1 档位与规范化]');
eq('默认档位 normal', M.DEFAULT, 'normal');
eq('四个档位 id 顺序', M.IDS, ['off', 'slow', 'normal', 'fast']);
eq('空值/未知值回落 normal', [M.normalize(''), M.normalize('warp'), M.normalize(null)], ['normal', 'normal', 'normal']);
eq('大写与空白统一', [M.normalize(' FAST '), M.normalize('Slow')], ['fast', 'slow']);
eq('速度倍数：关闭 0 / 舒缓 0.75 / 标准 1 / 轻快 1.35', M.LEVELS.map((l) => l.speed), [0, 0.75, 1, 1.35]);
eq('中文标签', M.LEVELS.map((l) => M.labelOf(l.id)), ['关闭', '舒缓 0.75×', '标准 1×', '轻快 1.35×']);

console.log('[2 时长换算：数字越大越快]');
eq('标准 1×：280ms 基准保持 280ms', M.durationFor(280, 'normal'), 280);
eq('舒缓 0.75×：更慢（280 ÷ 0.75 ≈ 373ms）', M.durationFor(280, 'slow'), 373);
eq('轻快 1.35×：更快（280 ÷ 1.35 ≈ 207ms）', M.durationFor(280, 'fast'), 207);
ok('方向正确：舒缓时长 > 标准 > 轻快 > 关闭', M.durationFor(280, 'slow') > M.durationFor(280, 'normal') && M.durationFor(280, 'normal') > M.durationFor(280, 'fast') && M.durationFor(280, 'off') === 0);
eq('关闭档一律 0ms', [M.durationFor(190, 'off'), M.durationFor(150, 'off')], [0, 0]);
eq('退场基准 190ms 换算', [M.durationFor(190, 'slow'), M.durationFor(190, 'normal'), M.durationFor(190, 'fast')], [253, 190, 141]);

console.log('[3 错峰延迟]');
eq('标准：30ms × 第 2 块 = 60ms', M.staggerFor(30, 2, 'normal'), 60);
eq('舒缓更慢：30 ÷ 0.75 × 2 = 80ms', M.staggerFor(30, 2, 'slow'), 80);
eq('轻快更快：30 ÷ 1.35 × 2 ≈ 44ms', M.staggerFor(30, 2, 'fast'), 44);
eq('超过第 5 块按第 5 块封顶', M.staggerFor(30, 12, 'normal'), 150);
eq('关闭档无延迟', M.staggerFor(30, 3, 'off'), 0);
eq('负索引按 0', M.staggerFor(30, -2, 'normal'), 0);

console.log('[4 设置模型一致性]');
eq('设置模型默认 normal', S.DEFAULT_MOTION, 'normal');
eq('设置模型档位与动效模型一致', S.MOTION_LEVELS.map((l) => l.id), M.IDS);
eq('设置模型规范化与动效模型一致', [S.normalizeMotion(''), S.normalizeMotion('FAST'), S.normalizeMotion('slow')], ['normal', 'fast', 'slow']);
eq('设置模型中文标签', [S.motionLabel('off'), S.motionLabel('slow'), S.motionLabel('normal'), S.motionLabel('fast')], ['关闭', '舒缓 0.75×', '标准 1×', '轻快 1.35×']);

console.log('\n通过 ' + pass + ' 项' + (fail ? '，失败 ' + fail + ' 项' : '（全部通过）'));
process.exit(fail ? 1 : 0);
