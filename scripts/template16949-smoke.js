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
function check(name, ok, detail) {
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
const { sleep, waitFor, dialogTitle, click, press, setInput, clickDialogPrimary, dialogClosed } = H;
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
      detailActions: [].slice.call(document.querySelectorAll('.t16949-detail .ex-act')).map(function(b){ return b.textContent.trim(); }),
      formHintUsesLc: true,
    };
  })()`);
  check('16949 标题 / 计数文案为「16949 检查表」且 5 类 31 项', shape.title === '16949 检查表' && shape.count === '5 类 · 31 项' && shape.groups === 5 && shape.items === 31, JSON.stringify({ title: shape.title, count: shape.count, groups: shape.groups, items: shape.items }));
  check('顶部 4 个纯图标按钮（添加类别 / 添加检查项 / 编辑 / 删除）统一 20px 图标、无内联 SVG', shape.toolActs.join(',') === 'add-group,add-item,edit,del' && shape.toolIconsOk && shape.toolTextEmpty && shape.svg === 0 && shape.icoW === '20px' && shape.icoH === '20px', JSON.stringify({ acts: shape.toolActs, ico: shape.icoW + 'x' + shape.icoH, svg: shape.svg }));
  check('左树右详情双栏布局：默认选中 A 类并显示详情 / 子项列表 / 添加编辑删除入口', shape.display === 'grid' && shape.cols === 2 && shape.selectedKind === 'group' && shape.detailTitle === '旧键类别' && shape.detailChildren === 9 && shape.detailActions.join(',') === '添加检查项,编辑类别,删除类别', JSON.stringify({ title: shape.detailTitle, children: shape.detailChildren, actions: shape.detailActions }));
  const firstChildName = await txt('.t16949-detail .t16949-child .ex-child-name');
  check('右侧检查项列表展示迁移内容（旧键人机）', firstChildName.indexOf('旧键人机') === 0, firstChildName);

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
  check('点左侧检查项：选中高亮，右侧显示名称 / 所属类别 / 描述与编辑删除入口', itemSel.id === 'ti_2' && itemSel.title === '法规' && itemSel.meta.indexOf('旧键类别') !== -1 && itemSel.meta.indexOf('设计满足法规要求') !== -1 && itemSel.actions.join(',') === '编辑检查项,删除检查项' && itemSel.siblings === 9, JSON.stringify(itemSel));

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
    '添加类别落草稿：6 类 31 项、树新增类别并自动选中，详情显示空子项提示',
    (await txt('.t16949-count')) === '6 类 · 31 项' && (await count('.t16949-tree .ex-branch-node')) === 6 && (await txt('.t16949-detail .t16949-detail-title')) === '新类别' && (await count('.t16949-detail .t16949-child')) === 0,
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
    !!saved1 && !('deliverableTemplate' in s1) && s1.template16949.groups.some((g) => g.name === '新类别改') && s1.template16949.items.some((it) => it.name === '改名检查项' && it.desc === '改后描述') && s1.template16949.items.every((it) => Array.isArray(it.req) && it.req.length === 6),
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

  // 10. 删除检查项（详情入口 + confirm 桩）与删除类别
  await run("(function(){ window.confirm = function(){ return true; }; return true; })()");
  // 导入后设置页刷新，重新选中新增的检查项（按名称找叶子节点）
  await press('.t16949-tree .ex-leaf[data-id="' + addedId + '"] .ex-node-main');
  await sleep(100);
  await press('.t16949-detail .t16949-detail-del');
  await sleep(150);
  check('删除检查项：32 → 31 项且树节点移除，退回类别详情', (await txt('.t16949-count')) === '6 类 · 31 项' && (await run("document.querySelectorAll('.t16949-tree .ex-leaf[data-id=\"" + addedId + "\"]').length")) === 0 && (await txt('.t16949-detail .t16949-detail-title')) === '新类别改', await txt('.t16949-count'));
  // 删除「新类别改」（当前选中类别，工具栏 trash）
  await press('.t16949-del');
  await sleep(150);
  check('删除类别：6 类 31 项 → 5 类 31 项，树分组移除', (await txt('.t16949-count')) === '5 类 · 31 项' && (await count('.t16949-tree .ex-branch-node')) === 5 && (await count('.t16949-tree .ex-leaf')) === 31, await txt('.t16949-count'));

  // 11. 删光全部类别 → 合法空检查表保存并保留空表
  let guard = 0;
  while ((await count('.t16949-tree .ex-branch-node')) > 0 && guard < 10) {
    guard++;
    await press('.t16949-del');
    await sleep(120);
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
