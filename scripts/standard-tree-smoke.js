'use strict';
/**
 * 标准目录树 + 设置文件导出导入 · Electron 冒烟（真实窗口，show:false，临时目录）
 * ---------------------------------------------------------------
 * 验证：设置页目录树展示/编辑（加子目录/重命名联动子孙/删子树）、树名校验、
 *       上传 stub 建树、3 棵上限、结构重复拒绝、切换生效树 → 预设缺路径标红并阻止保存、
 *       保存落盘、同结构不同名导入（现有改名不新增）、新结构追加、超 3 棵弹窗
 *       3 选 + active + 预设冲突阻止重选、导出文件内容（含未保存先保存再导出）、
 *       导入只覆写 4 个设置键（保留 mindmap/dockOrder/layout/项目）、取消不改、
 *       恢复默认重置 Default 并落盘、卸载关闭弹窗与清理草稿。
 * 隔离：WB_DATA_DIR 临时目录；pick-folder / export / import 全部走自建桩（注入替身
 *       dialog/fs），绝不弹原生对话框、绝不碰真实数据。
 * 运行：npm run smoke:tree
 */
require('./smoke-stdio');
if (!process.versions.electron || process.env.ELECTRON_RUN_AS_NODE) {
  const { spawn } = require('node:child_process');
  const pathMod = require('node:path');
  const electron = require('electron');
  const env = Object.assign({}, process.env);
  delete env.ELECTRON_RUN_AS_NODE;
  const child = spawn(electron, [pathMod.join(__dirname, 'standard-tree-smoke.js')], {
    stdio: 'inherit',
    env: env,
  });
  child.on('exit', (code) => process.exit(code === null ? 1 : code));
  return;
}
const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-tree-smoke-'));
process.env.WB_DATA_DIR = path.join(tmpRoot, 'data');
const store = require('../lib/store');
const inst = store.init({ getPath: () => process.env.WB_DATA_DIR });
const treePreset = require('../lib/tree-preset');
const settingsIo = require('../lib/settings-io');
const SF = require('../src/modules/settings/settings-file.js');
const defaults = treePreset.defaultStandardTrees();
const defaultDirs = treePreset.defaultTreeSeed().dirs;
app.on('window-all-closed', () => {});
// 初始数据：自定义 mindmap / dockOrder / layout / 项目，用来验证导入与恢复默认只动 4 个设置键
const seedData = store.defaultData();
seedData.settings.appName = '初始名称';
seedData.settings.appearance = { scheme: 'a', mode: 'light' };
seedData.settings.mindmap = { currentColor: '#123456', normalColor: '#abcdef' };
seedData.settings.project = { dockOrder: ['settings', 'project'] };
seedData.settings.standardTrees = defaults;
seedData.settings.newProjectPreset = {
  sections: [
    {
      name: '设计资料',
      dateFolder: false,
      tags: [
        { name: '设计2D', index: 'design_2d', path: '2_WIP/01_2D' },
        { name: '需求资料', index: 'req_docs', path: '1_INCOMING_DATA' },
      ],
    },
  ],
};
seedData.layout.home.panels.mindmap = { span: 12, height: 640 };
seedData.projects = [
  {
    id: 'p1',
    name: '保留项目',
    createdAt: 1,
    rootPath: '',
    fields: [],
    stages: [],
    links: [],
    tags: [],
    sections: [],
    sectionOrder: [],
    hiddenSections: [],
    orphanIndexes: [],
  },
];
seedData.activeProjectId = 'p1';
inst.save(seedData);
let win = null;
const errors = [];
const results = [];
let failed = 0;
// IPC 桩状态
let pickFolderRes = { ok: false, canceled: true, error: 'canceled' };
let saveDialogRes = { canceled: true };
let openDialogRes = { canceled: true };
const exportDialogCalls = [];
const fakeDialog = {
  showSaveDialog: (a, b) => {
    exportDialogCalls.push(b || a);
    return Promise.resolve(saveDialogRes);
  },
  showOpenDialog: (a, b) => {
    return Promise.resolve(openDialogRes);
  },
};
const sio = settingsIo.createSettingsIo({
  dialog: fakeDialog,
  defaultDir: tmpRoot,
  now: () => new Date(2026, 11, 16, 9, 5, 7),
});
function check(section, name, ok, detail) {
  results.push({ section: section, name: name, ok: !!ok });
  if (!ok) failed++;
  console.log((ok ? 'PASS ' : 'FAIL ') + '[' + section + '] ' + name + (ok || !detail ? '' : '  · ' + detail));
}
function sec(no, title) {
  console.log('\n--- ' + no + '. ' + title + ' ---');
}
function run(js) {
  return win.webContents.executeJavaScript(js, true);
}
const H = require('./smoke-dom').create(run);
const { sleep, waitFor, dialogTitle, dialogText, dialogError, click, press, pressTreeTool, pressDirAction, treeNames, activeTreeName, dirPaths, selectedDirPath, setInput, clickDialogPrimary, clickDialogCancel, dialogClosed } = H;
function diskData() {
  return JSON.parse(fs.readFileSync(inst.file, 'utf8'));
}
function diskSettings() {
  return diskData().settings;
}
function makeFile(name, obj) {
  const file = path.join(tmpRoot, name);
  fs.writeFileSync(file, typeof obj === 'string' ? obj : JSON.stringify(obj), 'utf8');
  return file;
}
function importFileObj(settings) {
  return {
    kind: 'workbench-settings',
    version: 2,
    exportedAt: '2026-12-16T10:00:00.000Z',
    settings: settings,
  };
}
// ---------------- DOM 辅助 ----------------
async function bootWindow() {
  win = new BrowserWindow({
    width: 1360,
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
  return !!(await waitFor(
    async () => run("!!(window.Workbench && window.Workbench.kernel && document.querySelector('#nav .nav-item'))"),
    15000
  ));
}
function missingTagRows() {
  return run("[].slice.call(document.querySelectorAll('.np-tag-row.is-missing')).map(function(r){ return r.dataset.tag; })");
}
function cfgMsg() {
  return run("(function(){ var n = document.querySelector('.cfg-msg'); return n ? n.textContent : ''; })()");
}
async function openSettings() {
  await run("window.Workbench.kernel.open('settings')");
  const ready = await waitFor(async () => run("!!document.querySelector('.st-sec') && !!document.querySelector('.st-explorer .ex-list') && !!document.querySelector('.st-explorer .ex-detail') && !!document.querySelector('.t16949-sec') && !!document.querySelector('.np-sec') && !!document.querySelector('.cfg-sec')"), 8000);
  await waitFor(async () => run("(function(){ var n = document.querySelector('.np-count'); return !!n && n.textContent.indexOf('正在读取') === -1; })()"), 4000);
  return ready;
}
function preservedOk() {
  const d = diskData();
  return (
    JSON.stringify(d.settings.mindmap) === JSON.stringify({ currentColor: '#123456', normalColor: '#abcdef' }) &&
    JSON.stringify(d.settings.project) === JSON.stringify({ dockOrder: ['settings', 'project'] }) &&
    d.layout.home.panels.mindmap.height === 640 &&
    Array.isArray(d.projects) && d.projects.length === 1 && d.projects[0].id === 'p1' && d.activeProjectId === 'p1'
  );
}
// ---------------- 目录树弹窗流程 ----------------
async function addDir(parentRel, name) {
  const clicked = parentRel ? await pressDirAction(parentRel, '.st-add-sub') : await press('.st-tool-add-root');
  if (!clicked) return false;
  if (!(await waitFor(async () => (await dialogTitle()) === (parentRel ? '添加子目录' : '添加根目录'), 4000))) return false;
  await setInput('.wb-dialog .st-dir-input', name);
  await clickDialogPrimary();
  return !!(await dialogClosed());
}
async function renameDir(rel, newLeaf) {
  if (!(await pressDirAction(rel, '.st-rename-dir'))) return false;
  if (!(await waitFor(async () => (await dialogTitle()) === '重命名目录', 4000))) return false;
  await setInput('.wb-dialog .st-dir-input', newLeaf);
  await clickDialogPrimary();
  return !!(await dialogClosed());
}
async function deleteDir(rel) {
  if (!(await pressDirAction(rel, '.st-del-dir'))) return false;
  if (!(await waitFor(async () => (await dialogTitle()) === '删除目录', 4000))) return false;
  await clickDialogPrimary();
  return !!(await dialogClosed());
}
async function renameTreeViaUi(oldName, newName) {
  if (!(await waitFor(async () => (await treeNames()).indexOf(oldName) !== -1, 4000))) return false;
  if (!(await pressTreeTool(oldName, '.st-tool-rename'))) return false;
  if (!(await waitFor(async () => (await dialogTitle()) === '重命名目录树', 4000))) return false;
  await setInput('.wb-dialog .st-name-input', newName);
  await clickDialogPrimary();
  return !!(await dialogClosed());
}
async function deleteTreeViaUi(name) {
  if (!(await pressTreeTool(name, '.st-tool-delete'))) return false;
  if (!(await waitFor(async () => (await dialogTitle()) === '删除目录树', 4000))) return false;
  await clickDialogPrimary();
  return !!(await dialogClosed());
}
async function uploadDialog(res) {
  pickFolderRes = res;
  if (!(await press('.st-upload'))) return null;
  if (!(await waitFor(async () => (await dialogTitle()) === '上传本地文件夹', 4000))) return null;
  return run("document.querySelector('.wb-dialog .st-name-input').value");
}
async function importViaUi(file) {
  openDialogRes = { canceled: false, filePaths: [file] };
  return click('.cfg-import');
}
async function saveClick() {
  return click('.set-foot .btn-primary');
}
function footClick(index) {
  return run(`(function(){ var b = document.querySelectorAll('.set-foot button')[${index}]; if (!b) return false; b.click(); return true; })()`);
}
function clickPickRowByName(name, selector, toggleRadio) {
  return run(`(function(){
    var row = [].slice.call(document.querySelectorAll('.cfg-pick-row')).filter(function(r){
      var n = r.querySelector('.cfg-pick-name'); return n && n.textContent === ${JSON.stringify(name)};
    })[0];
    if (!row) return false;
    var n = row.querySelector(${JSON.stringify(selector)});
    if (!n) return false;
    if (${JSON.stringify(toggleRadio ? 'check' : 'click')} === 'check') {
      if (${JSON.stringify(!!toggleRadio)} && n.checked) return true;
      if (!n.checked && selector === '.cfg-pick-check') { n.click(); return true; }
      n.click(); return true;
    }
    n.click(); return true;
  })()`);
}
// 专用：设置/取消勾选（按当前 checked 翻转）
function togglePick(name) {
  return run(`(function(){
    var row = [].slice.call(document.querySelectorAll('.cfg-pick-row')).filter(function(r){
      var n = r.querySelector('.cfg-pick-name'); return n && n.textContent === ${JSON.stringify(name)};
    })[0];
    if (!row) return false;
    row.querySelector('.cfg-pick-check').click();
    return true;
  })()`);
}
function selectActive(name) {
  return run(`(function(){
    var row = [].slice.call(document.querySelectorAll('.cfg-pick-row')).filter(function(r){
      var n = r.querySelector('.cfg-pick-name'); return n && n.textContent === ${JSON.stringify(name)};
    })[0];
    if (!row) return false;
    var r = row.querySelector('.cfg-pick-active');
    r.click();
    return !!r.checked;
  })()`);
}
function pickInfo() {
  return run(`[].slice.call(document.querySelectorAll('.cfg-pick-row')).map(function(r){
    return { name: (r.querySelector('.cfg-pick-name') || {}).textContent || '', source: r.dataset.source,
      checked: !!r.querySelector('.cfg-pick-check').checked, active: !!r.querySelector('.cfg-pick-active').checked,
      meta: (r.querySelector('.cfg-pick-meta') || {}).textContent || '' };
  })`);
}
// ---------------- 主流程 ----------------
app.whenReady().then(mainFlow).catch((e) => {
  console.log('FAIL [流程] 冒烟脚本执行异常 · ' + (e && e.stack ? e.stack : e));
  failed++;
  finish();
});
async function mainFlow() {
  const S0 = '0 环境';
  const S1 = '1 目录树编辑';
  const S2 = '2 上传/校验/缺路径阻止保存';
  const S3 = '3 导入：同结构改名';
  const S4 = '4 导入：新结构追加与取消';
  const S5 = '5 导入：超 3 棵 3 选与预设重选';
  const S6 = '6 导出与坏文件';
  const S7 = '7 恢复默认与卸载清理';
  sec('0', '环境准备');
  check(S0, '数据目录指向临时根（不写真实数据）', path.resolve(process.env.WB_DATA_DIR).indexOf(path.resolve(tmpRoot)) === 0, process.env.WB_DATA_DIR);
  const booted = await bootWindow();
  check(S0, '窗口就绪且内核已启动', booted);
  if (!booted) return finish();
  const mounted = await openSettings();
  check(S0, '设置页三个区块均出现（预设 / 标准目录树 / 配置文件）', mounted);
  if (!mounted) return finish();
  check(S0, '默认单棵 Default 目录树 45 个目录且当前生效', JSON.stringify(await treeNames()) === JSON.stringify(['Default']) && (await activeTreeName()) === 'Default' && (await dirPaths()).length === 45, JSON.stringify(await treeNames()));
  check(S0, '初始预设两个标签不标红（默认树包含路径）', (await missingTagRows()).length === 0 && (await run("document.querySelector('.np-path-warn').hidden")) === true);
  // ---- 资源管理器结构：顶部图标工具条 + 左树右详情双栏 ----
  const exShape = await run(`(function(){
    var sec = document.querySelector('.st-explorer');
    var tools = [].slice.call(document.querySelectorAll('.st-toolbar .ex-tool'));
    var imgs = tools.map(function(b){ return b.querySelector('img.ex-ico'); });
    var ico = imgs[0] ? getComputedStyle(imgs[0]) : null;
    var body = getComputedStyle(document.querySelector('.st-explorer .ex-body'));
    return {
      hasList: !!document.querySelector('.st-explorer .ex-list .ex-tree'),
      hasDetail: !!document.querySelector('.st-explorer .ex-detail'),
      toolCount: tools.length,
      toolActs: tools.map(function(b){ return b.dataset.act; }),
      toolIconsOk: imgs.every(function(im){ return !!im && im.getAttribute('src').indexOf('../assets/icons/') === 0 && im.naturalWidth > 0; }),
      toolTextEmpty: tools.every(function(b){ return b.textContent.trim() === ''; }),
      inlineSvg: sec.querySelectorAll('svg').length,
      icoW: ico ? ico.width : '',
      icoH: ico ? ico.height : '',
      display: body.display,
      cols: body.gridTemplateColumns.split(' ').length,
      detailTitle: (document.querySelector('.st-detail .st-detail-title') || {}).textContent || '',
      detailActiveBadge: !!document.querySelector('.st-detail .np-badge'),
    };
  })()`);
  check(S0, '顶部图标工具条 5 个纯图标按钮（添加根/上传/生效/重命名/删除），无内联 SVG', exShape.toolCount === 5 && exShape.toolActs.join(',') === 'st-add-root,st-upload,st-activate,st-rename,st-delete' && exShape.toolIconsOk && exShape.toolTextEmpty && exShape.inlineSvg === 0, JSON.stringify(exShape));
  check(S0, '左树右详情双栏布局且右侧默认显示 Default 详情', exShape.hasList && exShape.hasDetail && exShape.display === 'grid' && exShape.cols === 2 && exShape.detailTitle === 'Default' && exShape.detailActiveBadge, JSON.stringify({ display: exShape.display, cols: exShape.cols, detailTitle: exShape.detailTitle }));
  check(S0, '资源管理器图标统一 20px 显示（源图 512 / 描边 38px）', exShape.icoW === '20px' && exShape.icoH === '20px', exShape.icoW + '×' + exShape.icoH);
  // 展开树：点击目录节点选中，右侧变目录详情与子项列表；再切回树根
  await press('.st-dir-node[data-path="2_WIP"] .ex-node-main');
  const dirSel = await run(`(function(){
    var n = document.querySelector('.st-dir-node.is-selected');
    var title = (document.querySelector('.st-detail .st-detail-title') || {}).textContent || '';
    var meta = (document.querySelector('.st-detail .ex-meta') || {}).textContent || '';
    return { path: n ? n.dataset.path : '', title: title, meta: meta, children: document.querySelectorAll('.st-detail .ex-child').length, hasAddSub: !!document.querySelector('.st-detail .st-add-sub') };
  })()`);
  check(S0, '点左侧目录节点：选中高亮，右侧显示目录详情 / 路径 / 子目录数量 / 添加子目录入口（不再渲染与左侧重复的子目录列表）', dirSel.path === '2_WIP' && dirSel.title === '2_WIP' && dirSel.meta.indexOf('2_WIP') !== -1 && dirSel.meta.indexOf('子目录') !== -1 && dirSel.meta.indexOf('7 个') !== -1 && dirSel.children === 0 && dirSel.hasAddSub, JSON.stringify(dirSel));
  const listScroll = await run(`(function(){
    var body = document.querySelector('.st-explorer .ex-body');
    var list = document.querySelector('.st-explorer .ex-list');
    var tree = document.querySelector('.st-explorer .ex-tree');
    var cs = getComputedStyle(tree);
    tree.scrollTop = 80;
    return { rows: getComputedStyle(body).gridTemplateRows, listMinH: getComputedStyle(list).minHeight, overflowY: cs.overflowY, scrollH: tree.scrollHeight, clientH: tree.clientHeight, top: tree.scrollTop };
  })()`);
  check(S0, '左侧目录树独立滚动：外框定高后左树可纵向滚动（不被裁切），滚动生效', listScroll.rows !== 'none' && listScroll.overflowY === 'auto' && listScroll.scrollH > listScroll.clientH + 40 && listScroll.top > 0, JSON.stringify(listScroll));
  await run("document.querySelector('.st-explorer .ex-tree').scrollTop = 0; true");
  await press('.st-tree .st-tree-node .ex-node-main');
  await waitFor(async () => (await selectedDirPath()) === '', 3000);
  // 折叠 / 展开树根
  await press('.st-tree .st-tree-node .st-toggle');
  await sleep(120);
  const collapsedCount = await run("document.querySelectorAll('.st-dir-node').length");
  await press('.st-tree .st-tree-node .st-toggle');
  await sleep(120);
  const expandedCount = await run("document.querySelectorAll('.st-dir-node').length");
  check(S0, '树根 chevron 可折叠 / 展开目录分支（45 → 0 → 45）', collapsedCount === 0 && expandedCount === 45, collapsedCount + ' → ' + expandedCount);
  // ---- 段 1：目录树编辑（草稿，不落盘）----
  sec('1', '目录树编辑');
  const addedSub = await addDir('2_WIP', 'TestSub');
  const afterSub = await dirPaths();
  check(S1, '在 2_WIP 下添加子目录 2_WIP/TestSub', addedSub && afterSub.indexOf('2_WIP/TestSub') !== -1 && afterSub.length === 46, JSON.stringify(afterSub.length));
  const addedDeep = await addDir('2_WIP/TestSub', 'Deep');
  const afterDeep = await dirPaths();
  check(S1, '在子目录下继续添加子目录（自动补父目录）', addedDeep && afterDeep.indexOf('2_WIP/TestSub/Deep') !== -1 && afterDeep.length === 47);
  const renamed = await renameDir('2_WIP/TestSub', 'RenamedSub');
  const afterRename = await dirPaths();
  check(S1, '重命名目录：子孙前缀自动联动', renamed && afterRename.indexOf('2_WIP/RenamedSub') !== -1 && afterRename.indexOf('2_WIP/RenamedSub/Deep') !== -1 && afterRename.indexOf('2_WIP/TestSub') === -1 && afterRename.indexOf('2_WIP/TestSub/Deep') === -1, JSON.stringify(afterRename.filter((p) => p.indexOf('Renamed') !== -1)));
  // 目录重命名时当前生效树的预设标签路径自动跟随（再改回原名，不影响后续用例）
  const tagPathText = () => run("(function(){ var r=document.querySelector('.np-tag-row[data-tag=\"设计2D\"] .np-tag-path'); return r ? r.textContent : ''; })()");
  const renamedRef = await renameDir('2_WIP/01_2D', '01_2D_FOLLOW');
  const followText = await tagPathText();
  const followMissing = await run("document.querySelectorAll('.np-tag-row.is-missing').length");
  const renamedBack = await renameDir('2_WIP/01_2D_FOLLOW', '01_2D');
  const backText = await tagPathText();
  check(S1, '重命名当前生效树目录时预设标签路径自动跟随新目录名（不标红缺路径），再改回原名同样跟随', !!renamedRef && followText === '2_WIP/01_2D_FOLLOW' && followMissing === 0 && !!renamedBack && backText === '2_WIP/01_2D', JSON.stringify({ followText, followMissing, backText }));
  const badRename = await (async function () {
    if (!(await pressDirAction('2_WIP/RenamedSub', '.st-rename-dir'))) return '';
    await waitFor(async () => (await dialogTitle()) === '重命名目录', 4000);
    await setInput('.wb-dialog .st-dir-input', '../bad');
    await clickDialogPrimary();
    const err = await dialogError();
    await clickDialogCancel();
    await dialogClosed();
    return err;
  })();
  check(S1, '目录重命名非法名称在弹窗内被拒', badRename.indexOf('不合法') !== -1 || badRename.indexOf('斜杠') !== -1, badRename);
  const deletedSub = await deleteDir('2_WIP/RenamedSub');
  const afterDelete = await dirPaths();
  check(S1, '删除目录连带删除子树', deletedSub && afterDelete.length === 45 && afterDelete.indexOf('2_WIP/RenamedSub') === -1 && afterDelete.indexOf('2_WIP/RenamedSub/Deep') === -1 && afterDelete.indexOf('2_WIP') !== -1);
  const diskBeforeSave = diskSettings();
  check(S1, '编辑只改草稿：磁盘 standardTrees 仍是单棵默认树', diskBeforeSave.standardTrees.trees.length === 1 && diskBeforeSave.standardTrees.trees[0].dirs.length === 45, diskBeforeSave.standardTrees.trees.length);
  // ---- 段 2：树名校验 / 上传 / 3 棵上限 / 切换生效树 / 缺路径阻止保存 ----
  sec('2', '上传/校验/缺路径阻止保存');
  await pressTreeTool('Default', '.st-tool-rename');
  await waitFor(async () => (await dialogTitle()) === '重命名目录树', 4000);
  await setInput('.wb-dialog .st-name-input', '2Bad');
  await clickDialogPrimary();
  const badTreeNameErr = await waitFor(async () => (await dialogError()).length > 0, 3000);
  const errTreeText = await dialogError();
  await clickDialogCancel();
  await dialogClosed();
  check(S2, '树名非法（数字开头）被拒且留在弹窗提示', !!badTreeNameErr && errTreeText.indexOf('字母') !== -1 && JSON.stringify(await treeNames()) === JSON.stringify(['Default']), errTreeText);
  const minePrefill = await uploadDialog({ ok: true, name: 'Mine', dirs: ['a', 'a/b', 'x'], stats: { dirCount: 3, depth: 2, skippedCount: 0, truncated: false }, skipped: [] });
  await clickDialogPrimary();
  const mineAppeared = await waitFor(async () => (await treeNames()).join(',') === 'Default,Mine', 5000);
  check(S2, '上传先弹命名弹窗并预填 Mine，确认后新增第二棵树（dirs 3）', minePrefill === 'Mine' && mineAppeared && (await dirPaths()).join(',') === 'a,a/b,x', JSON.stringify({ minePrefill, names: await treeNames() }));
  check(S2, '上传新增树不抢当前生效（仍为 Default）', (await activeTreeName()) === 'Default');
  const cnPrefill = await uploadDialog({ ok: true, name: '中文树', dirs: ['q'] });
  await setInput('.wb-dialog .st-name-input', '2Bad');
  await clickDialogPrimary();
  const cnBadErr = await waitFor(async () => (await dialogError()).length > 0, 3000);
  const cnErrText = await dialogError();
  const cnOpen = (await dialogTitle()) === '上传本地文件夹' && (await treeNames()).length === 2;
  await clickDialogCancel();
  await dialogClosed();
  check(S2, '中文文件夹名先弹命名弹窗（预填为空）；非法名被拦截，取消不新增', cnPrefill === '' && !!cnBadErr && cnErrText.indexOf('字母') !== -1 && cnOpen && (await treeNames()).join(',') === 'Default,Mine', cnErrText);
  const dupPrefill = await uploadDialog({ ok: true, name: 'MineDup', dirs: ['X', 'A/B'] });
  await clickDialogPrimary();
  const dupStructMsg = await waitFor(async () => (await dialogError()).indexOf('结构完全相同') !== -1, 3000);
  const dupErrText = await dialogError();
  await clickDialogCancel();
  await dialogClosed();
  check(S2, '上传结构重复（顺序/大小写不同）被拦截且不新增', dupPrefill === 'MineDup' && !!dupStructMsg && (await treeNames()).length === 2, dupErrText);
  pickFolderRes = { ok: false, error: 'empty-tree' };
  await press('.st-upload');
  const emptyMsg = await waitFor(async () => (await run("document.querySelector('.st-msg').textContent")).indexOf('没有可用子目录') !== -1, 4000);
  check(S2, '上传空文件夹被拒并给出可读原因（不弹命名框）', !!emptyMsg && (await treeNames()).length === 2 && (await run("document.querySelectorAll('.wb-dialog').length")) === 0, await run("document.querySelector('.st-msg').textContent"));
  const cnThirdPrefill = await uploadDialog({ ok: true, name: '中文树', dirs: ['t1', 't1/t2'] });
  await setInput('.wb-dialog .st-name-input', 'Third');
  await clickDialogPrimary();
  const threeReady = await waitFor(async () => (await treeNames()).join(',') === 'Default,Mine,Third', 5000);
  const uploadDisabled = await run("document.querySelector('.st-upload').disabled");
  const uploadHint = await run("document.querySelector('.st-upload-hint').textContent");
  check(S2, '中文文件夹名输入合法英文名 Third 后新增第三棵树；达 3 棵上限：上传按钮禁用并提示', cnThirdPrefill === '' && threeReady && uploadDisabled === true && uploadHint.indexOf('上限') !== -1, uploadHint);
  // 树名重名（大小写不敏感）与合法改名
  await pressTreeTool('Mine', '.st-tool-rename');
  await waitFor(async () => (await dialogTitle()) === '重命名目录树', 4000);
  await setInput('.wb-dialog .st-name-input', 'DEFAULT');
  await clickDialogPrimary();
  const dupTreeErr = await waitFor(async () => (await dialogError()).length > 0, 3000);
  const dupTreeText = await dialogError();
  await setInput('.wb-dialog .st-name-input', 'MineA');
  await clickDialogPrimary();
  await dialogClosed();
  const renamedOk = await waitFor(async () => (await treeNames()).join(',') === 'Default,MineA,Third', 5000);
  check(S2, '树名重名（大小写不敏感）被拒；改为合法名成功', !!dupTreeErr && dupTreeText.indexOf('同名') !== -1 && renamedOk, dupTreeText);
  const backMine = await renameTreeViaUi('MineA', 'Mine');
  check(S2, '树重命名可改回 Mine', backMine && (await treeNames()).join(',') === 'Default,Mine,Third');
  // 切换生效树 → 预设缺路径标红、保存被阻止
  await pressTreeTool('Mine', '.st-tool-activate');
  const activated = await waitFor(async () => (await activeTreeName()) === 'Mine', 4000);
  const missing = await waitFor(async () => (await missingTagRows()).length === 2, 4000);
  const warnText = await run("document.querySelector('.np-path-warn').textContent");
  const warnHidden = await run("document.querySelector('.np-path-warn').hidden");
  const countText = await run("document.querySelector('.np-count').textContent");
  check(S2, '切换生效树后预设标签标红并列出受影响标签', !!activated && !!missing && warnHidden === false && warnText.indexOf('设计2D') !== -1 && warnText.indexOf('需求资料') !== -1 && countText.indexOf('缺少路径的标签 2') !== -1, warnText);
  await saveClick();
  const saveErrShown = await waitFor(async () => {
    return run("(function(){ var n = document.querySelectorAll('.set-warn'); for (var i=0;i<n.length;i++){ if(!n[i].hidden && n[i].textContent.indexOf('不在当前生效目录树') !== -1) return n[i].textContent; } return ''; })()");
  }, 4000);
  const statusBlocked = await run("document.querySelector('.set-status').textContent");
  const diskBlocked = diskSettings();
  check(S2, '缺路径时保存被阻止并写明受影响标签，磁盘未改', !!saveErrShown && saveErrShown.indexOf('设计2D') !== -1 && saveErrShown.indexOf('需求资料') !== -1 && statusBlocked === '保存失败' && diskBlocked.standardTrees.trees.length === 1 && diskBlocked.standardTrees.activeId === 'default', String(saveErrShown));
  await pressTreeTool('Default', '.st-tool-activate');
  await waitFor(async () => (await activeTreeName()) === 'Default', 4000);
  const clearedMissing = await waitFor(async () => (await missingTagRows()).length === 0 && (await run("document.querySelector('.np-path-warn').hidden")) === true, 4000);
  check(S2, '切回包含路径的 Default 后标红消失、警告清空', !!clearedMissing);
  const caseRenamed = await renameDir('2_WIP', '2_wip');
  const caseDirs = await dirPaths();
  const caseMissing = await waitFor(async () => (await missingTagRows()).length === 0 && (await run("document.querySelector('.np-path-warn').hidden")) === true, 4000);
  check(S2, '仅改目录大小写（2_WIP→2_wip）后原预设标签仍有效不标红', caseRenamed && caseDirs.indexOf('2_wip/01_2D') !== -1 && caseDirs.indexOf('2_WIP') === -1 && caseDirs.length === 45 && !!caseMissing, JSON.stringify(caseDirs.filter((p) => p.indexOf('2_') === 0)));
  await saveClick();
  const savedTrees = await waitFor(() => {
    const st = diskSettings().standardTrees;
    return st.trees.length === 3 && st.trees.map((t) => t.name).join(',') === 'Default,Mine,Third' && st.activeId === 'default' ? st : null;
  }, 8000);
  check(S2, '保存落盘 3 棵树与生效树（编辑后的目录，含仅改大小写的目录）', !!savedTrees && savedTrees.trees[0].dirs.length === 45 && savedTrees.trees[0].dirs.indexOf('2_WIP/TestSub') === -1 && savedTrees.trees[0].dirs.indexOf('2_wip/01_2D') !== -1 && JSON.stringify(savedTrees.trees[1].dirs) === JSON.stringify(['a', 'a/b', 'x']) && JSON.stringify(savedTrees.trees[2].dirs) === JSON.stringify(['t1', 't1/t2']), JSON.stringify(savedTrees && savedTrees.trees.map((t) => [t.name, t.dirs.length])));
  check(S2, '保存状态为已保存', (await run("document.querySelector('.set-status').textContent")) === '已保存');
  await pressTreeTool('Default', '.st-tool-delete');
  const delActiveMsg = await waitFor(async () => (await run("document.querySelector('.st-msg').textContent")).indexOf('当前生效') !== -1, 3000);
  check(S2, '不能删除当前生效树（提示先另选）', !!delActiveMsg && (await treeNames()).length === 3, await run("document.querySelector('.st-msg').textContent"));
  const delThird = await deleteTreeViaUi('Third');
  const afterDelPending = await waitFor(async () => (await treeNames()).join(',') === 'Default,Mine', 4000);
  check(S2, '删除非生效树只改草稿：磁盘仍是 3 棵', delThird && afterDelPending && diskSettings().standardTrees.trees.length === 3, JSON.stringify(await treeNames()));
  const attr = (name) => run(`document.documentElement.getAttribute(${JSON.stringify(name)})`);
  const schemeBefore = await attr('data-scheme');
  const themeBefore = await attr('data-theme');
  const brandBefore = await run("(document.querySelector('.brand-text strong') || {}).textContent || ''");
  await setInput('input.set-input:not(.is-num)', '临时预览名');
  const colorChanged = await run("(function(){ var b = document.querySelector('.set-scheme-card[data-scheme=\"b\"]'); if (!b) return false; b.click(); return true; })()");
  const previewChanged = (await attr('data-scheme')) === 'b' && (await run("document.querySelector('.brand-text strong').textContent")) === '临时预览名';
  await footClick(1);
  const discarded = await waitFor(async () => (await treeNames()).join(',') === 'Default,Mine,Third', 5000);
  const previewRestored = (await attr('data-scheme')) === schemeBefore && (await attr('data-theme')) === themeBefore && (await run("document.querySelector('.brand-text strong').textContent")) === brandBefore && (await run("document.title")) === brandBefore;
  check(S2, '放弃修改立即回滚名称/方案预览并恢复已保存的 3 棵树草稿', !!discarded && colorChanged && previewChanged && previewRestored, JSON.stringify({ discarded, colorChanged, previewChanged, previewRestored, schemeBefore, brandBefore }));
  // ---- 段 3：导入同结构不同名 → 现有改名不新增 ----
  sec('3', '导入：同结构不同名');
  const file1 = makeFile('import1.json', importFileObj({
    appName: '套用名称一',
    appearance: { scheme: 'c', mode: 'dark' },
    standardTrees: {
      trees: [{ id: 'imp1', name: 'Design', dirs: defaultDirs.slice().reverse() }],
      activeId: 'imp1',
    },
    newProjectPreset: {
      sections: [{ name: '前期', dateFolder: true, tags: [
        { name: '需求', index: 'req_docs', path: '1_INCOMING_DATA' },
        { name: '设计', index: 'design_2d', path: '2_WIP/01_2D' },
      ] }],
    },
  }));
  await importViaUi(file1);
  const sumShown = await waitFor(async () => (await dialogTitle()) === '确认套用设置', 5000);
  const sumText1 = await dialogText();
  check(S3, '同结构不同名走摘要确认（改名提示、不新增）', !!sumShown && sumText1.indexOf('套用名称一') !== -1 && sumText1.indexOf('夜鼠尾草 · 深色') !== -1 && sumText1.indexOf('Default → Design') !== -1 && sumText1.indexOf('新增目录树') === -1 && sumText1.indexOf('Design、Mine、Third') !== -1 && sumText1.indexOf('版块 1 个 · 标签 2 个') !== -1, sumText1);
  await clickDialogPrimary();
  const applied1 = await waitFor(() => {
    const s = diskSettings();
    return s.appName === '套用名称一' && s.standardTrees.trees[0].name === 'Design' ? s : null;
  }, 8000);
  check(S3, '确认后落盘：现有 Default 改名 Design 保留 id、不新增树', !!applied1 && applied1.standardTrees.trees.length === 3 && applied1.standardTrees.trees[0].id === 'default' && applied1.standardTrees.trees[0].name === 'Design' && applied1.standardTrees.activeId === 'default', JSON.stringify(applied1 && applied1.standardTrees));
  check(S3, '外观/预设/名称一并覆盖，其它设置与项目保留', !!applied1 && applied1.appearance.scheme === 'c' && applied1.appearance.mode === 'dark' && applied1.newProjectPreset.sections[0].name === '前期' && preservedOk());
  const ui1 = await waitFor(async () => {
    const names = await treeNames();
    return names.join(',') === 'Design,Mine,Third' && (await activeTreeName()) === 'Design';
  }, 4000);
  const nameVal = await run("(function(){ var i = document.querySelector('input.set-input:not(.is-num)'); return i ? i.value : ''; })()");
  const cfgOk1 = (await cfgMsg()).indexOf('已套用设置文件') !== -1;
  check(S3, '套用后设置页表单/树区/预设/消息同步刷新', !!ui1 && nameVal === '套用名称一' && cfgOk1 && (await attr('data-scheme')) === 'c' && (await attr('data-theme')) === 'dark' && (await run("[].slice.call(document.querySelectorAll('.np-card')).map(function(c){return c.dataset.name;}).join(',')")) === '前期', nameVal);
  await saveClick();
  await waitFor(async () => (await run("document.querySelector('.set-status').textContent")) === '已保存', 5000);
  check(S3, '套用后再保存不会盖回旧设置', diskSettings().appName === '套用名称一' && diskSettings().standardTrees.trees[0].name === 'Design' && preservedOk());
  // ---- 段 4：直接新增新结构（≤3）与取消/坏文件 ----
  sec('4', '导入：新结构追加与取消');
  const delThird2 = await deleteTreeViaUi('Third');
  await waitFor(async () => (await treeNames()).join(',') === 'Design,Mine', 4000);
  await saveClick();
  const saved2 = await waitFor(() => (diskSettings().standardTrees.trees.length === 2 ? diskSettings().standardTrees : null), 6000);
  check(S4, '删除 Third 并保存后磁盘 2 棵树', delThird2 && !!saved2 && saved2.trees.map((t) => t.name).join(',') === 'Design,Mine');
  const file2 = makeFile('import2.json', importFileObj({
    appName: '套用名称二',
    appearance: { scheme: 'd', mode: 'system' },
    standardTrees: {
      trees: [{ id: 'imp2', name: 'NewOne', dirs: ['n', 'n/x'] }],
      activeId: 'imp2',
    },
    newProjectPreset: {
      sections: [{ name: '新块', dateFolder: false, tags: [{ name: '新建标签', index: 'new_idx', path: 'n/x' }] }],
    },
  }));
  await importViaUi(file2);
  const sumShown2 = await waitFor(async () => (await dialogTitle()) === '确认套用设置', 5000);
  const sumText2 = await dialogText();
  check(S4, '新结构 ≤3 棵走摘要确认（含新增提示）', !!sumShown2 && sumText2.indexOf('新增目录树') !== -1 && sumText2.indexOf('NewOne') !== -1 && sumText2.indexOf('套用名称二') !== -1 && sumText2.indexOf('版块 1 个 · 标签 1 个') !== -1, sumText2);
  await clickDialogPrimary();
  const applied2 = await waitFor(() => {
    const s = diskSettings();
    return s.appName === '套用名称二' && s.standardTrees.trees.length === 3 ? s : null;
  }, 8000);
  const newTree = applied2 ? applied2.standardTrees.trees.filter((t) => t.name === 'NewOne')[0] : null;
  check(S4, '新结构按导入名追加（id 走 uid("tree")、生效树映射到新树）', !!applied2 && applied2.standardTrees.trees.map((t) => t.name).join(',') === 'Design,Mine,NewOne' && !!newTree && newTree.id.indexOf('tree_') === 0 && applied2.standardTrees.activeId === newTree.id && JSON.stringify(newTree.dirs) === JSON.stringify(['n', 'n/x']) && applied2.newProjectPreset.sections[0].tags[0].path === 'n/x', JSON.stringify(applied2 && applied2.standardTrees));
  check(S4, '新结构追加后其它设置/项目保留', preservedOk());
  const beforeCancel = JSON.stringify(diskData());
  openDialogRes = { canceled: true };
  await click('.cfg-import');
  const cancelMsg = await waitFor(async () => (await cfgMsg()).indexOf('已取消导入') !== -1, 4000);
  check(S4, '打开框取消 → 提示已取消且数据不变', !!cancelMsg && JSON.stringify(diskData()) === beforeCancel);
  await importViaUi(file2);
  const sumCancel = await waitFor(async () => (await dialogTitle()) === '确认套用设置', 5000);
  await clickDialogCancel();
  await dialogClosed();
  check(S4, '摘要确认弹窗取消 → 不改数据', !!sumCancel && (await cfgMsg()).indexOf('已取消导入') !== -1 && JSON.stringify(diskData()) === beforeCancel);
  // ---- 段 5：超 3 棵 → 3 选弹窗 + 预设冲突阻止/改选通过 ----
  sec('5', '导入：超 3 棵 3 选与预设重选');
  const file3 = makeFile('import3.json', importFileObj({
    appName: '套用名称三',
    appearance: { scheme: 'b', mode: 'light' },
    standardTrees: {
      trees: [
        { id: 'io1', name: 'Design', dirs: defaultDirs.slice() },
        { id: 'io2', name: 'Extra', dirs: ['e', 'e/f'] },
        { id: 'io3', name: 'Other', dirs: ['o', 'o/g'] },
      ],
      activeId: 'io3',
    },
    newProjectPreset: {
      sections: [{ name: '其它', dateFolder: false, tags: [{ name: '其它标签', index: 'other_idx', path: 'o/g' }] }],
    },
  }));
  await importViaUi(file3);
  const pickShown = await waitFor(async () => (await dialogTitle()) === '保留 3 棵目录树', 5000);
  const info0 = await pickInfo();
  check(S5, '合并后 5 棵候选进入 3 选弹窗（3 现有 + 2 导入）', !!pickShown && info0.length === 5 && info0.filter((r) => r.source === 'existing').length === 3 && info0.filter((r) => r.source === 'imported').length === 2, JSON.stringify(info0));
  check(S5, '候选显示目录数/来源，默认生效树为导入生效树 Other', info0.filter((r) => r.name === 'Other')[0].active === true && info0.filter((r) => r.name === 'Other')[0].meta.indexOf('导入') !== -1 && info0.filter((r) => r.name === 'Design')[0].meta.indexOf('现有') !== -1 && info0.filter((r) => r.name === 'Extra')[0].meta.indexOf('2 个目录') !== -1, JSON.stringify(info0));
  await clickDialogPrimary();
  const noneErr = await waitFor(async () => (await dialogError()).length > 0, 3000);
  const noneErrText = await dialogError();
  check(S5, '未勾满 3 棵被拦截并留在弹窗', !!noneErr && noneErrText.indexOf('恰好保留 3') !== -1, noneErrText);
  await togglePick('Design');
  await togglePick('Mine');
  await togglePick('NewOne');
  await togglePick('Extra');
  await clickDialogPrimary();
  const fourErr = await waitFor(async () => (await dialogError()).indexOf('当前已选 4') !== -1, 3000);
  const fourErrText = await dialogError();
  check(S5, '勾 4 棵被拦截（必须恰好 3 棵）', !!fourErr, fourErrText);
  await togglePick('Extra');
  await clickDialogPrimary();
  const activeErr = await waitFor(async () => (await dialogError()).indexOf('生效树') !== -1 || (await dialogError()).indexOf('保留的目录树作为生效树') !== -1, 3000);
  const activeErrText = await dialogError();
  check(S5, '生效树不在保留 3 棵之中被拦截', !!activeErr, activeErrText);
  await selectActive('NewOne');
  await clickDialogPrimary();
  const missErr = await waitFor(async () => (await dialogError()).indexOf('o/g') !== -1, 3000);
  const missErrText = await dialogError();
  check(S5, '按所选生效树校验预设：缺路径被阻止并写明受影响标签', !!missErr && missErrText.indexOf('其它标签') !== -1 && (await dialogTitle()) === '保留 3 棵目录树', missErrText);
  // 取消选择不改数据
  const beforePickCancel = JSON.stringify(diskData());
  await clickDialogCancel();
  await dialogClosed();
  check(S5, '3 选弹窗取消 → 不改任何数据', (await cfgMsg()).indexOf('已取消导入') !== -1 && JSON.stringify(diskData()) === beforePickCancel);
  // 重开选择并通过：Design + NewOne + Other，生效 Other
  await importViaUi(file3);
  await waitFor(async () => (await dialogTitle()) === '保留 3 棵目录树', 5000);
  await togglePick('Design');
  await togglePick('NewOne');
  await togglePick('Other');
  await selectActive('Other');
  await clickDialogPrimary();
  const applied3 = await waitFor(() => {
    const s = diskSettings();
    return s.appName === '套用名称三' && s.standardTrees.trees.some((t) => t.name === 'Other') ? s : null;
  }, 8000);
  const otherTree = applied3 ? applied3.standardTrees.trees.filter((t) => t.name === 'Other')[0] : null;
  check(S5, '改选包含路径的生效树后套用成功：保留 3 棵（Design/NewOne/Other）', !!applied3 && applied3.standardTrees.trees.map((t) => t.name).join(',') === 'Design,NewOne,Other' && !!otherTree && applied3.standardTrees.activeId === otherTree.id && applied3.newProjectPreset.sections[0].tags[0].path === 'o/g', JSON.stringify(applied3 && applied3.standardTrees));
  check(S5, '3 选套用后其它设置/项目仍保留', preservedOk());
  check(S5, '套用后树区/生效标记同步', (await waitFor(async () => (await activeTreeName()) === 'Other', 4000)) && (await treeNames()).join(',') === 'Design,NewOne,Other');
  // ---- 段 6：导出与坏文件 ----
  sec('6', '导出与坏文件');
  const cleanPath = path.join(tmpRoot, 'export-clean.json');
  exportDialogCalls.length = 0;
  saveDialogRes = { canceled: false, filePath: cleanPath };
  await click('.cfg-export');
  const exportMsg = await waitFor(async () => (await cfgMsg()).indexOf('已导出设置') !== -1, 5000);
  const exportedText = fs.existsSync(cleanPath) ? fs.readFileSync(cleanPath, 'utf8') : '';
  const exportedObj = exportedText ? JSON.parse(exportedText) : {};
  const parsedBack = exportedText ? SF.parseSettingsFile(exportedText) : { ok: false };
  const savedNow = diskSettings();
  check(S6, '导出成功提示路径并写出文件', !!exportMsg && (await cfgMsg()).indexOf(cleanPath) !== -1 && fs.existsSync(cleanPath), await cfgMsg());
  check(S6, '导出默认文件名/文档目录正确（json 过滤）', exportDialogCalls.length === 1 && exportDialogCalls[0].defaultPath === path.join(tmpRoot, 'workbench-settings-20261216-090507.json') && exportDialogCalls[0].filters[0].extensions.join(',') === 'json', JSON.stringify(exportDialogCalls[0]));
  check(S6, '导出内容：kind/version/exportedAt/4 个设置键，不含项目/画布配色/dockOrder/layout', exportedObj.kind === 'workbench-settings' && exportedObj.version === 2 && !isNaN(Date.parse(exportedObj.exportedAt)) && JSON.stringify(Object.keys(exportedObj.settings)) === JSON.stringify(['appName', 'appearance', 'standardTrees', 'newProjectPreset']) && ['"projects"', '"mindmap"', '"dockOrder"', '"layout"'].every((k) => exportedText.indexOf(k) === -1), Object.keys(exportedObj.settings || {}).join(','));
  check(S6, '导出值来自已保存设置且可被严格解析回读', parsedBack.ok === true && exportedObj.settings.appName === savedNow.appName && exportedObj.settings.appName === '套用名称三' && JSON.stringify(exportedObj.settings.appearance) === JSON.stringify(savedNow.appearance) && exportedObj.settings.standardTrees.activeId === savedNow.standardTrees.activeId && JSON.stringify(exportedObj.settings.standardTrees.trees.map((t) => t.name)) === JSON.stringify(['Design', 'NewOne', 'Other']) && exportedObj.settings.newProjectPreset.sections[0].tags[0].path === 'o/g', parsedBack.error || '');
  saveDialogRes = { canceled: true };
  await click('.cfg-export');
  const expCancel = await waitFor(async () => (await cfgMsg()).indexOf('已取消导出') !== -1, 4000);
  check(S6, '保存框取消 → 提示已取消导出且不改设置', !!expCancel && diskSettings().appName === '套用名称三');
  // 未保存修改 → 先确认「保存后再导出？」
  await setInput('input.set-input:not(.is-num)', '导出前改名');
  const dirtyPath = path.join(tmpRoot, 'export-dirty.json');
  saveDialogRes = { canceled: false, filePath: dirtyPath };
  await click('.cfg-export');
  const saveAsk = await waitFor(async () => (await dialogTitle()) === '保存后再导出？', 4000);
  const saveAskText = await dialogText();
  await clickDialogCancel();
  await dialogClosed();
  check(S6, '有未保存修改先弹「保存后再导出？」；取消则中止导出且不保存', !!saveAsk && saveAskText.indexOf('未保存') !== -1 && (await cfgMsg()).indexOf('已取消导出') !== -1 && !fs.existsSync(dirtyPath) && diskSettings().appName === '套用名称三', saveAskText);
  await click('.cfg-export');
  await waitFor(async () => (await dialogTitle()) === '保存后再导出？', 4000);
  await clickDialogPrimary();
  const dirtyExported = await waitFor(() => (fs.existsSync(dirtyPath) && diskSettings().appName === '导出前改名' ? true : null), 8000);
  const dirtyObj = fs.existsSync(dirtyPath) ? JSON.parse(fs.readFileSync(dirtyPath, 'utf8')) : {};
  await waitFor(async () => (await cfgMsg()).indexOf('已导出设置') !== -1, 5000);
  check(S6, '确认后先保存成功再导出，导出内容是新保存值', !!dirtyExported && dirtyObj.settings.appName === '导出前改名' && SF.parseSettingsFile(fs.readFileSync(dirtyPath, 'utf8')).ok === true && (await run("document.querySelector('.set-status').textContent")) === '已保存', JSON.stringify(dirtyObj.settings && dirtyObj.settings.appName));
  saveDialogRes = { canceled: false, filePath: path.join(tmpRoot, 'no-such-dir', 'x.json') };
  await click('.cfg-export');
  const expFail = await waitFor(async () => (await cfgMsg()).indexOf('导出失败') !== -1, 4000);
  check(S6, '导出写文件失败提示可读错误且不改设置', !!expFail && diskSettings().appName === '导出前改名', await cfgMsg());
  // 坏文件 / UTF-16 拒绝
  const beforeBad = JSON.stringify(diskData());
  const badJson = makeFile('bad.json', '{not json');
  await importViaUi(badJson);
  const badJsonMsg = await waitFor(async () => (await cfgMsg()).indexOf('不是有效的 JSON') !== -1, 4000);
  check(S6, '坏 JSON 整份拒绝并提示原因、数据不变', !!badJsonMsg && JSON.stringify(diskData()) === beforeBad && (await run("document.querySelectorAll('.wb-dialog').length")) === 0, await cfgMsg());
  const badVersion = makeFile('bad-ver.json', Object.assign(importFileObj(JSON.parse(JSON.stringify(exportedObj.settings))), { version: 3 }));
  await importViaUi(badVersion);
  const badVerMsg = await waitFor(async () => (await cfgMsg()).indexOf('版本') !== -1, 4000);
  check(S6, '版本不符整份拒绝并提示原因', !!badVerMsg && JSON.stringify(diskData()) === beforeBad, await cfgMsg());
  const badPreset = JSON.parse(JSON.stringify(exportedObj.settings));
  badPreset.newProjectPreset.sections[0].tags[0].path = 'not/in/tree';
  const missingPathFile = makeFile('bad-path.json', importFileObj(badPreset));
  await importViaUi(missingPathFile);
  const badPathMsg = await waitFor(async () => (await cfgMsg()).indexOf('不在生效目录树中') !== -1, 4000);
  check(S6, '预设路径不在文件生效树内整份拒绝并提示', !!badPathMsg && JSON.stringify(diskData()) === beforeBad, await cfgMsg());
  const u16File = path.join(tmpRoot, 'u16.json');
  const validText = fs.readFileSync(cleanPath, 'utf8');
  fs.writeFileSync(u16File, Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(validText, 'utf16le')]));
  await importViaUi(u16File);
  const u16Msg = await waitFor(async () => (await cfgMsg()).indexOf('UTF-16') !== -1, 4000);
  check(S6, 'UTF-16 编码文件明确拒绝并提示用 UTF-8', !!u16Msg && JSON.stringify(diskData()) === beforeBad, await cfgMsg());
  // ---- 段 7：恢复默认重置 Default 并保存 + 卸载清理 ----
  sec('7', '恢复默认与卸载清理');
  await click('.set-foot button');
  const resetShown = await waitFor(async () => (await dialogTitle()) === '恢复默认设置', 4000);
  const resetText = await dialogText();
  check(S7, '恢复默认先确认并提示自定义目录树会被清空', !!resetShown && resetText.indexOf('自定义目录树') !== -1 && resetText.indexOf('Default') !== -1, resetText);
  await clickDialogPrimary();
  const resetDraft = await waitFor(async () => (await treeNames()).join(',') === 'Default' && (await activeTreeName()) === 'Default' && (await dirPaths()).length === 45, 5000);
  const resetNameVal = await run("(function(){ var i = document.querySelector('input.set-input:not(.is-num)'); return i ? i.value : ''; })()");
  const resetCards = await run("document.querySelectorAll('.np-card').length");
  check(S7, '恢复默认草稿：单棵 Default（45 目录）/名称默认/预设清空/提示仅草稿', !!resetDraft && resetNameVal === '工作台' && resetCards === 0 && (await run("document.querySelector('.set-status').textContent")).indexOf('已恢复默认设置') !== -1 && diskSettings().appName === '导出前改名', resetNameVal);
  await saveClick();
  const savedDefault = await waitFor(() => {
    const s = diskSettings();
    return s.appName === '工作台' && s.standardTrees.trees.length === 1 ? s : null;
  }, 8000);
  check(S7, '保存后落盘为单棵 Default 种子树（id default/45 目录/默认配色/空预设）', !!savedDefault && savedDefault.standardTrees.trees[0].id === 'default' && savedDefault.standardTrees.trees[0].name === 'Default' && savedDefault.standardTrees.trees[0].dirs.length === 45 && savedDefault.standardTrees.activeId === 'default' && savedDefault.appearance.scheme === 'a' && savedDefault.appearance.mode === 'light' && savedDefault.newProjectPreset.sections.length === 0, JSON.stringify(savedDefault && savedDefault.standardTrees));
  check(S7, '恢复默认/保存仍保留 mindmap/dockOrder/layout/项目', preservedOk());
  // 未保存修改 + 打开弹窗 → 切走：先弹三按钮守卫（原有重命名弹窗仍在），选不保存并离开后卸载清理
  await setInput('input.set-input:not(.is-num)', '未保存名称');
  await pressTreeTool('Default', '.st-tool-rename');
  const dialogBeforeLeave = await waitFor(async () => (await dialogTitle()) === '重命名目录树', 4000);
  const leaveGuardInfo = () =>
    run("(function(){ var ds=[].slice.call(document.querySelectorAll('.wb-dialog')); var d=ds.filter(function(x){ return (x.querySelector('.wb-dialog-title')||{}).textContent === '离开设置页？'; })[0]; return d ? [].slice.call(d.querySelectorAll('.wb-dialog-foot button')).map(function(b){ return b.textContent.trim(); }) : []; })()");
  await run("window.Workbench.kernel.open('home')");
  const leaveGuardShown = await waitFor(async () => (await leaveGuardInfo()).length > 0, 4000);
  const guardButtons = await leaveGuardInfo();
  check(S7, '有未保存修改离开设置页弹三按钮守卫（继续编辑 / 不保存并离开 / 保存并离开）', !!leaveGuardShown && guardButtons.join(',') === '继续编辑,不保存并离开,保存并离开' && (await run("window.Workbench.kernel.active()")) === 'settings', JSON.stringify(guardButtons));
  await run("(function(){ var ds=[].slice.call(document.querySelectorAll('.wb-dialog')); var d=ds.filter(function(x){ return (x.querySelector('.wb-dialog-title')||{}).textContent === '离开设置页？'; })[0]; if(!d) return false; var b=[].slice.call(d.querySelectorAll('.wb-dialog-foot button')).filter(function(x){ return x.textContent.trim()==='继续编辑'; })[0]; if(!b) return false; b.click(); return true; })()");
  await sleep(150);
  const stayState = await run("(function(){ var i=document.querySelector('input.set-input:not(.is-num)'); return { active: window.Workbench.kernel.active(), val: i ? i.value : '', leaveDlg: [].slice.call(document.querySelectorAll('.wb-dialog-title')).filter(function(t){return t.textContent==='离开设置页？';}).length }; })()");
  check(S7, '点「继续编辑」留在设置页且草稿保留、守卫弹窗关闭', stayState.active === 'settings' && stayState.val === '未保存名称' && stayState.leaveDlg === 0, JSON.stringify(stayState));
  await run("window.Workbench.kernel.open('home')");
  await waitFor(async () => (await leaveGuardInfo()).length > 0, 4000);
  await run("(function(){ var ds=[].slice.call(document.querySelectorAll('.wb-dialog')); var d=ds.filter(function(x){ return (x.querySelector('.wb-dialog-title')||{}).textContent === '离开设置页？'; })[0]; if(!d) return false; var b=[].slice.call(d.querySelectorAll('.wb-dialog-foot button')).filter(function(x){ return x.textContent.trim()==='不保存并离开'; })[0]; if(!b) return false; b.click(); return true; })()");
  const closedOnLeave = await waitFor(async () => run("document.querySelectorAll('.wb-dialog').length === 0 && window.Workbench.kernel.active() === 'home'"), 4000);
  check(S7, '选「不保存并离开」后离开设置页并关闭残留弹窗', !!dialogBeforeLeave && !!closedOnLeave);
  await openSettings();
  const draftCleared = await run("(function(){ var i = document.querySelector('input.set-input:not(.is-num)'); return i ? i.value : ''; })()");
  check(S7, '重新进入设置页：未保存草稿已清理（回到已保存值）', draftCleared === '工作台' && (await treeNames()).join(',') === 'Default', draftCleared);
  check('整体', '运行期间无渲染进程报错', errors.length === 0, '期望 0 条，实际 ' + errors.join(' | '));
  finish();
}
// ---------------- 收尾 ----------------
function finish() {
  console.log('\n===== 标准目录树冒烟 =====');
  if (errors.length) console.log('渲染进程报错: ' + errors.join(' | '));
  const bySection = {};
  results.forEach((r) => {
    if (!bySection[r.section]) bySection[r.section] = { pass: 0, fail: 0 };
    if (r.ok) bySection[r.section].pass++;
    else bySection[r.section].fail++;
  });
  Object.keys(bySection).forEach((s) => {
    console.log('  ' + s + ': ' + bySection[s].pass + ' 通过' + (bySection[s].fail ? ' / ' + bySection[s].fail + ' 失败' : ''));
  });
  const passed = results.length - failed;
  console.log(failed ? '通过 ' + passed + ' 项，失败 ' + failed + ' 项' : '通过 ' + passed + ' 项（全部通过）');
  if (failed) console.log('临时目录未清理，便于排查: ' + tmpRoot);
  else {
    try {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    } catch (_) {}
  }
  app.exit(failed ? 1 : 0);
}
// ---------------- IPC 桩（不含任何原生对话框调用） ----------------
function handle(channel, fn) {
  ipcMain.handle(channel, (_evt, ...args) => fn(...args));
}
handle('store:load', () => inst.load());
handle('store:save', (payload) => inst.save(payload));
handle('wb-tree:pick-folder', () => pickFolderRes);
handle('wb-tree:default-seed', () => ({ ok: true, seed: treePreset.defaultTreeSeed() }));
handle('wb-settings:export', (text) => sio.exportFile(text));
handle('wb-settings:import', () => sio.importFile());
handle('wb-project:dirs-have-files', (rootPath, relPaths, options) => require('../lib/dir-files').dirsHaveFiles(rootPath, relPaths, options));
handle('wb-project:open-path', async () => ({ ok: true }));