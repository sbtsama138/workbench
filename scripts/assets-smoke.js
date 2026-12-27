'use strict';

/**
 * 项目文件与版本 · Electron 冒烟（真实窗口 show:false + 临时目录）
 * ---------------------------------------------------------------
 * 走真实 wb-assets IPC（lib/asset-manager + asset-store）与项目页右下角「文件与版本」面板：
 * 入口按钮 → 自动扫描列表 → 关键词搜索 → 改动静默标脏 → 升版（备注）→ 加关联（基于 / 交付给）
 * → 目标升版后落后提示与改到最新 → 关系图 → 取回旧版（先自动保存当前改动）。
 * 不触碰真实数据目录；不打开系统原生对话框。
 * 运行：node scripts/assets-smoke.js
 */
require('./smoke-stdio');
if (require('./smoke-stdio').relaunch(__filename)) return;

const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-assets-smoke-'));
process.env.WB_DATA_DIR = path.join(tmpRoot, 'data');
const store = require('../lib/store');
const inst = store.init({ getPath: () => process.env.WB_DATA_DIR });
const LM = require('../src/modules/home/lifecycle-model');
const treePreset = require('../lib/tree-preset');
const { createAssetManager } = require('../lib/asset-manager');
app.on('window-all-closed', () => {});

const projDir = path.join(tmpRoot, '前保项目');
function put(rel, text) {
  const abs = path.join(projDir, rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, text, 'utf8');
  return abs;
}
const reqPath = put('01_说明/前保技术要求.txt', '前保 技术要求 分型面 加强筋 第一版');
const reportPath = put('04_Mould/DFM/前保分型面DFM.txt', '分型面 DFM 结论 第一版');
put('02_3D/门板间隙检查.txt', '门板 间隙 检查 报告');

const seed = store.defaultData();
const now = Date.now();
const tpl = seed.settings.template16949;
seed.projects = [
  {
    id: 'p1',
    name: '前保项目',
    customer: '北汽',
    status: 'doing',
    refs: [],
    createdAt: now,
    fields: [],
    stages: [],
    links: [],
    rootPath: projDir,
    tags: [],
    sections: [],
    orphanIndexes: [],
    lifecycle: LM.buildLifecycle(tpl, LM.todayStr()),
  },
];
seed.activeProjectId = 'p1';
inst.save(seed);

let win = null;
let run = null;
const errors = [];
let failed = 0;
let total = 0;
function check(name, ok, detail) {
  total++;
  if (!ok) failed++;
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok || detail === undefined ? '' : '  · ' + detail));
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, ms) {
  const deadline = Date.now() + (ms || 8000);
  while (Date.now() < deadline) {
    try {
      const v = await fn();
      if (v) return v;
    } catch (_) {}
    await sleep(80);
  }
  return null;
}
function click(sel) {
  return run(`(function(){ var n=document.querySelector(${JSON.stringify(sel)}); if(!n||n.disabled) return false; n.click(); return true; })()`);
}
function setInput(sel, value) {
  return run(`(function(){ var n=document.querySelector(${JSON.stringify(sel)}); if(!n) return false; n.value=${JSON.stringify(value)}; n.dispatchEvent(new Event('input',{bubbles:true})); n.dispatchEvent(new Event('change',{bubbles:true})); return true; })()`);
}
function clickRowByText(text) {
  return run(`(function(){ var rows=[].slice.call(document.querySelectorAll('.assets-row')); var r=rows.filter(function(x){ return x.textContent.indexOf(${JSON.stringify(text)}) !== -1; })[0]; if(!r) return false; r.click(); return true; })()`);
}
function dialogTitle() {
  return run("(function(){ var ns=document.querySelectorAll('.wb-dialog-title'); return ns.length ? ns[ns.length-1].textContent : ''; })()");
}
function stateFile() {
  return JSON.parse(fs.readFileSync(path.join(process.env.WB_DATA_DIR, 'assets', 'state.json'), 'utf8'));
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
  ipcMain.handle('store:load', () => inst.load());
  ipcMain.handle('store:save', (_e, payload) => inst.save(payload));
  ipcMain.handle('wb-tree:default-seed', () => ({ ok: true, seed: treePreset.defaultTreeSeed() }));
  ipcMain.handle('wb-tree:pick-folder', () => ({ canceled: true }));
  ipcMain.handle('wb-settings:export', () => ({ canceled: true }));
  ipcMain.handle('wb-settings:import', () => ({ canceled: true }));
  ipcMain.handle('wb-project:dirs-have-files', () => ({}));
  ipcMain.handle('wb-project:open-path', async () => ({ ok: true }));
  ipcMain.handle('wb-project:path-info', async (_e, p) => {
    try {
      const st = fs.lstatSync(p);
      return { exists: true, isDirectory: st.isDirectory() };
    } catch (_) {
      return { exists: false, isDirectory: false };
    }
  });
  ipcMain.handle('wb-project:read-project-index', () => ({ ok: true, sections: [] }));
  ipcMain.handle('wb-project:write-project-index', () => ({ ok: true }));
  createAssetManager({
    ipcMain,
    dataDir: process.env.WB_DATA_DIR,
    shell: { showItemInFolder: () => {} },
    getMainWindow: () => win,
  });
  await win.loadFile(path.join(__dirname, '..', 'src', 'index.html'));
  run = (js) => win.webContents.executeJavaScript(js, true);
  const ready = await waitFor(async () => (await run("!!document.querySelector('.lc-nav')")) === true, 15000);
  check('工作台启动并进入首页', !!ready);
  if (!ready) return finish();

  await run("window.Workbench.kernel.open('project')");
  const dock = await waitFor(async () => run(`(function(){ var bs=[].slice.call(document.querySelectorAll('.proj-dock-btn')); return bs.length ? { ids: bs.map(function(b){return b.dataset.dock;}), label: (bs.filter(function(b){return b.dataset.dock==='assets';})[0]||{}).getAttribute ? bs.filter(function(b){return b.dataset.dock==='assets';})[0].getAttribute('aria-label') : '' } : null; })()`), 8000);
  check('项目页右下角出现「文件与版本」按钮', !!dock && dock.ids.indexOf('assets') !== -1 && dock.label === '文件与版本', JSON.stringify(dock));

  await run("(function(){ var n=document.querySelector('.proj-dock-btn[data-dock=\"assets\"]'); if(!n) return false; var o={bubbles:true,cancelable:true,button:0,pointerType:'mouse',pointerId:1}; n.dispatchEvent(new PointerEvent('pointerdown', o)); n.dispatchEvent(new PointerEvent('pointerup', o)); return true; })()");
  const opened = await waitFor(async () => (await dialogTitle()) === '文件与版本', 5000);
  const listed = await waitFor(async () => (await run("document.querySelectorAll('.assets-row').length")) === 3, 8000);
  const sum = await run("(document.querySelector('.assets-sum')||{}).textContent || ''");
  check('面板打开后自动扫描建档并列出 3 个文件', !!opened && !!listed && sum.indexOf('共 3 个文件') !== -1, JSON.stringify({ opened, listed, sum }));
  const firstRow = await run("(function(){ var r=document.querySelector('.assets-row'); return r ? r.textContent.replace(/\\s+/g,' ').trim() : ''; })()");
  check('文件行显示 v1 徽标', firstRow.indexOf('v1') !== -1, firstRow);

  // 关键词搜索：备注/正文/文件名与正文都参与
  await setInput('.assets-q', '间隙');
  const searched = await waitFor(async () => (await run("document.querySelectorAll('.assets-row').length")) === 1, 3000);
  const hitName = await run("(function(){ var r=document.querySelector('.assets-row'); return r ? r.textContent : ''; })()");
  check('关键词搜索按文件名/正文命中（搜「间隙」只剩 1 个文件）', !!searched && hitName.indexOf('门板间隙检查') !== -1, hitName);
  await setInput('.assets-q', '');
  await waitFor(async () => (await run("document.querySelectorAll('.assets-row').length")) === 3, 3000);

  // 改动静默标脏 → 写备注 → 升版
  fs.appendFileSync(reqPath, ' 第二次修改', 'utf8');
  await click('[data-act="rescan"]');
  await waitFor(async () => (await run("(function(){ var r=[].slice.call(document.querySelectorAll('.assets-row')).filter(function(x){return x.textContent.indexOf('前保技术要求')!==-1;})[0]; return !!(r && r.textContent.indexOf('有改动')!==-1); })()")) === true, 6000);
  await clickRowByText('前保技术要求');
  const dirtyWarn = await waitFor(async () => (await run("!!document.querySelector('.assets-detail .assets-warn')")) === true, 2000);
  await setInput('.assets-note', '发常源前终版');
  await click('.assets-detail [data-act="bump"]');
  const bumped = await waitFor(async () => (await run("(function(){ var t=document.querySelector('.assets-detail .assets-v.is-big'); var vers=document.querySelectorAll('.assets-detail .assets-ver').length; return t && t.textContent.trim()==='v2' && vers===2; })()")) === true, 6000);
  const verText = await run("(function(){ var d=document.querySelector('.assets-detail'); return d ? d.textContent : ''; })()");
  check('改过的文件标脏提示，写备注点「升版」后变成 v2 并留备注', !!dirtyWarn && !!bumped && verText.indexOf('发常源前终版') !== -1, verText.slice(0, 200));
  const st1 = stateFile();
  const reqId = Object.keys(st1.assets).find((id) => st1.assets[id].name === '前保技术要求.txt');
  check('升版落盘：档案库记录 v2 且磁盘原文件保持已修改内容', !!reqId && st1.assets[reqId].versions.length === 2 && fs.readFileSync(reqPath, 'utf8').indexOf('第二次修改') !== -1);

  // 选 DFM 报告加关联：基于（钉当前版）+ 交付给常源
  await clickRowByText('前保分型面DFM');
  await waitFor(async () => (await run("(function(){ var t=document.querySelector('.assets-detail .assets-dtitle'); return t && t.textContent.indexOf('前保分型面DFM')!==-1; })()")) === true, 3000);
  await click('.assets-detail [data-act="add-open"]');
  await waitFor(async () => (await run("!!document.querySelector('[data-addform]')")) === true, 2000);
  const otherOption = await run("(function(){ var s=document.querySelector('[data-add=\"to\"]'); if(!s) return ''; return s.options.length > 1 ? s.options[1].value : ''; })()");
  check('添加关联表单列出可选目标文件', !!otherOption);
  await setInput('[data-add="to"]', otherOption);
  await setInput('[data-add="note"]', '分型面依据');
  await click('[data-act="add-submit"]');
  const refAdded = await waitFor(async () => {
    const refs = stateFile().refs || [];
    return refs.length === 1 && refs[0].type === 'based' && refs[0].mode === 'pin' && refs[0].toVersion === 2;
  }, 5000);
  const outRow = await waitFor(async () => (await run("(function(){ var d=document.querySelector('.assets-detail .assets-refs'); return d && d.textContent.indexOf('分型面依据')!==-1 ? d.textContent : ''; })()")), 3000);
  check('添加「基于」关联：钉在当前版 v2，详情里出现依据与备注', !!refAdded && !!outRow, JSON.stringify(outRow));

  await click('[data-act="add-open"]');
  await waitFor(async () => (await run("!!document.querySelector('[data-addform]')")) === true, 2000);
  await setInput('[data-add="type"]', 'deliver');
  const toggled = await run("(function(){ var f=document.querySelector('[data-addform]'); if(!f) return null; var a=f.querySelector('[data-target=\"asset\"]'), d=f.querySelector('[data-target=\"deliver\"]'), m=f.querySelector('[data-add=\"mode\"]'); return !!(a.hidden && !d.hidden && m.hidden); })()");
  await setInput('[data-add="label"]', '常源');
  await click('[data-act="add-submit"]');
  const deliverAdded = await waitFor(async () => {
    const refs = stateFile().refs || [];
    return refs.length === 2 && refs.some((r) => r.type === 'deliver' && r.targetLabel === '常源');
  }, 5000);
  check('切换「交付给」后隐藏目标文件与版本选项，按对象名添加交付关联', !!toggled && !!deliverAdded, JSON.stringify({ toggled, deliverAdded }));

  // 目标文件升到 v2 → 报告上的「基于」显示落后 1 版，改到最新后消失
  fs.appendFileSync(reqPath, ' 第三版', 'utf8');
  await click('[data-act="rescan"]');
  await waitFor(async () => (await run("(function(){ var r=[].slice.call(document.querySelectorAll('.assets-row')).filter(function(x){return x.textContent.indexOf('前保技术要求')!==-1;})[0]; return !!(r && r.textContent.indexOf('有改动')!==-1); })()")) === true, 6000);
  await clickRowByText('前保技术要求');
  await waitFor(async () => (await run("(function(){ var t=document.querySelector('.assets-detail .assets-dtitle'); return t && t.textContent.indexOf('前保技术要求')!==-1; })()")) === true, 3000);
  await click('.assets-detail [data-act="bump"]');
  await waitFor(async () => (await run("(function(){ var t=document.querySelector('.assets-detail .assets-v.is-big'); return t && t.textContent.trim()==='v3'; })()")) === true, 6000);
  await clickRowByText('前保分型面DFM');
  const lagShown = await waitFor(async () => (await run("(function(){ var d=document.querySelector('.assets-detail'); return d && d.textContent.indexOf('落后 1 版')!==-1; })()")) === true, 4000);
  await click('.assets-detail [data-act="catchup"]');
  const caughtUp = await waitFor(async () => {
    const ref = (stateFile().refs || []).find((r) => r.type === 'based');
    const gone = (await run("(function(){ var d=document.querySelector('.assets-detail'); return d && d.textContent.indexOf('落后 1 版') === -1; })()")) === true;
    return ref && ref.toVersion === 3 && gone;
  }, 5000);
  check('目标升版后提示「落后 1 版」，点「改到最新」后归零', !!lagShown && !!caughtUp);

  // 关系图
  await click('.assets-detail [data-act="graph"]');
  const graph = await waitFor(async () => {
    const n = await run("document.querySelectorAll('.assets-g-svg .assets-g-node').length");
    return n >= 2 ? n : 0;
  }, 3000);
  check('关系图画出中心文件与相连节点', !!graph, '节点数 ' + graph);
  await click('[data-act="back"]');
  await waitFor(async () => (await run("!!document.querySelector('.assets-detail .assets-vers')")) === true, 2000);

  // 取回旧版：用已有多版的「前保技术要求」；磁盘上先有一次未升版手改，取回时应先自动存一版再写回旧内容
  await clickRowByText('前保技术要求');
  await waitFor(async () => (await run("(function(){ var t=document.querySelector('.assets-detail .assets-dtitle'); return t && t.textContent.indexOf('前保技术要求')!==-1; })()")) === true, 3000);
  fs.appendFileSync(reqPath, ' 取回前未升版的手改');
  await click('[data-act="rescan"]');
  await waitFor(async () => (await run("(function(){ var d=document.querySelector('.assets-detail'); return !!(d && d.textContent.indexOf('磁盘上的文件已改动') !== -1); })()")) === true, 6000);
  const oldReq = fs.readFileSync(reqPath, 'utf8');
  const restoreButtons = await run("document.querySelectorAll('.assets-detail [data-act=\"restore\"]').length");
  await click('.assets-detail [data-act="restore"]');
  const confirmOpen = await waitFor(async () => (await dialogTitle()) === '取回旧版', 3000);
  await run("(function(){ var ds=document.querySelectorAll('.wb-dialog'); var d=ds[ds.length-1]; if(!d) return false; var bs=[].slice.call(d.querySelectorAll('button')); var b=bs.filter(function(x){return x.textContent.trim()==='取回';})[0]; if(!b) return false; b.click(); return true; })()");
  const restored = await waitFor(async () => {
    const st = stateFile();
    const req = Object.values(st.assets).find((a) => a.name === '前保技术要求.txt');
    const saved = req && req.versions.find((v) => v.note.indexOf('取回 v2 前自动保存') !== -1);
    return req && saved && req.versions.length === 4 && fs.readFileSync(reqPath, 'utf8').indexOf('第二次修改') !== -1 && fs.readFileSync(reqPath, 'utf8').indexOf('未升版的手改') === -1 && req.dirty === true;
  }, 6000);
  const statusText = await run("(document.querySelector('.assets-status')||{}).textContent || ''");
  check('取回旧版前弹页内确认：未升版手改先自动存为 v4，再把 v2 写回原文件并标成待升版', restoreButtons === 2 && !!confirmOpen && !!restored && oldReq !== fs.readFileSync(reqPath, 'utf8') && statusText.indexOf('已取回 v2') !== -1, JSON.stringify({ restoreButtons, confirmOpen: !!confirmOpen, restored: !!restored, statusText }));

  check('无渲染进程报错', errors.length === 0, errors.join(' | '));
  finish();
}).catch((e) => {
  check('文件与版本冒烟脚本执行', false, e && e.stack ? e.stack : String(e));
  finish();
});

function finish() {
  console.log('\n===== 文件与版本冒烟 =====');
  const passed = total - failed;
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
