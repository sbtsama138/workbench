'use strict';

/**
 * 首页增强纯逻辑用例（Node，临时目录，不弹窗口、不碰真实数据）
 * ---------------------------------------------------------------
 * 运行：node scripts/home-insights-check.js（登记进 npm run check）
 * 覆盖：pin 规范化/增删改/完成/去重/排序；自动进度三态与超期边界（交付物 + pin 报警排序）；
 *       阶段右拖互换阈值 / 连续越过多阶段 / 时长与首尾相连守恒 / 前面阶段结尾不变 / 末阶段无效 / 回弹不落盘；
 *       待办规范化与增删改勾选（空白不添加、置顶、稳定 id）；日期格 x 偏移 → 具体某天（多日刻度/夹紧）；
 *       store.migrate 补齐 todos 与 lifecycle pins 幂等、旧 doing 迁 todo；buildTimeline 纳入 pin 日期。
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-home-insights-'));
process.env.WB_DATA_DIR = path.join(tmpRoot, 'data');
const ROOT = path.resolve(__dirname, '..');
const D = require(path.join(ROOT, 'src', 'modules', 'home', 'lifecycle-dates.js'));
const LM = require(path.join(ROOT, 'src', 'modules', 'home', 'lifecycle-model.js'));
const Pins = require(path.join(ROOT, 'src', 'modules', 'home', 'lifecycle-pins.js'));
const Alerts = require(path.join(ROOT, 'src', 'modules', 'home', 'lifecycle-alerts.js'));
const Todos = require(path.join(ROOT, 'src', 'modules', 'home', 'todos-model.js'));
const Customers = require(path.join(ROOT, 'src', 'modules', 'home', 'customers-model.js'));
const NAVM = require(path.join(ROOT, 'src', 'modules', 'home', 'project-nav-model.js'));
const Chain = require(path.join(ROOT, 'src', 'modules', 'home', 'lifecycle-chain.js'));
const PinUI = require(path.join(ROOT, 'src', 'modules', 'home', 'pin-ui.js'));
const store = require(path.join(ROOT, 'lib', 'store.js'));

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
function section(t) {
  console.log('[' + t + ']');
}

function main() {
  // ---------- 1. pin 纯逻辑 ----------
  section('1 pin 规范化 / 增删改 / 完成 / 去重排序');
  const rawPins = [
    { date: '2026-03-10', name: '  样件评审  ', done: true },
    { date: '2026-03-01', name: '首件', done: 1 },
    { date: '2026-02-30', name: '非法日期' },
    { date: '2026-03-05', name: '   ' },
    { date: '2026-03-10', name: '重复日期保留第一个', done: false },
    null,
    { date: '2026-03-03', name: 'x'.repeat(50) },
    { date: 'bad', name: '坏日期' },
  ];
  const normPins = Pins.normalizePins(rawPins);
  eq('非法日期/空名/非对象丢弃，重复日期保留第一个，按 date 升序', normPins.map((p) => p.date + ':' + p.name.slice(0, 6) + ':' + p.done), ['2026-03-01:首件:false', '2026-03-03:xxxxxx:false', '2026-03-10:样件评审:true']);
  ok('名称 trim 且最长 40 字；done 仅严格 true 为真', normPins[1].name.length === 40 && normPins[0].done === false && normPins[2].done === true && normPins[2].name === '样件评审');
  eq('normalizePins 幂等', Pins.normalizePins(normPins), normPins);
  ok('findPin 命中/未命中', Pins.findPin(normPins, '2026-03-10').name === '样件评审' && Pins.findPin(normPins, '2026-04-01') === null);
  const addedPin = Pins.upsertPin(normPins, { date: '2026-03-20', name: ' 量产启动 ', done: false });
  ok('upsertPin 新增：不修改原数组、按日期插入、名称 trim', normPins.length === 3 && addedPin.length === 4 && addedPin[3].date === '2026-03-20' && addedPin[3].name === '量产启动' && addedPin[3].done === false);
  const editedPin = Pins.upsertPin(addedPin, { date: '2026-03-10', name: '改名后', done: true });
  eq('upsertPin 同日覆盖绝不产生第二个，保留其余顺序', editedPin.map((p) => p.date + ':' + p.name + ':' + p.done), ['2026-03-01:首件:false', '2026-03-03:' + 'x'.repeat(40) + ':false', '2026-03-10:改名后:true', '2026-03-20:量产启动:false']);
  eq('upsertPin 非法 pin 原样返回规范化列表', Pins.upsertPin(addedPin, { date: 'bad', name: 'x' }).length, 4);
  eq('setPinDone 只改目标日期完成态', Pins.setPinDone(addedPin, '2026-03-10', false).map((p) => p.done), [false, false, false, false]);
  eq('setPinDone 非 true 一律 false', Pins.setPinDone(addedPin, '2026-03-01', 'yes')[0].done, false);
  eq('removePin 删除指定日期且不改原数组', [Pins.removePin(addedPin, '2026-03-10').map((p) => p.date), addedPin.length], [['2026-03-01', '2026-03-03', '2026-03-20'], 4]);

  // ---------- 2. 自动进度与超期报警 ----------
  section('2 自动进度三态与超期报警（交付物 + pin）');
  const today = '2026-03-15';
  const it = (id, start, end, status, name) => ({ id: id, groupId: 'g', name: name || id, start: start, end: end, status: status });
  eq('未完成且今天<开始 → todo（未开始）', Alerts.progressOf(it('a', '2026-03-16', '2026-03-20', 'todo'), today), 'todo');
  eq('未完成且今天==开始 → doing（进行中）', Alerts.progressOf(it('a', '2026-03-15', '2026-03-20', 'todo'), today), 'doing');
  eq('未完成且今天在区间内 → doing', Alerts.progressOf(it('a', '2026-03-10', '2026-03-20', 'todo'), today), 'doing');
  eq('未完成且今天==结束 → doing（含端点）', Alerts.progressOf(it('a', '2026-03-10', '2026-03-15', 'todo'), today), 'doing');
  eq('未完成且今天>结束 → 仍为 doing（并计入超期）', Alerts.progressOf(it('a', '2026-03-01', '2026-03-10', 'todo'), today), 'doing');
  eq('已完成 → done（不受日期影响）', [Alerts.progressOf(it('a', '2026-03-01', '2026-03-10', 'done'), today), Alerts.progressOf(it('b', '2026-04-01', '2026-04-10', 'done'), today)], ['done', 'done']);
  eq('历史遗留 status=doing 按未完成处理（今天<开始仍为 todo）', Alerts.progressOf(it('a', '2026-03-20', '2026-03-25', 'doing'), today), 'todo');
  const lc = {
    stages: [],
    items: [
      it('i_ok', '2026-03-01', '2026-03-15', 'todo', '今日到期不算超期'),
      it('i_done', '2026-03-01', '2026-03-01', 'done', '已完成不报警'),
      it('i_over1', '2026-03-01', '2026-03-14', 'todo', '超期1天'),
      it('i_over5', '2026-02-01', '2026-03-10', 'todo', '超期5天'),
      it('i_future', '2026-03-20', '2026-03-25', 'todo', '未开始'),
    ],
    pins: [
      { date: '2026-03-15', name: '今天不报警', done: false },
      { date: '2026-03-10', name: 'pin超期5天', done: false },
      { date: '2026-03-01', name: '已完成pin不报警', done: true },
      { date: '2026-03-13', name: 'pin超期2天', done: false },
    ],
  };
  const oi = Alerts.overdueItems(lc, today);
  eq('overdueItems：仅未完成且 today>end，按超期天数倒序', oi.map((x) => x.id + ':' + x.days), ['i_over5:5', 'i_over1:1']);
  ok('overdueItems 字段含类型标签/名称/日期', oi[0].kind === 'item' && oi[0].typeLabel === '交付物' && oi[0].name === '超期5天' && oi[0].date === '2026-03-10');
  const op = Alerts.overduePins(lc, today);
  eq('overduePins：仅未完成且 today>date，按超期天数倒序', op.map((x) => x.name + ':' + x.days), ['pin超期5天:5', 'pin超期2天:2']);
  ok('overduePins 字段含类型标签 标记', op[0].kind === 'pin' && op[0].typeLabel === '标记' && op[0].date === '2026-03-10');
  const all = Alerts.collectAlerts(lc, today);
  eq('collectAlerts：交付物 + 标记合并按超期天数倒序（同天数交付物在前）', all.map((x) => x.kind + ':' + x.name + ':' + x.days), ['item:超期5天:5', 'pin:pin超期5天:5', 'pin:pin超期2天:2', 'item:超期1天:1']);
  eq('collectAlerts 空项目返回 []', Alerts.collectAlerts({ stages: [], items: [], pins: [] }, today), []);

  // ---------- 3. 阶段右拖互换 ----------
  section('3 阶段右拖互换：阈值 / 连续越过 / 守恒 / 末阶段无效');
  const mk = (rows) => rows.map((r) => ({ id: r[0], name: r[0], start: r[1], end: r[2] }));
  const flat = (list) => list.map((s) => s.id + ':' + s.start.slice(8) + '~' + s.end.slice(8)).join(' ');
  const contiguous = (list) => {
    const sorted = list.slice().sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : 0));
    for (let i = 1; i < sorted.length; i++) if (sorted[i].start !== D.addDays(sorted[i - 1].end, 1)) return false;
    return list.every((s) => LM.stageRangeError(s.start, s.end) === '');
  };
  const base4 = mk([['A', '2026-01-01', '2026-01-10'], ['B', '2026-01-11', '2026-01-20'], ['C', '2026-01-21', '2026-01-30'], ['D', '2026-01-31', '2026-02-09']]);
  const durMap = (list) => { const m = {}; list.forEach((s) => { m[s.id] = LM.durationDays(s); }); return m; };
  const below = Chain.dragStages(base4, 'B', 'move', 5);
  ok('阈值严格大于一半：B 右拖 5 天（2*5=10 不大于 C 的 10 天）不越过，回弹原布局且 changed=false、不落盘', below.changed === false && flat(below.stages) === 'A:01~10 B:11~20 C:21~30 D:31~09' && flat(below.preview) === flat(below.stages), flat(below.stages));
  const one = Chain.dragStages(base4, 'B', 'move', 6);
  eq('越过 1 个：C 前移到原 B 区块、B 排到 C 之后，A 与 D 完全不变', flat(one.stages), 'A:01~10 B:21~30 C:11~20 D:31~09');
  ok('越过 1 个：changed=true、首尾相连、时长守恒、A 结尾与 D 起止不变', one.changed === true && contiguous(one.stages) && JSON.stringify(durMap(one.stages)) === JSON.stringify(durMap(base4)) && one.stages.find((s) => s.id === 'A').end === '2026-01-10' && one.stages.find((s) => s.id === 'D').start === '2026-01-31' && one.stages.find((s) => s.id === 'D').end === '2026-02-09');
  const two = Chain.dragStages(base4, 'B', 'move', 16);
  eq('连续越过 2 个：C、D 按原顺序依次占据原 B 区块前段，B 排其后，A 不动', flat(two.stages), 'A:01~10 B:31~09 C:11~20 D:21~30');
  ok('越过 2 个：总区块跨度不变（B 原 01-11~01-20 与 C/D 合并区间仍 01-11~02-09）、连续合法', contiguous(two.stages) && two.stages.find((s) => s.id === 'C').start === '2026-01-11' && two.stages.find((s) => s.id === 'B').end === '2026-02-09' && two.stages.find((s) => s.id === 'D').end === '2026-01-30');
  const prevEnd = Chain.dragStages(base4, 'C', 'move', 6);
  ok('拖动阶段之前的所有阶段（含前一阶段结尾）完全不变', prevEnd.stages.find((s) => s.id === 'A').start === '2026-01-01' && prevEnd.stages.find((s) => s.id === 'A').end === '2026-01-10' && prevEnd.stages.find((s) => s.id === 'B').start === '2026-01-11' && prevEnd.stages.find((s) => s.id === 'B').end === '2026-01-20' && prevEnd.stages.find((s) => s.id === 'C').start === '2026-01-31' && prevEnd.stages.find((s) => s.id === 'D').start === '2026-01-21' && prevEnd.stages.find((s) => s.id === 'D').end === '2026-01-30', JSON.stringify(prevEnd.stages));
  const last = Chain.dragStages(base4, 'D', 'move', 40);
  ok('最后一阶段向右拖无下一阶段可换：不生效（原布局、changed=false）', last.changed === false && flat(last.stages) === flat(base4) && flat(last.preview) === flat(base4));
  const first = Chain.dragStages(base4, 'A', 'move', 6);
  eq('首阶段右拖同样按阈值与 B 互换（不再整链平移）', flat(first.stages), 'A:11~20 B:01~10 C:21~30 D:31~09');
  const diffDur = mk([['A', '2026-01-01', '2026-01-10'], ['B', '2026-01-11', '2026-01-12'], ['C', '2026-01-13', '2026-01-22']]);
  const diffSwap = Chain.dragStages(diffDur, 'A', 'move', 1);
  ok('阈值按下一阶段时长：B 仅 2 天时 A 右拖 1 天（2*1>2? 否）不越过', diffSwap.changed === false);
  const diffSwap2 = Chain.dragStages(diffDur, 'A', 'move', 2);
  eq('B 2 天时 A 右拖 2 天（4>2）越过：B(2天) 占前、A(10天) 排后，C 不动', flat(diffSwap2.stages), 'A:03~12 B:01~02 C:13~22');

  // ---------- 4. 待办纯逻辑 ----------
  section('4 全局待办：规范化 / 增删改勾选');
  const rawTodos = [
    { id: 't1', text: '  写周报  ', done: true },
    { id: 't2', text: '   ' },
    null,
    { text: '无 id 项', done: 'yes' },
    { id: 't1', text: '重复 id 项', done: false },
    { id: 't3', text: 'x'.repeat(250), done: false },
  ];
  const normTodos = Todos.normalizeTodos(rawTodos);
  eq('丢弃非法/空文本；trim；重复或缺失 id 补稳定 id；done 仅 true 为真', normTodos.map((t) => t.id + ':' + t.text.slice(0, 5) + ':' + t.done), ['t1:写周报:true', 'td_4:无 id :false', 'td_5:重复 id:false', 't3:xxxxx:false']);
  ok('文本最长 200 字', normTodos[3].text.length === 200);
  eq('normalizeTodos 幂等', Todos.normalizeTodos(normTodos), normTodos);
  eq('normalizeTodos 非数组返回 []', [Todos.normalizeTodos(undefined), Todos.normalizeTodos('x')], [[], []]);
  const tAdd = Todos.addTodo([{ id: 'a', text: '旧任务', done: false }], '  新任务  ', 'b');
  eq('addTodo：trim 后置顶、done=false、不修改原数组', [tAdd.map((t) => t.text + ':' + t.done), tAdd.length], [['新任务:false', '旧任务:false'], 2]);
  eq('addTodo 空白不添加', Todos.addTodo(tAdd, '   ', 'c').map((t) => t.id), ['b', 'a']);
  const addNoId = Todos.addTodo([{ id: 'td_2', text: '占位', done: false }], '补 id');
  ok('addTodo 自动 id 不与已有冲突', addNoId.length === 2 && addNoId[0].id !== 'td_2' && addNoId[0].text === '补 id');
  eq('toggleTodo 翻转/显式设置，不改原数组', [Todos.toggleTodo(tAdd, 'b')[0].done, Todos.toggleTodo(tAdd, 'a', true)[1].done, tAdd[0].done], [true, true, false]);
  eq('toggleTodo 不存在的 id 不改变数据', Todos.toggleTodo(tAdd, 'nope'), tAdd);
  eq('renameTodo 改名保留完成态；空白不改', [Todos.renameTodo(tAdd, 'a', ' 改后 ')[1].text, Todos.renameTodo(tAdd, 'a', '  ')[1].text], ['改后', '旧任务']);
  eq('removeTodo 删除指定项且不改原数组', [Todos.removeTodo(tAdd, 'b').map((t) => t.id), tAdd.length], [['a'], 2]);

  // ---------- 5. 日期格 x 偏移 → 具体某天 ----------
  section('5 日期格点击换算（单日 / 多日刻度 / 边界夹紧）');
  eq('单日格任意位置 → 当天', [PinUI.dayAt('2026-03-10', 1, 16, 0), PinUI.dayAt('2026-03-10', 1, 16, 8), PinUI.dayAt('2026-03-10', 1, 16, 15.9)], ['2026-03-10', '2026-03-10', '2026-03-10']);
  eq('多日刻度（span=7、dayW=8）：按 x 偏移落具体某天', [PinUI.dayAt('2026-03-10', 7, 8, 0), PinUI.dayAt('2026-03-10', 7, 8, 8.4), PinUI.dayAt('2026-03-10', 7, 8, 55.9)], ['2026-03-10', '2026-03-11', '2026-03-16']);
  eq('多日刻度越过格宽/负偏移夹紧到格首尾', [PinUI.dayAt('2026-03-10', 7, 8, 999), PinUI.dayAt('2026-03-10', 7, 8, -5)], ['2026-03-16', '2026-03-10']);
  eq('非法日期 / 跨月跨年换算', [PinUI.dayAt('bad', 1, 16, 0), PinUI.dayAt('2026-12-31', 3, 16, 32)], ['', '2027-01-02']);

  // ---------- 6. store.migrate / buildLifecycle / buildTimeline ----------
  section('6 store 迁移（todos + lifecycle pins + status 二态）与时间轴 pin 范围');
  const def = store.defaultData();
  eq('defaultData 带顶层 todos: [] 与 customers: []', [def.todos, def.customers], [[], []]);
  const legacy = JSON.parse(JSON.stringify(def));
  delete legacy.todos;
  delete legacy.customers;
  legacy.projects = [
    {
      id: 'p1', name: '旧项目', createdAt: 1, fields: [], stages: [], links: [], sections: [], tags: [],
      lifecycle: {
        stages: [{ id: 's0', name: 'S0', start: '2026-03-01', end: '2026-03-10' }],
        groups: [{ id: 'g', code: 'A', name: '类' }],
        items: [{ id: 'i1', groupId: 'g', name: '旧项', status: 'doing', progress: { s0: 'done' } }, { id: 'i2', groupId: 'g', name: '完成项', status: 'done' }],
      },
    },
  ];
  legacy.activeProjectId = 'p1';
  const m1 = store.migrate(legacy);
  eq('旧数据缺 todos/customers → migrate 补 [] 并置 changed', [m1.changed, m1.data.todos, m1.data.customers], [true, [], []]);
  eq('旧项目缺 pins → 补 []；旧 doing 迁 todo；done 保留', [m1.data.projects[0].lifecycle.pins, m1.data.projects[0].lifecycle.items.map((x) => x.status)], [[], ['todo', 'done']]);
  eq('规范化后二次 migrate 幂等（changed=false）', store.migrate(JSON.parse(JSON.stringify(m1.data))).changed, false);
  eq('migrate 不把 todos 写进 validateShape（空数组仍合法）', store.validateShape(m1.data), null);
  const mBad = JSON.parse(JSON.stringify(m1.data));
  mBad.todos = [{ id: 'a', text: ' x ', done: 1 }, { text: '' }, { date: 'not-a-todo' }];
  mBad.customers = [' 北汽 ', '北汽', '未分组', '', 123, '零跑'];
  const m2 = store.migrate(mBad);
  eq('坏 todos 规范化并置 changed', [m2.changed, m2.data.todos], [true, [{ id: 'a', text: 'x', done: false }]]);
  eq('customers 规范化（trim/去重/丢弃未分组与非字符串/保序）并置 changed', m2.data.customers, ['北汽', '零跑']);

  // ---------- 6.1 ISO 周数 / 主机厂管理 / 导航显式空组与周数行 ----------
  section('6.1 ISO 周（含第一个周四为 WK1）、主机厂增删校验、显式空组与周数行');
  eq('2026-01-01（周四）为 2026 第 1 周；01-04 周日仍 WK1，01-05 周一 WK2', [D.isoWeek('2026-01-01'), D.isoWeek('2026-01-04'), D.isoWeek('2026-01-05')], [{ year: 2026, week: 1 }, { year: 2026, week: 1 }, { year: 2026, week: 2 }]);
  eq('跨年：2025-12-29 周一属 2026 WK1；2026-12-31 周四 WK53；2027-01-01 周五属 2026 WK53；非法日期 null', [D.isoWeek('2025-12-29'), D.isoWeek('2026-12-31'), D.isoWeek('2027-01-01'), D.isoWeek('bad')], [{ year: 2026, week: 1 }, { year: 2026, week: 53 }, { year: 2026, week: 53 }, null]);
  eq('customers 规范化：去首尾空白、丢弃未分组/空/非字符串、不区分大小写去重保序、超长截 20', Customers.normalizeCustomers([' 吉利 ', '北汽', '北汽', '未分组', '', null, 'GEELY', 'geely', 'x'.repeat(25)]), ['吉利', '北汽', 'GEELY', 'x'.repeat(20)]);
  eq('addCustomer 拒绝：空 / 未分组 / 超 20 字 / 查重不区分大小写', [Customers.addCustomer(['北汽'], '  ').error, Customers.addCustomer(['北汽'], '未分组').error, Customers.addCustomer([], 'x'.repeat(21)).error, Customers.addCustomer(['北汽'], ' 北汽 ').error], ['请输入主机厂名称', '「未分组」为系统保留分组，不能作为主机厂名称', '主机厂名称不能超过 20 个字', '主机厂「北汽」已存在']);
  const addOk = Customers.addCustomer(['北汽'], ' 吉利 ');
  ok('addCustomer 成功返回新列表且不改原数组、名称 trim', addOk.ok === true && addOk.name === '吉利' && JSON.stringify(addOk.list) === JSON.stringify(['北汽', '吉利']) && JSON.stringify(['北汽']) === JSON.stringify(['北汽']) && addOk.list !== ['北汽'], addOk);
  eq('removeCustomer 不区分大小写、保序、不改原数组', Customers.removeCustomer(['北汽', 'GEELY', '零跑'], 'geely'), ['北汽', '零跑']);
  const navT = LM.defaultTemplate16949();
  const mkP = (id, name, customer, status) => ({ id, name, customer, status, lifecycle: LM.buildLifecycle(navT, '2026-03-01') });
  const navProjects2 = [mkP('a1', '项目甲', '北汽', 'doing'), mkP('a2', '项目乙', '零跑', 'doing'), mkP('a3', '项目丙', '', 'doing')];
  navProjects2[1].lifecycle = LM.buildLifecycle(navT, '2025-12-01');
  navProjects2[1].lifecycle.items.forEach((it) => { it.status = 'done'; });
  const stC = NAVM.buildState(navProjects2, navT, '2026-03-01', ['吉利', '北汽']);
  eq('显式主机厂在前（含 0 项目空组），项目新名称按首次出现随后，未分组最后', stC.groups.map((g) => g.name + ':' + g.count), ['吉利:0', '北汽:1', '零跑:1', '未分组:1']);
  eq('customerCount 含显式空组（3 家，不含未分组）', stC.customerCount, 3);
  const fAll = NAVM.filterGroups(stC, '', 'all');
  const fDone = NAVM.filterGroups(stC, '', 'done');
  const fSearchEmpty = NAVM.filterGroups(stC, '吉利', 'all');
  const fSearchName = NAVM.filterGroups(stC, '零跑', 'all');
  ok('筛选：无搜索+全部保留空组（暂无项目）；按状态/搜索时隐藏空组；搜索主机厂名保留有项目的整组', fAll.length === 4 && fAll[0].name === '吉利' && fAll[0].count === 0 && fAll[0].projects.length === 0 && fDone.map((g) => g.name).join(',') === '零跑' && fSearchEmpty.length === 0 && fSearchName.length === 1 && fSearchName[0].projects[0].id === 'a2', { fAll, fDone, fSearchEmpty, fSearchName });
  const tpl = LM.defaultTemplate16949();
  const built = LM.buildLifecycle(tpl, '2026-03-01');
  eq('buildLifecycle 自带 pins: []', built.pins, []);
  const withPins = LM.normalizeLifecycle({ stages: built.stages, groups: built.groups, items: built.items, pins: [{ date: '2026-04-01', name: 'B' }, { date: 'bad', name: 'x' }, { date: '2026-03-05', name: 'A', done: true }, { date: '2026-04-01', name: 'dup' }] }, tpl, '2026-03-01');
  eq('normalizeLifecycle 规范化 pins（丢弃非法、去重保留第一个、升序、done 严格）', withPins.pins, [{ date: '2026-03-05', name: 'A', done: true }, { date: '2026-04-01', name: 'B', done: false }]);
  const proj = { lifecycle: JSON.parse(JSON.stringify(withPins)) };
  eq('已规范 pins 的 lifecycle ensureLifecycle 幂等（false）', LM.ensureLifecycle(proj, tpl, '2026-03-01'), false);
  delete proj.lifecycle.pins;
  ok('旧 lifecycle 缺 pins：ensureLifecycle 首次 changed=true 并补 []', LM.ensureLifecycle(proj, tpl, '2026-03-01') === true && JSON.stringify(proj.lifecycle.pins) === '[]');
  eq('补 pins 后二次 ensureLifecycle 幂等（false）', LM.ensureLifecycle(proj, tpl, '2026-03-01'), false);

  const sandbox = { WBLifecycleModel: LM };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'src', 'core', 'overlay.js'), 'utf8'), sandbox);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'src', 'modules', 'home', 'lifecycle-ui.js'), 'utf8'), sandbox);
  const UI = sandbox.WBLifecycleUI;
  const baseLc = { stages: [{ id: 's', name: 'S', start: '2026-03-01', end: '2026-03-14' }], groups: [], items: [] };
  const tlNoPin = UI.buildTimeline(baseLc, '2026-03-05');
  const tlPin = UI.buildTimeline(Object.assign({}, baseLc, { pins: [{ date: '2026-05-20', name: '远期标记', done: false }] }), '2026-03-05');
  ok('buildTimeline 把 pin 日期纳入时间范围（远期 pin 使 end 延后并渲染日期刻度）', tlPin.end === D.addDays('2026-05-20', 7) && tlPin.end > tlNoPin.end && tlPin.totalDays === D.daysBetween(tlPin.start, tlPin.end) + 1 && tlPin.xOf('2026-05-20') > 0, { noPinEnd: tlNoPin.end, pinEnd: tlPin.end });
  const tlPastPin = UI.buildTimeline(Object.assign({}, baseLc, { pins: [{ date: '2026-01-02', name: '早期标记', done: true }] }), '2026-03-05');
  ok('buildTimeline 也把早于所有阶段的 pin 日期纳入（start 提前 7 天）', tlPastPin.start === D.addDays('2026-01-02', -7) && tlPastPin.start < tlNoPin.start, { start: tlPastPin.start, noPinStart: tlNoPin.start });
  const wkTl = tlNoPin.weeks || [];
  const wkSum = wkTl.reduce((a, w) => a + w.width, 0);
  ok('buildTimeline 生成周数段：覆盖整段时间轴、首尾裁到边界、WK 编号按 ISO 周且标题含年份周范围',
    wkTl.length >= 2 && Math.abs(wkSum - tlNoPin.width) < 0.001 && wkTl[0].key === tlNoPin.start && wkTl.every((w) => w.days >= 1 && w.title.indexOf('年第 ' + w.week + ' 周') !== -1 && w.title.indexOf('~') !== -1 && w.label === (w.width >= 34 ? 'WK' + w.week : '')) && wkTl.some((w) => w.week === D.isoWeek(tlNoPin.start).week),
    { start: tlNoPin.start, end: tlNoPin.end, width: tlNoPin.width, weeks: wkTl.map((w) => w.label + '/' + w.days + '/' + w.width) });
}

try {
  main();
} catch (e) {
  fail++;
  console.log('FAIL 用例执行异常 → ' + (e && e.stack ? e.stack : e));
} finally {
  try {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  } catch (_) {}
}
console.log('');
if (fail) {
  console.log('失败 ' + fail + ' 项，通过 ' + pass + ' 项');
  process.exit(1);
}
console.log('全部通过：' + pass + ' 项');
