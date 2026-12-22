'use strict';

/**
 * 知识库页面 · Electron 冒烟（真实窗口，show:false，临时数据与临时仓库/标准件库）
 * ---------------------------------------------------------------
 * 验证：左侧「知识库」入口、首次选择仓库自动同步、不再生成参考关系总览、知识库页不再重复放参考管理；
 *       标准件库扫描/合规提醒/工作台内整理/新建大类/关联到项目并生成双链；
 *       项目管理右侧参考抽屉：添加/编辑/跳转、外部参考与打开文件夹、标准件展示、与右下工具栏等宽；
 *       打开项目笔记/知识库与首页「在 Obsidian 打开」。
 * IPC 用真实 knowledge-manager + 临时目录 / 假 shell / 假打开路径，不弹原生框、不启动 Obsidian。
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
put('卡扣类/门板卡扣/门板卡扣.CATPart');
put('卡扣类/门板卡扣/门板卡扣.CATDrawing');
put('卡扣类/散落.CATPart');
put('卡扣类/散落.pdf');
put('支架类/支架/支架.CATPart');
put('支架类/支架/子目录/说明.pdf');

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
    dialog: {
      showOpenDialog: async (mwOrOpts, maybeOpts) => {
        const opts = maybeOpts || mwOrOpts || {};
        const isStd = String(opts.title || '').indexOf('标准件') !== -1;
        return { canceled: false, filePaths: [isStd ? stdDir : vaultDir] };
      },
    },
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

  // 1. 知识库入口与首次设置
  const navBtn = await run("(function(){ var b=document.querySelector('#nav button[data-id=\"knowledge\"]'); return b ? b.textContent.trim() : ''; })()");
  check('左侧导航出现「知识库」入口', navBtn === '知识库', navBtn);
  await click('#nav button[data-id="knowledge"]');
  const setup = await waitFor(async () => (await run("(function(){ var t=document.querySelector('.kn-setup-title'); return t ? t.textContent : ''; })()")) === '先设置知识库文件夹', 5000);
  check('未设置仓库时显示引导与选择按钮', !!setup);
  await click('.mod-knowledge [data-act="choose-vault"]');
  const synced = await waitFor(async () => {
    const rows = await run("document.querySelectorAll('.kn-proj').length");
    const saved = knowledgeMgr.getConfig();
    return fs.existsSync(path.join(vaultDir, '主页.md')) && rows === 2 && saved && saved.vaultPath ? true : false;
  }, 10000);
  const overviewPath = path.join(vaultDir, '项目', '前保险杠项目', '前保险杠项目-总览.md');
  const refNoteA = path.join(vaultDir, '项目', '前保险杠项目', '前保险杠项目-参考资料.md');
  const refNoteB = path.join(vaultDir, '项目', '门板项目', '门板项目-参考资料.md');
  check('选择文件夹后自动同步：项目笔记落盘、不生成参考关系总览', !!synced && fs.existsSync(overviewPath) && !fs.existsSync(path.join(vaultDir, '参考关系总览.md')) && !fs.readFileSync(path.join(vaultDir, '主页.md'), 'utf8').includes('参考关系总览'));
  const dupUi = await run("({refs:!!document.querySelector('.mod-knowledge .kn-refs'), manage:!!document.querySelector('.mod-knowledge [data-act=\"manage-ref\"]'), add:!!document.querySelector('.mod-knowledge [data-act=\"add-ref\"]'), std:!!document.querySelector('.mod-knowledge .kn-std')})");
  check('知识库页只做知识库：没有参考关系卡片/参考项目按钮，出现标准件库卡片', !dupUi.refs && !dupUi.manage && !dupUi.add && dupUi.std, JSON.stringify(dupUi));

  // 2. 标准件库：选择文件夹 → 扫描 → 工作台内整理 → 新建大类 → 关联到项目
  await click('.mod-knowledge [data-std-act="choose-dir"]');
  const scanned = await waitFor(async () => {
    const info = await run("(function(){ var c=document.querySelector('.mod-knowledge .kn-std'); if(!c) return null; return { cats:c.querySelectorAll('.kn-std-cat').length, issues:c.querySelectorAll('.kn-std-issue').length, text:c.textContent.replace(/\\s+/g,' ').trim() }; })()");
    return info && info.cats === 2 && info.issues === 2 ? info : null;
  }, 8000);
  check('选择标准件文件夹后列出大类并提示 2 处不合规（散落文件 + 嵌套子文件夹）', !!scanned && scanned.text.indexOf('卡扣类') !== -1 && scanned.text.indexOf('支架类') !== -1 && scanned.text.indexOf('有 2 处存放不合规') !== -1, JSON.stringify(scanned));
  await click('.mod-knowledge .kn-std-issue[data-issue-type="flat-files"] [data-std-act="organize"]');
  const orgDlg = await waitFor(async () => (await dlgTitle()) === '整理成标准件', 3000);
  await clickText('整理');
  const orgDone = await waitFor(() => fs.existsSync(path.join(stdDir, '卡扣类', '散落', '散落.CATPart')) && fs.existsSync(path.join(stdDir, '卡扣类', '散落', '散落.pdf')), 6000);
  check('工作台内整理散落文件：弹窗确认后自动建标准件文件夹并移入同名文件', !!orgDlg && !!orgDone);
  await waitFor(async () => (await run("!!document.querySelector('.mod-knowledge .kn-std-issue[data-issue-type=\"nested-dir\"] [data-std-act=\"flatten\"]')")) === true, 4000);
  await click('.mod-knowledge .kn-std-issue[data-issue-type="nested-dir"] [data-std-act="flatten"]');
  const flatConfirm = await waitFor(async () => (await dlgTitle()) === '整理标准件文件夹', 3000);
  await clickText('移到本层');
  const flatDone = await waitFor(() => fs.existsSync(path.join(stdDir, '支架类', '支架', '说明.pdf')) && !fs.existsSync(path.join(stdDir, '支架类', '支架', '子目录')), 6000);
  check('工作台内整理标准件文件夹：把子文件夹里的文件移到本层', !!flatConfirm && !!flatDone);
  const noIssues = await waitFor(async () => (await run("document.querySelectorAll('.mod-knowledge .kn-std-issue').length")) === 0, 4000);
  check('整理完成后知识库页合规提示消失', !!noIssues);
  await click('.mod-knowledge [data-std-act="create-category"]');
  await waitFor(async () => (await dlgTitle()) === '新建大类', 3000);
  await setField('category-name', '弹簧类');
  await clickText('新建');
  const catMade = await waitFor(() => fs.existsSync(path.join(stdDir, '弹簧类')), 4000);
  check('在工作台内新建大类文件夹', !!catMade);
  await waitFor(async () => (await run("document.querySelectorAll('.mod-knowledge .kn-std-cat').length")) === 3, 5000);
  const linkedBtn = await run("(function(){ var rows=[].slice.call(document.querySelectorAll('.mod-knowledge .kn-std-part')); var r=rows.filter(function(x){return x.textContent.indexOf('门板卡扣')!==-1;})[0]; var b=r && r.querySelector('[data-std-act=\"link\"]'); if(!b) return false; b.click(); return true; })()");
  const assocDlg = await waitFor(async () => (await dlgTitle()) === '关联到项目', 3000);
  await setField('note', '固定用');
  await clickText('关联');
  const stdRef = await waitFor(() => {
    const p1 = disk().projects.find((p) => p.id === 'p1');
    const hit = p1 && p1.refs && p1.refs.find((r) => r.kind === 'standard' && r.category === '卡扣类' && r.name === '门板卡扣');
    return hit ? hit : null;
  }, 5000);
  check('知识库页快速关联标准件到项目并落盘', !!linkedBtn && !!assocDlg && !!stdRef && stdRef.note === '固定用', JSON.stringify(stdRef));
  const stdNote = path.join(vaultDir, '标准件', '标准件-卡扣类-门板卡扣.md');
  const stdSynced = await waitFor(() => fs.existsSync(stdNote) && fs.readFileSync(stdNote, 'utf8').includes('前保险杠项目') && fs.readFileSync(refNoteA, 'utf8').includes('[[标准件-卡扣类-门板卡扣|卡扣类 / 门板卡扣]]'), 7000);
  check('标准件关联自动同步：项目参考资料出现链接，标准件笔记反链项目', !!stdSynced);
  const linkedChip = await run("(function(){ var rows=[].slice.call(document.querySelectorAll('.mod-knowledge .kn-std-part')); var r=rows.filter(function(x){return x.textContent.indexOf('门板卡扣')!==-1;})[0]; return r ? r.textContent : ''; })()");
  check('标准件行显示已关联项目', linkedChip.indexOf('已关联：前保险杠项目') !== -1, linkedChip);

  // 3. 项目管理右侧参考抽屉：添加工作台项目参考 / 外部参考
  await click('#nav button[data-id="project"]');
  await waitFor(async () => (await run("!!document.querySelector('.proj-ref-rail-btn')")) === true, 6000);
  await click('.proj-ref-rail-btn');
  await waitFor(async () => (await run("!document.querySelector('.proj-ref-drawer').hidden")), 3000);
  await run("document.querySelector('.proj-ref-drawer [data-ref-act=\"add\"]').click()");
  const addDlg = await waitFor(async () => (await dlgTitle()) === '添加参考关系', 3000);
  await setField('target', 'p2');
  await setField('part', '前保卡扣结构');
  await setField('note', '沿用了卡扣布置');
  await clickText('添加');
  const projRef = await waitFor(() => {
    const p1 = disk().projects.find((p) => p.id === 'p1');
    return p1 && p1.refs && p1.refs.find((r) => r.kind === 'project' && r.targetId === 'p2' && r.part === '前保卡扣结构') ? true : null;
  }, 5000);
  const projRefSynced = await waitFor(() => fs.readFileSync(refNoteA, 'utf8').includes('门板项目') && fs.readFileSync(refNoteB, 'utf8').includes('前保险杠项目'), 6000);
  check('项目管理抽屉添加工作台项目参考并双向同步到 Obsidian', !!addDlg && !!projRef && !!projRefSynced);

  await run("document.querySelector('.proj-ref-drawer [data-ref-act=\"add\"]').click()");
  await waitFor(async () => (await dlgTitle()) === '添加参考关系', 3000);
  await setField('kind', 'external');
  const pickClicked = await run("(function(){ var bs=[].slice.call(document.querySelectorAll('.wb-dialog button')); var b=bs.filter(function(x){return x.textContent.indexOf('选择文件夹')!==-1;})[0]; if(!b) return false; b.click(); return true; })()");
  const pathFilled = await waitFor(async () => (await run("(document.querySelector('.wb-dialog [data-field=\"path\"]')||{}).value")) === extDir, 4000);
  await setField('customer', '北汽');
  await setField('name', '外部风道项目');
  await setField('ext-part', '风道');
  await clickText('添加');
  const extRef = await waitFor(() => {
    const p1 = disk().projects.find((p) => p.id === 'p1');
    return p1 && p1.refs && p1.refs.find((r) => r.kind === 'external' && r.name === '外部风道项目' && r.path === extDir) ? true : null;
  }, 5000);
  const extNote = path.join(vaultDir, '外部参考', '外部参考-北汽-外部风道项目.md');
  const extSynced = await waitFor(() => fs.existsSync(extNote) && fs.readFileSync(extNote, 'utf8').includes('前保险杠项目') && fs.readFileSync(path.join(vaultDir, '主页.md'), 'utf8').includes('外部参考-北汽-外部风道项目'), 7000);
  check('添加外部参考（选路径+主机厂+项目名）：落盘并同步到 Obsidian 外部参考分类', !!pickClicked && !!pathFilled && !!extRef && !!extSynced);
  await waitFor(async () => (await run("document.querySelectorAll('.proj-ref-drawer .proj-ref-row').length")) >= 3, 5000);
  const kinds = await run("[].slice.call(document.querySelectorAll('.proj-ref-drawer [data-ref-kind]')).map(function(n){return n.getAttribute('data-ref-kind');}).join(',')");
  const drawerText = await run("document.querySelector('.proj-ref-drawer').textContent.replace(/\\s+/g,' ').trim()");
  check('参考抽屉统一显示工作台项目/外部参考/标准件三类，不再有其它重复入口', kinds.indexOf('project') !== -1 && kinds.indexOf('external') !== -1 && kinds.indexOf('standard') !== -1 && drawerText.indexOf('门板项目') !== -1 && drawerText.indexOf('外部风道项目') !== -1 && drawerText.indexOf('卡扣类 / 门板卡扣') !== -1, JSON.stringify({ kinds, text: drawerText.slice(0, 180) }));
  await run("document.querySelector('.proj-ref-drawer [data-ref-kind=\"external\"] [data-ref-act=\"open-folder\"]').click()");
  const folderOpened = await waitFor(async () => openedPaths[openedPaths.length - 1] === extDir, 4000);
  check('外部参考「打开文件夹」调用系统打开参考所在文件夹', !!folderOpened, JSON.stringify(openedPaths));

  const layout = await run("(function(){ var r=document.querySelector('.proj-ref-rail-btn'), d=document.querySelector('.proj-dock'), dk=d.getBoundingClientRect(), rr=r.getBoundingClientRect(); return { railW:Math.round(rr.width), dockW:Math.round(dk.width), gap:Math.round(dk.top-rr.bottom), align:Math.abs(rr.right-dk.right) <= 1 }; })()");
  check('参考窄轨与右下工具栏同宽（68px）、间距 16px、右缘对齐', layout.railW === 68 && layout.dockW === 68 && layout.gap === 16 && layout.align, JSON.stringify(layout));

  await run("document.querySelector('.proj-ref-drawer [data-ref-kind=\"project\"] [data-ref-act=\"jump\"]').click()");
  const jumped = await waitFor(async () => {
    const counts = await run("(function(){ var r=document.querySelector('.proj-ref-rail'); return { out:r.querySelector('[data-ref-count=\"out\"]').textContent, inn:r.querySelector('[data-ref-count=\"in\"]').textContent }; })()");
    return disk().activeProjectId === 'p2' && counts.out === '0' && counts.inn === '1' ? counts : null;
  }, 5000);
  check('参考抽屉点工作台项目跳转，并被参考计数刷新为 参考 0 / 被参考 1', !!jumped, JSON.stringify(jumped));
  await click('.proj-ref-rail-btn');
  await waitFor(async () => (await run("!document.querySelector('.proj-ref-drawer').hidden && document.querySelector('.proj-ref-drawer').textContent.indexOf('前保险杠项目') !== -1")), 3000);
  await run("document.querySelector('.proj-ref-drawer [data-ref-list=\"in\"] [data-ref-act=\"jump\"]').click()");
  await waitFor(async () => disk().activeProjectId === 'p1', 5000);
  await click('.proj-ref-rail-btn');
  await waitFor(async () => (await run("!document.querySelector('.proj-ref-drawer').hidden && !!document.querySelector('.proj-ref-drawer [data-ref-kind=\"project\"] [data-ref-act=\"edit\"]')")), 3000);
  await run("document.querySelector('.proj-ref-drawer [data-ref-kind=\"project\"] [data-ref-act=\"edit\"]').click()");
  const editDlg = await waitFor(async () => (await dlgTitle()) === '编辑参考关系', 3000);
  await setField('part', '仪表板卡扣');
  await clickText('保存');
  const edited = await waitFor(() => {
    const p1 = disk().projects.find((p) => p.id === 'p1');
    const r = p1 && p1.refs && p1.refs.find((x) => x.kind === 'project' && x.targetId === 'p2');
    return r && r.part === '仪表板卡扣' ? r : null;
  }, 4000);
  check('参考抽屉编辑工作台项目参考并落盘', !!editDlg && !!edited);

  // 4. 打开项目笔记 / 打开知识库
  await click('#nav button[data-id="knowledge"]');
  await waitFor(async () => (await run("!!document.querySelector('.mod-knowledge .kn-proj')")) === true, 5000);
  const beforeOpen = opened.length;
  await click('.mod-knowledge [data-act="open-note"][data-id="p1"]');
  const openedProject = await waitFor(async () => opened.length > beforeOpen, 5000);
  await click('.mod-knowledge [data-act="open-vault"]');
  const openedHome = await waitFor(async () => opened.some((u) => decodeURIComponent(u).indexOf('主页.md') !== -1), 5000);
  check('打开项目笔记与知识库均调用 obsidian://open?path=', !!openedProject && !!openedHome && decodeURIComponent(opened[0]).indexOf('前保险杠项目-总览.md') !== -1, JSON.stringify(opened));

  // 5. 首页「在 Obsidian 打开」按钮
  await click('#nav button[data-id="home"]');
  const homeBtn = await waitFor(async () => (await run("!!document.querySelector('#home-open-obsidian')")) === true, 5000);
  const beforeHomeOpen = opened.length;
  await click('#home-open-obsidian');
  const homeOpened = await waitFor(async () => opened.length > beforeHomeOpen && opened[opened.length - 1].indexOf(encodeURIComponent('前保险杠项目-总览.md')) !== -1, 6000);
  check('首页「在 Obsidian 打开」按钮同步并打开当前项目笔记', !!homeBtn && !!homeOpened, JSON.stringify(opened.slice(-2)));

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
