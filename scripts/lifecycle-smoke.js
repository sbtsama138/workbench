'use strict';

/**
 * 首页阶段甘特图冒烟（真实 Electron，show:false，WB_DATA_DIR 临时目录）
 * ---------------------------------------------------------------
 * 验证：旧 v4 项目迁移补齐 16949 检查表与带颜色/日期的生命周期（6 阶段 × 14 天、条目独立 start/end/status）→
 *   甘特渲染（阶段色块位于月份/日期表头上方并按日期定位、左侧无阶段行、交付物单条连续条、今天线、当前阶段高亮）→
 *   状态点循环 todo→doing→done→todo → 阶段弹窗颜色自定义/非法颜色拦截/日期编辑校验 → 添加阶段默认区间与下一色 →
 *   阶段色块拖动改期（中段平移 / 右边缘改 end / 左边缘改 start / 取消还原 / 拖后点击抑制）→
 *   交付物条拖动（中段平移、左右端点改期、按天吸附、预览不落盘、拖后点击不切换状态）→
 *   交付物弹窗（改名/起止日期校验与跨度上限、独立于阶段）→ 添加/删除交付物 → 折叠类别 → 添加/删除类别 →
 *   删除阶段（至少保留 1 个、条目日期不联动）→ 空态渲染 → 无渲染报错。
 * 运行：npm run smoke
 */

const { app, BrowserWindow, ipcMain } = require('electron');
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
  projects: [{ id: 'p1', name: '冒烟项目', createdAt: 1765100000000, fields: [], stages: [], links: [], sections: [], tags: [] }],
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

app.on('window-all-closed', () => {});
ipcMain.handle('store:load', () => inst.load());
ipcMain.handle('store:save', (_e, payload) => inst.save(payload));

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
    'migrate 补齐 31 条交付物为 { id, groupId, name, desc, start, end, status }（默认首阶段区间、todo）',
    migrated && migrated.items.length === 31 && migrated.items.every((it) => it.start === expectedRanges[0][0] && it.end === expectedRanges[0][1] && it.status === 'todo' && !('req' in it) && !('progress' in it) && Object.keys(it).sort().join(',') === 'desc,end,groupId,id,name,start,status'),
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
    var meta = (document.querySelector('.lc-meta') || {}).textContent || '';
    var legend = (document.querySelector('.lc-legend') || {}).textContent || '';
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
  check('当前阶段按今天自动判定为 st0：色块描边高亮 + 「当前」标签 + 顶栏片段', shape.cur === 'st0' && shape.curBar0 === true && shape.curNow === '当前' && shape.meta.indexOf('当前 M0') !== -1 && shape.meta.indexOf('阶段 1 / 6') !== -1 && shape.meta.indexOf('今天 ' + today) !== -1 && shape.meta.indexOf('必须项') === -1, JSON.stringify({ cur: shape.cur, meta: shape.meta }));
  check('阶段色块按 start/end 定位（st0 偏移 7 天=112px、宽 14 天=224px；st1 左 336px）且默认色为色板红/蓝', shape.bar0Left === '112px' && shape.bar0Width === '224px' && shape.bar1Left === '336px' && shape.dayW === '16px' && shape.tlW === '1568px' && shape.bg0 === 'rgb(229, 72, 77)' && shape.bg1 === 'rgb(59, 130, 246)', JSON.stringify({ l: shape.bar0Left, w: shape.bar0Width, bg0: shape.bg0, bg1: shape.bg1, tl: shape.tlW }));
  check('每条交付物只渲染一条连续条（31 条、ti_1 单条带状态点、todo 样式、按起止定位 112px/224px）', shape.itemBars === 31 && shape.itemBarsTi1 === 1 && shape.itemProgsTi1 === 1 && shape.itemClass.indexOf('is-todo') !== -1 && shape.itemLeft === '112px' && shape.itemWidth === '224px' && shape.rangeStart === true, JSON.stringify({ bars: shape.itemBars, ti1: shape.itemBarsTi1, cls: shape.itemClass, l: shape.itemLeft, w: shape.itemWidth }));
  check('图例更新为整体进度三态 + 当前阶段 + 今天', shape.legend.indexOf('未开始') !== -1 && shape.legend.indexOf('进行中') !== -1 && shape.legend.indexOf('已交付') !== -1 && shape.legend.indexOf('当前阶段') !== -1 && shape.legend.indexOf('今天') !== -1 && (await count('.lc-legend-bar.is-todo')) === 1 && (await count('.lc-legend-bar.is-doing')) === 1 && (await count('.lc-legend-bar.is-done')) === 1 && (await count('.lc-seg-swatch')) === 0, shape.legend);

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

  // 3. 状态点循环 todo → doing → done → todo
  async function statusStep(expected, clsName) {
    await click('.lc-prog[data-item="ti_1"]');
    const ok = await waitFor(async () => itemDisk('ti_1').status === expected && (await run(`(function(){ var p=document.querySelector('.lc-prog[data-item="ti_1"]'); var b=document.querySelector('.lc-item-bar[data-item="ti_1"]'); return !!p && !!b && p.classList.contains('${clsName}') && b.classList.contains('${clsName}'); })()`)) === true, 3000);
    return ok;
  }
  const stDoing = await statusStep('doing', 'is-doing');
  const stDone = await statusStep('done', 'is-done');
  const stTodo = await statusStep('todo', 'is-todo');
  check('状态点循环：todo → doing（琥珀）→ done（绿色）→ todo（虚线浅底）落盘并更新样式', stDoing && stDone && stTodo, JSON.stringify({ stDoing, stDone, stTodo, now: itemDisk('ti_1').status }));
  await click('.lc-prog[data-item="ti_1"]');
  await waitFor(async () => itemDisk('ti_1').status === 'doing', 3000);
  check('再点一次状态点回到 doing（供后续拖动校验不误切状态）', itemDisk('ti_1').status === 'doing', itemDisk('ti_1').status);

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

  // 5. 添加阶段：默认区间 + 默认下一色 + 名称落盘
  await click('[data-act="stage-add"]');
  await sleep(180);
  const addInit = await run("({ title: (document.querySelector('.wb-dialog-title')||{}).textContent, start: (document.querySelector('.wb-dialog .lc-date-start')||{}).value, end: (document.querySelector('.wb-dialog .lc-date-end')||{}).value, color: (document.querySelector('.wb-dialog .lc-color-text')||{}).value })");
  check('添加阶段弹窗默认区间为最后阶段 end+1 起 14 天、默认色为色板下一色', addInit.title === '添加阶段' && addInit.start === addDays(today, 84) && addInit.end === addDays(today, 97) && addInit.color === LM.STAGE_PALETTE[6], JSON.stringify(addInit));
  await setVal('.wb-dialog .lc-input', 'PVT');
  await clickDlgPrimary();
  await dialogClosed();
  await waitFor(async () => lcDisk().stages.length === 7, 3000);
  const st7 = lcDisk().stages[6];
  check('添加阶段 PVT 落盘（默认区间 + 下一色），条目不被新增键/改日期，甘特图 7 个色块', st7.name === 'PVT' && st7.start === addDays(today, 84) && st7.end === addDays(today, 97) && st7.color === LM.STAGE_PALETTE[6] && lcDisk().items.every((it) => !('req' in it) && !('progress' in it) && it.start === today && it.end === addDays(today, 13)) && (await count('.lc-stage-block')) === 7 && (await count('.lc-stage-row')) === 0, JSON.stringify({ id: st7.id, color: st7.color, blocks: await count('.lc-stage-block') }));

  // 6. 阶段色块拖动：中段平移 / 右边缘改 end / 左边缘改 start / 取消还原 / 预览不落盘 / 拖后点击抑制
  const dw = await dayWidth();
  const st3Before = { start: addDays(today, 42), end: addDays(today, 55) };
  await dragStart('.lc-stage-block[data-stage="st3"]', 1000);
  const st3Prev1 = await dragMove('.lc-stage-block[data-stage="st3"]', 1000 + 5 * dw);
  const st3MidDisk = stageDisk('st3');
  await dragUp('.lc-stage-block[data-stage="st3"]', 1000 + 5 * dw, '.lc-stage-block[data-stage="st2"]');
  await waitFor(async () => stageDisk('st3').start === addDays(today, 47), 3000);
  const st3AfterMove = stageDisk('st3');
  check('拖阶段色块中段 +5 天：拖动中只预览样式不落盘（is-dragging、left 864px）', st3Prev1 && st3Prev1.dragging === true && st3Prev1.left === '864px' && st3Prev1.width === '224px' && st3MidDisk.start === st3Before.start && st3MidDisk.end === st3Before.end, JSON.stringify({ prev: st3Prev1, mid: st3MidDisk.start }));
  check('松手后阶段整体平移 5 天（保留 14 天时长与自定义颜色）落盘并刷新', st3AfterMove.start === addDays(today, 47) && st3AfterMove.end === addDays(today, 60) && st3AfterMove.color === LM.STAGE_PALETTE[3] && (await run("(function(){ var b=document.querySelector('.lc-stage-block[data-stage=\"st3\"]'); return b ? b.style.left + '/' + b.style.width : ''; })()")) === '864px/224px', JSON.stringify(st3AfterMove));
  await sleep(120);
  check('阶段拖动结束后紧随的 click 被抑制（不打开阶段编辑弹窗）', (await count('.wb-dialog')) === 0);
  await sleep(450);

  // 右边缘 +3 天
  let x = 1000;
  await dragStart('.lc-stage-block[data-stage="st3"] .lc-drag-edge.is-right', x);
  await dragMove('.lc-stage-block[data-stage="st3"]', x + 3 * dw);
  await dragUp('.lc-stage-block[data-stage="st3"]', x + 3 * dw, '');
  await waitFor(async () => stageDisk('st3').end === addDays(today, 63), 3000);
  const st3AfterRight = stageDisk('st3');
  check('拖阶段色块右边缘 +3 天：只改 end，start 不变（宽 17 天=272px）', st3AfterRight.start === addDays(today, 47) && st3AfterRight.end === addDays(today, 63) && (await run("document.querySelector('.lc-stage-block[data-stage=\"st3\"]').style.width")) === '272px', JSON.stringify(st3AfterRight));
  await sleep(450);

  // 左边缘 -2 天
  await dragStart('.lc-stage-block[data-stage="st3"] .lc-drag-edge.is-left', x);
  await dragMove('.lc-stage-block[data-stage="st3"]', x - 2 * dw);
  await dragUp('.lc-stage-block[data-stage="st3"]', x - 2 * dw, '');
  await waitFor(async () => stageDisk('st3').start === addDays(today, 45), 3000);
  const st3AfterLeft = stageDisk('st3');
  check('拖阶段色块左边缘 -2 天：只改 start，end 不变（左 832px / 宽 19 天=304px）', st3AfterLeft.start === addDays(today, 45) && st3AfterLeft.end === addDays(today, 63) && (await run("(function(){ var b=document.querySelector('.lc-stage-block[data-stage=\"st3\"]'); return b.style.left + '/' + b.style.width; })()")) === '832px/304px', JSON.stringify(st3AfterLeft));
  await sleep(450);

  // 拖出再拖回原点：日期不变不落盘，但松手后的 click 仍被抑制（everMoved）
  const st4BeforeBack = stageDisk('st4');
  await dragStart('.lc-stage-block[data-stage="st4"]', x);
  await dragMove('.lc-stage-block[data-stage="st4"]', x + 5 * dw);
  const st4BackPrev = await dragMove('.lc-stage-block[data-stage="st4"]', x);
  await dragUp('.lc-stage-block[data-stage="st4"]', x, '.lc-stage-block[data-stage="st4"]');
  await sleep(150);
  const st4BackDisk = stageDisk('st4');
  const st4BackDom = await run("(function(){ var b=document.querySelector('.lc-stage-block[data-stage=\"st4\"]'); return b ? { left: b.style.left, width: b.style.width, dragging: b.classList.contains('is-dragging') } : null; })()");
  const st4BackDlg = await count('.wb-dialog');
  check('拖出再拖回原点：预览还原、日期不落盘，松手紧随 click 仍被抑制（不打开阶段编辑弹窗）', st4BackPrev && st4BackPrev.left === '1008px' && st4BackDom && st4BackDom.left === '1008px' && st4BackDom.dragging === false && st4BackDisk.start === st4BeforeBack.start && st4BackDisk.end === st4BeforeBack.end && st4BackDlg === 0, JSON.stringify({ prev: st4BackPrev, dom: st4BackDom, before: st4BeforeBack.start, after: st4BackDisk.start, dlg: st4BackDlg }));
  await sleep(520);

  // 取消拖拽还原预览、不落盘
  const st4Before = stageDisk('st4');
  await dragStart('.lc-stage-block[data-stage="st4"]', x);
  await dragMove('.lc-stage-block[data-stage="st4"]', x - 5 * dw);
  const st4CancelDom = await dragCancel('.lc-stage-block[data-stage="st4"]', x - 5 * dw);
  await sleep(150);
  const st4After = stageDisk('st4');
  check('pointercancel 取消拖动：预览位置还原且不落盘', st4CancelDom && st4CancelDom.dragging === false && st4CancelDom.left === '1008px' && st4After.start === st4Before.start && st4After.end === st4Before.end, JSON.stringify({ dom: st4CancelDom, before: st4Before.start, after: st4After.start }));

  // 7. 交付物条拖动：中段平移 / 左右端点 / 按天吸附 / 拖后点击抑制
  await dragStart('.lc-item-bar[data-item="ti_1"]', 1000);
  const ti1Prev = await dragMove('.lc-item-bar[data-item="ti_1"]', 1000 + 3 * dw);
  const ti1Mid = itemDisk('ti_1');
  await dragUp('.lc-item-bar[data-item="ti_1"]', 1000 + 3 * dw, '.lc-prog[data-item="ti_1"]');
  await waitFor(async () => itemDisk('ti_1').start === addDays(today, 3), 3000);
  const ti1AfterMove = itemDisk('ti_1');
  await sleep(140);
  check('拖交付物条中段 +3 天：预览不落盘（is-dragging、left 160px、宽 224px），松手后整体平移保留 14 天且状态不变', ti1Prev && ti1Prev.dragging === true && ti1Prev.left === '160px' && ti1Prev.width === '224px' && ti1Mid.start === today && ti1Mid.end === addDays(today, 13) && ti1AfterMove.start === addDays(today, 3) && ti1AfterMove.end === addDays(today, 16) && ti1AfterMove.status === 'doing', JSON.stringify({ prev: ti1Prev, mid: ti1Mid.start, after: ti1AfterMove }));
  check('交付物条拖动结束后紧随的状态点 click 被抑制（状态仍为 doing，不误切）', itemDisk('ti_1').status === 'doing' && (await run("document.querySelector('.lc-item-bar[data-item=\"ti_1\"]').style.left")) === '160px' && (await count('.wb-dialog')) === 0, itemDisk('ti_1').status);
  await sleep(450);

  // 左端 +3 天
  await dragStart('.lc-item-bar[data-item="ti_2"] .lc-drag-edge.is-left', 1000);
  await dragMove('.lc-item-bar[data-item="ti_2"]', 1000 + 3 * dw);
  await dragUp('.lc-item-bar[data-item="ti_2"]', 1000 + 3 * dw, '');
  await waitFor(async () => itemDisk('ti_2').start === addDays(today, 3), 3000);
  const ti2Left = itemDisk('ti_2');
  check('拖交付物条左端 +3 天：只改 start、end 不变（左 160px / 宽 11 天=176px）', ti2Left.start === addDays(today, 3) && ti2Left.end === addDays(today, 13) && (await run("(function(){ var b=document.querySelector('.lc-item-bar[data-item=\"ti_2\"]'); return b.style.left + '/' + b.style.width; })()")) === '160px/176px', JSON.stringify(ti2Left));
  await sleep(450);

  // 右端 +4 天
  await dragStart('.lc-item-bar[data-item="ti_2"] .lc-drag-edge.is-right', 1000);
  await dragMove('.lc-item-bar[data-item="ti_2"]', 1000 + 4 * dw);
  await dragUp('.lc-item-bar[data-item="ti_2"]', 1000 + 4 * dw, '');
  await waitFor(async () => itemDisk('ti_2').end === addDays(today, 17), 3000);
  const ti2Right = itemDisk('ti_2');
  check('拖交付物条右端 +4 天：只改 end、start 不变（宽 15 天=240px）', ti2Right.start === addDays(today, 3) && ti2Right.end === addDays(today, 17) && (await run("document.querySelector('.lc-item-bar[data-item=\"ti_2\"]').style.width")) === '240px', JSON.stringify(ti2Right));
  await sleep(450);

  // 按天吸附（+2.4 天 → +2 天）
  await dragStart('.lc-item-bar[data-item="ti_3"]', 1000);
  await dragMove('.lc-item-bar[data-item="ti_3"]', 1000 + 2.4 * dw);
  await dragUp('.lc-item-bar[data-item="ti_3"]', 1000 + 2.4 * dw, '');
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
  await dialogClosed();
  await waitFor(async () => itemDisk('ti_1').start === addDays(today, 5), 3000);
  const ti1Edited = itemDisk('ti_1');
  const ti1EditedDom = await run("(function(){ var b=document.querySelector('.lc-item-bar[data-item=\"ti_1\"]'); var r=document.querySelector('.lc-item-row[data-item=\"ti_1\"] .lc-item-range'); return { left: b.style.left, width: b.style.width, range: r.textContent, single: document.querySelectorAll('.lc-item-bar[data-item=\"ti_1\"]').length }; })()");
  check('交付物日期合法修改落盘（独立于阶段）并刷新单条位置/宽度与左侧范围文本，状态仍 doing', ti1Edited.start === addDays(today, 5) && ti1Edited.end === addDays(today, 25) && ti1Edited.status === 'doing' && ti1EditedDom.left === '192px' && ti1EditedDom.width === '336px' && ti1EditedDom.range.indexOf(addDays(today, 5).slice(5) + ' ~ ' + addDays(today, 25).slice(5)) !== -1 && ti1EditedDom.single === 1, JSON.stringify({ it: ti1Edited, dom: ti1EditedDom }));

  // 9. 添加交付物（默认首阶段区间）与删除交付物
  await click('.lc-group-tools [data-act="group-add-item"][data-group="tg_a"]');
  await sleep(180);
  const addItemInit = await run("({ title: (document.querySelector('.wb-dialog-title')||{}).textContent, start: (document.querySelector('.wb-dialog .lc-date-start')||{}).value, end: (document.querySelector('.wb-dialog .lc-date-end')||{}).value })");
  check('添加交付物弹窗默认 start/end = 首阶段区间', addItemInit.title === '添加交付物' && addItemInit.start === today && addItemInit.end === addDays(today, 13), JSON.stringify(addItemInit));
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
    addSpanErr.indexOf('交付物跨度不能超过 3660 天') !== -1 && newItem.name === '新交付物' && newItem.groupId === 'tg_a' && newItem.start === today && newItem.end === addDays(today, 13) && newItem.status === 'todo' && newItem.desc === '' && Object.keys(newItem).sort().join(',') === 'desc,end,groupId,id,name,start,status' && (await count('.lc-item-bar')) === 32,
    JSON.stringify({ newItem, err: addSpanErr })
  );
  await run("(function(){ window.confirm = function(){ return true; }; return true; })()");
  await click('.lc-item-name[data-item="' + newItem.id + '"]');
  await sleep(160);
  await clickDlgBtn('删除');
  await dialogClosed();
  await waitFor(async () => lcDisk().items.length === 31, 3000);
  check('删除交付物弹窗确认后落盘并从甘特图移除', lcDisk().items.length === 31 && !itemDisk(newItem.id) && (await count('.lc-item-bar')) === 31 && (await count('.lc-item-row')) === 31);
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
  await clickDlgBtn('删除');
  await dialogClosed();
  await waitFor(async () => lcDisk().groups.length === 5, 3000);
  check('删除类别落盘并移除其分组行', lcDisk().groups.length === 5 && (await count('.lc-group-row')) === 5 && (await count('.lc-item-row')) === 31);
  await sleep(120);

  // 12. 删除阶段：条目日期/状态不被联动；删到只剩 1 个时拦截
  const pvtId = st7.id;
  const ti1BeforeDel = JSON.stringify(itemDisk('ti_1'));
  await click('.lc-stage-block[data-stage="' + pvtId + '"]');
  await sleep(160);
  await clickDlgBtn('删除阶段');
  await dialogClosed();
  await waitFor(async () => lcDisk().stages.length === 6, 3000);
  check('删除阶段 PVT 后色块移除，交付物日期/状态保持独立不变', lcDisk().stages.length === 6 && (await count('.lc-stage-block')) === 6 && JSON.stringify(itemDisk('ti_1')) === ti1BeforeDel && lcDisk().items.every((it) => !('req' in it) && !('progress' in it)));
  async function deleteOneStage() {
    const before = lcDisk().stages.length;
    const id = lcDisk().stages[lcDisk().stages.length - 1].id;
    await click('.lc-stage-block[data-stage="' + id + '"]');
    await sleep(150);
    if (!(await clickDlgBtn('删除阶段'))) return false;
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
    host.innerHTML = '<div class="lc-chart" data-tl-start="1970-01-01" style="--lc-day-w:16px"><div class="lc-stage-block" data-drag-kind="stage" data-stage="iso" data-start="1970-01-01" data-end="1970-01-10" style="left:0;width:160px"><span class="lc-drag-edge is-right" data-edge="end"></span></div></div>';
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
  check('组件级拖出再拖回原点：预览还原、抑制 click、不提交', dragIso && dragIso.afterBack.outLeft === '80px' && dragIso.afterBack.left === '0px' && dragIso.afterBack.width === '160px' && dragIso.afterBack.sup === 2 && dragIso.afterBack.commits === 0 && dragIso.afterBack.dragging === false, JSON.stringify(dragIso.afterBack));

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
