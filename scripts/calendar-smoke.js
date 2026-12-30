'use strict';

/**
 * 日历 / 会议 / 子版块 / 首页完成标识 · Electron 冒烟（真实窗口，show:false，临时目录）
 * ---------------------------------------------------------------
 * 验证：日历模块挂载（月历 7 列、今天高亮、事件 chip）；台账列表与搜索/类型/项目/状态筛选；
 *       添加会议 → 落盘 → 列表/月历可见 → 编辑改纪要 → 单条导出（主进程 IPC 桩收到 Markdown）→
 *       删除会议二次确认；批量导出筛选会议；待办次日归档（首页侧栏不显示、日历仍可搜索）；
 *       参会人「截图识别」入口与弹窗流程（截屏失败提示 → 框选 → 确认清单/未入会警告 → 合并进参会人）；
 *       会议开始监测提示（主进程事件 → 检测到会议确认框 → 记录会议切日历预填开始/类型/地点；忽略与结束事件不落盘）；
 *       交付物/标记完成情况标签（按时 / 超期 N 天）；子版块新增/改名/标签归入/删除回主版块。
 * 运行：node scripts/calendar-smoke.js
 */
require('./smoke-stdio');
if (require('./smoke-stdio').relaunch(__filename)) return;
const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-calendar-smoke-'));
process.env.WB_DATA_DIR = path.join(tmpRoot, 'data');
const store = require('../lib/store');
const inst = store.init({ getPath: () => process.env.WB_DATA_DIR });
const LM = require('../src/modules/home/lifecycle-model');
const D = require('../src/modules/home/lifecycle-dates');
const treePreset = require('../lib/tree-preset');
const PI = require('../lib/project-index');
app.on('window-all-closed', () => {});

const today = D.todayStr();
const add = (n) => D.addDays(today, n);
const stampAt = (ymd, h, mi) => { const p = ymd.split('-').map(Number); return new Date(p[0], p[1] - 1, p[2], h || 0, mi || 0).toISOString(); };
const seed = store.defaultData();
seed.settings.standardTrees = treePreset.defaultStandardTrees();
seed.settings.template16949 = { groups: [{ id: 'gA', code: 'A', name: '甲类' }], items: [{ id: 'it1', groupId: 'gA', name: '人机', desc: '检查', enabled: true, paths: {} }] };
const lc = LM.buildLifecycle(seed.settings.template16949, today, 't_a');
lc.stages = [{ id: 's1', name: '设计', start: add(-40), end: add(20), color: LM.STAGE_PALETTE[0] }];
lc.items = [
  { id: 'i_late', groupId: 'gA', name: '超期交付物', desc: '设计检查', start: add(-10), end: add(-2), status: 'done', doneAt: stampAt(today, 9, 30), path: '' },
  { id: 'i_open', groupId: 'gA', name: '进行中交付物', desc: '', start: add(-3), end: add(5), status: 'todo', path: '' },
];
lc.pins = [
  { date: add(-3), name: '样件评审', done: true, doneAt: stampAt(today, 8, 0), reschedules: [] },
  { date: add(2), name: '首件确认', done: false },
];
const proj = { id: 'p1', name: '烟雾项目', customer: '北汽', status: 'doing', createdAt: 1, fields: [], stages: [], links: [], sections: [{ id: 'sec1', name: '前保' }, { id: 'sec2', name: '车门' }], tags: [{ id: 't1', section: 'sec1', name: '标签一', index: 'tag_one', path: 'D:\\nonexistent', createdAt: 1 }], rootPath: '', lifecycle: lc };
seed.projects = [proj];
seed.activeProjectId = 'p1';
seed.todos = [
  { id: 'td_old', text: '昨天完成待办', done: true, createdAt: stampAt(add(-1), 9, 0), doneAt: stampAt(add(-1), 18, 0) },
  { id: 'td_today', text: '今天完成待办', done: true, createdAt: stampAt(today, 9, 0), doneAt: stampAt(today, 10, 0) },
  { id: 'td_open', text: '未完成待办', done: false, createdAt: stampAt(today, 11, 0) },
];
seed.meetings = [];
inst.save(seed);

let win = null;
const errors = [];
const results = [];
let failed = 0;
function check(name, ok, detail) {
  results.push({ name, ok: !!ok });
  if (!ok) failed++;
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok || !detail ? '' : '  · ' + detail));
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function run(js) { return win.webContents.executeJavaScript(js, true); }
async function waitFor(fn, ms) {
  const deadline = Date.now() + (ms || 6000);
  while (Date.now() < deadline) {
    try { const v = await fn(); if (v) return v; } catch (_) {}
    await sleep(70);
  }
  return null;
}
function disk() { return JSON.parse(fs.readFileSync(inst.file, 'utf8')); }
function count(sel) { return run(`document.querySelectorAll(${JSON.stringify(sel)}).length`); }
function click(sel) { return run(`(function(){ var n=document.querySelector(${JSON.stringify(sel)}); if(!n||n.disabled) return false; ['mousedown','mouseup','click'].forEach(function(t){ n.dispatchEvent(new MouseEvent(t,{bubbles:true,cancelable:true,button:0})); }); return true; })()`); }
function setVal(sel, value, evt) { return run(`(function(){ var n=document.querySelector(${JSON.stringify(sel)}); if(!n) return false; n.value=${JSON.stringify(value)}; n.dispatchEvent(new Event(${JSON.stringify(evt || 'input')},{bubbles:true})); return true; })()`); }
function dlgTitle() { return run("(function(){ var ds=document.querySelectorAll('.wb-dialog'); var d=ds[ds.length-1]; var n=d ? d.querySelector('.wb-dialog-title') : null; return n ? n.textContent : ''; })()"); }
function dlgErr() { return run("(function(){ var ds=document.querySelectorAll('.wb-dialog'); var d=ds[ds.length-1]; var n=d ? d.querySelector('.lc-form-err:not([hidden])') : null; return n ? n.textContent : ''; })()"); }
function clickDlgBtn(label) { return run(`(function(){ var ds=document.querySelectorAll('.wb-dialog'); var d=ds[ds.length-1]; if(!d) return false; var bs=[].slice.call(d.querySelectorAll('.wb-dialog-foot button')); var b=bs.filter(function(x){ return x.textContent.trim()===${JSON.stringify(label)}; })[0]; if(!b) return false; b.click(); return true; })()`); }
function clickDlgPrimary() { return run("(function(){ var ds=document.querySelectorAll('.wb-dialog'); var d=ds[ds.length-1]; if(!d) return false; var bs=d.querySelectorAll('.wb-dialog-foot button'); if(!bs.length) return false; bs[bs.length-1].click(); return true; })()"); }
async function dialogClosed() { return !!(await waitFor(async () => (await count('.wb-dialog')) === 0, 4000)); }
async function addSubViaUi(name) {
  await click('.proj-sec[data-section="sec1"] .proj-sub-add');
  if (!(await waitFor(async () => (await dlgTitle()) === '添加子版块', 3000))) return false;
  await run(`(function(){var n=document.querySelector('.wb-dialog .lc-input');n.value=${JSON.stringify(name)};n.dispatchEvent(new Event('input',{bubbles:true}));})()`);
  await clickDlgPrimary();
  return !!(await waitFor(async () => (disk().projects[0].subsections || []).some((s) => s && s.name === name), 4000));
}
let exportCalls = [];
let exportMode = 'single-ok';

ipcMain.handle('store:load', () => inst.load());
ipcMain.handle('store:save', (_e, payload) => inst.save(payload));
ipcMain.handle('wb-tree:default-seed', () => ({ ok: true, seed: treePreset.defaultTreeSeed() }));
let dirProbeStatus = 'missing';
let lastDirProbe = null;
ipcMain.handle('wb-project:dirs-have-files', async (_e, rootPath, relPaths, options) => {
  lastDirProbe = { rootPath, relPaths, options };
  return (Array.isArray(relPaths) ? relPaths : []).map(() => dirProbeStatus);
});
ipcMain.handle('wb-project:read-project-index', (_e, rootPath) => PI.readIndex(rootPath));
ipcMain.handle('wb-project:write-project-index', (_e, rootPath, sections, opts) => PI.writeIndex(rootPath, sections, opts));
ipcMain.handle('wb-project:open-path', async () => ({ ok: true }));
ipcMain.handle('wb-project:ensure-index', async () => ({ ok: true }));
ipcMain.handle('wb-project:path-info', async () => ({ exists: true, isDirectory: true }));
ipcMain.handle('wb-calendar:export-meeting', async (_e, payload) => {
  exportCalls.push({ kind: 'single', payload });
  if (exportMode === 'single-cancel') return { ok: true, canceled: true };
  if (exportMode === 'single-fail') return { ok: false, error: '没有权限写入该位置' };
  return { ok: true, path: 'D:\\导出\\' + payload.fileName };
});
ipcMain.handle('wb-calendar:export-meetings', async (_e, payload) => {
  exportCalls.push({ kind: 'batch', payload });
  return { ok: true, dir: 'D:\\导出', count: (payload.files || []).length };
});
const ocrShot = {
  ok: true,
  token: 'cap_smoke_1',
  dataUrl: 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="600"><rect width="1000" height="600" fill="#ffffff"/></svg>'),
  width: 1000,
  height: 600,
};
const ocrLines = ['参 会 人', '全 部 （ 5 ）', '张 三 （ 我 ） 主 持 人', '王 五', 'Alice Wang', '未 入 会 (1)', '赵 七'];
const ocrHintLines = ['李 思 （ 我 ） 主 持 人'];
let ocrMode = 'ok';
let ocrCalls = [];
ipcMain.handle('wb-calendar:ocr-capture', async () => {
  ocrCalls.push({ kind: 'capture' });
  if (ocrMode === 'capfail') return { ok: false, error: '系统未安装中文 OCR 语言包：请在设置中安装' };
  return ocrShot;
});
ipcMain.handle('wb-calendar:ocr-recognize', async (_e, payload) => {
  ocrCalls.push({ kind: 'recognize', payload });
  return { ok: true, engine: 'windows-ocr', lang: 'zh-Hans-CN', lines: ocrMode === 'hint' ? ocrHintLines : ocrLines };
});

app.whenReady().then(async () => {
  win = new BrowserWindow({ width: 1440, height: 900, show: false, webPreferences: { preload: path.join(__dirname, '..', 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: false } });
  win.webContents.on('console-message', (_e, level, message) => {
    if (message && message.indexOf('Electron Security Warning') !== -1) return;
    if (level >= 2) errors.push(message);
  });
  await win.loadFile(path.join(__dirname, '..', 'src', 'index.html'));
  const homeReady = await waitFor(async () => (await count('.lc-item-row')) >= 2, 15000);
  const lateBadge = homeReady ? await run("(function(){ var r=document.querySelector('.lc-item-row[data-item=\"i_late\"]'); var b=r ? r.querySelector('.lc-item-result') : null; return b ? { text:b.textContent, title:b.title, cls:b.className } : null; })()") : null;
  check('首页完成情况标签：超期交付物显示「超期2天」，完整说明含计划与超期 N 天完成', !!homeReady && lateBadge && lateBadge.text === '超期2天' && lateBadge.cls.indexOf('is-late') !== -1 && lateBadge.title.indexOf('超期 2 天完成') !== -1 && lateBadge.title.indexOf('完成 ' + today) !== -1, JSON.stringify({ ready: homeReady, lateBadge, text: homeReady ? await rowText('i_late') : '' }));

  // 0.5 pin 改期：可选日期、目标日期已有标记拦截、确认是否记录改期、详情展示改期记录
  const pinFrom = add(2), pinTo = add(6);
  await click('.lc-pin[data-pin="' + pinFrom + '"]');
  const pinDlgOpen = await waitFor(async () => (await dlgTitle()) === '编辑标记', 4000);
  const pinDateType = await run("(function(){ var n=document.querySelector('.wb-dialog .lc-pin-date'); return n ? { type:n.type, value:n.value, ro:n.readOnly } : null; })()");
  check('点击图钉打开编辑标记：日期可选（date 输入非只读）', !!pinDlgOpen && pinDateType && pinDateType.type === 'date' && pinDateType.value === pinFrom && pinDateType.ro === false, JSON.stringify(pinDateType));
  await setVal('.wb-dialog .lc-pin-date', add(-3));
  await clickDlgPrimary();
  await sleep(160);
  check('pin 改到已有标记的日期：拒绝并提示先处理原标记（弹窗不关闭）', (await dlgTitle()) === '编辑标记' && (await dlgErr()).indexOf('该日期已有标记') !== -1 && (await dlgErr()).indexOf('样件评审') !== -1, await dlgErr());
  await setVal('.wb-dialog .lc-pin-date', pinTo);
  await clickDlgBtn('保存');
  const pinPrompt = await waitFor(async () => (await dlgTitle()) === '记录此次改期？' ? await run("[].slice.call(document.querySelectorAll('.wb-dialog-foot button')).map(function(b){ return b.textContent.trim(); })") : null, 4000);
  check('修改日期保存时弹出「记录此次改期？」确认（记录/不记录/取消）', !!pinPrompt && pinPrompt.join(',') === '记录,不记录,取消', JSON.stringify(pinPrompt));
  const promptText = await run("(function(){ var ds=document.querySelectorAll('.wb-dialog'); var d=ds[ds.length-1]; return d ? d.textContent : ''; })()");
  await clickDlgBtn('记录');
  const pinMoved = await waitFor(async () => { const ps = disk().projects[0].lifecycle.pins || []; const moved = ps.filter((x) => x.date === pinTo)[0]; const old = ps.filter((x) => x.date === pinFrom)[0]; return moved && !old ? moved : null; }, 4000);
  await sleep(180);
  check('确认记录后图钉改期落盘：旧日期移除、新日期保留名称/完成态、记入改期历史并将计划日期一并更新',
    !!pinMoved && pinMoved.name === '首件确认' && pinMoved.done === false && Array.isArray(pinMoved.reschedules) && pinMoved.reschedules.length === 1 && pinMoved.reschedules[0].from === pinFrom && pinMoved.reschedules[0].to === pinTo && (disk().projects[0].lifecycle.pins || []).length === 2 && promptText.indexOf(pinFrom + ' 改为 ' + pinTo) !== -1, JSON.stringify({ pinMoved, promptText }));
  await click('.lc-pin[data-pin="' + pinTo + '"]');
  const pinHistDlg = await waitFor(async () => (await dlgTitle()) === '编辑标记' ? run("(function(){ var h=document.querySelector('.wb-dialog .lc-hist'); if(!h) return null; return { titles:[].slice.call(h.querySelectorAll('.lc-hist-title')).map(function(x){ return x.textContent; }), items:[].slice.call(h.querySelectorAll('.lc-hist-item')).map(function(x){ return x.textContent; }), result:(h.querySelector('.lc-hist-result')||{}).textContent||'' }; })()") : null, 4000);
  check('编辑标记详情显示完成情况与改期记录（含时间与起止日期）', !!pinHistDlg && pinHistDlg.titles.indexOf('改期记录（1）') !== -1 && pinHistDlg.items.length === 1 && pinHistDlg.items[0].indexOf('记录：计划 ' + pinFrom + ' → ' + pinTo) !== -1 && pinHistDlg.result === '未开始', JSON.stringify(pinHistDlg));
  await clickDlgBtn('取消');
  await dialogClosed();

  // 1. 待办次日归档：昨天完成隐藏、今天完成留在折叠区、未完成显示
  const sideTodos = await run("[].slice.call(document.querySelectorAll('[data-todo-list] .sd-todo-row')).map(function(r){ return r.dataset.todoId; })");
  const doneHead = await run("(document.querySelector('.sd-todo-done-head')||{}).textContent||''");
  await click('.sd-todo-done-head');
  await sleep(140);
  const doneRows = await run("[].slice.call(document.querySelectorAll('.sd-todo-done-list .sd-todo-row')).map(function(r){ return r.dataset.todoId; })");
  check('首页待办：昨天已完成次日归档隐藏（不在未完成也不在已完成折叠），今天已完成留在「已完成 1」折叠内', sideTodos.join(',') === 'td_open' && doneHead.indexOf('已完成 1') !== -1 && doneRows.join(',') === 'td_today', JSON.stringify({ sideTodos, doneHead, doneRows }));

  // 2. 打开日历模块
  await run("window.Workbench.kernel.open('calendar')");
  const calReady = await waitFor(async () => (await count('.mod-calendar .cal-grid')) === 1, 8000);
  const monthInfo = await run("(function(){ var ws=document.querySelectorAll('.cal-week'); var cells=document.querySelectorAll('.cal-cell'); var today=document.querySelector('.cal-cell.is-today'); return { title:(document.querySelector('.cal-title')||{}).textContent||'', label:(document.querySelector('[data-cal-month]')||{}).textContent||'', weeks:ws.length, cells:cells.length, today:today ? today.dataset.day : '', sel:((document.querySelector('.cal-cell.is-sel')||{}).dataset||{}).day||'' }; })()");
  check('日历模块挂载：月历 7 列完整周、默认当月并选中今天', !!calReady && monthInfo.title === '工作台账' && monthInfo.cells % 7 === 0 && monthInfo.cells >= 28 && monthInfo.today === today && monthInfo.sel === today && monthInfo.label === Number(today.slice(0, 4)) + ' 年 ' + Number(today.slice(5, 7)) + ' 月', JSON.stringify(monthInfo));

  // 3. 列表视图 + 搜索/类型筛选
  await click('[data-act="view-list"]');
  await sleep(120);
  const list1 = await run("[].slice.call(document.querySelectorAll('.cal-list .cal-row')).map(function(r){ return (r.querySelector('.cal-pill')||{}).textContent + '|' + (r.querySelector('.cal-row-title')||{}).textContent + '|' + (r.querySelector('.cal-row-status')||{}).textContent; })");
  check('台账列表：交付物计划/实际完成、标记计划/完成、待办创建/完成均出现（完成带按时/超期状态）', list1.indexOf('实际完成|超期交付物|超期 2 天完成') !== -1 && list1.indexOf('计划日期|样件评审|超期 3 天完成') !== -1 && list1.indexOf('完成待办|昨天完成待办|已完成') !== -1 && list1.indexOf('计划完成|进行中交付物|未开始') !== -1, JSON.stringify(list1.slice(0, 10)));
  await setVal('.cal-search', '昨天完成待办');
  await sleep(120);
  const searchRows = await run("[].slice.call(document.querySelectorAll('.cal-list .cal-row')).map(function(r){ return (r.querySelector('.cal-pill')||{}).textContent + '|' + (r.querySelector('.cal-row-title')||{}).textContent; })");
  check('搜索：找到已从待办面板归档的昨日待办记录（创建+完成两条，日历不丢）', searchRows.length === 2 && searchRows.indexOf('创建待办|昨天完成待办') !== -1 && searchRows.indexOf('完成待办|昨天完成待办') !== -1, JSON.stringify(searchRows));
  await setVal('.cal-search', '');
  await click('.cal-chip[data-kind="pin"]');
  await sleep(120);
  const pinTitles = await run("[].slice.call(document.querySelectorAll('.cal-list .cal-row')).map(function(r){ return (r.querySelector('.cal-pill')||{}).textContent + '|' + (r.querySelector('.cal-row-title')||{}).textContent; })");
  check('类型筛选：标记筛出样件评审计划/完成与首件确认三条记录', pinTitles.length === 3 && pinTitles.filter((t) => t.indexOf('|样件评审') !== -1).length === 2 && pinTitles.indexOf('计划日期|首件确认') !== -1 && pinTitles.every((t) => t.indexOf('计划日期|') === 0 || t.indexOf('实际完成|') === 0), JSON.stringify(pinTitles));
  await click('.cal-chip[data-kind=""]');
  await setVal('[data-cal-state]', 'late', 'change');
  await sleep(120);
  const lateRows = await run("[].slice.call(document.querySelectorAll('.cal-list .cal-row')).map(function(r){ return (r.querySelector('.cal-row-title')||{}).textContent + '|' + (r.querySelector('.cal-row-status')||{}).textContent; })");
  check('状态筛选「超期完成」：筛出超期交付物与超期完成的标记（计划+实际成对）', lateRows.length === 4 && lateRows.filter((r) => r === '超期交付物|超期 2 天完成').length === 2 && lateRows.filter((r) => r === '样件评审|超期 3 天完成').length === 2, JSON.stringify(lateRows));
  await setVal('[data-cal-state]', '', 'change');
  await sleep(100);

  // 4. 添加会议（校验 + 保存）
  await click('[data-act="add-meeting"]');
  await sleep(160);
  const addInit = await run("(function(){ var ns=document.querySelectorAll('.wb-dialog .lc-input'); var ss=document.querySelectorAll('.wb-dialog .lc-select'); return { title:(document.querySelector('.wb-dialog-title')||{}).textContent||'', inputs:ns.length, start:ns[1] ? ns[1].value : '', end:ns[2] ? ns[2].value : '', selects:ss.length }; })()");
  check('点击添加会议打开弹窗：默认今天 09:00 开始、10:00 结束字段齐全', addInit.title === '添加会议' && addInit.inputs === 5 && addInit.selects === 2 && addInit.start === today + 'T09:00' && addInit.end === today + 'T10:00', JSON.stringify(addInit));
  await clickDlgPrimary();
  await sleep(100);
  check('会议标题必填：空标题拦截并提示', (await dlgTitle()) === '添加会议' && (await dlgErr()).indexOf('请填写会议标题') !== -1, await dlgErr());
  await run("(function(){ var ns=document.querySelectorAll('.wb-dialog .lc-input'); var ss=document.querySelectorAll('.wb-dialog .lc-select'); ns[0].value='客户评审会'; ns[1].value=" + JSON.stringify(today + 'T10:00') + "; ns[2].value=" + JSON.stringify(today + 'T09:00') + "; ns[3].value='腾讯会议'; ns[4].value='张三、李四'; ss[0].value='video'; ss[1].value='p1'; document.querySelector('.wb-dialog .cal-notes').value='确认 DFM 节点'; return true; })()");
  await clickDlgPrimary();
  await sleep(120);
  check('会议结束早于开始：弹窗内拦截并提示', (await dlgErr()).indexOf('结束时间不能早于开始时间') !== -1, await dlgErr());

  // 4.1 参会人截图识别：入口按钮 → 截屏失败提示 → 框选 → 确认清单 → 写回参会人
  ocrMode = 'capfail';
  await click('.wb-dialog .att-ocr-btn');
  const ocrFailErr = await waitFor(async () => { const t = await dlgErr(); return t.indexOf('中文 OCR 语言包') !== -1 ? t : null; }, 3000);
  check('截图识别失败：会议弹窗内提示原因且不关闭弹窗', !!ocrFailErr && (await dlgTitle()) === '添加会议', ocrFailErr);
  ocrMode = 'ok';
  await click('.wb-dialog .att-ocr-btn');
  const cropOpen = await waitFor(async () => (await count('.att-ocr-canvas .att-ocr-shot')) === 1 && (await dlgTitle()) === '截图识别参会人', 4000);
  const cropInit = await run("(function(){ var ds=document.querySelectorAll('.wb-dialog'); var d=ds[ds.length-1]; var b=[].slice.call(d.querySelectorAll('.wb-dialog-foot button')); return { labels:b.map(function(x){ return x.textContent.trim(); }), disabled:b[2] ? b[2].disabled : null }; })()");
  check('点「截图识别」弹出框选弹窗：显示截图，初始禁用「识别选中区域」', !!cropOpen && cropInit.labels.join(',') === '取消,重新截图,识别选中区域' && cropInit.disabled === true, JSON.stringify(cropInit));
  await waitFor(async () => run("(function(){ var i=document.querySelector('.att-ocr-shot'); if(!i) return false; var r=i.getBoundingClientRect(); return r.width>0 && i.naturalWidth===1000; })()"), 3000);
  const dragInfo = await run("(function(){ var c=document.querySelector('.att-ocr-canvas'); var img=c.querySelector('.att-ocr-shot'); var r=img.getBoundingClientRect(); function pe(t,x,y){ c.dispatchEvent(new PointerEvent(t,{bubbles:true,cancelable:true,button:0,pointerId:1,clientX:x,clientY:y})); } pe('pointerdown', r.left+20, r.top+20); pe('pointermove', r.left+220, r.top+160); pe('pointerup', r.left+220, r.top+160); return { w:r.width, h:r.height }; })()");
  await sleep(80);
  const cropAfterDrag = await run("(function(){ var ds=document.querySelectorAll('.wb-dialog'); var d=ds[ds.length-1]; var b=[].slice.call(d.querySelectorAll('.wb-dialog-foot button')); var sel=d.querySelector('.att-ocr-sel'); var st=d.querySelector('.att-ocr-status'); return { disabled:b[2].disabled, selShown:!!sel && !sel.hidden, selW: sel ? sel.style.width : '', status: st ? st.textContent : '' }; })()");
  check('拖拽框选成员列表后启用识别并显示选区', !!dragInfo && cropAfterDrag.disabled === false && cropAfterDrag.selShown && cropAfterDrag.selW !== '' && cropAfterDrag.status.indexOf('已框选') !== -1, JSON.stringify({ dragInfo, cropAfterDrag }));
  await clickDlgPrimary();
  const resOpen = await waitFor(async () => (await dlgTitle()) === '确认参会人' ? true : null, 5000);
  const resInfo = await run("(function(){ var items=[].slice.call(document.querySelectorAll('.att-ocr-item')); return { names:items.map(function(r){ return r.querySelector('.att-ocr-name').value + '|' + r.querySelector('.att-ocr-cb').checked; }), warn:(document.querySelector('.att-ocr-warn')||{}).textContent||'', skipped:(document.querySelector('.att-ocr-skipped summary')||{}).textContent||'' }; })()");
  const recCall = ocrCalls.filter((c) => c.kind === 'recognize')[0] || null;
  check('识别请求带截图 token 并按显示比例把选区换算为原图像素', !!recCall && recCall.payload.token === 'cap_smoke_1' && Math.abs(recCall.payload.rect.width - Math.round(200 * 1000 / dragInfo.w)) <= 1 && recCall.payload.rect.height > 0, JSON.stringify(recCall && recCall.payload));
  check('确认清单列出候选并默认勾选（已存在者不勾），带未入会警告与未纳入行折叠', !!resOpen && resInfo.names.join(',') === '张三|false,王五|true,Alice Wang|true,赵七|true' && resInfo.warn.indexOf('未入会') !== -1 && resInfo.skipped === '未纳入的行（3）', JSON.stringify(resInfo));
  await run("(function(){ var rows=[].slice.call(document.querySelectorAll('.att-ocr-item')); var hit=rows.filter(function(r){ return r.querySelector('.att-ocr-name').value==='赵七'; })[0]; if(!hit) return false; hit.querySelector('.att-ocr-cb').click(); return true; })()");
  await sleep(60);
  const afterUncheck = await run("(function(){ var ds=document.querySelectorAll('.wb-dialog'); var d=ds[ds.length-1]; var b=[].slice.call(d.querySelectorAll('.wb-dialog-foot button')); var last=b[b.length-1]; return { label:last.textContent, disabled:last.disabled }; })()");
  check('取消勾选未入会者后确认按钮数量同步为 2', afterUncheck.label === '确认添加（2）' && afterUncheck.disabled === false, JSON.stringify(afterUncheck));
  await clickDlgPrimary();
  const backToDialog = await waitFor(async () => (await dlgTitle()) === '添加会议' ? true : null, 3000);
  const attAfterOcr = await run("(function(){ var n=document.querySelector('.wb-dialog .att-row .lc-input'); return n ? n.value : ''; })()");
  check('确认后回到会议弹窗：「参会人」合并去重追加（保留原名单、不含未勾选的赵七）', !!backToDialog && attAfterOcr === '张三、李四、王五、Alice Wang', JSON.stringify({ backToDialog, attAfterOcr }));

  await run("(function(){ var ns=document.querySelectorAll('.wb-dialog .lc-input'); ns[2].value=" + JSON.stringify(today + 'T11:00') + "; return true; })()");
  await clickDlgPrimary();
  const savedMeeting = await waitFor(async () => { const ms = disk().meetings || []; return ms.length === 1 && ms[0].title === '客户评审会' ? ms[0] : null; }, 4000);
  check('会议保存落盘：标题/类型/时间/地点/参会人（含截图识别追加）/关联项目/纪要齐全', !!savedMeeting && savedMeeting.type === 'video' && savedMeeting.start === today + ' 10:00' && savedMeeting.end === today + ' 11:00' && savedMeeting.place === '腾讯会议' && savedMeeting.attendees === '张三、李四、王五、Alice Wang' && savedMeeting.projectId === 'p1' && savedMeeting.notes === '确认 DFM 节点' && !!savedMeeting.notesAt && !!savedMeeting.createdAt, JSON.stringify(savedMeeting));
  await sleep(160);
  const meetingRows = await run("[].slice.call(document.querySelectorAll('.cal-list .cal-row')).filter(function(r){ return (r.querySelector('.cal-row-title')||{}).textContent === '客户评审会'; }).map(function(r){ return (r.querySelector('.cal-row-status')||{}).textContent; })");
  check('会议出现在日历台账列表（已写纪要）', meetingRows.length === 1 && meetingRows[0] === '已写纪要', JSON.stringify(meetingRows));

  // 4.2 参会人截图识别：按历史参会人给出建议名（不静默替换，可还原原文；取消不改参会人）
  ocrMode = 'hint';
  await click('[data-act="add-meeting"]');
  await waitFor(async () => (await dlgTitle()) === '添加会议', 3000);
  await click('.wb-dialog .att-ocr-btn');
  const hintCrop = await waitFor(async () => (await dlgTitle()) === '截图识别参会人' && (await count('.att-ocr-canvas .att-ocr-shot')) === 1 ? true : null, 4000);
  await waitFor(async () => run("(function(){ var i=document.querySelector('.att-ocr-shot'); if(!i) return false; var r=i.getBoundingClientRect(); return r.width>0 && i.naturalWidth===1000; })()"), 3000);
  await run("(function(){ var c=document.querySelector('.att-ocr-canvas'); var img=c.querySelector('.att-ocr-shot'); var r=img.getBoundingClientRect(); function pe(t,x,y){ c.dispatchEvent(new PointerEvent(t,{bubbles:true,cancelable:true,button:0,pointerId:1,clientX:x,clientY:y})); } pe('pointerdown', r.left+20, r.top+20); pe('pointermove', r.left+220, r.top+160); pe('pointerup', r.left+220, r.top+160); return true; })()");
  await sleep(60);
  await clickDlgPrimary();
  const hintOpen = await waitFor(async () => (await dlgTitle()) === '确认参会人' ? true : null, 5000);
  const hintInfo = await run("(function(){ var ds=document.querySelectorAll('.wb-dialog'); var d=ds[ds.length-1]; var r=d.querySelector('.att-ocr-item'); if(!r) return null; var rv=r.querySelector('.att-ocr-revert'); return { value:r.querySelector('.att-ocr-name').value, tag:(r.querySelector('.att-ocr-tag')||{}).textContent||'', revert:rv ? rv.textContent : '', checked:r.querySelector('.att-ocr-cb').checked, footer:[].slice.call(d.querySelectorAll('.wb-dialog-foot button')).map(function(b){ return b.textContent.trim(); }).join(',') }; })()");
  check('OCR 候选按历史参会人建议全名（标历史匹配、带原文按钮、默认勾选）', !!hintCrop && !!hintOpen && !!hintInfo && hintInfo.value === '李四' && hintInfo.tag === '历史匹配' && hintInfo.revert === '原文' && hintInfo.checked === true && hintInfo.footer === '全选,全不选,取消,确认添加（1）', JSON.stringify(hintInfo));
  const hintRevert = await run("(function(){ var ds=document.querySelectorAll('.wb-dialog'); var d=ds[ds.length-1]; var rv=d.querySelector('.att-ocr-item .att-ocr-revert'); if(!rv) return null; rv.click(); var r=d.querySelector('.att-ocr-item'); return { value:r.querySelector('.att-ocr-name').value, tag:(r.querySelector('.att-ocr-tag')||{}).textContent||'', btn:rv.textContent }; })()");
  check('点「原文」还原 OCR 误识（李思）且不再标历史匹配，按钮变「建议」', !!hintRevert && hintRevert.value === '李思' && hintRevert.tag === '待添加' && hintRevert.btn === '建议', JSON.stringify(hintRevert));
  await clickDlgBtn('取消');
  const hintBack = await waitFor(async () => (await dlgTitle()) === '添加会议' ? true : null, 3000);
  const hintAtt = await run("(function(){ var n=document.querySelector('.wb-dialog .att-row .lc-input'); return n ? n.value : ''; })()");
  check('取消确认弹窗不改会议参会人', !!hintBack && hintAtt === '', JSON.stringify({ hintBack, hintAtt }));
  await clickDlgBtn('取消');
  await waitFor(async () => (await count('.wb-dialog')) === 0, 3000);
  ocrMode = 'ok';

  // 4.3 会议开始监测提示：主进程事件 → 确认框 → 切回日历并预填添加会议；忽略/结束不落盘
  const watchStartMs = new Date(today + 'T14:05:00').getTime();
  await run("window.Workbench.kernel.open('home')");
  await sleep(120);
  win.webContents.send('wb-meeting-watch:event', { type: 'start', platform: 'feishu', label: '飞书会议', exe: 'Feishu.exe', startTs: watchStartMs, detectedTs: Date.now() });
  const watchPrompt = await waitFor(async () => (await dlgTitle()) === '检测到会议' ? run("(function(){ var ds=document.querySelectorAll('.wb-dialog'); var d=ds[ds.length-1]; var msg=d.querySelector('.proj-confirm-msg'); return { msg:msg ? msg.textContent : '', btns:[].slice.call(d.querySelectorAll('.wb-dialog-foot button')).map(function(b){ return b.textContent.trim(); }).join(',') }; })()") : null, 4000);
  check('检测到会议事件弹出确认框：含平台与约开始时间，按钮「忽略 / 记录会议」', !!watchPrompt && watchPrompt.msg.indexOf('飞书会议') !== -1 && watchPrompt.msg.indexOf('14:05') !== -1 && watchPrompt.btns === '忽略,记录会议', JSON.stringify(watchPrompt));
  await clickDlgBtn('记录会议');
  const watchAdd = await waitFor(async () => (await dlgTitle()) === '添加会议' ? run("(function(){ var ns=document.querySelectorAll('.wb-dialog .lc-input'); var ss=document.querySelectorAll('.wb-dialog .lc-select'); var m=document.querySelector('.mod-calendar'); return { start:ns[1] ? ns[1].value : '', end:ns[2] ? ns[2].value : '', place:ns[3] ? ns[3].value : '', type:ss[0] ? ss[0].value : '', calVisible: !!m && !m.closest('[hidden]') }; })()") : null, 4000);
  check('点「记录会议」切回日历并打开添加会议：开始 14:05 / 结束 15:05 / 视频会议 / 地点「飞书会议」', !!watchAdd && watchAdd.calVisible && watchAdd.start === today + 'T14:05' && watchAdd.end === today + 'T15:05' && watchAdd.type === 'video' && watchAdd.place === '飞书会议', JSON.stringify(watchAdd));
  await clickDlgBtn('取消');
  await waitFor(async () => (await count('.wb-dialog')) === 0, 3000);
  win.webContents.send('wb-meeting-watch:event', { type: 'start', platform: 'tencent', label: '腾讯会议', exe: 'wemeetapp.exe', startTs: watchStartMs, detectedTs: Date.now() });
  const watchPrompt2 = await waitFor(async () => (await dlgTitle()) === '检测到会议' ? true : null, 4000);
  await clickDlgBtn('忽略');
  await waitFor(async () => (await count('.wb-dialog')) === 0, 3000);
  await sleep(120);
  const watchAfterIgnore = await run("(function(){ var ms=(window.Workbench.storage.get()||{}).meetings || []; return { count:ms.length, dlg:(document.querySelector('.wb-dialog-title')||{}).textContent || '' }; })()");
  check('点「忽略」不打开会议弹窗、不新增会议（事件只提示不落盘）', !!watchPrompt2 && watchAfterIgnore.dlg === '' && watchAfterIgnore.count === 1, JSON.stringify(watchAfterIgnore));
  win.webContents.send('wb-meeting-watch:event', { type: 'end', platform: 'feishu', exe: 'Feishu.exe', startTs: watchStartMs, endTs: watchStartMs + 600000, durationMs: 600000 });
  await sleep(160);
  check('会议结束事件当前不弹窗（收尾留后续阶段）', (await count('.wb-dialog')) === 0, await dlgTitle());
  win.webContents.send('wb-meeting-watch:event', { type: 'start', platform: 'feishu', label: '飞书会议', exe: 'Feishu.exe', startTs: watchStartMs, detectedTs: Date.now(), viaBalloon: true });
  await sleep(160);
  check('未聚焦走托盘气泡时（viaBalloon）：渲染层不再弹页内确认框，避免点击气泡后重复提示', (await count('.wb-dialog')) === 0, await dlgTitle());
  await run("window.Workbench.kernel.open('home')");
  await sleep(120);
  win.webContents.send('wb-meeting-watch:record', { startTs: watchStartMs, platform: 'tencent', label: '腾讯会议' });
  const recAdd = await waitFor(async () => (await dlgTitle()) === '添加会议' ? run("(function(){ var ns=document.querySelectorAll('.wb-dialog .lc-input'); var ss=document.querySelectorAll('.wb-dialog .lc-select'); var m=document.querySelector('.mod-calendar'); return { start:ns[1] ? ns[1].value : '', end:ns[2] ? ns[2].value : '', place:ns[3] ? ns[3].value : '', type:ss[0] ? ss[0].value : '', calVisible: !!m && !m.closest('[hidden]') }; })()") : null, 4000);
  check('点击托盘气泡的 record 请求（preload → 渲染层）：切回日历并直接打开添加会议预填 开始 14:05 / 视频会议 / 地点「腾讯会议」', !!recAdd && recAdd.calVisible && recAdd.start === today + 'T14:05' && recAdd.end === today + 'T15:05' && recAdd.type === 'video' && recAdd.place === '腾讯会议', JSON.stringify(recAdd));
  await clickDlgBtn('取消');
  await waitFor(async () => (await count('.wb-dialog')) === 0, 3000);

  // 5. 搜索纪要正文 / 参会人命中会议（重挂载后日历回到月历视图，先切回台账列表）
  await click('[data-act="view-list"]');
  await sleep(120);
  await setVal('.cal-search', 'dfm 节点');
  await sleep(120);
  const noteHits = await run("[].slice.call(document.querySelectorAll('.cal-list .cal-row .cal-row-title')).map(function(x){ return x.textContent; })");
  check('搜索纪要正文命中会议', noteHits.length === 1 && noteHits[0] === '客户评审会', JSON.stringify(noteHits));
  await setVal('.cal-search', '李四');
  await sleep(120);
  check('搜索参会人命中也命中会议', (await count('.cal-list .cal-row')) === 1);
  await setVal('.cal-search', '');
  await sleep(100);

  // 6. 编辑会议 + 单条导出 + 删除
  await click('.cal-row[data-act="open-meeting"]');
  await sleep(180);
  const editTitle = await dlgTitle();
  const editBtns = await run("[].slice.call(document.querySelectorAll('.wb-dialog-foot button')).map(function(b){ return b.textContent.trim(); })");
  check('点击日历会议行打开编辑弹窗（含删除/导出/复制纪要）', editTitle === '编辑会议' && editBtns.indexOf('删除') !== -1 && editBtns.indexOf('导出') !== -1 && editBtns.indexOf('复制纪要') !== -1, JSON.stringify({ editTitle, editBtns }));
  await run("document.querySelector('.wb-dialog .cal-notes').value='确认 DFM 节点并安排下一步'; document.querySelector('.wb-dialog .cal-notes').dispatchEvent(new Event('input',{bubbles:true})); true");
  await clickDlgPrimary();
  const edited = await waitFor(async () => { const m = (disk().meetings || [])[0]; return m && m.notes === '确认 DFM 节点并安排下一步' ? m : null; }, 4000);
  check('编辑会议纪要保存落盘（notesAt 更新）', !!edited && edited.notes === '确认 DFM 节点并安排下一步' && !!edited.notesAt, JSON.stringify(edited));
  await dialogClosed();
  await click('.cal-row[data-act="open-meeting"]');
  await sleep(180);
  exportCalls = [];
  await clickDlgBtn('导出');
  await waitFor(async () => exportCalls.length === 1, 4000);
  await sleep(120);
  const singleCall = exportCalls[0] || { payload: {} };
  check('单条导出经主进程 IPC：传 Markdown（含纪要）/日期_标题文件名', singleCall.kind === 'single' && singleCall.payload.fileName === today + '_客户评审会.md' && String(singleCall.payload.text || '').indexOf('# 客户评审会') === 0 && String(singleCall.payload.text || '').indexOf('确认 DFM 节点并安排下一步') !== -1 && String(singleCall.payload.text || '').indexOf('- 类型：视频会议') !== -1, JSON.stringify(singleCall));
  await run("window.WBOverlay.ui.closeTransient(); true");
  await sleep(100);
  await click('.cal-row[data-act="open-meeting"]');
  await sleep(180);
  await clickDlgBtn('删除');
  await sleep(120);
  const confirmDate = await dlgTitle();
  await clickDlgBtn('删除');
  const gone = await waitFor(async () => (disk().meetings || []).length === 0, 4000);
  await sleep(160);
  check('删除会议需页面内二次确认并落盘，受控列表不再有该会议', confirmDate === '删除会议' && !!gone && (await run("[].slice.call(document.querySelectorAll('.cal-row-title')).some(function(x){ return x.textContent === '客户评审会'; })")) === false, confirmDate);
  await dialogClosed();

  // 7. 批量导出筛选会议（重新加两条会议后导出）
  await run("window.Workbench.storage.update(function(d){ d.meetings = [{ id:'mA', title:'视频周会', type:'video', start:" + JSON.stringify(today + ' 09:00') + ", end:" + JSON.stringify(today + ' 10:00') + ", place:'', attendees:'', projectId:'', notes:'', notesAt:'', createdAt:'' }, { id:'mB', title:'客户评审', type:'offline', start:" + JSON.stringify(today + ' 14:00') + ", end:" + JSON.stringify(today + ' 15:00') + ", place:'会议室', attendees:'', projectId:'p1', notes:'结论', notesAt:new Date().toISOString(), createdAt:'' }]; }, { source:'smoke:meetings' }).then(function(){ return true; })");
  await sleep(260);
  exportCalls = [];
  const exportBtnShown = await run("(function(){ var b=document.querySelector('[data-cal-export]'); return b ? { hidden:b.hidden, text:b.textContent } : null; })()");
  await click('[data-act="export-meetings"]');
  await waitFor(async () => exportCalls.length === 1, 4000);
  await sleep(100);
  const batchCall = exportCalls[0] || { payload: {} };
  const bf = batchCall.payload.files || [];
  const byName = {}; bf.forEach((f) => { byName[f.fileName] = f.text; });
  check('批量导出：按钮显示筛选会议数，IPC 收到两个文件（含纪要/文件名）', exportBtnShown && exportBtnShown.hidden === false && exportBtnShown.text === '导出筛选会议（2）' && batchCall.kind === 'batch' && bf.length === 2 && !!byName[today + '_视频周会.md'] && !!byName[today + '_客户评审.md'] && byName[today + '_客户评审.md'].indexOf('结论') !== -1 && byName[today + '_视频周会.md'].indexOf('会议纪要') !== -1, JSON.stringify({ exportBtnShown, batchCall }));
  await run("window.WBOverlay.ui.closeTransient(); true");
  await sleep(100);

  // 8. 子版块：新增 / 改名 / 标签归入 / 删除（标签回主版块，不建目录不写索引）
  await run("window.Workbench.kernel.open('project')");
  const projReady = await waitFor(async () => (await count('.proj-sec')) >= 1, 10000);
  check('项目管理加载，主版块含标签且出现「+ 子版块」入口', !!projReady && (await count('.proj-sub-add')) >= 1 && (await count('.proj-card[data-tag="t1"]')) === 1, JSON.stringify({ projReady, cards: await count('.proj-card'), add: await count('.proj-sub-add') }));
  const tagPath0 = disk().projects[0].tags[0].path;
  await click('.proj-sec[data-section="sec1"] .proj-sub-add');
  await sleep(160);
  check('点「+ 子版块」打开添加弹窗', (await dlgTitle()) === '添加子版块', await dlgTitle());
  await run("var n=document.querySelector('.wb-dialog .lc-input'); n.value='2D图纸'; n.dispatchEvent(new Event('input',{bubbles:true})); true");
  await clickDlgPrimary();
  await waitFor(async () => (await count('.proj-sub[data-subsection]')) === 1, 4000);
  await sleep(140);
  const subDom = await run("(function(){ var s=document.querySelector('.proj-sub[data-subsection]'); return s ? { title:(s.querySelector('.proj-sub-title')||{}).textContent||'', count:(s.querySelector('.proj-sub-count')||{}).textContent||'' } : null; })()");
  const subDisk = disk().projects[0].subsections || [];
  check('子版块落盘并显示在版块内（空子版块显示暂无标签，不建目录不写索引）', subDisk.length === 1 && subDisk[0].section === 'sec1' && subDisk[0].name === '2D图纸' && subDom && subDom.title === '2D图纸' && subDom.count === '暂无标签' && disk().projects[0].tags[0].path === tagPath0, JSON.stringify({ subDisk, subDom, path: disk().projects[0].tags[0].path, tagPath0 }));
  const subId = subDisk[0].id;
  await click('.proj-sub-tool[title="重命名子版块"]');
  await sleep(160);
  check('点子版块「改名」打开重命名弹窗并预填原名', (await dlgTitle()) === '重命名子版块' && (await run("document.querySelector('.wb-dialog .lc-input').value")) === '2D图纸', await dlgTitle());
  await run("var n=document.querySelector('.wb-dialog .lc-input'); n.value='3D数模'; n.dispatchEvent(new Event('input',{bubbles:true})); true");
  await clickDlgPrimary();
  await waitFor(async () => ((disk().projects[0].subsections || [])[0] || {}).name === '3D数模', 4000);
  await sleep(140);
  check('子版块改名落盘且不触碰标签/索引', ((disk().projects[0].subsections || [])[0] || {}).name === '3D数模' && (await run("(document.querySelector('.proj-sub-title')||{}).textContent")) === '3D数模' && disk().projects[0].tags[0].subsection === undefined, JSON.stringify({ diskSubs: disk().projects[0].subsections, domTitle: await run("(document.querySelector('.proj-sub-title')||{}).textContent"), dlgs: await count('.wb-dialog'), dlgTitle: await dlgTitle() }));
  // 标签归入子版块：右键已有标签卡片 → 修改 → 所属子版块下拉选子版块 → 保存
  await run("(function(){ var c=document.querySelector('.proj-card[data-tag=\"t1\"]'); if(!c) return false; var r=c.getBoundingClientRect(); c.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:r.left+4,clientY:r.top+4})); return true; })()");
  await waitFor(async () => (await run("document.querySelectorAll('.wb-menu .wb-menu-item').length")) > 0, 3000);
  await run("[].slice.call(document.querySelectorAll('.wb-menu .wb-menu-item')).filter(function(b){ return b.textContent.trim()==='修改'; })[0].click(); true");
  await sleep(180);
  const tagDlg = await run("(function(){ var ss=document.querySelectorAll('.wb-dialog select.fd-input'); return { title:(document.querySelector('.wb-dialog-title')||{}).textContent||'', optionCount:ss.length ? ss[0].options.length : 0, opts:ss.length ? [].slice.call(ss[0].options).map(function(o){ return o.textContent; }) : [] }; })()");
  check('标签修改弹窗出现「所属子版块」下拉（含不归入 + 本版块子版块）', tagDlg.title === '修改标签' && tagDlg.optionCount === 2 && tagDlg.opts[0].indexOf('不归入子版块') !== -1 && tagDlg.opts[1] === '3D数模', JSON.stringify(tagDlg));
  await run("(function(){ var s=document.querySelector('.wb-dialog select.fd-input'); s.value=" + JSON.stringify(subId) + "; s.dispatchEvent(new Event('change',{bubbles:true})); return true; })()");
  const tagBtns = await run("[].slice.call(document.querySelectorAll('.wb-dialog-foot button')).map(function(b){ return b.textContent.trim(); })");
  const tagClick = await clickDlgBtn('保存');
  const tagClosed = await waitFor(async () => (await count('.wb-dialog')) === 0, 3000);
  const tagAfter = await run("(function(){ return { dlgs:document.querySelectorAll('.wb-dialog').length, errs:[].slice.call(document.querySelectorAll('.proj-field-err:not([hidden])')).map(function(x){ return x.textContent; }) }; })()");
  const assigned = await waitFor(async () => disk().projects[0].tags[0].subsection === subId, 4000);
  await sleep(200);
  check('所属子版块下拉变更保存后标签归入子版块（弹窗关闭无报错）', tagBtns.join(',') === '取消,保存' && tagClick === true && !!tagClosed && tagAfter.dlgs === 0 && tagAfter.errs.length === 0 && !!assigned, JSON.stringify({ tagBtns, tagClick, tagClosed, tagAfter, assigned }));
  await sleep(200);
  const subDom2 = await run("(function(){ var s=document.querySelector('.proj-sub[data-subsection]'); return { count:(s.querySelector('.proj-sub-count')||{}).textContent||'', cards:s.querySelectorAll('.proj-card[data-tag=\"t1\"]').length, main:document.querySelectorAll('.proj-cards-main .proj-card').length }; })()");
  check('标签归入子版块后显示在子版块内（主版块区不再重复）', !!assigned && subDom2.count === '1 个标签' && subDom2.cards === 1 && subDom2.main === 0, JSON.stringify({ assigned, subDom2 }));
  await click('.proj-sub-tool[title^="删除子版块"]');
  await sleep(160);
  const removeTitle = await dlgTitle();
  await clickDlgBtn('删除');
  const subGone = await waitFor(async () => (disk().projects[0].subsections || []).length === 0 && !('subsection' in disk().projects[0].tags[0]), 4000);
  await sleep(180);
  const delProbe = { removeTitle, subGone, subs: await count('.proj-sub[data-subsection]'), tagInMain: await count('.proj-cards .proj-card[data-tag="t1"]'), tags: disk().projects[0].tags };
  check('删除子版块：二次确认后子版块移除，标签回到主版块且标签/路径不删', removeTitle === '删除子版块' && !!subGone && delProbe.subs === 0 && delProbe.tagInMain === 1 && delProbe.tags.length === 1 && delProbe.tags[0].path === tagPath0, JSON.stringify(delProbe));
  // 9. 子版块横排 / 写入索引 / 编辑按实际文件锁定（标签索引 md 不计入）
  const projRoot = path.join(tmpRoot, 'proj-root');
  const tagDir = path.join(projRoot, '2_WIP', '01_2D');
  fs.mkdirSync(tagDir, { recursive: true });
  await run(`window.Workbench.storage.update(function(d){ var p=d.projects[0]; p.rootPath=${JSON.stringify(projRoot)}; p.tags[0].path=${JSON.stringify(tagDir)}; }, {source:'smoke:section-root'})`);
  await run('window.WBProjectIndexSync.sync()');
  const idxFile = path.join(projRoot, '.work', '项目索引.md');
  const readIdx = () => (fs.existsSync(idxFile) ? fs.readFileSync(idxFile, 'utf8') : '');
  const sub1 = await addSubViaUi('2D组');
  const sub2 = await addSubViaUi('3D组');
  const subsNow = disk().projects[0].subsections || [];
  const frontSub = subsNow.filter((x) => x.name === '2D组')[0];
  if (frontSub) await run(`window.WBProjectSubsectionAdmin.assign('t1', ${JSON.stringify(frontSub.id)}); true`);
  const assigned2 = !!frontSub && (disk().projects[0].tags[0] || {}).subsection === frontSub.id;
  const dbSubs = (disk().projects[0].subsections || []).map((x) => x && x.name);
  check(
    '子版块新增与标签归属写进工作台数据库（不再写 .work/项目索引.md）',
    !!sub1 && !!sub2 && assigned2 && dbSubs.indexOf('2D组') !== -1 && dbSubs.indexOf('3D组') !== -1 && !fs.existsSync(idxFile),
    JSON.stringify({ sub1, sub2, assigned2, dbSubs, idxExists: fs.existsSync(idxFile) })
  );
  await sleep(160);
  const layout = await run("(function(){var w=document.querySelector('.proj-subs');if(!w)return null;var cs=getComputedStyle(w);var ss=[].slice.call(w.querySelectorAll('.proj-sub'));return {display:cs.display,wrap:cs.flexWrap,tops:ss.map(function(s){return Math.round(s.getBoundingClientRect().top);}),widths:ss.map(function(s){return Math.round(s.getBoundingClientRect().width);})};})()");
  check(
    '子版块横向并排（flex 横排，列宽随标签数量且不挤成竖排）',
    !!layout && layout.display === 'flex' && layout.wrap === 'wrap' && layout.tops.length === 2 && layout.tops[0] === layout.tops[1] && layout.widths.every((w) => w >= 280),
    JSON.stringify(layout)
  );

  dirProbeStatus = 'files';
  lastDirProbe = null;
  await click('.proj-sec[data-section="sec1"] .proj-sec-edit');
  const editTitle1 = await waitFor(async () => (await dlgTitle()) === '编辑版块', 3000);
  const locked = editTitle1 ? await waitFor(async () => {
    const r = await run("(function(){var b=document.querySelector('.wb-dialog input[type=checkbox]');var n=document.querySelector('.wb-dialog .proj-lock-note');return {disabled:!!b&&b.disabled===true,note:n?n.textContent:''};})()");
    return r.disabled && r.note.indexOf('结构已锁定') !== -1 ? r : null;
  }, 4000) : null;
  const probe1 = lastDirProbe ? { relPaths: lastDirProbe.relPaths, ignoreFiles: (lastDirProbe.options || {}).ignoreFiles } : null;
  check(
    '版块下已有实际文件 → 编辑只允许改名；检查参数带相对目录并排除标签索引 md',
    !!locked && !!probe1 && probe1.relPaths[0] === '2_WIP/01_2D' && Array.isArray(probe1.ignoreFiles) && probe1.ignoreFiles.indexOf('2_WIP/01_2D/tag_one.md') !== -1,
    JSON.stringify({ locked, probe1 })
  );
  if (editTitle1) {
    await run("(function(){var n=document.querySelector('.wb-dialog .fd-input');n.value='前保改';n.dispatchEvent(new Event('input',{bubbles:true}));})()");
    await clickDlgBtn('保存');
    await dialogClosed();
  }
  const renamedLocked = await waitFor(async () => {
    const sec = (disk().projects[0].sections || []).filter((x) => x.id === 'sec1')[0];
    return sec && sec.name === '前保改' && sec.dateFolder === false ? sec : null;
  }, 4000);
  check('结构锁定后仍可保存名称修改，且「按日期分类」保持不变', !!renamedLocked, JSON.stringify(renamedLocked));

  dirProbeStatus = 'empty';
  lastDirProbe = null;
  await click('.proj-sec[data-section="sec1"] .proj-sec-edit');
  const editTitle2 = await waitFor(async () => (await dlgTitle()) === '编辑版块', 3000);
  const unlocked = editTitle2 ? await waitFor(async () => {
    const r = await run("(function(){var b=document.querySelector('.wb-dialog input[type=checkbox]');var n=document.querySelector('.wb-dialog .proj-lock-note');return {disabled:!!b&&b.disabled===true,note:n?n.textContent:''};})()");
    return !r.disabled && r.note.indexOf('未发现实际文件') !== -1 ? r : null;
  }, 4000) : null;
  check('无实际文件（或仅有标签索引 md 被排除）→ 编辑开放「按日期分类」', !!unlocked && unlocked.disabled === false, JSON.stringify(unlocked));
  if (editTitle2) {
    await run("(function(){var b=document.querySelector('.wb-dialog input[type=checkbox]');b.checked=true;b.dispatchEvent(new Event('change',{bubbles:true}));})()");
    await clickDlgBtn('保存');
    await dialogClosed();
  }
  const editedStruct = await waitFor(() => {
    const sec = (disk().projects[0].sections || []).filter((x) => x.id === 'sec1')[0];
    return sec && sec.dateFolder === true ? { sec: sec } : null;
  }, 5000);
  check('无实际文件时修改「按日期分类」落盘（不再写文件夹 md 索引）', !!editedStruct && !fs.existsSync(idxFile), JSON.stringify({ edited: editedStruct && editedStruct.sec, idxExists: fs.existsSync(idxFile) }));

  check('无渲染进程报错', errors.length === 0, errors.join(' | '));
  finish();
}).catch((e) => { check('冒烟脚本执行', false, e && e.stack); finish(); });

async function rowText(id) {
  return run(`(function(){ var r=document.querySelector('.lc-item-row[data-item="${id}"]'); return r ? r.textContent : ''; })()`);
}
function finish() {
  console.log('\n===== 日历 / 会议 / 子版块冒烟 =====');
  console.log(failed ? failed + ' 项失败 / ' + results.length : '全部通过：' + results.length + ' 项');
  if (errors.length) console.log('renderer errors: ' + errors.join(' | '));
  try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch (_) {}
  app.exit(failed ? 1 : 0);
}
