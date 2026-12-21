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

  // 5.5 项目管理：顶部项目下拉重做 + 右侧参考项目窄轨/抽屉
  await click('#nav button[data-id="project"]');
  const railReady = await waitFor(async () => {
    const r = await run("(function(){ var r=document.querySelector('.proj-ref-rail'), d=document.querySelector('.proj-ref-drawer'), dock=document.querySelector('.proj-dock'); if(!r||!d||!dock) return null; var rr=r.getBoundingClientRect(), dr=dock.getBoundingClientRect(); return { out:r.querySelector('[data-ref-count=\"out\"]').textContent, inn:r.querySelector('[data-ref-count=\"in\"]').textContent, gap:Math.round(dr.top-rr.bottom), align:Math.round(rr.right-dr.right), hidden:d.hidden }; })()");
    return r && r.out === '1' && r.inn === '0' ? r : null;
  }, 6000);
  check('参考项目窄轨：紧贴右下工具栏正上方（间距 16px、右缘对齐），显示 参考 1 / 被参考 0，抽屉初始收起',
    !!railReady && railReady.gap === 16 && railReady.align === 0 && railReady.hidden === true, JSON.stringify(railReady));
  await run("(function(){var b=document.querySelector('.proj-bar-btn'); var o={bubbles:true,cancelable:true,button:0}; b.dispatchEvent(new MouseEvent('mousedown',o)); b.dispatchEvent(new MouseEvent('mouseup',o)); return true;})()");
  const barMenu = await waitFor(async () => {
    const m = await run("(function(){ var menu=document.querySelector('.wb-menu'); if(!menu) return null; var items=[].slice.call(menu.querySelectorAll('.wb-menu-item')).map(function(b){ var l=b.querySelector('.wb-menu-label'); return { text:(l||b).textContent.trim(), left:l?Math.round(l.getBoundingClientRect().left):0, check:!!b.querySelector('.wb-menu-check-ico') }; }); return items.length ? { checkable:menu.classList.contains('wb-menu-checkable'), items:items } : null; })()");
    return m ? m : null;
  }, 4000);
  const barItems = barMenu ? barMenu.items : [];
  const barAligned = barItems.length > 1 && barItems.every((it) => it.left === barItems[0].left);
  check('顶部项目下拉：固定勾选列对齐，只留项目列表（当前项打勾）+ 新建项目 + 删除当前项目，无项目信息/参考项目',
    !!barMenu && barMenu.checkable === true && barAligned && barItems.map((x) => x.text).join('|') === '前保险杠项目|门板项目|＋ 新建项目…|删除当前项目…' &&
    barItems[0].check === true && barItems[1].check === false && barItems.every((x) => x.text.indexOf('项目信息') === -1 && x.text.indexOf('参考项目') === -1), JSON.stringify(barMenu));
  await run("window.WBOverlay.ui.closeMenus()");
  await click('.proj-ref-rail-btn');
  const drawerOpen = await waitFor(async () => {
    const info = await run("(function(){ var d=document.querySelector('.proj-ref-drawer'), r=document.querySelector('.proj-ref-rail'), dock=document.querySelector('.proj-dock'); if(!d||d.hidden) return null; var dr=d.getBoundingClientRect(), rr=r.getBoundingClientRect(), dk=dock.getBoundingClientRect(); return { text:d.textContent.replace(/\\s+/g,' ').trim(), rightAdj:Math.abs(dr.right-rr.left)<=1, bottomAdj:Math.abs(dr.bottom-rr.bottom)<=1, noDock:dr.bottom<=dk.top+1 }; })()");
    return info && info.text.indexOf('门板项目') !== -1 ? info : null;
  }, 3000);
  check('参考抽屉：从窄轨左侧滑出、底边与窄轨平齐、不盖住右下工具栏，显示参考项目与零件/说明',
    !!drawerOpen && drawerOpen.rightAdj && drawerOpen.bottomAdj && drawerOpen.noDock && drawerOpen.text.indexOf('前保卡扣结构') !== -1 && drawerOpen.text.indexOf('沿用了卡扣布置') !== -1 && drawerOpen.text.indexOf('暂无项目参考本项目') !== -1, JSON.stringify(drawerOpen));
  await run("(function(){ var b=document.querySelector('.proj-ref-drawer [data-ref-act=\"jump\"]'); if(!b) return false; b.click(); return true; })()");
  const jumpedToP2 = await waitFor(async () => {
    const d = disk();
    const counts = await run("(function(){ return { active:!!document.querySelector('.proj-bar-name') && document.querySelector('.proj-bar-name').textContent, out:document.querySelector('.proj-ref-rail [data-ref-count=\"out\"]').textContent, inn:document.querySelector('.proj-ref-rail [data-ref-count=\"in\"]').textContent }; })()");
    return d.activeProjectId === 'p2' && counts.active === '门板项目' && counts.out === '0' && counts.inn === '1' ? counts : null;
  }, 5000);
  check('点参考项目行跳转到目标项目，窄轨计数随当前项目刷新为 参考 0 / 被参考 1', !!jumpedToP2, JSON.stringify(jumpedToP2));
  await click('.proj-ref-rail-btn');
  await waitFor(async () => (await run("!document.querySelector('.proj-ref-drawer').hidden && document.querySelector('.proj-ref-drawer').textContent.indexOf('前保险杠项目') !== -1")), 3000);
  await run("(function(){ var b=document.querySelector('.proj-ref-drawer [data-ref-list=\"in\"] [data-ref-act=\"jump\"]'); if(b) b.click(); return !!b; })()");
  await waitFor(async () => disk().activeProjectId === 'p1', 4000);
  // 编辑参考项目（通过抽屉）
  await click('.proj-ref-rail-btn');
  await waitFor(async () => (await run("!document.querySelector('.proj-ref-drawer').hidden")), 3000);
  await run("(function(){ var b=document.querySelector('.proj-ref-drawer [data-ref-act=\"edit\"]'); if(b) b.click(); return !!b; })()");
  const editDlg = await waitFor(async () => (await dlgTitle()) === '编辑参考关系', 3000);
  await setVal('.wb-dialog .fd-input', '仪表板卡扣');
  await dlgClick('保存');
  const editedRef = await waitFor(() => {
    const d = disk();
    const p1 = d.projects.find((p) => p.id === 'p1');
    return p1 && p1.refs && p1.refs[0] && p1.refs[0].part === '仪表板卡扣' ? p1.refs[0] : null;
  }, 4000);
  check('参考抽屉「编辑」：复用参考关系弹窗，保存后落盘更新零件/结构', !!editDlg && !!editedRef, JSON.stringify(editedRef));
  // 删除参考项目（通过抽屉）
  await click('.proj-ref-rail-btn');
  await waitFor(async () => (await run("!document.querySelector('.proj-ref-drawer').hidden")), 3000);
  await run("(function(){ var b=document.querySelector('.proj-ref-drawer [data-ref-act=\"del\"]'); if(b) b.click(); return !!b; })()");
  const delConfirm = await waitFor(async () => (await dlgTitle()) === '删除参考关系', 3000);
  await dlgClick('删除');
  const refDeleted = await waitFor(() => {
    const p1 = disk().projects.find((p) => p.id === 'p1');
    return p1 && p1.refs && p1.refs.length === 0 ? p1 : null;
  }, 4000);
  check('参考抽屉「删除」：确认后删除该条参考关系并落盘', !!delConfirm && !!refDeleted, JSON.stringify({ deleted: !!refDeleted }));
  // 重新添加参考项目（通过抽屉）
  await click('.proj-ref-rail-btn');
  await waitFor(async () => (await run("!document.querySelector('.proj-ref-drawer').hidden")), 3000);
  await run("(function(){ var b=document.querySelector('.proj-ref-drawer [data-ref-act=\"add\"]'); if(b) b.click(); return !!b; })()");
  const addDlg = await waitFor(async () => (await dlgTitle()) === '添加参考关系', 3000);
  await setVal('.wb-dialog .fd-input', '前保卡扣结构');
  await dlgClick('添加');
  const refAdded = await waitFor(() => {
    const p1 = disk().projects.find((p) => p.id === 'p1');
    return p1 && p1.refs && p1.refs.length === 1 && p1.refs[0].targetId === 'p2' ? p1.refs[0] : null;
  }, 4000);
  check('参考抽屉「添加参考项目」：复用添加弹窗，保存后落盘并重新出现在列表', !!addDlg && !!refAdded, JSON.stringify(refAdded));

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
