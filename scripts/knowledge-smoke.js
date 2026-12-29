'use strict';

/**
 * 记忆宫殿 / 资料库 / 项目参考 · Electron 冒烟（真实窗口，show:false，临时数据与临时仓库/标准件库）
 * ---------------------------------------------------------------
 * 验证：左侧 6 个入口默认顺序与「记忆宫殿」「资料库」名称；
 *       记忆宫殿页只留 Obsidian 同步，不再有「项目文件」「标准件库」旧卡；
 *       资料库三栏可达：项目文件（摘要/搜索/文件版本面板/空状态）、标准件（选目录/整理/新建大类、无新增关联入口、
 *       显示被哪些项目使用）、外部参考（空状态指引、汇总合并、打开文件夹、跳到项目）；
 *       项目参考抽屉：三类参考都能新增并落盘/显示，标准件优先从已配置标准件库选，可改说明、可删除；
 *       文件版本库文案统一为「文件关联」；打开项目笔记与打开记忆宫殿。
 * IPC 用真实 knowledge-manager + 临时目录 / 假 shell / 假打开路径，不弹原生框、不启动 Obsidian。
 * 运行：node scripts/knowledge-smoke.js
 */
require('./smoke-stdio');
if (require('./smoke-stdio').relaunch(__filename)) return;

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
const Std = require('../lib/standard-parts');
app.on('window-all-closed', () => {});

const seed = store.defaultData();
const tpl = seed.settings.template16949;
function mk(id, name, customer) {
  return {
    id: id, name: name, customer: customer, status: 'doing', refs: [], createdAt: 1765100000000,
    fields: [], stages: [], links: [], rootPath: '', tags: [], sections: [], orphanIndexes: [],
    lifecycle: LM.buildLifecycle(tpl, LM.todayStr()),
  };
}
seed.projects = [mk('p1', '前保险杠项目', '北汽'), mk('p2', '门板项目', '零跑')];
seed.activeProjectId = 'p1';
inst.save(seed);

const vaultDir = path.join(tmpRoot, '知识库 A');
const stdDir = path.join(tmpRoot, '标准件库');
const extDir = path.join(tmpRoot, '外部项目');
fs.mkdirSync(extDir, { recursive: true });
function put(rel, text) {
  const abs = path.join(stdDir, rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, text || 'x', 'utf8');
}
put('卡扣类/SNAP_01/SNAP_01.CATPart');
put('卡扣类/SNAP_01/SNAP_01.CATDrawing');
put('卡扣类/SNAP_03.CATPart');
put('卡扣类/SNAP_03-说明.pdf');
put('支架类/SNAP_02/SNAP_02.CATPart');
put('支架类/SNAP_02/子目录/SNAP_02-说明.pdf');

const appDataDir = path.join(tmpRoot, 'appdata');
fs.mkdirSync(path.join(appDataDir, 'Obsidian'), { recursive: true });
fs.writeFileSync(path.join(appDataDir, 'Obsidian', 'obsidian.json'), JSON.stringify({ vaults: {} }), 'utf8');

let win = null;
const errors = [];
const opened = [];
const openedPaths = [];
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
function setField(field, value) {
  return run(`(function(){ var n=document.querySelector('.wb-dialog [data-field=${JSON.stringify(field)}]'); if(!n) return false; n.value=${JSON.stringify(value)}; n.dispatchEvent(new Event('input',{bubbles:true})); n.dispatchEvent(new Event('change',{bubbles:true})); return true; })()`);
}
function clickText(text) {
  return run(`(function(){ var bs=[].slice.call(document.querySelectorAll('.wb-dialog button')); var b=bs.filter(function(x){return x.textContent.trim()===${JSON.stringify(text)};})[0]; if(!b) return false; b.click(); return true; })()`);
}
function disk() {
  return JSON.parse(fs.readFileSync(inst.file, 'utf8'));
}
function dlgTitle() {
  return run("(function(){ var n=document.querySelector('.wb-dialog-title'); return n ? n.textContent : ''; })()");
}
function panelText(tab) {
  return run(`(function(){ var p=document.querySelector('.mod-library [data-lib-panel="${tab}"]'); return p ? p.textContent.replace(/\\s+/g,' ').trim() : ''; })()`);
}
function noteIn(dir, text) {
  if (!fs.existsSync(dir)) return '';
  for (const f of fs.readdirSync(dir)) {
    const p = path.join(dir, f);
    if (/\.md$/i.test(f) && fs.readFileSync(p, 'utf8').indexOf(text) !== -1) return p;
  }
  return '';
}

ipcMain.handle('store:load', () => inst.load());
ipcMain.handle('store:save', (_e, payload) => inst.save(payload));
ipcMain.handle('wb-tree:default-seed', () => ({ ok: true, seed: treePreset.defaultTreeSeed() }));
ipcMain.handle('wb-tree:pick-folder', () => ({ canceled: true }));
ipcMain.handle('wb-settings:export', () => ({ canceled: true }));
ipcMain.handle('wb-settings:import', () => ({ canceled: true }));
ipcMain.handle('wb-project:pick-directory', async () => extDir);
ipcMain.handle('wb-project:dirs-have-files', () => ({}));
ipcMain.handle('wb-project:open-path', async (_e, p) => {
  openedPaths.push(p);
  return { ok: true };
});
ipcMain.handle('wb-project:path-info', async (_e, p) => {
  try {
    const st = fs.lstatSync(p);
    return { exists: true, isDirectory: st.isDirectory() };
  } catch (_) {
    return { exists: false, isDirectory: false };
  }
});
ipcMain.handle('wb-knowledge:get-open-target', () => null);
// 资料库「项目文件」会扫描一次文件档案库；本冒烟聚焦资料库三栏与参考流程，给空状态即可。
// 用可卡住的扫描通道验证首帧加载态与扫描返回后重绘不丢搜索输入。
let assetScanGate = null;
ipcMain.handle('wb-assets:scan', async () => {
  if (assetScanGate) await assetScanGate;
  return { ok: true, data: { version: 1, seq: 0, assets: {}, refs: [] } };
});

let knowledgeMgr = null;
let stdScanGate = null;

async function openStandardDialog() {
  await click('#nav button[data-id="project"]');
  await waitFor(async () => (await run("!!document.querySelector('.proj-ref-rail-btn')")) === true, 6000);
  const drawerOpen = await run("(function(){ var d=document.querySelector('.proj-ref-drawer'); return d && !d.hidden; })()");
  if (!drawerOpen) await click('.proj-ref-rail-btn');
  await waitFor(async () => (await run("!!document.querySelector('.proj-ref-drawer [data-ref-act=\"add\"]')")) === true, 4000);
  await run("document.querySelector('.proj-ref-drawer [data-ref-act=\"add\"]').click()");
  await waitFor(async () => (await dlgTitle()) === '添加项目参考', 3000);
  await setField('kind', 'standard');
}
function p1HasStdRef(category, name) {
  const p1 = disk().projects.find((p) => p.id === 'p1');
  return !!(p1 && Array.isArray(p1.refs) && p1.refs.some((r) => r && r.kind === 'standard' && r.category === category && r.name === name));
}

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
    dialog: {
      showOpenDialog: async (mwOrOpts, maybeOpts) => {
        const opts = maybeOpts || mwOrOpts || {};
        const isStd = String(opts.title || '').indexOf('标准件') !== -1;
        return { canceled: false, filePaths: [isStd ? stdDir : vaultDir] };
      },
    },
    shell: { openExternal: async (uri) => { opened.push(uri); }, trashItem: async (p) => { try { fs.rmSync(p, { recursive: true, force: true }); } catch (_) {} } },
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

  // 1. 左侧导航与「记忆宫殿」
  const navItems = await run("[].slice.call(document.querySelectorAll('#nav .nav-item')).map(function(b){return b.dataset.id+':'+b.textContent.trim()}).join(',')");
  check('左侧导航 6 项，默认顺序含「资料库」「记忆宫殿」', navItems === 'home:首页,project:项目管理,calendar:日历,library:资料库,knowledge:记忆宫殿,settings:设置', navItems);
  await click('#nav button[data-id="knowledge"]');
  const setup = await waitFor(async () => (await run("(function(){ var t=document.querySelector('.kn-setup-title'); return t ? t.textContent : ''; })()")) === '先设置记忆宫殿文件夹', 5000);
  check('「记忆宫殿」未设置仓库时显示引导与「选择记忆宫殿文件夹」按钮', !!setup);
  const palaceCopy = await run("(function(){ var r=document.querySelector('.mod-knowledge'); return { title:(r.querySelector('.kn-title')||{}).textContent, open:(r.querySelector('[data-act=\"open-vault\"]')||{}).textContent, text:r.textContent }; })()");
  check('记忆宫殿页标题/按钮已改名，不再出现「知识库」字样', palaceCopy.title === '记忆宫殿' && palaceCopy.open === '打开记忆宫殿' && palaceCopy.text.indexOf('知识库') === -1, JSON.stringify({ title: palaceCopy.title, open: palaceCopy.open }));
  await click('.mod-knowledge [data-act="choose-vault"]');
  const synced = await waitFor(async () => {
    const rows = await run("document.querySelectorAll('.kn-proj').length");
    const saved = knowledgeMgr.getConfig();
    return fs.existsSync(path.join(vaultDir, '记忆宫殿', '主页.md')) && rows === 2 && saved && saved.vaultPath ? true : false;
  }, 10000);
  const projectPageA = path.join(vaultDir, '记忆宫殿', '项目', '前保险杠项目-p1.md');
  const projectPageB = path.join(vaultDir, '记忆宫殿', '项目', '门板项目-p2.md');
  const indexPageA = path.join(vaultDir, '记忆宫殿', '项目', '项目索引-前保险杠项目-p1.md');
  const todosPage = path.join(vaultDir, '记忆宫殿', '待办.md');
  check('选择文件夹后自动同步：新布局项目页/索引页/待办页落盘，不再有旧主页与参考关系总览',
    !!synced && fs.existsSync(projectPageA) && fs.existsSync(projectPageB) && fs.existsSync(indexPageA) && fs.existsSync(todosPage) &&
      !fs.existsSync(path.join(vaultDir, '参考关系总览.md')) && !fs.existsSync(path.join(vaultDir, '主页.md')) &&
      !fs.readFileSync(projectPageA, 'utf8').includes('参考关系总览') && fs.readFileSync(projectPageA, 'utf8').includes('此页由工作台自动生成'));
  const dupUi = await run("({assets:!!document.querySelector('.mod-knowledge .kn-assets'), openAssets:!!document.querySelector('.mod-knowledge [data-act=\"open-assets\"]'), std:!!document.querySelector('.mod-knowledge .kn-std'), refs:!!document.querySelector('.mod-knowledge .kn-refs'), manage:!!document.querySelector('.mod-knowledge [data-act=\"manage-ref\"]'), add:!!document.querySelector('.mod-knowledge [data-act=\"add-ref\"]')})");
  check('记忆宫殿页只留 Obsidian 同步：旧的「项目文件」卡和「标准件库」卡都不在了', !dupUi.assets && !dupUi.openAssets && !dupUi.std && !dupUi.refs && !dupUi.manage && !dupUi.add, JSON.stringify(dupUi));

  // 2. 资料库三栏（先卡住文件档案扫描，验证首帧加载态与搜索输入不丢失）
  let releaseAssetScan = null;
  assetScanGate = new Promise((r) => { releaseAssetScan = r; });
  await click('#nav button[data-id="library"]');
  const libReady = await waitFor(async () => (await run("!!document.querySelector('.mod-library .lib-tabs')")) === true, 6000);
  const libTabs = await run("({ids:[].slice.call(document.querySelectorAll('.mod-library [data-lib-tab]')).map(function(b){return b.getAttribute('data-lib-tab')}).join(','), text:document.querySelector('.mod-library .lib-tabs').textContent.replace(/\\s+/g,' ')})");
  check('资料库页有项目文件 / 标准件 / 外部参考三个标签页', !!libReady && libTabs.ids === 'files,standard,external' && libTabs.text.indexOf('项目文件') !== -1 && libTabs.text.indexOf('标准件') !== -1 && libTabs.text.indexOf('外部参考') !== -1, JSON.stringify(libTabs));
  const filesLoading = await run("(function(){ var p=document.querySelector('.mod-library [data-lib-panel=\"files\"]'); var s=document.querySelector('.mod-library [data-lib-asset-summary]'); return { text:p ? p.textContent.replace(/\\s+/g,' ').trim() : '', summary:s ? s.textContent : '' }; })()");
  check('资料库 · 项目文件：扫描未返回时首帧显示读取中，不误显示「还没有项目文件」', filesLoading.text.indexOf('正在读取') !== -1 && filesLoading.text.indexOf('还没有项目文件') === -1 && filesLoading.summary.indexOf('正在读取文件档案') !== -1, JSON.stringify(filesLoading));
  const typedDuringScan = await run("(function(){ var n=document.querySelector('.mod-library [data-lib-asset-q]'); if(!n) return false; n.focus(); n.value='卡扣'; n.dispatchEvent(new Event('input',{bubbles:true})); return true; })()");
  releaseAssetScan();
  assetScanGate = null;
  const filesPanel = await waitFor(async () => {
    const t = await panelText('files');
    return t && t.indexOf('还没有项目文件') !== -1 ? t : '';
  }, 6000);
  check('资料库 · 项目文件：有说明与搜索/打开全部文件与版本入口，空状态有下一步指引', !!filesPanel && filesPanel.indexOf('汇总所有项目文件与版本') !== -1 && filesPanel.indexOf('搜索文件') !== -1 && filesPanel.indexOf('全部文件与版本') !== -1 && filesPanel.indexOf('点「全部文件与版本」重新扫描') !== -1, String(filesPanel).slice(0, 220));
  const afterScan = await run("(function(){ var n=document.querySelector('.mod-library [data-lib-asset-q]'); return n ? { value:n.value, focused:document.activeElement===n } : null; })()");
  check('资料库 · 项目文件：扫描返回重绘后保留搜索框输入与焦点', typedDuringScan === true && !!afterScan && afterScan.value === '卡扣' && afterScan.focused === true, JSON.stringify(afterScan));
  await run("(function(){ var n=document.querySelector('.mod-library [data-lib-asset-q]'); if(!n) return false; n.value='门板'; n.dispatchEvent(new Event('input',{bubbles:true})); return true; })()");
  await run("window.Workbench.bus.emit('store:changed', { source: 'smoke' })");
  await sleep(150);
  const afterStore = await run("(function(){ var n=document.querySelector('.mod-library [data-lib-asset-q]'); return n ? n.value : null; })()");
  check('资料库 · 项目文件：收到 store:changed 重绘后搜索框输入不丢失', afterStore === '门板', String(afterStore));
  await run("(function(){ var n=document.querySelector('.mod-library [data-lib-asset-q]'); if(n){ n.value=''; n.dispatchEvent(new Event('input',{bubbles:true})); } return true; })()");
  await click('.mod-library [data-lib-act="open-assets"]');
  const panelOpen = await waitFor(async () => (await dlgTitle()) === '文件与版本', 5000);
  await run("(function(){ var bs=[].slice.call(document.querySelectorAll('.wb-dialog button')); var b=bs.filter(function(x){return x.textContent.trim()==='关闭';})[0]; if(b) b.click(); return !!b; })()");
  const panelClosed = await waitFor(async () => (await run("document.querySelectorAll('.wb-dialog').length")) === 0, 3000);
  check('资料库 · 项目文件：「全部文件与版本」打开文件与版本面板并可关闭', !!panelOpen && !!panelClosed);
  const faCopy = await run("(function(){ var empty=WBAssetsViews.outRefsHtml({assets:{},refs:[]},{id:'x'}); var add=WBAssetsViews.addFormHtml({assets:{}},{id:'x'},{addOpen:false},[]); var graph=WBAssetsGraph.render({assets:{},refs:[]},'x',[]); return { empty:empty, add:add, graph:graph }; })()");
  check('文件版本库文案统一为「文件关联」（暂无 / 添加）', faCopy.empty.indexOf('还没有文件关联') !== -1 && faCopy.add.indexOf('添加文件关联') !== -1, JSON.stringify(faCopy));

  await run("document.querySelector('.mod-library [data-lib-tab=\"external\"]').click()");
  const extEmpty = await waitFor(async () => {
    const t = await panelText('external');
    return t && t.indexOf('还没有外部参考') !== -1 ? t : '';
  }, 4000);
  check('资料库 · 外部参考：空状态说明去项目页右侧「项目参考」添加', !!extEmpty && extEmpty.indexOf('可在项目页右侧「项目参考」里添加') !== -1 && extEmpty.indexOf('去项目管理') !== -1, String(extEmpty).slice(0, 180));

  await run("document.querySelector('.mod-library [data-lib-tab=\"standard\"]').click()");
  const stdCard = await waitFor(async () => (await run("!!document.querySelector('.mod-library .kn-std')")) === true, 5000);
  const stdCopy = await run("(function(){ var p=document.querySelector('.mod-library [data-lib-panel=\"standard\"]'); return p ? { text:p.textContent.replace(/\\s+/g,' ').trim(), link:!!p.querySelector('[data-std-act=\"link\"]') } : null; })()");
  check('资料库 · 标准件：承接标准件库但无「关联到项目」入口，并写清去项目参考添加', !!stdCard && !!stdCopy && !stdCopy.link && stdCopy.text.indexOf('大类 / 标准件 两层') !== -1 && stdCopy.text.indexOf('关联到项目') === -1, JSON.stringify(stdCopy && { link: stdCopy.link, text: stdCopy.text.slice(0, 180) }));
  await click('.mod-library [data-std-act="choose-dir"]');
  const scanned = await waitFor(async () => {
    const info = await run("(function(){ var c=document.querySelector('.mod-library .kn-std'); if(!c) return null; return { cats:c.querySelectorAll('.kn-std-cat').length, issues:c.querySelectorAll('.kn-std-issue').length, text:c.textContent.replace(/\\s+/g,' ').trim() }; })()");
    return info && info.cats === 2 && info.issues === 2 ? info : null;
  }, 8000);
  check('选择标准件文件夹后列出大类并提示 2 项待整理（散落文件 + 嵌套子文件夹）', !!scanned && scanned.text.indexOf('卡扣类') !== -1 && scanned.text.indexOf('支架类') !== -1 && scanned.text.indexOf('2 项待整理') !== -1, JSON.stringify(scanned));
  await click('.mod-library .kn-std-issue[data-issue-type="flat-files"] [data-std-act="intake-issue"]');
  const orgDlg = await waitFor(async () => (await dlgTitle()) === '收录标准件', 3000);
  const orgForm = await waitFor(async () => {
    const info = await run("(function(){ var d=document.querySelector('.wb-dialog'); if(!d) return null; var n=d.querySelector('[data-wz-field=\"name\"]'); return n ? { name:n.value } : null; })()");
    return info && info.name === 'SNAP_03' ? info : null;
  }, 6000);
  await clickText('收录');
  const orgDone = await waitFor(() => fs.existsSync(path.join(stdDir, '卡扣类', 'SNAP_03', 'SNAP_03.CATPart')) && fs.existsSync(path.join(stdDir, '卡扣类', 'SNAP_03', 'SNAP_03-说明.pdf')), 6000);
  check('工作台收录向导：散落文件按建议名收录成标准件文件夹并按规范改名', !!orgDlg && !!orgForm && !!orgDone);
  const orgMsg = await waitFor(async () => (await dlgTitle()) === '已收录', 4000);
  await clickText('我知道了');
  await waitFor(async () => (await run("document.querySelectorAll('.wb-dialog').length")) === 0, 3000);
  await waitFor(async () => (await run("!!document.querySelector('.mod-library .kn-std-issue[data-issue-type=\"nested-dir\"] [data-std-act=\"flatten\"]')")) === true, 4000);
  await click('.mod-library .kn-std-issue[data-issue-type="nested-dir"] [data-std-act="flatten"]');
  const flatConfirm = await waitFor(async () => (await dlgTitle()) === '整理标准件文件夹', 3000);
  await clickText('移到本层');
  const flatDone = await waitFor(() => fs.existsSync(path.join(stdDir, '支架类', 'SNAP_02', 'SNAP_02-说明.pdf')) && !fs.existsSync(path.join(stdDir, '支架类', 'SNAP_02', '子目录')), 6000);
  check('工作台内整理标准件文件夹：把子文件夹里的文件移到本层', !!flatConfirm && !!flatDone);
  const noIssues = await waitFor(async () => (await run("document.querySelectorAll('.mod-library .kn-std-issue').length")) === 0, 4000);
  check('整理完成后资料库标准件页合规提示消失', !!noIssues);
  await click('.mod-library [data-std-act="create-category"]');
  await waitFor(async () => (await dlgTitle()) === '新建大类', 3000);
  await setField('category-name', '弹簧类');
  await clickText('新建');
  const catMade = await waitFor(() => fs.existsSync(path.join(stdDir, '弹簧类')), 4000);
  check('在工作台内新建大类文件夹', !!catMade);
  await waitFor(async () => (await run("document.querySelectorAll('.mod-library .kn-std-cat').length")) === 3, 5000);

  // 3. 项目参考抽屉：工作台项目 / 外部参考 / 标准件三类都从这里加
  await click('#nav button[data-id="project"]');
  await waitFor(async () => (await run("!!document.querySelector('.proj-ref-rail-btn')")) === true, 6000);
  await click('.proj-ref-rail-btn');
  await waitFor(async () => (await run("!document.querySelector('.proj-ref-drawer').hidden")), 3000);
  const drawerHead = await run("(function(){ var d=document.querySelector('.proj-ref-drawer'); return (d.querySelector('.proj-ref-title')||{}).textContent + '|' + (d.querySelector('[data-ref-act=\"add\"]')||{}).textContent; })()");
  check('项目参考抽屉标题与添加入口统一叫「项目参考」', drawerHead.indexOf('项目参考|') === 0 && drawerHead.indexOf('添加项目参考') !== -1, drawerHead);
  await run("document.querySelector('.proj-ref-drawer [data-ref-act=\"add\"]').click()");
  const addDlg = await waitFor(async () => (await dlgTitle()) === '添加项目参考', 3000);
  await setField('target', 'p2');
  await setField('part', '前保卡扣结构');
  await setField('note', '沿用了卡扣布置');
  await clickText('添加');
  const projRef = await waitFor(() => {
    const p1 = disk().projects.find((p) => p.id === 'p1');
    return p1 && p1.refs && p1.refs.find((r) => r.kind === 'project' && r.targetId === 'p2' && r.part === '前保卡扣结构') ? true : null;
  }, 5000);
  const projRefSynced = await waitFor(() => {
    const a = fs.readFileSync(projectPageA, 'utf8');
    const b = fs.readFileSync(projectPageB, 'utf8');
    return a.includes('[[门板项目-p2|门板项目]]') && b.includes('[[前保险杠项目-p1|前保险杠项目]]') && b.includes('沿用了卡扣布置');
  }, 6000);
  check('项目参考抽屉添加工作台项目参考并自动生成双向双链（项目页互相链接）', !!addDlg && !!projRef && !!projRefSynced);

  await run("document.querySelector('.proj-ref-drawer [data-ref-act=\"add\"]').click()");
  await waitFor(async () => (await dlgTitle()) === '添加项目参考', 3000);
  await setField('kind', 'external');
  const pickClicked = await run("(function(){ var bs=[].slice.call(document.querySelectorAll('.wb-dialog button')); var b=bs.filter(function(x){return x.textContent.indexOf('选择文件夹')!==-1;})[0]; if(!b) return false; b.click(); return true; })()");
  const pathFilled = await waitFor(async () => (await run("(document.querySelector('.wb-dialog [data-field=\"path\"]')||{}).value")) === extDir, 4000);
  await setField('customer', '北汽');
  await setField('name', '外部风道项目');
  await setField('ext-part', '风道');
  await setField('note', '借用风道');
  await clickText('添加');
  const extRef = await waitFor(() => {
    const p1 = disk().projects.find((p) => p.id === 'p1');
    return p1 && p1.refs && p1.refs.find((r) => r.kind === 'external' && r.name === '外部风道项目' && r.path === extDir) ? true : null;
  }, 5000);
  const extSynced = await waitFor(() => {
    const f = noteIn(path.join(vaultDir, '记忆宫殿', '外部参考'), '前保险杠项目');
    return !!f && f.indexOf('外部参考-北汽-外部风道项目-') !== -1 && fs.readFileSync(path.join(vaultDir, '记忆宫殿', '主页.md'), 'utf8').includes('外部参考-北汽-外部风道项目');
  }, 7000);
  check('添加外部参考（选路径+主机厂+项目名）：落盘并同步到「记忆宫殿/外部参考」只读页', !!pickClicked && !!pathFilled && !!extRef && !!extSynced);

  // 3.1 项目参考抽屉新增标准件：优先从标准件库选
  await run("document.querySelector('.proj-ref-drawer [data-ref-act=\"add\"]').click()");
  await waitFor(async () => (await dlgTitle()) === '添加项目参考', 3000);
  const kindOpts = await run("(function(){ var s=document.querySelector('.wb-dialog [data-field=\"kind\"]'); return s ? [].slice.call(s.options).map(function(o){return o.value}).join(',') : ''; })()");
  check('添加项目参考的参考类型有三类：工作台项目 / 外部参考 / 标准件', kindOpts === 'project,external,standard', kindOpts);
  await setField('kind', 'standard');
  const pickerOpts = await waitFor(async () => {
    const n = await run("document.querySelectorAll('.wb-dialog [data-field=\"std-pick\"] option').length");
    return n > 1 ? n : 0;
  }, 6000);
  const picked = await run("(function(){ var s=document.querySelector('.wb-dialog [data-field=\"std-pick\"]'); if(!s) return false; var o=[].slice.call(s.options).filter(function(x){return x.textContent.indexOf('卡扣类 / SNAP_01')!==-1;})[0]; if(!o) return false; s.value=o.value; s.dispatchEvent(new Event('change',{bubbles:true})); return true; })()");
  const usageTip = await waitFor(async () => (await run("(function(){ var n=document.querySelector('.wb-dialog [data-std-usage]'); return n && !n.hidden ? n.textContent : ''; })()")), 2000);
  check('选标准件时从已配置标准件库里按大类+名称选，并提示被哪些项目用过', pickerOpts > 0 && picked === true && !!usageTip && usageTip.indexOf('用过') !== -1, JSON.stringify({ pickerOpts, picked, usageTip }));
  await setField('note', '固定用');
  await clickText('添加');
  const stdRef = await waitFor(() => {
    const p1 = disk().projects.find((p) => p.id === 'p1');
    const hit = p1 && p1.refs && p1.refs.find((r) => r.kind === 'standard' && r.category === '卡扣类' && r.name === 'SNAP_01');
    return hit ? hit : null;
  }, 5000);
  check('项目参考抽屉新增标准件参考并落盘', !!stdRef && stdRef.note === '固定用', JSON.stringify(stdRef));
  const stdSynced = await waitFor(() => {
    const f = noteIn(path.join(vaultDir, '记忆宫殿', '标准件'), '前保险杠项目');
    return !!f && f.indexOf('标准件-卡扣类-SNAP_01-') !== -1 && fs.readFileSync(projectPageA, 'utf8').includes('[[标准件-卡扣类-SNAP_01-');
  }, 7000);
  check('标准件参考自动同步：项目页出现标准件双链，标准件只读页反链项目', !!stdSynced);

  await waitFor(async () => (await run("document.querySelectorAll('.proj-ref-drawer .proj-ref-row').length")) >= 3, 5000);
  const kinds = await run("[].slice.call(document.querySelectorAll('.proj-ref-drawer [data-ref-kind]')).map(function(n){return n.getAttribute('data-ref-kind');}).join(',')");
  const drawerText = await run("document.querySelector('.proj-ref-drawer').textContent.replace(/\\s+/g,' ').trim()");
  check('项目参考抽屉显示工作台项目/外部参考/标准件三类，不再有其它重复入口', kinds.indexOf('project') !== -1 && kinds.indexOf('external') !== -1 && kinds.indexOf('standard') !== -1 && drawerText.indexOf('门板项目') !== -1 && drawerText.indexOf('外部风道项目') !== -1 && drawerText.indexOf('卡扣类 / SNAP_01') !== -1, JSON.stringify({ kinds, text: drawerText.slice(0, 180) }));
  await run("document.querySelector('.proj-ref-drawer [data-ref-kind=\"external\"] [data-ref-act=\"open-folder\"]').click()");
  const folderOpened = await waitFor(async () => openedPaths[openedPaths.length - 1] === extDir, 4000);
  check('外部参考「打开文件夹」调用系统打开参考所在文件夹', !!folderOpened, JSON.stringify(openedPaths));

  const layout = await run("(function(){ var r=document.querySelector('.proj-ref-rail-btn'), d=document.querySelector('.proj-dock'), dk=d.getBoundingClientRect(), rr=r.getBoundingClientRect(); return { railW:Math.round(rr.width), dockW:Math.round(dk.width), gap:Math.round(dk.top-rr.bottom), align:Math.abs(rr.right-dk.right) <= 1 }; })()");
  check('项目参考窄轨与右下工具栏同宽（68px）、间距 16px、右缘对齐', layout.railW === 68 && layout.dockW === 68 && layout.gap === 16 && layout.align, JSON.stringify(layout));

  await run("document.querySelector('.proj-ref-drawer [data-ref-kind=\"project\"] [data-ref-act=\"jump\"]').click()");
  const jumped = await waitFor(async () => {
    const counts = await run("(function(){ var r=document.querySelector('.proj-ref-rail'); return { out:r.querySelector('[data-ref-count=\"out\"]').textContent, inn:r.querySelector('[data-ref-count=\"in\"]').textContent }; })()");
    return disk().activeProjectId === 'p2' && counts.out === '0' && counts.inn === '1' ? counts : null;
  }, 5000);
  check('项目参考抽屉点工作台项目跳转，并被参考计数刷新为 参考 0 / 被参考 1', !!jumped, JSON.stringify(jumped));
  await click('.proj-ref-rail-btn');
  await waitFor(async () => (await run("!document.querySelector('.proj-ref-drawer').hidden && document.querySelector('.proj-ref-drawer').textContent.indexOf('前保险杠项目') !== -1")), 3000);
  await run("document.querySelector('.proj-ref-drawer [data-ref-list=\"in\"] [data-ref-act=\"jump\"]').click()");
  await waitFor(async () => disk().activeProjectId === 'p1', 5000);
  await click('.proj-ref-rail-btn');
  await waitFor(async () => (await run("!document.querySelector('.proj-ref-drawer').hidden && !!document.querySelector('.proj-ref-drawer [data-ref-kind=\"project\"] [data-ref-act=\"edit\"]')")), 3000);
  await run("document.querySelector('.proj-ref-drawer [data-ref-kind=\"project\"] [data-ref-act=\"edit\"]').click()");
  const editDlg = await waitFor(async () => (await dlgTitle()) === '编辑项目参考', 3000);
  await setField('part', '仪表板卡扣');
  await clickText('保存');
  const edited = await waitFor(() => {
    const p1 = disk().projects.find((p) => p.id === 'p1');
    const r = p1 && p1.refs && p1.refs.find((x) => x.kind === 'project' && x.targetId === 'p2');
    return r && r.part === '仪表板卡扣' ? r : null;
  }, 4000);
  check('项目参考抽屉编辑工作台项目参考并落盘', !!editDlg && !!edited);

  // 4. 资料库 · 标准件显示被哪些项目使用（来自项目参考实时汇总）；外部参考汇总并跳回项目
  await click('#nav button[data-id="library"]');
  await waitFor(async () => (await run("!!document.querySelector('.mod-library .lib-tabs')")) === true, 6000);
  await run("document.querySelector('.mod-library [data-lib-tab=\"standard\"]').click()");
  const usedShown = await waitFor(async () => {
    return run("(function(){ var p=document.querySelector('.mod-library [data-lib-panel=\"standard\"]'); if(!p) return ''; var rows=[].slice.call(p.querySelectorAll('.kn-std-part')); var r=rows.filter(function(x){return x.textContent.indexOf('SNAP_01')!==-1;})[0]; return r ? r.textContent : ''; })()");
  }, 8000);
  const stdLinkCount = await run("document.querySelectorAll('.mod-library [data-std-act=\"link\"]').length");
  check('资料库标准件页显示被哪些项目使用（前保险杠项目），且仍没有「关联到项目」新增入口', !!usedShown && usedShown.indexOf('被这些项目使用：前保险杠项目') !== -1 && usedShown.indexOf('关联到项目') === -1 && stdLinkCount === 0, JSON.stringify({ usedShown: String(usedShown).slice(0, 160), stdLinkCount }));

  await run("document.querySelector('.mod-library [data-lib-tab=\"external\"]').click()");
  const extPanel = await waitFor(async () => {
    const t = await panelText('external');
    return t && t.indexOf('外部风道项目') !== -1 ? t : '';
  }, 4000);
  check('资料库 · 外部参考：汇总显示名称/主机厂/路径/被哪些项目引用及备注', !!extPanel && extPanel.indexOf('外部风道项目') !== -1 && extPanel.indexOf('主机厂：北汽') !== -1 && extPanel.indexOf(extDir) !== -1 && extPanel.indexOf('前保险杠项目') !== -1 && extPanel.indexOf('备注：借用风道') !== -1 && extPanel.indexOf('被这些项目引用（1）') !== -1 && extPanel.indexOf('新增、修改、删除请到项目页右侧「项目参考」') !== -1, String(extPanel).slice(0, 240));
  await click('.mod-library [data-lib-act="open-ext"]');
  const extFolderOpened = await waitFor(async () => openedPaths[openedPaths.length - 1] === extDir, 4000);
  check('资料库 · 外部参考「打开文件夹」可用', !!extFolderOpened);
  await click('.mod-library [data-lib-act="goto-project"]');
  const jumpedToProject = await waitFor(async () => (await run("window.Workbench.kernel.active()")) === 'project' && disk().activeProjectId === 'p1', 6000);
  check('资料库 · 外部参考「去这个项目维护」跳到对应项目', !!jumpedToProject);

  // 5. 在项目参考里编辑 / 删除标准件参考
  await waitFor(async () => (await run("!!document.querySelector('.proj-ref-rail-btn')")) === true, 6000);
  await click('.proj-ref-rail-btn');
  await waitFor(async () => (await run("!document.querySelector('.proj-ref-drawer').hidden && !!document.querySelector('.proj-ref-drawer [data-ref-kind=\"standard\"]')")), 3000);
  await run("document.querySelector('.proj-ref-drawer [data-ref-kind=\"standard\"] [data-ref-act=\"edit\"]').click()");
  const stdEditDlg = await waitFor(async () => (await dlgTitle()) === '编辑项目参考', 3000);
  const stdEditText = await run("(document.querySelector('.wb-dialog')||{}).textContent || ''");
  await setField('note', '固定用（改）');
  await clickText('保存');
  const stdEdited = await waitFor(() => {
    const p1 = disk().projects.find((p) => p.id === 'p1');
    const r = p1 && p1.refs && p1.refs.find((x) => x.kind === 'standard' && x.name === 'SNAP_01');
    return r && r.note === '固定用（改）' ? r : null;
  }, 4000);
  check('项目参考可编辑标准件参考说明并落盘（大类/名称只读展示）', !!stdEditDlg && stdEditText.indexOf('卡扣类') !== -1 && stdEditText.indexOf('SNAP_01') !== -1 && !!stdEdited, stdEditText.slice(0, 120));
  await waitFor(async () => (await run("!!document.querySelector('.proj-ref-drawer [data-ref-kind=\"standard\"] [data-ref-act=\"del\"]')")) === true, 3000);
  await run("document.querySelector('.proj-ref-drawer [data-ref-kind=\"standard\"] [data-ref-act=\"del\"]').click()");
  const delDlg = await waitFor(async () => (await dlgTitle()) === '删除项目参考', 3000);
  await clickText('删除');
  const stdGone = await waitFor(() => {
    const p1 = disk().projects.find((p) => p.id === 'p1');
    return p1 && p1.refs && !p1.refs.some((x) => x.kind === 'standard' && x.name === 'SNAP_01') ? true : null;
  }, 4000);
  check('项目参考可删除标准件参考并落盘', !!delDlg && !!stdGone);

  // 5.1 标准件选择里可切换「手动填写」大类 + 名称
  await run("document.querySelector('.proj-ref-drawer [data-ref-act=\"add\"]').click()");
  await waitFor(async () => (await dlgTitle()) === '添加项目参考', 3000);
  await setField('kind', 'standard');
  const manualBtn = await waitFor(async () => (await run("!!document.querySelector('.wb-dialog [data-std-manual-toggle]')")) === true, 5000);
  await clickText('列表里没有？手动填写');
  const manualFields = await waitFor(async () => (await run("!!document.querySelector('.wb-dialog [data-field=\"std-category\"]') && !!document.querySelector('.wb-dialog [data-field=\"std-name\"]')")) === true, 3000);
  await setField('std-category', '支架类');
  await setField('std-name', '支架');
  await clickText('添加');
  const stdManual = await waitFor(() => {
    const p1 = disk().projects.find((p) => p.id === 'p1');
    const r = p1 && p1.refs && p1.refs.find((x) => x.kind === 'standard' && x.category === '支架类' && x.name === '支架');
    return r ? r : null;
  }, 4000);
  check('标准件选择可切换为手动填写大类+名称并落盘', !!manualBtn && !!manualFields && !!stdManual, JSON.stringify(stdManual));

  // 6. 打开项目笔记 / 打开记忆宫殿
  await click('#nav button[data-id="knowledge"]');
  await waitFor(async () => (await run("!!document.querySelector('.mod-knowledge .kn-proj')")) === true, 5000);
  const beforeOpen = opened.length;
  await click('.mod-knowledge [data-act="open-note"][data-id="p1"]');
  const openedProject = await waitFor(async () => opened.length > beforeOpen, 5000);
  await click('.mod-knowledge [data-act="open-vault"]');
  const openedHome = await waitFor(async () => opened.some((u) => decodeURIComponent(u).indexOf('记忆宫殿/主页.md') !== -1), 5000);
  const openedIndexBefore = opened.length;
  await click('.mod-knowledge [data-act="open-index"][data-id="p1"]');
  const openedIndex = await waitFor(async () => opened.length > openedIndexBefore, 5000);
  check('「项目页」「项目索引」「打开记忆宫殿」均调用 obsidian://open?path= 指向新布局页面',
    !!openedProject && !!openedHome && !!openedIndex &&
      decodeURIComponent(opened[opened.length - 1]).indexOf('项目索引-前保险杠项目-p1.md') !== -1 &&
      opened.some((u) => decodeURIComponent(u).indexOf('记忆宫殿/项目/前保险杠项目-p1.md') !== -1),
    JSON.stringify(opened.slice(-3)));
  await click('.mod-knowledge [data-act="open-my-note"][data-id="p1"]');
  const myNotePath = path.join(vaultDir, '我的笔记', '项目', '我的笔记-前保险杠项目-p1.md');
  const openedMyNote = await waitFor(async () => fs.existsSync(myNotePath) && opened.some((u) => decodeURIComponent(u).indexOf('我的笔记/项目/我的笔记-前保险杠项目-p1.md') !== -1), 6000);
  check('「我的笔记」：首次点击创建到 我的笔记/项目/ 并用 Obsidian 打开，项目页自动链到它',
    !!openedMyNote && fs.readFileSync(myNotePath, 'utf8').includes('这篇笔记归你维护') &&
      (await waitFor(() => fs.readFileSync(projectPageA, 'utf8').includes('[[我的笔记-前保险杠项目-p1|前保险杠项目 - 我的笔记]]'), 6000)));
  // 手写保护：删掉自动标记后同步不覆盖，并在记忆宫殿页给出「转为我的笔记 / 恢复自动生成」按钮
  const markedPage = fs.readFileSync(projectPageA, 'utf8');
  fs.writeFileSync(projectPageA, markedPage.replace('<!-- wb:generated -->', '') + '\n我手写了一句\n', 'utf8');
  await click('.mod-knowledge [data-act="sync"]');
  const protUi = await waitFor(async () => (await run("!!document.querySelector('.mod-knowledge [data-act=\"adopt-protected\"]')")) === true, 6000);
  const protText = await run("(function(){ var n=document.querySelector('.mod-knowledge .kn-protected-row'); return n ? n.textContent : ''; })()");
  check('手写保护：自动页标记被删后同步不覆盖，并在页面给出「转为我的笔记 / 恢复自动生成」两个按钮',
    !!protUi && protText.indexOf('记忆宫殿/项目/前保险杠项目-p1.md') !== -1 && protText.indexOf('转为我的笔记') !== -1 && protText.indexOf('恢复自动生成') !== -1 && fs.readFileSync(projectPageA, 'utf8').indexOf('我手写了一句') !== -1,
    String(protText).slice(0, 160));
  await click('.mod-knowledge [data-act="restore-protected"]');
  const restoredPage = await waitFor(() => fs.readFileSync(projectPageA, 'utf8').indexOf('<!-- wb:generated -->') !== -1 && fs.readFileSync(projectPageA, 'utf8').indexOf('我手写了一句') === -1, 6000);
  const protectedGone = await waitFor(async () => (await run("!document.querySelector('.mod-knowledge [data-act=\"adopt-protected\"]')")) === true, 6000);
  check('手写保护点「恢复自动生成」：重新写出标准自动页，保护提示消失', !!restoredPage && !!protectedGone);

  // 7. 首页「在 Obsidian 打开」按钮
  await click('#nav button[data-id="home"]');
  const homeBtn = await waitFor(async () => (await run("!!document.querySelector('#home-open-obsidian')")) === true, 5000);
  const beforeHomeOpen = opened.length;
  await click('#home-open-obsidian');
  const homeOpened = await waitFor(async () => opened.length > beforeHomeOpen && opened[opened.length - 1].indexOf(encodeURIComponent('记忆宫殿/项目/前保险杠项目-p1.md')) !== -1, 6000);
  check('首页「在 Obsidian 打开」按钮同步并打开当前项目页', !!homeBtn && !!homeOpened, JSON.stringify(opened.slice(-2)));

  // 8. 零基础边界：标准件库未配置 / 已配置但为空 / 扫描失败 / 加载中提交
  const setStdPath = (p) => run(`window.WBKnowledgeBridge.saveConfig({ standardPartsPath: ${JSON.stringify(p)} }).then(function(r){ return !!(r && r.ok); })`);
  const dialogInfo = () =>
    run("(function(){ var d=document.querySelector('.wb-dialog'); if(!d) return null; var h=d.querySelector('.sf-hint'); var sb=d.querySelector('.wb-dialog-foot .btn-primary'); return { hint:h?h.textContent:'', text:d.textContent.replace(/\\s+/g,' ').trim(), disabled:sb?!!sb.disabled:null, cat:!!d.querySelector('[data-field=\"std-category\"]'), name:!!d.querySelector('[data-field=\"std-name\"]'), pick:!!d.querySelector('[data-field=\"std-pick\"]'), loading:!!d.querySelector('[data-std-loading]') }; })()");
  check('零基础 · 清空标准件库配置', (await setStdPath('')) === true);
  await openStandardDialog();
  const noCfgUi = await waitFor(async () => {
    const info = await dialogInfo();
    return info && info.cat && info.name ? info : null;
  }, 5000);
  check('零基础 · 标准件库未配置：顶部提示说明情况并切到手动填写，不再提示从库里选',
    !!noCfgUi && noCfgUi.hint.indexOf('还没有设置标准件库') !== -1 && noCfgUi.hint.indexOf('手动填写大类名称') !== -1 && noCfgUi.pick === false && noCfgUi.text.indexOf('从标准件库里选一个标准件') === -1,
    JSON.stringify(noCfgUi && { hint: noCfgUi.hint, pick: noCfgUi.pick }));
  await clickText('添加');
  const noCfgErr = await waitFor(async () => {
    const info = await dialogInfo();
    return info && info.text.indexOf('请填写标准件的大类名称') !== -1 ? info : null;
  }, 2500);
  await setField('std-category', '零基础类');
  await clickText('添加');
  const noCfgErr2 = await waitFor(async () => {
    const info = await dialogInfo();
    return info && info.text.indexOf('请填写标准件的名称') !== -1 ? info : null;
  }, 2500);
  await setField('std-name', '未配置件');
  await clickText('添加');
  const noCfgSaved = await waitFor(() => p1HasStdRef('零基础类', '未配置件'), 4000);
  check('零基础 · 手动填写只校验当前可见必填项（缺大类/缺名称分别提示），补全后落盘', !!noCfgErr && !!noCfgErr2 && !!noCfgSaved);

  const emptyStdDir = path.join(tmpRoot, '空标准件库');
  fs.mkdirSync(emptyStdDir, { recursive: true });
  check('零基础 · 切到已配置但为空的标准件库', (await setStdPath(emptyStdDir)) === true);
  await openStandardDialog();
  const emptyUi = await waitFor(async () => {
    const info = await dialogInfo();
    return info && info.cat && info.name ? info : null;
  }, 5000);
  check('零基础 · 标准件库已配置但为空：提示没有标准件并切到手动填写',
    !!emptyUi && emptyUi.hint.indexOf('还没有标准件') !== -1 && emptyUi.hint.indexOf('手动填写大类名称') !== -1 && emptyUi.pick === false && emptyUi.text.indexOf('从标准件库里选一个标准件') === -1,
    JSON.stringify(emptyUi && { hint: emptyUi.hint, pick: emptyUi.pick }));
  await setField('std-category', '空库类');
  await setField('std-name', '空库件');
  await clickText('添加');
  const emptySaved = await waitFor(() => p1HasStdRef('空库类', '空库件'), 4000);
  check('零基础 · 标准件库为空时可手动填写大类+名称并落盘', !!emptySaved);

  const brokenStdDir = path.join(tmpRoot, '坏标准件库');
  fs.mkdirSync(brokenStdDir, { recursive: true });
  check('零基础 · 配置指向随后消失的标准件库', (await setStdPath(brokenStdDir)) === true);
  fs.rmSync(brokenStdDir, { recursive: true, force: true });
  await openStandardDialog();
  const failUi = await waitFor(async () => {
    const info = await dialogInfo();
    return info && info.cat && info.name ? info : null;
  }, 5000);
  check('零基础 · 标准件库扫描失败：提示读取失败并切到手动填写',
    !!failUi && failUi.hint.indexOf('读取标准件库失败') !== -1 && failUi.hint.indexOf('手动填写大类名称') !== -1 && failUi.pick === false && failUi.text.indexOf('从标准件库里选一个标准件') === -1,
    JSON.stringify(failUi && { hint: failUi.hint, pick: failUi.pick }));
  await setField('std-category', '失败类');
  await setField('std-name', '失败件');
  await clickText('添加');
  const failSaved = await waitFor(() => p1HasStdRef('失败类', '失败件'), 4000);
  check('零基础 · 标准件库扫描失败时可手动填写大类+名称并落盘', !!failSaved);

  // 加载中：用可控延迟的扫描通道验证加载态与禁用提交
  check('零基础 · 切回有内容的标准件库', (await setStdPath(stdDir)) === true);
  ipcMain.removeHandler('wb-knowledge:scan-standard-parts');
  ipcMain.handle('wb-knowledge:scan-standard-parts', async () => {
    if (stdScanGate) await stdScanGate;
    return Std.scan(knowledgeMgr.getConfig().standardPartsPath);
  });
  let releaseStdScan = null;
  stdScanGate = new Promise((r) => { releaseStdScan = r; });
  await openStandardDialog();
  const loadingUi = await waitFor(async () => {
    const info = await dialogInfo();
    return info && info.loading ? info : null;
  }, 4000);
  check('标准件库加载中：显示「正在读取标准件库…」并禁用「添加」按钮',
    !!loadingUi && loadingUi.text.indexOf('正在读取标准件库') !== -1 && loadingUi.disabled === true && loadingUi.pick === false && loadingUi.text.indexOf('请填写标准件') === -1,
    JSON.stringify(loadingUi && { hint: loadingUi.hint, disabled: loadingUi.disabled, loading: loadingUi.loading }));
  const blockedClick = await run("(function(){ var b=document.querySelector('.wb-dialog-foot .btn-primary'); var before=!!b.disabled; b.click(); var d=document.querySelector('.wb-dialog'); var err=d?d.querySelector('.proj-field-err:not([hidden])'):null; return { before:before, stillOpen:!!d, err:err?err.textContent:'' }; })()");
  check('标准件库加载中点击「添加」不误报必填错误也不关闭弹窗',
    blockedClick.before === true && blockedClick.stillOpen === true && blockedClick.err.indexOf('请填写标准件') === -1,
    JSON.stringify(blockedClick));
  releaseStdScan();
  stdScanGate = null;
  const loadedUi = await waitFor(async () => {
    const info = await dialogInfo();
    return info && info.pick ? info : null;
  }, 5000);
  check('标准件库读取完成后切到下拉选择、恢复「添加」按钮并提示从库里选',
    !!loadedUi && loadedUi.disabled === false && loadedUi.hint.indexOf('从标准件库里选一个标准件') !== -1 &&
      (await run("document.querySelectorAll('.wb-dialog [data-field=\"std-pick\"] option').length")) > 1,
    JSON.stringify(loadedUi && { hint: loadedUi.hint, disabled: loadedUi.disabled }));
  await clickText('取消');
  await waitFor(async () => (await run("document.querySelectorAll('.wb-dialog').length")) === 0, 3000);

  // 9. 资料库 · 待整理标准件：按规范整理向导、变体、说明名与界面显示
  const legacyDir = path.join(stdDir, '卡扣类', '旧卡扣类');
  fs.mkdirSync(legacyDir, { recursive: true });
  fs.writeFileSync(path.join(legacyDir, 'SNAP_30_ABS.CATPart'), 'a', 'utf8');
  fs.writeFileSync(path.join(legacyDir, 'SNAP_30_PC+ABS.CATPart'), 'b', 'utf8');
  fs.writeFileSync(path.join(legacyDir, '预紧卡扣结构设计说明.docx'), 'c', 'utf8');
  await click('#nav button[data-id="library"]');
  await waitFor(async () => (await run("!!document.querySelector('.mod-library [data-lib-tab=\"standard\"]')")) === true, 5000);
  await run("document.querySelector('.mod-library [data-lib-tab=\"standard\"]').click()");
  await waitFor(async () => (await run("!!document.querySelector('.mod-library [data-std-act=\"refresh\"]')")) === true, 5000);
  await click('.mod-library [data-std-act="refresh"]');
  const badRow = await waitFor(async () => {
    const t = await run("(function(){ var rows=[].slice.call(document.querySelectorAll('.mod-library .kn-std-part')); var r=rows.filter(function(x){return x.textContent.indexOf('旧卡扣类')!==-1;})[0]; return r ? r.textContent : ''; })()");
    return t && t.indexOf('待整理') !== -1 ? t : null;
  }, 6000);
  check('资料库：不合规标准件只标「待整理」，详细原因收进整理弹窗', !!badRow && badRow.indexOf('待整理') !== -1 && badRow.indexOf('标准件名') === -1, String(badRow).slice(0, 120));
  await click('.mod-library [data-std-act="fix-part"][data-cat="卡扣类"][data-name="旧卡扣类"]');
  const fixDlg = await waitFor(async () => (await dlgTitle()) === '按规范整理标准件', 4000);
  const fixProblems = await waitFor(async () => {
    const t = await run("(function(){ var p=document.querySelector('.wb-dialog .std-wiz-problem-list'); return p ? p.textContent : ''; })()");
    return t && t.indexOf('标准件名') !== -1 ? t : '';
  }, 3000);
  check('整理弹窗列出不合规的详细原因', !!fixProblems && fixProblems.indexOf('三维主数据') !== -1, String(fixProblems).slice(0, 120));
  const fixForm = await waitFor(async () => {
    const info = await run("(function(){ var d=document.querySelector('.wb-dialog'); if(!d) return null; var n=d.querySelector('[data-wz-field=\"name\"]'); var vs=[].slice.call(d.querySelectorAll('[data-wz-group]')).map(function(x){return x.value;}); return n ? { name:n.value, vars:vs.join(','), hasAlias:!!d.querySelector('[data-wz-field=\"alias\"]') } : null; })()");
    return info && info.vars === 'ABS,PC+ABS' ? info : null;
  }, 6000);
  check('整理向导自动识别旧文件名：SNAP_30 + 变体 ABS / PC+ABS，并带说明名输入框',
    !!fixDlg && !!fixForm && fixForm.name === 'SNAP_30' && fixForm.hasAlias, JSON.stringify(fixForm));
  await run("(function(){ var d=document.querySelector('.wb-dialog'); var n=d.querySelector('[data-wz-field=\"alias\"]'); n.value='旧卡扣样'; n.dispatchEvent(new Event('input',{bubbles:true})); return true; })()");
  await clickText('整理');
  const fixMsg = await waitFor(async () => (await dlgTitle()) === '已按规范整理', 6000);
  await clickText('我知道了');
  await waitFor(async () => (await run("document.querySelectorAll('.wb-dialog').length")) === 0, 3000);
  const newDir = path.join(stdDir, '卡扣类', 'SNAP_30');
  const fixedFiles = fs.existsSync(newDir) ? fs.readdirSync(newDir).sort() : [];
  check('整理向导落盘：旧文件夹改名 SNAP_30、变体与说明按规范命名、旧文件夹移走',
    !!fixMsg && !fs.existsSync(legacyDir) && fixedFiles.join(',') === '.wb-part-id,SNAP_30-说明.docx,SNAP_30_ABS.CATPart,SNAP_30_PC+ABS.CATPart',
    JSON.stringify(fixedFiles));
  const aliasShown = await waitFor(async () => {
    const t = await run("(function(){ var rows=[].slice.call(document.querySelectorAll('.mod-library .kn-std-part')); var r=rows.filter(function(x){return x.textContent.indexOf('SNAP_30')!==-1;})[0]; return r ? r.textContent : ''; })()");
    return t && t.indexOf('SNAP_30（旧卡扣样）') !== -1 && t.indexOf('待整理') === -1 ? t : null;
  }, 8000);
  check('整理后资料库显示 SNAP_30（旧卡扣样）且不再标待整理', !!aliasShown, String(aliasShown).slice(0, 140));
  const reg30 = (disk().standardParts || []).filter((x) => x.name === 'SNAP_30')[0];
  check('说明名写入标准件登记', !!reg30 && reg30.alias === '旧卡扣样' && !!reg30.code, JSON.stringify(reg30));
  await openStandardDialog();
  const aliasOption = await waitFor(async () => {
    const t = await run("(function(){ var s=document.querySelector('.wb-dialog [data-field=\"std-pick\"]'); if(!s) return ''; var o=[].slice.call(s.options).filter(function(x){return x.textContent.indexOf('SNAP_30（旧卡扣样）')!==-1;})[0]; return o ? o.textContent : ''; })()");
    return t || null;
  }, 6000);
  check('项目参考标准件下拉显示「标准件名（说明名）」', !!aliasOption && aliasOption.indexOf('卡扣类 / SNAP_30（旧卡扣样）') !== -1, String(aliasOption));
  await clickText('取消');
  await waitFor(async () => (await run("document.querySelectorAll('.wb-dialog').length")) === 0, 3000);

  check('无渲染进程报错', errors.length === 0, errors.join(' | '));
  finish();
}).catch((e) => {
  check('知识库冒烟脚本执行', false, e && e.stack ? e.stack : String(e));
  finish();
});

function finish() {
  console.log('\n===== 知识库 / 资料库冒烟 =====');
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
