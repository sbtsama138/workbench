'use strict';

/**
 * 首页交付物关联目录按钮与目录文件标识 · Electron 冒烟（真实窗口，show:false，临时目录）
 * ---------------------------------------------------------------
 * 验证：item.path 非空条目显示文件夹按钮（位于左侧缩进内不重叠名称/日期）；
 *       dirsHaveFiles 批量状态（files/empty/missing/error）→ 绿点 / 无点 / 置灰 + title 说明；
 *       点击文件夹按钮走 wbProject.openPath(root+path)，目录缺失 / 调用失败给友好提示且不触发编辑/状态切换；
 *       缓存按 projectId+rootPath+路径集合命中、focus 强制刷新并节流、切项目丢弃旧请求；
 *       不写 storage、拖拽状态与交付物条自动进度颜色（未开始/进行中/已完成）不受影响；
 *       有/无文件夹图标的交付物名称左端对齐（固定图标槽）；二态状态点点击落盘 done 并变绿；bridge 缺失静默降级。
 * 隔离：WB_DATA_DIR 临时目录；实际目录建在 os.tmpdir()；IPC 全部桩化，绝不弹原生框/不碰真实数据。
 * 运行：npm run smoke:files
 */
require('./smoke-stdio');
if (!process.versions.electron || process.env.ELECTRON_RUN_AS_NODE) {
  const { spawn } = require('node:child_process');
  const pathMod = require('node:path');
  const electron = require('electron');
  const env = Object.assign({}, process.env);
  delete env.ELECTRON_RUN_AS_NODE;
  const child = spawn(electron, [pathMod.join(__dirname, 'home-files-smoke.js')], { stdio: 'inherit', env: env });
  child.on('exit', (code) => process.exit(code === null ? 1 : code));
  return;
}
const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-home-files-smoke-'));
process.env.WB_DATA_DIR = path.join(tmpRoot, 'data');
const store = require('../lib/store');
const inst = store.init({ getPath: () => process.env.WB_DATA_DIR });
const LM = require('../src/modules/home/lifecycle-model');
const treePreset = require('../lib/tree-preset');
const dirFiles = require('../lib/dir-files');
app.on('window-all-closed', () => {});

// ---------------- 临时项目目录 ----------------
const projectRoot = path.join(tmpRoot, 'projects', 'proj1');
const projectRoot2 = path.join(tmpRoot, 'projects', 'proj2');
function writeFile(p, text) {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, text, 'utf8');
}
writeFile(path.join(projectRoot, '2_WIP', '01_2D', 'drawing.txt'), 'x');
fs.mkdirSync(path.join(projectRoot, '2_WIP', '01_2D_Empty'), { recursive: true });
writeFile(path.join(projectRoot, '1_INCOMING_DATA', '.hidden'), 'x');
writeFile(path.join(projectRoot, '1_INCOMING_DATA', 'Thumbs.db'), 'x');
writeFile(path.join(projectRoot, '1_INCOMING_DATA', 'desktop.ini'), 'x');
writeFile(path.join(projectRoot, '4_DOCS', 'nested', 'deep', 'file.txt'), 'x');
writeFile(path.join(projectRoot2, 'only', 'a.txt'), 'x');

// ---------------- 种子数据 ----------------
const treeId = 't_a';
const tpl = {
  groups: [
    { id: 'gA', code: 'A', name: '甲' },
    { id: 'gB', code: 'B', name: '乙' },
  ],
  items: [
    { id: 'it_files', groupId: 'gA', name: '有文件项', desc: '', enabled: true, paths: { t_a: '2_WIP/01_2D' } },
    { id: 'it_nested', groupId: 'gA', name: '嵌套文件项', desc: '', enabled: true, paths: { t_a: '4_DOCS/nested' } },
    { id: 'it_empty', groupId: 'gA', name: '空目录项', desc: '', enabled: true, paths: { t_a: '2_WIP/01_2D_Empty' } },
    { id: 'it_ignored', groupId: 'gA', name: '仅忽略文件项', desc: '', enabled: true, paths: { t_a: '1_INCOMING_DATA' } },
    { id: 'it_missing', groupId: 'gB', name: '缺失目录项', desc: '', enabled: true, paths: { t_a: '9_MISSING' } },
    { id: 'it_error', groupId: 'gB', name: '检测失败项', desc: '', enabled: true, paths: { t_a: '6_FORCE_ERR' } },
    { id: 'it_nopath', groupId: 'gB', name: '无路径项', desc: '', enabled: true, paths: {} },
  ],
};
const lc1 = LM.buildLifecycle(tpl, LM.todayStr(), treeId);
const statusMap = { it_files: 'doing', it_nested: 'todo', it_empty: 'done', it_ignored: 'todo', it_missing: 'todo', it_error: 'todo', it_nopath: 'todo' };
lc1.items.forEach((it) => {
  if (statusMap[it.id]) it.status = statusMap[it.id];
});
// 自动进度夹具：it_nested 开始日在明天（未开始 todo）；it_files 未完成且今天>=开始日（进行中 doing）；it_empty 已完成
const itNested = lc1.items.find((it) => it.id === 'it_nested');
itNested.start = LM.addDays(LM.todayStr(), 1);
itNested.end = LM.addDays(LM.todayStr(), 5);
const tpl2 = {
  groups: [{ id: 'gP', code: 'P', name: '丙' }],
  items: [{ id: 'p2_it', groupId: 'gP', name: '项目二项', desc: '', enabled: true, paths: { t_a: 'only' } }],
};
const lc2 = LM.buildLifecycle(tpl2, LM.todayStr(), treeId);
const manyItems = [];
for (let i = 0; i < 205; i++) {
  manyItems.push({ id: 'it_bulk_' + i, groupId: 'gM', name: '批量项' + i, desc: '', enabled: true, paths: { t_a: 'bulk/' + i } });
}
const tpl3 = { groups: [{ id: 'gM', code: 'M', name: '批量类' }], items: manyItems };
const lc3 = LM.buildLifecycle(tpl3, LM.todayStr(), treeId);

const seedData = store.defaultData();
seedData.settings.standardTrees = treePreset.defaultStandardTrees();
seedData.settings.template16949 = tpl;
seedData.projects = [
  {
    id: 'p1',
    name: '首页目录项目一',
    createdAt: 1,
    rootPath: projectRoot,
    fields: [],
    stages: [],
    links: [],
    sections: [],
    tags: [],
    lifecycle: lc1,
  },
  {
    id: 'p2',
    name: '首页目录项目二',
    createdAt: 2,
    rootPath: projectRoot2,
    fields: [],
    stages: [],
    links: [],
    sections: [],
    tags: [],
    lifecycle: lc2,
  },
  {
    id: 'p3',
    name: '首页目录批量项目',
    createdAt: 3,
    rootPath: projectRoot,
    fields: [],
    stages: [],
    links: [],
    sections: [],
    tags: [],
    lifecycle: lc3,
  },
];
seedData.activeProjectId = 'p1';
inst.save(seedData);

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
async function waitMain(fn, timeoutMs) {
  const deadline = Date.now() + (timeoutMs || 5000);
  while (Date.now() < deadline) {
    try {
      const v = fn();
      if (v) return v;
    } catch (_) {}
    await sleep(50);
  }
  return null;
}

// ---------------- IPC 桩 ----------------
const dirCalls = [];
let saveCalls = 0;
const openPathCalls = [];
let openPathResult = { ok: true };
let delayNext = false;
let pendingResolve = null;
function handle(channel, fn) {
  ipcMain.handle(channel, (_evt, ...args) => fn(...args));
}
function normalizeForce(rels, statuses) {
  return statuses.map((s, i) => (Array.isArray(rels) && rels[i] === '6_FORCE_ERR' ? 'error' : s));
}
handle('store:load', () => inst.load());
handle('store:save', (payload) => {
  saveCalls++;
  return inst.save(payload);
});
handle('wb-project:dirs-have-files', async (rootPath, relPaths) => {
  const rels = Array.isArray(relPaths) ? relPaths.slice() : relPaths;
  dirCalls.push({ rootPath, relPaths: rels });
  if (delayNext) {
    delayNext = false;
    const captured = Array.isArray(rels) ? rels.slice() : [];
    return new Promise((resolve) => {
      pendingResolve = () =>
        dirFiles.dirsHaveFiles(rootPath, captured).then((s) => {
          resolve(normalizeForce(captured, s));
        });
    });
  }
  const out = await dirFiles.dirsHaveFiles(rootPath, relPaths);
  return normalizeForce(rels, out);
});
handle('wb-project:open-path', async (targetPath) => {
  openPathCalls.push(targetPath);
  return openPathResult;
});
handle('wb-tree:default-seed', () => ({ ok: true, seed: treePreset.defaultTreeSeed() }));

function run(js) {
  return win.webContents.executeJavaScript(js, true);
}
async function waitDom(fnJs, timeoutMs) {
  const deadline = Date.now() + (timeoutMs || 8000);
  while (Date.now() < deadline) {
    try {
      const v = await run(fnJs);
      if (v) return v;
    } catch (_) {}
    await sleep(60);
  }
  return null;
}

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
  await waitDom("!!(window.Workbench && window.Workbench.kernel && document.querySelector('.lc-item-row'))", 15000);
  await waitDom("document.querySelectorAll('.lc-item-row').length === 7 && document.querySelectorAll('.lc-dir-btn').length === 6", 8000);

  // 1. 目录状态批量贴到按钮
  const statusesReady = await waitDom(
    "(function(){ var bs=[].slice.call(document.querySelectorAll('.lc-dir-btn')); if (bs.length !== 6) return false; return bs.every(function(b){ return ['files','empty','missing','error'].indexOf(b.dataset.status) !== -1; }); })()",
    8000
  );
  const dom1 = await run(`(function(){
    function row(id){ return document.querySelector('.lc-item-row[data-item="' + id + '"]'); }
    function btn(id){ var b = row(id).querySelector('.lc-dir-btn'); return b ? { status: b.dataset.status, title: b.title, opacity: getComputedStyle(b).opacity, filter: getComputedStyle(b).filter, dotDisplay: getComputedStyle(b.querySelector('.lc-dir-dot')).display } : null; }
    var bars = {};
    ['it_files','it_nested','it_empty','it_ignored','it_missing','it_error','it_nopath'].forEach(function(id){ var bar = row(id).querySelector('.lc-item-bar'); bars[id] = { cls: bar.className, bg: getComputedStyle(bar).backgroundColor }; });
    var label = row('it_files').querySelector('.lc-item-label');
    var folder = row('it_files').querySelector('.lc-dir-btn');
    var name = row('it_files').querySelector('.lc-item-name');
    var range = row('it_files').querySelector('.lc-item-range');
    var fr = folder.getBoundingClientRect(), nr = name.getBoundingClientRect(), rr = range.getBoundingClientRect(), lr = label.getBoundingClientRect();
    var nopathName = row('it_nopath').querySelector('.lc-item-name');
    var nopathRange = row('it_nopath').querySelector('.lc-item-range');
    var nnr = nopathName.getBoundingClientRect(), nrr = nopathRange.getBoundingClientRect();
    return {
      namePad: parseFloat(getComputedStyle(name).paddingLeft),
      nopathPad: parseFloat(getComputedStyle(nopathName).paddingLeft),
      nopathLayout: { nameLeft: nnr.left, rangeLeft: nrr.left, rangeRight: nrr.right, labelLeft: row('it_nopath').querySelector('.lc-item-label').getBoundingClientRect().left, labelRight: row('it_nopath').querySelector('.lc-item-label').getBoundingClientRect().right },
      statuses: { files: btn('it_files'), nested: btn('it_nested'), empty: btn('it_empty'), ignored: btn('it_ignored'), missing: btn('it_missing'), error: btn('it_error') },
      nopathBtn: !!row('it_nopath').querySelector('.lc-dir-btn'),
      hasDirClass: label.classList.contains('has-dir'),
      labelW: document.querySelector('.lc-chart').style.getPropertyValue('--lc-label-w'),
      layout: { folderRight: fr.right, nameLeft: nr.left, nameRight: nr.right, rangeLeft: rr.left, folderLeft: fr.left, labelLeft: lr.left, labelRight: lr.right },
      bars: bars,
    };
  })()`);
  const st = dom1.statuses;
  check('目录状态批量贴到文件夹按钮：files/empty/missing/error 顺序映射正确', !!statusesReady && st.files.status === 'files' && st.nested.status === 'files' && st.empty.status === 'empty' && st.ignored.status === 'empty' && st.missing.status === 'missing' && st.error.status === 'error', JSON.stringify(st));
  check('首次进入首页同 key 重复 render 去重：只发起一次 dirsHaveFiles 请求', dirCalls.length === 1, 'dirCalls=' + dirCalls.length);
  const firstCall = dirCalls[0] || { relPaths: [] };
  check('批量 IPC 入参：项目根 + 全部非空 item.path（去重按需）', firstCall.rootPath === projectRoot && firstCall.relPaths.slice().sort().join(',') === ['2_WIP/01_2D', '4_DOCS/nested', '2_WIP/01_2D_Empty', '1_INCOMING_DATA', '9_MISSING', '6_FORCE_ERR'].sort().join(','), JSON.stringify(firstCall));
  check('有文件项显示绿点、空目录无点、缺失/出错置灰且 title 给出说明', st.files.dotDisplay !== 'none' && st.files.title.indexOf('目录已有文件') !== -1 && st.empty.dotDisplay === 'none' && st.empty.title.indexOf('空目录') !== -1 && st.missing.dotDisplay === 'none' && st.missing.title.indexOf('目录不存在') !== -1 && Number(st.missing.opacity) < 0.8 && st.missing.filter.indexOf('grayscale') !== -1 && st.error.dotDisplay === 'none' && st.error.title.indexOf('目录检测失败') !== -1 && Number(st.error.opacity) < 0.8, JSON.stringify(st));
  const absFiles = path.join(projectRoot, '2_WIP', '01_2D');
  check('title 同时显示相对路径与绝对路径', st.files.title.indexOf('2_WIP/01_2D') !== -1 && st.files.title.indexOf(absFiles) !== -1, st.files.title);
  check('无 path 的条目不渲染文件夹按钮', dom1.nopathBtn === false && dom1.hasDirClass === true && dom1.labelW === '272px', JSON.stringify({ nopath: dom1.nopathBtn, labelW: dom1.labelW }));
  check('文件夹按钮位于左侧缩进内且不重叠名称/日期（名称/日期保持不重叠）', dom1.layout.folderLeft >= dom1.layout.labelLeft && dom1.layout.folderRight <= dom1.layout.nameLeft + 0.5 && dom1.layout.nameRight <= dom1.layout.rangeLeft + 0.5 && dom1.layout.labelRight > dom1.layout.rangeLeft, JSON.stringify(dom1.layout));
  check('交付物条自动进度 todo/doing/done 颜色与状态类不受目录按钮影响', dom1.bars.it_files.cls.indexOf('is-doing') !== -1 && dom1.bars.it_files.bg === 'rgb(254, 243, 199)' && dom1.bars.it_empty.cls.indexOf('is-done') !== -1 && dom1.bars.it_empty.bg === 'rgb(220, 252, 231)' && dom1.bars.it_nested.cls.indexOf('is-todo') !== -1 && dom1.bars.it_nested.bg === 'rgb(239, 246, 255)', JSON.stringify(dom1.bars));
  const dirTextLeft = dom1.layout.nameLeft + dom1.namePad;
  const nopathTextLeft = dom1.nopathLayout.nameLeft + dom1.nopathPad;
  check('有/无文件夹图标的交付物名称文字左端对齐（固定图标槽 44px），日期范围右对齐，文件夹不压文字',
    Math.abs(dirTextLeft - nopathTextLeft) <= 0.5 &&
      Math.abs(dom1.layout.folderLeft - dom1.nopathLayout.labelLeft - 16) <= 0.5 &&
      dom1.layout.folderRight - dom1.layout.folderLeft === 20 &&
      dirTextLeft - dom1.layout.folderRight >= 7 &&
      Math.abs(dom1.layout.rangeLeft - dom1.nopathLayout.rangeLeft) <= 0.5 &&
      Math.abs(dom1.layout.labelRight - dom1.layout.rangeLeft - (dom1.nopathLayout.labelRight - dom1.nopathLayout.rangeLeft)) <= 0.5 &&
      Math.abs(dom1.layout.labelRight - dom1.nopathLayout.labelRight) <= 0.5,
    JSON.stringify({ dir: dom1.layout, nopath: dom1.nopathLayout, dirTextLeft, nopathTextLeft }));
  check('贴状态过程不写 storage', saveCalls === 0, 'saveCalls=' + saveCalls);

  // 2. 点击文件夹按钮：打开目录 / 失败友好提示 / 不误触发编辑或状态切换
  await run("document.querySelector('.lc-item-row[data-item=\"it_files\"] .lc-dir-btn').click()");
  await waitMain(() => openPathCalls.length === 1, 4000);
  await sleep(120);
  const afterOpen = await run("({ dlg: document.querySelectorAll('.wb-dialog').length, itemDialogs: [].slice.call(document.querySelectorAll('.wb-dialog-title')).filter(function(t){ return t.textContent === '编辑交付物'; }).length })");
  check('点击文件夹按钮用 openPath(root+path) 打开目录，不触发条目编辑', openPathCalls.length === 1 && openPathCalls[0] === absFiles && afterOpen.dlg === 0 && afterOpen.itemDialogs === 0 && saveCalls === 0, JSON.stringify({ calls: openPathCalls, afterOpen }));
  await run("document.querySelector('.lc-item-row[data-item=\"it_missing\"] .lc-dir-btn').click()");
  const missingDlg = await waitDom("(function(){ var d=document.querySelector('.wb-dialog'); return d && (d.querySelector('.wb-dialog-title')||{}).textContent === '无法打开目录' ? d.textContent : ''; })()", 4000);
  check('点击缺失目录：不调用 openPath，弹友好提示说明目录不存在', !!missingDlg && missingDlg.indexOf('目录不存在') !== -1 && openPathCalls.length === 1, missingDlg);
  await run("document.querySelector('.wb-dialog-foot button').click()");
  await waitDom("document.querySelectorAll('.wb-dialog').length === 0", 3000);
  await run("document.querySelector('.lc-item-row[data-item=\"it_error\"] .lc-dir-btn').click()");
  const errDlg = await waitDom("(function(){ var d=document.querySelector('.wb-dialog'); return d ? d.textContent : ''; })()", 4000);
  check('点击检测失败目录：弹提示说明目录检测失败', !!errDlg && errDlg.indexOf('目录检测失败') !== -1 && openPathCalls.length === 1, errDlg);
  await run("document.querySelector('.wb-dialog-foot button').click()");
  await waitDom("document.querySelectorAll('.wb-dialog').length === 0", 3000);
  openPathResult = { ok: false, error: 'dir-missing' };
  await run("document.querySelector('.lc-item-row[data-item=\"it_files\"] .lc-dir-btn').click()");
  await waitMain(() => openPathCalls.length === 2, 4000);
  const failDlg = await waitDom("(function(){ var d=document.querySelector('.wb-dialog'); return d ? d.textContent : ''; })()", 4000);
  check('openPath 失败（目录缺失）给友好提示，不误切状态', !!failDlg && failDlg.indexOf('目录不存在') !== -1 && saveCalls === 0 && openPathCalls[1] === absFiles, failDlg);
  await run("document.querySelector('.wb-dialog-foot button').click()");
  await waitDom("document.querySelectorAll('.wb-dialog').length === 0", 3000);
  openPathResult = { ok: true };

  // 3. 拖拽不误触发 / 状态点切状态后目录标识保留且命中缓存
  const dragCheck = await run(`(function(){
    var btn = document.querySelector('.lc-item-row[data-item="it_files"] .lc-dir-btn');
    btn.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, clientX: 10, clientY: 10, pointerId: 7, pointerType: 'mouse' }));
    document.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, cancelable: true, clientX: 80, clientY: 10, pointerId: 7, pointerType: 'mouse' }));
    document.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true, button: 0, clientX: 80, clientY: 10, pointerId: 7, pointerType: 'mouse' }));
    return { dragging: document.querySelectorAll('.is-dragging').length };
  })()`);
  await sleep(100);
  check('在文件夹按钮上按拖不会进入阶段/交付物拖拽（无 is-dragging）', dragCheck.dragging === 0, JSON.stringify(dragCheck));
  const callsBeforeStatus = dirCalls.length;
  await run("document.querySelector('.lc-item-row[data-item=\"it_nested\"] .lc-prog').click()");
  const statusSaved = await waitMain(() => {
    const p = inst.load().data.projects.filter((x) => x.id === 'p1')[0];
    const it = p.lifecycle.items.filter((x) => x.id === 'it_nested')[0];
    return it && it.status === 'done' ? it : null;
  }, 5000);
  await waitDom("document.querySelector('.lc-item-row[data-item=\"it_nested\"] .lc-item-bar').className.indexOf('is-done') !== -1", 4000);
  await sleep(150);
  const afterStatus = await run("(function(){ var b=document.querySelector('.lc-item-row[data-item=\"it_files\"] .lc-dir-btn'); var nb=document.querySelector('.lc-item-row[data-item=\"it_nested\"] .lc-dir-btn'); var p=document.querySelector('.lc-item-row[data-item=\"it_nested\"] .lc-prog'); return { files: b.dataset.status, nested: nb.dataset.status, dot: getComputedStyle(b.querySelector('.lc-dir-dot')).display, bar: document.querySelector('.lc-item-row[data-item=\"it_nested\"] .lc-item-bar').className, prog: p.className, done: p.dataset.done }; })()");
  check('二态状态点点击后重渲染：it_nested 落盘 done、条变绿、状态点 is-done/data-done=1，目录按钮状态保留且命中缓存（不重复请求 IPC）', !!statusSaved && afterStatus.files === 'files' && afterStatus.nested === 'files' && afterStatus.dot !== 'none' && afterStatus.bar.indexOf('is-done') !== -1 && afterStatus.prog.indexOf('is-done') !== -1 && afterStatus.done === '1' && dirCalls.length === callsBeforeStatus, JSON.stringify({ calls: dirCalls.length, before: callsBeforeStatus, afterStatus }));

  // 4. focus 强制刷新（节流 ≥1s）
  await sleep(1150);
  const callsBeforeFocus = dirCalls.length;
  await run("window.dispatchEvent(new Event('focus'))");
  const focusCalled = await waitMain(() => (dirCalls.length > callsBeforeFocus ? dirCalls.length : null), 4000);
  await sleep(150);
  const afterFocus = await run("document.querySelector('.lc-item-row[data-item=\"it_files\"] .lc-dir-btn').dataset.status");
  await run("window.dispatchEvent(new Event('focus'))");
  await sleep(250);
  check('窗口 focus 强制刷新目录状态，1 秒内再次 focus 被节流', !!focusCalled && afterFocus === 'files' && dirCalls.length === focusCalled, JSON.stringify({ focusCalled, after: dirCalls.length }));

  // 5. 旧请求 token 丢弃：延迟响应不覆盖切换后的新项目
  await sleep(1150);
  delayNext = true;
  const callsBeforeDelay = dirCalls.length;
  await run("window.dispatchEvent(new Event('focus'))");
  const pendingReady = await waitMain(() => (pendingResolve ? true : null), 4000);
  const pendingSaved = pendingResolve;
  pendingResolve = null;
  await run("window.Workbench.storage.update(function(d){ d.activeProjectId = 'p2'; }, { source: 'smoke:switch' }).then(function(r){ return !!(r && r.ok); })");
  const p2Ready = await waitDom("!!document.querySelector('.lc-item-row[data-item=\"p2_it\"] .lc-dir-btn[data-status=\"files\"]')", 6000);
  if (pendingSaved) await pendingSaved();
  await sleep(250);
  const afterOld = await run("(function(){ var rows=[].slice.call(document.querySelectorAll('.lc-item-row')); var btn=document.querySelector('.lc-item-row[data-item=\"p2_it\"] .lc-dir-btn'); return { rows: rows.map(function(r){ return r.dataset.item; }), status: btn ? btn.dataset.status : '', title: btn ? btn.title : '', dots: document.querySelectorAll('.lc-dir-btn[data-status=\"files\"]').length }; })()");
  check('切项目后旧请求返回被 token 丢弃：新项目目录状态不被旧结果覆盖', !!pendingReady && !!p2Ready && afterOld.rows.join(',') === 'p2_it' && afterOld.status === 'files' && afterOld.dots === 1 && afterOld.title.indexOf(path.join(projectRoot2, 'only')) !== -1 && dirCalls.length === callsBeforeDelay + 2, JSON.stringify({ afterOld, calls: dirCalls.length, before: callsBeforeDelay }));

  // 6. bridge 缺失静默降级
  const degrade = await run(`(function(){
    var d = document.createElement('div');
    d.innerHTML = '<button class="lc-dir-btn" data-dir-path="sub" data-status="loading" title="x"><span class="lc-dir-dot"></span></button>';
    document.body.appendChild(d);
    var ctl = window.WBHomeItemFiles.attach(d, { getBridge: function(){ return null; } });
    ctl.refresh({ id: 'pX', rootPath: 'C:\\\\repo' }, { items: [{ id: 'i', path: 'sub' }] });
    var btn = d.querySelector('.lc-dir-btn');
    var res = { status: btn.dataset.status, dot: getComputedStyle(d.querySelector('.lc-dir-dot')).display, title: btn.title };
    ctl.destroy();
    d.remove();
    return res;
  })()`);
  check('wbProject.dirsHaveFiles 缺失时静默降级（无绿点、不抛错、不影响首页）', degrade.status === 'unknown' && degrade.dot === 'none' && degrade.title.indexOf('相对路径：sub') !== -1, JSON.stringify(degrade));

  // 6b. rootPath 为空：按钮进入终态，不滞留“正在检查”
  const noRoot = await run(`(function(){
    var d = document.createElement('div');
    d.innerHTML = '<button class="lc-dir-btn" data-dir-path="sub" data-status="loading" title="正在检查目录…"><span class="lc-dir-dot"></span></button>';
    document.body.appendChild(d);
    var ctl = window.WBHomeItemFiles.attach(d, {});
    ctl.refresh({ id: 'pE', rootPath: '' }, { items: [{ id: 'i', path: 'sub' }] });
    var btn = d.querySelector('.lc-dir-btn');
    var res = { status: btn.dataset.status, title: btn.title, dot: getComputedStyle(d.querySelector('.lc-dir-dot')).display, aria: btn.getAttribute('aria-disabled') };
    ctl.destroy();
    d.remove();
    return res;
  })()`);
  check('rootPath 为空时文件夹按钮置终态提示（未绑定根目录），不显示正在检查', noRoot.status === 'missing' && noRoot.title.indexOf('正在检查') === -1 && noRoot.title.indexOf('未绑定项目根目录') !== -1 && noRoot.dot === 'none' && noRoot.aria === 'true', JSON.stringify(noRoot));

  // 6c. >200 独立路径：渲染层按 ≤200 分片请求并汇总
  const callsBeforeBulk = dirCalls.length;
  await run("window.Workbench.storage.update(function(d){ d.activeProjectId = 'p3'; }, { source: 'smoke:bulk' }).then(function(r){ return !!(r && r.ok); })");
  const bulkReady = await waitDom("document.querySelectorAll('.lc-item-row').length === 205 && document.querySelectorAll('.lc-dir-btn[data-status=\"missing\"]').length === 205", 10000);
  const bulkCalls = dirCalls.slice(callsBeforeBulk);
  check('超过 200 个独立路径按 ≤200 分片请求并汇总（205 → 200 + 5，均 missing）', !!bulkReady && bulkCalls.length === 2 && bulkCalls[0].rootPath === projectRoot && bulkCalls[0].relPaths.length === 200 && bulkCalls[1].relPaths.length === 5 && bulkCalls[0].relPaths.concat(bulkCalls[1].relPaths).length === 205, JSON.stringify({ calls: bulkCalls.length, lens: bulkCalls.map((c) => c.relPaths.length), ready: !!bulkReady }));

  // 6d. 卸载首页后 focus 不再触发目录状态 IPC
  const callsBeforeUnmountFocus = dirCalls.length;
  await run("window.Workbench.kernel.open('settings')");
  const settingsMounted = await waitDom("!!document.querySelector('.set-page')", 8000);
  await run("window.dispatchEvent(new Event('focus'))");
  await sleep(350);
  check('首页卸载后 window focus 不再触发目录状态 IPC', !!settingsMounted && dirCalls.length === callsBeforeUnmountFocus, JSON.stringify({ settingsMounted, calls: dirCalls.length, before: callsBeforeUnmountFocus }));

  check('运行期间无渲染进程报错', errors.length === 0, errors.join(' | '));
  finish();
}).catch((e) => {
  check('首页目录文件冒烟脚本执行', false, e && e.stack ? e.stack : String(e));
  finish();
});

function finish() {
  console.log('\n===== 首页目录文件标识冒烟 =====');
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
