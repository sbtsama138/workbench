'use strict';

/**
 * 第三步 · 升级收编提示 + 删除项目二选一 · Electron 冒烟（真实窗口，show:false，临时目录）
 * ---------------------------------------------------------------
 * 验证：
 *   1. 启动数据收编：旧 .work/项目索引.md 与标签 md 进数据库、原件移走、留备份；
 *      项目管理页首次进入弹一次升级说明（备份位置 + 收编数量）；
 *   2. 删除项目弹窗：必须明确选「保留档案 / 一并移除」与参考处理方式，输入项目名才能删；
 *      选「保留档案」调 wbAssets.markProjectDeleted，选「一并移除」调 wbAssets.purgeProject；
 *      其他项目指向它的参考按选择保留为失效提示或一并移除；磁盘文件夹不动。
 * 运行：node scripts/step3-smoke.js
 */
require('./smoke-stdio');
if (require('./smoke-stdio').relaunch(__filename)) return;

const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-step3-smoke-'));
process.env.WB_DATA_DIR = path.join(tmpRoot, 'data');
const store = require('../lib/store');
const inst = store.init({ getPath: () => process.env.WB_DATA_DIR });
const LM = require('../src/modules/home/lifecycle-model');
const treePreset = require('../lib/tree-preset');
const Upgrade = require('../lib/project-upgrade');
const pfs = require('../lib/project-fs');
app.on('window-all-closed', () => {});

const dir1 = path.join(tmpRoot, '项目一号');
const dir2 = path.join(tmpRoot, '项目二号');
const tagDir = path.join(dir1, '2_WIP', '01_2D');
fs.mkdirSync(path.join(dir1, '.work'), { recursive: true });
fs.mkdirSync(tagDir, { recursive: true });
fs.mkdirSync(dir2, { recursive: true });
fs.writeFileSync(path.join(dir1, '.work', '项目索引.md'), '# 零件管理\n- 日期分类：否\n\n## 零件 2D\n- 索引：idx-a\n- 路径：' + tagDir + '\n\n# 已删版块\n- 日期分类：否\n', 'utf8');
fs.writeFileSync(path.join(tagDir, 'idx-a.md'), '# 零件 2D\n\n## 旧文件.stp 2026-12-01 09:00\n', 'utf8');

const seed = store.defaultData();
const tpl = seed.settings.template16949;
function mk(id, name, rootPath) {
  return {
    id: id, name: name, customer: '', status: 'doing', refs: [], createdAt: 1765100000000,
    fields: [], stages: [], links: [], rootPath: rootPath, tags: [], sections: [], subsections: [],
    orphanIndexes: [], sectionArchive: [], archiveLog: [], mdArchive: [],
    lifecycle: LM.buildLifecycle(tpl, LM.todayStr()),
  };
}
const p1 = mk('p1', '项目一号', dir1);
p1.sections = [{ id: 'sec1', name: '零件管理', dateFolder: false }];
p1.tags = [{ id: 'tag1', section: 'sec1', name: '零件 2D', index: 'idx-a', path: tagDir, createdAt: 1 }];
p1.refs = [{ id: 'r1', kind: 'project', targetId: 'p2', part: '', note: '' }];
const p2 = mk('p2', '项目二号', dir2);
p2.refs = [{ id: 'r2', kind: 'project', targetId: 'p1', part: '', note: '' }];
seed.projects = [p1, p2];
seed.activeProjectId = 'p1';
inst.save(seed);

// 模拟主进程启动收编（main.js registerIpc 中相同调用）
const loaded = inst.load();
const upgradeReport = Upgrade.run(inst, loaded.data);

let win = null;
const errors = [];
const assetsCalls = [];
const results = [];
let failed = 0;
function check(name, ok, detail) {
  results.push({ name: name, ok: !!ok });
  if (!ok) failed++;
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok || detail === undefined ? '' : '  · ' + detail));
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, ms) {
  const deadline = Date.now() + (ms || 6000);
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
function disk() { return JSON.parse(fs.readFileSync(inst.file, 'utf8')); }
function dlgInfo() {
  return run("(function(){ var d=document.querySelector('.wb-dialog'); if(!d) return null; var btn=d.querySelector('.wb-dialog-foot .btn.is-danger'); return { title:(d.querySelector('.wb-dialog-title')||{}).textContent||'', text:d.textContent.replace(/\\s+/g,' ').trim(), disabled:btn?!!btn.disabled:null, danger:!!btn }; })()");
}
function clickText(text) {
  return run(`(function(){ var bs=[].slice.call(document.querySelectorAll('.wb-dialog button')); var b=bs.filter(function(x){return x.textContent.trim()===${JSON.stringify(text)};})[0]; if(!b) return false; b.click(); return true; })()`);
}

ipcMain.handle('store:load', () => inst.load());
ipcMain.handle('store:save', (_e, payload) => inst.save(payload));
ipcMain.handle('wb-project:path-info', (_e, p) => pfs.pathInfo(p));
ipcMain.handle('wb-project:open-path', async () => ({ ok: true }));
ipcMain.handle('wb-project:dirs-have-files', (_e, root, rels, opts) => require('../lib/dir-files').dirsHaveFiles(root, rels, opts));
ipcMain.handle('wb-project:read-project-index', () => ({ ok: true, exists: false, sections: [] }));
ipcMain.handle('wb-project:get-upgrade-report', () => Object.assign({}, upgradeReport, { acked: upgradeAcked }));
ipcMain.handle('wb-project:ack-upgrade-report', () => { upgradeAcked = true; return { ok: true }; });
let upgradeAcked = false;
ipcMain.handle('wb-assets:scan', async () => ({ ok: true, data: { version: 1, seq: 0, assets: {}, refs: [] } }));
ipcMain.handle('wb-assets:mark-project-deleted', async (_e, id) => { assetsCalls.push({ fn: 'mark', id }); return { ok: true, count: 1 }; });
ipcMain.handle('wb-assets:purge-project', async (_e, id) => { assetsCalls.push({ fn: 'purge', id }); return { ok: true, removed: 1 }; });
ipcMain.handle('wb-assets:cleanup-deleted', async () => ({ ok: true, removed: 0 }));
ipcMain.handle('wb-settings:export', () => ({ canceled: true }));
ipcMain.handle('wb-settings:import', () => ({ canceled: true }));
ipcMain.handle('wb-tree:default-seed', () => ({ ok: true, seed: treePreset.defaultTreeSeed() }));
ipcMain.handle('wb-tree:pick-folder', () => ({ canceled: true }));
ipcMain.handle('wb-meeting-watch:noop', () => null);

app.whenReady().then(async () => {
  // 1. 升级收编结果（数据层）
  const afterUp = disk();
  const up1 = afterUp.projects.find((p) => p.id === 'p1');
  check('收编：旧项目索引与标签 md 进数据库、原件移走、备份夹有副本',
    upgradeReport.ok && upgradeReport.mdCount === 2 &&
      !fs.existsSync(path.join(dir1, '.work', '项目索引.md')) && !fs.existsSync(path.join(tagDir, 'idx-a.md')) &&
      up1.sectionArchive.some((s) => s.name === '已删版块') && !up1.sections.some((s) => s.name === '已删版块') &&
      up1.archiveLog.some((e) => e.fileName === '旧文件.stp') && fs.existsSync(upgradeReport.backupDir),
    JSON.stringify({ rep: upgradeReport, arch: up1.sectionArchive.length, log: up1.archiveLog.length }));

  win = new BrowserWindow({
    width: 1440, height: 900, show: false,
    webPreferences: { preload: path.join(__dirname, '..', 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: false },
  });
  win.webContents.on('console-message', (_e, level, message) => {
    if (message && message.indexOf('Electron Security Warning') !== -1) return;
    if (level >= 2) errors.push(message);
  });
  await win.loadFile(path.join(__dirname, '..', 'src', 'index.html'));
  run = (js) => win.webContents.executeJavaScript(js, true);
  const booted = await waitFor(async () => (await run("!!document.querySelector('.lc-nav')")) === true, 15000);
  check('工作台启动并进入首页', !!booted);
  if (!booted) return finish();

  // 2. 进入项目管理 → 弹出一次升级收编说明
  await run("window.Workbench.kernel.open('project')");
  const notice = await waitFor(async () => {
    const t = await run("(function(){ var d=document.querySelector('.wb-dialog'); return d ? d.textContent.replace(/\\s+/g,' ').trim() : ''; })()");
    return t.indexOf('已收编旧文件夹里的索引') !== -1 ? t : '';
  }, 6000);
  check('首次进入项目管理弹出升级说明（收编 2 份、不再写索引 md、给出备份位置）',
    !!notice && notice.indexOf('2 份旧索引') !== -1 && notice.indexOf('不再往项目文件夹里写索引 md') !== -1 && notice.indexOf(upgradeReport.backupDir) !== -1,
    notice.slice(0, 220));
  await clickText('我知道了');
  await sleep(200);

  // 3. 删除当前项目 p1：二选一 + 参考处理，必选且须输入项目名
  await run("window.WBProjectRemove.run()");
  const dlg0 = await waitFor(async () => {
    const d = await dlgInfo();
    return d && d.title === '删除项目' ? d : null;
  }, 5000);
  check('删除项目弹窗：含档案二选一与参考处理选项，未选择且未输入名称时删除按钮禁用',
    !!dlg0 && dlg0.text.indexOf('保留档案') !== -1 && dlg0.text.indexOf('一并移除（删干净）') !== -1 &&
      dlg0.text.indexOf('保留为失效提示') !== -1 && dlg0.text.indexOf('项目二号') !== -1 && dlg0.disabled === true,
    JSON.stringify(dlg0 && { title: dlg0.title, disabled: dlg0.disabled, text: dlg0.text.slice(0, 200) }));
  // 只输入名称但不选处理方式 → 仍禁用
  await run("(function(){ var i=document.querySelector('.del-input'); i.value='项目一号'; i.dispatchEvent(new Event('input',{bubbles:true})); return true; })()");
  const stillDisabled = await run("(function(){ var b=document.querySelector('.wb-dialog-foot .btn.is-danger'); return !!b.disabled; })()");
  await run("(function(){ var r=document.querySelector('input[name=\"del-archive\"][value=\"keep\"]'); r.checked=true; r.dispatchEvent(new Event('change',{bubbles:true})); return true; })()");
  const refStillDisabled = await run("(function(){ var b=document.querySelector('.wb-dialog-foot .btn.is-danger'); return !!b.disabled; })()");
  await run("(function(){ var r=document.querySelector('input[name=\"del-refs\"][value=\"keep\"]'); r.checked=true; r.dispatchEvent(new Event('change',{bubbles:true})); return true; })()");
  const enabled = await run("(function(){ var b=document.querySelector('.wb-dialog-foot .btn.is-danger'); return b ? !b.disabled : false; })()");
  check('删除项目：未选档案处理方式或未选参考处理方式时禁用，选齐并输入项目名后才可点',
    stillDisabled === true && refStillDisabled === true && enabled === true, JSON.stringify({ stillDisabled, refStillDisabled, enabled }));
  await clickText('删除');
  const deleted1 = await waitFor(() => !disk().projects.some((p) => p.id === 'p1'), 6000);
  const left2 = disk().projects.find((p) => p.id === 'p2');
  await sleep(250);
  check('删除 p1（保留档案 + 参考保留为失效提示）：项目移除、p2 的参考保留、调用 markProjectDeleted、磁盘文件夹仍在',
    !!deleted1 && left2.refs.some((r) => r.targetId === 'p1') && assetsCalls.some((c) => c.fn === 'mark' && c.id === 'p1') &&
      fs.existsSync(dir1) && fs.existsSync(path.join(tagDir, 'idx-a.md')) === false,
    JSON.stringify({ assetsCalls, refs: left2 && left2.refs }));
  await clickText('我知道了');
  await sleep(250);

  // 4. 删除 p2：一并移除
  await run("window.WBProjectRemove.run()");
  await waitFor(async () => (await dlgInfo()) && (await dlgInfo()).title === '删除项目', 5000);
  await run("(function(){ var r=document.querySelector('input[name=\"del-archive\"][value=\"purge\"]'); r.checked=true; r.dispatchEvent(new Event('change',{bubbles:true})); var i=document.querySelector('.del-input'); i.value='项目二号'; i.dispatchEvent(new Event('input',{bubbles:true})); return true; })()");
  await clickText('删除');
  const deleted2 = await waitFor(() => disk().projects.length === 0, 6000);
  await sleep(250);
  check('删除 p2（一并移除）：项目清空、调用 purgeProject、磁盘文件夹不动',
    !!deleted2 && assetsCalls.some((c) => c.fn === 'purge' && c.id === 'p2') && fs.existsSync(dir2),
    JSON.stringify({ assetsCalls }));
  await clickText('我知道了');
  check('无渲染进程报错', errors.length === 0, errors.join(' | '));
  finish();
}).catch((e) => {
  check('第三步冒烟脚本执行', false, e && e.stack ? e.stack : String(e));
  finish();
});

function finish() {
  console.log('\n===== 第三步 · 升级收编与删除项目冒烟 =====');
  const passed = results.length - failed;
  console.log(failed ? '通过 ' + passed + ' 项，失败 ' + failed + ' 项' : '通过 ' + passed + ' 项（全部通过）');
  if (errors.length) console.log('渲染进程报错: ' + errors.join(' | '));
  if (failed) console.log('临时目录未清理，便于排查: ' + tmpRoot);
  else {
    try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch (_) {}
  }
  app.exit(failed ? 1 : 0);
}
