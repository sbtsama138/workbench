'use strict';

/**
 * 项目流程冒烟（真实 Electron 窗口，show:false）
 * ---------------------------------------------------------------
 * 在真实渲染进程 + 真实主进程 IPC 上跑完「建项目 → 建标签 → 界面反映 → 移动文件
 * → 查历史 → 删标签+清理 → 重启保持」七段，验证项目管理模块的端到端行为。
 *
 * 隔离红线（见 docs/dev-guide.md §4 测试隔离红线）：
 *   - 全程 WB_DATA_DIR 指向 os.tmpdir() 下的临时目录，不碰真实 %APPDATA%\Workbench
 *   - pickDirectory 换成「直接返回临时根」，绝不弹系统对话框
 *   - 回收站换成替身：记录调用 + 把文件搬进临时目录下的假回收站（不进系统回收站）
 *   - 所有文件操作目标都必须落在临时根内，越界直接抛错
 *
 * 运行：npm run smoke:project
 */

// 用纯 node 启动时自举成真实 electron 进程：ELECTRON_RUN_AS_NODE=1 会让 electron
// 退化成纯 Node，app / ipcMain 都不存在（与 scripts/run-smoke.js 同一处理）。
if (!process.versions.electron || process.env.ELECTRON_RUN_AS_NODE) {
  const { spawn } = require('node:child_process');
  const pathMod = require('node:path');
  const electron = require('electron');
  const env = Object.assign({}, process.env);
  delete env.ELECTRON_RUN_AS_NODE;
  const child = spawn(electron, [pathMod.join(__dirname, 'project-flow-smoke.js')], {
    stdio: 'inherit',
    env: env,
  });
  child.on('exit', (code) => process.exit(code === null ? 1 : code));
  return;
}

require('./smoke-stdio'); const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-project-smoke-'));
process.env.WB_DATA_DIR = path.join(tmpRoot, 'data');

const store = require('../lib/store');
const inst = store.init({ getPath: () => process.env.WB_DATA_DIR });
const { createProjectFs } = require('../lib/project-fs');
const projectIndex = require('../lib/project-index');
const treePreset = require('../lib/tree-preset');
// 只用纯逻辑（pathKey / orphanKey / summarize / formatStamp），不碰界面
const M = require('../src/modules/project/model');

// 「重启保持」要销毁最后一个窗口再重建。Electron 默认在「所有窗口关闭」时退出应用，
// 不挂这个空监听的话，新窗口的 loadFile 会因进程正在退出而报 ERR_FAILED(-2)。
app.on('window-all-closed', () => {});

const TEMPLATE = path.join(__dirname, '..', 'assets', 'project-template.json');
const fakeBin = path.join(tmpRoot, '.fake-recycle-bin');
const trashCalls = [];

const pfs = createProjectFs({
  templatePath: TEMPLATE,
  // 替身回收站：记录调用，并把文件搬到临时目录里的假回收站。
  // 必须真的搬走文件，否则「文件已不在原处」这条断言就成了假通过。
  trash: async (target) => {
    trashCalls.push(target);
    fs.mkdirSync(fakeBin, { recursive: true });
    fs.renameSync(target, path.join(fakeBin, path.basename(target)));
  },
});

let pickTarget = tmpRoot; // pickDirectory 的返回：临时根，绝不弹对话框
let win = null;
const errors = [];
const results = [];
let failed = 0;

// ---------------- 断言与等待 ----------------

function check(section, name, ok, detail) {
  results.push({ section: section, name: name, ok: !!ok });
  if (!ok) failed++;
  console.log((ok ? 'PASS ' : 'FAIL ') + '[' + section + '] ' + name + (ok || !detail ? '' : '  · ' + detail));
}

function sec(no, title) {
  console.log('\n--- ' + no + '. ' + title + ' ---');
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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
function diskData() {
  return JSON.parse(fs.readFileSync(inst.file, 'utf8'));
}
function diskProject() {
  const d = diskData();
  return d.projects.find((p) => p.id === d.activeProjectId) || d.projects[0] || null;
}
/** 越界守卫：任何文件操作都不许跑出临时根 */
function inside(p) {
  const abs = path.resolve(String(p));
  const base = path.resolve(tmpRoot);
  if (abs !== base && abs.indexOf(base + path.sep) !== 0) throw new Error('越界路径: ' + abs);
  return abs;
}
function walk(root, out) {
  const acc = out || { dirs: [], files: [] };
  fs.readdirSync(root).forEach((name) => {
    const p = path.join(root, name);
    if (fs.lstatSync(p).isDirectory()) {
      acc.dirs.push(p);
      walk(p, acc);
    } else {
      acc.files.push(p);
    }
  });
  return acc;
}
const today = () => M.formatStamp(new Date()).slice(0, 10);
/** md 首行（去掉 CR 与首尾空白）：标签 md 的首行应是标签名 */
function firstLine(file) {
  const text = fs.readFileSync(file, 'utf8');
  const nl = text.indexOf('\n');
  return (nl === -1 ? text : text.slice(0, nl)).replace(/\r$/, '').trim();
}
// ---------------- 窗口 ----------------
async function bootWindow() {
  win = new BrowserWindow({
    width: 1280,
    height: 860,
    show: false, // 全程不可见，不抢焦点、不弹任何窗口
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

/** 走真实界面新建项目：点顶部项目标签 → 下拉里选「新建项目」→ 填名称 → 下一步 */
async function newProjectViaUi(name) {
  // 顶部标签走 WBOverlay.pressClick（mousedown + mouseup），不是 pointer 事件
  const opened = await run(`(function(){
    var b = document.querySelector('.proj-bar-btn');
    if (!b) return false;
    var opt = { bubbles: true, cancelable: true, button: 0 };
    b.dispatchEvent(new MouseEvent('mousedown', opt));
    b.dispatchEvent(new MouseEvent('mouseup', opt));
    return true;
  })()`);
  if (!opened) return false;

  const menuShown = await waitFor(async () => run("document.querySelectorAll('.wb-menu-item').length"), 5000);
  if (!menuShown) return false;

  // 下拉里第一段是项目列表，必须按文本找「新建项目」，不能按位置点
  const clickedNew = await run(`(function(){
    var items = [].slice.call(document.querySelectorAll('.wb-menu-item'));
    var item = items.filter(function (n) { return n.textContent.indexOf('新建项目') !== -1; })[0];
    if (!item) return false;
    item.click();
    return true;
  })()`);
  if (!clickedNew) return false;

  const shown = await waitFor(async () => run("document.querySelectorAll('.wb-dialog .fd-input').length"), 5000);
  if (!shown) return false;

  await run(`(function(){
    var input = document.querySelector('.wb-dialog .fd-input');
    input.value = ${JSON.stringify(name)};
    input.dispatchEvent(new Event('input', { bubbles: true }));
    var btns = document.querySelectorAll('.wb-dialog-foot button');
    btns[btns.length - 1].click();
  })()`);
  // 选完父目录后多了「确认项目目录」（新建 / 复用 + 索引导入），点「创建项目」继续
  if (!(await waitFor(async () => (await dialogTitle()) === '确认项目目录', 8000))) return false;
  await run("(function(){var b=document.querySelectorAll('.wb-dialog-foot button');b[b.length-1].click();})()");
  return true;
}

/** 点右下角悬浮按钮（dock 用 pointerdown/pointerup + 500ms 内抬手才算点击） */
async function clickDock(id) {
  return run(`(function(){
    var b = document.querySelector('.proj-dock-btn[data-dock=${JSON.stringify(id)}]');
    if (!b) return false;
    var opt = { bubbles: true, cancelable: true, pointerId: 1, pointerType: 'mouse', button: 0 };
    b.dispatchEvent(new PointerEvent('pointerdown', opt));
    b.dispatchEvent(new PointerEvent('pointerup', opt));
    return true;
  })()`);
}

function dialogTitle() {
  return run("(function(){ var t = document.querySelector('.wb-dialog-title'); return t ? t.textContent : ''; })()");
}

/** 添加版块：返回「勾选框默认不勾」是否成立；对话框没出现返回 null */
async function addSectionViaUi(name) {
  if (!(await clickDock('add-section'))) return null;
  if (!(await waitFor(async () => (await dialogTitle()) === '添加版块', 5000))) return null;
  const unchecked = await run(
    "(function(){ var b = document.querySelector('.wb-dialog input[type=checkbox]'); return !!b && b.checked === false; })()"
  );
  await run(`(function(){
    var input = document.querySelector('.wb-dialog .fd-input');
    input.value = ${JSON.stringify(name)};
    input.dispatchEvent(new Event('input', { bubbles: true }));
    var btns = document.querySelectorAll('.wb-dialog-foot button');
    btns[btns.length - 1].click();
  })()`);
  return unchecked;
}

/** 移除版块：勾选 → 下一步 → 警告框再确认 */
async function removeSectionViaUi(sectionId) {
  if (!(await clickDock('remove-section'))) return false;
  if (!(await waitFor(async () => (await dialogTitle()) === '移除版块', 5000))) return false;
  const picked = await run(`(function(){
    var box = document.querySelector('.proj-sec-picker input[data-section=${JSON.stringify(sectionId)}]');
    if (!box) return false;
    box.checked = true;
    box.dispatchEvent(new Event('change', { bubbles: true }));
    var btns = document.querySelectorAll('.wb-dialog-foot button');
    btns[btns.length - 1].click();
    return true;
  })()`);
  if (!picked) return false;
  if (!(await waitFor(async () => (await dialogTitle()) === '确认移除版块', 5000))) return false;
  await run(`(function(){
    var btns = document.querySelectorAll('.wb-dialog-foot button');
    btns[btns.length - 1].click();
  })()`);
  return true;
}

/** 关掉「项目已创建」这类单按钮提示（只点最后那个按钮，等价于用户点「我知道了」） */
async function closeMessageDialog() {
  await waitFor(async () => run("document.querySelectorAll('.wb-dialog-foot button').length"), 5000);
  await run(`(function(){
    var btns = document.querySelectorAll('.wb-dialog-foot button');
    if (btns.length) btns[btns.length - 1].click();
  })()`);
  await waitFor(async () => run("document.querySelectorAll('.wb-dialog').length === 0"), 3000);
}

// ---------------- 主流程 ----------------

app.whenReady().then(mainFlow).catch((e) => {
  console.log('FAIL [流程] 冒烟脚本执行异常  · ' + (e && e.stack ? e.stack : e));
  failed++;
  finish();
});

async function mainFlow() {
  const S0 = '0 环境准备';
  const S1 = '1 建项目';
  const S2 = '2 建标签';
  const S3 = '3 界面反映';
  const S4 = '4 移动文件';
  const S5 = '5 查历史';
  const S6 = '6 删标签+清理';
  const S7 = '7 重启保持';

  sec('0', '环境准备');
  check(S0, '数据目录指向临时根（不写真实 workbench-data.json）', inside(process.env.WB_DATA_DIR) === path.resolve(process.env.WB_DATA_DIR), process.env.WB_DATA_DIR);
  const booted = await bootWindow();
  check(S0, '窗口就绪且内核已启动', booted, '期望 #nav 里有模块按钮，实际超时未出现');
  if (!booted) return finish();

  await run("window.Workbench.kernel.open('project')");
  const mounted = await waitFor(async () => run("!!document.querySelector('.proj-dock')"), 8000);
  check(S0, '项目管理模块已挂载（悬浮按钮区出现）', mounted, '期望 .proj-dock，实际未渲染');

  const dockInfo = await run(`(function(){
    var btns = [].slice.call(document.querySelectorAll('.proj-dock-btn'));
    return {
      count: btns.length,
      hasNew: !!document.querySelector('.proj-dock-btn[data-dock="new-project"]'),
      textEmpty: btns.every(function (b) { return (b.textContent || '').trim() === ''; }),
      labeled: btns.every(function (b) { return !!(b.getAttribute('aria-label') || '').trim(); }),
      docks: btns.map(function (b) { return b.dataset.dock; }),
    };
  })()`);
  check(
    S0,
    '右下角是 4 个按钮且不存在「新建项目」',
    dockInfo.count === 4 && !dockInfo.hasNew,
    '期望 4 个且无 new-project，实际 ' + JSON.stringify(dockInfo)
  );
  check(
    S0,
    '4 个按钮都没有可见文字、且都带 aria-label',
    dockInfo.textEmpty && dockInfo.labeled,
    '期望文本为空 + 都有 aria-label，实际 ' + JSON.stringify(dockInfo)
  );
  check(
    S0,
    '按钮顺序为 添加版块 / 移除版块 / 打开根目录 / 设置',
    dockInfo.docks.join(',') === 'add-section,remove-section,open-root,settings',
    '实际 ' + JSON.stringify(dockInfo.docks)
  );
  // ---- 段 1：建项目 ----
  sec('1', '建项目');
  const projDir = path.join(tmpRoot, 'proj');
  const tree = await run(`window.wbProject.createTree(${JSON.stringify(projDir)})`);
  const walked = walk(projDir);
  check(
    S1,
    'createTree 建出恰好 45 个目录',
    !!tree && tree.ok === true && walked.dirs.length === 45,
    '期望 ok=true 且 45 个目录，实际 ok=' + (tree && tree.ok) + ' error=' + (tree && tree.error) + ' 目录数=' + walked.dirs.length
  );
  const topDirs = fs.readdirSync(projDir).filter((n) => fs.statSync(path.join(projDir, n)).isDirectory());
  check(
    S1,
    '5 个顶层目录齐全且含 4_DOCS/229 其他',
    topDirs.length === 5 && walked.dirs.some((p) => path.relative(projDir, p) === path.join('4_DOCS', '229 其他')),
    '期望 5 个顶层 + 4_DOCS/229 其他，实际顶层=' + JSON.stringify(topDirs)
  );
  const thumbs = walked.files.filter((f) => path.basename(f).toLowerCase() === 'thumbs.db');
  check(S1, '目录里没有 Thumbs.db', thumbs.length === 0, '期望 0 个，实际 ' + thumbs.length + ' 个：' + thumbs.join(','));

  const picked = await run('window.wbProject.pickDirectory()');
  check(S1, 'pickDirectory 走替身：直接返回临时根，不弹系统对话框', picked === tmpRoot, '期望 ' + tmpRoot + '，实际 ' + picked);

  const projName = '冒烟项目';
  const uiDone = await newProjectViaUi(projName);
  const created = uiDone
    ? await waitFor(async () => {
        const p = diskProject();
        return p && p.name === projName && p.rootPath ? p : null;
      }, 8000)
    : null;
  check(
    S1,
    '界面新建项目后落盘（名字 + rootPath 指向临时根下同名目录）',
    !!created && path.resolve(created.rootPath) === path.resolve(path.join(tmpRoot, projName)),
    '期望 rootPath=' + path.join(tmpRoot, projName) + '，实际 ' + (created ? created.rootPath : '未落盘')
  );
  await closeMessageDialog();
  // .work 是项目索引的落点（不是资料树的一部分），计数时按模板目录口径排除它
  const uiTree = created ? walk(created.rootPath) : { dirs: [] };
  const uiDirs = uiTree.dirs.filter((p) => path.relative(created.rootPath, p).split(path.sep)[0] !== '.work');
  check(S1, '界面新建的项目目录同样是 45 个目录', uiDirs.length === 45, '期望 45，实际 ' + uiDirs.length);

  const rootPath = created ? created.rootPath : path.join(tmpRoot, projName);
  const indexFile = path.join(rootPath, '.work', '项目索引.md');
  const readIndex = () => (fs.existsSync(indexFile) ? fs.readFileSync(indexFile, 'utf8') : '');
  await sleep(300);
  check(
    S1,
    '空预设新建项目：显式 0 版块且不创建 .work/项目索引.md',
    !!created && Array.isArray(created.sections) && created.sections.length === 0 && Array.isArray(created.tags) && created.tags.length === 0 && !fs.existsSync(indexFile),
    JSON.stringify({ sections: created && created.sections, tags: created && created.tags, idx: fs.existsSync(indexFile) })
  );
  // 为后续标签用例准备 3 个版块（等价于用户在界面添加版块）
  await run(`window.Workbench.storage.update(function (d) { var p = d.projects.find(function (x) { return x.id === d.activeProjectId; }); p.sections = [{ id: 'parts', name: '零件管理', dateFolder: false }, { id: 'env', name: '环境件管理', dateFolder: true }, { id: 'delivery', name: '交付物管理', dateFolder: false }]; })`);
  const dirA = path.join(rootPath, '2_WIP', '01_2D');
  const dirB = path.join(rootPath, '2_WIP', '02_3D');
  const projA = JSON.stringify(dirA);
  const projB = JSON.stringify(dirB);
  // ---- 段 2：建标签 ----
  sec('2', '建标签');
  const tagsWritten = await run(`window.Workbench.storage.update(function (d) {
    var p = d.projects.find(function (x) { return x.id === d.activeProjectId; });
    p.tags = [
      { id: 'tag_a', section: 'parts',    name: '零件 2D', index: 'index-a', path: ${projA}, createdAt: Date.now() },
      { id: 'tag_b', section: 'env',      name: '环境件',  index: 'index-b', path: ${projB}, createdAt: Date.now() },
      { id: 'tag_c', section: 'delivery', name: '交付物',  index: 'index-c', path: ${projB}, createdAt: Date.now() }
    ];
  })`);
  check(S2, '3 个标签写入 storage（parts/env/delivery 各一）', !!tagsWritten && tagsWritten.ok === true, '期望 ok=true，实际 ' + JSON.stringify(tagsWritten));

  const ensured = [];
  for (const item of [
    { dir: dirA, index: 'index-a', title: '零件 2D' },
    { dir: dirB, index: 'index-b', title: '环境件' },
    { dir: dirB, index: 'index-c', title: '交付物' },
  ]) {
    const res = await run(
      `window.wbProject.ensureIndex(${JSON.stringify(item.dir)}, ${JSON.stringify(item.index)}, ${JSON.stringify(item.title)})`
    );
    ensured.push(!!res && res.ok === true && fs.existsSync(path.join(item.dir, item.index + '.md')));
  }
  check(S2, 'ensureIndex 真实创建 3 个 md 文件', ensured.every(Boolean), '期望 3/3，实际 ' + ensured.filter(Boolean).length + '/3');

  const mdAFirst = firstLine(path.join(dirA, 'index-a.md'));
  check(
    S2,
    '建标签后 md 首行是标签名（不是索引名 / 旧格式条目）',
    mdAFirst === '# 零件 2D',
    '期望 "# 零件 2D"，实际 ' + JSON.stringify(mdAFirst)
  );

  // 段 2 的标签是绕过界面直接写进台账的，这里补一次索引同步（等价于建标签后的那一次）
  await run('window.WBProjectIndexSync.sync()');
  const idxWithTags = await waitFor(() => {
    const t = readIndex();
    return t.indexOf('## 零件 2D') !== -1 && t.indexOf('- 路径：') !== -1 ? t : null;
  }, 8000);
  check(
    S2,
    '项目索引在标签建好后含「## 标签名」与「- 路径：」',
    !!idxWithTags,
    '期望含二级节点与路径行，实际 ' + JSON.stringify(readIndex())
  );
  // ---- 段 3：界面反映 ----
  sec('3', '界面反映');
  await run("window.Workbench.kernel.open('project')");
  const cards = await waitFor(async () => run("document.querySelectorAll('.proj-card').length"), 8000);
  check(S3, '版块里出现 3 张标签卡片', cards === 3, '期望 3 张，实际 ' + cards);
  const secCount = await run("document.querySelectorAll('.proj-sec').length");
  check(S3, '3 个版块都在', secCount === 3, '期望 3 个，实际 ' + secCount);

  const newSecName = '冒烟自定义版块';
  const defaultUnchecked = await addSectionViaUi(newSecName);
  const secCount4 = await waitFor(async () => {
    const n = await run("document.querySelectorAll('.proj-sec').length");
    return n === 4 ? n : null;
  }, 5000);
  const secTitles = await run(
    "[].map.call(document.querySelectorAll('.proj-sec-title'), function (n) { return n.textContent; })"
  );
  const diskSecs = (diskProject() || {}).sections || [];
  const addedSec = diskSecs.filter((s) => s && s.name === newSecName)[0];
  check(S3, '添加版块：勾选框默认不勾', defaultUnchecked === true, '期望 false，实际 ' + defaultUnchecked);
  check(S3, '添加版块后版块数变 4', secCount4 === 4, '期望 4 个，实际 ' + secCount4);
  check(
    S3,
    '新版块标题为所填名称',
    Array.isArray(secTitles) && secTitles.indexOf(newSecName) !== -1,
    '实际 ' + JSON.stringify(secTitles)
  );
  check(
    S3,
    '新版块落盘且 dateFolder=false（不勾就不按日期分类）',
    !!addedSec && addedSec.dateFolder === false,
    '实际 ' + JSON.stringify(addedSec)
  );

  const removedOk = await removeSectionViaUi(addedSec ? addedSec.id : '');
  const secCount3 = await waitFor(async () => {
    const n = await run("document.querySelectorAll('.proj-sec').length");
    return n === 3 ? n : null;
  }, 5000);
  const secsAfterRemove = (diskProject() || {}).sections || [];
  check(
    S3,
    '移除版块：二次确认后版块数回到 3，项目里也不再有该版块',
    removedOk && secCount3 === 3 && secsAfterRemove.every((s) => !s || s.name !== newSecName),
    '实际 操作成功=' + removedOk + ' 版块数=' + secCount3 + ' 落盘=' + JSON.stringify(secsAfterRemove.map((s) => s.name))
  );
  const idxKept = await waitFor(() => readIndex().indexOf('# ' + newSecName) !== -1, 8000);
  check(
    S3,
    '移除版块后项目索引里仍保留该版块名（留档，供以后恢复）',
    !!idxKept,
    '期望索引含「# ' + newSecName + '」，实际 ' + JSON.stringify(readIndex())
  );
  const barInfo = await run("(function(){ var n=document.querySelector('.proj-bar-name'); var br=document.querySelector('.proj-bar-btn').getBoundingClientRect(); var mod=document.querySelector('.mod-project').getBoundingClientRect(); return { name:n?n.textContent:'', dx:Math.abs((br.left+br.width/2)-(mod.left+mod.width/2)) }; })()");
  check(S3, '顶部项目标签显示项目名且水平中心对齐版块内容区', barInfo.name === projName && barInfo.dx <= 1, '期望 ' + projName + '，实际 ' + JSON.stringify(barInfo));
  const cardNames = await run("[].map.call(document.querySelectorAll('.proj-card-name'), function(n){ return n.textContent; })");
  check(
    S3,
    '卡片名称与标签一致',
    Array.isArray(cardNames) && ['零件 2D', '环境件', '交付物'].every((n) => cardNames.indexOf(n) !== -1),
    '期望含三张标签名，实际 ' + JSON.stringify(cardNames)
  );
  // ---- 段 4：移动文件 ----
  sec('4', '移动文件');
  const inbox = path.join(tmpRoot, 'inbox');
  fs.mkdirSync(inbox, { recursive: true });
  const names = ['前保险杠.stp', '后视镜支架.stp'];
  const srcs = names.map((n) => path.join(inbox, n));
  srcs.forEach((p, i) => fs.writeFileSync(p, 'ISO-10303-21;\n// ' + names[i] + '\n', 'utf8'));

  const mv = await run(`window.wbProject.moveFiles(${projA}, ${JSON.stringify(srcs)}, { overwrite: false })`);
  const sourcesGone = srcs.every((p) => !fs.existsSync(p));
  const targetsThere = names.every((n) => fs.existsSync(path.join(dirA, n)));
  check(
    S4,
    'moveFiles 搬走 2 个 .stp（源消失、目标出现）',
    !!mv && mv.ok === true && Array.isArray(mv.moved) && mv.moved.length === 2 && sourcesGone && targetsThere,
    '期望 moved=2 且源消失目标存在，实际 moved=' + (mv && mv.moved && mv.moved.length) + ' 源已删=' + sourcesGone + ' 目标就位=' + targetsThere
  );

  const stamp = M.formatStamp(new Date());
  const appended = [];
  for (const n of names) {
    const res = await run(`window.wbProject.appendEntry(${projA}, 'index-a', ${JSON.stringify(n)}, ${JSON.stringify(stamp)})`);
    appended.push(!!res && res.ok === true);
  }
  const mdText = fs.readFileSync(path.join(dirA, 'index-a.md'), 'utf8');
  const headings = mdText.split(/\r?\n/).filter((l) => l.trim());
  const headingOk =
    headings.length === 3 &&
    headings[0].trim() === '# 零件 2D' &&
    headings.slice(1).every((l) => /^## .+ \d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(l.trim()));
  check(
    S4,
    'appendEntry 在标签名首行之后写入 2 条「## 文件名 时间」',
    appended.every(Boolean) && headingOk,
    '期望 1 行标签名 + 2 条二级条目，实际 ' + headings.length + ' 条：' + JSON.stringify(headings)
  );

  const entryShapeOk = headings.slice(1).every((l) => /^## .+ \d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(l.trim()));
  const entriesNamed = names.every((n) => headings.some((l) => l.trim().indexOf('## ' + n + ' ' + today()) === 0));
  check(
    S4,
    '移动文件后出现「## 文件名 ' + today() + ' HH:mm」，首行仍是标签名',
    entryShapeOk && entriesNamed && headings[0].trim() === '# 零件 2D',
    '实际 ' + JSON.stringify(headings)
  );

  const histA = await run(`window.wbProject.readHistory(${projA}, 'index-a')`);
  check(
    S4,
    'readHistory 读回 2 条',
    !!histA && histA.ok === true && histA.entries.length === 2,
    '期望 2 条，实际 ' + (histA && histA.entries && histA.entries.length) + ' error=' + (histA && histA.error)
  );
  // ---- 段 5：查历史 ----
  sec('5', '查历史');
  const titles = histA && histA.entries ? histA.entries.map((e) => e.title) : [];
  check(
    S5,
    '历史条目标题与写入的文件名一致（顺序一致）',
    titles.length === 2 && titles[0] === names[0] && titles[1] === names[1],
    '期望 ' + JSON.stringify(names) + '，实际 ' + JSON.stringify(titles)
  );
  const dates = histA && histA.entries ? histA.entries.map((e) => e.date) : [];
  check(
    S5,
    '条目日期为今天',
    dates.length === 2 && dates.every((d) => d === today()),
    '期望 ' + today() + '，实际 ' + JSON.stringify(dates)
  );
  // ---- 段 5 附：标签改名后 md 首行跟着改（走右键菜单 → 修改 → 保存） ----
  const renamedTo = '零件 2D 图';
  const menuOpened = await run(`(function(){
    var card = document.querySelector('.proj-card[data-tag="tag_a"]');
    if (!card) return false;
    card.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    return true;
  })()`);
  const clickedEdit = menuOpened
    ? await waitFor(async () =>
        run(`(function(){
          var items = [].slice.call(document.querySelectorAll('.wb-menu-item'));
          var item = items.filter(function (n) { return n.textContent.trim() === '修改'; })[0];
          if (!item) return false;
          item.click();
          return true;
        })()`)
      , 5000)
    : false;
  const editShown = clickedEdit ? await waitFor(async () => (await dialogTitle()) === '修改标签', 5000) : false;
  if (editShown) {
    // 只改名字、路径与索引名都不动：旧实现会因 needIndex=false 直接放过，首行不会改
    await run(`(function(){
      var input = document.querySelectorAll('.wb-dialog .fd-input')[0];
      input.value = ${JSON.stringify(renamedTo)};
      input.dispatchEvent(new Event('input', { bubbles: true }));
      var btns = document.querySelectorAll('.wb-dialog-foot button');
      btns[btns.length - 1].click();
    })()`);
  }
  const renamedFirst = await waitFor(() => firstLine(path.join(dirA, 'index-a.md')) === '# ' + renamedTo, 8000);
  check(
    S5,
    '标签改名后 md 首行同步为新名字（旧名不再出现在首行）',
    !!editShown && !!renamedFirst,
    '实际首行 ' + JSON.stringify(firstLine(path.join(dirA, 'index-a.md'))) + '（对话框出现=' + !!editShown + '）'
  );
  // ---- 段 6：删标签 + 清理 ----
  sec('6', '删标签+清理');
  const deleted = await run(`window.Workbench.storage.update(function (d) {
    var p = d.projects.find(function (x) { return x.id === d.activeProjectId; });
    var tag = p.tags.find(function (t) { return t.id === 'tag_b'; });
    p.tags = p.tags.filter(function (t) { return t.id !== 'tag_b'; });
    var record = { path: tag.path, index: tag.index, removedAt: Date.now() };
    var key = window.WBProjectModel.orphanKey(record);
    var same = p.orphanIndexes.find(function (o) { return o && window.WBProjectModel.orphanKey(o) === key; });
    if (same) same.removedAt = record.removedAt;
    else p.orphanIndexes.push(record);
  })`);
  const orphans = diskProject().orphanIndexes;
  check(
    S6,
    '删标签后台账记 1 条（path + index + removedAt）',
    !!deleted && deleted.ok === true && Array.isArray(orphans) && orphans.length === 1 &&
      orphans[0].index === 'index-b' && path.resolve(orphans[0].path) === path.resolve(dirB) && !!orphans[0].removedAt,
    '期望 1 条 index-b@' + dirB + '，实际 ' + JSON.stringify(orphans)
  );

  const mdB = path.join(dirB, 'index-b.md');
  const tr = await run(`window.wbProject.trashIndex(${projB}, 'index-b')`);
  check(
    S6,
    'trashIndex 走替身：收到 1 次调用，md 已不在原处',
    !!tr && tr.ok === true && trashCalls.length === 1 && path.resolve(trashCalls[0]) === path.resolve(mdB) && !fs.existsSync(mdB),
    '期望 ok=true、1 次调用、文件消失，实际 ok=' + (tr && tr.ok) + ' 调用=' + JSON.stringify(trashCalls) + ' 仍在=' + fs.existsSync(mdB)
  );

  const key = M.orphanKey(orphans[0]);
  const sum = M.summarize(orphans, [key], [{ key: key, ok: true, missing: false, error: '' }]);
  check(
    S6,
    'summarize 正确出账（remaining 为空、removedCount=1）',
    sum.remaining.length === 0 && sum.removedCount === 1 && sum.failed.length === 0,
    '期望 remaining=[] removedCount=1，实际 remaining=' + sum.remaining.length + ' removedCount=' + sum.removedCount
  );

  const cardsAfterDelete = await waitFor(async () => {
    const n = await run("document.querySelectorAll('.proj-card').length");
    return n === 2 ? n : null;
  }, 5000);
  check(S6, '删标签后界面剩 2 张卡片', cardsAfterDelete === 2, '期望 2 张，实际 ' + cardsAfterDelete);

  // ---- 段 6 附：移除过的版块，建同名版块时按项目索引恢复 ----
  const restoreSecName = '恢复试验版块';
  await run(`window.Workbench.storage.update(function (d) {
    var p = d.projects.find(function (x) { return x.id === d.activeProjectId; });
    p.sections = window.WBProjectModel.listSections(p).concat([
      { id: 'sec_restore_test', name: ${JSON.stringify(restoreSecName)}, dateFolder: false }
    ]);
    p.tags = (Array.isArray(p.tags) ? p.tags : []).concat([
      { id: 'tag_restore_test', section: 'sec_restore_test', name: '恢复标签', index: 'index-restore', path: ${projA}, createdAt: Date.now() }
    ]);
  })`);
  await run('window.WBProjectIndexSync.sync()');
  await waitFor(() => readIndex().indexOf('## 恢复标签') !== -1, 8000);
  const injectedSec = (diskProject().sections || []).filter((s) => s && s.name === restoreSecName)[0];
  const removedForRestore = injectedSec ? await removeSectionViaUi(injectedSec.id) : false;
  await waitFor(async () => (await run("document.querySelectorAll('.proj-card').length")) === 2, 5000);

  await clickDock('add-section');
  await waitFor(async () => (await dialogTitle()) === '添加版块', 5000);
  await run(`(function(){
    var input = document.querySelector('.wb-dialog .fd-input');
    input.value = ${JSON.stringify(restoreSecName)};
    input.dispatchEvent(new Event('input', { bubbles: true }));
    var btns = document.querySelectorAll('.wb-dialog-foot button');
    btns[btns.length - 1].click();
  })()`);
  const restoreAsked = await waitFor(async () => (await dialogTitle()) === '检测到曾经删除的同名版块', 5000);
  check(
    S6,
    '建同名版块时按项目索引弹「曾经删除的同名版块」警告（而不是新建空版块）',
    removedForRestore && !!restoreAsked,
    '实际 移除=' + removedForRestore + ' 对话框=' + JSON.stringify(await dialogTitle())
  );
  await run(`(function(){
    var btns = document.querySelectorAll('.wb-dialog-foot button');
    btns[btns.length - 1].click();
  })()`);
  const cardsRestored = await waitFor(async () => {
    const n = await run("document.querySelectorAll('.proj-card').length");
    return n === 3 ? n : null;
  }, 5000);
  const restoredTag = (diskProject().tags || []).filter((t) => t && t.name === '恢复标签');
  check(
    S6,
    '确认恢复后标签回到恢复出的版块里（卡片数 2 → 3）',
    cardsRestored === 3 && restoredTag.length === 1 && !!restoredTag[0].section && restoredTag[0].section !== 'parts',
    '实际 卡片=' + cardsRestored + ' 标签=' + JSON.stringify(restoredTag)
  );

  // 收尾：再移除这个自定义版块，别影响段 7 的「只剩 2 个标签」断言
  const restoredSec = (diskProject().sections || []).filter((s) => s && s.name === restoreSecName)[0];
  await (restoredSec ? removeSectionViaUi(restoredSec.id) : Promise.resolve(false));
  await waitFor(async () => (await run("document.querySelectorAll('.proj-card').length")) === 2, 5000);

  // ---- 段 7：重启保持 ----
  sec('7', '重启保持');
  win.destroy();
  win = null;
  const rebooted = await bootWindow();
  check(S7, '同一 WB_DATA_DIR 重新建窗口可用', rebooted, '期望内核启动，实际超时');
  if (!rebooted) return finish();

  await run("window.Workbench.kernel.open('project')");
  const cards2 = await waitFor(async () => run("document.querySelectorAll('.proj-card').length"), 8000);
  check(S7, '重启后标签只剩 2 个', cards2 === 2, '期望 2 张，实际 ' + cards2);
  const barName2 = await run("(function(){ var n = document.querySelector('.proj-bar-name'); return n ? n.textContent : ''; })()");
  check(S7, '重启后项目名仍在', barName2 === projName, '期望 ' + projName + '，实际 ' + barName2);
  const metaBefore = diskProject();
  check(S7, '新建项目默认主机厂为空、状态为进行中（doing）', !!metaBefore && metaBefore.customer === '' && metaBefore.status === 'doing', JSON.stringify(metaBefore && { c: metaBefore.customer, s: metaBefore.status }));
  const barPress = "var b=document.querySelector('.proj-bar-btn'); var o={bubbles:true,cancelable:true,button:0}; b.dispatchEvent(new MouseEvent('mousedown',o)); b.dispatchEvent(new MouseEvent('mouseup',o)); return true;";
  await run("(function(){" + barPress + "})()");
  await waitFor(async () => run("[].slice.call(document.querySelectorAll('.wb-menu-item')).some(function(n){return n.textContent.indexOf('项目信息')!==-1;})"), 3000);
  const infoClicked = await run("(function(){ var it=[].slice.call(document.querySelectorAll('.wb-menu-item')).filter(function(n){return n.textContent.indexOf('项目信息')!==-1;})[0]; if(!it) return false; it.click(); return true; })()");
  const infoShown = await waitFor(async () => (await dialogTitle()) === '项目信息', 3000);
  const infoFilled = await run("(function(){ var c=document.querySelector('.wb-dialog .proj-info-customer'); var s=document.querySelector('.wb-dialog .proj-info-status'); if(!c||!s) return false; c.value='北汽'; s.value='archived'; var b=document.querySelectorAll('.wb-dialog-foot button'); b[b.length-1].click(); return true; })()");
  const infoSaved = await waitFor(() => { const p=diskProject(); return p && p.customer==='北汽' && p.status==='archived' ? p : null; }, 4000);
  check(S7, '项目下拉「项目信息…」可修改主机厂与手动状态并落盘', !!infoClicked && infoShown && infoFilled && !!infoSaved, JSON.stringify({ clicked: infoClicked, shown: infoShown, saved: infoSaved && { c: infoSaved.customer, s: infoSaved.status } }));
  const after = diskProject();
  const idx = after && Array.isArray(after.tags) ? after.tags.map((t) => t.index) : [];
  check(
    S7,
    '重启后 rootPath 与剩余索引都在（磁盘为准）',
    !!after && path.resolve(after.rootPath) === path.resolve(rootPath) && idx.join(',') === 'index-a,index-c',
    '期望 rootPath=' + rootPath + ' 索引=index-a,index-c，实际 ' + (after ? after.rootPath : '无项目') + ' ' + JSON.stringify(idx)
  );
  const info = await run(`window.wbProject.pathInfo(${JSON.stringify(rootPath)})`);
  check(S7, '重启后项目目录仍可访问', !!info && info.exists === true && info.isDirectory === true, '期望存在且是目录，实际 ' + JSON.stringify(info));
  const idxAfterReboot = readIndex();
  check(
    S7,
    '重启后 .work/项目索引.md 仍在且含前面建过的版块名',
    idxAfterReboot.indexOf('# 零件管理') !== -1 && idxAfterReboot.indexOf('# ' + restoreSecName) !== -1,
    '期望含「# 零件管理」与被移除版块的留档节点，实际 ' + JSON.stringify(idxAfterReboot)
  );
  check('整体', '运行期间无渲染进程报错', errors.length === 0, '期望 0 条，实际 ' + errors.join(' | '));
  finish();
}

// ---------------- 收尾 ----------------

function finish() {
  console.log('\n===== 项目流程冒烟 =====');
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

// ---------------- IPC（与 main.js 一一对应，只换了 pickDirectory 与回收站） ----------------

function handle(channel, fn) {
  ipcMain.handle(channel, (_evt, ...args) => fn(...args));
}

handle('store:load', () => inst.load());
handle('store:save', (payload) => inst.save(payload));
handle('wb-project:pick-directory', () => pickTarget);
handle('wb-project:create-tree', (rootPath) => pfs.createTree(inside(rootPath)));
handle('wb-project:template-dirs', () => pfs.templateDirs());
handle('wb-tree:pick-folder', () => ({ ok: false, canceled: true, error: 'canceled' }));
handle('wb-tree:default-seed', () => ({ ok: true, seed: treePreset.defaultTreeSeed() }));
handle('wb-settings:export', () => ({ canceled: true }));
handle('wb-settings:import', () => ({ canceled: true }));
handle('wb-project:ensure-index', (dirPath, indexName, title, prevTitle) =>
  pfs.ensureIndex(inside(dirPath), indexName, title, prevTitle)
);
handle('wb-project:append-entry', (dirPath, indexName, fileName, stamp, title) =>
  pfs.appendEntry(inside(dirPath), indexName, fileName, stamp, title)
);
handle('wb-project:read-history', (dirPath, indexName) => pfs.readHistory(inside(dirPath), indexName));
handle('wb-project:read-project-index', (rootPath) => projectIndex.readIndex(inside(rootPath)));
handle('wb-project:write-project-index', (rootPath, sections, opts) =>
  projectIndex.writeIndex(inside(rootPath), sections, opts)
);
handle('wb-project:move-files', (dirPath, filePaths, options) =>
  pfs.moveFiles(inside(dirPath), (filePaths || []).map(inside), options)
);
handle('wb-project:trash-index', (dirPath, indexName) => pfs.trashIndex(inside(dirPath), indexName));
handle('wb-project:open-path', (dirPath) => pfs.openPath(inside(dirPath)));
handle('wb-project:path-info', (targetPath) => pfs.pathInfo(inside(targetPath)));
handle('wb-project:dirs-have-files', (rootPath, relPaths) => require('../lib/dir-files').dirsHaveFiles(rootPath, relPaths));
