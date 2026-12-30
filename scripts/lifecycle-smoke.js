'use strict';
/**
 * 首页阶段甘特图冒烟（真实 Electron，show:false，WB_DATA_DIR 临时目录）
 * ---------------------------------------------------------------
 * 验证：旧 v4 项目迁移补齐 16949 检查表与带颜色/日期的生命周期（6 阶段 × 14 天、条目独立 start/end/status）→
 *   甘特渲染（阶段色块位于月份/日期表头上方并按日期定位、左侧无阶段行、交付物单条连续条、今天线、当前阶段高亮）→
 *   自动进度（今天<开始=未开始灰虚线 / 今天>=开始=进行中琥珀 / 已完成绿色）与二态状态点（未完成空心圆 ⇄ 已完成绿勾）→
 *   阶段弹窗颜色自定义/非法颜色拦截/日期编辑校验 → 添加阶段默认区间与下一色 →
 *   阶段色块拖动改期（右拖未过阈值回弹 / 右拖越过阈值互换位置 / 右边缘改 end / 左边缘改 start / 左拖磁吸互换 / 取消还原 / 拖后点击抑制）→
 *   交付物条拖动（中段平移、左右端点改期、按天吸附、预览不落盘、拖后点击不切换状态）→
 *   交付物弹窗（改名/起止日期校验与跨度上限、独立于阶段）→ 添加/删除交付物 → 折叠类别 → 添加/删除类别 →
 *   删除阶段（至少保留 1 个、条目日期不联动）→ 空态渲染 → 无渲染报错。
 * 运行：npm run smoke
 */
require('./smoke-stdio'); const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-lifecycle-smoke-'));
process.env.WB_DATA_DIR = path.join(tmpRoot, 'Workbench');
const store = require('../lib/store');
const LM = require('../src/modules/home/lifecycle-model');
const inst = store.init({ getPath: () => process.env.WB_DATA_DIR });
const today = LM.todayStr();
function addDays(ymd, n) {
  return LM.addDays(ymd, n);
}
// 旧数据：项目没有 lifecycle、settings 没有 template16949，由 migrate 补齐默认检查表与阶段日期/颜色/条目
const legacy = {
  version: 4,
  activeProjectId: 'p1',
  savedAt: 1765200000000,
  settings: {},
  layout: { home: { panels: {} } },
  projects: [{ id: 'p1', name: '冒烟项目', customer: '北汽', status: 'doing', createdAt: 1765100000000, fields: [], stages: [], links: [], sections: [], tags: [] }],
};
fs.mkdirSync(process.env.WB_DATA_DIR, { recursive: true });
fs.writeFileSync(path.join(process.env.WB_DATA_DIR, 'workbench-data.json'), JSON.stringify(legacy), 'utf8');
let win = null;
const errors = [];
const results = [];
let failed = 0;
function check(name, ok, detail) {
  results.push({ name: name, ok: !!ok, detail: detail === undefined ? '' : String(detail) });
  if (!ok) failed++;
}
function disk() {
  return JSON.parse(fs.readFileSync(inst.file, 'utf8'));
}
function lcDisk() {
  return disk().projects[0].lifecycle;
}
function itemDisk(id) {
  return lcDisk().items.find((it) => it.id === id) || null;
}
function stageDisk(id) {
  return lcDisk().stages.find((s) => s.id === id) || null;
}
function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}
async function waitFor(fn, timeoutMs) {
  const deadline = Date.now() + (timeoutMs || 8000);
  while (Date.now() < deadline) {
    try {
      const v = await fn();
      if (v) return v;
    } catch (_) {}
    await sleep(70);
  }
  return null;
}
function run(js) {
  return win.webContents.executeJavaScript(js, true);
}
function click(sel) {
  return run(`(function(){ var n = document.querySelector(${JSON.stringify(sel)}); if (!n || n.disabled) return false; n.click(); return true; })()`);
}
function text(sel) {
  return run(`(function(){ var n = document.querySelector(${JSON.stringify(sel)}); return n ? n.textContent : ''; })()`);
}
function count(sel) {
  return run(`document.querySelectorAll(${JSON.stringify(sel)}).length`);
}
function dlgTitle() {
  return run("(function(){ var n = document.querySelector('.wb-dialog-title'); return n ? n.textContent : ''; })()");
}
function dlgErr() {
  return run("(function(){ var n = document.querySelector('.wb-dialog .lc-form-err:not([hidden])'); return n ? n.textContent : ''; })()");
}
function setVal(sel, value) {
  return run(`(function(){ var n = document.querySelector(${JSON.stringify(sel)}); if (!n) return false; n.value = ${JSON.stringify(value)}; n.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
}
function clickDlgBtn(label) {
  return run(`(function(){
    var bs = [].slice.call(document.querySelectorAll('.wb-dialog-foot button'));
    var b = bs.filter(function(x){ return x.textContent.trim() === ${JSON.stringify(label)}; })[0];
    if (!b) return false; b.click(); return true;
  })()`);
}
function clickDlgPrimary() {
  return run("(function(){ var b = document.querySelectorAll('.wb-dialog-foot button'); if (!b.length) return false; b[b.length - 1].click(); return true; })()");
}
async function dialogClosed() {
  return !!(await waitFor(async () => (await count('.wb-dialog')) === 0, 4000));
}
async function dayWidth() {
  return run("parseFloat(getComputedStyle(document.querySelector('.lc-chart')).getPropertyValue('--lc-day-w')) || 16");
}
async function dragStart(sel, x) {
  const ok = await run(`(function(){ var n = document.querySelector(${JSON.stringify(sel)}); if (!n) return false; n.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, clientX: ${x}, clientY: 200, pointerId: 1, pointerType: 'mouse' })); return true; })()`);
  if (!ok) throw new Error('拖拽起点不存在: ' + sel);
  await sleep(30);
}
async function dragMove(sel, x) {
  return run(`(function(){
    document.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, cancelable: true, clientX: ${x}, clientY: 200, pointerId: 1, pointerType: 'mouse' }));
    var n = document.querySelector(${JSON.stringify(sel)});
    return n ? { left: n.style.left, width: n.style.width, dragging: n.classList.contains('is-dragging') } : null;
  })()`);
}
async function dragUp(sel, x, clickSel) {
  await run(`(function(){
    document.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true, button: 0, clientX: ${x}, clientY: 200, pointerId: 1, pointerType: 'mouse' }));
    if (${JSON.stringify(clickSel || '')}) { var c = document.querySelector(${JSON.stringify(clickSel || '')}); if (c) c.click(); }
    return true;
  })()`);
  await sleep(30);
  if (sel) return run(`(function(){ var n = document.querySelector(${JSON.stringify(sel)}); return n ? { left: n.style.left, width: n.style.width, dragging: n.classList.contains('is-dragging') } : null; })()`);
  return null;
}
async function dragCancel(sel, x) {
  await run(`document.dispatchEvent(new PointerEvent('pointercancel', { bubbles: true, cancelable: true, clientX: ${x}, clientY: 200, pointerId: 1, pointerType: 'mouse' }))`);
  await sleep(30);
  return run(`(function(){ var n = document.querySelector(${JSON.stringify(sel)}); return n ? { left: n.style.left, width: n.style.width, dragging: n.classList.contains('is-dragging') } : null; })()`);
}
async function resolveReschedule(choice) {
  await waitFor(async () => (await dlgTitle()) === '记录此次改期？', 3000);
  await clickDlgBtn(choice || '记录');
  await sleep(80);
}
app.on('window-all-closed', () => {});
ipcMain.handle('store:load', () => inst.load());
ipcMain.handle('store:save', (_e, payload) => inst.save(payload));
ipcMain.handle('wb-project:dirs-have-files', async (_e, rootPath, relPaths, options) => require('../lib/dir-files').dirsHaveFiles(rootPath, relPaths, options));
ipcMain.handle('wb-project:open-path', async () => ({ ok: true }));
app.whenReady().then(async () => {
  win = new BrowserWindow({
    width: 1440,
    height: 900,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });
  win.webContents.on('console-message', (_e, level, message) => {
    if (message && message.indexOf('Electron Security Warning') !== -1) return;
    if (level >= 2) errors.push(message);
  });
  win.webContents.on('render-process-gone', (_e, d) => errors.push('renderer gone: ' + d.reason));
  await win.loadFile(path.join(__dirname, '..', 'src', 'index.html'));
  const ready = await waitFor(async () => {
    const n = await count('.lc-item-row');
    return n === 31 ? n : 0;
  }, 12000);
  check('旧 v4 项目迁移后渲染出 31 条交付物行', ready === 31, '行数 ' + ready);
  if (!ready) return finish();
  // 1. 迁移后的数据形态
  const migrated = lcDisk();
  const settingsNow = disk().settings;
  check('migrate 写入 template16949（31 项、无 req 字段）且不再写旧键', !!settingsNow.template16949 && !('deliverableTemplate' in settingsNow) && settingsNow.template16949.items.length === 31 && settingsNow.template16949.items.every((it) => !('req' in it)));
  const expectedRanges = [];
  for (let i = 0; i < 6; i++) expectedRanges.push([addDays(today, i * 14), addDays(today, i * 14 + 13)]);
  check(
    'migrate 补齐 6 阶段 × 14 天从今天起首尾相接，并按色板顺序写入 color',
    migrated && migrated.stages.length === 6 && migrated.stages.every((s, i) => s.start === expectedRanges[i][0] && s.end === expectedRanges[i][1] && s.color === LM.STAGE_PALETTE[i]) && !('currentStageId' in migrated),
    migrated && migrated.stages.map((s) => s.start + '~' + s.end + ':' + s.color).join(',')
  );
  check(
    'migrate 补齐 31 条交付物为 { id, groupId, name, desc, start, end, status, path }（默认首阶段区间、todo、path 空串）',
    migrated && migrated.items.length === 31 && migrated.items.every((it) => it.start === expectedRanges[0][0] && it.end === expectedRanges[0][1] && it.status === 'todo' && it.path === '' && !('req' in it) && !('progress' in it) && Object.keys(it).sort().join(',') === 'desc,end,groupId,id,name,path,start,status'),
    migrated && JSON.stringify(migrated.items[0])
  );
  // 2. 甘特渲染结构：阶段色块在时间轴表头上方、左侧无阶段行、交付物单条
  const shape = await run(`(function(){
    var chart = document.querySelector('.lc-chart');
    var cs = chart ? getComputedStyle(chart) : null;
    var head = document.querySelector('.lc-head-tl');
    var track = head ? head.querySelector('[data-stage-track]') : null;
    var months = head ? head.querySelector('.lc-months') : null;
    var bar0 = document.querySelector('[data-stage-block][data-stage="st0"]');
    var bar1 = document.querySelector('[data-stage-block][data-stage="st1"]');
    var cur = document.querySelector('.lc-stage-block.is-cur');
    var itemBar = document.querySelector('.lc-item-bar[data-item="ti_1"]');
    var r = document.querySelector('.lc-item-row[data-item="ti_1"] .lc-item-range');
    var meta = (document.querySelector('.lc-corner .lc-meta') || {}).textContent || '';
    var legend = (document.querySelector('.lc-legend') || {}).textContent || '';
    var cornerName = (document.querySelector('.lc-corner .lc-project-name') || {}).textContent || '';
    var topCount = document.querySelectorAll('.lc-top').length;
    var footActs = [].slice.call(document.querySelectorAll('.lc-foot .lc-actions [data-act]')).map(function(b){ return b.textContent.trim(); }).join(',');
    var bg0 = bar0 ? getComputedStyle(bar0).backgroundColor : '';
    var bg1 = bar1 ? getComputedStyle(bar1).backgroundColor : '';
    return {
      stageRows: document.querySelectorAll('.lc-stage-row, .lc-stage-label, .lc-band').length,
      blocks: document.querySelectorAll('.lc-stage-block').length,
      trackBeforeMonths: !!(track && months && (track.compareDocumentPosition(months) & Node.DOCUMENT_POSITION_FOLLOWING)),
      months: document.querySelectorAll('.lc-month').length,
      days: document.querySelectorAll('.lc-day').length,
      todayCell: !!document.querySelector('.lc-day.is-today[data-date="${today}"]'),
      todayLine: (document.querySelector('.lc-today-line') || {}).dataset ? document.querySelector('.lc-today-line').dataset.today : '',
      cur: cur ? cur.dataset.stage : '',
      curNow: (cur && cur.querySelector('.lc-stage-now') || {}).textContent || '',
      curBar0: bar0 ? bar0.classList.contains('is-cur') : false,
      bg0: bg0,
      bg1: bg1,
      bar0Left: bar0 ? bar0.style.left : '',
      bar0Width: bar0 ? bar0.style.width : '',
      bar1Left: bar1 ? bar1.style.left : '',
      dayW: cs ? cs.getPropertyValue('--lc-day-w').trim() : '',
      tlW: cs ? cs.getPropertyValue('--lc-tl-w').trim() : '',
      todayX: cs ? cs.getPropertyValue('--lc-today-x').trim() : '',
      meta: meta.replace(/\\s+/g, ' '),
      legend: legend.replace(/\\s+/g, ' '),
      cornerName: cornerName,
      topCount: topCount,
      footActs: footActs,
      itemBars: document.querySelectorAll('.lc-item-bar').length,
      itemBarsTi1: document.querySelectorAll('.lc-item-bar[data-item="ti_1"]').length,
      itemProgsTi1: document.querySelectorAll('.lc-item-bar[data-item="ti_1"] .lc-prog').length,
      itemClass: itemBar ? itemBar.className : '',
      itemLeft: itemBar ? itemBar.style.left : '',
      itemWidth: itemBar ? itemBar.style.width : '',
      rangeStart: r ? r.textContent.indexOf('${addDays(today, 0).slice(5)} ~ ${addDays(today, 13).slice(5)}') !== -1 : false,
      todayTag: (document.querySelector('.lc-today-tag') || {}).textContent || '',
    };
  })()`);
  check('时间轴表头上方 6 个阶段色块、表头下无旧阶段行/分段', shape.blocks === 6 && shape.trackBeforeMonths === true && shape.stageRows === 0, JSON.stringify({ blocks: shape.blocks, order: shape.trackBeforeMonths, old: shape.stageRows }));
  check('月份/日期刻度覆盖全部阶段与今天（长表头按天刻度）', shape.months >= 3 && shape.days === 98, JSON.stringify({ months: shape.months, days: shape.days }));
  check('今天列高亮且今天竖线贯穿（data-today / --lc-today-x = 120px）', shape.todayCell === true && shape.todayLine === today && shape.todayX === '120px' && shape.todayTag === '今天', JSON.stringify({ cell: shape.todayCell, line: shape.todayLine, x: shape.todayX }));
  check('当前阶段按今天自动判定为 st0：色块高亮 + 「当前」标签 + 项目名/阶段信息在表头左上角（顶栏已移除、无今天 chip）', shape.cur === 'st0' && shape.curBar0 === true && shape.curNow === '当前' && shape.cornerName === '冒烟项目' && shape.topCount === 0 && shape.meta.indexOf('当前 M0') !== -1 && shape.meta.indexOf('阶段 1 / 6') !== -1 && shape.meta.indexOf('今天') === -1 && shape.meta.indexOf('必须项') === -1, JSON.stringify({ cur: shape.cur, meta: shape.meta, cornerName: shape.cornerName }));
  check('阶段色块按 start/end 定位（st0 偏移 7 天=112px、宽 14 天=224px；st1 左 336px）且默认色为莫兰迪色板前两色', shape.bar0Left === '112px' && shape.bar0Width === '224px' && shape.bar1Left === '336px' && shape.dayW === '16px' && shape.tlW === '1568px' && shape.bg0 === 'rgb(144, 168, 185)' && shape.bg1 === 'rgb(166, 180, 163)', JSON.stringify({ l: shape.bar0Left, w: shape.bar0Width, bg0: shape.bg0, bg1: shape.bg1, tl: shape.tlW }));
  check('每条交付物只渲染一条连续条（31 条、ti_1 单条带二态状态点、今天==开始日自动为进行中琥珀、按起止定位 112px/224px）', shape.itemBars === 31 && shape.itemBarsTi1 === 1 && shape.itemProgsTi1 === 1 && shape.itemClass.indexOf('is-doing') !== -1 && shape.itemLeft === '112px' && shape.itemWidth === '224px' && shape.rangeStart === true, JSON.stringify({ bars: shape.itemBars, ti1: shape.itemBarsTi1, cls: shape.itemClass, l: shape.itemLeft, w: shape.itemWidth }));
  check('图例更新为自动进度四态（未开始/进行中/超期/已完成）+ 当前阶段 + 今天；底部右下角为 添加类别/添加阶段', shape.legend.indexOf('未开始') !== -1 && shape.legend.indexOf('进行中') !== -1 && shape.legend.indexOf('超期') !== -1 && shape.legend.indexOf('已完成') !== -1 && shape.legend.indexOf('已交付') === -1 && shape.legend.indexOf('当前阶段') !== -1 && shape.legend.indexOf('今天') !== -1 && (await count('.lc-legend-bar.is-todo')) === 1 && (await count('.lc-legend-bar.is-doing')) === 1 && (await count('.lc-legend-bar.is-overdue')) === 1 && (await count('.lc-legend-bar.is-done')) === 1 && (await count('.lc-seg-swatch')) === 0 && shape.footActs === '添加类别,添加阶段' && (await count('.lc-foot .lc-legend .lc-legend-item')) >= 6, JSON.stringify({ legend: shape.legend, footActs: shape.footActs }));
  // 表头可读性与拖拽热区（真实布局几何）
  const headerFit = await run(`(function(){
    var ctx = document.createElement('canvas').getContext('2d');
    function over(sel){
      var bad = [];
      [].slice.call(document.querySelectorAll(sel)).forEach(function(n){
        var t = n.textContent.trim(); if (!t) return;
        var cs = getComputedStyle(n);
        ctx.font = (cs.fontWeight || '400') + ' ' + cs.fontSize + ' ' + (cs.fontFamily || 'sans-serif');
        var tw = ctx.measureText(t).width;
        var avail = n.clientWidth - parseFloat(cs.paddingLeft || '0') - parseFloat(cs.paddingRight || '0');
        if (tw > avail + 1) bad.push((n.dataset.date || n.dataset.month || '') + ':' + tw.toFixed(1) + '>' + avail);
      });
      return bad;
    }
    return {
      dayBad: over('.lc-day'),
      monthBad: over('.lc-month'),
      labeledDays: [].slice.call(document.querySelectorAll('.lc-day')).filter(function(n){ return n.textContent.trim(); }).length,
      labeledMonths: [].slice.call(document.querySelectorAll('.lc-month')).filter(function(n){ return n.textContent.trim(); }).length,
    };
  })()`);
  check('当前跨度表头刻度不溢出裁切（日期与月份文字宽度均在格内）', headerFit.dayBad.length === 0 && headerFit.monthBad.length === 0 && headerFit.labeledDays === 98 && headerFit.labeledMonths >= 3, JSON.stringify(headerFit));
  const hitArea = await run(`(function(){
    var bar = document.querySelector('.lc-item-bar[data-item="ti_1"]');
    var block = document.querySelector('.lc-stage-block[data-stage="st0"]');
    if (!bar || !block) return null;
    var br = bar.getBoundingClientRect();
    var le = bar.querySelector('.lc-drag-edge.is-left').getBoundingClientRect();
    var re = bar.querySelector('.lc-drag-edge.is-right').getBoundingClientRect();
    var pg = bar.querySelector('.lc-prog').getBoundingClientRect();
    var sle = block.querySelector('.lc-drag-edge.is-left').getBoundingClientRect();
    var sre = block.querySelector('.lc-drag-edge.is-right').getBoundingClientRect();
    return {
      lw: le.width, rw: re.width, swl: sle.width, swr: sre.width,
      noOverlap: re.left >= pg.right - 0.01, progInBar: pg.left >= br.left && pg.right <= br.right,
      stageOverflow: getComputedStyle(block).overflow,
    };
  })()`);
  check('两端拖拽把手热区 ≥10px 且右把手不被状态点覆盖（2px 间隙），窄阶段色块裁剪溢出', hitArea && hitArea.lw >= 10 && hitArea.rw >= 10 && hitArea.swl >= 10 && hitArea.swr >= 10 && hitArea.noOverlap && hitArea.progInBar && hitArea.stageOverflow === 'hidden', JSON.stringify(hitArea));
  // 2.5 首页铺满 / 甘特图放大到底边 / 吸顶表头与今天线 / scrollTop 保持
  await sleep(260);
  const layout = await run(`(function(){
    var mod = document.querySelector('.mod-home');
    var scroll = document.querySelector('.lc-scroll');
    var header = document.querySelector('.lc-header-row');
    var todayLine = document.querySelector('.lc-today-line');
    var mr = mod.getBoundingClientRect();
    var sr = scroll.getBoundingClientRect();
    var cr = document.querySelector('.lc-card').getBoundingClientRect();
    var vr = document.querySelector('#view').getBoundingClientRect();
    var nr = document.querySelector('.lc-nav').getBoundingClientRect();
    return {
      vw: window.innerWidth, vh: window.innerHeight,
      modMax: getComputedStyle(mod).maxWidth, modRight: mr.right,
      scrollH: sr.height, clientH: scroll.clientHeight, scrollHgt: scroll.scrollHeight,
      cardBottom: cr.bottom, viewBottom: vr.bottom, cardTop: cr.top, viewTop: vr.top,
      navW: nr.width, navBottom: nr.bottom,
      headerPos: getComputedStyle(header).position, headerBg: getComputedStyle(header).backgroundColor,
      headerZ: parseInt(getComputedStyle(header).zIndex, 10) || 0,
      lineZ: parseInt(getComputedStyle(todayLine).zIndex, 10) || 0,
      lineH: todayLine.getBoundingClientRect().height,
      headTodayH: (document.querySelector('.lc-head-today') || {getBoundingClientRect: function(){ return { height: 0 }; }}).getBoundingClientRect().height,
    };
  })()`);
  check('首页 .mod-home 铺满：取消 1500px 限宽（右侧留 16px 边距）', layout.modMax === 'none' && layout.modRight >= layout.vw - 24 && layout.modRight <= layout.vw - 15, JSON.stringify({ max: layout.modMax, right: layout.modRight, vw: layout.vw }));
  check('甘特图放大到底：左侧导航通高距页面底边 16px、甘特卡片下方为 220px 卡片区（再留 16px 底边），滚动区内部纵向滚动', Math.abs(layout.cardBottom - (layout.viewBottom - 252)) <= 2 && Math.abs(layout.navBottom - (layout.viewBottom - 16)) <= 2 && layout.scrollH > layout.vh * 0.4 && layout.clientH > layout.vh * 0.4 && layout.scrollHgt > layout.clientH + 100 && layout.navW <= 230 && layout.navW >= 180, JSON.stringify({ scrollH: layout.scrollH, clientH: layout.clientH, scrollHgt: layout.scrollHgt, cardBottom: layout.cardBottom, navBottom: layout.navBottom, viewBottom: layout.viewBottom, navW: layout.navW, vh: layout.vh }));
  const sticky = await run(`(function(){
    var scroll = document.querySelector('.lc-scroll');
    scroll.scrollTop = 260;
    var sr = scroll.getBoundingClientRect();
    var hr = document.querySelector('.lc-header-row').getBoundingClientRect();
    var tr = document.querySelector('.lc-today-tag').getBoundingClientRect();
    var hd = document.querySelector('.lc-head-today').getBoundingClientRect();
    return { scrollTop: scroll.scrollTop, headerPos: getComputedStyle(document.querySelector('.lc-header-row')).position, headerBg: getComputedStyle(document.querySelector('.lc-header-row')).backgroundColor, headerTopDiff: Math.abs(hr.top - sr.top), tagInView: tr.width > 0 && tr.height > 0 && tr.top >= sr.top - 1 && tr.bottom <= sr.bottom + 1 && tr.left >= sr.left - 1 && tr.right <= sr.right + 1, headTodayH: hd.height, headTodayTopDiff: Math.abs(hd.top - sr.top) };
  })()`);
  check('纵向滚动后表头吸顶且背景不透明、z-index 高于今天线与拖动块，今天线/标签仍在吸顶表头内可见', layout.headerPos === 'sticky' && layout.headerBg !== 'rgba(0, 0, 0, 0)' && layout.headerBg !== 'transparent' && layout.headerZ > layout.lineZ && layout.lineH > 100 && layout.headTodayH > 40 && sticky.scrollTop > 200 && sticky.headerPos === 'sticky' && sticky.headerBg !== 'rgba(0, 0, 0, 0)' && sticky.headerTopDiff <= 2 && sticky.tagInView === true && sticky.headTodayH > 40 && sticky.headTodayTopDiff <= 2, JSON.stringify({ layout, sticky }));
  const horizontal = await run(`(function(){
    var scroll = document.querySelector('.lc-scroll');
    var before = scroll.scrollLeft;
    scroll.scrollLeft = 300;
    var sr = scroll.getBoundingClientRect();
    var corner = document.querySelector('.lc-corner');
    var cr = corner.getBoundingClientRect();
    var tr = document.querySelector('.lc-head-today').getBoundingClientRect();
    var res = {
      left: scroll.scrollLeft,
      cornerSticky: Math.abs(cr.left - sr.left) <= 2,
      todayUnderCorner: tr.left < cr.right - 10,
      cornerZ: parseInt(getComputedStyle(corner).zIndex, 10) || 0,
      todayZ: parseInt(getComputedStyle(document.querySelector('.lc-head-today')).zIndex, 10) || 0,
    };
    scroll.scrollLeft = before;
    return res;
  })()`);
  check('横向滚动时固定左列表头 .lc-corner 仍吸左且 z-index 高于今天线与拖动块（遮住压线，不压左列）', horizontal.left >= 299 && horizontal.cornerSticky && horizontal.todayUnderCorner && horizontal.cornerZ >= 7 && horizontal.cornerZ > horizontal.todayZ && horizontal.cornerZ > 5, JSON.stringify(horizontal));
  await run("document.querySelector('.lc-group-toggle[data-group=\"tg_e\"]').click(); true");
  await sleep(120);
  const keepTop1 = await run("document.querySelector('.lc-scroll') ? document.querySelector('.lc-scroll').scrollTop : -1");
  await click('.lc-group-toggle[data-group="tg_e"]');
  await sleep(120);
  const keepTop2 = await run("document.querySelector('.lc-scroll') ? document.querySelector('.lc-scroll').scrollTop : -1");
  check('折叠 / 展开类别触发重渲染后 .lc-scroll 仍保留 scrollTop（不跳回顶部）', Math.abs(keepTop1 - 260) <= 2 && Math.abs(keepTop2 - 260) <= 2, keepTop1 + ' / ' + keepTop2);
  await run("document.querySelector('.lc-scroll').scrollTop = 0; true");
  win.setSize(1440, 580);
  await waitFor(async () => (await run('window.innerHeight')) < 700, 4000);
  await sleep(120);
  const shortWin = await run(`(function(){ var s = document.querySelector('.lc-scroll'); var cs = getComputedStyle(s); var v = document.querySelector('#view'); var cr = document.querySelector('.lc-card').getBoundingClientRect(); var vr = v.getBoundingClientRect(); return { vh: window.innerHeight, h: s.getBoundingClientRect().height, minH: cs.minHeight, maxH: cs.maxHeight, cardBottom: cr.bottom, viewBottom: vr.bottom, viewScrollTop: v.scrollTop, viewScrollH: v.scrollHeight, viewClientH: v.clientHeight }; })()`);
  check('矮窗口下甘特滚动区保留最小可用高度（≥180px）不再压成一条缝，卡片底边仍留在可视区内', shortWin.h >= 180 && shortWin.minH === '180px' && shortWin.maxH === 'none' && shortWin.cardBottom <= shortWin.viewBottom - 16, JSON.stringify(shortWin));
  win.setSize(1440, 900);
  await waitFor(async () => (await run('window.innerHeight')) > 780, 4000);
  await sleep(150);
  // 3. 自动进度（今天>=开始日 → 进行中）+ 二态状态点（未完成空心圆 ⇄ 已完成绿勾）
  const autoProg = await run(`(function(){
    var b=document.querySelector('.lc-item-bar[data-item="ti_1"]'); var p=document.querySelector('.lc-prog[data-item="ti_1"]');
    return { bar: b ? b.className : '', prog: p ? p.className : '', done: p ? p.dataset.done : '', bg: b ? getComputedStyle(b).backgroundColor : '', progDoing: document.querySelectorAll('.lc-prog.is-doing').length, progTodo: document.querySelectorAll('.lc-prog.is-todo').length };
  })()`);
  check('自动进度：未完成且今天==开始日 → 进行中（琥珀）且状态点为未完成空心圆（is-open，data-done=0），无 doing 半圆样式', itemDisk('ti_1').status === 'todo' && autoProg.bar.indexOf('is-doing') !== -1 && autoProg.bg === 'rgb(246, 239, 228)' && autoProg.prog.indexOf('is-open') !== -1 && autoProg.done === '0' && autoProg.progDoing === 0 && autoProg.progTodo === 0, JSON.stringify(autoProg));
  async function statusStep(expected, barCls, progCls, doneAttr) {
    await click('.lc-prog[data-item="ti_1"]');
    const ok = await waitFor(async () => itemDisk('ti_1').status === expected && (await run(`(function(){ var p=document.querySelector('.lc-prog[data-item="ti_1"]'); var b=document.querySelector('.lc-item-bar[data-item="ti_1"]'); return !!p && !!b && p.classList.contains('${progCls}') && b.classList.contains('${barCls}') && p.dataset.done === '${doneAttr}'; })()`)) === true, 3000);
    return ok;
  }
  const stDone = await statusStep('done', 'is-done', 'is-done', '1');
  const stTodo = await statusStep('todo', 'is-doing', 'is-open', '0');
  check('二态状态点：未完成 → 已完成（绿色 + 绿勾 data-done=1）→ 未完成（仍按日期自动显示进行中琥珀 + 空心圆 data-done=0）落盘并更新样式', stDone && stTodo && itemDisk('ti_1').status === 'todo', JSON.stringify({ stDone, stTodo, now: itemDisk('ti_1').status }));
  const allTwoState = await run("[].slice.call(document.querySelectorAll('.lc-prog')).every(function(p){ return p.classList.contains('is-open') || p.classList.contains('is-done'); })");
  check('所有交付物状态点均为二态（仅 is-open / is-done）', allTwoState === true);

  // 4. 阶段弹窗：颜色自定义 / 非法颜色 / 起止日期校验
  await click('.lc-stage-block[data-stage="st1"]');
  await sleep(180);
  const st1Init = await run("({ title: (document.querySelector('.wb-dialog-title')||{}).textContent, start: (document.querySelector('.wb-dialog .lc-date-start')||{}).value, end: (document.querySelector('.wb-dialog .lc-date-end')||{}).value, colorText: (document.querySelector('.wb-dialog .lc-color-text')||{}).value, pick: (document.querySelector('.wb-dialog .lc-color-pick')||{}).value })");
  check('点击阶段色块（非拖动）打开编辑弹窗并带名称/起止日期/当前颜色', st1Init.title === '编辑阶段' && st1Init.start === addDays(today, 14) && st1Init.end === addDays(today, 27) && st1Init.colorText === LM.STAGE_PALETTE[1] && st1Init.pick === LM.STAGE_PALETTE[1], JSON.stringify(st1Init));
  await setVal('.wb-dialog .lc-color-text', '#xyz');
  await clickDlgPrimary();
  await sleep(150);
  const badColorErr = await dlgErr();
  check('阶段颜色非法（#xyz）时弹窗内拦截且不关闭/不落盘', (await dlgTitle()) === '编辑阶段' && badColorErr.indexOf('#rrggbb') !== -1 && stageDisk('st1').color === LM.STAGE_PALETTE[1], badColorErr);
  await setVal('.wb-dialog .lc-color-text', '#12AB34');
  const pickSynced = await run("(document.querySelector('.wb-dialog .lc-color-pick')||{}).value || ''");
  await setVal('.wb-dialog .lc-date-start', addDays(today, 30));
  await setVal('.wb-dialog .lc-date-end', addDays(today, 20));
  await clickDlgPrimary();
  await sleep(150);
  const badRangeErr = await dlgErr();
  check('阶段结束日期早于开始日期时弹窗内拦截', (await dlgTitle()) === '编辑阶段' && badRangeErr.indexOf('不能早于') !== -1, badRangeErr);
  await setVal('.wb-dialog .lc-date-start', addDays(today, 20));
  await setVal('.wb-dialog .lc-date-end', addDays(today, 30));
  await clickDlgPrimary();
  await dialogClosed();
  await waitFor(async () => stageDisk('st1').start === addDays(today, 20), 3000);
  const st1Now = stageDisk('st1');
  const st1Dom = await run("(function(){ var b=document.querySelector('.lc-stage-block[data-stage=\"st1\"]'); return b ? { left: b.style.left, width: b.style.width, bg: getComputedStyle(b).backgroundColor } : null; })()");
  check('阶段弹窗改色#12AB34→#12ab34 落盘并刷新色块背景；合法起止日期保存并刷新定位（左 432px / 宽 176px）', st1Now.color === '#12ab34' && st1Now.start === addDays(today, 20) && st1Now.end === addDays(today, 30) && st1Dom && st1Dom.bg === 'rgb(18, 171, 52)' && st1Dom.left === '432px' && st1Dom.width === '176px' && pickSynced === '#12ab34', JSON.stringify({ st1Now, st1Dom, pickSynced }));
  check('阶段改期不联动交付物日期（ti_1 仍为 today~today+13）', itemDisk('ti_1').start === today && itemDisk('ti_1').end === addDays(today, 13));
  const afterDialogEdit = lcDisk().stages.map((s) => s.id + ':' + s.start + '~' + s.end);
  check('弹窗改期按链式规则联动：st0 结束延长补位、st2 起整体后移、整链仍首尾相连', stageDisk('st0').end === addDays(today, 19) && stageDisk('st2').start === addDays(today, 31) && stageDisk('st5').end === addDays(today, 86) && lcDisk().stages.length === 6 && afterDialogEdit.every((p, i, arr) => i === 0 || (p.split(':')[1].split('~')[0] === addDays(arr[i - 1].split(':')[1].split('~')[1], 1))), JSON.stringify(afterDialogEdit));

  // 5. 添加阶段：默认区间 + 默认下一色 + 名称落盘
  await click('[data-act="stage-add"]');
  await sleep(180);
  const addInit = await run("({ title: (document.querySelector('.wb-dialog-title')||{}).textContent, start: (document.querySelector('.wb-dialog .lc-date-start')||{}).value, end: (document.querySelector('.wb-dialog .lc-date-end')||{}).value, color: (document.querySelector('.wb-dialog .lc-color-text')||{}).value })");
  check('添加阶段弹窗默认区间为贴齐后最后阶段 end+1 起 14 天、默认色为色板下一色', addInit.title === '添加阶段' && addInit.start === addDays(today, 87) && addInit.end === addDays(today, 100) && addInit.color === LM.STAGE_PALETTE[6], JSON.stringify(addInit));
  await setVal('.wb-dialog .lc-input', 'PVT');
  await clickDlgPrimary();
  await dialogClosed();
  await waitFor(async () => lcDisk().stages.length === 7, 3000);
  const st7 = lcDisk().stages[6];
  const pvtId = st7.id;
  check('添加阶段 PVT 落盘（接在最后阶段 end+1 + 下一色），条目不被新增键/改日期，甘特图 7 个色块', st7.name === 'PVT' && st7.start === addDays(today, 87) && st7.end === addDays(today, 100) && st7.color === LM.STAGE_PALETTE[6] && lcDisk().items.every((it) => !('req' in it) && !('progress' in it) && it.start === today && it.end === addDays(today, 13)) && (await count('.lc-stage-block')) === 7 && (await count('.lc-stage-row')) === 0, JSON.stringify({ id: st7.id, color: st7.color, blocks: await count('.lc-stage-block') }));

  // 6. 阶段色块拖动：右拖阈值回弹 / 右拖越过互换位置 / 左右缘 / 左拖磁吸互换 / 取消还原 / 预览不落盘 / 拖后点击抑制
  const dw = await dayWidth();
  await run("(function(){ var s=window.Workbench.storage; if(!s.__smokeOrigUpdate){ s.__smokeOrigUpdate=s.update.bind(s); s.__smokeUpdateCount=0; s.update=function(){ s.__smokeUpdateCount++; return s.__smokeOrigUpdate.apply(null, arguments); }; } s.__smokeUpdateCount=0; return true; })()");
  async function stageDom(id) {
    return run(`(function(){ var b=document.querySelector('.lc-stage-block[data-stage="${id}"]'); return b ? { s: b.dataset.start, e: b.dataset.end, l: b.style.left, w: b.style.width } : null; })()`);
  }
  // 6.1 右拖未过阈值（st3 右拖 5 天，下一阶段 st4 时长 14 天：2*5<=14）→ 回弹不落盘
  await dragStart('.lc-stage-block[data-stage="st3"]', 1000);
  const belowPrev = await dragMove('.lc-stage-block[data-stage="st3"]', 1000 + 5 * dw);
  const belowMulti = { st2: await stageDom('st2'), st3: await stageDom('st3'), st4: await stageDom('st4'), st5: await stageDom('st5') };
  const belowMidDisk = stageDisk('st3');
  await dragUp('.lc-stage-block[data-stage="st3"]', 1000 + 5 * dw, '.lc-stage-block[data-stage="st2"]');
  await sleep(150);
  check('阶段右拖 +5 天未超过下一阶段一半（st4 14 天）：预览回弹原布局不移动任何色块、storage 未写、松手不落盘',
    belowPrev && belowPrev.dragging === true && belowMulti.st3.s === addDays(today, 45) && belowMulti.st4.s === addDays(today, 59) && belowMulti.st2.s === addDays(today, 31) && belowMidDisk.start === addDays(today, 45) && stageDisk('st3').start === addDays(today, 45) && (await run("window.Workbench.storage.__smokeUpdateCount")) === 0,
    JSON.stringify({ prev: belowPrev, multi: belowMulti, mid: belowMidDisk.start, disk: stageDisk('st3').start }));
  check('阶段拖动结束后紧随的 click 被抑制（不打开阶段编辑弹窗）', (await count('.wb-dialog')) === 0);
  await sleep(450);
  // 6.2 右拖越过 1 个（st3 右拖 8 天：2*8=16>st4 的 14 天）→ st4 前移到原 st3 区块，st3 排其后，st5 与前面阶段不变
  await run("(function(){ window.Workbench.storage.__smokeUpdateCount = 0; return true; })()");
  await dragStart('.lc-stage-block[data-stage="st3"]', 1000);
  const swapRPrev = await dragMove('.lc-stage-block[data-stage="st3"]', 1000 + 8 * dw);
  const swapRMulti = await run(`(function(){
    function r(id){ var b=document.querySelector('.lc-stage-block[data-stage="'+id+'"]'); return b ? { s:b.dataset.start, e:b.dataset.end } : null; }
    return { st2:r('st2'), st3:r('st3'), st4:r('st4'), st5:r('st5'), pvt:r('${pvtId}') };
  })()`);
  const swapRMid = stageDisk('st3');
  await dragUp('.lc-stage-block[data-stage="st3"]', 1000 + 8 * dw, '.lc-stage-block[data-stage="st2"]');
  await waitFor(async () => stageDisk('st3').start === addDays(today, 59), 3000);
  const swapR = { st0: stageDisk('st0'), st1: stageDisk('st1'), st2: stageDisk('st2'), st3: stageDisk('st3'), st4: stageDisk('st4'), st5: stageDisk('st5'), pvt: stageDisk(pvtId) };
  const swapRUpdates = await run("window.Workbench.storage.__smokeUpdateCount");
  await sleep(140);
  check('右拖互换预览：多色块同步换位不落盘（st4 +45~+58、st3 +59~+72、st5 +73~+86 不变），storage 未写',
    swapRPrev && swapRPrev.dragging === true && swapRMulti.st4.s === addDays(today, 45) && swapRMulti.st4.e === addDays(today, 58) && swapRMulti.st3.s === addDays(today, 59) && swapRMulti.st3.e === addDays(today, 72) && swapRMulti.st5.s === addDays(today, 73) && swapRMulti.st2.s === addDays(today, 31) && swapRMid.start === addDays(today, 45),
    JSON.stringify({ prev: swapRPrev, multi: swapRMulti, mid: swapRMid.start }));
  check('松手后一次写盘：st4 占原 st3 区块（+45~+58）、st3 排到其后（+59~+72，保留 14 天与自定义颜色）、st0/st1/st2 与 st5/PVT 完全不变、仅一次 update',
    swapR.st4.start === addDays(today, 45) && swapR.st4.end === addDays(today, 58) && swapR.st3.start === addDays(today, 59) && swapR.st3.end === addDays(today, 72) && swapR.st3.color === LM.STAGE_PALETTE[3] && swapR.st2.start === addDays(today, 31) && swapR.st2.end === addDays(today, 44) && swapR.st0.start === today && swapR.st0.end === addDays(today, 19) && swapR.st1.start === addDays(today, 20) && swapR.st1.end === addDays(today, 30) && swapR.st5.start === addDays(today, 73) && swapR.st5.end === addDays(today, 86) && swapR.pvt.start === addDays(today, 87) && swapR.pvt.end === addDays(today, 100) && swapRUpdates === 1 && (await count('.wb-dialog')) === 0,
    JSON.stringify({ swapR, swapRUpdates }));
  await sleep(450);
  // 右边缘 +3 天（后缀顺延）
  let x = 1000;
  await dragStart('.lc-stage-block[data-stage="st3"] .lc-drag-edge.is-right', x);
  await dragMove('.lc-stage-block[data-stage="st3"]', x + 3 * dw);
  await dragUp('.lc-stage-block[data-stage="st3"]', x + 3 * dw, '');
  await waitFor(async () => stageDisk('st3').end === addDays(today, 75), 3000);
  const st3AfterRight = stageDisk('st3');
  check('拖阶段色块右边缘 +3 天：只改 end（start+59，宽 17 天=272px）、后缀 st5 顺延到 +76 起、前面 st4 不动', st3AfterRight.start === addDays(today, 59) && st3AfterRight.end === addDays(today, 75) && stageDisk('st5').start === addDays(today, 76) && stageDisk('st4').end === addDays(today, 58) && (await run("document.querySelector('.lc-stage-block[data-stage=\"st3\"]').style.width")) === '272px', JSON.stringify({ st3: st3AfterRight, st5: stageDisk('st5') }));
  await sleep(450);
  // 左边缘 -2 天（前缀整体前移，st0 提前到 today-2 使时间轴起点提前 2 天）
  await dragStart('.lc-stage-block[data-stage="st3"] .lc-drag-edge.is-left', x);
  await dragMove('.lc-stage-block[data-stage="st3"]', x - 2 * dw);
  await dragUp('.lc-stage-block[data-stage="st3"]', x - 2 * dw, '');
  await waitFor(async () => stageDisk('st3').start === addDays(today, 57), 3000);
  const st3AfterLeft = stageDisk('st3');
  check('拖阶段色块左边缘 -2 天：st3 提前且 end 不变（+57~+75）、前面 st0/st1/st2/st4 整体前移 2 天贴齐、st5 不动', st3AfterLeft.start === addDays(today, 57) && st3AfterLeft.end === addDays(today, 75) && stageDisk('st0').start === addDays(today, -2) && stageDisk('st1').start === addDays(today, 18) && stageDisk('st2').start === addDays(today, 29) && stageDisk('st4').start === addDays(today, 43) && stageDisk('st4').end === addDays(today, 56) && stageDisk('st5').start === addDays(today, 76), JSON.stringify({ st3: st3AfterLeft, st0: stageDisk('st0').start, st4: stageDisk('st4').start }));
  await sleep(450);
  // 拖出再拖回原点：日期不变不落盘，但松手后的 click 仍被抑制（everMoved）
  const st4BeforeBack = stageDisk('st4');
  await dragStart('.lc-stage-block[data-stage="st4"]', x);
  await dragMove('.lc-stage-block[data-stage="st4"]', x + 5 * dw);
  const st4BackPrev = await dragMove('.lc-stage-block[data-stage="st4"]', x);
  await dragUp('.lc-stage-block[data-stage="st4"]', x, '.lc-stage-block[data-stage="st4"]');
  await sleep(150);
  const st4BackDisk = stageDisk('st4');
  const st4BackDom = await run("(function(){ var b=document.querySelector('.lc-stage-block[data-stage=\"st4\"]'); return b ? { s: b.dataset.start, e: b.dataset.end, dragging: b.classList.contains('is-dragging') } : null; })()");
  const st4BackDlg = await count('.wb-dialog');
  check('拖出再拖回原点：预览还原、日期不落盘，松手紧随 click 仍被抑制（不打开阶段编辑弹窗）', st4BackPrev && st4BackPrev.dragging === true && st4BackDom && st4BackDom.s === st4BeforeBack.start && st4BackDom.dragging === false && st4BackDisk.start === st4BeforeBack.start && st4BackDisk.end === st4BeforeBack.end && st4BackDlg === 0, JSON.stringify({ prev: st4BackPrev, dom: st4BackDom, before: st4BeforeBack.start, after: st4BackDisk.start, dlg: st4BackDlg }));
  await sleep(520);
  // 取消拖拽还原预览、不落盘
  const st4Before = stageDisk('st4');
  await dragStart('.lc-stage-block[data-stage="st4"]', x);
  await dragMove('.lc-stage-block[data-stage="st4"]', x - 5 * dw);
  const st4CancelDom = await dragCancel('.lc-stage-block[data-stage="st4"]', x - 5 * dw);
  await sleep(150);
  const st4After = stageDisk('st4');
  check('pointercancel 取消拖动：预览位置还原且不落盘', st4CancelDom && st4CancelDom.dragging === false && st4After.start === st4Before.start && st4After.end === st4Before.end, JSON.stringify({ dom: st4CancelDom, before: st4Before.start, after: st4After.start }));
  await sleep(450);
  // 左移磁吸交换：st4 左拖 10 天越过 st2（st2 时长 14 天，一半 7 天）
  await run("(function(){ window.Workbench.storage.__smokeUpdateCount = 0; return true; })()");
  await dragStart('.lc-stage-block[data-stage="st4"]', x);
  const swapPrev = await dragMove('.lc-stage-block[data-stage="st4"]', x - 10 * dw);
  const swapMulti = await run(`(function(){
    function r(id){ var b=document.querySelector('.lc-stage-block[data-stage="'+id+'"]'); return b ? { l:b.style.left, w:b.style.width, s:b.dataset.start, e:b.dataset.end } : null; }
    return { st4:r('st4'), st2:r('st2'), st3:r('st3'), st1:r('st1') };
  })()`);
  const st4SwapMid = stageDisk('st4');
  await dragUp('.lc-stage-block[data-stage="st4"]', x - 10 * dw, '.lc-stage-block[data-stage="st4"]');
  await waitFor(async () => stageDisk('st4').start === addDays(today, 29), 3000);
  const swapAfter = { st4: stageDisk('st4'), st2: stageDisk('st2'), st3: stageDisk('st3'), st5: stageDisk('st5'), pvt: stageDisk(pvtId), st1: stageDisk('st1') };
  const swapDom = await run(`(function(){
    function r(id){ var b=document.querySelector('.lc-stage-block[data-stage="'+id+'"]'); return b ? b.style.left + '/' + b.style.width : ''; }
    return { st4:r('st4'), st2:r('st2') };
  })()`);
  const swapUpdates = await run("window.Workbench.storage.__smokeUpdateCount");
  await sleep(140);
  check('左移磁吸交换：预览多块换位不落盘（st4 占 st2 区块 +29~+42、st2 排到 +43~+56、st3 +57 起不动），storage 未写',
    swapPrev && swapPrev.dragging === true && swapMulti.st4 && swapMulti.st4.s === addDays(today, 29) && swapMulti.st4.e === addDays(today, 42) && swapMulti.st2 && swapMulti.st2.s === addDays(today, 43) && swapMulti.st2.e === addDays(today, 56) && swapMulti.st3 && swapMulti.st3.s === addDays(today, 57) && st4SwapMid.start === addDays(today, 43) && st4SwapMid.end === addDays(today, 56),
    JSON.stringify({ swapPrev, swapMulti, mid: st4SwapMid.start }));
  check('松手后交换落盘且只写一次：st4 排到 st2 前（+29~+42）、st2（+43~+56）、st3/st5/PVT 与 st0/st1 日期完全不动、紧随 click 被抑制',
    swapAfter.st4.start === addDays(today, 29) && swapAfter.st4.end === addDays(today, 42) && swapAfter.st2.start === addDays(today, 43) && swapAfter.st2.end === addDays(today, 56) && swapAfter.st3.start === addDays(today, 57) && swapAfter.st3.end === addDays(today, 75) && swapAfter.st5.start === addDays(today, 76) && swapAfter.st5.end === addDays(today, 89) && swapAfter.pvt.start === addDays(today, 90) && swapAfter.pvt.end === addDays(today, 103) && swapAfter.st1.start === addDays(today, 18) && swapAfter.st1.end === addDays(today, 28) && swapUpdates === 1 && swapDom.st4 === '608px/224px' && swapDom.st2 === '832px/224px' && (await count('.wb-dialog')) === 0,
    JSON.stringify({ swapAfter, swapDom, swapUpdates }));
  await sleep(450);
  // 6.3 右拖越过 st3（st2 当前 +43~+56，下一阶段 st3 时长 19 天，右拖 10 天：2*10=20>19）
  await run("(function(){ window.Workbench.storage.__smokeUpdateCount = 0; return true; })()");
  await dragStart('.lc-stage-block[data-stage="st2"]', x);
  await dragMove('.lc-stage-block[data-stage="st2"]', x + 10 * dw);
  await dragUp('.lc-stage-block[data-stage="st2"]', x + 10 * dw, '.lc-stage-block[data-stage="st2"]');
  await waitFor(async () => stageDisk('st2').start === addDays(today, 62), 3000);
  const right2 = { st2: stageDisk('st2'), st3: stageDisk('st3'), st4: stageDisk('st4'), st5: stageDisk('st5') };
  check('右拖越过较长阶段：st2 右拖 10 天越过 st3（19 天），st3 前移到 +43~+61、st2 排到 +62~+75、st4（+29~+42）与 st5（+76 起）不变且仅一次写盘',
    right2.st3.start === addDays(today, 43) && right2.st3.end === addDays(today, 61) && right2.st2.start === addDays(today, 62) && right2.st2.end === addDays(today, 75) && right2.st4.start === addDays(today, 29) && right2.st4.end === addDays(today, 42) && right2.st5.start === addDays(today, 76) && right2.st5.end === addDays(today, 89) && (await run("window.Workbench.storage.__smokeUpdateCount")) === 1 && (await count('.wb-dialog')) === 0,
    JSON.stringify(right2));
  await sleep(450);  // 7. 交付物条拖动：中段平移 / 左右端点 / 按天吸附 / 拖后点击抑制
  await dragStart('.lc-item-bar[data-item="ti_1"]', 1000);
  const ti1Prev = await dragMove('.lc-item-bar[data-item="ti_1"]', 1000 + 3 * dw);
  const ti1Mid = itemDisk('ti_1');
  await dragUp('.lc-item-bar[data-item="ti_1"]', 1000 + 3 * dw, '.lc-prog[data-item="ti_1"]');
  const ti1Prompt = await dlgTitle();
  await resolveReschedule('记录');
  await waitFor(async () => itemDisk('ti_1').start === addDays(today, 3), 3000);
  const ti1AfterMove = itemDisk('ti_1');
  const ti1Closed = await waitFor(async () => (await count('.wb-dialog')) === 0, 3000);
  check('拖交付物条中段 +3 天：先弹「记录此次改期？」确认，选记录后整体平移保留 14 天且写入改期记录、状态仍 todo', ti1Prompt === '记录此次改期？' && ti1Prev && ti1Prev.dragging === true && ti1Prev.left === '192px' && ti1Prev.width === '224px' && ti1Mid.start === today && ti1Mid.end === addDays(today, 13) && ti1AfterMove.start === addDays(today, 3) && ti1AfterMove.end === addDays(today, 16) && ti1AfterMove.status === 'todo' && ti1AfterMove.reschedules && ti1AfterMove.reschedules.length === 1 && ti1AfterMove.reschedules[0].fromStart === today && ti1AfterMove.reschedules[0].toStart === addDays(today, 3), JSON.stringify({ prompt: ti1Prompt, prev: ti1Prev, mid: ti1Mid.start, after: ti1AfterMove }));
  check('交付物条拖动结束后紧随的状态点 click 被抑制（状态仍为 todo，不误切）', itemDisk('ti_1').status === 'todo' && (await run("document.querySelector('.lc-item-bar[data-item=\"ti_1\"]').style.left")) === '192px' && !!ti1Closed && (await count('.wb-dialog')) === 0, itemDisk('ti_1').status);
  await sleep(450);

  // 左端 +3 天
  await dragStart('.lc-item-bar[data-item="ti_2"] .lc-drag-edge.is-left', 1000);
  await dragMove('.lc-item-bar[data-item="ti_2"]', 1000 + 3 * dw);
  await dragUp('.lc-item-bar[data-item="ti_2"]', 1000 + 3 * dw, '');
  await resolveReschedule('不记录');
  await waitFor(async () => itemDisk('ti_2').start === addDays(today, 3), 3000);
  const ti2Left = itemDisk('ti_2');
  check('拖交付物条左端 +3 天：只改 start、end 不变（左 192px / 宽 11 天=176px）', ti2Left.start === addDays(today, 3) && ti2Left.end === addDays(today, 13) && !ti2Left.reschedules && (await run("(function(){ var b=document.querySelector('.lc-item-bar[data-item=\"ti_2\"]'); return b.style.left + '/' + b.style.width; })()")) === '192px/176px', JSON.stringify(ti2Left));
  await sleep(450);

  // 右端 +4 天
  await dragStart('.lc-item-bar[data-item="ti_2"] .lc-drag-edge.is-right', 1000);
  await dragMove('.lc-item-bar[data-item="ti_2"]', 1000 + 4 * dw);
  await dragUp('.lc-item-bar[data-item="ti_2"]', 1000 + 4 * dw, '');
  await resolveReschedule('记录');
  await waitFor(async () => itemDisk('ti_2').end === addDays(today, 17), 3000);
  const ti2Right = itemDisk('ti_2');
  check('拖交付物条右端 +4 天：只改 end、start 不变（宽 15 天=240px）', ti2Right.start === addDays(today, 3) && ti2Right.end === addDays(today, 17) && ti2Right.reschedules && ti2Right.reschedules.length === 1 && ti2Right.reschedules[0].fromEnd === addDays(today, 13) && ti2Right.reschedules[0].toEnd === addDays(today, 17) && (await run("document.querySelector('.lc-item-bar[data-item=\"ti_2\"]').style.width")) === '240px', JSON.stringify(ti2Right));
  await sleep(450);

  // 按天吸附（+2.4 天 → +2 天）
  await dragStart('.lc-item-bar[data-item="ti_3"]', 1000);
  await dragMove('.lc-item-bar[data-item="ti_3"]', 1000 + 2.4 * dw);
  await dragUp('.lc-item-bar[data-item="ti_3"]', 1000 + 2.4 * dw, '');
  await resolveReschedule('不记录');
  await waitFor(async () => itemDisk('ti_3').start === addDays(today, 2), 3000);
  const ti3After = itemDisk('ti_3');
  check('拖交付物条按天吸附：位移 2.4 天取整为 +2 天（宽度不变 14 天=224px）', ti3After.start === addDays(today, 2) && ti3After.end === addDays(today, 15) && ti3After.status === 'todo' && (await run("document.querySelector('.lc-item-bar[data-item=\"ti_3\"]').style.width")) === '224px', JSON.stringify(ti3After));
  await sleep(450);

  // 8. 交付物编辑弹窗：预填起止、校验错误、跨度上限、保存独立日期
  await click('.lc-item-name[data-item="ti_1"]');
  await sleep(180);
  const itemInit = await run("({ title: (document.querySelector('.wb-dialog-title')||{}).textContent, start: (document.querySelector('.wb-dialog .lc-date-start')||{}).value, end: (document.querySelector('.wb-dialog .lc-date-end')||{}).value })");
  check('点交付物名打开编辑弹窗并带当前整体起止日期', itemInit.title === '编辑交付物' && itemInit.start === addDays(today, 3) && itemInit.end === addDays(today, 16), JSON.stringify(itemInit));
  await setVal('.wb-dialog .lc-date-start', addDays(today, 20));
  await setVal('.wb-dialog .lc-date-end', addDays(today, 10));
  await clickDlgPrimary();
  await sleep(140);
  const itemBadErr = await dlgErr();
  check('交付物结束日期早于开始日期时弹窗内拦截', (await dlgTitle()) === '编辑交付物' && itemBadErr.indexOf('交付物结束日期不能早于开始日期') !== -1, itemBadErr);
  await setVal('.wb-dialog .lc-date-start', '2000-01-01');
  await setVal('.wb-dialog .lc-date-end', '2020-01-01');
  await clickDlgPrimary();
  await sleep(140);
  const itemSpanErr = await dlgErr();
  check('交付物跨度超过 3660 天弹窗内拦截并显示独立文案', (await dlgTitle()) === '编辑交付物' && itemSpanErr.indexOf('交付物跨度不能超过 3660 天') !== -1 && itemDisk('ti_1').start === addDays(today, 3), itemSpanErr);
  await setVal('.wb-dialog .lc-date-start', addDays(today, 5));
  await setVal('.wb-dialog .lc-date-end', addDays(today, 25));
  await clickDlgPrimary();
  await resolveReschedule('记录');
  await dialogClosed();
  await waitFor(async () => itemDisk('ti_1').start === addDays(today, 5), 3000);
  const ti1Edited = itemDisk('ti_1');
  const ti1EditedDom = await run("(function(){ var b=document.querySelector('.lc-item-bar[data-item=\"ti_1\"]'); var r=document.querySelector('.lc-item-row[data-item=\"ti_1\"] .lc-item-range'); return { left: b.style.left, width: b.style.width, range: r.textContent, single: document.querySelectorAll('.lc-item-bar[data-item=\"ti_1\"]').length }; })()");
  check('交付物日期合法修改落盘（独立于阶段）并刷新单条位置/宽度与左侧范围文本，状态仍 todo', ti1Edited.start === addDays(today, 5) && ti1Edited.end === addDays(today, 25) && ti1Edited.status === 'todo' && ti1Edited.reschedules && ti1Edited.reschedules.length === 2 && ti1Edited.reschedules[1].fromStart === addDays(today, 3) && ti1Edited.reschedules[1].toEnd === addDays(today, 25) && ti1EditedDom.left === '224px' && ti1EditedDom.width === '336px' && ti1EditedDom.range.indexOf(addDays(today, 5).slice(5) + ' ~ ' + addDays(today, 25).slice(5)) !== -1 && ti1EditedDom.single === 1, JSON.stringify({ it: ti1Edited, dom: ti1EditedDom }));

  // 9. 添加交付物（默认首阶段区间）与删除交付物
  await click('.lc-group-tools [data-act="group-add-item"][data-group="tg_a"]');
  await sleep(180);
  const addItemInit = await run("({ title: (document.querySelector('.wb-dialog-title')||{}).textContent, start: (document.querySelector('.wb-dialog .lc-date-start')||{}).value, end: (document.querySelector('.wb-dialog .lc-date-end')||{}).value })");
  check('添加交付物弹窗默认 start/end = 当前首阶段区间（st0 经链式前移后 today-2~today+17）', addItemInit.title === '添加交付物' && addItemInit.start === addDays(today, -2) && addItemInit.end === addDays(today, 17), JSON.stringify(addItemInit));
  await setVal('.wb-dialog .lc-input', '新交付物');
  await setVal('.wb-dialog .lc-date-start', '2000-01-01');
  await setVal('.wb-dialog .lc-date-end', '2020-01-01');
  await clickDlgPrimary();
  await sleep(140);
  const addSpanErr = await dlgErr();
  await setVal('.wb-dialog .lc-date-start', today);
  await setVal('.wb-dialog .lc-date-end', addDays(today, 13));
  await clickDlgPrimary();
  await dialogClosed();
  await waitFor(async () => lcDisk().items.length === 32, 3000);
  const newItem = lcDisk().items[31];
  check(
    '添加交付物落盘：默认首阶段区间、todo、独立条目结构，DOM 32 条单条',
    addSpanErr.indexOf('交付物跨度不能超过 3660 天') !== -1 && newItem.name === '新交付物' && newItem.groupId === 'tg_a' && newItem.start === today && newItem.end === addDays(today, 13) && newItem.status === 'todo' && newItem.desc === '' && newItem.path === '' && Object.keys(newItem).sort().join(',') === 'desc,end,groupId,id,name,path,start,status' && (await count('.lc-item-bar')) === 32,
    JSON.stringify({ newItem, err: addSpanErr })
  );
  await run("window.__nativeConfirm = 0; window.confirm = function(){ window.__nativeConfirm++; return false; }; true");
  await click('.lc-item-name[data-item="' + newItem.id + '"]');
  await sleep(160);
  await clickDlgBtn('删除');
  const itemArm = await run("[].slice.call(document.querySelectorAll('.wb-dialog-foot button')).map(function(b){ return b.textContent.trim(); }).join(',') + '|' + ((document.querySelector('.wb-dialog .lc-form-err:not([hidden])')||{}).textContent||'')");
  await clickDlgBtn('确认删除');
  await dialogClosed();
  await waitFor(async () => lcDisk().items.length === 31, 3000);
  check('删除交付物弹窗：页面内二次确认（取消/确认删除+提示，无原生 confirm）后落盘并从甘特图移除', itemArm === '取消,确认删除|确定删除交付物「新交付物」吗？' && (await run('window.__nativeConfirm')) === 0 && lcDisk().items.length === 31 && !itemDisk(newItem.id) && (await count('.lc-item-bar')) === 31 && (await count('.lc-item-row')) === 31, itemArm);
  await sleep(120);

  // 10. 折叠 / 展开类别
  const rowsBefore = await count('.lc-item-row');
  await click('.lc-group-toggle[data-group="tg_a"]');
  await sleep(140);
  const rowsCollapsed = await count('.lc-item-row');
  await click('.lc-group-toggle[data-group="tg_a"]');
  await sleep(140);
  const rowsBack = await count('.lc-item-row');
  check('折叠类别 A 隐藏其 9 条交付物，再展开恢复 31 条', rowsBefore === 31 && rowsCollapsed === 22 && rowsBack === 31, rowsBefore + ' → ' + rowsCollapsed + ' → ' + rowsBack);

  // 11. 添加 / 删除类别
  await click('[data-act="group-add"]');
  await sleep(160);
  await run("(function(){ var ins=document.querySelectorAll('.wb-dialog .lc-input'); if(ins[0]) ins[0].value='F'; if(ins[1]) ins[1].value='测试类'; return true; })()");
  await clickDlgPrimary();
  await dialogClosed();
  await waitFor(async () => lcDisk().groups.length === 6, 3000);
  const newGroup = lcDisk().groups[5];
  check('添加类别落盘并出现在甘特左侧', lcDisk().groups.length === 6 && newGroup.code === 'F' && newGroup.name === '测试类' && (await count('.lc-group-row')) === 6, JSON.stringify(newGroup));
  await click('.lc-group-tools [data-act="group-edit"][data-group="' + newGroup.id + '"]');
  await sleep(160);
  await clickDlgBtn('删除'); await clickDlgBtn('确认删除');
  await dialogClosed();
  await waitFor(async () => lcDisk().groups.length === 5, 3000);
  check('删除类别落盘并移除其分组行', lcDisk().groups.length === 5 && (await count('.lc-group-row')) === 5 && (await count('.lc-item-row')) === 31);
  await sleep(120);

  // 12. 删除阶段：条目日期/状态不被联动；删到只剩 1 个时拦截
  const ti1BeforeDel = JSON.stringify(itemDisk('ti_1'));
  await click('.lc-stage-block[data-stage="' + pvtId + '"]');
  await sleep(160);
  await clickDlgBtn('删除阶段'); await clickDlgBtn('确认删除');
  await dialogClosed();
  await waitFor(async () => lcDisk().stages.length === 6, 3000);
  check('删除阶段 PVT 后色块移除，交付物日期/状态保持独立不变', lcDisk().stages.length === 6 && (await count('.lc-stage-block')) === 6 && JSON.stringify(itemDisk('ti_1')) === ti1BeforeDel && lcDisk().items.every((it) => !('req' in it) && !('progress' in it)));
  async function deleteOneStage() {
    const before = lcDisk().stages.length;
    const id = lcDisk().stages[lcDisk().stages.length - 1].id;
    await click('.lc-stage-block[data-stage="' + id + '"]');
    await sleep(150);
    if (!(await clickDlgBtn('删除阶段')) || !(await clickDlgBtn('确认删除'))) return false;
    await waitFor(async () => lcDisk().stages.length === before - 1, 3000);
    await waitFor(async () => (await count('.lc-stage-block')) === before - 1, 3000);
    await dialogClosed();
    await sleep(80);
    return lcDisk().stages.length === before - 1;
  }
  while (lcDisk().stages.length > 1) {
    const ok = await deleteOneStage();
    if (!ok) break;
  }
  const leftOne = lcDisk().stages.length;
  const onlyId = lcDisk().stages[0] && lcDisk().stages[0].id;
  await click('.lc-stage-block[data-stage="' + onlyId + '"]');
  await sleep(160);
  await clickDlgBtn('删除阶段');
  await sleep(140);
  const lastDelErr = await dlgErr();
  const stillOpen = (await dlgTitle()) === '编辑阶段';
  await clickDlgBtn('取消');
  await dialogClosed();
  check(
    '至少保留 1 个阶段：删到只剩 1 个后删除被拦截并提示，色块与条目保持不变',
    leftOne === 1 && stillOpen && lastDelErr.indexOf('至少保留一个阶段') !== -1 && lcDisk().stages.length === 1 && (await count('.lc-stage-block')) === 1 && JSON.stringify(itemDisk('ti_1')) === ti1BeforeDel,
    JSON.stringify({ leftOne, stillOpen, lastDelErr })
  );
  // 13. 收尾校验
  const finalDisk = disk();
  check('操作后数据仍通过 validateShape，阶段含合法颜色，条目无 req/progress 且不含 currentStageId', store.validateShape(finalDisk) === null && !('currentStageId' in finalDisk.projects[0].lifecycle) && finalDisk.projects[0].lifecycle.stages.every((s) => LM.isHexColor(s.color)) && finalDisk.projects[0].lifecycle.items.every((it) => !('req' in it) && !('progress' in it)), String(store.validateShape(finalDisk)));
  // 15. 拖拽组件隔离断言：pointerId 隔离、1970 边界 clamp 后仍抑制 click、拖出拖回原点
  const dragIso = await run(`(function(){
    var host = document.createElement('div');
    host.style.cssText = 'position:fixed;left:0;top:0;width:1px;height:1px;overflow:hidden;';
    host.innerHTML = '<div class="lc-chart" data-tl-start="1970-01-01" style="--lc-day-w:16px"><div class="lc-stage-block" data-drag-kind="stage" data-stage="iso" data-start="1970-01-01" data-end="1970-01-10" style="left:0;width:160px"><span class="lc-drag-edge is-right" data-edge="end"></span></div><div class="lc-stage-block" data-drag-kind="stage" data-stage="iso2" data-start="1970-01-11" data-end="1970-01-15" style="left:160px;width:80px"></div></div>';
    document.body.appendChild(host);
    var block = host.querySelector('.lc-stage-block');
    var sup = 0, commits = [];
    var ctl = window.WBLifecycleDrag.attach(host, { onSuppress: function(){ sup++; }, onCommit: function(info){ commits.push(info); } });
    function pe(type, x, id){ return new PointerEvent(type, { bubbles: true, cancelable: true, button: 0, clientX: x, clientY: 10, pointerId: id, pointerType: 'mouse' }); }
    block.dispatchEvent(pe('pointerdown', 500, 7));
    document.dispatchEvent(pe('pointermove', 400, 8));
    var ignoredMove = block.style.left;
    document.dispatchEvent(pe('pointerup', 400, 8));
    var stillDragging = ctl.isDragging();
    document.dispatchEvent(pe('pointermove', 400, 7));
    var clampedLeft = block.style.left;
    document.dispatchEvent(pe('pointerup', 400, 7));
    var afterClamp = { sup: sup, commits: commits.length, dragging: ctl.isDragging(), left: block.style.left, width: block.style.width };
    block.dispatchEvent(pe('pointerdown', 500, 9));
    document.dispatchEvent(pe('pointermove', 580, 9));
    var outLeft = block.style.left;
    document.dispatchEvent(pe('pointermove', 500, 9));
    document.dispatchEvent(pe('pointerup', 500, 9));
    var afterBack = { sup: sup, commits: commits.length, dragging: ctl.isDragging(), left: block.style.left, width: block.style.width, outLeft: outLeft };
    ctl.detach();
    host.remove();
    return { ignoredMove: ignoredMove, stillDragging: stillDragging, clampedLeft: clampedLeft, afterClamp: afterClamp, afterBack: afterBack };
  })()`);
  check('拖拽 pointerId 隔离：其它指针的 move / up 被忽略且不中断当前拖动', dragIso && dragIso.ignoredMove === '0px' && dragIso.stillDragging === true && dragIso.clampedLeft === '0px', JSON.stringify(dragIso));
  check('1970 边界 clamp 左拖（日期不变）：仍抑制 click、不提交、预览还原', dragIso && dragIso.afterClamp.sup === 1 && dragIso.afterClamp.commits === 0 && dragIso.afterClamp.dragging === false && dragIso.afterClamp.left === '0px' && dragIso.afterClamp.width === '160px', JSON.stringify(dragIso.afterClamp));
  check('组件级拖出再拖回原点（右拖越过 iso2 预览互换）：预览还原、抑制 click、不提交', dragIso && dragIso.afterBack.outLeft === '80px' && dragIso.afterBack.left === '0px' && dragIso.afterBack.width === '160px' && dragIso.afterBack.sup === 2 && dragIso.afterBack.commits === 0 && dragIso.afterBack.dragging === false, JSON.stringify(dragIso.afterBack));

  // 15.5 历史未贴齐数据：delta=0 不重排写盘；左移未过阈值预览与提交一致；仅改名保存只贴齐
  const histStages = [
    { id: 'h1', name: '历史A', start: today, end: addDays(today, 4), color: '#e5484d' },
    { id: 'h2', name: '历史B', start: addDays(today, 10), end: addDays(today, 14), color: '#3b82f6' },
  ];
  async function seedHist() {
    await run(`window.Workbench.storage.update(function(d){ d.projects[0].lifecycle.stages = ${JSON.stringify(histStages)}; }, { source: 'smoke:hist' }).then(function(){ return true; })`);
    await waitFor(async () => (await count('.lc-stage-block')) === 2 && (await run("!!document.querySelector('.lc-stage-block[data-stage=\"h2\"]')")), 4000);
    await sleep(100);
  }
  const hdw = await dayWidth();
  await seedHist();
  await run("(function(){ window.Workbench.storage.__smokeUpdateCount = 0; return true; })()");
  await dragStart('.lc-stage-block[data-stage="h2"]', 1000);
  await dragMove('.lc-stage-block[data-stage="h2"]', 1005);
  const histZeroDom = await run("(function(){ var b=document.querySelector('.lc-stage-block[data-stage=\"h2\"]'); return { s: b.dataset.start, e: b.dataset.end }; })()");
  await dragUp('.lc-stage-block[data-stage="h2"]', 1005, '');
  await sleep(140);
  check('历史未贴齐数据 delta=0 微小晃动：不重排、不写盘', histZeroDom.s === addDays(today, 10) && histZeroDom.e === addDays(today, 14) && stageDisk('h2').start === addDays(today, 10) && (await run("window.Workbench.storage.__smokeUpdateCount")) === 0, JSON.stringify({ dom: histZeroDom, disk: stageDisk('h2') }));
  await sleep(420);
  await run("(function(){ window.Workbench.storage.__smokeUpdateCount = 0; return true; })()");
  await dragStart('.lc-stage-block[data-stage="h2"]', 1000);
  const histLeftPrev = await dragMove('.lc-stage-block[data-stage="h2"]', 1000 - 2 * hdw);
  const histMid = stageDisk('h2');
  await dragUp('.lc-stage-block[data-stage="h2"]', 1000 - 2 * hdw, '');
  await waitFor(async () => stageDisk('h2').start === addDays(today, 5), 3000);
  const histDom = await run("(function(){ function r(id){ var b=document.querySelector('.lc-stage-block[data-stage=\"'+id+'\"]'); return b ? { s:b.dataset.start, e:b.dataset.end, l:b.style.left, w:b.style.width } : null; } return { h1:r('h1'), h2:r('h2') }; })()");
  const histUpdates = await run("window.Workbench.storage.__smokeUpdateCount");
  const histAfter = { h1: stageDisk('h1'), h2: stageDisk('h2') };
  check('历史未贴齐数据左移未过阈值：预览即贴齐基准（h2 today+5~+9、h1 today~+4）与松手落盘一致且只写一次', histLeftPrev && histLeftPrev.left === '192px' && histLeftPrev.width === '80px' && histDom.h1.s === today && histDom.h1.e === addDays(today, 4) && histDom.h2.s === addDays(today, 5) && histDom.h2.e === addDays(today, 9) && histMid.start === addDays(today, 10) && histMid.end === addDays(today, 14) && histAfter.h1.end === addDays(today, 4) && histAfter.h2.start === addDays(today, 5) && histAfter.h2.end === addDays(today, 9) && histUpdates === 1, JSON.stringify({ prev: histLeftPrev, dom: histDom, mid: histMid, after: histAfter, histUpdates }));
  await sleep(480);
  await seedHist();
  await click('.lc-stage-block[data-stage="h2"]');
  await sleep(180);
  await setVal('.wb-dialog .lc-input', '历史B改名');
  await clickDlgPrimary();
  await dialogClosed();
  await waitFor(async () => stageDisk('h2').name === '历史B改名', 3000);
  const histRename = { h1: stageDisk('h1'), h2: stageDisk('h2') };
  check('历史未贴齐数据仅改名保存：只按链基准贴齐（h1 end 不被拉长、h2 接 today+5~+9），不把原日期当改期处理', histRename.h1.start === today && histRename.h1.end === addDays(today, 4) && histRename.h2.start === addDays(today, 5) && histRename.h2.end === addDays(today, 9) && histRename.h2.name === '历史B改名', JSON.stringify(histRename));
  await sleep(150);
  // 16. 空态：清空项目后首页渲染空态卡片
  await run("window.Workbench.storage.update(function(d){ d.projects = []; d.activeProjectId = ''; }, { source: 'smoke:empty' }).then(function(){ return true; })");
  const emptyReady = await waitFor(async () => (await count('.lc-empty')) === 1, 5000);
  const emptyText = await text('.lc-empty');
  const emptyDetail = { emptyReady, emptyCount: await count('.lc-empty'), textOk: emptyText.indexOf('还没有项目') !== -1, btn: await count('[data-act="open-project"]'), chart: await count('.lc-chart'), projects: disk().projects.length, activeId: disk().activeProjectId };
  check('无项目时首页渲染空态（提示去项目管理）且不残留甘特图', emptyReady === true && emptyDetail.textOk && emptyDetail.btn === 1 && emptyDetail.chart === 0 && emptyDetail.projects === 0 && emptyDetail.activeId === '', JSON.stringify(emptyDetail));
  check('无渲染进程报错', errors.length === 0, errors.join(' | '));
  finish();
}).catch((e) => {
  check('冒烟脚本执行', false, e && e.stack);
  finish();
});

function finish() {
  console.log('\n===== 首页阶段甘特图冒烟 =====');
  results.forEach((r) => console.log((r.ok ? '  ok  ' : '  FAIL ') + r.name + (r.detail ? '  [' + r.detail + ']' : '')));
  if (errors.length) console.log('renderer errors: ' + errors.join(' | '));
  console.log(failed ? failed + ' 项失败 / ' + results.length : '全部通过：' + results.length + ' 项');
  try {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  } catch (_) {}
  app.exit(failed ? 1 : 0);
}
