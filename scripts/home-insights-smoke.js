'use strict';

/**
 * 首页增强功能 · Electron 冒烟（真实窗口，show:false，临时目录，全 IPC 桩）
 * ---------------------------------------------------------------
 * 验证：三栏布局（导航 208 + 甘特 + 右栏 232；上下两张卡片等宽等高、同导航圆角/边框/阴影、底边贴页面底部、内部滚动）；
 *       表头精简（项目名/阶段信息在左上角、周数行 WKxx、底部右下角添加类别/添加阶段）、侧栏左下角日期、底栏已删除、pin 尖端朝上；
 *       甘特横向滚动左列冻结（表头左上角/分组行/交付物行）与有/无文件夹图标名称左端对齐、日期范围右对齐；
 *       自动进度（未开始灰虚线 / 进行中琥珀 / 已完成绿）与二态状态点（空心圆 ⇄ 绿勾）落盘 todo/done；
 *       右侧超期报警（交付物按超期天数倒序、含类型标签/名称/日期/超期 N 天）；
 *       pin：点日期格按 x 换算具体某天（多日刻度）、新增必填校验、同日再点打开编辑不产生第二个、悬停/聚焦名字气泡与 aria-label、
 *       右键菜单 已完成/未完成/删除 与超期报警联动（未完成蓝 / 已完成绿 / 超期红）；
 *       待办：空白不添加、回车/按钮新增置顶并保持输入焦点、勾选进「已完成 N」默认折叠与会话记忆、取消完成、
 *       行内编辑 Enter/失焦保存 / Esc 取消 / 空白不改、删除、切换项目保留（全工作台共用）；
 *       阶段右拖互换：越过阈值与后续阶段互换（前阶段结尾不变、时长与首尾相连守恒、只写一次）、未过阈值回弹不落盘、末阶段无效。
 * 运行：npm run smoke:insights
 */
require('./smoke-stdio');
if (require('./smoke-stdio').relaunch(__filename)) return;
const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-home-insights-smoke-'));
process.env.WB_DATA_DIR = path.join(tmpRoot, 'data');
const store = require('../lib/store');
const inst = store.init({ getPath: () => process.env.WB_DATA_DIR });
const LM = require('../src/modules/home/lifecycle-model');
const D = require('../src/modules/home/lifecycle-dates');
const treePreset = require('../lib/tree-preset');
app.on('window-all-closed', () => {});

const today = D.todayStr();
const add = (n) => D.addDays(today, n);
const tpl = {
  groups: [{ id: 'gA', code: 'A', name: '甲类' }, { id: 'gB', code: 'B', name: '乙类' }],
  items: [
    { id: 'it_todo', groupId: 'gA', name: '未开始项', desc: '', enabled: true, paths: {} },
    { id: 'it_doing', groupId: 'gA', name: '进行中项', desc: '', enabled: true, paths: { t_a: '2_WIP/01_2D' } },
    { id: 'it_over', groupId: 'gA', name: '超期两项', desc: '', enabled: true, paths: {} },
    { id: 'it_done', groupId: 'gA', name: '已完成项', desc: '', enabled: true, paths: {} },
    { id: 'it_over2', groupId: 'gB', name: '超期五项', desc: '', enabled: true, paths: {} },
  ],
};
function baseStages() {
  return [
    { id: 'st0', name: 'S0', start: add(-7), end: add(2), color: LM.STAGE_PALETTE[0] },
    { id: 'st1', name: 'S1', start: add(3), end: add(12), color: LM.STAGE_PALETTE[1] },
    { id: 'st2', name: 'S2', start: add(13), end: add(22), color: LM.STAGE_PALETTE[2] },
    { id: 'st3', name: 'S3', start: add(23), end: add(32), color: LM.STAGE_PALETTE[3] },
  ];
}
function mkLc1() {
  const lc = LM.buildLifecycle(tpl, today, 't_a');
  const by = {};
  lc.items.forEach((it) => { by[it.id] = it; });
  by.it_todo.start = add(1); by.it_todo.end = add(6); by.it_todo.status = 'todo';
  by.it_doing.start = add(-1); by.it_doing.end = add(5); by.it_doing.status = 'todo';
  by.it_over.start = add(-10); by.it_over.end = add(-2); by.it_over.status = 'todo';
  by.it_done.start = add(-10); by.it_done.end = add(-5); by.it_done.status = 'done';
  by.it_over2.start = add(-20); by.it_over2.end = add(-5); by.it_over2.status = 'todo';
  lc.stages = baseStages();
  lc.pins = [];
  return lc;
}
function mkLc2() {
  const lc = LM.buildLifecycle({ groups: [{ id: 'gB', code: 'B', name: '乙类' }], items: [{ id: 'p2_it', groupId: 'gB', name: '项目二项', desc: '', enabled: true, paths: {} }] }, today, 't_a');
  lc.items[0].start = today;
  lc.items[0].end = add(5);
  lc.items[0].status = 'todo';
  lc.stages = baseStages();
  lc.pins = [];
  return lc;
}
function mkProject(id, name, lc) {
  return { id, name, customer: '', status: 'doing', createdAt: 1, fields: [], stages: [], links: [], sections: [], tags: [], rootPath: '', lifecycle: lc };
}
const seed = store.defaultData();
seed.settings.standardTrees = treePreset.defaultStandardTrees();
seed.settings.template16949 = tpl;
seed.projects = [mkProject('p1', '洞察项目一', mkLc1()), mkProject('p2', '洞察项目二', mkLc2())];
seed.activeProjectId = 'p1';
seed.todos = [];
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
function run(js) {
  return win.webContents.executeJavaScript(js, true);
}
async function waitFor(fn, ms) {
  const deadline = Date.now() + (ms || 6000);
  while (Date.now() < deadline) {
    try {
      const v = await fn();
      if (v) return v;
    } catch (_) {}
    await sleep(70);
  }
  return null;
}
async function waitDom(js, ms) {
  const deadline = Date.now() + (ms || 6000);
  while (Date.now() < deadline) {
    try {
      const v = await run(js);
      if (v) return v;
    } catch (_) {}
    await sleep(70);
  }
  return null;
}
function disk() {
  return JSON.parse(fs.readFileSync(inst.file, 'utf8'));
}
function diskLc(id) {
  const p = disk().projects.filter((x) => x.id === (id || 'p1'))[0];
  return p ? p.lifecycle : null;
}
function click(sel) {
  return run(`(function(){ var n=document.querySelector(${JSON.stringify(sel)}); if(!n) return false; n.click(); return true; })()`);
}
function setVal(sel, value) {
  return run(`(function(){ var n=document.querySelector(${JSON.stringify(sel)}); if(!n) return false; n.value=${JSON.stringify(value)}; n.dispatchEvent(new Event('input',{bubbles:true})); return true; })()`);
}
function count(sel) {
  return run(`document.querySelectorAll(${JSON.stringify(sel)}).length`);
}
function dlgTitle() {
  return run("(function(){ var n=document.querySelector('.wb-dialog-title'); return n ? n.textContent : ''; })()");
}
function dlgErr() {
  return run("(function(){ var n=document.querySelector('.wb-dialog .lc-form-err:not([hidden])'); return n ? n.textContent : ''; })()");
}
function clickDlgBtn(label) {
  return run(`(function(){ var bs=[].slice.call(document.querySelectorAll('.wb-dialog-foot button')); var b=bs.filter(function(x){ return x.textContent.trim()===${JSON.stringify(label)}; })[0]; if(!b) return false; b.click(); return true; })()`);
}
function clickDlgPrimary() {
  return run("(function(){ var bs=document.querySelectorAll('.wb-dialog-foot button'); if(!bs.length) return false; bs[bs.length-1].click(); return true; })()");
}
async function dialogClosed() {
  return !!(await waitFor(async () => (await count('.wb-dialog')) === 0, 4000));
}
function clickDay(date, frac) {
  const f = frac === undefined ? 0.5 : frac;
  return run(`(function(){ var c=document.querySelector('.lc-day[data-date="${date}"]'); if(!c) return false; var r=c.getBoundingClientRect(); c.dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true,clientX:r.left+r.width*${f},clientY:r.top+r.height/2})); return true; })()`);
}
function rightClickPin() {
  return run("(function(){ var p=document.querySelector('.lc-pin'); if(!p) return false; var r=p.getBoundingClientRect(); p.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:r.left+4,clientY:r.top+4})); return true; })()");
}
function clickMenu(label) {
  return run(`(function(){ var bs=[].slice.call(document.querySelectorAll('.wb-menu .wb-menu-item')); var b=bs.filter(function(x){ return x.textContent.trim()===${JSON.stringify(label)}; })[0]; if(!b) return false; b.click(); return true; })()`);
}
async function menuLabels() {
  return run("[].slice.call(document.querySelectorAll('.wb-menu .wb-menu-item')).map(function(x){ return x.textContent.trim() + (x.disabled ? '[禁用]' : '') + (x.classList.contains('is-danger') ? '!' : ''); })");
}
async function dayWidth() {
  return run("parseFloat(getComputedStyle(document.querySelector('.lc-chart')).getPropertyValue('--lc-day-w')) || 16");
}
async function dragStart(sel, x) {
  const ok = await run(`(function(){ var n=document.querySelector(${JSON.stringify(sel)}); if(!n) return false; n.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,cancelable:true,button:0,clientX:${x},clientY:200,pointerId:1,pointerType:'mouse'})); return true; })()`);
  if (!ok) throw new Error('拖拽起点不存在: ' + sel);
  await sleep(30);
}
async function dragMove(sel, x) {
  return run(`(function(){ document.dispatchEvent(new PointerEvent('pointermove',{bubbles:true,cancelable:true,clientX:${x},clientY:200,pointerId:1,pointerType:'mouse'})); var n=document.querySelector(${JSON.stringify(sel)}); return n ? { s:n.dataset.start, e:n.dataset.end, dragging:n.classList.contains('is-dragging') } : null; })()`);
}
async function dragUp(sel, x, clickSel) {
  await run(`(function(){ document.dispatchEvent(new PointerEvent('pointerup',{bubbles:true,cancelable:true,button:0,clientX:${x},clientY:200,pointerId:1,pointerType:'mouse'})); if (${JSON.stringify(clickSel || '')}) { var c=document.querySelector(${JSON.stringify(clickSel || '')}); if (c) c.click(); } return true; })()`);
  await sleep(40);
  return run(`(function(){ var n=document.querySelector(${JSON.stringify(sel)}); return n ? { s:n.dataset.start, e:n.dataset.end, dragging:n.classList.contains('is-dragging') } : null; })()`);
}
function todoRows() {
  return run("[].slice.call(document.querySelectorAll('[data-todo-list] .sd-todo-row')).map(function(r){ return { id:r.dataset.todoId, text:(r.querySelector('.sd-todo-text')||{}).textContent||'', done:r.classList.contains('is-done') }; })");
}

ipcMain.handle('store:load', () => inst.load());
ipcMain.handle('store:save', (_e, payload) => inst.save(payload));
ipcMain.handle('wb-tree:default-seed', () => ({ ok: true, seed: treePreset.defaultTreeSeed() }));
ipcMain.handle('wb-project:dirs-have-files', async (_e, rootPath, relPaths) => (Array.isArray(relPaths) ? relPaths : []).map(() => 'missing'));
ipcMain.handle('wb-project:open-path', async () => ({ ok: true }));

app.whenReady().then(async () => {
  win = new BrowserWindow({
    width: 1440,
    height: 900,
    show: false,
    webPreferences: { preload: path.join(__dirname, '..', 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: false },
  });
  win.webContents.on('console-message', (_e, level, message) => {
    if (message && message.indexOf('Electron Security Warning') !== -1) return;
    if (level >= 2) errors.push(message);
  });
  await win.loadFile(path.join(__dirname, '..', 'src', 'index.html'));
  const ready = await waitFor(async () => (await count('.lc-item-row')) === 5 && (await count('.sd-card')) === 2, 15000);
  check('首页三栏与 5 条交付物 + 右栏两张卡片渲染', !!ready, JSON.stringify({ rows: await count('.lc-item-row'), cards: await count('.sd-card') }));
  if (!ready) return finish();

  // 1. 新四框布局：左导航通高 208；右上甘特图、右下并排「超期报警 + 待办」（各约 3 条高、双列不滚动）
  await sleep(200);
  const layout = await run(`(function(){
    var shell=document.querySelector('.lc-shell');
    var kids=[].slice.call(shell.children).map(function(c){ return c.className.split(' ')[0]; });
    var navEl=document.querySelector('.lc-nav'), sideEl=document.querySelector('.lc-side');
    var nav=navEl.getBoundingClientRect(), side=sideEl.getBoundingClientRect();
    var viewEl=document.querySelector('#view'), view=viewEl.getBoundingClientRect();
    var gantt=document.querySelector('.lc-card').getBoundingClientRect();
    var cards=[].slice.call(document.querySelectorAll('.sd-card'));
    var cr=cards.map(function(c){ return c.getBoundingClientRect(); });
    var cs=cards.map(function(c){ var s=getComputedStyle(c); return s.borderRadius+'|'+s.borderTopWidth+'|'+s.boxShadow; });
    var ns=getComputedStyle(navEl);
    var al=document.querySelector('.sd-alert-list'), tl=document.querySelector('.sd-todo-list');
    return { kids:kids, navW:nav.width, navLeft:nav.left, navRight:nav.right, navTop:nav.top, navBottom:nav.bottom, sideW:side.width, sideLeft:side.left, sideRight:side.right, sideTop:side.top, sideBottom:side.bottom, viewLeft:view.left, viewRight:view.right, viewTop:view.top, viewBottom:view.bottom, ganttLeft:gantt.left, ganttRight:gantt.right, ganttTop:gantt.top, ganttBottom:gantt.bottom,
      cards:cr.map(function(r){ return { w:r.width, h:r.height, top:r.top, bottom:r.bottom, left:r.left, right:r.right }; }),
      navStyle: ns.borderRadius+'|'+ns.borderTopWidth+'|'+ns.boxShadow, cardStyle: cs,
      viewOverflow:getComputedStyle(viewEl).overflow,
      alertDisplay:getComputedStyle(al).display, alertOverflow:getComputedStyle(al).overflowY, todoDisplay:getComputedStyle(tl).display, todoOverflow:getComputedStyle(tl).overflowY,
      alertCols:getComputedStyle(al).gridTemplateColumns.split(' ').length, todoCols:getComputedStyle(tl).gridTemplateColumns.split(' ').length,
      titles:[].slice.call(document.querySelectorAll('.sd-card-title')).map(function(x){ return x.textContent; }) };
  })()`);
  check('四框顺序与位置：导航 208px 通高，甘特图在右上，侧栏移到甘特下方且与甘特同宽（不再占右侧栏）',
    layout.kids.join(',') === 'lc-nav,lc-page,lc-side' && Math.abs(layout.navW - 208) <= 1 && Math.abs(layout.sideW - (layout.ganttRight - layout.ganttLeft)) <= 1.5 &&
      near0(layout.sideLeft, layout.ganttLeft) && near0(layout.sideRight, layout.ganttRight) && near0(layout.sideTop - layout.ganttBottom, 16) && layout.ganttBottom < layout.sideTop,
    JSON.stringify({ navW: layout.navW, sideW: layout.sideW, ganttW: layout.ganttRight - layout.ganttLeft, sideLeft: layout.sideLeft, ganttLeft: layout.ganttLeft, gapV: layout.sideTop - layout.ganttBottom }));
  function near(a, b) { return Math.abs(a - b) <= 1.5; }
  function near0(a, b) { return Math.abs(a - b) <= 1.5; }
  check('首页四框等距 16px：外圈四边留白、导航↔甘特、甘特↔下方卡片、两张卡片之间间距一致，外层无滚动条',
    layout.viewOverflow === 'hidden' &&
      near(layout.navLeft - layout.viewLeft, 16) && near(layout.ganttTop - layout.viewTop, 16) && near(layout.viewRight - layout.sideRight, 16) && near(layout.viewBottom - layout.sideBottom, 16) &&
      near(layout.ganttLeft - layout.navRight, 16) && near(layout.sideTop - layout.ganttBottom, 16) && near(layout.cards[1].left - layout.cards[0].right, 16),
    JSON.stringify({ navLeft: layout.navLeft - layout.viewLeft, top: layout.ganttTop - layout.viewTop, right: layout.viewRight - layout.sideRight, bottom: layout.viewBottom - layout.sideBottom, g1: layout.ganttLeft - layout.navRight, vgap: layout.sideTop - layout.ganttBottom, hgap: layout.cards[1].left - layout.cards[0].right, overflow: layout.viewOverflow }));
  check('下方两张卡片：标题「超期报警」「待办」、并排等宽等高、与导航同圆角/边框/阴影、底边贴页面底部 16px、高度压到约 3 条（220px）',
    layout.titles.join(',') === '超期报警,待办' && layout.cards.length === 2 && Math.abs(layout.cards[0].w - layout.cards[1].w) <= 1 && Math.abs(layout.cards[0].h - layout.cards[1].h) <= 1 &&
      layout.cards[0].h <= 224 && layout.cards[0].h >= 180 &&
      layout.cardStyle.every(function(s){ return s === layout.navStyle; }) && layout.cardStyle[0].indexOf('none') !== 0 &&
      near(layout.viewBottom - layout.navBottom, 16) && near(layout.cards[0].bottom - layout.sideBottom, 0) && near(layout.cards[1].bottom - layout.sideBottom, 0),
    JSON.stringify({ titles: layout.titles, h: layout.cards.map(function(c){ return c.h; }), w: layout.cards.map(function(c){ return c.w; }) }));
  check('两张卡片列表均为双列、不出现内部滚动（overflow hidden）',
    layout.alertDisplay === 'grid' && layout.todoDisplay === 'grid' && layout.alertCols === 2 && layout.todoCols === 2 && layout.alertOverflow === 'hidden' && layout.todoOverflow === 'hidden',
    JSON.stringify({ ad: layout.alertDisplay, td: layout.todoDisplay, ac: layout.alertCols, tc: layout.todoCols, ao: layout.alertOverflow, to: layout.todoOverflow }));

  // 1.2 点卡片打开详情弹窗：完整内容可滚动
  const alertFull = await count('.sd-alert-row');
  await run("(function(){ var c=document.querySelector('.sd-alerts'); if(c) c.click(); return true; })()");
  const detailInfo = await waitFor(async () => {
    const t = await dlgTitle();
    if (!t) return null;
    return run("(function(){ var d=document.querySelector('.wb-dialog .sd-detail'); if(!d) return null; var cs=getComputedStyle(d); return { title:(document.querySelector('.wb-dialog-title')||{}).textContent||'', kind:d.className, rows:d.querySelectorAll('.sd-alert-row').length, overflowY:cs.overflowY, todoShown:!!d.querySelector('.sd-todos') && getComputedStyle(d.querySelector('.sd-todos')).display!=='none' }; })()");
  }, 3000);
  check('点超期报警卡片打开详情弹窗：标题带数量、完整列表复用、弹窗内可滚动、只显示报警不显示待办',
    !!detailInfo && detailInfo.title.indexOf('超期报警（') === 0 && detailInfo.kind.indexOf('is-alerts') !== -1 && detailInfo.rows === alertFull && alertFull > 0 && detailInfo.overflowY === 'auto' && detailInfo.todoShown === false,
    JSON.stringify({ detailInfo, alertFull }));
  await run("(function(){ var b=document.querySelector('.wb-dialog .wb-close'); if(b) b.click(); return true; })()");
  await waitFor(async () => (await count('.wb-dialog')) === 0, 3000);

  // 1.3 Ctrl+滚轮横向无级缩放：默认 100% 每天独立一格、最小档不可再缩、向上连续放大、点击复位
  const zoom0 = await run("(function(){ var c=document.querySelector('.lc-chart'); var cs=getComputedStyle(c); var days=[].slice.call(document.querySelectorAll('.lc-day')); return { dayW:parseFloat(cs.getPropertyValue('--lc-day-w'))||0, zoom:c.dataset.zoom, label:(document.querySelector('.lc-zoom b')||{}).textContent||'', dayCount:days.length, allSingle:days.length>0 && days.every(function(d){ return Number(d.dataset.span)===1 && d.textContent.trim()!==''; }) }; })()");
  check('默认即最小档：日宽 16px、100%、日期每天独立一格（单日刻度且都有日期数字）',
    zoom0.dayW === 16 && zoom0.zoom === '100' && zoom0.label === '100%' && zoom0.allSingle && zoom0.dayCount > 30, JSON.stringify(zoom0));
  await run("(function(){ var s=document.querySelector('.lc-scroll'); var r=s.getBoundingClientRect(); s.dispatchEvent(new WheelEvent('wheel',{bubbles:true,cancelable:true,ctrlKey:true,deltaY:120,clientX:r.left+r.width/2,clientY:r.top+80})); return true; })()");
  await sleep(90);
  const zoomMin = await run("(function(){ var c=document.querySelector('.lc-chart'); return { dayW:parseFloat(getComputedStyle(c).getPropertyValue('--lc-day-w'))||0, zoom:c.dataset.zoom, label:(document.querySelector('.lc-zoom b')||{}).textContent||'' }; })()");
  check('Ctrl+滚轮向下：默认已是最小档，不能再缩小（仍 16px / 100%）', zoomMin.dayW === 16 && zoomMin.zoom === '100' && zoomMin.label === '100%', JSON.stringify(zoomMin));
  await run("(function(){ var s=document.querySelector('.lc-scroll'); var r=s.getBoundingClientRect(); s.dispatchEvent(new WheelEvent('wheel',{bubbles:true,cancelable:true,ctrlKey:true,deltaY:-120,clientX:r.left+r.width/2,clientY:r.top+80})); return true; })()");
  const zoomIn = await waitFor(() => run("(function(){ var c=document.querySelector('.lc-chart'); var z=parseInt(c.dataset.zoom,10)||100; return z>100 ? { dayW:parseFloat(getComputedStyle(c).getPropertyValue('--lc-day-w'))||0, zoom:z, label:(document.querySelector('.lc-zoom b')||{}).textContent||'' } : null; })()"), 2000);
  check('Ctrl+滚轮向上：横向连续放大（日宽 >16px 且 ≤64px、百分比同步更新）', !!zoomIn && zoomIn.dayW > 16 && zoomIn.dayW <= 64 && zoomIn.label === zoomIn.zoom + '%', JSON.stringify(zoomIn));
  await run("(function(){ var b=document.querySelector('.lc-zoom'); if(b) b.click(); return true; })()");
  const zoomReset = await waitFor(() => run("(function(){ var c=document.querySelector('.lc-chart'); var cs=getComputedStyle(c); return parseFloat(cs.getPropertyValue('--lc-day-w')) === 16 && c.dataset.zoom === '100' ? { ok:true } : null; })()"), 2000);
  check('点击底部缩放百分比复位到 100%（日宽回到 16px）', !!zoomReset, JSON.stringify(zoomReset));

  // 1.5 表头重构：项目名/阶段信息移入左上角固定列、周数行（ISO 周 WKxx）、无顶栏、底部右下角添加按钮、侧栏左下角日期、底栏已删除
  const isoToday = D.isoWeek(today);
  const headInfo = await run(`(function(){
    var card=document.querySelector('.lc-card').getBoundingClientRect();
    var scroll=document.querySelector('.lc-scroll').getBoundingClientRect();
    var corner=document.querySelector('.lc-corner');
    var cornerR=corner.getBoundingClientRect();
    var name=(corner.querySelector('.lc-project-name')||{}).textContent||'';
    var meta=(corner.querySelector('.lc-meta')||{}).textContent.replace(/\\s+/g,' ').trim();
    var head=document.querySelector('.lc-head-tl');
    var order=[].slice.call(head.children).map(function(c){ return c.className.split(' ')[0]; });
    var weeks=[].slice.call(document.querySelectorAll('.lc-weeks .lc-week'));
    var chart=document.querySelector('.lc-chart');
    var tlW=parseFloat(getComputedStyle(chart).getPropertyValue('--lc-tl-w'))||0;
    var wkSum=weeks.reduce(function(a,w){ return a+w.getBoundingClientRect().width; },0);
    var todayWk=document.querySelector('.lc-weeks .lc-week[data-week="WK${isoToday.week}"]');
    var foot=document.querySelector('.lc-card > .lc-foot');
    var fr=foot ? foot.getBoundingClientRect() : null;
    var legend=document.querySelector('.lc-foot .lc-legend');
    var lr=legend ? legend.getBoundingClientRect() : null;
    var acts=document.querySelector('.lc-foot .lc-actions');
    var ar=acts ? acts.getBoundingClientRect() : null;
    var actsText=acts ? [].slice.call(acts.querySelectorAll('button')).map(function(b){ return b.textContent.trim(); }) : [];
    var sb=document.getElementById('sidebar');
    var sbR=sb ? sb.getBoundingClientRect() : null;
    var dateEl=document.getElementById('sidebar-date');
    var dr=dateEl ? dateEl.getBoundingClientRect() : null;
    return {
      topCount:document.querySelectorAll('.lc-top').length,
      cornerSticky:getComputedStyle(corner).position,
      cornerH:cornerR.height,
      headH:document.querySelector('.lc-header-row').getBoundingClientRect().height,
      name:name, meta:meta, metaHasToday:meta.indexOf('今天')!==-1,
      order:order, weeks:weeks.length, wkSum:Math.round(wkSum), tlW:tlW,
      wkLabelsOk:weeks.every(function(w){ var t=w.textContent.trim(); var d=w.dataset.week||''; return !t || (t===d && /^WK\\d+$/.test(t)); }),
      todayWkText:todayWk ? todayWk.textContent.trim() : '',
      todayWkTitle:todayWk ? (todayWk.getAttribute('title')||'') : '',
      footActs:actsText,
      actsAtBottomRight: !!ar && ar.top >= scroll.bottom - 2 && ar.right <= card.right + 1 && ar.right >= card.right - 24,
      legendLeft: !!lr && lr.left <= card.left + 30,
      topBarCount:document.querySelectorAll('.statusbar').length,
      busNode:document.querySelectorAll('#bus-state, #save-state').length,
      dateText:dateEl ? dateEl.textContent : '',
      dateInSidebarLeftBottom: !!dr && !!sbR && dr.left >= sbR.left && dr.right <= sbR.right + 1 && window.innerHeight - dr.bottom <= 16 && dr.bottom <= window.innerHeight + 1,
    };
  })()`);
  check('首页顶栏已移除：项目名与「当前阶段 · 阶段进度」在表头左上角固定列（垂直居中、无今天 chip、无 .lc-top）',
    headInfo.topCount === 0 && headInfo.cornerSticky === 'sticky' && Math.abs(headInfo.cornerH - headInfo.headH) <= 2 && headInfo.name === '洞察项目一' && headInfo.meta.indexOf('当前') !== -1 && headInfo.meta.indexOf('阶段 ') !== -1 && headInfo.metaHasToday === false, JSON.stringify(headInfo));
  check('表头从上到下：阶段色块 → 月份 → 周数行 → 日期（有 pin 时其下为 pin 轨）；周数行 WKxx 宽度合计等于时间轴宽度，今天所在周显示 ISO 周',
    headInfo.order.slice(0, 4).join(',') === 'lc-stage-track,lc-months,lc-weeks,lc-days' && headInfo.order.indexOf('lc-head-today') > 3 && headInfo.weeks >= 3 && Math.abs(headInfo.wkSum - headInfo.tlW) <= 2 && headInfo.wkLabelsOk === true &&
      headInfo.todayWkText === 'WK' + isoToday.week && headInfo.todayWkTitle.indexOf(isoToday.year + ' 年第 ' + isoToday.week + ' 周') !== -1, JSON.stringify({ order: headInfo.order, weeks: headInfo.weeks, todayWkText: headInfo.todayWkText, title: headInfo.todayWkTitle, isoToday }));
  check('「添加类别」「添加阶段」在甘特卡片底部右下角（图例在左），不带独立添加行', headInfo.footActs.join(',') === '添加类别,添加阶段' && headInfo.actsAtBottomRight === true && headInfo.legendLeft === true, JSON.stringify({ acts: headInfo.footActs, atBottomRight: headInfo.actsAtBottomRight, legendLeft: headInfo.legendLeft }));
  check('底栏（状态栏与总线消息）已删除；工作台日期位于左侧深色侧栏左下角显示「今天 YYYY-MM-DD」',
    headInfo.topBarCount === 0 && headInfo.busNode === 0 && headInfo.dateText === '今天 ' + today && headInfo.dateInSidebarLeftBottom === true, JSON.stringify({ dateText: headInfo.dateText, inSidebar: headInfo.dateInSidebarLeftBottom, topBar: headInfo.topBarCount }));

  // 1.8 进入首页：甘特横向自动把「今天」放到可视区正中（左侧冻结名称列不计）；同项目重渲染保持手工滚动
  const centerInfo = await run(`(function(){
    var scroll=document.querySelector('.lc-scroll');
    var chart=document.querySelector('.lc-chart');
    var line=document.querySelector('.lc-today-line');
    var sr=scroll.getBoundingClientRect(), lr=line.getBoundingClientRect();
    var labelW=parseFloat(getComputedStyle(chart).getPropertyValue('--lc-label-w'))||0;
    var viewCenter=sr.left+labelW+(sr.width-labelW)/2;
    var lineCenter=lr.left+lr.width/2;
    var max=Math.max(0, scroll.scrollWidth-scroll.clientWidth);
    return { diff:Math.abs(lineCenter-viewCenter), scrollLeft:scroll.scrollLeft, max:max, labelW:labelW, viewCenter:viewCenter, lineCenter:lineCenter };
  })()`);
  const atEdge = centerInfo.scrollLeft <= 0.5 || centerInfo.scrollLeft >= centerInfo.max - 0.5;
  check('进入首页：甘特横向自动让「今天」竖线居中（扣掉左侧冻结名称列；时间轴短或到头时允许贴边）',
    centerInfo.diff <= 2 || (atEdge && centerInfo.diff <= centerInfo.labelW), JSON.stringify(centerInfo));
  await run("document.querySelector('.lc-scroll').scrollLeft=120");
  await click('.lc-group-toggle[data-group="gA"]');
  await sleep(160);
  const keptCollapse = await run("document.querySelector('.lc-scroll').scrollLeft");
  await click('.lc-group-toggle[data-group="gA"]');
  await sleep(160);
  const keptExpand = await run("document.querySelector('.lc-scroll').scrollLeft");
  await run("document.querySelector('.lc-scroll').scrollLeft=0");
  check('同项目重渲染（折叠/展开分组）保持手工滚动位置，不跳回「今天」', keptCollapse === 120 && keptExpand === 120, JSON.stringify({ keptCollapse, keptExpand }));

  // 2. 甘特横向/纵向滚动左列冻结 + 名称左端对齐
  const frozen = await run(`(function(){
    var scroll=document.querySelector('.lc-scroll');
    scroll.scrollLeft=300; scroll.scrollTop=260;
    var sr=scroll.getBoundingClientRect();
    var hr=document.querySelector('.lc-header-row').getBoundingClientRect();
    var corner=document.querySelector('.lc-corner').getBoundingClientRect();
    var grp=document.querySelector('.lc-group-row[data-group="gA"] .lc-label').getBoundingClientRect();
    var row=document.querySelector('.lc-item-row[data-item="it_doing"]');
    var lbl=row.querySelector('.lc-item-label').getBoundingClientRect();
    var row2=document.querySelector('.lc-item-row[data-item="it_todo"]');
    var name1=row.querySelector('.lc-item-name'), name2=row2.querySelector('.lc-item-name');
    var n1=name1.getBoundingClientRect(), n2=name2.getBoundingClientRect();
    var p1=parseFloat(getComputedStyle(name1).paddingLeft), p2=parseFloat(getComputedStyle(name2).paddingLeft);
    var folder=row.querySelector('.lc-dir-btn').getBoundingClientRect();
    var range1=row.querySelector('.lc-item-range').getBoundingClientRect(), range2=row2.querySelector('.lc-item-range').getBoundingClientRect();
    var res={ scrollLeft:scroll.scrollLeft, scrollTop:scroll.scrollTop, headerPos:getComputedStyle(document.querySelector('.lc-header-row')).position, headerTopDiff:Math.abs(hr.top-sr.top), cornerLeftDiff:Math.abs(corner.left-sr.left), groupLeftDiff:Math.abs(grp.left-sr.left), itemLeftDiff:Math.abs(lbl.left-sr.left),
      textLeftDiff:Math.abs((n1.left+p1)-(n2.left+p2)), textLeft:n1.left+p1-lbl.left, folderInSlot:folder.left-lbl.left>=15 && folder.right<=n1.left+p1-7, folder2:!!row2.querySelector('.lc-dir-btn'),
      rangeRightDiff:Math.abs(range1.right-range2.right), rangeInLabel:range1.right<=lbl.right+0.5 && range2.right<=row2.querySelector('.lc-item-label').getBoundingClientRect().right+0.5 };
    scroll.scrollLeft=0; scroll.scrollTop=0;
    return res;
  })()`);
  check('横向滚动 300px 左列冻结：表头左上角、分组行、交付物行标签均贴滚动区左边；表头吸顶定位',
    frozen.scrollLeft >= 299 && frozen.cornerLeftDiff <= 2 && frozen.groupLeftDiff <= 2 && frozen.itemLeftDiff <= 2 && frozen.headerPos === 'sticky' && frozen.headerTopDiff <= 2, JSON.stringify(frozen));
  check('有/无文件夹图标的交付物名称文字左端对齐（固定 44px 图标槽）、文件夹不压文字、日期范围右对齐',
    frozen.textLeftDiff <= 0.5 && frozen.folderInSlot && frozen.folder2 === false && frozen.rangeRightDiff <= 0.5 && frozen.rangeInLabel, JSON.stringify(frozen));

  // 3. 自动进度三态 + 二态状态点
  const prog = await run(`(function(){
    function info(id){ var bar=document.querySelector('.lc-item-bar[data-item="'+id+'"]'); var p=document.querySelector('.lc-prog[data-item="'+id+'"]'); return { bar:bar.className, bg:getComputedStyle(bar).backgroundColor, prog:p.className, done:p.dataset.done, status:bar.dataset.status }; }
    return { todo:info('it_todo'), doing:info('it_doing'), over:info('it_over'), done:info('it_done'),
      legend:(document.querySelector('.lc-legend')||{}).textContent.replace(/\\s+/g,' '),
      badProg:document.querySelectorAll('.lc-prog.is-doing, .lc-prog.is-todo').length,
      legendBars:[].slice.call(document.querySelectorAll('.lc-legend-bar')).map(function(x){ return x.className; }).join(',') };
  })()`);
  check('自动进度：未完成且今天<开始=未开始浅蓝虚线；今天>=开始=进行中琥珀；已过结束日仍未完成=超期红；已完成=绿色',
    prog.todo.bar.indexOf('is-todo') !== -1 && prog.todo.bg === 'rgb(237, 243, 246)' && prog.todo.prog.indexOf('is-open') !== -1 && prog.todo.done === '0' && prog.todo.status === 'todo' &&
      prog.doing.bar.indexOf('is-doing') !== -1 && prog.doing.bg === 'rgb(246, 239, 228)' && prog.doing.prog.indexOf('is-open') !== -1 &&
      prog.over.bar.indexOf('is-overdue') !== -1 && prog.over.bg === 'rgb(248, 235, 235)' && prog.over.prog.indexOf('is-open') !== -1 &&
      prog.done.bar.indexOf('is-done') !== -1 && prog.done.bg === 'rgb(233, 241, 235)' && prog.done.prog.indexOf('is-done') !== -1 && prog.done.done === '1' && prog.done.status === 'done',
    JSON.stringify(prog));
  check('图例为 未开始/进行中/超期/已完成（无「已交付」），状态点无 doing/todo 半圆样式', prog.legend.indexOf('未开始') !== -1 && prog.legend.indexOf('进行中') !== -1 && prog.legend.indexOf('超期') !== -1 && prog.legend.indexOf('已完成') !== -1 && prog.legend.indexOf('已交付') === -1 && prog.badProg === 0 && prog.legendBars === 'lc-legend-bar is-todo,lc-legend-bar is-doing,lc-legend-bar is-overdue,lc-legend-bar is-done', JSON.stringify({ legend: prog.legend, bad: prog.badProg, bars: prog.legendBars }));
  await click('.lc-prog[data-item="it_doing"]');
  const toDone = await waitFor(async () => diskLc().items.find((x) => x.id === 'it_doing').status === 'done' && (await run("(function(){ var b=document.querySelector('.lc-item-bar[data-item=\"it_doing\"]'); var p=document.querySelector('.lc-prog[data-item=\"it_doing\"]'); return b.classList.contains('is-done') && p.classList.contains('is-done') && p.dataset.done==='1'; })()")) === true, 4000);
  await click('.lc-prog[data-item="it_doing"]');
  const backTodo = await waitFor(async () => diskLc().items.find((x) => x.id === 'it_doing').status === 'todo' && (await run("(function(){ var b=document.querySelector('.lc-item-bar[data-item=\"it_doing\"]'); var p=document.querySelector('.lc-prog[data-item=\"it_doing\"]'); return b.classList.contains('is-doing') && p.classList.contains('is-open') && p.dataset.done==='0'; })()")) === true, 4000);
  check('二态状态点点击：未完成→已完成（绿勾 data-done=1）→ 再点回未完成（空心圆 data-done=0，仍按日期自动显示进行中）', !!toDone && !!backTodo && diskLc().items.every((x) => x.status === 'todo' || x.status === 'done'), JSON.stringify({ toDone: !!toDone, backTodo: !!backTodo }));

  // 4. 超期报警：未完成且 today>end 的交付物（不含已完成），按超期天数倒序
  const alerts1 = await run(`(function(){ return { count:(document.querySelector('[data-alert-count]')||{}).textContent||'', rows:[].slice.call(document.querySelectorAll('.sd-alert-row')).map(function(r){ return { kind:r.dataset.alertKind, tag:(r.querySelector('.sd-alert-tag')||{}).textContent||'', name:(r.querySelector('.sd-alert-name')||{}).textContent||'', date:(r.querySelector('.sd-alert-date')||{}).textContent||'', days:(r.querySelector('.sd-alert-days')||{}).textContent||'' }; }) }; })()`);
  check('超期报警列出未完成超期交付物（超期五项 5 天在前、超期两项 2 天在后），含类型标签/名称/日期/超期 N 天，已完成项不报警',
    alerts1.count === '2' && alerts1.rows.length === 2 &&
      alerts1.rows[0].kind === 'item' && alerts1.rows[0].tag === '交付物' && alerts1.rows[0].name === '超期五项' && alerts1.rows[0].date === add(-5) && alerts1.rows[0].days === '超期 5 天' &&
      alerts1.rows[1].name === '超期两项' && alerts1.rows[1].date === add(-2) && alerts1.rows[1].days === '超期 2 天' &&
      alerts1.rows.every(function (r) { return r.name !== '已完成项'; }), JSON.stringify(alerts1));

  // 5. pin：新增 / 校验 / 已有日期编辑 / 悬停气泡 / 右键菜单 / 超期报警联动
  const pinDate = add(-10);
  await clickDay(pinDate, 0.5);
  const addPinInit = await waitFor(async () => (await dlgTitle()) === '添加标记' ? run("({ title:(document.querySelector('.wb-dialog-title')||{}).textContent, date:(document.querySelector('.wb-dialog .lc-pin-date')||{}).value, ro:(document.querySelector('.wb-dialog .lc-pin-date')||{}).readOnly, name:(document.querySelector('.wb-dialog .lc-pin-name')||{}).value })") : null, 4000);
  check('点击日期格打开添加标记弹窗：日期可改（非只读、type=date）、名称输入为空', !!addPinInit && addPinInit.date === pinDate && addPinInit.ro === false && (await run("(document.querySelector('.wb-dialog .lc-pin-date')||{}).type")) === 'date' && addPinInit.name === '', JSON.stringify(addPinInit));
  await clickDlgPrimary();
  await sleep(140);
  const pinEmptyErr = await dlgErr();
  check('标记名称必填：空名称拦截并提示、不落盘', (await dlgTitle()) === '添加标记' && pinEmptyErr.indexOf('请填写标记名称') !== -1 && diskLc().pins.length === 0, pinEmptyErr);
  await setVal('.wb-dialog .lc-pin-name', '  样件评审  ');
  await clickDlgPrimary();
  await dialogClosed();
  const pinSaved = await waitFor(async () => { const ps = diskLc().pins; return ps.length === 1 && ps[0].name === '样件评审' && ps[0].date === pinDate && ps[0].done === false ? ps[0] : null; }, 4000);
  const pinDom1 = await waitDom("(function(){ var t=document.querySelector('.lc-pins'); var p=document.querySelector('.lc-pin'); if(!t || !p) return null; return { count:document.querySelectorAll('.lc-pin').length, cls:p.className, aria:p.getAttribute('aria-label'), bg:getComputedStyle(p.querySelector('.lc-pin-dot')).backgroundColor, tip:p.querySelector('.lc-pin-tip').textContent, day:p.dataset.pinDate }; })()", 4000);
  check('标记落盘（trim 名称、done=false），pin 轨出现在日期行下方、aria-label 含名字、未完成且已过期显示红色图钉',
    !!pinSaved && !!pinDom1 && pinDom1.count === 1 && pinDom1.day === pinDate && pinDom1.cls.indexOf('is-overdue') !== -1 && pinDom1.bg === 'rgb(148, 86, 86)' && pinDom1.aria.indexOf('样件评审') !== -1 && pinDom1.tip === '样件评审', JSON.stringify({ pinSaved, pinDom1 }));
  const pinOrient = await run("(function(){ var d=document.querySelector('.lc-pin-dot'); var t=document.querySelector('.lc-pin-tip'); var p=document.querySelector('.lc-pins').getBoundingClientRect(); var days=document.querySelector('.lc-days').getBoundingClientRect(); var m=new DOMMatrix(getComputedStyle(d).transform); return { a:m.a, b:m.b, tipTop:getComputedStyle(t).top, tipBottom:getComputedStyle(t).bottom, trackBelowDays:p.top >= days.bottom - 1 }; })()");
  check('pin 图钉翻转：尖端朝上指向日期（旋转 135°，cos=-0.707/sin=0.707）、名称气泡移到下方、图钉轨位于日期行下方',
    Math.abs(pinOrient.a + 0.7071) < 0.02 && Math.abs(pinOrient.b - 0.7071) < 0.02 && pinOrient.tipTop === '20px' && pinOrient.tipBottom === 'auto' && pinOrient.trackBelowDays === true, JSON.stringify(pinOrient));
  const alerts2 = await run("[].slice.call(document.querySelectorAll('.sd-alert-row')).map(function(r){ return { kind:r.dataset.alertKind, tag:(r.querySelector('.sd-alert-tag')||{}).textContent||'', name:(r.querySelector('.sd-alert-name')||{}).textContent||'', days:(r.querySelector('.sd-alert-days')||{}).textContent||'' }; })");
  const alertCount2 = await run("(document.querySelector('[data-alert-count]')||{}).textContent||''");
  check('未完成且今日晚于 pin 日期 → 进入超期报警（标记类型、超期 10 天排最前，总数 3）', alertCount2 === '3' && alerts2.length === 3 && alerts2[0].kind === 'pin' && alerts2[0].tag === '标记' && alerts2[0].name === '样件评审' && alerts2[0].days === '超期 10 天', JSON.stringify({ alertCount2, alerts2 }));
  const tipShown = await run("(function(){ var p=document.querySelector('.lc-pin'); p.focus(); p.dispatchEvent(new FocusEvent('focusin',{bubbles:true})); var t=p.querySelector('.lc-pin-tip'); var shown={ display:getComputedStyle(t).display, text:t.textContent, cls:p.className, active:document.activeElement===p }; p.dispatchEvent(new FocusEvent('focusout',{bubbles:true})); var hidden=getComputedStyle(t).display; p.blur(); return { shown:shown, hidden:hidden }; })()");
  check('图钉聚焦显示名字气泡（含可读文本），失焦隐藏', tipShown.shown.display === 'block' && tipShown.shown.text === '样件评审' && tipShown.shown.cls.indexOf('is-tip') !== -1 && tipShown.shown.active === true && tipShown.hidden === 'none', JSON.stringify(tipShown));
  await run("document.activeElement && document.activeElement.blur && document.activeElement.blur()");
  await clickDay(pinDate, 0.5);
  const editPinInit = await waitFor(async () => (await dlgTitle()) === '编辑标记' ? run("({ title:(document.querySelector('.wb-dialog-title')||{}).textContent, date:(document.querySelector('.wb-dialog .lc-pin-date')||{}).value, name:(document.querySelector('.wb-dialog .lc-pin-name')||{}).value, btns:[].slice.call(document.querySelectorAll('.wb-dialog-foot button')).map(function(b){ return b.textContent.trim(); }) })") : null, 4000);
  check('已有标记的日期再次点击日期格 → 打开编辑弹窗（预填名称、带删除按钮），不会新增第二个', !!editPinInit && editPinInit.date === pinDate && editPinInit.name === '样件评审' && editPinInit.btns.indexOf('删除') !== -1, JSON.stringify(editPinInit));
  await setVal('.wb-dialog .lc-pin-name', '样件评审改');
  await clickDlgPrimary();
  await dialogClosed();
  const pinEdited = await waitFor(async () => { const ps = diskLc().pins; return ps.length === 1 && ps[0].name === '样件评审改' && ps[0].done === false ? ps[0] : null; }, 4000);
  await sleep(150);
  const pinAfterEdit = await run("(function(){ var p=document.querySelector('.lc-pin'); return { count:document.querySelectorAll('.lc-pin').length, tip:p.querySelector('.lc-pin-tip').textContent, aria:p.getAttribute('aria-label') }; })()");
  check('同日编辑改名落盘：仍只有 1 个 pin、名称与气泡/aria-label 同步更新、完成态保留', !!pinEdited && pinAfterEdit.count === 1 && pinAfterEdit.tip === '样件评审改' && pinAfterEdit.aria.indexOf('样件评审改') !== -1, JSON.stringify({ pinEdited, pinAfterEdit }));
  await click('.lc-pin');
  await sleep(200);
  const pinClickEdit = await dlgTitle();
  await clickDlgBtn('取消');
  await dialogClosed();
  check('点击已有图钉打开编辑弹窗（取消不改数据）', pinClickEdit === '编辑标记' && diskLc().pins.length === 1 && diskLc().pins[0].name === '样件评审改', pinClickEdit);

  // 右键菜单：已完成 / 未完成 / 删除
  await rightClickPin();
  const menu1 = await waitFor(async () => { const l = await menuLabels(); return l.length ? l : null; }, 3000);
  check('右击图钉弹出菜单：已完成 / 未完成(当前，禁用) / 删除(danger)', !!menu1 && menu1.join(',') === '已完成,未完成[禁用],删除!', JSON.stringify(menu1));
  await clickMenu('已完成');
  const pinDone = await waitFor(async () => { const ps = diskLc().pins; return ps.length === 1 && ps[0].done === true ? ps[0] : null; }, 4000);
  await sleep(150);
  const pinDoneDom = await run("(function(){ var p=document.querySelector('.lc-pin'); return { cls:p.className, bg:getComputedStyle(p.querySelector('.lc-pin-dot')).backgroundColor }; })()");
  const alertCount3 = await run("(document.querySelector('[data-alert-count]')||{}).textContent||''");
  const alertNames3 = await run("[].slice.call(document.querySelectorAll('.sd-alert-row')).map(function(r){ return (r.querySelector('.sd-alert-name')||{}).textContent||''; })");
  check('右键「已完成」：done=true、图钉变绿、不再进入超期报警（总数回 2）', !!pinDone && pinDoneDom.cls.indexOf('is-done') !== -1 && pinDoneDom.bg === 'rgb(75, 111, 91)' && alertCount3 === '2' && alertNames3.indexOf('样件评审改') === -1, JSON.stringify({ pinDone, pinDoneDom, alertCount3, alertNames3 }));
  // 当前完成态菜单项标出并禁用：点击当前项不写盘、不重渲染
  await run("(function(){ var s=window.Workbench.storage; if(!s.__smokeOrigUpdate){ s.__smokeOrigUpdate=s.update.bind(s); s.__smokeUpdateCount=0; s.update=function(){ s.__smokeUpdateCount++; return s.__smokeOrigUpdate.apply(null, arguments); }; } s.__smokeUpdateCount=0; return true; })()");
  await rightClickPin();
  const menuDone = await waitFor(async () => { const l = await menuLabels(); return l.length ? l : null; }, 3000);
  const pinClsBefore = await run("document.querySelector('.lc-pin').className");
  await clickMenu('已完成');
  await sleep(220);
  const curClickRes = await run("({ updates:window.Workbench.storage.__smokeUpdateCount, pinCls:document.querySelector('.lc-pin').className })");
  await run("(function(){ if(window.WBOverlay && window.WBOverlay.ui && window.WBOverlay.ui.closeMenus) window.WBOverlay.ui.closeMenus(); return true; })()");
  check('右键菜单按当前完成态标出并禁用当前项（已完成[禁用]/未完成 可选）；点当前项不写盘、不重渲染',
    !!menuDone && menuDone.join(',') === '已完成[禁用],未完成,删除!' && curClickRes.updates === 0 && curClickRes.pinCls === pinClsBefore, JSON.stringify({ menuDone, curClickRes }));
  await rightClickPin();
  await waitFor(async () => (await menuLabels()).length > 0, 3000);
  await clickMenu('未完成');
  const pinUndone = await waitFor(async () => { const ps = diskLc().pins; return ps.length === 1 && ps[0].done === false ? ps[0] : null; }, 4000);
  await sleep(150);
  const pinUndoneDom = await run("(function(){ var p=document.querySelector('.lc-pin'); return { cls:p.className, bg:getComputedStyle(p.querySelector('.lc-pin-dot')).backgroundColor }; })()");
  const alertCount4 = await run("(document.querySelector('[data-alert-count]')||{}).textContent||''");
  check('右键「未完成」：done=false、图钉恢复超期红、重新进入超期报警（总数 3）', !!pinUndone && pinUndoneDom.cls.indexOf('is-overdue') !== -1 && pinUndoneDom.bg === 'rgb(148, 86, 86)' && alertCount4 === '3', JSON.stringify({ pinUndone, pinUndoneDom, alertCount4 }));
  await rightClickPin();
  await waitFor(async () => (await menuLabels()).length > 0, 3000);
  await clickMenu('删除');
  const pinGone = await waitFor(async () => diskLc().pins.length === 0, 4000);
  await sleep(150);
  const pinGoneDom = await run("({ pins:document.querySelectorAll('.lc-pin').length, track:document.querySelectorAll('.lc-pins').length, alerts:(document.querySelector('[data-alert-count]')||{}).textContent||'' })");
  check('右键「删除」：pin 删除落盘、无 pin 时 pin 轨消失、超期报警回 2 条', !!pinGone && pinGoneDom.pins === 0 && pinGoneDom.track === 0 && pinGoneDom.alerts === '2', JSON.stringify(pinGoneDom));

  // 编辑弹窗「删除」按钮：页面内二次确认（不走 window.confirm，避免 Windows 原生框关闭后失焦无法键入）
  await run("(function(){ window.__nativeConfirm = 0; window.__smokeConfirm = window.confirm; window.confirm = function(){ window.__nativeConfirm++; return false; }; return true; })()");
  const delDate = add(-8);
  await clickDay(delDate, 0.5);
  await waitFor(async () => (await dlgTitle()) === '添加标记', 4000);
  await setVal('.wb-dialog .lc-pin-name', '待删标记');
  await clickDlgPrimary();
  await dialogClosed();
  const delPinSaved = await waitFor(async () => { const ps = diskLc().pins; return ps.length === 1 && ps[0].name === '待删标记' && ps[0].date === delDate ? ps[0] : null; }, 4000);
  const delPinDom = await waitDom("(function(){ var p=document.querySelector('.lc-pin[data-pin-date=\"" + delDate + "\"]'); return p ? { tip:p.querySelector('.lc-pin-tip').textContent } : null; })()", 4000);
  await click(`.lc-pin[data-pin-date="${delDate}"]`);
  const delDlgOpened = await waitFor(async () => (await dlgTitle()) === '编辑标记', 4000);
  const delDlgHasBtn = await run("[].slice.call(document.querySelectorAll('.wb-dialog-foot button')).some(function(b){ return b.textContent.trim()==='删除'; })");
  await clickDlgBtn('删除');
  await sleep(140);
  const delArm = await run("(function(){ var btns=[].slice.call(document.querySelectorAll('.wb-dialog-foot button')).map(function(b){ return b.textContent.trim(); }); var err=(document.querySelector('.wb-dialog .lc-form-err:not([hidden])')||{}).textContent||''; return { btns:btns, err:err, open:!!document.querySelector('.wb-dialog'), native:window.__nativeConfirm, pins:document.querySelectorAll('.lc-pin').length }; })()");
  await clickDlgBtn('取消');
  await sleep(80);
  const delRestore = await run("(function(){ var btns=[].slice.call(document.querySelectorAll('.wb-dialog-foot button')).map(function(b){ return b.textContent.trim(); }); return { btns:btns, errHidden:!document.querySelector('.wb-dialog .lc-form-err:not([hidden])'), focused:document.activeElement===document.querySelector('.wb-dialog .lc-pin-name') }; })()");
  await clickDlgBtn('删除');
  await sleep(80);
  await clickDlgBtn('确认删除');
  await dialogClosed();
  const delGone = await waitFor(async () => diskLc().pins.length === 0, 4000);
  await sleep(160);
  const delAfter = await run("({ pins:document.querySelectorAll('.lc-pin').length, track:document.querySelectorAll('.lc-pins').length, alerts:(document.querySelector('[data-alert-count]')||{}).textContent||'' })");
  // 回归：删除后立即新建 pin，添加标记弹窗名称输入框自动聚焦并能真实键入（原生 confirm 会让窗口失焦导致无法输入）
  await clickDay(delDate, 0.5);
  const addAgain = await waitFor(async () => (await dlgTitle()) === '添加标记' ? run("(function(){ var i=document.querySelector('.wb-dialog .lc-pin-name'); return { focused:document.activeElement===i, val:i && i.value, native:window.__nativeConfirm }; })()") : null, 4000);
  for (const ch of 'OK') { win.webContents.sendInputEvent({ type: 'keyDown', keyCode: ch }); win.webContents.sendInputEvent({ type: 'char', keyCode: ch }); win.webContents.sendInputEvent({ type: 'keyUp', keyCode: ch }); await sleep(30); }
  const addAgainTyped = await run("(function(){ var i=document.querySelector('.wb-dialog .lc-pin-name'); return { value:i && i.value, focused:document.activeElement===i, native:window.__nativeConfirm }; })()");
  await clickDlgBtn('取消');
  await dialogClosed();
  await run("(function(){ if(window.__smokeConfirm) window.confirm = window.__smokeConfirm; delete window.__smokeConfirm; delete window.__nativeConfirm; return true; })()");
  check('编辑标记弹窗点「删除」：页面内二次确认（取消/确认删除+提示、未调原生 confirm），取消可恢复底部按钮与焦点，确认后关闭、落盘移除、图钉轨消失、报警回 2 条',
    !!delPinSaved && !!delPinDom && !!delDlgOpened && delDlgHasBtn === true && delArm.open === true && delArm.btns.join(',') === '取消,确认删除' && delArm.err.indexOf('确定删除标记「待删标记」吗？') !== -1 && delArm.native === 0 && delArm.pins === 1 && delRestore.btns.join(',') === '删除,取消,保存' && delRestore.errHidden === true && delRestore.focused === true && !!delGone && delAfter.pins === 0 && delAfter.track === 0 && delAfter.alerts === '2',
    JSON.stringify({ delPinSaved: !!delPinSaved, delDlgOpened: !!delDlgOpened, delDlgHasBtn, delArm, delRestore, delGone: !!delGone, delAfter }));
  check('删除后立即新建标记：打开添加弹窗、名称输入框自动聚焦并可真实键入（无原生 confirm）',
    !!addAgain && addAgain.focused === true && addAgain.val === '' && addAgain.native === 0 && addAgainTyped.focused === true && addAgainTyped.value === 'OK' && addAgainTyped.native === 0, JSON.stringify({ addAgain, addAgainTyped }));

  // 6. 待办：全局清单
  const todoEmpty = await run("({ empty:(document.querySelector('.sd-todo-empty')||{}).textContent||'', rows:document.querySelectorAll('[data-todo-list] .sd-todo-row').length, doneBox:document.querySelector('[data-todo-done]').textContent })");
  check('待办初始空态提示，已完成分组为空', todoEmpty.empty.indexOf('暂无待办') !== -1 && todoEmpty.rows === 0 && todoEmpty.doneBox === '', JSON.stringify(todoEmpty));
  await setVal('.sd-todo-input', '   ');
  await click('.sd-todo-add-btn');
  await sleep(200);
  const blankAdd = await run("({ todos: (window.Workbench.storage.get()||{}).todos, focused: document.activeElement === document.querySelector('.sd-todo-input') })");
  check('待办空白不添加，输入框保持焦点', disk().todos.length === 0 && blankAdd.focused === true, JSON.stringify(blankAdd));
  await run("(function(){ var i=document.querySelector('.sd-todo-input'); i.focus(); i.value='  写周报  '; i.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true})); return true; })()");
  const todo1 = await waitFor(async () => { const ts = disk().todos; return ts.length === 1 && ts[0].text === '写周报' && ts[0].done === false ? ts : null; }, 4000);
  await sleep(150);
  const inputAfterEnter = await run("({ value:document.querySelector('.sd-todo-input').value, focused:document.activeElement===document.querySelector('.sd-todo-input') })");
  check('回车新增待办：trim 名称、done=false、清空输入框并保持焦点', !!todo1 && inputAfterEnter.value === '' && inputAfterEnter.focused === true, JSON.stringify({ todo1, inputAfterEnter }));
  // 新增失败保留输入、保存进行中防并发重复提交
  await run("(function(){ window.__nativeAlertCalls = 0; window.__smokeAlert = window.alert; window.alert = function(){ window.__nativeAlertCalls++; }; window.__smokeUpd = window.Workbench.storage.update; return true; })()");
  await setVal('.sd-todo-input', '失败保留');
  await run("(function(){ var s=window.Workbench.storage; window.__smokeUpdCalls=0; s.update=function(){ window.__smokeUpdCalls++; return Promise.resolve({ ok:false, error:'模拟失败' }); }; document.querySelector('.sd-todo-add-btn').click(); return true; })()");
  const failDlg = await waitFor(async () => run("(function(){ var d=document.querySelector('.wb-dialog'); if(!d) return null; var h=d.querySelector('.sf-hint'); if(!h) return null; return { title:(d.querySelector('.wb-dialog-title')||{}).textContent||'', text:h.textContent||'' }; })()"), 3000);
  const addFail = await run("({ value:document.querySelector('.sd-todo-input').value, calls:window.__smokeUpdCalls, todos:window.Workbench.storage.get().todos.length })");
  await clickDlgBtn('我知道了');
  await dialogClosed();
  check('待办新增保存失败：页面内提示（无原生 alert）、输入框保留原文、不落盘、不误清空',
    !!failDlg && failDlg.title === '保存失败' && failDlg.text === '模拟失败' && (await run('window.__nativeAlertCalls')) === 0 && addFail.value === '失败保留' && addFail.calls === 1 && addFail.todos === 1,
    JSON.stringify({ failDlg, addFail }));
  await run("(function(){ var s=window.Workbench.storage; window.__smokeUpdCalls=0; s.update=function(){ window.__smokeUpdCalls++; return new Promise(function(res){ window.__smokeResolve=function(){ res({ ok:true }); }; }); }; var b=document.querySelector('.sd-todo-add-btn'); var i=document.querySelector('.sd-todo-input'); b.click(); i.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true})); b.click(); return true; })()");
  await sleep(100);
  const addPending = await run("({ value:document.querySelector('.sd-todo-input').value, calls:window.__smokeUpdCalls })");
  await run("(function(){ if(window.__smokeResolve) window.__smokeResolve(); return true; })()");
  await sleep(120);
  const addResolved = await run("({ value:document.querySelector('.sd-todo-input').value, focused:document.activeElement===document.querySelector('.sd-todo-input') })");
  await run("(function(){ delete window.__smokeResolve; window.Workbench.storage.update = window.__smokeUpd; window.alert = window.__smokeAlert; delete window.__smokeUpd; delete window.__smokeAlert; return true; })()");
  check('待办新增保存中重复点击/回车只提交一次；保存成功后清空输入并保持焦点', addPending.value === '失败保留' && addPending.calls === 1 && addResolved.value === '' && addResolved.focused === true, JSON.stringify({ addPending, addResolved }));
  await setVal('.sd-todo-input', '评审准备');
  await click('.sd-todo-add-btn');
  const todo2 = await waitFor(async () => disk().todos.length === 2, 4000);
  await sleep(160);
  const rows2 = await todoRows();
  check('按钮新增置顶：新任务「评审准备」排在未完成列表顶部，原任务在下', !!todo2 && rows2.length === 2 && rows2[0].text === '评审准备' && rows2[1].text === '写周报', JSON.stringify(rows2));
  const idReview = disk().todos.find((t) => t.text === '评审准备').id;
  const idWrite = disk().todos.find((t) => t.text === '写周报').id;
  await click(`.sd-todo-row[data-todo-id="${idReview}"] .sd-todo-check`);
  const done1 = await waitFor(async () => { const t = disk().todos.find((x) => x.id === idReview); return t && t.done === true ? t : null; }, 4000);
  await sleep(160);
  const afterDone = await run("({ pending:[].slice.call(document.querySelectorAll('[data-todo-list] .sd-todo-row')).map(function(r){ return r.querySelector('.sd-todo-text').textContent; }), head:(document.querySelector('.sd-todo-done-head')||{}).textContent||'', doneRows:document.querySelectorAll('.sd-todo-done-list .sd-todo-row').length })");
  check('勾选完成：移出未完成列表，进入底部「已完成 1」分组且默认折叠', !!done1 && afterDone.pending.join(',') === '写周报' && afterDone.head.indexOf('已完成 1') !== -1 && afterDone.doneRows === 0, JSON.stringify(afterDone));
  await click('.sd-todo-done-head');
  await sleep(140);
  const expanded = await run("(function(){ var rows=[].slice.call(document.querySelectorAll('.sd-todo-done-list .sd-todo-row')); var r=rows[0]; return { n:rows.length, cls:r?r.className:'', text:r?r.querySelector('.sd-todo-text').textContent:'', deco:r?getComputedStyle(r.querySelector('.sd-todo-text')).textDecorationLine:'' }; })()");
  check('点击「已完成 N」展开：已完成项置灰删除线', expanded.n === 1 && expanded.cls.indexOf('is-done') !== -1 && expanded.text === '评审准备' && expanded.deco.indexOf('line-through') !== -1, JSON.stringify(expanded));
  await setVal('.sd-todo-input', '临时任务');
  await run("document.querySelector('.sd-todo-add-btn').click()");
  const todo3 = await waitFor(async () => disk().todos.length === 3, 4000);
  await sleep(160);
  const stillOpen = await run("document.querySelectorAll('.sd-todo-done-list .sd-todo-row').length");
  check('已完成分组展开状态会话内记忆（新增待办触发重绘后仍展开）', !!todo3 && stillOpen === 1, 'doneRows=' + stillOpen);
  const idTemp = disk().todos.find((t) => t.text === '临时任务').id;
  await click(`.sd-todo-row[data-todo-id="${idTemp}"] .sd-todo-del`);
  const tempGone = await waitFor(async () => !disk().todos.some((t) => t.id === idTemp), 4000);
  await sleep(140);
  await click(`.sd-todo-row[data-todo-id="${idReview}"] .sd-todo-check`);
  const undone = await waitFor(async () => { const t = disk().todos.find((x) => x.id === idReview); return t && t.done === false ? t : null; }, 4000);
  await sleep(160);
  const afterUndone = await run("({ pending:[].slice.call(document.querySelectorAll('[data-todo-list] .sd-todo-row')).map(function(r){ return r.querySelector('.sd-todo-text').textContent; }), doneBox:document.querySelector('[data-todo-done]').textContent })");
  check('已完成项可取消完成（回到未完成列表）与删除；无已完成项时底部分组消失', !!tempGone && !!undone && afterUndone.pending.length === 2 && afterUndone.pending.indexOf('评审准备') !== -1 && afterUndone.doneBox === '', JSON.stringify(afterUndone));
  // 行内编辑：Esc 取消 / 空白失焦不改 / 失焦保存 / Enter 保存
  await click(`.sd-todo-row[data-todo-id="${idWrite}"] .sd-todo-edit-btn`);
  const editInit = await waitFor(async () => (await count('.sd-todo-edit')) === 1 ? run("(function(){ var i=document.querySelector('.sd-todo-edit'); return { value:i.value, focused:document.activeElement===i }; })()") : null, 3000);
  await run("(function(){ var i=document.querySelector('.sd-todo-edit'); i.value='不应保存'; i.dispatchEvent(new Event('input',{bubbles:true})); i.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true})); return true; })()");
  await sleep(160);
  const afterEsc = await run("({ editing:document.querySelectorAll('.sd-todo-edit').length, text:document.querySelector('[data-todo-id=\"" + idWrite + "\"] .sd-todo-text').textContent })");
  check('行内编辑：预填当前名称并聚焦；Esc 取消不保存', !!editInit && editInit.value === '写周报' && editInit.focused === true && afterEsc.editing === 0 && afterEsc.text === '写周报' && disk().todos.find((t) => t.id === idWrite).text === '写周报', JSON.stringify({ editInit, afterEsc }));
  await click(`.sd-todo-row[data-todo-id="${idWrite}"] .sd-todo-edit-btn`);
  await waitFor(async () => (await count('.sd-todo-edit')) === 1, 3000);
  await run("(function(){ var i=document.querySelector('.sd-todo-edit'); i.focus(); i.value='   '; i.dispatchEvent(new Event('input',{bubbles:true})); i.dispatchEvent(new FocusEvent('focusout',{bubbles:true})); return true; })()");
  await sleep(180);
  const afterBlank = await run("({ editing:document.querySelectorAll('.sd-todo-edit').length, text:document.querySelector('[data-todo-id=\"" + idWrite + "\"] .sd-todo-text').textContent })");
  check('行内编辑失焦保存：空白不改（恢复原名）', afterBlank.editing === 0 && afterBlank.text === '写周报' && disk().todos.find((t) => t.id === idWrite).text === '写周报', JSON.stringify(afterBlank));
  await click(`.sd-todo-row[data-todo-id="${idWrite}"] .sd-todo-edit-btn`);
  await waitFor(async () => (await count('.sd-todo-edit')) === 1, 3000);
  await run("(function(){ var i=document.querySelector('.sd-todo-edit'); i.focus(); i.value='写周报(失焦)'; i.dispatchEvent(new Event('input',{bubbles:true})); i.dispatchEvent(new FocusEvent('focusout',{bubbles:true})); return true; })()");
  const renamed1 = await waitFor(async () => { const t = disk().todos.find((x) => x.id === idWrite); return t && t.text === '写周报(失焦)' ? t : null; }, 4000);
  await sleep(150);
  await click(`.sd-todo-row[data-todo-id="${idWrite}"] .sd-todo-edit-btn`);
  await waitFor(async () => (await count('.sd-todo-edit')) === 1, 3000);
  await run("(function(){ var i=document.querySelector('.sd-todo-edit'); i.value='写周报(回车)'; i.dispatchEvent(new Event('input',{bubbles:true})); i.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true})); return true; })()");
  const renamed2 = await waitFor(async () => { const t = disk().todos.find((x) => x.id === idWrite); return t && t.text === '写周报(回车)' ? t : null; }, 4000);
  await sleep(150);
  const renamedDom = await run("({ editing:document.querySelectorAll('.sd-todo-edit').length, text:document.querySelector('[data-todo-id=\"" + idWrite + "\"] .sd-todo-text').textContent })");
  check('行内编辑：失焦保存与 Enter 保存均落盘并刷新行文本', !!renamed1 && !!renamed2 && renamedDom.editing === 0 && renamedDom.text === '写周报(回车)' && disk().todos.find((t) => t.id === idWrite).text === '写周报(回车)', JSON.stringify({ renamed1: !!renamed1, renamed2: !!renamed2, renamedDom }));

  // 切项目：待办保留（全局共用），超期报警统计当前项目
  await setVal('.sd-todo-input', '全局任务');
  await run("document.querySelector('.sd-todo-add-btn').click()");
  const todo4 = await waitFor(async () => disk().todos.length === 3, 4000);
  await run("window.Workbench.storage.update(function(d){ d.activeProjectId='p2'; }, { source:'smoke:switch' }).then(function(r){ return !!(r && r.ok); })");
  const p2Ready = await waitFor(async () => disk().activeProjectId === 'p2' && (await run("(document.querySelector('.lc-project-name')||{}).textContent")) === '洞察项目二', 5000);
  await sleep(220);
  const inP2 = await run("({ rows:[].slice.call(document.querySelectorAll('[data-todo-list] .sd-todo-row')).map(function(r){ return r.querySelector('.sd-todo-text').textContent; }), alerts:(document.querySelector('[data-alert-count]')||{}).textContent||'', empty:(document.querySelector('.sd-alert-empty')||{}).textContent||'' })");
  check('切换项目：待办全局保留不变；超期报警改按当前项目统计（项目二无超期 → 暂无超期项）', !!todo4 && !!p2Ready && inP2.rows.join(',') === '全局任务,评审准备,写周报(回车)' && inP2.alerts === '0' && inP2.empty === '暂无超期项', JSON.stringify(inP2));
  await run("window.Workbench.storage.update(function(d){ d.activeProjectId='p1'; }, { source:'smoke:switch' }).then(function(r){ return !!(r && r.ok); })");
  const p1Ready = await waitFor(async () => disk().activeProjectId === 'p1' && (await run("(document.querySelector('.lc-project-name')||{}).textContent")) === '洞察项目一', 5000);
  await sleep(220);
  const backP1 = await run("({ rows:[].slice.call(document.querySelectorAll('[data-todo-list] .sd-todo-row')).map(function(r){ return r.querySelector('.sd-todo-text').textContent; }), alerts:(document.querySelector('[data-alert-count]')||{}).textContent||'' })");
  check('切回项目一：待办仍保留 3 项、超期报警恢复 2 条交付物', !!p1Ready && backP1.rows.length === 3 && backP1.alerts === '2', JSON.stringify(backP1));

  // 行内编辑 A 时点 B 的勾选：focusout 提交 A 不得用整表重绘吞掉紧随的 click，B 首次点击即生效
  await setVal('.sd-todo-input', '编辑甲');
  await click('.sd-todo-add-btn');
  await waitFor(async () => disk().todos.some((t) => t.text === '编辑甲'), 4000);
  await setVal('.sd-todo-input', '勾选乙');
  await click('.sd-todo-add-btn');
  const pairReady = await waitFor(async () => { const ts = disk().todos; return ts.length === 5 && ts.some((t) => t.text === '勾选乙') ? ts : null; }, 4000);
  const idA = (disk().todos.find((t) => t.text === '编辑甲') || {}).id;
  const idB = (disk().todos.find((t) => t.text === '勾选乙') || {}).id;
  await click(`.sd-todo-row[data-todo-id="${idA}"] .sd-todo-edit-btn`);
  await waitFor(async () => (await count('.sd-todo-edit')) === 1, 3000);
  await run("(function(){ var s=window.Workbench.storage; if(!s.__smokeOrigUpdate){ s.__smokeOrigUpdate=s.update.bind(s); s.__smokeUpdateCount=0; s.update=function(){ s.__smokeUpdateCount++; return s.__smokeOrigUpdate.apply(null, arguments); }; } s.__smokeUpdateCount=0; return true; })()");
  await run(`(function(){ var i=document.querySelector('.sd-todo-edit'); i.focus(); i.value='编辑甲改'; i.dispatchEvent(new Event('input',{bubbles:true})); var b=document.querySelector('.sd-todo-row[data-todo-id="${idB}"] .sd-todo-check'); i.dispatchEvent(new FocusEvent('focusout',{bubbles:true})); b.click(); return true; })()`);
  const linkedBoth = await waitFor(async () => { const ts = disk().todos; const a = ts.find((t) => t.id === idA); const b = ts.find((t) => t.id === idB); return a && b && a.text === '编辑甲改' && b.done === true ? { a, b } : null; }, 5000);
  await sleep(180);
  const linkedWrites = await run("window.Workbench.storage.__smokeUpdateCount");
  const linkedDom = await run("({ editing:document.querySelectorAll('.sd-todo-edit').length, active:(document.activeElement||{}).className||'', pending:[].slice.call(document.querySelectorAll('[data-todo-list] .sd-todo-row')).map(function(r){ var t=r.querySelector('.sd-todo-text'); return t ? t.textContent : '[is-editing]'; }), doneHead:(document.querySelector('.sd-todo-done-head')||{}).textContent||'', doneRows:document.querySelectorAll('.sd-todo-done-list .sd-todo-row').length })");
  check('行内编辑 A 时点 B 勾选：首次点击即完成 B、A 编辑同时保存（2 次写盘）、退出编辑且 B 进「已完成 1」',
    !!pairReady && !!linkedBoth && linkedWrites === 2 && linkedDom.editing === 0 && linkedDom.pending.indexOf('编辑甲改') !== -1 && linkedDom.pending.indexOf('勾选乙') === -1 && linkedDom.doneHead.indexOf('已完成 1') !== -1, JSON.stringify({ linked: !!linkedBoth, linkedWrites, linkedDom }));

  // 7. 阶段右拖互换：越过阈值互换位置（前阶段结尾不变）/ 未过阈值回弹 / 末阶段无效
  const dw = await dayWidth();
  await run("(function(){ var s=window.Workbench.storage; if(!s.__smokeOrigUpdate){ s.__smokeOrigUpdate=s.update.bind(s); s.__smokeUpdateCount=0; s.update=function(){ s.__smokeUpdateCount++; return s.__smokeOrigUpdate.apply(null, arguments); }; } s.__smokeUpdateCount=0; return true; })()");
  const before = diskLc().stages.map((s) => s.id + ':' + s.start + '~' + s.end).join(' ');
  await dragStart('.lc-stage-block[data-stage="st2"]', 900);
  const prevBelow = await dragMove('.lc-stage-block[data-stage="st2"]', 900 + 5 * dw);
  await dragUp('.lc-stage-block[data-stage="st2"]', 900 + 5 * dw, '');
  await sleep(140);
  const afterBelow = diskLc().stages.map((s) => s.id + ':' + s.start + '~' + s.end).join(' ');
  check('阶段右拖 +5 天未超过下一阶段一半（2*5=10 不大于 st3 的 10 天）：预览与结果回弹原布局、不落盘、storage 未写',
    prevBelow && prevBelow.dragging === true && prevBelow.s === add(13) && afterBelow === before && (await run("window.Workbench.storage.__smokeUpdateCount")) === 0, JSON.stringify({ prevBelow, before, afterBelow }));
  await sleep(450);
  await run("window.Workbench.storage.__smokeUpdateCount = 0; true");
  await dragStart('.lc-stage-block[data-stage="st2"]', 900);
  const prevSwap = await dragMove('.lc-stage-block[data-stage="st2"]', 900 + 6 * dw);
  const prevDom = await run(`(function(){ function r(id){ var b=document.querySelector('.lc-stage-block[data-stage="'+id+'"]'); return b.dataset.start+'~'+b.dataset.end; } return { st0:r('st0'), st1:r('st1'), st2:r('st2'), st3:r('st3') }; })()`);
  const midDisk = diskLc().stages.map((s) => s.id + ':' + s.start + '~' + s.end).join(' ');
  await dragUp('.lc-stage-block[data-stage="st2"]', 900 + 6 * dw, '.lc-stage-block[data-stage="st0"]');
  const swapped = await waitFor(async () => { const st = diskLc().stages; const a = st.find((s) => s.id === 'st2'); const b = st.find((s) => s.id === 'st3'); return a && b && a.start === add(23) && b.start === add(13) ? st : null; }, 4000);
  await sleep(160);
  const afterSwap = diskLc().stages;
  const byId = {};
  afterSwap.forEach((s) => { byId[s.id] = s; });
  const contiguous = afterSwap.slice().sort((a, b) => (a.start < b.start ? -1 : 1)).every((s, i, arr) => i === 0 || s.start === D.addDays(arr[i - 1].end, 1));
  const swapUpdates = await run("window.Workbench.storage.__smokeUpdateCount");
  check('右拖越过阈值（2*6=12>10）：预览中 st3 占原 st2 区块、st2 排其后、st0/st1 不动且预览不写盘',
    prevSwap && prevSwap.dragging === true && prevDom.st3 === add(13) + '~' + add(22) && prevDom.st2 === add(23) + '~' + add(32) && prevDom.st1 === add(3) + '~' + add(12) && prevDom.st0 === add(-7) + '~' + add(2) && midDisk === before, JSON.stringify({ prevSwap, prevDom, midDisk }));
  check('松手一次落盘互换：st1 结尾 +12 不变（前阶段完全不变）、st3 +13~+22、st2 +23~+32、各阶段时长 10 天、首尾相连、拖后 click 被抑制',
    !!swapped && byId.st0.start === add(-7) && byId.st0.end === add(2) && byId.st1.start === add(3) && byId.st1.end === add(12) && byId.st3.start === add(13) && byId.st3.end === add(22) && byId.st2.start === add(23) && byId.st2.end === add(32) &&
      afterSwap.every((s) => D.daysBetween(s.start, s.end) + 1 === 10) && contiguous && swapUpdates === 1 && (await count('.wb-dialog')) === 0, JSON.stringify({ afterSwap, swapUpdates, contiguous, dlg: await count('.wb-dialog') }));
  await sleep(450);
  // 末阶段右拖无效
  await run("window.Workbench.storage.__smokeUpdateCount = 0; true");
  const beforeLast = diskLc().stages.map((s) => s.id + ':' + s.start + '~' + s.end).join(' ');
  await dragStart('.lc-stage-block[data-stage="st2"]', 900);
  const prevLast = await dragMove('.lc-stage-block[data-stage="st2"]', 900 + 30 * dw);
  await dragUp('.lc-stage-block[data-stage="st2"]', 900 + 30 * dw, '');
  await sleep(140);
  const afterLast = diskLc().stages.map((s) => s.id + ':' + s.start + '~' + s.end).join(' ');
  check('最后一阶段向右拖无下一阶段可换：不生效（预览回弹、不落盘、storage 未写；加长请拖右边缘）', prevLast && prevLast.s === add(23) && prevLast.e === add(32) && afterLast === beforeLast && (await run("window.Workbench.storage.__smokeUpdateCount")) === 0, JSON.stringify({ prevLast, beforeLast, afterLast }));

  // 文本安全：名为 A&B<"'> 的待办 / pin 按纯文本显示，无 HTML 注入
  const evil = 'A&B<"\'>';
  await setVal('.sd-todo-input', evil);
  await click('.sd-todo-add-btn');
  const evilTodo = await waitFor(async () => disk().todos.filter((t) => t.text === evil)[0] || null, 4000);
  await waitDom("(function(){ var t=document.querySelector('[data-todo-list] .sd-todo-text'); return t && t.textContent === " + JSON.stringify(evil) + "; })()", 4000);
  const evilTodoDom = await run("(function(){ var row=document.querySelector('[data-todo-list] .sd-todo-row'); var t=row.querySelector('.sd-todo-text'); return { text:t.textContent, children:t.children.length, title:t.getAttribute('title'), html:t.innerHTML, injected:document.querySelectorAll('.sd-todo-list script, .sd-todo-list b, .sd-todo-list img:not(.sd-ico)').length }; })()");
  const evilDate = add(2);
  await clickDay(evilDate, 0.5);
  await waitFor(async () => (await dlgTitle()) === '添加标记', 4000);
  await setVal('.wb-dialog .lc-pin-name', evil);
  await clickDlgPrimary();
  await dialogClosed();
  const evilPin = await waitFor(async () => { const ps = diskLc().pins; return ps.filter((p) => p.name === evil && p.date === evilDate)[0] || null; }, 4000);
  const evilPinDom = await waitDom("(function(){ var ps=[].slice.call(document.querySelectorAll('.lc-pin')); var p=ps.filter(function(x){ return x.dataset.pinDate === " + JSON.stringify(evilDate) + "; })[0]; if(!p) return null; var tip=p.querySelector('.lc-pin-tip'); return { tip:tip.textContent, tipChildren:tip.children.length, pinChildren:p.children.length, aria:p.getAttribute('aria-label'), pinDate:p.dataset.pinDate, injected:document.querySelectorAll('.lc-pins script, .lc-pins b, .lc-pins img').length }; })()", 4000);
  check('待办与 pin 名为 A&B<"\'> 等特殊字符：列表 textContent / 气泡原样显示、无子元素、无 HTML 注入',
    !!evilTodo && evilTodoDom.text === evil && evilTodoDom.children === 0 && evilTodoDom.title === evil && evilTodoDom.html.indexOf('<') === -1 && evilTodoDom.injected === 0 &&
      !!evilPin && !!evilPinDom && evilPinDom.tip === evil && evilPinDom.tipChildren === 0 && evilPinDom.pinChildren === 2 && evilPinDom.aria.indexOf(evil) !== -1 && evilPinDom.pinDate === evilDate && evilPinDom.injected === 0,
    JSON.stringify({ evilTodoDom, evilPinDom }));

  // 多日刻度：按 x 坐标落点 / 横向滚动后点击日期格仍落在正确日期
  await run(`window.Workbench.storage.update(function(d){ var p=d.projects.filter(function(x){ return x.id==='p2'; })[0]; p.lifecycle.stages=[{id:'ps0',name:'长周期一',start:${JSON.stringify(add(-1800))},end:${JSON.stringify(add(0))},color:'#3b82f6'},{id:'ps1',name:'长周期二',start:${JSON.stringify(add(1))},end:${JSON.stringify(add(2500))},color:'#f59e0b'}]; d.activeProjectId='p2'; }, { source:'smoke:multiday' }).then(function(r){ return !!(r && r.ok); })`);
  const longReady = await waitFor(async () => disk().activeProjectId === 'p2' && (await run("(function(){ var c=document.querySelector('.lc-day.is-step'); return !!(c && Number(c.dataset.span)>=5); })()")) === true, 6000);
  const mdA = longReady ? await run(`(function(){
    var scroll=document.querySelector('.lc-scroll'); scroll.scrollLeft=0;
    var chart=document.querySelector('.lc-chart');
    var dayW=parseFloat(getComputedStyle(chart).getPropertyValue('--lc-day-w'))||16;
    var cell=[].slice.call(document.querySelectorAll('.lc-day.is-step')).filter(function(c){ return Number(c.dataset.span)>=5; })[0];
    if(!cell) return null;
    var r=cell.getBoundingClientRect();
    cell.dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true,clientX:r.left+dayW*3+dayW*0.35,clientY:r.top+r.height/2}));
    return { start:cell.dataset.date, span:Number(cell.dataset.span), dayW:dayW, idx:3, scrollLeft:scroll.scrollLeft };
  })()`) : null;
  const mdDateA = await waitFor(async () => (await dlgTitle()) === '添加标记' ? run("(document.querySelector('.wb-dialog .lc-pin-date')||{}).value || ''") : null, 4000);
  if (mdDateA) { await clickDlgBtn('取消'); await dialogClosed(); }
  const mdB = longReady ? await run(`(function(){
    var scroll=document.querySelector('.lc-scroll'); scroll.scrollLeft=420;
    var chart=document.querySelector('.lc-chart');
    var dayW=parseFloat(getComputedStyle(chart).getPropertyValue('--lc-day-w'))||16;
    var sr=scroll.getBoundingClientRect();
    var lbl=document.querySelector('.lc-corner').getBoundingClientRect();
    var minL=Math.max(sr.left, lbl.right)+4, maxR=sr.right-10;
    var cells=[].slice.call(document.querySelectorAll('.lc-day.is-step')).filter(function(c){ return Number(c.dataset.span)>=5; });
    var vis=cells.filter(function(c){ var r=c.getBoundingClientRect(); return r.left>=minL && r.right<=maxR; });
    var cell=vis[Math.floor(vis.length/2)];
    if(!cell) return null;
    var r=cell.getBoundingClientRect();
    cell.dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true,clientX:r.left+dayW*2+dayW*0.35,clientY:r.top+r.height/2}));
    return { start:cell.dataset.date, span:Number(cell.dataset.span), dayW:dayW, idx:2, scrollLeft:scroll.scrollLeft, visible:vis.length };
  })()`) : null;
  const mdDateB = await waitFor(async () => (await dlgTitle()) === '添加标记' ? run("(document.querySelector('.wb-dialog .lc-pin-date')||{}).value || ''") : null, 4000);
  if (mdDateB) { await clickDlgBtn('取消'); await dialogClosed(); }
  check('超长跨度（>10 年）退回多日刻度（日宽 1.5px、step≥5）点击日期格按 x 落点：3.4 日宽→+3 天；横向滚动 420px 后（2.35 日宽→+2 天）仍落正确日期',
    !!mdA && !!mdB && mdA.dayW === 1.5 && mdA.span >= 5 && mdA.scrollLeft === 0 && mdDateA === D.addDays(mdA.start, 3) && mdB.scrollLeft >= 400 && mdB.visible > 0 && mdB.span >= 5 && mdDateB === D.addDays(mdB.start, 2),
    JSON.stringify({ mdA, mdDateA, mdB, mdDateB, expA: mdA ? D.addDays(mdA.start, 3) : '', expB: mdB ? D.addDays(mdB.start, 2) : '' }));

  check('无渲染进程报错', errors.length === 0, errors.join(' | '));
  finish();
}).catch((e) => {
  check('首页增强冒烟脚本执行', false, e && e.stack ? e.stack : String(e));
  finish();
});

function finish() {
  console.log('\n===== 首页增强功能冒烟（冻结/自动进度/侧栏/待办/pin/阶段互换） =====');
  const passed = results.length - failed;
  console.log(failed ? '通过 ' + passed + ' 项，失败 ' + failed + ' 项' : '通过 ' + passed + ' 项（全部通过）');
  if (errors.length) console.log('渲染进程报错: ' + errors.join(' | '));
  if (failed) console.log('临时目录未清理，便于排查: ' + tmpRoot);
  else {
    try {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    } catch (_) {}
  }
  app.exit(failed ? 1 : 0);
}
