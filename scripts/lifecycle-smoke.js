'use strict';

/**
 * 首页生命线冒烟（真实 Electron，show:false）
 * ---------------------------------------------------------------
 * 验证：旧 v4 项目迁移后补齐默认交付物模板与生命周期 → 首页渲染 6 阶段 / 5 类 / 31 项 →
 * 格子三态循环落盘 → 切换当前阶段 → 当前列进度三态落盘 → 折叠类别 →
 * 添加阶段 → 重命名交付物 → 无渲染错误。
 * 全程 WB_DATA_DIR 指向临时目录，不触碰真实数据。
 * 运行：npm run smoke
 */

const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-lifecycle-smoke-'));
process.env.WB_DATA_DIR = path.join(tmpRoot, 'Workbench');

const store = require('../lib/store');
const inst = store.init({ getPath: () => process.env.WB_DATA_DIR });

// 旧数据：项目没有 lifecycle、settings 没有 deliverableTemplate，由 migrate 补齐
const legacy = {
  version: 4,
  activeProjectId: 'p1',
  savedAt: 1765200000000,
  settings: {},
  layout: { home: { panels: {} } },
  projects: [
    { id: 'p1', name: '冒烟项目', createdAt: 1765100000000, fields: [], stages: [], links: [], sections: [], tags: [] },
  ],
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
    await sleep(80);
  }
  return null;
}

function run(js) {
  return win.webContents.executeJavaScript(js, true);
}

function click(sel) {
  return run(`(function(){ var n = document.querySelector(${JSON.stringify(sel)}); if (!n) return false; n.click(); return true; })()`);
}

function text(sel) {
  return run(`(function(){ var n = document.querySelector(${JSON.stringify(sel)}); return n ? n.textContent : ''; })()`);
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
    const n = await run("document.querySelectorAll('.lc-item-row').length");
    return n === 31 ? n : 0;
  }, 12000);
  check('旧 v4 项目迁移后渲染出 31 条交付物', ready === 31, '行数 ' + ready);
  if (!ready) return finish();

  const shape = await run(`(function(){
    return {
      stages: document.querySelectorAll('.lc-stage-btn').length,
      groups: document.querySelectorAll('.lc-group-row').length,
      curTag: (document.querySelector('.lc-stage-tag') || {}).textContent || '',
      curBg: document.querySelectorAll('.lc-cellwrap.is-cur').length,
    };
  })()`);
  check('生命线 6 个阶段 / 5 个类别', shape.stages === 6 && shape.groups === 5, JSON.stringify(shape));
  check('初始当前阶段为 M0 且当前列有高亮', shape.curTag === '当前' && shape.curBg > 0, JSON.stringify(shape));

  const migrated = disk().projects[0].lifecycle;
  check(
    'migrate 补齐 project.lifecycle（6 阶段 / 5 类 / 31 项）',
    !!migrated && migrated.stages.length === 6 && migrated.groups.length === 5 && migrated.items.length === 31,
    migrated ? migrated.items.length : 'missing'
  );

  // 1. 格子三态循环：人机 · M1 初始为可选 → 不需要
  await click('.lc-cell[data-item="ti_1"][data-stage="st2"]');
  await waitFor(async () => {
    const it = disk().projects[0].lifecycle.items.find((x) => x.id === 'ti_1');
    return it && it.req.st2 === 'none';
  }, 3000);
  let it1 = disk().projects[0].lifecycle.items.find((x) => x.id === 'ti_1');
  check('点格子：可选 → 不需要 落盘', it1 && it1.req.st2 === 'none', it1 && it1.req.st2);
  await click('.lc-cell[data-item="ti_1"][data-stage="st2"]');
  await click('.lc-cell[data-item="ti_1"][data-stage="st2"]');
  await waitFor(async () => {
    const it = disk().projects[0].lifecycle.items.find((x) => x.id === 'ti_1');
    return it && it.req.st2 === 'optional';
  }, 3000);
  it1 = disk().projects[0].lifecycle.items.find((x) => x.id === 'ti_1');
  check('再点两次：不需要 → 必须 → 可选 闭环', it1 && it1.req.st2 === 'optional', it1 && it1.req.st2);

  // 2. 切换当前阶段到 M1（st2）
  await click('.lc-stage-btn[data-stage="st2"]');
  await waitFor(async () => disk().projects[0].lifecycle.currentStageId === 'st2', 3000);
  const stageNow = disk().projects[0].lifecycle.currentStageId;
  const curName = await text('.lc-stage-cell.is-cur .lc-stage-name');
  check('点阶段节点设为当前阶段（M1）', stageNow === 'st2' && curName === 'M1', stageNow + ' / ' + curName);
  const progOn = await run("!!document.querySelector('.lc-prog[data-item=\"ti_1\"][data-stage=\"st2\"]')");
  check('当前阶段必须·可选项出现进度点', progOn === true, String(progOn));

  // 3. 进度三态循环：未开始 → 进行中 → 已交付
  await click('.lc-prog[data-item="ti_1"][data-stage="st2"]');
  await waitFor(async () => {
    const it = disk().projects[0].lifecycle.items.find((x) => x.id === 'ti_1');
    return it && it.progress.st2 === 'doing';
  }, 3000);
  let it2 = disk().projects[0].lifecycle.items.find((x) => x.id === 'ti_1');
  check('点进度点：未开始 → 进行中 落盘', it2 && it2.progress.st2 === 'doing', it2 && it2.progress.st2);
  await click('.lc-prog[data-item="ti_1"][data-stage="st2"]');
  await waitFor(async () => {
    const it = disk().projects[0].lifecycle.items.find((x) => x.id === 'ti_1');
    return it && it.progress.st2 === 'done';
  }, 3000);
  it2 = disk().projects[0].lifecycle.items.find((x) => x.id === 'ti_1');
  check('再点：进行中 → 已交付 落盘', it2 && it2.progress.st2 === 'done', it2 && it2.progress.st2);

  // 4. 折叠 / 展开类别
  const rowsBefore = await run("document.querySelectorAll('.lc-item-row').length");
  await click('.lc-group-toggle[data-group="tg_a"]');
  await sleep(150);
  const rowsCollapsed = await run("document.querySelectorAll('.lc-item-row').length");
  check('折叠类别 A 隐藏其 9 条交付物', rowsBefore === 31 && rowsCollapsed === 22, rowsBefore + ' → ' + rowsCollapsed);
  await click('.lc-group-toggle[data-group="tg_a"]');
  await sleep(150);
  const rowsBack = await run("document.querySelectorAll('.lc-item-row').length");
  check('再次点击展开恢复 31 条', rowsBack === 31, rowsBack);

  // 5. 添加阶段（弹窗）
  await click('[data-act="stage-add"]');
  await sleep(200);
  const hasDlg = await run("!!document.querySelector('.wb-dialog .lc-input')");
  check('添加阶段弹窗打开', hasDlg === true, String(hasDlg));
  await run(`(function(){
    var inp = document.querySelector('.wb-dialog .lc-input');
    inp.value = 'PVT';
    var btn = document.querySelector('.wb-dialog-foot .btn-primary');
    if (btn) btn.click();
  })()`);
  await waitFor(async () => disk().projects[0].lifecycle.stages.length === 7, 3000);
  const st7 = disk().projects[0].lifecycle.stages[6];
  const cols = await run("getComputedStyle(document.querySelector('.lc-matrix')).getPropertyValue('--lc-cols').trim()");
  check('添加阶段 PVT 落盘并扩展矩阵列', !!st7 && st7.name === 'PVT' && cols === '7', (st7 && st7.name) + ' / cols=' + cols);

  // 6. 重命名交付物（弹窗）
  await click('.lc-item-name[data-item="ti_1"]');
  await sleep(200);
  await run(`(function(){
    var inp = document.querySelector('.wb-dialog .lc-input');
    if (!inp) return;
    inp.value = '人机工程';
    var btn = document.querySelector('.wb-dialog-foot .btn-primary');
    if (btn) btn.click();
  })()`);
  await waitFor(async () => {
    const it = disk().projects[0].lifecycle.items.find((x) => x.id === 'ti_1');
    return it && it.name === '人机工程';
  }, 3000);
  const renamed = disk().projects[0].lifecycle.items.find((x) => x.id === 'ti_1');
  const domName = await text('.lc-item-name[data-item="ti_1"]');
  check('编辑交付物改名落盘并刷新界面', renamed && renamed.name === '人机工程' && domName === '人机工程', (renamed && renamed.name) + ' / ' + domName);

  // 7. 磁盘数据仍能通过结构校验
  const err = store.validateShape(disk());
  check('操作后数据仍通过 validateShape', err === null, String(err));
  check('无渲染进程报错', errors.length === 0, errors.join(' | '));

  finish();
}).catch((e) => {
  check('冒烟脚本执行', false, e && e.stack);
  finish();
});

function finish() {
  console.log('\n===== 首页生命线冒烟 =====');
  results.forEach((r) => console.log((r.ok ? '  ok  ' : '  FAIL ') + r.name + (r.detail ? '  [' + r.detail + ']' : '')));
  if (errors.length) console.log('renderer errors: ' + errors.join(' | '));
  console.log(failed ? failed + ' 项失败 / ' + results.length : '全部通过：' + results.length + ' 项');
  try {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  } catch (_) {}
  app.exit(failed ? 1 : 0);
}
