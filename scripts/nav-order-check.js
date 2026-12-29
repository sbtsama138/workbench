'use strict';

/**
 * 左侧功能导航栏排序 · 纯逻辑用例（不碰磁盘、不碰 DOM）
 * ---------------------------------------------------------------
 * 运行：node scripts/nav-order-check.js
 * 覆盖：默认 6 个入口顺序（首页/项目管理/日历/资料库/记忆宫殿/设置）、缺省顺序、未知/重复项过滤、
 *       新增模块补尾、旧 5 个入口的自定义顺序仍可补入新模块、上移/下移、恢复默认、幂等、边界不越界。
 */

const path = require('node:path');

const NO = require(path.join(path.resolve(__dirname, '..'), 'src', 'core', 'nav-order.js'));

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

const DEF = ['home', 'project', 'calendar', 'library', 'knowledge', 'settings'];

console.log('[1 缺省与容错]');
eq('未保存任何顺序 → 模块注册顺序', NO.arrange(DEF, undefined), DEF);
eq('saved 为 null → 默认', NO.arrange(DEF, null), DEF);
eq('saved 为对象 → 默认', NO.arrange(DEF, {}), DEF);
eq('saved 为空数组 → 默认', NO.arrange(DEF, []), DEF);
eq('保存顺序原样生效', NO.arrange(DEF, ['settings', 'calendar', 'home', 'project', 'knowledge', 'library']), ['settings', 'calendar', 'home', 'project', 'knowledge', 'library']);
eq('旧版 5 个入口的自定义顺序仍生效，新模块「资料库」补在末尾', NO.arrange(DEF, ['settings', 'calendar', 'home', 'project', 'knowledge']), ['settings', 'calendar', 'home', 'project', 'knowledge', 'library']);
eq('未知 id 被过滤', NO.arrange(DEF, ['ghost', 'settings', 'home']), ['settings', 'home', 'project', 'calendar', 'library', 'knowledge']);
eq('重复 id 只留第一次', NO.arrange(DEF, ['calendar', 'home', 'calendar', 'home']), ['calendar', 'home', 'project', 'library', 'knowledge', 'settings']);
eq('非字符串项被忽略', NO.arrange(DEF, [1, null, 'calendar', {}]), ['calendar', 'home', 'project', 'library', 'knowledge', 'settings']);
eq('以后新增的模块按注册顺序补在末尾', NO.arrange(['home', 'project', 'calendar', 'library', 'knowledge', 'settings', 'newmod'], ['settings', 'home']), ['settings', 'home', 'project', 'calendar', 'library', 'knowledge', 'newmod']);
ok('不修改入参数组', (() => {
  const saved = ['settings', 'home'];
  NO.arrange(DEF, saved);
  return JSON.stringify(saved) === JSON.stringify(['settings', 'home']);
})());
eq('默认顺序入参有重复也只出现一次', NO.arrange(['home', 'home', 'project'], ['project']), ['project', 'home']);

console.log('[2 上移 / 下移 / move]');
const base = ['home', 'project', 'calendar', 'library', 'knowledge', 'settings'];
eq('move 前移', NO.move(base, 2, 0), ['calendar', 'home', 'project', 'library', 'knowledge', 'settings']);
eq('move 后移', NO.move(base, 0, 3), ['project', 'calendar', 'library', 'home', 'knowledge', 'settings']);
eq('move 原位不变', NO.move(base, 2, 2), base);
eq('move 越界返回原样', [NO.move(base, -1, 2), NO.move(base, 6, 1), NO.move(base, 1, 9)], [base, base, base]);
ok('move 不改原数组', (() => {
  const src = base.slice();
  NO.move(src, 0, 4);
  return JSON.stringify(src) === JSON.stringify(base);
})());
eq('moveUp 中间项上移一位', NO.moveUp(base, 'calendar'), ['home', 'calendar', 'project', 'library', 'knowledge', 'settings']);
eq('moveUp 首项不变', NO.moveUp(base, 'home'), base);
eq('moveUp 不存在的 id 不变', NO.moveUp(base, 'ghost'), base);
eq('moveDown 中间项下移一位', NO.moveDown(base, 'project'), ['home', 'calendar', 'project', 'library', 'knowledge', 'settings']);
eq('moveDown 末项不变', NO.moveDown(base, 'settings'), base);
eq('moveDown 不存在的 id 不变', NO.moveDown(base, 'ghost'), base);

console.log('[3 恢复默认与幂等]');
eq('reset 返回注册顺序', NO.reset(DEF), DEF);
eq('reset 返回新数组（改结果不影响默认）', (() => {
  const r = NO.reset(DEF);
  r.push('x');
  return DEF.length === 6 && r.length === 7;
})(), true);
eq('相同顺序判定为真', NO.sameOrder(base, base.slice()), true);
eq('不同顺序判定为假', NO.sameOrder(base, NO.move(base, 0, 1)), false);
eq('长度不同判定为假', NO.sameOrder(base, base.slice(0, 4)), false);
eq('非数组判定为假', [NO.sameOrder(null, base), NO.sameOrder(base, 'x')], [false, false]);
const twice = NO.arrange(DEF, NO.arrange(DEF, ['settings', 'home', 'project', 'calendar', 'knowledge', 'settings']));
eq('arrange 幂等：再整理一次顺序不变', twice, ['settings', 'home', 'project', 'calendar', 'knowledge', 'library']);

console.log('');
if (fail) {
  console.log('失败 ' + fail + ' 项，通过 ' + pass + ' 项');
  process.exit(1);
}
console.log('全部通过：' + pass + ' 项');
