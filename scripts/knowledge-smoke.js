'use strict';

/**
 * 知识库页面 · Electron 冒烟（真实窗口，show:false，临时数据与临时仓库）
 * ---------------------------------------------------------------
 * 验证：左侧「知识库」入口、首次选择文件夹/登记仓库、自动同步生成笔记、添加参考关系后双向写入、
 *       打开项目笔记/知识库调用 obsidian://open?path=、首页「在 Obsidian 打开」按钮、参考管理弹窗。
 * IPC 用真实 knowledge-manager + 临时 obsidian.json / 假 shell，不弹原生框、不启动 Obsidian。
 * 运行：node scripts/knowledge-smoke.js
 */
require('./smoke-stdio');
if (!process.versions.electron || process.env.ELECTRON_RUN_AS_NODE) {
  const { spawn } = require('node:child_process');
  const pathMod = require('node:path');
  const electron = require('electron');
  const env = Object.assign({}, process.env);
  delete env.ELECTRON_RUN_AS_NODE;
  const child = spawn(electron, [pathMod.join(__dirname, 'knowledge-smoke.js')], { stdio: 'inherit', env: env });
  child.on('exit', (code) => process.exit(code === null ? 1 : code));
  return;
}

const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-knowledge-smoke-'));
process.env.WB_DATA_DIR = path.join(tmpRoot, 'data');
const store = require('../lib/store');
const inst = store.init({ getPath: () => process.env.WB_DATA_DIR });
const LM = require('../src/modules/home/lifecycle-model');
const treePreset = require('../lib/tree-preset');
const { createKnowledgeManager } = require('../lib/knowledge-manager');
app.on('window-all-closed', () => {});

const seed = store.defaultData();
const tpl = seed.settings.template16949;
function mk(id, name, customer, status) {
  return {
    id: id, name: name, customer: customer, status: status, refs: [], createdAt: 1765100000000,
    fields: [], stages: [], links: [], rootPath: '', tags: [], sections: [], orphanIndexes: [],
    lifecycle: LM.buildLifecycle(tpl, LM.todayStr()),
  };
}
seed.projects = [mk('p1', '前保险杠项目', '北汽', 'doing'), mk('p2', '门板项目', '零跑', 'done')];
seed.activeProjectId = 'p1';
inst.save(seed);

const vaultDir = path.join(tmpRoot, '知识库 A');
const appDataDir = path.join(tmpRoot, 'appdata');
fs.mkdirSync(path.join(appDataDir, 'Obsidian'), { recursive: true });
fs.writeFileSync(path.join(appDataDir, 'Obsidian', 'obsidian.json'), JSON.stringify({ vaults: {} }), 'utf8');

let win = null;
const errors = [];
const opened = [];
const results = [];
let failed = 0;
function check(name, ok, detail) {
  results.push({ name: name, ok: !!ok });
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
let run = null;
function click(sel) {
  return run(`(function(){ var n=document.querySelector(${JSON.stringify(sel)}); if(!n||n.disabled) return false; n.click(); return true; })()`);
}
function setVal(sel, value) {
  return run(`(function(){ var n=document.querySelector(${JSON.stringify(sel)}); if(!n) return false; n.value=${JSON.stringify(value)}; n.dispatchEvent(new Event('input',{bubbles:true})); n.dispatchEvent(new Event('change',{bubbles:true})); return true; })()`);
}
function disk() {
  return JSON.parse(fs.readFileSync(inst.file, 'utf8'));
}
function dlgTitle() {
  return run("(function(){ var n=document.querySelector('.wb-dialog-title'); return n ? n.textContent : ''; })()");
}
function dlgClick(label) {
  return run("(function(){ var bs=[].slice.call(document.querySelectorAll('.wb-dialog-foot button')); var b=bs.filter(function(x){ return x.textContent.trim()===" + JSON.stringify(label) + "; })[0]; if(!b) return false; b.click(); return true; })()");
}

ipcMain.handle('store:load', () => inst.load());
ipcMain.handle('store:save', (_e, payload) => inst.save(payload));
ipcMain.handle('wb-tree:default-seed', () => ({ ok: true, seed: treePreset.defaultTreeSeed() }));
ipcMain.handle('wb-tree:pick-folder', () => ({ canceled: true }));
ipcMain.handle('wb-settings:export', () => ({ canceled: true }));
ipcMain.handle('wb-settings:import', () => ({ canceled: true }));
ipcMain.handle('wb-project:dirs-have-files', () => ({}));
ipcMain.handle('wb-project:open-path', async () => ({ ok: true }));
ipcMain.handle('wb-knowledge:get-open-target', () => null);

let knowledgeMgr = null;

app.whenReady().then(async () => {
  win = new BrowserWindow({
    width: 1440,
    height: 900,
    show: false,
    webPreferences: { preload: path.join(__dirname, '..', 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: false, additionalArguments: ['--wb-knowledge'] },
  });
  win.webContents.on('console-message', (_e, level, message) => {
    if (message && message.indexOf('Electron Security Warning') !== -1) return;
    if (level >= 2) errors.push(message);
  });
  knowledgeMgr = createKnowledgeManager({
    ipcMain: ipcMain,
    dialog: { showOpenDialog: async () => ({ canceled: false, filePaths: [vaultDir] }) },
    shell: { openExternal: async (uri) => { opened.push(uri); } },
    getMainWindow: () => win,
    dataDir: process.env.WB_DATA_DIR,
    configPath: path.join(process.env.WB_DATA_DIR, 'knowledge-prefs.json'),
    env: { APPDATA: appDataDir, LOCALAPPDATA: path.join(tmpRoot, 'local'), ProgramFiles: path.join(tmpRoot, 'pf') },
    runningProbe: () => '',
  });
  knowledgeMgr.registerIpc();
  await win.loadFile(path.join(__dirname, '..', 'src', 'index.html'));
  run = (js) => win.webContents.executeJavaScript(js, true);
  const ready = await waitFor(async () => (await run("!!document.querySelector('.lc-nav')")) === true, 15000);
  check('工作台启动并进入首页', !!ready);
  if (!ready) return finish();

  // 1. 入口与初始设置页
  const navBtn = await run("(function(){ var b=document.querySelector('#nav button[data-id=\"knowledge\"]'); return b ? b.textContent.trim() : ''; })()");
  check('左侧导航出现「知识库」入口', navBtn === '知识库', navBtn);
  await click('#nav button[data-id="knowledge"]');
  const setup = await waitFor(async () => (await run("(function(){ var t=document.querySelector('.kn-setup-title'); return t ? t.textContent : ''; })()")) === '先设置知识库文件夹', 5000);
  check('未设置仓库时显示引导与选择按钮', !!setup, await run("document.querySelector('.mod-knowledge').textContent.slice(0,120)"));

  // 2. 选择知识库文件夹 -> 保存 -> 自动同步
  await click('.mod-knowledge [data-act="choose-vault"]');
  const synced = await waitFor(async () => {
    const p = path.join(vaultDir, '主页.md');
    const rows = await run("document.querySelectorAll('.kn-proj').length");
    const saved = knowledgeMgr.getConfig();
    return fs.existsSync(p) && rows === 2 && saved && saved.vaultPath ? true : false;
  }, 10000);
  const overview = path.join(vaultDir, '项目', '前保险杠项目', '前保险杠项目-总览.md');
  const refA = path.join(vaultDir, '项目', '前保险杠项目', '前保险杠项目-参考资料.md');
  check('选择文件夹后自动登记仓库并完成首次同步（笔记落盘）', !!synced && fs.existsSync(overview) && fs.readFileSync(overview, 'utf8').includes('workbench://project/p1'), JSON.stringify({ synced: !!synced, config: knowledgeMgr.getConfig() }));
  const badges = await run("[].slice.call(document.querySelectorAll('.kn-badge')).map(function(n){return n.textContent;}).join('|')");
  check('状态卡显示仓库已登记，页面列出两个项目', badges.indexOf('仓库已登记') !== -1 && (await run("document.querySelectorAll('.kn-proj').length")) === 2, badges);

  // 3. 添加参考关系 -> 落盘 + 自动同步双向链接
  await click('.mod-knowledge [data-act="add-ref"]');
  const dlg = await waitFor(async () => (await dlgTitle()) === '添加参考关系', 3000);
  const sel = await run("!!document.querySelector('.wb-dialog select.lc-select')");
  await setVal('.wb-dialog .lc-select', 'p1');
  await setVal('.wb-dialog .fd-input', '前保卡扣结构');
  await run("(function(){ var ins=document.querySelectorAll('.wb-dialog input.fd-input'); if(ins.length>1){ ins[1].value='沿用了卡扣布置'; } return true; })()");
  await dlgClick('添加');
  const refSaved = await waitFor(async () => {
    const d = disk();
    const p1 = d.projects.filter((p) => p.id === 'p1')[0];
    return p1 && p1.refs && p1.refs.length === 1 && p1.refs[0].targetId === 'p2' && p1.refs[0].part === '前保卡扣结构' ? p1.refs[0] : null;
  }, 5000);
  check('添加参考关系弹窗保存并落盘（项目 + 零件/结构 + 说明）', !!dlg && !!sel && !!refSaved && refSaved.note === '沿用了卡扣布置', JSON.stringify({ dlg: !!dlg, sel: sel, ref: refSaved }));
  const refsSynced = await waitFor(async () => {
    const a = fs.readFileSync(refA, 'utf8');
    const bPath = path.join(vaultDir, '项目', '门板项目', '门板项目-参考资料.md');
    const b = fs.existsSync(bPath) ? fs.readFileSync(bPath, 'utf8') : '';
    return a.includes('门板项目') && a.includes('前保卡扣结构') && b.includes('前保险杠项目') && b.includes('沿用了卡扣布置');
  }, 6000);
  const refRows = await run("document.querySelectorAll('.kn-ref-row').length");
  check('参考关系自动同步到知识库：参考方链接被参考方，被参考方出现反向记录', !!refsSynced && refRows >= 1, JSON.stringify({ sync: !!refsSynced, rows: refRows }));

  // 4. 打开项目笔记 / 打开知识库
  const beforeOpen = opened.length;
  await click('.mod-knowledge [data-act="open-note"][data-id="p1"]');
  const openedProject = await waitFor(async () => opened.length > beforeOpen, 5000);
  await click('.mod-knowledge [data-act="open-vault"]');
  const openedHome = await waitFor(async () => opened.some((u) => decodeURIComponent(u).indexOf('主页.md') !== -1), 5000);
  check('打开项目笔记与知识库均调用 obsidian://open?path= 指向对应笔记', !!openedProject && !!openedHome && opened[0].indexOf('obsidian://open?path=') === 0 && decodeURIComponent(opened[0]).indexOf('前保险杠项目-总览.md') !== -1, JSON.stringify(opened));

  // 5. 首页「在 Obsidian 打开」按钮 + 项目下拉参考管理入口
  await click('#nav button[data-id="home"]');
  const homeBtn = await waitFor(async () => (await run("!!document.querySelector('#home-open-obsidian')")) === true, 5000);
  const beforeHomeOpen = opened.length;
  await click('#home-open-obsidian');
  const homeOpened = await waitFor(async () => opened.length > beforeHomeOpen && opened[opened.length - 1].indexOf(encodeURIComponent('前保险杠项目-总览.md')) !== -1, 6000);
  check('首页「在 Obsidian 打开」按钮同步并打开当前项目笔记', !!homeBtn && !!homeOpened, JSON.stringify(opened.slice(-2)));
  const dialogApi = await run("(function(){ if(!window.WBKnowledgeDialogs||typeof window.WBKnowledgeDialogs.openRefsForProject!=='function') return ''; window.WBKnowledgeDialogs.openRefsForProject('p1'); return 'ok'; })()");
  const manageShown = await waitFor(async () => (await dlgTitle()) === '参考项目', 3000);
  const manageText = await run("(document.querySelector('.wb-dialog')||{}).textContent||''");
  check('「参考项目」管理弹窗可打开并显示参考关系', dialogApi === 'ok' && !!manageShown && manageText.indexOf('前保卡扣结构') !== -1, manageText.slice(0, 120));

  check('无渲染进程报错', errors.length === 0, errors.join(' | '));
  finish();
}).catch((e) => {
  check('知识库冒烟脚本执行', false, e && e.stack ? e.stack : String(e));
  finish();
});

function finish() {
  console.log('\n===== 知识库冒烟 =====');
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
