'use strict';
/**
 * 甘特横向无级缩放纯逻辑检查（不启动 Electron）
 * 运行：node scripts/lifecycle-zoom-check.js
 */
const Z = require('../src/modules/home/lifecycle-zoom.js');
let failed = 0;
function ok(name, cond, detail) {
  if (!cond) failed++;
  console.log((cond ? '  ok  ' : '  FAIL ') + name + (cond ? '' : '  → ' + JSON.stringify(detail)));
}
function near(a, b, eps) { return Math.abs(a - b) <= (eps || 1e-6); }

ok('最小档 = 1×：小于 1 / 非数字回落到 1，最大 4×', Z.clampFactor(0.5) === 1 && Z.clampFactor(0) === 1 && Z.clampFactor(NaN) === 1 && Z.clampFactor(9) === 4 && Z.clampFactor(2.345) === 2.345, [Z.clampFactor(0.5), Z.clampFactor(9)]);
ok('默认档向下滚（缩小）无效：nextFactor(1, +120) 仍为 1', Z.nextFactor(1, 120) === 1, Z.nextFactor(1, 120));
const up1 = Z.nextFactor(1, -100);
ok('默认档向上滚连续放大：1× → 约 1.16×（非固定档位）', up1 > 1.1 && up1 < 1.25, up1);
const up2 = Z.nextFactor(up1, -37);
ok('小增量滚轮也连续变化（轨迹板平滑）：两次结果不同且递增', up2 > up1 && up2 - up1 < 0.1, { up1, up2 });
ok('放大到上限 4× 后继续向上滚保持 4×', Z.nextFactor(4, -500) === 4 && Z.nextFactor(3.99, -1000) === 4, Z.nextFactor(4, -500));
ok('百分比与标签：1→100%、1.5→150%、3.996→400%', Z.label(1) === '100%' && Z.label(1.5) === '150%' && Z.percent(3.996) === 400, [Z.label(1), Z.label(1.5), Z.percent(3.996)]);
ok('锚点换算：鼠标在时间轴第 10 天处（含冻结列与横向滚动偏移）',
  near(Z.anchorDayIndex({ cursorX: 700, scrollRectLeft: 200, scrollLeft: 300, labelW: 252, dayW: 16, totalDays: 100 }), (700 - 200 + 300 - 252) / 16),
  Z.anchorDayIndex({ cursorX: 700, scrollRectLeft: 200, scrollLeft: 300, labelW: 252, dayW: 16, totalDays: 100 }));
ok('锚点在冻结名称列左侧时夹到 0，超过总天数夹到 totalDays',
  Z.anchorDayIndex({ cursorX: 220, scrollRectLeft: 200, scrollLeft: 0, labelW: 252, dayW: 16, totalDays: 50 }) === 0 &&
    Z.anchorDayIndex({ cursorX: 5000, scrollRectLeft: 200, scrollLeft: 0, labelW: 252, dayW: 16, totalDays: 50 }) === 50,
  'clamp');
ok('缩放后 scrollLeft 让锚点仍停在鼠标位置，并夹在 [0, maxScroll]',
  near(Z.scrollLeftForAnchor({ dayIndex: 10, newDayW: 24, labelW: 252, cursorOffset: 200, maxScroll: 9999 }), 252 + 240 - 200) &&
    Z.scrollLeftForAnchor({ dayIndex: 0, newDayW: 24, labelW: 252, cursorOffset: 900, maxScroll: 9999 }) === 0 &&
    Z.scrollLeftForAnchor({ dayIndex: 100, newDayW: 24, labelW: 252, cursorOffset: 100, maxScroll: 500 }) === 500,
  'scrollLeftForAnchor');

console.log('\n===== 甘特横向无级缩放纯逻辑 =====');
console.log(failed ? '失败 ' + failed + ' 项' : '全部通过：9 项');
process.exit(failed ? 1 : 0);
