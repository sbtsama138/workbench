'use strict';

/**
 * 会议开始/结束监测 · 纯逻辑与主进程控制器用例（Node，不弹窗口、不真轮询窗口）
 * ---------------------------------------------------------------
 * 运行：node scripts/meeting-watch-check.js（登记进 npm run check）
 * 覆盖：exe 归属 / 标题规则（飞书含「飞书会议」、腾讯会议排除固定界面标题）/ 采集行解析（单对象、空、坏行、脏项、pid/hwnd保留）；
 *       状态机（基线不触发、2 次确认判开始并回退起始时间、4 次无命中≈8s 判结束、抖动重置、
 *       结束即回 idle 无冷却（连开两会不延迟）、8h 上限、数据中断重置、候选期切平台重置、
 *       非白名单忽略、多窗口并存不误结束、同平台窗口换 hwnd/辅助窗盖顶/新旧并存/Z 序来回切→同一场静默续接不重复 start）；
 *       提示分发（聚焦不弹气泡 / 未聚焦弹气泡并带平台与时间 / 点气泡恢复窗口并发送 record / 加载中等待 / 气泡失败回退页内）；
 *       控制器（临时脚本为 ASCII 且启动后清理、分块 stdout 拼接、坏行忽略、退出重试、停止取消重试、非 Windows 不启动）。
 */

const path = require('node:path');
const fs = require('node:fs');

const ROOT = path.resolve(__dirname, '..');
const MW = require(path.join(ROOT, 'lib', 'meeting-watch.js'));
const MH = require(path.join(ROOT, 'lib', 'meeting-hint.js'));
const { EventEmitter } = require('node:events');

let pass = 0;
let fail = 0;
function ok(name, cond, detail) {
  if (cond) { pass++; console.log('  ok  ' + name); }
  else { fail++; console.log('  FAIL ' + name + (detail === undefined ? '' : ' → ' + JSON.stringify(detail))); }
}
function eq(name, actual, expected) { ok(name, JSON.stringify(actual) === JSON.stringify(expected), { actual, expected }); }
function section(t) { console.log('[' + t + ']'); }
function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

const FEISHU = 'C:\\Users\\SU\\AppData\\Local\\Feishu\\app\\Feishu.exe';
const LARK = '/opt/Lark.app/lark.exe';
const TENCENT = 'C:\\Program Files\\Tencent\\WeMeet\\wemeetapp.exe';
const WECHAT = 'C:\\Program Files\\Tencent\\WeChat\\WeChat.exe';
const TEN_MEET = '苏昞韬的快速会议';

function win(exe, title) { return { exe: exe, title: title }; }
function winH(exe, title, hwnd, pid) { return { exe: exe, title: title, hwnd: hwnd, pid: pid }; }
function line(ts, windows) { return JSON.stringify({ ts: ts, windows: windows || [] }); }
/** 空闲基线：飞书主界面与腾讯会议主界面（都不应立即判会议） */
function idleWins() { return [win('Feishu.exe', '飞书'), win('wemeetapp.exe', '腾讯会议')]; }

/** 收集状态机事件；feed(ts, windows) 走 parseSample 全链路 */
function machineHarness(opts) {
  const events = [];
  const base = { pollMs: 2000, confirmTicks: 2, endTicks: 4, maxSessionMs: 8 * 3600 * 1000 };
  Object.keys(opts || {}).forEach(function (k) { base[k] = opts[k]; });
  base.onStart = function (e) { events.push(e); };
  base.onEnd = function (e) { events.push(e); };
  const m = MW.createStateMachine(base);
  return {
    m: m,
    events: events,
    feed: function (ts, windows) { m.tick(MW.parseSample(line(ts, windows))); },
  };
}

(async function main() {
  // ---------- 1. 基础：归属 / 标题规则 / 解析 ----------
  section('1 exe 归属 / 标题规则 / 采集行解析');
  eq('exeBase 取文件名并小写（反斜杠/正斜杠均可）', [MW.exeBase('C:\\A\\B\\Feishu.EXE'), MW.exeBase('/opt/Lark.app/lark.exe'), MW.exeBase('wemeetapp.exe'), MW.exeBase('')], ['feishu.exe', 'lark.exe', 'wemeetapp.exe', '']);
  eq('白名单归属平台', [MW.platformOf('Feishu.exe'), MW.platformOf('C:\\x\\LARK.EXE'), MW.platformOf('wemeetapp.exe'), MW.platformOf('wwmapp.exe'), MW.platformOf('WeChat.exe')], ['feishu', 'feishu', 'tencent', 'tencent', '']);
  eq('飞书：窗口标题含「飞书会议」才算会中', [
    MW.isMeetingWindowTitle('feishu', '飞书会议'), MW.isMeetingWindowTitle('feishu', '飞书'),
    MW.isMeetingWindowTitle('feishu', '周一例会 - 飞书会议'), MW.isMeetingWindowTitle('feishu', ''),
  ], [true, false, true, false]);
  eq('腾讯会议：除固定界面标题外都算会中', [
    MW.isMeetingWindowTitle('tencent', '腾讯会议'), MW.isMeetingWindowTitle('tencent', TEN_MEET),
    MW.isMeetingWindowTitle('tencent', '周例会'), MW.isMeetingWindowTitle('tencent', ''),
  ], [false, true, true, false]);
  eq('腾讯会议固定界面（预定/加入/历史/设置/登录/个人中心）不触发', ['预定会议', '加入会议', '历史会议', '设置', '登录', '登录 - 腾讯会议', '个人中心'].map(function (t) {
    return MW.isMeetingWindowTitle('tencent', t);
  }), [false, false, false, false, false, false, false]);
  eq('未知平台标题一律不触发', [MW.isMeetingWindowTitle('zoom', '会议'), MW.isMeetingWindowTitle('', TEN_MEET), MW.isMeetingWindowTitle(null, '飞书会议')], [false, false, false]);

  const ts0 = 1798000002000;
  const ps = MW.parseSample(line(ts0, [win('Feishu.exe', '飞书会议'), win('wemeetapp.exe', ' 苏昞韬的快速会议 '), { exe: '', title: 'x' }, { exe: 'wemeetapp.exe', title: '   ' }, null]));
  eq('解析采集行：取 exe 文件名、title 去首尾空格、丢弃空 exe/空标题/脏项', ps && ps.ts === ts0 && ps.windows, [
    { exe: 'Feishu.exe', base: 'feishu.exe', title: '飞书会议' },
    { exe: 'wemeetapp.exe', base: 'wemeetapp.exe', title: '苏昞韬的快速会议' },
  ]);
  const psSingle = MW.parseSample(JSON.stringify({ ts: ts0, windows: win('Feishu.exe', '飞书会议') }));
  eq('PS 5.1 单元素被序列化成对象时兼容处理', psSingle && psSingle.windows.length === 1 && psSingle.windows[0].title === '飞书会议', true);
  eq('windows 缺失/为空 → 空数组', [MW.parseSample('{"ts":1}').windows, MW.parseSample('{"ts":1,"windows":[]}').windows], [[], []]);
  eq('坏行/非对象/缺 ts/ts 非正返回 null', [MW.parseSample('not-json'), MW.parseSample('[]'), MW.parseSample('{"windows":[]}'), MW.parseSample('{"ts":0}'), MW.parseSample(null)], [null, null, null, null, null]);
  eq('内置采集脚本为纯 ASCII 且用 EnumWindows 枚举会议进程所有可见顶层窗口（含 hwnd/pid）', /^[\x00-\x7F]+$/.test(MW.PS_SCRIPT) && MW.PS_SCRIPT.indexOf('EnumWindows') !== -1 && MW.PS_SCRIPT.indexOf('GetWindowText') !== -1 && MW.PS_SCRIPT.indexOf('Get-Process') !== -1 && MW.PS_SCRIPT.indexOf('wemeetapp') !== -1 && MW.PS_SCRIPT.indexOf('Feishu') !== -1 && MW.PS_SCRIPT.indexOf('hwnd') !== -1, true);
  eq('内置采集脚本不再读麦克风注册表', [MW.PS_SCRIPT.indexOf('CapabilityAccessManager'), MW.PS_SCRIPT.indexOf('LastUsedTimeStop')], [-1, -1]);
  const psId = MW.parseSample(line(ts0, [
    { exe: 'Feishu.exe', title: '飞书会议', pid: 88, hwnd: '12345' },
    { exe: 'Feishu.exe', title: '飞书', pid: 0, hwnd: '' },
  ]));
  eq('解析保留 pid / hwnd（窗口身份用；非法/空值不写字段）', psId.windows, [
    { exe: 'Feishu.exe', base: 'feishu.exe', title: '飞书会议', pid: 88, hwnd: '12345' },
    { exe: 'Feishu.exe', base: 'feishu.exe', title: '飞书' },
  ]);
  eq('窗口身份键：优先 hwnd，其次 pid，再次进程名', [
    MW.winKey('feishu', { exe: 'Feishu.exe', base: 'feishu.exe', title: 'x', hwnd: '11', pid: 9 }),
    MW.winKey('feishu', { exe: 'Feishu.exe', base: 'feishu.exe', title: 'x', pid: 9 }),
    MW.winKey('feishu', { exe: 'Feishu.exe', base: 'feishu.exe', title: 'x' }),
    MW.winKey('tencent', { exe: 'wemeetapp.exe', base: 'wemeetapp.exe', title: 'x', hwnd: '11' }),
  ], ['feishu|11', 'feishu|p9', 'feishu|feishu.exe', 'tencent|11']);

  // ---------- 2. 状态机 ----------
  section('2 状态机：开始确认 / 结束宽限 / 冷却 / 上限');
  {
    const h = machineHarness();
    h.feed(1000, idleWins());
    h.feed(3000, idleWins());
    h.feed(5000, []);
    eq('空闲基线（飞书主界面 / 腾讯会议主界面 / 无窗口）不触发', [h.m.phase(), h.events.length], ['idle', 0]);
  }
  {
    const h = machineHarness();
    const meet = idleWins().concat([win('Feishu.exe', '飞书会议')]);
    h.feed(1000, meet);
    eq('首次命中只进候选不触发开始', [h.m.phase(), h.events.length], ['candidate', 0]);
    h.feed(3000, meet);
    ok('连续 2 次命中触发一次 start：飞书会议 / startTs=检出时刻-1周期', h.m.phase() === 'active' && h.events.length === 1 && h.events[0].type === 'start' && h.events[0].platform === 'feishu' && h.events[0].label === '飞书会议' && h.events[0].exe === 'Feishu.exe' && h.events[0].startTs === 1000 && h.events[0].detectedTs === 3000, h.events);
    h.feed(5000, meet);
    eq('持续命中不重复触发 start', h.events.length, 1);
    for (const t of [7000, 9000, 11000]) h.feed(t, idleWins());
    eq('连续 3 次无命中（6s）仍在会议中', [h.m.phase(), h.events.length], ['active', 1]);
    h.feed(13000, meet);
    for (const t of [15000, 17000, 19000]) h.feed(t, idleWins());
    eq('抖动恢复后重新计数：3 次无命中仍不结束', [h.m.phase(), h.events.length], ['active', 1]);
    h.feed(21000, idleWins());
    ok('第 4 次连续无命中（≈8s）触发 end：endTs 取首次无命中时刻，结束即回到 idle', h.m.phase() === 'idle' && h.events.length === 2 && h.events[1].type === 'end' && h.events[1].platform === 'feishu' && h.events[1].endTs === 15000 && h.events[1].durationMs === 15000 - 1000, h.events);
    h.feed(23000, meet);
    h.feed(25000, meet);
    ok('结束后紧接着的新会议窗口可立即识别（无冷却延迟，startTs=23000）', h.m.phase() === 'active' && h.events.length === 3 && h.events[2].type === 'start' && h.events[2].startTs === 23000, h.events);
  }
  {
    const h = machineHarness();
    const meet = [win('Feishu.exe', '飞书会议')];
    h.feed(1000, meet);
    h.feed(3000, idleWins());
    eq('候选期间窗口消失 → 回到 idle 重新计数', [h.m.phase(), h.events.length], ['idle', 0]);
  }
  {
    const h = machineHarness();
    h.feed(1000, [win('WeChat.exe', '飞书会议')]);
    h.feed(3000, [win('WeChat.exe', '飞书会议')]);
    eq('非白名单进程不触发（即便标题含「飞书会议」）', [h.m.phase(), h.events.length], ['idle', 0]);
  }
  {
    const h = machineHarness();
    const meet = [win('wemeetapp.exe', TEN_MEET)];
    h.feed(1000, meet);
    h.feed(3000, meet);
    ok('腾讯会议会中标题（xx的快速会议）→ tencent / 标签「腾讯会议」', h.m.phase() === 'active' && h.events.length === 1 && h.events[0].platform === 'tencent' && h.events[0].label === '腾讯会议' && h.events[0].exe === 'wemeetapp.exe', h.events);
  }
  {
    const h = machineHarness();
    for (const t of ['腾讯会议', '预定会议', '加入会议', '历史会议', '设置', '登录']) h.feed(1000, [win('wemeetapp.exe', t)]);
    for (const t of ['腾讯会议', '预定会议', '加入会议', '历史会议', '设置', '登录']) h.feed(3000, [win('wemeetapp.exe', t)]);
    eq('腾讯会议主界面/预定/加入/历史/设置/登录窗口不算会中', [h.m.phase(), h.events.length], ['idle', 0]);
  }
  {
    const h = machineHarness();
    h.feed(1000, [win('wemeetapp.exe', TEN_MEET)]);
    h.feed(3000, [win('wemeetapp.exe', '腾讯会议')]);
    h.feed(5000, [win('wemeetapp.exe', TEN_MEET)]);
    h.feed(7000, [win('wemeetapp.exe', TEN_MEET)]);
    ok('候选期标题抖动（会中标题 → 主界面 → 会中）重新计数后再确认', h.m.phase() === 'active' && h.events.length === 1 && h.events[0].startTs === 5000, h.events);
  }
  {
    const h = machineHarness();
    h.feed(1000, [win('Feishu.exe', '飞书会议')]);
    h.feed(3000, [win('wemeetapp.exe', TEN_MEET)]);
    h.feed(5000, [win('wemeetapp.exe', TEN_MEET)]);
    ok('候选期平台切换（飞书 → 腾讯会议）按新平台重新计数', h.m.phase() === 'active' && h.events.length === 1 && h.events[0].platform === 'tencent' && h.events[0].startTs === 3000, h.events);
  }
  {
    const h = machineHarness();
    const both = [win('Feishu.exe', '飞书会议'), win('wemeetapp.exe', TEN_MEET)];
    h.feed(1000, both);
    h.feed(3000, both);
    const first = h.events[0] && h.events[0].platform;
    h.feed(5000, [win('wemeetapp.exe', TEN_MEET)]);
    h.feed(7000, [win('wemeetapp.exe', TEN_MEET)]);
    ok('两个会议窗口并存：先命中的平台生效，其中一个窗口消失仍保持进行中', first === 'feishu' && h.m.phase() === 'active' && h.events.length === 1, h.events);
  }
  {
    const h = machineHarness();
    h.feed(1000, idleWins());
    h.feed(3000, idleWins());
    h.feed(5000, idleWins());
    h.feed(5 * 3600 * 1000, idleWins());
    eq('未到 8h 且无会议窗口不产生事件', h.events.length, 0);
    const h2 = machineHarness();
    const meet = idleWins().concat([win('Feishu.exe', '飞书会议')]);
    h2.feed(1000, meet);
    h2.feed(3000, meet);
    h2.feed(5 * 3600 * 1000, meet);
    eq('未到 8h 且仍命中不结束', [h2.m.phase(), h2.events.length], ['active', 1]);
    const nineH = 9 * 3600 * 1000;
    h2.feed(nineH, meet);
    ok('会话超过 8h 上限强制结束并回到 idle', h2.events.length === 2 && h2.events[1].type === 'end' && h2.events[1].endTs === nineH && h2.m.phase() === 'idle', h2.events);
  }
  {
    const h = machineHarness();
    h.feed(1000, [win('wemeetapp.exe', TEN_MEET)]);
    h.feed(3000, [win('wemeetapp.exe', TEN_MEET)]);
    for (const t of [5000, 7000, 9000, 11000]) h.feed(t, idleWins());
    h.feed(13000, [win('Feishu.exe', '飞书会议')]);
    h.feed(15000, [win('Feishu.exe', '飞书会议')]);
    ok('腾讯会议结束 2s 后即开飞书会议：无全局冷却，约 4s 内正常触发飞书 start（startTs=13000）', h.events.length === 3 && h.events[1].type === 'end' && h.events[1].endTs === 5000 && h.events[2].type === 'start' && h.events[2].platform === 'feishu' && h.events[2].startTs === 13000, h.events);
  }
  {
    // 2026-12-30 回归：同一场会议内会议窗口换成另一个 hwnd（辅助窗/浮窗盖顶、窗口重建、最小化到小窗）
    // 旧语义会补发 end + 新 start，导致同一场会议过一会儿又弹一次确认框
    const h = machineHarness();
    const A = [winH('Feishu.exe', '飞书会议', '1001', 88)];
    const B = [winH('Feishu.exe', '飞书会议', '2002', 88)];
    h.feed(1000, A);
    h.feed(3000, A);
    ok('同一场会议开始（hwnd=1001）', h.m.phase() === 'active' && h.events.length === 1 && h.events[0].startTs === 1000 && h.m.current().key === 'feishu|1001', h.events);
    h.feed(5000, B);
    h.feed(7000, B);
    h.feed(9000, B);
    ok('窗口 hwnd 换新（重建/最小化小窗）：静默改跟新窗口，不补发 end/start，同一场只有一次 start',
      h.events.length === 1 && h.m.phase() === 'active' && h.m.current().key === 'feishu|2002' && h.m.current().startTs === 1000, { events: h.events, cur: h.m.current() });
    for (const t of [11000, 13000, 15000, 17000]) h.feed(t, idleWins());
    ok('整场结束只发一次 end（startTs 仍为最初 1000，endTs=首次无命中 11000，时长 10000）',
      h.events.length === 2 && h.events[1].type === 'end' && h.events[1].startTs === 1000 && h.events[1].endTs === 11000 && h.events[1].durationMs === 10000 && h.m.phase() === 'idle', h.events);
  }
  {
    // 同平台新旧/辅助窗口并存（新窗口在 Z 序前，旧窗口垫在下面）→ 仍属同一场
    const h = machineHarness();
    const A = [winH('Feishu.exe', '飞书会议', '1001', 88)];
    const BOTH = [winH('Feishu.exe', '飞书会议', '2002', 88), winH('Feishu.exe', '飞书会议', '1001', 88)];
    h.feed(1000, A);
    h.feed(3000, A);
    h.feed(5000, BOTH);
    h.feed(7000, BOTH);
    h.feed(9000, A);
    h.feed(11000, A);
    ok('同平台新旧/辅助窗口并存：不拆场、不重复 start，当前窗口跟随最上层窗口（回到旧窗口也能跟回）',
      h.events.length === 1 && h.m.phase() === 'active' && h.m.current().key === 'feishu|1001', { events: h.events, cur: h.m.current() });
  }
  {
    // Z 序在两个同平台窗口间来回切多次
    const h = machineHarness();
    const A = [winH('Feishu.exe', '飞书会议', '1001', 88), winH('Feishu.exe', '飞书会议', '2002', 88)];
    const B = [winH('Feishu.exe', '飞书会议', '2002', 88), winH('Feishu.exe', '飞书会议', '1001', 88)];
    h.feed(1000, A);
    h.feed(3000, A);
    for (const t of [5000, 7000, 9000, 11000, 13000, 15000]) h.feed(t, t % 4000 === 1000 ? A : B);
    ok('辅助窗与主窗反复交替置顶：整段只有一次 start', h.events.length === 1 && h.m.phase() === 'active', h.events);
    for (const t of [17000, 19000, 21000, 23000]) h.feed(t, idleWins());
    ok('全部会议窗口连续 4 次消失后发一次 end（endTs=17000）', h.events.length === 2 && h.events[1].type === 'end' && h.events[1].endTs === 17000, h.events);
  }
  {
    // 新窗口只闪现 1 个周期又回到旧窗口（例如弹了一下提示窗）→ 不产生事件，当前窗口跟回旧窗口
    const h = machineHarness();
    const A = [winH('Feishu.exe', '飞书会议', '1001', 88)];
    const B = [winH('Feishu.exe', '飞书会议', '2002', 88)];
    h.feed(1000, A);
    h.feed(3000, A);
    h.feed(5000, B);
    h.feed(7000, A);
    eq('新窗口只出现 1 次就回到旧窗口：不产生额外事件、当前窗口跟回最上层', [h.m.phase(), h.events.length, h.m.current().key], ['active', 1, 'feishu|1001']);
  }
  {
    // 旧窗口关闭：空 1 个周期后新窗口出现（未到结束宽限）→ 仍属同一场，静默续接
    const h = machineHarness();
    const A = [winH('Feishu.exe', '飞书会议', '1001', 88)];
    const B = [winH('Feishu.exe', '飞书会议', '2002', 88)];
    h.feed(1000, A);
    h.feed(3000, A);
    h.feed(5000, idleWins());
    h.feed(7000, B);
    h.feed(9000, B);
    ok('旧窗口关闭 1 周期后新窗口出现（宽限内）：同一场静默续接，不补 end/start，startTs 保持 1000',
      h.events.length === 1 && h.m.phase() === 'active' && h.m.current().key === 'feishu|2002' && h.m.current().startTs === 1000, { events: h.events, cur: h.m.current() });
    for (const t of [11000, 13000, 15000, 17000]) h.feed(t, idleWins());
    ok('随后整场结束发一次 end（endTs=11000，时长 10000）', h.events.length === 2 && h.events[1].type === 'end' && h.events[1].startTs === 1000 && h.events[1].endTs === 11000 && h.events[1].durationMs === 10000, h.events);
  }
  {
    // 彻底结束后再出现会议窗口（间隔 ≥4 次无命中）才算新一场、正常再发 start
    const h = machineHarness();
    const A = [winH('Feishu.exe', '飞书会议', '1001', 88)];
    const B = [winH('Feishu.exe', '飞书会议', '2002', 88)];
    h.feed(1000, A);
    h.feed(3000, A);
    for (const t of [5000, 7000, 9000, 11000]) h.feed(t, idleWins());
    h.feed(13000, B);
    h.feed(15000, B);
    ok('前一场结束并回到 idle 后新窗口出现：正常发第二场 start（startTs=13000）',
      h.events.length === 3 && h.events[1].type === 'end' && h.events[2].type === 'start' && h.events[2].platform === 'feishu' && h.events[2].startTs === 13000 && h.m.phase() === 'active', h.events);
  }
  {
    // 候选期窗口换了（首场确认期间弹窗切换）→ 按新窗口重新确认，开始时间取新窗口首帧
    const h = machineHarness();
    const A = [winH('Feishu.exe', '飞书会议', '1001', 88)];
    const B = [winH('Feishu.exe', '飞书会议', '2002', 88)];
    h.feed(1000, A);
    h.feed(3000, B);
    eq('候选期窗口身份变化：重新计数不提前确认', [h.m.phase(), h.events.length], ['candidate', 0]);
    h.feed(5000, B);
    ok('新窗口连续 2 次后开始（startTs=3000，不沿用旧窗口首帧 1000）', h.events.length === 1 && h.events[0].startTs === 3000 && h.m.current().key === 'feishu|2002', h.events);
  }
  {
    const h = machineHarness();
    h.feed(1000, [win('Feishu.exe', '飞书会议')]);
    h.feed(60000, [win('Feishu.exe', '飞书会议')]);
    eq('数据流中断超 5 个周期：候选计数重置（不在旧候选上直接确认）', [h.m.phase(), h.events.length], ['candidate', 0]);
    h.feed(62000, [win('Feishu.exe', '飞书会议')]);
    ok('中断后重新连续 2 次确认才触发 start（startTs=60000）', h.events.length === 1 && h.events[0].startTs === 60000, h.events);
  }
  {
    const h = machineHarness({ confirmTicks: 1 });
    h.feed(1000, [win('Feishu.exe', '飞书会议')]);
    ok('confirmTicks 可注入（1 次即开始）', h.events.length === 1 && h.events[0].type === 'start', h.events);
  }
  {
    const h = machineHarness();
    const meet = [win('Feishu.exe', '飞书会议')];
    h.feed(1000, meet);
    h.feed(3000, meet);
    h.feed(3000, meet);
    h.feed(2000, []);
    eq('时间戳重复/回退的样本直接忽略', [h.events.length, h.events[0].detectedTs], [1, 3000]);
  }

  // ---------- 3. 主进程接线与控制器（注入 spawn 替身） ----------
  section('3 main.js 接线 / createMeetingWatch 控制器（注入替身）');
  {
    const mainSrc = fs.readFileSync(path.join(ROOT, 'main.js'), 'utf8');
    const inst = MW.createMeetingWatch();
    ok('main.js 用 createMeetingWatch() 工厂实例化（模块本身无 start，直接 start 会在打包版启动即 TypeError）',
      /require\('\.\/lib\/meeting-watch'\)\.createMeetingWatch\(\)/.test(mainSrc) && typeof inst.start === 'function' && typeof MW.start === 'undefined', { hasFactory: /createMeetingWatch\(\)/.test(mainSrc), modStart: typeof MW.start });
  }
  function fakeProc() {
    const c = new EventEmitter();
    c.stdout = new EventEmitter();
    c.stdout.setEncoding = function () {};
    c.stderr = new EventEmitter();
    c.killed = false;
    c.kill = function () { c.killed = true; };
    return c;
  }
  {
    const calls = [];
    const events = [];
    const errors = [];
    const w = MW.createMeetingWatch({
      platform: 'win32', pollMs: 2000,
      spawn: function (exe, args, opts) {
        const c = fakeProc();
        calls.push({ exe: exe, args: args, opts: opts, c: c });
        return c;
      },
      onEvent: function (e) { events.push(e); },
      onError: function (t) { errors.push(t); },
    });
    eq('start 返回 true 并启动 PowerShell', w.start(), true);
    const call = calls[0];
    const scriptArg = call && call.args ? call.args[call.args.indexOf('-File') + 1] : '';
    ok('调用 powershell.exe -File <临时脚本> -IntervalMs 2000（windowsHide）', !!call && call.exe === 'powershell.exe' && call.args.indexOf('-NoProfile') !== -1 && call.args.indexOf('-ExecutionPolicy') !== -1 && call.args.indexOf('-IntervalMs') !== -1 && call.opts.windowsHide === true, call && { exe: call.exe, args: call.args });
    ok('启动前写好纯 ASCII 采集脚本', !!scriptArg && fs.existsSync(scriptArg) && fs.readFileSync(scriptArg, 'utf8') === MW.PS_SCRIPT, scriptArg);
    const meetWins = [win('Feishu.exe', '飞书')].concat([win('Feishu.exe', '飞书会议')]);
    const l1 = line(1000, meetWins) + '\n';
    const l2 = line(3000, meetWins) + '\n';
    call.c.stdout.emit('data', 'garbage-not-json\n\n' + l1.slice(0, 20));
    eq('半行数据先缓存、坏行忽略', [events.length, errors.length], [0, 0]);
    call.c.stdout.emit('data', l1.slice(20) + l2.slice(0, 33));
    ok('跨 chunk 拼接出第一行完整样本后进入候选（不误判开始）', events.length === 0 && w.phase() === 'candidate', { phase: w.phase(), events: events });
    call.c.stdout.emit('data', l2.slice(33));
    ok('第二行完整后（连续 2 次命中）触发 start', events.length === 1 && events[0].type === 'start' && events[0].platform === 'feishu' && events[0].startTs === 1000, events);
    call.c.stdout.emit('data', '{"ts":3000,"windows":[]}\n');
    eq('同一时间戳的后续样本被状态机忽略（不会重复触发）', events.length, 1);
    for (const t of [5000, 7000, 9000, 11000]) call.c.stdout.emit('data', line(t, idleWins()) + '\n');
    ok('结束事件经控制器透传（endTs=首次无命中 tick、时长=endTs-startTs）', events.length === 2 && events[1].type === 'end' && events[1].endTs === 5000 && events[1].durationMs === 5000 - 1000, events);
    w.stop();
    ok('stop 杀掉子进程并删除临时脚本', call.c.killed === true && !fs.existsSync(scriptArg), { killed: call.c.killed, exists: fs.existsSync(scriptArg) });
    eq('stop 后 phase 为 stopped', w.phase(), 'stopped');
  }
  {
    let spawnCount = 0;
    const kids = [];
    const errors = [];
    const w = MW.createMeetingWatch({
      platform: 'win32', retryMs: 25,
      spawn: function () { spawnCount++; const c = fakeProc(); kids.push(c); return c; },
      onError: function (t) { errors.push(t); },
    });
    w.start();
    kids[0].emit('exit', 1);
    ok('采集进程退出：上报原因并安排重试', errors.length === 1 && errors[0].indexOf('已退出') !== -1, errors);
    await sleep(60);
    eq('到点自动重启采集进程', spawnCount, 2);
    w.stop();
    kids[1].emit('exit', 1);
    await sleep(60);
    eq('stop 后退出不再重试、不再上报', [spawnCount, errors.length], [2, 1]);
  }
  {
    let forked = 0;
    const w = MW.createMeetingWatch({ platform: 'darwin', spawn: function () { forked++; return fakeProc(); } });
    eq('非 Windows 不启动采集', [w.start(), forked], [false, 0]);
  }
  {
    const errors = [];
    const w = MW.createMeetingWatch({
      platform: 'win32', retryMs: 10000,
      spawn: function () { throw new Error('spawn EPERM'); },
      onError: function (t) { errors.push(t); },
    });
    w.start();
    ok('无法 spawn 时给出可读错误而不是抛异常', errors.length === 1 && errors[0].indexOf('无法启动会议监测') !== -1 && errors[0].indexOf('spawn EPERM') !== -1, errors);
    w.stop();
  }

  // ---------- 4. 提示分发（未聚焦走托盘气泡 + 点击记录） ----------
  section('4 提示分发 createMeetingHint：聚焦页内 / 未聚焦托盘气泡 / 点击记录');
  function fakeWin(opts) {
    const s = opts || {};
    const sent = [];
    const onceCalls = [];
    return {
      onceCalls: onceCalls,
      sent: sent,
      loadCb: null,
      webContents: {
        isLoading: function () { return !!s.loading; },
        send: function (ch, payload) { sent.push({ ch: ch, p: payload }); },
        once: function (ev, cb) { onceCalls.push(ev); this.loadCb = cb; s.loadCb = cb; },
      },
      isDestroyed: function () { return !!s.destroyed; },
      isFocused: function () { return !!s.focused; },
      _s: s,
    };
  }
  const evtStart = { type: 'start', platform: 'feishu', label: '飞书会议', startTs: new Date(2026, 11, 27, 14, 5, 0).getTime(), detectedTs: 999 };
  {
    const w = fakeWin({ focused: true });
    let balloons = 0;
    const hint = MH.createMeetingHint({ getWindow: () => w, showMain: () => {}, showBalloon: () => { balloons++; return true; } });
    eq('主窗口聚焦：不弹气泡，交渲染层页内确认框', [hint.onEvent(evtStart), balloons], [false, 0]);
  }
  {
    const w = fakeWin({ focused: false });
    const balloons = [];
    let shown = 0;
    const hint = MH.createMeetingHint({ getWindow: () => w, showMain: () => { shown++; }, showBalloon: (b) => { balloons.push(b); return true; } });
    const res = hint.onEvent(evtStart);
    ok('未聚焦（最小化/隐藏到托盘/被遮挡）：弹托盘气泡，标题「检测到会议」+ 平台 + 约开始时间 + 点击记录',
      res === true && balloons.length === 1 && balloons[0].title === '检测到会议' && balloons[0].content.indexOf('飞书会议') !== -1 && balloons[0].content.indexOf('14:05') !== -1 && balloons[0].content.indexOf('点击记录会议') !== -1, balloons);
    eq('点击前不恢复窗口、不发送记录请求', [shown, w.sent.length], [0, 0]);
    balloons[0].onClick();
    ok('点击气泡：恢复主窗口并通知渲染层打开添加会议预填（wb-meeting-watch:record）',
      shown === 1 && w.sent.length === 1 && w.sent[0].ch === 'wb-meeting-watch:record' && w.sent[0].p.platform === 'feishu' && w.sent[0].p.label === '飞书会议' && w.sent[0].p.startTs === evtStart.startTs, w.sent);
  }
  {
    const w = fakeWin({ focused: false });
    let balloons = 0;
    const hint = MH.createMeetingHint({ getWindow: () => w, showMain: () => {}, showBalloon: () => { balloons++; return false; } });
    eq('托盘气泡不可用（显示失败）：返回 false 让渲染层保留页内确认框兜底', [hint.onEvent(evtStart), balloons, w.sent.length], [false, 1, 0]);
  }
  {
    const w = fakeWin({ focused: false });
    let balloons = 0;
    const hint = MH.createMeetingHint({ getWindow: () => w, showMain: () => {}, showBalloon: () => { balloons++; return true; } });
    eq('end 事件不弹气泡', [hint.onEvent({ type: 'end', platform: 'feishu', startTs: 1, endTs: 2 }), balloons], [false, 0]);
    eq('窗口不存在/已销毁：不弹气泡', [MH.createMeetingHint({ getWindow: () => null, showBalloon: () => { balloons++; return true; } }).onEvent(evtStart), MH.createMeetingHint({ getWindow: () => fakeWin({ destroyed: true, focused: false }), showBalloon: () => { balloons++; return true; } }).onEvent(evtStart), balloons], [false, false, 0]);
  }
  await (async function () {
    const s = { focused: false, loading: true };
    const w = fakeWin(s);
    let clicked = null;
    let shown = 0;
    const hint = MH.createMeetingHint({ getWindow: () => w, showMain: () => { shown++; }, showBalloon: (b) => { clicked = b; return true; } });
    hint.onEvent(evtStart);
    clicked.onClick();
    eq('窗口重建/加载中：点击气泡先显示窗口，等 did-finish-load 再发送记录请求', [shown, w.onceCalls.join(','), w.sent.length], [1, 'did-finish-load', 0]);
    s.loading = false;
    if (typeof s.loadCb === 'function') s.loadCb();
    await sleep(130);
    ok('加载完成后自动补发 record（startTs/platform/label 保持）', w.sent.length === 1 && w.sent[0].ch === 'wb-meeting-watch:record' && w.sent[0].p.startTs === evtStart.startTs && w.sent[0].p.platform === 'feishu', w.sent);
  })();
  {
    const w = fakeWin({ focused: false });
    eq('fmtTime 输出本地 HH:mm', MH.fmtTime(new Date(2026, 11, 27, 9, 7, 0).getTime()), '09:07');
  }

  console.log('\n===== 会议监测纯逻辑用例 =====');
  console.log(fail ? fail + ' 项失败 / ' + (pass + fail) : '全部通过：' + pass + ' 项');
  process.exit(fail ? 1 : 0);
})().catch(function (e) {
  console.log('FAIL 用例执行异常 → ' + (e && e.stack));
  process.exit(1);
});
