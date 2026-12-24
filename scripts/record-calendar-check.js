'use strict';

/**
 * 完成情况 / 改期记录 / 日历台账 / 会议导出 / 子版块 纯逻辑用例（Node，临时目录，不弹窗口）
 * ---------------------------------------------------------------
 * 运行：node scripts/record-calendar-check.js（登记进 npm run check）
 * 覆盖：lifecycle-record 完成判定（按时/超期 N 天/未完成超期）与改期历史规范化；
 *       pin 改期 movePin（保留 doneAt/历史、目标日期已占用拒绝）、setPinDone 写 doneAt；
 *       todos createdAt/doneAt、改名保留时间戳、次日归档 visibleTodos；
 *       calendar-model 会议规范化/状态/导出的 Markdown/事件派生/搜索筛选/月历网格（周一起始）；
 *       meeting-io 单条与批量导出（扩展名、重名加序号、取消、错误、上限）；
 *       subsection-model 名称校验/归属判定 + project/model.normalizeProject 保留 subsections；
 *       store.migrate 规范化 meetings 且二次幂等。
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const REC = require(path.join(ROOT, 'src', 'modules', 'home', 'lifecycle-record.js'));
const Pins = require(path.join(ROOT, 'src', 'modules', 'home', 'lifecycle-pins.js'));
const Todos = require(path.join(ROOT, 'src', 'modules', 'home', 'todos-model.js'));
const CM = require(path.join(ROOT, 'src', 'modules', 'calendar', 'calendar-model.js'));
const MIO = require(path.join(ROOT, 'lib', 'meeting-io.js'));
const Sub = require(path.join(ROOT, 'src', 'modules', 'project', 'subsection-model.js'));
const PM = require(path.join(ROOT, 'src', 'modules', 'project', 'model.js'));
const store = require(path.join(ROOT, 'lib', 'store.js'));

let pass = 0;
let fail = 0;
function ok(name, cond, detail) {
  if (cond) { pass++; console.log('  ok  ' + name); }
  else { fail++; console.log('  FAIL ' + name + (detail === undefined ? '' : ' → ' + JSON.stringify(detail))); }
}
function eq(name, actual, expected) { ok(name, JSON.stringify(actual) === JSON.stringify(expected), { actual, expected }); }
function section(t) { console.log('[' + t + ']'); }
function stamp(y, m, d, h, mi) { return new Date(y, m - 1, d, h || 0, mi || 0, 0, 0).toISOString(); }

(async function main() {
  // ---------- 1. 完成情况判定 ----------
  section('1 lifecycle-record 完成情况 / 改期描述');
  const at = stamp(2026, 3, 12, 9, 5);
  eq('localParts 拆本地日期与 HH:mm', REC.localParts(at), { date: '2026-03-12', time: '09:05', label: '2026-03-12 09:05' });
  eq('localParts 非法时间戳返回 null', REC.localParts('bad'), null);
  eq('计划当天完成 → 按时', REC.completionOf('2026-03-12', true, stamp(2026, 3, 12, 23, 59), '2026-03-20').label, '按时完成');
  eq('计划当天完成 short=按时', REC.completionOf('2026-03-12', true, at, '2026-03-20').short, '按时');
  const late = REC.completionOf('2026-03-10', true, at, '2026-03-20');
  eq('晚 2 天完成 → 超期 2 天完成 / short', [late.label, late.short, late.days, late.onTime, late.state], ['超期 2 天完成', '超期2天', 2, false, 'done']);
  eq('已完成但缺 doneAt 不误判为超期', REC.completionOf('2026-03-10', true, '', '2026-03-20').label, '已完成');
  eq('未完成且过计划日 → 已超期 N 天', REC.completionOf('2026-03-10', false, '', '2026-03-12').label, '已超期 2 天');
  eq('计划当天未完成 → 进行中', REC.completionOf('2026-03-12', false, '', '2026-03-12').label, '进行中');
  eq('未来未完成 → 未开始', REC.completionOf('2026-03-20', false, '', '2026-03-12').label, '未开始');

  // ---------- 2. 改期历史规范化 ----------
  section('2 改期历史规范化 / 追加 / 描述');
  const rawHist = [
    { at: stamp(2026, 3, 2, 10, 0), from: '2026-03-20', to: '2026-03-22' },
    { at: 'bad', from: '2026-03-20', to: '2026-03-22' },
    { at: stamp(2026, 3, 1, 9, 0), from: '2026-03-20', to: '2026-03-20' },
    { at: stamp(2026, 3, 1, 9, 0), from: '2026-03-18', to: '2026-03-20' },
  ];
  const pinHist = REC.normalizeReschedules(rawHist, 'pin');
  eq('pin 改期记录：丢弃非法与未变化项、按 at 升序', pinHist.map((r) => r.from + '>' + r.to), ['2026-03-18>2026-03-20', '2026-03-20>2026-03-22']);
  const itemHist = REC.normalizeReschedules([
    { at: stamp(2026, 3, 2, 8, 0), fromStart: '2026-03-01', fromEnd: '2026-03-05', toStart: '2026-03-02', toEnd: '2026-03-06' },
    { at: stamp(2026, 3, 3, 8, 0), fromStart: '2026-03-02', fromEnd: '2026-03-06', toStart: '2026-03-06', toEnd: '2026-03-02' },
    { at: stamp(2026, 3, 3, 8, 0), fromStart: '2026-03-02', fromEnd: '2026-03-06', toStart: '2026-03-02', toEnd: '2026-03-06' },
  ], 'item');
  eq('item 改期记录：丢弃结束早于开始与未变化项', itemHist.length, 1);
  const many = [];
  for (let i = 0; i < 205; i++) many.push({ at: stamp(2026, 1, 1, 0, i), from: '2026-02-01', to: '2026-02-02' });
  const capped = REC.normalizeReschedules(many, 'pin');
  ok('改期历史最多保留 200 条（丢最旧保最新）', capped.length === 200 && capped[0].at === many[5].at && capped[199].at === many[204].at);
  const appended = REC.appendReschedule(pinHist, REC.pinRecord(stamp(2026, 3, 3, 9, 0), '2026-03-22', '2026-03-25'), 'pin');
  ok('appendReschedule 追加并重新规范化', appended.length === 3 && appended[2].to === '2026-03-25');
  const itemRec = REC.itemRecord(stamp(2026, 3, 4, 8, 0), '2026-03-01', '2026-03-05', '2026-03-02', '2026-03-08');
  eq('describeRecord(item) 含时间与起止变化', REC.describeRecord(itemRec, 'item'), '2026-03-04 08:00 记录：计划 2026-03-01~2026-03-05 → 2026-03-02~2026-03-08');
  ok('describeRecord(pin) 含时间与起止', REC.describeRecord(REC.pinRecord(at, '2026-03-10', '2026-03-12'), 'pin').indexOf('记录：计划 2026-03-10 → 2026-03-12') !== -1);

  // ---------- 3. pin 新字段与改期 ----------
  section('3 pin doneAt / 改期 movePin');
  const pins0 = [
    { date: '2026-03-10', name: '样件评审', done: true, doneAt: at, reschedules: [{ at: stamp(2026, 3, 1, 9, 0), from: '2026-03-08', to: '2026-03-10' }] },
    { date: '2026-03-15', name: '首件', done: false },
  ];
  const normPins = Pins.normalizePins(pins0);
  ok('cleanPin 保留 done 时的 doneAt 与改期历史', normPins[0].doneAt === at && normPins[0].reschedules.length === 1);
  ok('cleanPin 未完成项丢弃 doneAt 与空历史', !('doneAt' in normPins[1]) && !('reschedules' in normPins[1]));
  const pinnedAgain = Pins.setPinDone(Pins.normalizePins([{ date: '2026-03-15', name: '首件', done: false }]), '2026-03-15', true, at);
  ok('setPinDone 完成写 doneAt', pinnedAgain[0].done === true && pinnedAgain[0].doneAt === at);
  const undone = Pins.setPinDone(normPins, '2026-03-10', false, at);
  ok('setPinDone 取消完成清 doneAt 并保留历史', undone[0].done === false && !('doneAt' in undone[0]) && undone[0].reschedules.length === 1);
  const moved = Pins.movePin(normPins, '2026-03-10', '2026-03-12', REC.pinRecord(stamp(2026, 3, 5, 9, 0), '2026-03-10', '2026-03-12'));
  const movedPin = Pins.findPin(moved, '2026-03-12');
  ok('movePin 移到新日期：旧日期移除、保留 done/doneAt/历史并追加记录', !Pins.findPin(moved, '2026-03-10') && movedPin && movedPin.name === '样件评审' && movedPin.done === true && movedPin.doneAt === at && movedPin.reschedules.length === 2 && movedPin.reschedules[1].to === '2026-03-12');
  ok('movePin 目标日期已有 pin：整表不变（不覆盖）', JSON.stringify(Pins.movePin(normPins, '2026-03-10', '2026-03-15', null)) === JSON.stringify(normPins));
  ok('movePin 同日期或非法日期：返回原表', JSON.stringify(Pins.movePin(normPins, '2026-03-10', '2026-03-10', null)) === JSON.stringify(normPins) && JSON.stringify(Pins.movePin(normPins, 'bad', '2026-03-12', null)) === JSON.stringify(normPins));
  const pinsA = { date: '2026-03-10', name: '重复', done: true, doneAt: at, reschedules: [{ at: stamp(2026, 3, 1, 9, 0), from: '2026-03-08', to: '2026-03-10' }] };
  ok('normalizePins 幂等（保留新字段）', JSON.stringify(Pins.normalizePins([pinsA])) === JSON.stringify(Pins.normalizePins(Pins.normalizePins([pinsA]))));

  // ---------- 4. 待办时间戳与次日归档 ----------
  section('4 待办 createdAt / doneAt / 次日归档');
  const made = Todos.addTodo([], '  写周报  ', 'td_x', at);
  eq('addTodo 记录 createdAt 且 trim/置顶', made[0], { id: 'td_x', text: '写周报', done: false, createdAt: at });
  const doneAt2 = stamp(2026, 3, 12, 18, 30);
  const toggled = Todos.toggleTodo(made, 'td_x', true, doneAt2);
  eq('toggleTodo 完成写 doneAt', toggled[0].doneAt, doneAt2);
  const renamed = Todos.renameTodo(toggled, 'td_x', '写周报改名');
  eq('renameTodo 改名保留 createdAt/doneAt（回归）', [renamed[0].text, renamed[0].createdAt, renamed[0].doneAt], ['写周报改名', at, doneAt2]);
  eq('toggleTodo 取消完成清 doneAt', 'doneAt' in Todos.toggleTodo(toggled, 'td_x', false, at)[0], false);
  const withBad = Todos.normalizeTodos([{ id: 'a', text: '旧', done: false, doneAt: doneAt2 }]);
  ok('normalizeTodos 未完成项丢弃 doneAt', !('doneAt' in withBad[0]));
  const list = [
    { id: 'y', text: '昨天完成', done: true, doneAt: stamp(2026, 3, 11, 20, 0) },
    { id: 't', text: '今天完成', done: true, doneAt: stamp(2026, 3, 12, 10, 0) },
    { id: 'u', text: '未完成', done: false },
  ];
  eq('visibleTodos 隐藏昨天完成的待办、保留今天完成的', Todos.visibleTodos(list, '2026-03-12').map((t) => t.id), ['t', 'u']);
  ok('isArchived 当天完成 false、次日 true、未完成 false', !Todos.isArchived(list[1], '2026-03-12') && Todos.isArchived(list[1], '2026-03-13') && !Todos.isArchived(list[2], '2026-03-13'));
  ok('无 doneAt 的已完成旧待办不归档', !Todos.isArchived({ id: 'z', text: '旧完成', done: true }, '2026-03-13'));

  // ---------- 5. 日历模型：会议 ----------
  section('5 会议规范化 / 状态 / Markdown / 文件名');
  const mt = CM.normalizeMeetings([
    { id: 'm1', title: ' 项目周会 ', type: 'video', start: '2026-03-12 10:00', end: '2026-03-12 11:00', place: ' 腾讯会议 ', attendees: '张三', projectId: 'p1', notes: '结论', notesAt: at, createdAt: at },
    { id: 'm1', title: '重复 id', start: '2026-03-12 09:00' },
    { title: '', start: '2026-03-12 09:00' },
    { title: '结束早于开始', start: '2026-03-12 10:00', end: '2026-03-12 09:00' },
    { title: '日期非法', start: '2026-02-30 10:00' },
  ]);
  ok('normalizeMeetings 丢弃空标题/非法开始，type 仅 video/offline，去重 id', mt.length === 3 && mt[0].id === 'm1' && mt[0].type === 'video' && mt[1].id === 'm1_2' && mt[0].place === '腾讯会议');
  eq('normalizeMeetings 结束早于开始归一为等于开始、缺省 offline', [mt[1].end, mt[1].type, mt[2].end], ['2026-03-12 09:00', 'offline', '2026-03-12 10:00']);
  ok('normalizeMeetings 空纪要丢弃 notesAt', !mt[2].notesAt && mt[2].notes === '');
  ok('sameMeetings 同内容 true、不同 false', CM.sameMeetings(mt, JSON.parse(JSON.stringify(mt))) && !CM.sameMeetings(mt, mt.slice(0, 2)));
  eq('meetingStatus 已写纪要', CM.meetingStatus(mt[0], '2026-03-12 12:00').code, 'noted');
  eq('meetingStatus 进行中', CM.meetingStatus({ start: '2026-03-12 10:00', end: '2026-03-12 11:00', notes: '' }, '2026-03-12 10:30').code, 'ongoing');
  eq('meetingStatus 未开始', CM.meetingStatus(mt[1], '2026-03-12 08:00').code, 'upcoming');
  eq('meetingStatus 已结束未写纪要 → 待写纪要', CM.meetingStatus(mt[2], '2026-03-12 12:00').label, '待写纪要');
  const md = CM.meetingMarkdown(mt[0], '冒烟项目');
  ok('meetingMarkdown 含标题/类型/时间/地点/参会人/关联项目/纪要', md.indexOf('# 项目周会') === 0 && md.indexOf('- 类型：视频会议') !== -1 && md.indexOf('- 时间：2026-03-12 10:00 ~ 2026-03-12 11:00') !== -1 && md.indexOf('腾讯会议') !== -1 && md.indexOf('- 关联项目：冒烟项目') !== -1 && md.indexOf('## 会议纪要\n\n结论') !== -1);
  eq('exportFileName 日期_标题.md 并清理非法字符', CM.exportFileName({ start: '2026-03-12 10:00', title: 'a/b:c*?' }), '2026-03-12_a_b_c__.md');

  // ---------- 6. 日历事件派生 / 筛选 / 月历 ----------
  section('6 台账事件派生 / 搜索筛选 / 月历网格');
  const data = {
    projects: [{
      id: 'p1', name: '项目A',
      lifecycle: {
        stages: [{ id: 's1', name: '设计', start: '2026-03-01', end: '2026-03-20' }],
        items: [
          { id: 'i1', name: '人机', desc: '设计检查', start: '2026-03-01', end: '2026-03-10', status: 'done', doneAt: stamp(2026, 3, 12, 9, 30) },
          { id: 'i2', name: '法规', start: '2026-03-01', end: '2026-03-09', status: 'todo' },
        ],
        pins: [
          { date: '2026-03-08', name: '样件评审', done: true, doneAt: stamp(2026, 3, 8, 16, 0) },
          { date: '2026-03-06', name: '首件', done: false },
        ],
      },
    }],
    todos: [
      { id: 'td1', text: '联系模具厂', done: true, createdAt: stamp(2026, 3, 5, 8, 0), doneAt: stamp(2026, 3, 6, 17, 45) },
      { id: 'td2', text: '整理 DFM', done: false, createdAt: stamp(2026, 3, 7, 9, 0) },
    ],
    meetings: [
      { id: 'm1', title: '项目周会', type: 'video', start: '2026-03-12 10:00', end: '2026-03-12 11:00', place: '腾讯会议', attendees: '张三、李四', notes: '确认 DFM 节点', projectId: 'p1' },
    ],
  };
  const evs = CM.buildEvents(data, '2026-03-12');
  const byId = {};
  evs.forEach((e) => { byId[e.id] = e; });
  ok('派生交付物计划完成 + 实际完成（超期 2 天、标超期完成）', byId['item-plan:p1:i1'].date === '2026-03-10' && byId['item-plan:p1:i1'].statusText === '超期 2 天完成' && byId['item-done:p1:i1'] && byId['item-done:p1:i1'].date === '2026-03-12' && byId['item-done:p1:i1'].time === '09:30' && byId['item-done:p1:i1'].stateKey === 'late');
  ok('未完成已过计划日 → 已超期 / stateKey overdue', byId['item-plan:p1:i2'].statusText === '已超期 3 天' && byId['item-plan:p1:i2'].stateKey === 'overdue' && !byId['item-done:p1:i2']);
  ok('pin 计划与完成事件（按时）', byId['pin-plan:p1:2026-03-08'].statusText === '按时完成' && byId['pin-done:p1:2026-03-08'] && byId['pin-done:p1:2026-03-08'].time === '16:00');
  ok('pin 未完成已超期', byId['pin-plan:p1:2026-03-06'].statusText === '已超期 6 天' && byId['pin-plan:p1:2026-03-06'].stateKey === 'overdue');
  ok('阶段开始/结束事件', byId['stage-start:p1:s1'].date === '2026-03-01' && byId['stage-end:p1:s1'].date === '2026-03-20' && byId['stage-start:p1:s1'].statusText === '进行中');
  ok('待办创建与完成事件（含时间）', byId['todo-create:td1'].date === '2026-03-05' && byId['todo-done:td1'].date === '2026-03-06' && byId['todo-done:td1'].time === '17:45' && byId['todo-create:td2'].projectName === '全局');
  ok('会议事件（类型、时间、待写/已写纪要状态）', byId['meeting:m1'].kind === 'meeting' && byId['meeting:m1'].time === '10:00' && byId['meeting:m1'].projectId === 'p1' && byId['meeting:m1'].statusText === '已写纪要');
  ok('事件按日期时间倒序（含时间的当天排最前）', evs[0].date >= evs[evs.length - 1].date && evs.findIndex((e) => e.id === 'meeting:m1') < evs.findIndex((e) => e.id === 'pin-plan:p1:2026-03-08'));
  ok('搜索纪要正文/参会人命中会议', CM.filterEvents(evs, { q: 'dfm' }).map((e) => e.id).indexOf('meeting:m1') !== -1 && CM.filterEvents(evs, { q: '张三' }).length === 1);
  ok('按类型 / 项目 / 全局 / 状态筛选', CM.filterEvents(evs, { kind: 'pin' }).every((e) => e.kind === 'pin') && CM.filterEvents(evs, { kind: 'pin' }).length === 3 && CM.filterEvents(evs, { projectId: 'p1' }).every((e) => e.projectId === 'p1') && CM.filterEvents(evs, { projectId: '__global' }).every((e) => !e.projectId) && CM.filterEvents(evs, { state: 'late' }).map((e) => e.id).sort().join(',') === 'item-done:p1:i1,item-plan:p1:i1');
  ok('空筛选返回全部、无命中返回空', CM.filterEvents(evs, {}).length === evs.length && CM.filterEvents(evs, { q: '不存在关键字' }).length === 0);
  const weeks = CM.monthGrid(2026, 3, evs, '2026-03-12');
  const flat = [].concat.apply([], weeks);
  ok('月历网格周一起始：首格为 2026-02-23、每行 7 天、完整 42 格', weeks.length === 6 && weeks.every((w) => w.length === 7) && flat[0].date === '2026-02-23' && flat[41].date === '2026-04-05');
  const d12 = flat.filter((c) => c.date === '2026-03-12')[0];
  ok('月历日格标记 inMonth / isToday 并挂载当天事件', flat.filter((c) => c.date === '2026-03-01')[0].inMonth === true && flat[0].inMonth === false && d12.isToday === true && d12.day === 12 && d12.events.some((e) => e.id === 'meeting:m1') && d12.events.some((e) => e.id === 'item-done:p1:i1') && flat.filter((c) => c.date === '2026-03-07')[0].events.some((e) => e.id === 'todo-create:td2'));
  // 源数据改了日历自动跟随（不存副本）
  data.projects[0].lifecycle.items[1].status = 'done';
  data.projects[0].lifecycle.items[1].doneAt = stamp(2026, 3, 9, 12, 0);
  data.meetings[0].notes = '';
  const evs2 = CM.buildEvents(data, '2026-03-12');
  ok('源数据完成后事件即时变化：新增完成事件、状态改按时、会议待写纪要', evs2.some((e) => e.id === 'item-done:p1:i2') && evs2.filter((e) => e.id === 'item-plan:p1:i2')[0].stateKey === 'ontime' && evs2.filter((e) => e.id === 'meeting:m1')[0].statusText === '待写纪要');
  ok('删除项目/清空数据时无事件且不抛错', CM.buildEvents({}, '2026-03-12').length === 0 && CM.buildEvents(null, '2026-03-12').length === 0);

  // ---------- 7. 会议导出（主进程文件能力） ----------
  section('7 meeting-io 单条 / 批量导出');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-record-calendar-'));
  let dlgMode = 'save';
  const fakeDialog = {
    showSaveDialog: async (_win, opts) => {
      if (dlgMode === 'throw') throw new Error('dialog broken');
      if (dlgMode === 'cancel') return { canceled: true };
      return { canceled: false, filePath: path.join(tmpDir, dlgMode === 'noext' ? '导出纪要' : '会议.md') };
    },
    showOpenDialog: async () => {
      if (dlgMode === 'throw-batch') throw new Error('batch broken');
      if (dlgMode === 'cancel-batch') return { canceled: true, filePaths: [] };
      return { canceled: false, filePaths: [tmpDir] };
    },
  };
  const io = MIO.createMeetingIo({ fs, path, dialog: fakeDialog, defaultDir: tmpDir });
  ok('safeFileName 清理非法字符、确保 .md 结尾且不过长', MIO.safeFileName('a/b:c*?.md') === 'a_b_c__.md' && MIO.safeFileName('x'.repeat(200)).endsWith('.md') && MIO.safeFileName('x'.repeat(200)).length <= 120 && MIO.safeFileName('') === '会议纪要.md');
  dlgMode = 'save';
  const s1 = await io.exportSingle({ text: '# 周会\n\n纪要', fileName: '会议.md' });
  ok('单条导出成功写文件', s1.ok === true && s1.path === path.join(tmpDir, '会议.md') && fs.readFileSync(s1.path, 'utf8') === '# 周会\n\n纪要');
  dlgMode = 'noext';
  const s2 = await io.exportSingle({ text: 'x', fileName: '纪要' });
  ok('保存路径无扩展名时自动补 .md、覆盖同名', s2.ok === true && s2.path === path.join(tmpDir, '导出纪要.md') && fs.existsSync(s2.path));
  ok('空文本 / 无文本拒绝导出', (await io.exportSingle({ text: '   ' })).ok === false && (await io.exportSingle({})).error === '没有可导出的纪要内容');
  dlgMode = 'cancel';
  ok('单条取消返回 ok+canceled 不落盘', JSON.stringify(await io.exportSingle({ text: 'x' })) === JSON.stringify({ ok: true, canceled: true }));
  dlgMode = 'throw';
  ok('单条对话框异常返回可读错误', (await io.exportSingle({ text: 'x' })).ok === false && (await io.exportSingle({ text: 'x' })).error === 'dialog broken');
  dlgMode = 'batch';
  const b1 = await io.exportBatch({ files: [{ fileName: '2026-03-12_周会.md', text: 'A' }, { fileName: '2026-03-12_周会.md', text: 'B' }, { fileName: '坏/名:字', text: 'C' }, { fileName: '空', text: '  ' }] });
  ok('批量导出：有效项各写一个文件、重名自动加 (2)、空文本跳过', b1.ok === true && b1.count === 3 && fs.readFileSync(path.join(tmpDir, '2026-03-12_周会.md'), 'utf8') === 'A' && fs.readFileSync(path.join(tmpDir, '2026-03-12_周会 (2).md'), 'utf8') === 'B' && fs.existsSync(path.join(tmpDir, '坏_名_字.md')));
  dlgMode = 'cancel-batch';
  ok('批量取消返回 ok+canceled', JSON.stringify(await io.exportBatch({ files: [{ fileName: 'a.md', text: 'A' }] })) === JSON.stringify({ ok: true, canceled: true }));
  dlgMode = 'throw-batch';
  ok('批量对话框异常返回可读错误', (await io.exportBatch({ files: [{ fileName: 'a.md', text: 'A' }] })).error === 'batch broken');
  ok('空列表 / 超过 300 条拒绝', (await io.exportBatch({ files: [] })).ok === false && (await io.exportBatch({ files: new Array(301).fill({ fileName: 'a.md', text: 'x' }) })).error === '一次最多导出 300 条会议');
  dlgMode = 'batch';
  const tooBig = await io.exportSingle({ text: 'x'.repeat(205 * 1024) });
  ok('超过 200KB 拒绝导出', tooBig.ok === false && tooBig.error === '纪要内容过大，无法导出');
  fs.rmSync(tmpDir, { recursive: true, force: true });

  // ---------- 8. 子版块模型 ----------
  section('8 子版块规范化 / 归属 / 名称校验 / 项目保留字段');
  const proj = {
    id: 'p1', name: '项目A',
    sections: [{ id: 'sec1', name: '前保' }, { id: 'sec2', name: '车门' }],
    subsections: [
      { id: 'ss1', section: 'sec1', name: '  2D图纸超长名字啊  ' },
      { id: 'ss2', section: 'sec1', name: '3D' },
      { id: 'ss1', section: 'sec2', name: '重复 id 丢弃' },
      { id: 'ss3', section: 'sec1', name: '   ' },
      null,
    ],
    tags: [
      { id: 't1', section: 'sec1', name: '标签1', subsection: 'ss1' },
      { id: 't2', section: 'sec1', name: '标签2', subsection: 'ss2' },
      { id: 't3', section: 'sec2', name: '标签3', subsection: 'ss2' },
      { id: 't4', section: 'sec1', name: '标签4' },
    ],
  };
  const subs = Sub.list(proj);
  ok('list 过滤非法项、trim、按 id 去重保序、名称截 10 字', subs.length === 2 && subs[0].id === 'ss1' && subs[0].name === '2D图纸超长名字啊'.slice(0, 10) && subs[1].name === '3D');
  ok('ofSection 只列本版块子版块', Sub.ofSection(proj, 'sec2').length === 0 && Sub.ofSection(proj, 'sec1').map((s) => s.id).join(',') === 'ss1,ss2');
  ok('subOfTag 有效归属返回子版块 id，跨版块/不存在/缺省返回空', Sub.subOfTag(proj, proj.tags[0]) === 'ss1' && Sub.subOfTag(proj, proj.tags[2]) === '' && Sub.subOfTag(proj, proj.tags[3]) === '' && Sub.subOfTag(proj, { section: 'sec1', subsection: 'nope' }) === '');
  eq('validateName 空名称拦截', Sub.validateName('   ', proj, 'sec1').error, '请填写子版块名称');
  eq('validateName 超过 10 字拦截', Sub.validateName('一二三四五六七八九十十一', proj, 'sec1').ok, false);
  ok('validateName 同版块重名拦截、其他版块可同名、改名排除自己', Sub.validateName('3D', proj, 'sec1').ok === false && Sub.validateName('3D', proj, 'sec2').ok === true && Sub.validateName('3D', proj, 'sec1', 'ss2').ok === true);
  eq('validateName trim 后作为保存值', Sub.validateName('  新组  ', proj, 'sec1').value, '新组');
  const np = PM.normalizeProject({ id: 'p1', subsections: [{ id: 'ss1', section: 'sec1', name: 'A' }, null, 'bad'] });
  ok('normalizeProject 保留 subsections 对象项并过滤非法项', JSON.stringify(np.subsections) === JSON.stringify([{ id: 'ss1', section: 'sec1', name: 'A' }]));

  // ---------- 9. store.migrate 规范化 meetings ----------
  section('9 store.migrate meetings 规范化与幂等');
  const base = store.migrate({ version: 4, settings: {}, projects: [], layout: { home: { panels: {} } } }).data;
  const dirty = JSON.parse(JSON.stringify(base));
  dirty.meetings = [
    { id: 'm1', title: '周会', type: 'video', start: '2026-03-12 10:00', end: '2026-03-12 09:00' },
    { title: '', start: '2026-03-12 10:00' },
    'bad',
  ];
  const mig = store.migrate(dirty);
  ok('migrate 规范化 data.meetings（丢弃非法项并置 changed）', mig.changed === true && mig.data.meetings.length === 1 && mig.data.meetings[0].end === '2026-03-12 10:00' && mig.data.meetings[0].type === 'video');
  const mig2 = store.migrate(JSON.parse(JSON.stringify(mig.data)));
  ok('migrate 对规范化后的 meetings 幂等（不置 changed）', mig2.changed === false);

  fs.rmSync(path.join(os.tmpdir(), 'wb-dummy'), { recursive: true, force: true });
  console.log(fail ? fail + ' 项失败 / ' + (pass + fail) : '全部通过：' + pass + ' 项');
  process.exit(fail ? 1 : 0);
})().catch((e) => {
  console.log('FAIL 用例执行异常 → ' + (e && e.stack));
  process.exit(1);
});
