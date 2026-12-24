'use strict';
/**
 * 设置页 16949 检查表资源管理器 + 旧键迁移 · Electron 冒烟（真实窗口，show:false，临时目录）
 * ---------------------------------------------------------------
 * 验证：旧键 settings.deliverableTemplate 启动迁移为 settings.template16949（删旧键、内容不丢）；
 *       16949 区块左树右详情双栏 + 顶部 4 个纯图标按钮（同 20px 图标规范）；
 *       类别 / 检查项展开折叠与选中、右侧详情与子项列表、弹窗复用 lc-form 等共享表单类；
 *       添加 / 编辑 / 删除类别与检查项（弹窗内校验空名称）、保存一次写 5 键且保留其它设置；
 *       设置文件导出不含 16949 键、导入只覆写 4 键不覆盖 16949；
 *       删光类别保存为合法空检查表 { groups: [], items: [] }，重新进入设置页不被还原默认。
 * 隔离：WB_DATA_DIR 临时目录；settings export/import 走注入 fs/dialog 的替身，绝不弹原生框。
 * 运行：npm run smoke:16949
 */
require('./smoke-stdio');
if (!process.versions.electron || process.env.ELECTRON_RUN_AS_NODE) {
  const { spawn } = require('node:child_process');
  const pathMod = require('node:path');
  const electron = require('electron');
  const env = Object.assign({}, process.env);
  delete env.ELECTRON_RUN_AS_NODE;
  const child = spawn(electron, [pathMod.join(__dirname, 'template16949-smoke.js')], { stdio: 'inherit', env: env });
  child.on('exit', (code) => process.exit(code === null ? 1 : code));
  return;
}
const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-16949-smoke-'));
process.env.WB_DATA_DIR = path.join(tmpRoot, 'data');
const store = require('../lib/store');
const inst = store.init({ getPath: () => process.env.WB_DATA_DIR });
const treePreset = require('../lib/tree-preset');
const settingsIo = require('../lib/settings-io');
const SF = require('../src/modules/settings/settings-file.js');
const LM = require('../src/modules/home/lifecycle-model');
app.on('window-all-closed', () => {});

// 旧数据：只有旧键 deliverableTemplate（带自定义改名，验证迁移不丢内容）
const oldTpl = LM.defaultTemplate16949();
oldTpl.groups[0].name = '旧键类别';
oldTpl.items[0].name = '旧键人机';
const seedData = store.defaultData();
delete seedData.settings.template16949;
seedData.settings.deliverableTemplate = oldTpl;
seedData.settings.appName = '初始名称';
seedData.settings.mindmap = { currentColor: '#123456', normalColor: '#abcdef' };
seedData.settings.project = { dockOrder: ['settings', 'project'] };
seedData.layout.home.panels.mindmap = { span: 12, height: 640 };
inst.save(seedData);

let win = null;
const errors = [];
const results = [];
let failed = 0;
function check(name, ok, detail, extra) {
  if (typeof ok === 'string') {
    name = name + '：' + ok;
    ok = detail;
    detail = extra;
  }
  results.push({ name: name, ok: !!ok, detail: detail === undefined ? '' : String(detail) });
  if (!ok) failed++;
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok || !detail ? '' : '  · ' + detail));
}
function diskData() {
  return JSON.parse(fs.readFileSync(inst.file, 'utf8'));
}
function diskSettings() {
  return diskData().settings;
}
let saveDialogRes = { canceled: true };
let openDialogRes = { canceled: true };
const exportDialogCalls = [];
const fakeDialog = {
  showSaveDialog: (a, b) => {
    exportDialogCalls.push(b || a);
    return Promise.resolve(saveDialogRes);
  },
  showOpenDialog: () => Promise.resolve(openDialogRes),
};
const sio = settingsIo.createSettingsIo({
  dialog: fakeDialog,
  defaultDir: tmpRoot,
  now: () => new Date(2026, 11, 16, 9, 5, 7),
});
function run(js) {
  return win.webContents.executeJavaScript(js, true);
}
const H = require('./smoke-dom').create(run);
const { sleep, waitFor, dialogTitle, click, press, setInput, clickDialogPrimary, clickDialogCancel, dialogClosed, pressTreeTool, pressDirAction } = H;
function dlgErr() {
  return run("(function(){ var n = document.querySelector('.wb-dialog .lc-form-err:not([hidden])'); return n ? n.textContent : ''; })()");
}
function clickDlgLabel(label) {
  return run(`(function(){
    var bs = [].slice.call(document.querySelectorAll('.wb-dialog-foot button'));
    var b = bs.filter(function(x){ return x.textContent.trim() === ${JSON.stringify(label)}; })[0];
    if (!b) return false; b.click(); return true;
  })()`);
}
async function confirmDelete() {
  const ok = await clickDlgLabel('确认删除');
  await dialogClosed();
  await sleep(120);
  return ok;
}
function count(sel) {
  return run(`document.querySelectorAll(${JSON.stringify(sel)}).length`);
}
function txt(sel) {
  return run(`(function(){ var n = document.querySelector(${JSON.stringify(sel)}); return n ? n.textContent : ''; })()`);
}
function setGroupDialog(code, name) {
  return run(`(function(){ var ins = [].slice.call(document.querySelectorAll('.wb-dialog .lc-input')); if (ins.length < 2) return false; ins[0].value = ${JSON.stringify(code)}; ins[1].value = ${JSON.stringify(name)}; return true; })()`);
}
function setItemDialog(name, desc) {
  return run(`(function(){ var i = document.querySelector('.wb-dialog .lc-input'); var t = document.querySelector('.wb-dialog .lc-textarea'); if (!i || !t) return false; i.value = ${JSON.stringify(name)}; t.value = ${JSON.stringify(desc)}; return true; })()`);
}
async function openSettings() {
  await run("window.Workbench.kernel.open('settings')");
  return !!(await waitFor(async () => run("!!document.querySelector('.t16949-sec') && !!document.querySelector('.t16949-explorer .ex-list') && !!document.querySelector('.t16949-explorer .ex-detail') && !!document.querySelector('.cfg-sec')"), 8000));
}
function cfgMsg() {
  return run("(function(){ var n = document.querySelector('.cfg-msg'); return n ? n.textContent : ''; })()");
}

ipcMain.handle('store:load', () => inst.load());
ipcMain.handle('store:save', (_e, payload) => inst.save(payload));
ipcMain.handle('wb-tree:default-seed', () => ({ ok: true, seed: treePreset.defaultTreeSeed() }));
ipcMain.handle('wb-tree:pick-folder', () => ({ canceled: true }));
ipcMain.handle('wb-settings:export', (_evt, text) => sio.exportFile(text));
ipcMain.handle('wb-settings:import', () => sio.importFile());
ipcMain.handle('wb-project:dirs-have-files', (_evt, rootPath, relPaths, options) => require('../lib/dir-files').dirsHaveFiles(rootPath, relPaths, options));
ipcMain.handle('wb-project:open-path', async (_evt, targetPath) => ({ ok: true, path: targetPath }));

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
  await waitFor(async () => run("!!(window.Workbench && window.Workbench.kernel && document.querySelector('#nav .nav-item'))"), 15000);

  // 1. 启动迁移（store.load）
  const disk0 = diskSettings();
  check('旧键 deliverableTemplate 迁移为 template16949 并删除旧键', !!disk0.template16949 && !('deliverableTemplate' in disk0) && disk0.template16949.groups.length === 5 && disk0.template16949.items.length === 31, JSON.stringify(Object.keys(disk0)));
  check('迁移后自定义内容不丢（旧键类别 / 旧键人机）', disk0.template16949.groups[0].name === '旧键类别' && disk0.template16949.items[0].name === '旧键人机');
  const loaded = await openSettings();
  check('设置页打开且 16949 资源管理器挂载', loaded === true);

  // 2. 资源管理器结构 / 图标
  const shape = await run(`(function(){
    var body = getComputedStyle(document.querySelector('.t16949-explorer .ex-body'));
    var tools = [].slice.call(document.querySelectorAll('.t16949-toolbar .ex-tool'));
    var imgs = tools.map(function(b){ return b.querySelector('img.ex-ico'); });
    var ico = imgs[0] ? getComputedStyle(imgs[0]) : null;
    return {
      display: body.display,
      cols: body.gridTemplateColumns.split(' ').length,
      toolActs: tools.map(function(b){ return b.dataset.act; }),
      toolIconsOk: imgs.every(function(im){ return !!im && im.getAttribute('src').indexOf('../assets/icons/') === 0 && im.naturalWidth > 0; }),
      toolTextEmpty: tools.every(function(b){ return b.textContent.trim() === ''; }),
      svg: document.querySelectorAll('.t16949-explorer svg').length,
      icoW: ico ? ico.width : '',
      icoH: ico ? ico.height : '',
      title: (document.querySelector('.t16949-sec .set-sec-title') || {}).textContent || '',
      count: (document.querySelector('.t16949-count') || {}).textContent || '',
      groups: document.querySelectorAll('.t16949-tree .ex-branch-node').length,
      items: document.querySelectorAll('.t16949-tree .ex-leaf').length,
      selectedKind: (document.querySelector('.t16949-tree .is-selected') || {}).dataset ? document.querySelector('.t16949-tree .is-selected').dataset.kind : '',
      detailTitle: (document.querySelector('.t16949-detail .t16949-detail-title') || {}).textContent || '',
      detailChildren: document.querySelectorAll('.t16949-detail .t16949-child').length,
      detailChildLists: document.querySelectorAll('.t16949-detail .ex-child-list').length,
      detailMeta: (document.querySelector('.t16949-detail .ex-meta') || {}).textContent || '',
      detailActions: [].slice.call(document.querySelectorAll('.t16949-detail .ex-act')).map(function(b){ return b.textContent.trim(); }),
      formHintUsesLc: true,
    };
  })()`);
  check('16949 标题 / 计数文案为「16949 检查表」且 5 类 31 项', shape.title === '16949 检查表' && shape.count === '5 类 · 31 项' && shape.groups === 5 && shape.items === 31, JSON.stringify({ title: shape.title, count: shape.count, groups: shape.groups, items: shape.items }));
  check('顶部 4 个纯图标按钮（添加类别 / 添加检查项 / 编辑 / 删除）统一 20px 图标、无内联 SVG', shape.toolActs.join(',') === 'add-group,add-item,edit,del' && shape.toolIconsOk && shape.toolTextEmpty && shape.svg === 0 && shape.icoW === '20px' && shape.icoH === '20px', JSON.stringify({ acts: shape.toolActs, ico: shape.icoW + 'x' + shape.icoH, svg: shape.svg }));
  check('左树右详情双栏布局：默认选中 A 类并显示详情 / 信息块 / 添加编辑删除入口（不再渲染检查项列表）', shape.display === 'grid' && shape.cols === 2 && shape.selectedKind === 'group' && shape.detailTitle === '旧键类别' && shape.detailChildren === 0 && shape.detailChildLists === 0 && shape.detailMeta.indexOf('检查项') !== -1 && shape.detailMeta.indexOf('9 项') !== -1 && shape.detailActions.join(',') === '添加检查项,编辑类别,删除类别', JSON.stringify({ title: shape.detailTitle, children: shape.detailChildren, lists: shape.detailChildLists, meta: shape.detailMeta, actions: shape.detailActions }));
  const tListScroll = await run(`(function(){
    var tree = document.querySelector('.t16949-explorer .ex-tree');
    var cs = getComputedStyle(tree);
    tree.scrollTop = 60;
    var top = tree.scrollTop;
    tree.scrollTop = 0;
    return { overflowY: cs.overflowY, scrollH: tree.scrollHeight, clientH: tree.clientHeight, top: top };
  })()`);
  check('16949 左侧检查项列表可独立纵向滚动（长列表不被裁切）', tListScroll.overflowY === 'auto' && tListScroll.scrollH > tListScroll.clientH + 40 && tListScroll.top > 0, JSON.stringify(tListScroll));
  const migratedTree = await run(`(function(){
    var leaf = document.querySelector('.t16949-tree .ex-leaf[data-name="旧键人机"]');
    return { leaf: !!leaf, listInGroup: document.querySelectorAll('.t16949-detail .ex-child-list, .t16949-detail .t16949-child').length };
  })()`);
  check('左侧树节点展示迁移检查项（旧键人机），右侧类别详情确认不渲染检查项列表', migratedTree.leaf === true && migratedTree.listInGroup === 0, JSON.stringify(migratedTree));
  if (!(await run("!!document.querySelector('.st-detail .st-tree-title')"))) {
    await press('.st-tree-node .st-select');
    await sleep(100);
  }
  const dedupTreeDom = await run(`(function(){
    var st = document.querySelector('.st-detail');
    return {
      treeTitle: (document.querySelector('.st-detail .st-tree-title') || {}).textContent || '',
      treeChildLists: document.querySelectorAll('.st-detail .ex-child-list, .st-detail .st-child').length,
      rootTitle: st ? st.textContent.indexOf('根目录（') !== -1 : true,
      meta: (document.querySelector('.st-detail .ex-meta') || {}).textContent || '',
    };
  })()`);
  check('两处列表去重：16949 类别详情无检查项列表；标准目录树详情无根目录列表（保留目录数信息与左侧树）', shape.detailChildLists === 0 && dedupTreeDom.treeTitle !== '' && dedupTreeDom.treeChildLists === 0 && dedupTreeDom.rootTitle === false && dedupTreeDom.meta.indexOf('目录数') !== -1 && dedupTreeDom.meta.indexOf('个根目录') !== -1, JSON.stringify(dedupTreeDom));

  // 3. 折叠 / 选中检查项
  await press('.t16949-tree .ex-toggle[data-id="tg_a"]');
  await sleep(100);
  const collapsedItems = await count('.t16949-tree .ex-leaf');
  await press('.t16949-tree .ex-toggle[data-id="tg_a"]');
  await sleep(100);
  const expandedItems = await count('.t16949-tree .ex-leaf');
  check('类别 chevron 折叠 / 展开检查项（31 → 22 → 31）', collapsedItems === 22 && expandedItems === 31, collapsedItems + ' → ' + expandedItems);
  await press('.t16949-tree .ex-leaf[data-id="ti_2"] .ex-node-main');
  await sleep(100);
  const itemSel = await run(`(function(){
    var node = document.querySelector('.t16949-tree .ex-leaf.is-selected');
    var title = (document.querySelector('.t16949-detail .t16949-detail-title') || {}).textContent || '';
    var meta = (document.querySelector('.t16949-detail .ex-meta') || {}).textContent || '';
    return { id: node ? node.dataset.id : '', title: title, meta: meta, actions: [].slice.call(document.querySelectorAll('.t16949-detail .ex-act')).map(function(b){ return b.textContent.trim(); }), siblings: document.querySelectorAll('.t16949-detail .t16949-child').length };
  })()`);
  check('点左侧检查项：选中高亮，右侧显示名称 / 所属类别 / 描述、激活徽标、停用入口与编辑删除入口（不再渲染同类别检查项重复列表）', itemSel.id === 'ti_2' && itemSel.title === '法规' && itemSel.meta.indexOf('旧键类别') !== -1 && itemSel.meta.indexOf('设计满足法规要求') !== -1 && itemSel.actions.join(',') === '停用,编辑检查项,删除检查项' && itemSel.siblings === 0, JSON.stringify(itemSel));

  // 4. 添加类别（空名校验；弹窗复用 lc-form 系列类）
  await press('.t16949-add-group');
  await waitFor(async () => (await dialogTitle()) === '添加类别', 3000);
  const formClasses = await run("(function(){ var d = document.querySelector('.wb-dialog'); return { form: !!d.querySelector('.lc-form'), field: d.querySelectorAll('.lc-field').length, input: d.querySelectorAll('.lc-input').length, err: !!d.querySelector('.lc-form-err') }; })()");
  check('添加类别弹窗复用共享 lc-form / lc-field / lc-input / lc-form-err', formClasses.form && formClasses.field === 2 && formClasses.input === 2 && formClasses.err, JSON.stringify(formClasses));
  await clickDialogPrimary();
  await sleep(100);
  const emptyGroupErr = await dlgErr();
  check('类别名称为空在弹窗内拦截', (await dialogTitle()) === '添加类别' && emptyGroupErr === '请填写类别名称', emptyGroupErr);
  await setGroupDialog('F', '新类别');
  await clickDialogPrimary();
  await dialogClosed();
  await sleep(100);
  check(
    '添加类别落草稿：6 类 31 项、树新增类别并自动选中，类别详情不再出现子项列表 / 空态块',
    (await txt('.t16949-count')) === '6 类 · 31 项' && (await count('.t16949-tree .ex-branch-node')) === 6 && (await txt('.t16949-detail .t16949-detail-title')) === '新类别' && (await count('.t16949-detail .t16949-child')) === 0 && (await count('.t16949-detail .ex-child-list')) === 0 && (await count('.t16949-detail .ex-children-title')) === 0,
    await txt('.t16949-count')
  );

  // 5. 编辑类别（工具栏 edit → 弹窗改名为 新类别改）
  await press('.t16949-edit');
  await waitFor(async () => (await dialogTitle()) === '编辑类别', 3000);
  await setGroupDialog('F', '新类别改');
  await clickDialogPrimary();
  await dialogClosed();
  await sleep(100);
  check('编辑类别改名后树与右侧详情同步', (await txt('.t16949-detail .t16949-detail-title')) === '新类别改' && (await run("(function(){ var n = document.querySelector('.t16949-tree .ex-branch-node.is-selected'); return n ? n.dataset.name : ''; })()")) === '新类别改');

  // 6. 添加检查项（空名校验 + 填写名称/描述）
  await press('.t16949-add-item');
  await waitFor(async () => (await dialogTitle()) === '添加检查项', 3000);
  await clickDialogPrimary();
  await sleep(100);
  const emptyItemErr = await dlgErr();
  check('检查项名称为空在弹窗内拦截', (await dialogTitle()) === '添加检查项' && emptyItemErr === '请填写名称', emptyItemErr);
  await setItemDialog('新增检查项', '描述文本');
  await clickDialogPrimary();
  await dialogClosed();
  await sleep(100);
  const addedState = await run("(function(){ var n = document.querySelector('.t16949-tree .ex-leaf.is-selected'); var d = document.querySelector('.t16949-detail'); return { count: (document.querySelector('.t16949-count')||{}).textContent, id: n ? n.dataset.id : '', title: (d.querySelector('.t16949-detail-title')||{}).textContent, meta: (d.querySelector('.ex-meta')||{}).textContent, treeItems: document.querySelectorAll('.t16949-tree .ex-leaf').length }; })()");
  check(
    '添加检查项落草稿：6 类 32 项，新项自动选中并显示详情（名称 / 类别 / 描述）',
    addedState.count === '6 类 · 32 项' && addedState.title === '新增检查项' && addedState.meta.indexOf('新类别改') !== -1 && addedState.meta.indexOf('描述文本') !== -1 && addedState.treeItems === 32 && !!addedState.id,
    JSON.stringify(addedState)
  );
  const addedId = addedState.id;

  // 7. 编辑检查项
  await press('.t16949-edit');
  await waitFor(async () => (await dialogTitle()) === '编辑检查项', 3000);
  await setItemDialog('改名检查项', '改后描述');
  await clickDialogPrimary();
  await dialogClosed();
  await sleep(100);
  check(
    '编辑检查项改名改描述后树与详情同步',
    (await txt('.t16949-detail .t16949-detail-title')) === '改名检查项' && (await run("(function(){ var n = document.querySelector('.t16949-tree .ex-leaf.is-selected'); return n ? n.dataset.name : ''; })()")) === '改名检查项' && (await txt('.t16949-detail .ex-meta')).indexOf('改后描述') !== -1
  );

  // 8. 保存（一次写 5 键），检查其它设置保留
  await click('.set-foot .btn-primary');
  const saved1 = await waitFor(() => {
    const d = diskData();
    return d.settings.template16949 && d.settings.template16949.groups.length === 6 && d.settings.template16949.items.length === 32 ? d : null;
  }, 6000);
  const s1 = diskSettings();
  check(
    '保存落盘 template16949（6 类 32 项，含新增检查项），且不写旧键',
    !!saved1 && !('deliverableTemplate' in s1) && s1.template16949.groups.some((g) => g.name === '新类别改') && s1.template16949.items.some((it) => it.name === '改名检查项' && it.desc === '改后描述') && s1.template16949.items.every((it) => !('req' in it)),
    JSON.stringify(s1.template16949 && [s1.template16949.groups.length, s1.template16949.items.length])
  );
  check('保存保留其它设置（appName / mindmap / dockOrder / layout / standardTrees）', s1.appName === '初始名称' && JSON.stringify(s1.mindmap) === JSON.stringify({ currentColor: '#123456', normalColor: '#abcdef' }) && JSON.stringify(s1.project) === JSON.stringify({ dockOrder: ['settings', 'project'] }) && diskData().layout.home.panels.mindmap.height === 640 && s1.standardTrees.trees.length === 1, JSON.stringify({ name: s1.appName }));

  // 9. 设置文件导出不含 16949；导入保留 template16949
  const expPath = path.join(tmpRoot, 'settings-out.json');
  saveDialogRes = { canceled: false, filePath: expPath };
  await click('.cfg-export');
  const expMsg = await waitFor(async () => (await cfgMsg()).indexOf('已导出设置') !== -1, 5000);
  const expText = fs.existsSync(expPath) ? fs.readFileSync(expPath, 'utf8') : '';
  const expObj = expText ? JSON.parse(expText) : {};
  check(
    '导出设置文件仍只含 4 个键，不含 template16949 / deliverableTemplate',
    !!expMsg && JSON.stringify(Object.keys(expObj.settings || {})) === JSON.stringify(['appName', 'appearance', 'standardTrees', 'newProjectPreset']) && expText.indexOf('template16949') === -1 && expText.indexOf('deliverableTemplate') === -1 && expText.indexOf('16949') === -1,
    Object.keys(expObj.settings || {}).join(',')
  );
  const importPayload = {
    kind: 'workbench-settings',
    version: 1,
    exportedAt: '2026-12-16T10:00:00.000Z',
    settings: {
      appName: '导入后名称',
      appearance: { sidebarBg: '#223344', sidebarFg: '#eeeeee' },
      standardTrees: expObj.settings.standardTrees,
      newProjectPreset: { sections: [] },
    },
  };
  const impPath = path.join(tmpRoot, 'settings-in.json');
  fs.writeFileSync(impPath, JSON.stringify(importPayload), 'utf8');
  openDialogRes = { canceled: false, filePaths: [impPath] };
  await click('.cfg-import');
  await waitFor(async () => (await dialogTitle()) === '确认套用设置', 5000);
  await clickDialogPrimary();
  const applied = await waitFor(() => (diskSettings().appName === '导入后名称' ? diskSettings() : null), 6000);
  check(
    '导入设置文件只覆写 4 键：appName 生效，template16949 保留为已保存的 6 类 32 项',
    !!applied && !('deliverableTemplate' in applied) && applied.appearance.sidebarBg === '#223344' && applied.template16949.groups.length === 6 && applied.template16949.items.length === 32 && applied.template16949.groups.some((g) => g.name === '新类别改') && applied.template16949.items.some((it) => it.name === '改名检查项'),
    JSON.stringify(applied && [applied.appName, applied.template16949 && applied.template16949.groups.length])
  );

  // 10. 删除检查项 / 类别改为页面内确认（不再用原生 confirm）
  await run("window.__nativeDialog=0; window.confirm=function(){ window.__nativeDialog++; return false; }; window.alert=function(){ window.__nativeDialog++; }; true");
  // 导入后设置页刷新，重新选中新增的检查项（按名称找叶子节点）
  await press('.t16949-tree .ex-leaf[data-id="' + addedId + '"] .ex-node-main');
  await sleep(100);
  await press('.t16949-detail .t16949-detail-del');
  await confirmDelete();
  check('删除检查项：页面内确认（无原生 confirm），32 → 31 项且树节点移除，退回类别详情', (await run('window.__nativeDialog')) === 0 && (await txt('.t16949-count')) === '6 类 · 31 项' && (await run("document.querySelectorAll('.t16949-tree .ex-leaf[data-id=\"" + addedId + "\"]').length")) === 0 && (await txt('.t16949-detail .t16949-detail-title')) === '新类别改', await txt('.t16949-count'));
  // 删除「新类别改」（当前选中类别，工具栏 trash）
  await press('.t16949-del');
  await confirmDelete();
  check('删除类别：6 类 31 项 → 5 类 31 项，树分组移除', (await txt('.t16949-count')) === '5 类 · 31 项' && (await count('.t16949-tree .ex-branch-node')) === 5 && (await count('.t16949-tree .ex-leaf')) === 31, await txt('.t16949-count'));

  // 11. 删光全部类别 → 合法空检查表保存并保留空表
  let guard = 0;
  while ((await count('.t16949-tree .ex-branch-node')) > 0 && guard < 10) {
    guard++;
    await press('.t16949-del');
    await confirmDelete();
  }
  const emptyState = await run("(function(){ return { count: (document.querySelector('.t16949-count')||{}).textContent, empty: !!document.querySelector('.t16949-tree .t16949-empty'), emptyDetail: !!document.querySelector('.t16949-detail .t16949-detail-empty'), detailTitle: (document.querySelector('.t16949-detail-title')||{}).textContent }; })()");
  check('删光类别后显示空状态（0 类 0 项 + 空态引导 + 详情空态）', emptyState.count === '0 类 · 0 项' && emptyState.empty && emptyState.emptyDetail, JSON.stringify(emptyState));
  await click('.set-foot .btn-primary');
  const emptySaved = await waitFor(() => {
    const t = diskSettings().template16949;
    return t && Array.isArray(t.groups) && t.groups.length === 0 && Array.isArray(t.items) && t.items.length === 0 ? diskSettings() : null;
  }, 6000);
  check('合法空检查表 { groups: [], items: [] } 原样落盘（不还原默认）', !!emptySaved && JSON.stringify(emptySaved.template16949) === JSON.stringify({ groups: [], items: [] }), JSON.stringify(emptySaved && emptySaved.template16949));
  // 离开再进入设置页：空表仍保留
  await run("window.Workbench.kernel.open('home')");
  await sleep(150);
  await openSettings();
  const emptyAfterReload = await run("(function(){ return { count: (document.querySelector('.t16949-count')||{}).textContent, empty: !!document.querySelector('.t16949-tree .t16949-empty') }; })()");
  check('重新进入设置页：空检查表仍保留（0 类 0 项）', emptyAfterReload.count === '0 类 · 0 项' && emptyAfterReload.empty === true, JSON.stringify(emptyAfterReload));
  // 卸载清理：弹窗关闭（打开一个添加类别弹窗后切走）
  await press('.t16949-add-group');
  await waitFor(async () => (await dialogTitle()) === '添加类别', 3000);
  await run("window.Workbench.kernel.open('home')");
  const closed = await waitFor(async () => (await count('.wb-dialog')) === 0, 3000);
  check('离开设置页时 16949 弹窗随 closeTransient 关闭', !!closed);

  // ---------- 12. 激活控制 / 关联目录 / 离开守卫 ----------
  console.log('\n--- 12. 激活、关联目录与离开守卫 ---');
  const SX = '12 激活、关联目录与离开守卫';
  const hasLeaveDlg = () =>
    run("[].slice.call(document.querySelectorAll('.wb-dialog-title')).some(function(t){ return t.textContent === '离开设置页？'; })");
  const clickAnyDlgBtn = (label) =>
    run(`(function(){ var bs=[].slice.call(document.querySelectorAll('.wb-dialog-foot button')); var b=bs.filter(function(x){ return x.textContent.trim() === ${JSON.stringify(label)}; })[0]; if(!b) return false; b.click(); return true; })()`);
  const multiTrees = {
    trees: [
      { id: 't_a', name: 'Alpha', dirs: ['2_WIP', '2_WIP/01_2D', '2_WIP/02_3D', '1_INCOMING_DATA'] },
      { id: 't_b', name: 'Beta', dirs: ['docs', 'docs/sub'] },
    ],
    activeId: 't_a',
  };
  const multiTpl = {
    groups: [
      { id: 'gA', code: 'A', name: '甲类' },
      { id: 'gB', code: 'B', name: '乙类' },
    ],
    items: [
      { id: 'it_on', groupId: 'gA', name: '启用项', desc: '启用项描述', enabled: true, paths: { t_a: '2_WIP/01_2D', t_b: 'docs/sub' } },
      { id: 'it_off', groupId: 'gA', name: '停用项', desc: '停用项描述', enabled: false, paths: { t_a: '2_WIP/GoneOff' } },
      { id: 'it_bad', groupId: 'gA', name: '失效路径项', desc: '', enabled: true, paths: { t_a: '2_WIP/Gone' } },
      { id: 'it_b_only', groupId: 'gB', name: '乙类项', desc: '', enabled: false, paths: {} },
    ],
  };
  const setExtra = await run(
    `window.Workbench.storage.update(function(d){ d.settings.standardTrees = ${JSON.stringify(multiTrees)}; d.settings.template16949 = ${JSON.stringify(multiTpl)}; d.settings.newProjectPreset = { sections: [] }; }, { source: 'smoke:t16949-extra' }).then(function(r){ return !!(r && r.ok); })`
  );
  await run("window.Workbench.kernel.open('settings')");
  const extraReady = await waitFor(async () => run("!!document.querySelector('.t16949-tree .ex-leaf') && document.querySelectorAll('.t16949-tree .ex-leaf').length === 4"), 8000);
  const visual = await run(`(function(){
    var leaves = [].slice.call(document.querySelectorAll('.t16949-tree .ex-leaf'));
    var dots = [].slice.call(document.querySelectorAll('.t16949-tree .ex-leaf .t16949-state-dot'));
    return {
      total: leaves.length,
      on: leaves.filter(function(n){ return n.dataset.enabled === '1'; }).length,
      off: leaves.filter(function(n){ return n.dataset.enabled === '0'; }).length,
      dots: dots.length,
      dotsVisible: dots.every(function(d){ var r = d.getBoundingClientRect(); var cs = getComputedStyle(d); return r.width > 0 && r.height > 0 && cs.backgroundColor !== 'rgba(0, 0, 0, 0)' && cs.backgroundColor !== 'transparent'; }),
      offTags: [].slice.call(document.querySelectorAll('.t16949-tree .ex-leaf .t16949-off-tag')).map(function(n){ return n.textContent; }),
      inactiveClass: document.querySelectorAll('.t16949-tree .ex-leaf.is-inactive').length,
      countVal: (document.querySelector('.t16949-meta-count .ex-meta-value') || {}).textContent || '',
      activeVal: (document.querySelector('.t16949-meta-active .ex-meta-value') || {}).textContent || '',
      groupCount: (document.querySelector('.t16949-count') || {}).textContent || '',
    };
  })()`);
  const noPathLeaf = await run("(function(){ var leaf=document.querySelector('.t16949-tree .ex-leaf[data-id=\"it_b_only\"]'); return leaf ? leaf.querySelectorAll('.t16949-state-dot').length : -1; })()");
  check(SX, '绿点只在有关联目录时显示（3 个有路径项带绿点、无路径项 0 个）；未激活项置灰且不再显示「未激活」标签', !!setExtra && !!extraReady && visual.total === 4 && visual.on === 2 && visual.off === 2 && visual.dots === 3 && visual.dotsVisible && noPathLeaf === 0 && visual.offTags.length === 0 && visual.inactiveClass === 2, JSON.stringify({ visual: visual, noPathLeaf: noPathLeaf }));
  check(SX, '类别信息块显示检查项数量与已激活数（甲类 3 项 / 已激活 2 项）', visual.countVal === '3 项' && visual.activeVal === '2 项' && visual.groupCount === '2 类 · 4 项', JSON.stringify(visual));

  await press('.t16949-tree .ex-leaf[data-id="it_off"] .ex-node-main');
  await sleep(100);
  const offDetail = await run(`(function(){
    var badge = document.querySelector('.t16949-detail .t16949-state-badge');
    var toggle = document.querySelector('.t16949-detail .t16949-toggle-item');
    var rows = [].slice.call(document.querySelectorAll('.t16949-detail .t16949-path-row'));
    return {
      title: (document.querySelector('.t16949-detail .t16949-detail-title') || {}).textContent || '',
      badge: badge ? badge.textContent : '',
      badgeCls: badge ? badge.className : '',
      toggle: toggle ? toggle.textContent.trim() : '',
      rows: rows.map(function(r){ return { id: r.dataset.treeId, text: r.textContent.replace(/\\s+/g, ' '), missing: r.classList.contains('is-missing') }; }),
    };
  })()`);
  check(SX, '停用项详情：标题显示未激活徽标、工具条为激活入口、关联目录按树列出并标红失效', offDetail.title === '停用项' && offDetail.badge === '未激活' && offDetail.badgeCls.indexOf('is-off') !== -1 && offDetail.toggle === '激活' && offDetail.rows.length === 2 && offDetail.rows[0].id === 't_a' && offDetail.rows[0].text.indexOf('GoneOff') !== -1 && offDetail.rows[0].missing && offDetail.rows[1].id === 't_b' && offDetail.rows[1].text.indexOf('未设置') !== -1, JSON.stringify(offDetail));
  await press('.t16949-detail .t16949-toggle-item');
  await sleep(100);
  const afterToggleOn = await run("(function(){ var leaf=document.querySelector('.t16949-tree .ex-leaf[data-id=\"it_off\"]'); var badge=document.querySelector('.t16949-detail .t16949-state-badge'); var toggle=document.querySelector('.t16949-detail .t16949-toggle-item'); return { enabled: leaf ? leaf.dataset.enabled : '', cls: leaf ? leaf.className : '', badge: badge ? badge.textContent : '', toggle: toggle ? toggle.textContent.trim() : '', dots: document.querySelectorAll('.t16949-tree .ex-leaf[data-id=\"it_off\"] .t16949-state-dot').length, activeVal: (document.querySelector('.t16949-meta-active .ex-meta-value') || {}).textContent || '' }; })()");
  check(SX, '点详情「激活」切换为启用：左侧绿点恢复、徽标已激活、按钮变停用', afterToggleOn.enabled === '1' && afterToggleOn.cls.indexOf('is-inactive') === -1 && afterToggleOn.badge === '已激活' && afterToggleOn.toggle === '停用' && afterToggleOn.dots === 1, JSON.stringify(afterToggleOn));
  await press('.t16949-detail .t16949-toggle-item');
  await sleep(100);
  check(SX, '再次点击「停用」切回未激活（树/徽标/按钮同步）', (await run("(function(){ var leaf=document.querySelector('.t16949-tree .ex-leaf[data-id=\"it_off\"]'); var badge=document.querySelector('.t16949-detail .t16949-state-badge'); var toggle=document.querySelector('.t16949-detail .t16949-toggle-item'); return (leaf ? leaf.dataset.enabled : '') + '|' + (badge ? badge.textContent : '') + '|' + (toggle ? toggle.textContent.trim() : ''); })()")) === '0|未激活|激活');

  await press('.t16949-tree .ex-leaf[data-id="it_on"] .ex-node-main');
  await sleep(80);
  await press('.t16949-detail .t16949-detail-edit');
  await waitFor(async () => (await dialogTitle()) === '编辑检查项', 4000);
  const dlgSw = await run("(function(){ var cb=document.querySelector('.wb-dialog .t16949-enabled-input'); return { exists: !!cb, type: cb ? cb.type : '', checked: cb ? cb.checked : false }; })()");
  check(SX, '编辑检查项弹窗含启用开关（已有启用项默认勾选）', dlgSw.exists && dlgSw.type === 'checkbox' && dlgSw.checked === true, JSON.stringify(dlgSw));
  await run("(function(){ document.querySelector('.wb-dialog .t16949-enabled-input').checked = false; return true; })()");
  await clickDialogPrimary();
  await dialogClosed();
  await sleep(100);
  const afterDlgOff = await run("(function(){ var leaf=document.querySelector('.t16949-tree .ex-leaf[data-id=\"it_on\"]'); var toggle=document.querySelector('.t16949-detail .t16949-toggle-item'); return { enabled: leaf ? leaf.dataset.enabled : '', toggle: toggle ? toggle.textContent.trim() : '' }; })()");
  check(SX, '弹窗取消勾选保存后草稿转为未激活（树/详情同步）', afterDlgOff.enabled === '0' && afterDlgOff.toggle === '激活', JSON.stringify(afterDlgOff));
  await press('.t16949-detail .t16949-detail-edit');
  await waitFor(async () => (await dialogTitle()) === '编辑检查项', 4000);
  const dlgSw2 = await run("document.querySelector('.wb-dialog .t16949-enabled-input').checked");
  await run("(function(){ document.querySelector('.wb-dialog .t16949-enabled-input').checked = true; return true; })()");
  await clickDialogPrimary();
  await dialogClosed();
  await sleep(100);
  check(SX, '弹窗回显停用状态（未勾选），重新勾选保存恢复激活', dlgSw2 === false && (await run("(function(){ var leaf=document.querySelector('.t16949-tree .ex-leaf[data-id=\"it_on\"]'); return leaf ? leaf.dataset.enabled : ''; })()")) === '1');

  await press('.t16949-add-item');
  await waitFor(async () => (await dialogTitle()) === '添加检查项', 4000);
  const newDlgChecked = await run("!!document.querySelector('.wb-dialog .t16949-enabled-input') && document.querySelector('.wb-dialog .t16949-enabled-input').checked");
  await setItemDialog('新增默认激活', '临时项');
  await clickDialogPrimary();
  await dialogClosed();
  await sleep(100);
  check(SX, '新增检查项弹窗默认勾选激活，落草稿带绿色标识', newDlgChecked === true && (await run("(function(){ var n=document.querySelector('.t16949-tree .ex-leaf.is-selected'); return n ? n.dataset.enabled + '|' + n.dataset.name : ''; })()")) === '1|新增默认激活' && (await txt('.t16949-count')) === '2 类 · 5 项');
  await press('.t16949-detail .t16949-detail-del');
  await confirmDelete();
  check(SX, '删除临时新增项后回到 4 项（页面内确认）', (await txt('.t16949-count')) === '2 类 · 4 项' && (await run('window.__nativeDialog')) === 0);

  const diskBeforeBlock = JSON.stringify(diskData());
  await click('.set-foot .btn-primary');
  const blockErr = await waitFor(async () => run("(function(){ var ns=document.querySelectorAll('.set-warn'); for(var i=0;i<ns.length;i++){ if(!ns[i].hidden && ns[i].textContent.indexOf('关联目录') !== -1) return ns[i].textContent; } return ''; })()"), 4000);
  const blockStatus = await run("document.querySelector('.set-status').textContent");
  check(SX, '保存时校验启用项路径：失效路径项阻断并指明检查项/树/路径；停用项不阻塞，磁盘未改', !!blockErr && blockErr.indexOf('失效路径项') !== -1 && blockErr.indexOf('Alpha') !== -1 && blockErr.indexOf('2_WIP/Gone') !== -1 && blockErr.indexOf('停用项') === -1 && blockStatus === '保存失败' && JSON.stringify(diskData()) === diskBeforeBlock, blockErr);

  await press('.t16949-tree .ex-leaf[data-id="it_bad"] .ex-node-main');
  await sleep(80);
  await press('.t16949-detail .t16949-toggle-item');
  await sleep(80);
  await click('.set-foot .btn-primary');
  const savedExtra = await waitFor(() => {
    const t = diskSettings().template16949;
    const bad = t && Array.isArray(t.items) ? t.items.filter((it) => it.id === 'it_bad')[0] : null;
    return bad && bad.enabled === false ? diskSettings() : null;
  }, 6000);
  check(SX, '停用失效项后保存成功：enabled 与 paths 写盘（键顺序稳定，5 键外保留其它设置）', !!savedExtra && savedExtra.template16949.items.every((it) => typeof it.enabled === 'boolean') && JSON.stringify(savedExtra.template16949.items.filter((it) => it.id === 'it_on')[0].paths) === JSON.stringify({ t_a: '2_WIP/01_2D', t_b: 'docs/sub' }) && savedExtra.standardTrees.trees.length === 2, JSON.stringify(savedExtra && savedExtra.template16949.items));

  await press('.t16949-detail .t16949-toggle-item');
  await sleep(80);
  await press('.t16949-path-edit');
  await waitFor(async () => (await dialogTitle()) === '编辑关联目录', 4000);
  const pd0 = await run(`(function(){
    var sel = document.querySelector('.wb-dialog .t16949-path-tree-select');
    var items = [].slice.call(document.querySelectorAll('.wb-dialog .np-tree-item'));
    var nested = items.filter(function(b){ return b.dataset.path === '2_WIP/01_2D'; })[0];
    return { tree: sel ? sel.value : '', opts: sel ? [].slice.call(sel.options).map(function(o){ return o.value; }) : [], itemCount: items.length, paths: items.map(function(b){ return b.dataset.path; }), nestedPad: nested ? nested.style.paddingLeft : '', picked: (document.querySelector('.wb-dialog .t16949-path-picked') || {}).textContent || '' };
  })()`);
  check(SX, '编辑路径弹窗默认当前生效树，目录树选择器列出顶层与嵌套目录', pd0.tree === 't_a' && pd0.opts.join(',') === 't_a,t_b' && pd0.itemCount === 4 && pd0.nestedPad === '24px' && pd0.picked.indexOf('2_WIP/Gone') !== -1, JSON.stringify(pd0));
  // 仅切换所选树（新树无配置）直接提交：working 中另一树（Alpha 2_WIP/Gone）仍失效 → 必须拦截不提交
  await run("(function(){ var s=document.querySelector('.wb-dialog .t16949-path-tree-select'); s.value='t_b'; s.dispatchEvent(new Event('change', { bubbles: true })); return true; })()");
  await sleep(80);
  await clickDialogPrimary();
  await sleep(120);
  const badOtherErr = await run("(function(){ var d=document.querySelector('.wb-dialog'); var e=d?d.querySelector('.proj-field-err:not([hidden])'):null; return { open:!!d, title:(d&&d.querySelector('.wb-dialog-title')||{}).textContent||'', err:e?e.textContent:'' }; })()");
  check(SX, '路径弹窗提交前校验 working 全部树路径：当前树已选但另一树旧路径失效仍提示且不提交', badOtherErr.open && badOtherErr.title === '编辑关联目录' && badOtherErr.err.indexOf('Alpha') !== -1 && badOtherErr.err.indexOf('2_WIP/Gone') !== -1, JSON.stringify(badOtherErr));
  await run("(function(){ var s=document.querySelector('.wb-dialog .t16949-path-tree-select'); s.value='t_a'; s.dispatchEvent(new Event('change', { bubbles: true })); return true; })()");
  await sleep(80);
  await press('.wb-dialog .np-tree-item[data-path="2_WIP/02_3D"]');
  await sleep(80);
  const pd1 = await run("document.querySelector('.wb-dialog .t16949-path-picked').textContent");
  await run("(function(){ var s=document.querySelector('.wb-dialog .t16949-path-tree-select'); s.value='t_b'; s.dispatchEvent(new Event('change', { bubbles: true })); return true; })()");
  await sleep(80);
  const pdB = await run("(function(){ var items=[].slice.call(document.querySelectorAll('.wb-dialog .np-tree-item')); return { paths: items.map(function(b){ return b.dataset.path; }), picked: (document.querySelector('.wb-dialog .t16949-path-picked') || {}).textContent || '', activeCount: document.querySelectorAll('.wb-dialog .np-tree-item.is-active').length }; })()");
  check(SX, '选树切换目录列表并保留已选路径（Beta 显示 docs/docs-sub、未设置）', pd1 === '2_WIP/02_3D' && pdB.paths.join(',') === 'docs,docs/sub' && pdB.picked.indexOf('未设置') !== -1 && pdB.activeCount === 0, JSON.stringify(pdB));
  await press('.wb-dialog .np-tree-item[data-path="docs/sub"]');
  await sleep(80);
  await run("(function(){ var s=document.querySelector('.wb-dialog .t16949-path-tree-select'); s.value='t_a'; s.dispatchEvent(new Event('change', { bubbles: true })); return true; })()");
  await sleep(80);
  const pdA2 = await run("(function(){ return { picked: (document.querySelector('.wb-dialog .t16949-path-picked') || {}).textContent || '', active: [].slice.call(document.querySelectorAll('.wb-dialog .np-tree-item.is-active')).map(function(b){ return b.dataset.path; }) }; })()");
  await clickDialogPrimary();
  await dialogClosed();
  await sleep(120);
  const pathFixed = await run("(function(){ var rows=[].slice.call(document.querySelectorAll('.t16949-detail .t16949-path-row')); return rows.map(function(r){ return { id: r.dataset.treeId, missing: r.classList.contains('is-missing'), text: r.textContent.replace(/\\s+/g, ' ') }; }); })()");
  check(SX, '路径弹窗按树保存：切树选择保留，保存后失效红标消失（Alpha 2_WIP/02_3D / Beta docs/sub）', pdA2.picked === '2_WIP/02_3D' && pdA2.active.indexOf('2_WIP/02_3D') !== -1 && pathFixed.length === 2 && pathFixed[0].missing === false && pathFixed[0].text.indexOf('2_WIP/02_3D') !== -1 && pathFixed[1].text.indexOf('docs/sub') !== -1, JSON.stringify({ pdA2, pathFixed }));
  await press('.t16949-path-edit');
  await waitFor(async () => (await dialogTitle()) === '编辑关联目录', 4000);
  await press('.wb-dialog .t16949-path-clear');
  await sleep(80);
  const clearedPicked = await run("document.querySelector('.wb-dialog .t16949-path-picked').textContent");
  await clickDialogPrimary();
  await dialogClosed();
  await sleep(120);
  const afterClearRows = await run("(function(){ var rows=[].slice.call(document.querySelectorAll('.t16949-detail .t16949-path-row')); return rows.map(function(r){ return { id: r.dataset.treeId, text: r.textContent.replace(/\\s+/g, ' ') }; }); })()");
  check(SX, '路径弹窗「清空路径」保存后该树显示未设置（另一树配置保留）', clearedPicked.indexOf('未设置') !== -1 && afterClearRows[0].text.indexOf('未设置') !== -1 && afterClearRows[1].text.indexOf('docs/sub') !== -1, JSON.stringify({ clearedPicked, afterClearRows }));
  await click('.set-foot .btn-primary');
  const savedPathsFixed = await waitFor(() => {
    const t = diskSettings().template16949;
    const it = t && Array.isArray(t.items) ? t.items.filter((x) => x.id === 'it_bad')[0] : null;
    return it && it.enabled === true && JSON.stringify(it.paths) === JSON.stringify({ t_b: 'docs/sub' }) ? t : null;
  }, 6000);
  check(SX, '修复路径后再保存成功并落盘（清空的树键被移除）', !!savedPathsFixed, JSON.stringify(savedPathsFixed && savedPathsFixed.items));

  const delBeta = await pressTreeTool('Beta', '.st-tool-delete');
  await waitFor(async () => (await dialogTitle()) === '删除目录树', 4000);
  await clickDialogPrimary();
  await dialogClosed();
  await sleep(150);
  await press('.t16949-tree .ex-leaf[data-id="it_on"] .ex-node-main');
  await sleep(120);
  const afterDelTree = await run("(function(){ var rows=[].slice.call(document.querySelectorAll('.t16949-detail .t16949-path-row')); return { names: [].slice.call(document.querySelectorAll('.st-tree .st-tree-name')).map(function(n){ return n.textContent; }), count: rows.length, ids: rows.map(function(r){ return r.dataset.treeId; }), alphaText: rows[0] ? rows[0].textContent.replace(/\\s+/g, ' ') : '' }; })()");
  check(SX, '删除目录树草稿后 16949 关联目录清理该树配置并刷新列表（不留下悬空 keys）', delBeta && afterDelTree.names.join(',') === 'Alpha' && afterDelTree.count === 1 && afterDelTree.ids[0] === 't_a' && afterDelTree.alphaText.indexOf('2_WIP/01_2D') !== -1, JSON.stringify(afterDelTree));
  await click('.set-foot .btn-primary');
  const savedDelTree = await waitFor(() => {
    const s = diskSettings();
    const it = (s.template16949.items || []).filter((x) => x.id === 'it_on')[0];
    return s.standardTrees.trees.length === 1 && s.standardTrees.trees[0].name === 'Alpha' && it && JSON.stringify(it.paths) === JSON.stringify({ t_a: '2_WIP/01_2D' }) ? s : null;
  }, 6000);
  check(SX, '保存后磁盘仅保留 Alpha 树，模板 paths 只留存在的树键', !!savedDelTree && (savedDelTree.template16949.items || []).every((it) => Object.keys(it.paths || {}).every((k) => k === 't_a')), JSON.stringify(savedDelTree && savedDelTree.template16949.items));

  await run("window.Workbench.kernel.open('home')");
  await waitFor(async () => (await run("window.Workbench.kernel.active()")) === 'home', 3000);
  const cleanLeave = await run("({ active: window.Workbench.kernel.active(), dlg: document.querySelectorAll('.wb-dialog').length })");
  check(SX, '无未保存修改离开设置页：直接切换不弹守卫', cleanLeave.active === 'home' && cleanLeave.dlg === 0, JSON.stringify(cleanLeave));
  await run("window.Workbench.kernel.open('settings')");
  await waitFor(async () => run("!!document.querySelector('.t16949-sec') && !!document.querySelector('input.set-input')"), 8000);

  const savedNameBefore = diskSettings().appName;
  await setInput('input.set-input:not(.is-num)', '未保存甲');
  const navPending = await run("window.Workbench.kernel.open('home')");
  await waitFor(hasLeaveDlg, 3000);
  const guardOpen = await run("(function(){ var ds=[].slice.call(document.querySelectorAll('.wb-dialog')); var d=ds.filter(function(x){ return (x.querySelector('.wb-dialog-title') || {}).textContent === '离开设置页？'; })[0]; return { active: window.Workbench.kernel.active(), btns: d ? [].slice.call(d.querySelectorAll('.wb-dialog-foot button')).map(function(b){ return b.textContent.trim(); }) : [] }; })()");
  const reentry = await run("window.Workbench.kernel.open('project')");
  const dlgCountWhilePending = await run("document.querySelectorAll('.wb-dialog').length");
  check(SX, '有未保存修改离开弹三按钮守卫且防重入（挂起时其它切换被忽略）', navPending === false && guardOpen.active === 'settings' && guardOpen.btns.join(',') === '继续编辑,不保存并离开,保存并离开' && reentry === false && dlgCountWhilePending === 1, JSON.stringify({ navPending, guardOpen, reentry, dlgCountWhilePending }));
  await clickAnyDlgBtn('继续编辑');
  await sleep(150);
  const afterStay = await run("(function(){ var i=document.querySelector('input.set-input:not(.is-num)'); return { active: window.Workbench.kernel.active(), dlg: document.querySelectorAll('.wb-dialog').length, val: i ? i.value : '' }; })()");
  check(SX, '「继续编辑」关闭守卫留在设置页且草稿保留', afterStay.active === 'settings' && afterStay.dlg === 0 && afterStay.val === '未保存甲', JSON.stringify(afterStay));

  for (const mode of ['mask', 'esc', 'close']) {
    await run("window.Workbench.kernel.open('home')");
    await waitFor(hasLeaveDlg, 3000);
    if (mode === 'mask') await run("document.querySelector('.wb-mask').click()");
    else if (mode === 'esc') await run("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))");
    else await run("document.querySelector('.wb-close').click()");
    await sleep(120);
    const st = await run("({ active: window.Workbench.kernel.active(), dlg: document.querySelectorAll('.wb-dialog').length })");
    check(SX, '守卫弹窗 ' + mode + ' 关闭等价继续编辑并释放锁（留在设置页）', st.active === 'settings' && st.dlg === 0, JSON.stringify(st));
  }

  await setInput('input.set-input:not(.is-num)', '不保存离开名');
  await run("window.Workbench.kernel.open('home')");
  await waitFor(hasLeaveDlg, 3000);
  await clickAnyDlgBtn('不保存并离开');
  const discardLeft = await waitFor(async () => (await run("window.Workbench.kernel.active()")) === 'home' && (await run("document.querySelectorAll('.wb-dialog').length")) === 0, 4000);
  await run("window.Workbench.kernel.open('settings')");
  await waitFor(async () => run("!!document.querySelector('.t16949-sec') && !!document.querySelector('input.set-input')"), 8000);
  const reopened = await run("({ name: document.querySelector('input.set-input:not(.is-num)').value, count: (document.querySelector('.t16949-count') || {}).textContent || '' })");
  check(SX, '「不保存并离开」放弃草稿卸载设置页并跳转；再次进入读回已保存值', !!discardLeft && reopened.name === savedNameBefore && reopened.count === '2 类 · 4 项', JSON.stringify({ discardLeft, reopened, savedNameBefore }));

  await setInput('input.set-input:not(.is-num)', '保存后离开名');
  await run("window.Workbench.kernel.open('home')");
  await waitFor(hasLeaveDlg, 3000);
  await clickAnyDlgBtn('保存并离开');
  const savedLeave = await waitFor(() => {
    const s = diskSettings();
    return s.appName === '保存后离开名' ? s : null;
  }, 6000);
  const activeAfterSaved = await waitFor(async () => (await run("window.Workbench.kernel.active()")) === 'home', 4000);
  check(SX, '「保存并离开」保存成功后才跳转，磁盘名称已更新', !!savedLeave && !!activeAfterSaved && (await run("document.querySelectorAll('.wb-dialog').length")) === 0, JSON.stringify({ name: savedLeave && savedLeave.appName, activeAfterSaved }));

  await run("window.Workbench.kernel.open('settings')");
  await waitFor(async () => run("!!document.querySelector('.t16949-sec') && !!document.querySelector('.st-tree')"), 8000);
  const delDirOk = await pressDirAction('2_WIP/01_2D', '.st-del-dir');
  await waitFor(async () => (await dialogTitle()) === '删除目录', 4000);
  await clickDialogPrimary();
  await dialogClosed();
  await sleep(150);
  await press('.t16949-tree .ex-leaf[data-id="it_on"] .ex-node-main');
  await sleep(120);
  const afterDirDel = await run("(function(){ var row=document.querySelector('.t16949-detail .t16949-path-row[data-tree-id=\"t_a\"]'); var leaf=document.querySelector('.t16949-tree .ex-leaf[data-id=\"it_on\"]'); return { missing: row ? row.classList.contains('is-missing') : false, text: row ? row.textContent.replace(/\s+/g, ' ') : '', dots: leaf ? leaf.querySelectorAll('.t16949-state-dot').length : -1 }; })()");
  check(SX, '目录树删除目录后，检查项指向它的关联路径自动清空（未设置、不标红），无路径项绿点消失', delDirOk && afterDirDel.missing === false && afterDirDel.text.indexOf('未设置') !== -1 && afterDirDel.dots === 0, JSON.stringify(afterDirDel));
  // 给启用项重新选一个路径，再重命名该目录 → 路径跟随新名字，保存不再被拦
  await press('.t16949-detail .t16949-path-edit');
  await waitFor(async () => (await dialogTitle()) === '编辑关联目录', 4000);
  await press('.wb-dialog .np-tree-item[data-path="2_WIP/02_3D"]');
  await sleep(80);
  await clickDialogPrimary();
  await dialogClosed();
  await sleep(120);
  const beforeRename = await run("(function(){ var row=document.querySelector('.t16949-detail .t16949-path-row[data-tree-id=\"t_a\"]'); var leaf=document.querySelector('.t16949-tree .ex-leaf[data-id=\"it_on\"]'); return { text: row ? row.textContent.replace(/\s+/g, ' ') : '', dots: leaf ? leaf.querySelectorAll('.t16949-state-dot').length : -1 }; })()");
  const selDir = await pressDirAction('2_WIP/02_3D', '.st-rename-dir');
  await waitFor(async () => (await dialogTitle()) === '重命名目录', 4000);
  await run("(function(){ var i=document.querySelector('.wb-dialog .fd-input'); if(!i) return false; i.value='02_3D_NEW'; return true; })()");
  await sleep(80);
  await clickDialogPrimary();
  await dialogClosed();
  await sleep(180);
  const afterRename = await run("(function(){ var row=document.querySelector('.t16949-detail .t16949-path-row[data-tree-id=\"t_a\"]'); var leaf=document.querySelector('.t16949-tree .ex-leaf[data-id=\"it_on\"]'); return { missing: row ? row.classList.contains('is-missing') : true, text: row ? row.textContent.replace(/\s+/g, ' ') : '', dots: leaf ? leaf.querySelectorAll('.t16949-state-dot').length : -1 }; })()");
  check(SX, '目录重命名后检查项关联路径自动跟随新目录名（不失效、绿点保留）', beforeRename.text.indexOf('2_WIP/02_3D') !== -1 && beforeRename.dots === 1 && selDir && afterRename.missing === false && afterRename.text.indexOf('2_WIP/02_3D_NEW') !== -1 && afterRename.text.indexOf('2_WIP/02_3D') === afterRename.text.indexOf('2_WIP/02_3D_NEW') && afterRename.dots === 1, JSON.stringify({ before: beforeRename, after: afterRename }));
  await click('.set-foot .btn-primary');
  const savedFollow = await waitFor(() => {
    const s = diskSettings();
    const it = (s.template16949.items || []).filter((x) => x.id === 'it_on')[0];
    const dirs = (s.standardTrees.trees[0] || {}).dirs || [];
    return it && JSON.stringify(it.paths) === JSON.stringify({ t_a: '2_WIP/02_3D_NEW' }) && dirs.indexOf('2_WIP/02_3D_NEW') !== -1 && dirs.indexOf('2_WIP/02_3D') === -1 ? s : null;
  }, 6000);
  check(SX, '改树（删除 + 重命名）后保存成功：目录与检查项路径一并落盘', !!savedFollow, JSON.stringify(savedFollow && savedFollow.template16949.items));
  // 保存成功后改名称触发守卫并放弃修改，回滚到已保存状态
  await setInput('input.set-input:not(.is-num)', '未保存乙');
  await run("window.Workbench.kernel.open('home')");
  await waitFor(hasLeaveDlg, 3000);
  await clickAnyDlgBtn('不保存并离开');
  await waitFor(async () => (await run("window.Workbench.kernel.active()")) === 'home' && (await run("document.querySelectorAll('.wb-dialog').length")) === 0, 4000);
  const afterRollback = await run("({ active: window.Workbench.kernel.active(), dlg: document.querySelectorAll('.wb-dialog').length })");
  check(SX, '「不保存并离开」放弃草稿后离开设置页不再弹守卫', afterRollback.active === 'home' && afterRollback.dlg === 0, JSON.stringify(afterRollback));

  // 设置文件导入移除目录树：清理关联目录草稿且不误判未保存；导出/导入仍只写 4 键
  await run("window.Workbench.kernel.open('settings')");
  await waitFor(async () => run("!!document.querySelector('.t16949-sec') && !!document.querySelector('.st-tree')"), 8000);
  const importFile = path.join(tmpRoot, 'import-tree-clean.json');
  fs.writeFileSync(
    importFile,
    JSON.stringify({
      kind: 'workbench-settings',
      version: 1,
      exportedAt: '2026-12-16T10:00:00.000Z',
      settings: {
        appName: '导入清理后',
        appearance: { sidebarBg: '#223344', sidebarFg: '#eeeeee' },
        standardTrees: {
          trees: [
            { id: 'imp_g', name: 'Gamma', dirs: ['g1', 'g1/sub'] },
            { id: 'imp_h', name: 'G1', dirs: ['h1'] },
            { id: 'imp_i', name: 'G2', dirs: ['i1'] },
          ],
          activeId: 'imp_g',
        },
        newProjectPreset: { sections: [] },
      },
    }),
    'utf8'
  );
  openDialogRes = { canceled: false, filePaths: [importFile] };
  await click('.cfg-import');
  await waitFor(async () => (await dialogTitle()) === '保留 3 棵目录树', 5000);
  await run(`(function(){
    function row(name){ return [].slice.call(document.querySelectorAll('.cfg-pick-row')).filter(function(r){ return (r.querySelector('.cfg-pick-name') || {}).textContent === name; })[0]; }
    ['Gamma','G1','G2'].forEach(function(name){ var r = row(name); if (r) r.querySelector('.cfg-pick-check').click(); });
    var g = row('Gamma'); if (g) g.querySelector('.cfg-pick-active').click();
    return true;
  })()`);
  await run("(function(){ var bs=[].slice.call(document.querySelectorAll('.wb-dialog-foot button')); var b=bs.filter(function(x){ return x.textContent.trim()==='保留并套用'; })[0]; if(b) b.click(); return true; })()");
  const importApplied = await waitFor(() => {
    const s = diskSettings();
    return s.appName === '导入清理后' && s.standardTrees.trees.length === 3 && s.standardTrees.trees.map((t) => t.name).join(',') === 'Gamma,G1,G2' && s.standardTrees.trees[0].name === 'Gamma' ? s : null;
  }, 6000);
  await waitFor(async () => run("[].slice.call(document.querySelectorAll('.st-tree .st-tree-name')).some(function(n){ return n.textContent === 'Gamma'; }) && document.querySelectorAll('.st-tree .st-tree-name').length === 3"), 5000);
  await press('.t16949-tree .ex-leaf[data-id="it_on"] .ex-node-main');
  await sleep(150);
  const importRows = await run("(function(){ var rows=[].slice.call(document.querySelectorAll('.t16949-detail .t16949-path-row')); return { count: rows.length, names: rows.map(function(r){ var n=r.querySelector('.t16949-path-tree-name'); return n ? n.textContent : ''; }), allUnset: rows.every(function(r){ return r.textContent.indexOf('未设置') !== -1; }) }; })()");
  const diskAfterImport = diskSettings();
  const storedItOn = diskAfterImport.template16949.items.filter((x) => x.id === 'it_on')[0];
  check(SX, '导入设置 3 选移除旧树：关联目录清理为只剩新树（未设置）；磁盘 16949 表仍未被导入覆写', !!importApplied && importRows.count === 3 && importRows.names.join(',').indexOf('Alpha') === -1 && importRows.names[0].indexOf('Gamma') !== -1 && importRows.allUnset && storedItOn && storedItOn.paths.t_a === '2_WIP/02_3D_NEW', JSON.stringify({ importRows, stored: storedItOn && storedItOn.paths }));
  await run("window.Workbench.kernel.open('home')");
  await waitFor(async () => (await run("window.Workbench.kernel.active()")) === 'home', 3000);
  const importLeave = await run("({ active: window.Workbench.kernel.active(), dlg: document.querySelectorAll('.wb-dialog').length })");
  check(SX, '导入清理后同步未保存状态：可无守卫直接离开设置页', importLeave.active === 'home' && importLeave.dlg === 0, JSON.stringify(importLeave));

  // 重置设置清空检查项路径配置
  await run("window.Workbench.kernel.open('settings')");
  await waitFor(async () => run("!!document.querySelector('.t16949-sec') && !!document.querySelector('.st-tree')"), 8000);
  await press('.t16949-tree .ex-leaf[data-id="it_on"] .ex-node-main');
  await sleep(120);
  await press('.t16949-path-edit');
  await waitFor(async () => (await dialogTitle()) === '编辑关联目录', 4000);
  await press('.wb-dialog .np-tree-item[data-path="g1"]');
  await clickDialogPrimary();
  await dialogClosed();
  await sleep(120);
  const setGammaPath = await run("(function(){ var r=document.querySelector('.t16949-detail .t16949-path-row'); return r ? r.textContent.replace(/\\s+/g, ' ') : ''; })()");
  await click('.set-foot button');
  await waitFor(async () => (await dialogTitle()) === '恢复默认设置', 4000);
  await clickDialogPrimary();
  await dialogClosed();
  await sleep(150);
  await press('.t16949-tree .ex-leaf[data-id="ti_1"] .ex-node-main');
  await sleep(120);
  const resetRows = await run("(function(){ var rows=[].slice.call(document.querySelectorAll('.t16949-detail .t16949-path-row')); return { count: rows.length, text: rows[0] ? rows[0].textContent.replace(/\\s+/g, ' ') : '', trees: [].slice.call(document.querySelectorAll('.st-tree .st-tree-name')).map(function(n){ return n.textContent; }) }; })()");
  check(SX, '恢复默认重置后关联目录区只剩 Default 且检查项路径清空（不残留旧树配置）', setGammaPath.indexOf('g1') !== -1 && resetRows.count === 1 && resetRows.text.indexOf('未设置') !== -1 && resetRows.trees.join(',') === 'Default', JSON.stringify({ setGammaPath, resetRows }));

  check('无渲染进程报错', errors.length === 0, errors.join(' | '));
  finish();
}).catch((e) => {
  check('冒烟脚本执行', false, e && e.stack);
  finish();
});

function finish() {
  console.log('\n===== 16949 资源管理器冒烟 =====');
  // 汇总输出（逐条已实时打印）
  const passed = results.length - failed;
  console.log(failed ? '通过 ' + passed + ' 项，失败 ' + failed + ' 项' : '全部通过：' + passed + ' 项');
  if (errors.length) console.log('渲染进程报错: ' + errors.join(' | '));
  if (failed) console.log('临时目录未清理，便于排查: ' + tmpRoot);
  else {
    try {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    } catch (_) {}
  }
  app.exit(failed ? 1 : 0);
}
