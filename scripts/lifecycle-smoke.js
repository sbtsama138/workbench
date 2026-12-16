'use strict';

/**
 * 首页阶段甘特图冒烟（真实 Electron，show:false，WB_DATA_DIR 临时目录）
 * ---------------------------------------------------------------
 * 验证：旧 v4 项目迁移后补齐默认 16949 检查表与带日期生命周期（6 阶段 × 14 天）→
 *   甘特图渲染（月份/日期刻度、今天竖线、阶段条带按日期定位、交付物行分段与进度点）→
 *   当前阶段按今天自动判定并高亮 → 分段三态循环 → 任意阶段进度三态循环 + 顶栏必须项汇总 →
 *   类别折叠 → 编辑交付物 → 阶段起止日期编辑（含非法区间校验）→ 添加阶段（默认区间 + 校验）→
 *   拖拽重排（保留各阶段时长并从最早开始日顺延、req/progress 按 id 保留、拖后点击抑制）→
 *   删除阶段清理 req/progress 键并至少保留 1 个阶段 → 无渲染报错。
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

function addDays(ymd, n) {
  const p = ymd.split('-').map(Number);
  const d = new Date(p[0], p[1] - 1, p[2]);
  d.setDate(d.getDate() + n);
  const mm = (d.getMonth() + 1 < 10 ? '0' : '') + (d.getMonth() + 1);
  const dd = (d.getDate() < 10 ? '0' : '') + d.getDate();
  return d.getFullYear() + '-' + mm + '-' + dd;
}
const today = (() => {
  const d = new Date();
  return d.getFullYear() + '-' + ((d.getMonth() + 1 < 10 ? '0' : '') + (d.getMonth() + 1)) + '-' + ((d.getDate() < 10 ? '0' : '') + d.getDate());
})();

// 旧数据：项目没有 lifecycle、settings 没有 template16949，由 migrate 补齐默认检查表与阶段日期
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
function dlgText() {
  return run("(function(){ var n = document.querySelector('.wb-dialog'); return n ? n.textContent : ''; })()");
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

  // 1. 迁移后的数据形态：新键、带日期 6 阶段、无 currentStageId
  const migrated = lcDisk();
  const settingsNow = disk().settings;
  check('migrate 写入 template16949 且不再写旧键', !!settingsNow.template16949 && !('deliverableTemplate' in settingsNow) && settingsNow.template16949.items.length === 31);
  const expectedRanges = [];
  for (let i = 0; i < 6; i++) expectedRanges.push([addDays(today, i * 14), addDays(today, i * 14 + 13)]);
  check(
    'migrate 补齐 6 阶段 × 14 天从今天起首尾相接',
    migrated && migrated.stages.length === 6 && migrated.stages.every((s, i) => s.start === expectedRanges[i][0] && s.end === expectedRanges[i][1]) && !('currentStageId' in migrated),
    migrated && migrated.stages.map((s) => s.start + '~' + s.end).join(',')
  );

  // 2. 甘特图渲染结构
  const shape = await run(`(function(){
    var chart = document.querySelector('.lc-chart');
    var cs = chart ? getComputedStyle(chart) : null;
    var bar0 = document.querySelector('[data-stage-bar][data-stage="st0"]');
    var bar1 = document.querySelector('[data-stage-bar][data-stage="st1"]');
    return {
      stages: document.querySelectorAll('.lc-stage-row').length,
      months: document.querySelectorAll('.lc-month').length,
      days: document.querySelectorAll('.lc-day').length,
      todayCell: !!document.querySelector('.lc-day.is-today[data-date="${today}"]'),
      todayLine: (document.querySelector('.lc-today-line') || {}).dataset ? document.querySelector('.lc-today-line').dataset.today : '',
      curRow: (document.querySelector('.lc-stage-row.is-cur') || {}).dataset ? document.querySelector('.lc-stage-row.is-cur').dataset.stage : '',
      curTag: (document.querySelector('.lc-stage-tag') || {}).textContent || '',
      curBands: document.querySelectorAll('.lc-band.is-cur').length,
      bar0Left: bar0 ? bar0.style.left : '',
      bar0Width: bar0 ? bar0.style.width : '',
      bar1Left: bar1 ? bar1.style.left : '',
      dayW: cs ? cs.getPropertyValue('--lc-day-w').trim() : '',
      tlW: cs ? cs.getPropertyValue('--lc-tl-w').trim() : '',
      todayX: cs ? cs.getPropertyValue('--lc-today-x').trim() : '',
      chip: (document.querySelector('.lc-meta') || {}).textContent || '',
    };
  })()`);
  check('6 阶段条带行 + 月份/日期刻度覆盖全部阶段', shape.stages === 6 && shape.months >= 3 && shape.days >= 98, JSON.stringify({ stages: shape.stages, months: shape.months, days: shape.days }));
  check('今天列高亮且今天竖线贯穿（data-today 与 --lc-today-x）', shape.todayCell === true && shape.todayLine === today && shape.todayX === '120px' && shape.todayLine !== '', JSON.stringify({ todayCell: shape.todayCell, line: shape.todayLine, todayX: shape.todayX }));
  check('当前阶段按今天自动判定为 st0 并高亮行/分段', shape.curRow === 'st0' && shape.curTag === '当前' && shape.curBands > 0 && shape.chip.indexOf('当前 M0') !== -1, JSON.stringify({ curRow: shape.curRow, curBands: shape.curBands }));
  check('阶段条带按日期定位（st0 起点 7 天边距 = 112px、宽 14 天 = 224px）', shape.bar0Left === '112px' && shape.bar0Width === '224px' && shape.bar1Left === '336px' && shape.dayW === '16px' && shape.tlW === shape.days * 16 + 'px', JSON.stringify({ bar0Left: shape.bar0Left, bar0Width: shape.bar0Width, bar1Left: shape.bar1Left, tlW: shape.tlW }));

  // 3. 交付物横条分段：ti_1（OOOMM-：st0-2 可选 / st3-4 必须 / st5 不需要）
  const seg = await run(`(function(){
    var bands = [].slice.call(document.querySelectorAll('.lc-band[data-item="ti_1"]'));
    var range = document.querySelector('.lc-item-range[data-item="ti_1"]') || document.querySelector('.lc-item-range');
    var row = document.querySelector('.lc-item-row[data-item="ti_1"]');
    var r = row ? row.querySelector('.lc-item-range') : null;
    var ti1Bands = bands.map(function(b){ return { stage: b.dataset.stage, req: b.dataset.req, hasProg: !!b.querySelector('.lc-prog') }; });
    var bSt2 = document.querySelector('.lc-band[data-item="ti_1"][data-stage="st2"]');
    var bSt3 = document.querySelector('.lc-band[data-item="ti_1"][data-stage="st3"]');
    return {
      count: bands.length,
      reqs: ti1Bands.map(function(b){ return b.req; }),
      progs: ti1Bands.map(function(b){ return b.hasProg; }),
      rangeStart: r ? r.dataset.start : '',
      rangeEnd: r ? r.dataset.end : '',
      segSt2Left: bSt2 ? bSt2.style.left : '',
      segSt2Width: bSt2 ? bSt2.style.width : '',
      segSt3Left: bSt3 ? bSt3.style.left : '',
      segCount: document.querySelectorAll('.lc-band[data-item="ti_1"] .lc-seg').length,
    };
  })()`);
  check('交付物行按 6 个阶段分 6 段，三态为 可选×3/必须×2/不需要×1', seg.count === 6 && seg.reqs.join(',') === 'optional,optional,optional,must,must,none' && seg.segCount === 6, JSON.stringify(seg.reqs));
  check('进度点覆盖全部必须/可选项（含非当前阶段），不需要阶段无进度点', seg.progs.join(',') === 'true,true,true,true,true,false');
  const ti1ExpectedStart = addDays(today, 0);
  const ti1ExpectedEnd = addDays(today, 4 * 14 + 13);
  check('交付物日期范围 = 首个需做阶段 start ~ 最后需做阶段 end', seg.rangeStart === ti1ExpectedStart && seg.rangeEnd === ti1ExpectedEnd, seg.rangeStart + '~' + seg.rangeEnd);
  check('分段按阶段起止日期定位（st2 左 7+2*14=35 天、st3 左 7+3*14=49 天）', seg.segSt2Left === 35 * 16 + 'px' && seg.segSt2Width === 14 * 16 + 'px' && seg.segSt3Left === 49 * 16 + 'px', JSON.stringify({ l: seg.segSt2Left, w: seg.segSt2Width, l3: seg.segSt3Left }));

  // 4. 点击分段循环三态：ti_1 · st2 可选 → 不需要 → 必须 → 可选
  await click('.lc-band[data-item="ti_1"][data-stage="st2"]');
  await waitFor(async () => itemDisk('ti_1').req.st2 === 'none', 3000);
  check(
    '点分段：可选 → 不需要 落盘，DOM 更新为 is-none 且移除进度点',
    itemDisk('ti_1').req.st2 === 'none' && (await run("(function(){ var b=document.querySelector('.lc-band[data-item=\"ti_1\"][data-stage=\"st2\"]'); return b.classList.contains('is-none') && !b.querySelector('.lc-prog'); })()")) === true,
    itemDisk('ti_1').req.st2
  );
  await click('.lc-band[data-item="ti_1"][data-stage="st2"]');
  await waitFor(async () => itemDisk('ti_1').req.st2 === 'must', 3000);
  await click('.lc-band[data-item="ti_1"][data-stage="st2"]');
  await waitFor(async () => itemDisk('ti_1').req.st2 === 'optional', 3000);
  check('再点两次：不需要 → 必须 → 可选 闭环', itemDisk('ti_1').req.st2 === 'optional', itemDisk('ti_1').req.st2);

  // 5. 进度三态循环（任意阶段可补录）
  await click('.lc-prog[data-item="ti_1"][data-stage="st3"]');
  await waitFor(async () => itemDisk('ti_1').progress.st3 === 'doing', 3000);
  check(
    '非当前阶段（st3）进度点可补录：未开始 → 进行中 落盘并更新样式',
    itemDisk('ti_1').progress.st3 === 'doing' && (await run("document.querySelector('.lc-prog[data-item=\"ti_1\"][data-stage=\"st3\"]').classList.contains('is-doing')")) === true
  );
  await click('.lc-prog[data-item="ti_1"][data-stage="st3"]');
  await waitFor(async () => itemDisk('ti_1').progress.st3 === 'done', 3000);
  await click('.lc-prog[data-item="ti_1"][data-stage="st3"]');
  await waitFor(async () => itemDisk('ti_1').progress.st3 === 'todo', 3000);
  check('进度再点两次：进行中 → 已交付 → 未开始 闭环', itemDisk('ti_1').progress.st3 === 'todo', itemDisk('ti_1').progress.st3);

  // 6. 当前阶段必须项：把 ti_1 · st0 从可选切到必须，再完成进度，顶栏汇总同步
  await click('.lc-band[data-item="ti_1"][data-stage="st0"]');
  await waitFor(async () => itemDisk('ti_1').req.st0 === 'none', 3000);
  await click('.lc-band[data-item="ti_1"][data-stage="st0"]');
  await waitFor(async () => itemDisk('ti_1').req.st0 === 'must', 3000);
  const chipMust0 = (await text('.lc-meta')).replace(/\s+/g, ' ');
  check('顶栏汇总显示本阶段必须项 0 / 1 已交付', chipMust0.indexOf('本阶段必须项 0 / 1 已交付') !== -1, chipMust0);
  await click('.lc-prog[data-item="ti_1"][data-stage="st0"]');
  await waitFor(async () => itemDisk('ti_1').progress.st0 === 'doing', 3000);
  await click('.lc-prog[data-item="ti_1"][data-stage="st0"]');
  await waitFor(async () => itemDisk('ti_1').progress.st0 === 'done', 3000);
  const chipMust1 = (await text('.lc-meta')).replace(/\s+/g, ' ');
  check('当前阶段进度点循环到已交付：本阶段必须项 1 / 1 已交付', itemDisk('ti_1').progress.st0 === 'done' && chipMust1.indexOf('本阶段必须项 1 / 1 已交付') !== -1, chipMust1);

  // 7. 折叠 / 展开类别
  const rowsBefore = await count('.lc-item-row');
  await click('.lc-group-toggle[data-group="tg_a"]');
  await sleep(120);
  const rowsCollapsed = await count('.lc-item-row');
  check('折叠类别 A 隐藏其 9 条交付物', rowsBefore === 31 && rowsCollapsed === 22, rowsBefore + ' → ' + rowsCollapsed);
  await click('.lc-group-toggle[data-group="tg_a"]');
  await sleep(120);
  const rowsBack = await count('.lc-item-row');
  check('再次点击展开恢复 31 条', rowsBack === 31, rowsBack);

  // 8. 编辑交付物（名称）
  await click('.lc-item-name[data-item="ti_1"]');
  await sleep(180);
  check('点交付物名打开编辑弹窗', (await dlgTitle()) === '编辑交付物', await dlgTitle());
  await setVal('.wb-dialog .lc-input', '人机工程');
  await clickDlgPrimary();
  await dialogClosed();
  await waitFor(async () => itemDisk('ti_1').name === '人机工程', 3000);
  await waitFor(async () => (await text('.lc-item-name[data-item="ti_1"]')) === '人机工程', 3000);
  check('编辑交付物改名落盘并刷新甘特行', itemDisk('ti_1').name === '人机工程' && (await text('.lc-item-name[data-item="ti_1"]')) === '人机工程');

  // 9. 阶段日期编辑：校验非法 + 合法修改
  await click('.lc-stage-edit[data-stage="st1"]');
  await sleep(180);
  const st1Init = await run("({ title: (document.querySelector('.wb-dialog-title')||{}).textContent, start: (document.querySelector('.wb-dialog .lc-date-start')||{}).value, end: (document.querySelector('.wb-dialog .lc-date-end')||{}).value })");
  check('点阶段条带打开编辑弹窗并带当前起止日期', st1Init.title === '编辑阶段' && st1Init.start === addDays(today, 14) && st1Init.end === addDays(today, 27), JSON.stringify(st1Init));
  await setVal('.wb-dialog .lc-date-start', addDays(today, 30));
  await setVal('.wb-dialog .lc-date-end', addDays(today, 20));
  await clickDlgPrimary();
  await sleep(150);
  const badRangeErr = await dlgErr();
  check('结束日期早于开始日期时弹窗内拦截', (await dlgTitle()) === '编辑阶段' && badRangeErr.indexOf('不能早于') !== -1, badRangeErr);
  await setVal('.wb-dialog .lc-date-start', addDays(today, 20));
  await setVal('.wb-dialog .lc-date-end', addDays(today, 30));
  await clickDlgPrimary();
  await dialogClosed();
  await waitFor(async () => lcDisk().stages.find((s) => s.id === 'st1').start === addDays(today, 20), 3000);
  const st1Now = lcDisk().stages.find((s) => s.id === 'st1');
  const st1Dom = await text('.lc-stage-row[data-stage="st1"] .lc-stage-dates');
  check('合法起止日期保存落盘并刷新阶段行（11 天）', st1Now.start === addDays(today, 20) && st1Now.end === addDays(today, 30) && st1Dom === addDays(today, 20) + ' ~ ' + addDays(today, 30), st1Now.start + '~' + st1Now.end);

  // 10. 添加阶段：默认区间从最后阶段 end+1 起 14 天；非法拦截；名称 PVT 落盘
  await click('[data-act="stage-add"]');
  await sleep(180);
  const addInit = await run("({ title: (document.querySelector('.wb-dialog-title')||{}).textContent, start: (document.querySelector('.wb-dialog .lc-date-start')||{}).value, end: (document.querySelector('.wb-dialog .lc-date-end')||{}).value })");
  check('添加阶段弹窗默认从最后阶段 end+1 起 14 天', addInit.title === '添加阶段' && addInit.start === addDays(today, 84) && addInit.end === addDays(today, 97), JSON.stringify(addInit));
  await setVal('.wb-dialog .lc-date-end', addDays(today, 80));
  await clickDlgPrimary();
  await sleep(120);
  const addErr = await dlgErr();
  check('添加阶段非法区间被拦截且不落盘', addErr.indexOf('不能早于') !== -1 && lcDisk().stages.length === 6, addErr);
  await clickDlgBtn('取消');
  await dialogClosed();
  await click('[data-act="stage-add"]');
  await sleep(160);
  await setVal('.wb-dialog .lc-input', 'PVT');
  await clickDlgPrimary();
  await dialogClosed();
  await waitFor(async () => lcDisk().stages.length === 7, 3000);
  const st7 = lcDisk().stages[6];
  const newStageKeyOk = lcDisk().items.every((it) => it.req[st7.id] === 'none' && it.progress[st7.id] === 'todo');
  const rows7 = await count('.lc-stage-row');
  const cols7 = await count('[data-stage-bar]');
  check(
    '添加阶段 PVT 落盘（默认区间），所有条目补 req=none / progress=todo，甘特图 7 行',
    st7.name === 'PVT' && st7.start === addDays(today, 84) && st7.end === addDays(today, 97) && newStageKeyOk && rows7 === 7 && cols7 === 7,
    JSON.stringify({ id: st7.id, rows: rows7, keyOk: newStageKeyOk })
  );

  // 11. 拖拽重排：把 st5 拖到 st0 之前 → 保留各阶段时长并从最早开始日 today 顺延
  const beforeDrag = lcDisk().stages.map((s) => ({ id: s.id, name: s.name, start: s.start, end: s.end }));
  const dragScript = `(function(){
    var src = document.querySelector('.lc-stage-row[data-stage="st5"] .lc-stage-label');
    var row = document.querySelector('.lc-stage-row[data-stage="st0"]');
    if (!src || !row) return 'missing';
    var dt = null;
    try { dt = new DataTransfer(); dt.setData('text/plain', 'st5'); } catch (e) { dt = null; }
    function ev(type, target) {
      var opt = { bubbles: true, cancelable: true };
      if (dt) opt.dataTransfer = dt;
      target.dispatchEvent(new DragEvent(type, opt));
    }
    ev('dragstart', src);
    ev('dragover', row);
    var over = row.classList.contains('is-dragover');
    ev('drop', row);
    if (src) src.dispatchEvent(new DragEvent('dragend', { bubbles: true }));
    // 拖放后 450ms 内的点击应被抑制（不打开阶段编辑弹窗）
    var edit = document.querySelector('.lc-stage-edit[data-stage="st1"]');
    if (edit) edit.click();
    return over + '|' + document.querySelectorAll('.wb-dialog').length;
  })()`;
  const dragRet = await run(dragScript);
  await waitFor(async () => lcDisk().stages[0].id === 'st5', 4000);
  const afterDrag = lcDisk().stages;
  const durationsBefore = beforeDrag.map((s) => LM.durationDays(s));
  const mapDur = {};
  beforeDrag.forEach((s) => { mapDur[s.id] = LM.durationDays(s); });
  let cursor = today;
  let expectOk = afterDrag.length === 7;
  const expectedOrder = ['st5', 'st0', 'st1', 'st2', 'st3', 'st4', st7.id];
  afterDrag.forEach((s, i) => {
    const dur = mapDur[s.id];
    const expStart = cursor;
    const expEnd = addDays(cursor, dur - 1);
    if (s.id !== expectedOrder[i] || s.start !== expStart || s.end !== expEnd) expectOk = false;
    cursor = addDays(expEnd, 1);
  });
  check(
    '拖拽重排 st5→st0 前：顺序 [st5,st0,st1,st2,st3,st4,PVT]，保留原时长并从 today 无间隙顺延',
    dragRet.indexOf('true|0') === 0 && expectOk && afterDrag[2].start === addDays(today, 28) && afterDrag[2].end === addDays(today, 38),
    JSON.stringify({ dragRet: dragRet, got: afterDrag.map((s) => [s.id, s.start, s.end]).slice(0, 3), durMatch: afterDrag.map((s) => [s.id, mapDur[s.id], LM.durationDays(s)]) })
  );
  check('拖拽重排后各阶段时长保持不变', afterDrag.every((s) => LM.durationDays(s) === mapDur[s.id]), JSON.stringify(durationsBefore));
  const it1After = itemDisk('ti_1');
  const keysOk = lcDisk().items.every((it) => afterDrag.every((s) => s.id in it.req && s.id in it.progress));
  check(
    '重排后 req/progress 按 stageId 保留（ti_1 · st0 仍必须/已交付）',
    keysOk && it1After.req.st0 === 'must' && it1After.progress.st0 === 'done' && it1After.progress.st3 === 'todo' && it1After.req.st5 === 'none',
    JSON.stringify({ st0: it1After.req.st0, prog: it1After.progress.st0 })
  );
  await sleep(220);
  check('拖放后误点击被抑制：阶段编辑弹窗未打开', (await count('.wb-dialog')) === 0);
  const curStillSt0 = await run("(function(){ var r=document.querySelector('.lc-stage-row.is-cur'); return r ? r.dataset.stage : ''; })()");
  check('重排后今天落在排在首位的 st5 区间，当前阶段高亮自动跟随', curStillSt0 === 'st5', curStillSt0);

  // 12. 删除阶段：清理 req/progress 键、同步 DOM、至少保留 1 个阶段
  await sleep(520); // 等拖放后的点击抑制窗口（450ms）过去
  await run("(function(){ window.confirm = function(){ return true; }; return true; })()");
  async function deleteStage(id) {
    const before = (await lcDisk()).stages.length;
    await click('.lc-stage-edit[data-stage="' + id + '"]');
    await sleep(160);
    if (!(await clickDlgBtn('删除阶段'))) return false;
    await waitFor(async () => lcDisk().stages.length === before - 1, 3000);
    await dialogClosed();
    return lcDisk().stages.length === before - 1;
  }
  const victim = st7.id;
  const delOk = await deleteStage(victim);
  const afterDel = lcDisk();
  const cleared = afterDel.items.every((it) => !(victim in it.req) && !(victim in it.progress));
  const clearedDom = (await run(`document.querySelectorAll('.lc-band[data-stage="${victim}"]').length`)) === 0;
  check(
    '删除阶段：清理全部条目对应 req/progress 键并移除甘特行',
    delOk && cleared && clearedDom && afterDel.stages.length === 6 && (await count('.lc-stage-row')) === 6,
    JSON.stringify({ delOk, cleared, clearedDom, n: afterDel.stages.length })
  );
  // 连续删到只剩 1 个阶段
  while ((await lcDisk()).stages.length > 1) {
    const id = lcDisk().stages[lcDisk().stages.length - 1].id;
    const ok = await deleteStage(id);
    if (!ok) break;
  }
  const leftOne = lcDisk().stages.length;
  await click('.lc-stage-edit[data-stage="' + lcDisk().stages[0].id + '"]');
  await sleep(160);
  await clickDlgBtn('删除阶段');
  await sleep(120);
  const lastDelErr = await dlgErr();
  const stillOpen = (await dlgTitle()) === '编辑阶段';
  await clickDlgBtn('取消');
  await dialogClosed();
  check(
    '至少保留 1 个阶段：删到只剩 1 个后删除被拦截并提示',
    leftOne === 1 && stillOpen && lastDelErr.indexOf('至少保留一个阶段') !== -1 && lcDisk().stages.length === 1,
    JSON.stringify({ leftOne, lastDelErr })
  );

  // 13. 收尾校验
  const finalDisk = disk();
  check('操作后数据仍通过 validateShape 且不含 currentStageId', store.validateShape(finalDisk) === null && !('currentStageId' in finalDisk.projects[0].lifecycle), String(store.validateShape(finalDisk)));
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
