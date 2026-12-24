'use strict';

/**
 * 新建项目预设 · Electron 冒烟（真实窗口，show:false，临时目录）
 * ---------------------------------------------------------------
 * 验证：设置页配置预设（版块/标签/树选择/保存/恢复默认+放弃回滚）→ 新建项目按预设
 *       建版块标签、绝对路径反斜杠口径、补齐标签 md、回写 .work/项目索引.md、失败标签跳过提示；
 *       已有可用索引的目录导入优先（预设不生效、不补 md）；清空预设后新建为 0 版块且不写索引；
 *       切换模块卸载设置页关闭残留弹窗。
 * 隔离：WB_DATA_DIR 指向临时目录；pickDirectory 返回替身；不弹原生对话框；不碰真实数据。
 * 运行：npm run smoke:preset
 */

// 纯 node 启动时自举成真实 electron 进程（与 scripts/project-flow-smoke.js 同一处理）
if (!process.versions.electron || process.env.ELECTRON_RUN_AS_NODE) {
  const { spawn } = require('node:child_process');
  const pathMod = require('node:path');
  const electron = require('electron');
  const env = Object.assign({}, process.env);
  delete env.ELECTRON_RUN_AS_NODE;
  const child = spawn(electron, [pathMod.join(__dirname, 'new-project-preset-smoke.js')], {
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

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-preset-smoke-'));
process.env.WB_DATA_DIR = path.join(tmpRoot, 'data');

const store = require('../lib/store');
const treePreset = require('../lib/tree-preset');
const inst = store.init({ getPath: () => process.env.WB_DATA_DIR });
const { createProjectFs } = require('../lib/project-fs');
const projectIndex = require('../lib/project-index');
const M = require('../src/modules/project/model');

app.on('window-all-closed', () => {});

const TEMPLATE = path.join(__dirname, '..', 'assets', 'project-template.json');
const pfs = createProjectFs({ templatePath: TEMPLATE, trash: async () => {} });

let pickTarget = tmpRoot;
let win = null;
const errors = [];
const results = [];
let failed = 0;
const ensureCalls = [];
let failEnsureName = 'fail_idx';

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

function diskProject(name) {
  const d = diskData();
  return d.projects.filter((p) => p.name === name)[0] || null;
}

/** 只取预设相关的台账字段（首页固定阶段会异步补 stages，比较时排除） */
function presetFields(proj) {
  const p = proj || {};
  return { sections: p.sections, tags: p.tags };
}

function inside(p) {
  const abs = path.resolve(String(p));
  const base = path.resolve(tmpRoot);
  if (abs !== base && abs.indexOf(base + path.sep) !== 0) throw new Error('越界路径: ' + abs);
  return abs;
}

function firstLine(file) {
  const text = fs.readFileSync(file, 'utf8');
  const nl = text.indexOf('\n');
  return (nl === -1 ? text : text.slice(0, nl)).replace(/\r$/, '').trim();
}

// ---------------- 窗口 ----------------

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

function dialogTitle() {
  return run("(function(){ var t = document.querySelector('.wb-dialog-title'); return t ? t.textContent : ''; })()");
}

async function press(selector) {
  return run(`(function(){
    var n = document.querySelector(${JSON.stringify(selector)});
    if (!n || n.disabled) return false;
    var o = { bubbles: true, cancelable: true, button: 0 };
    n.dispatchEvent(new MouseEvent('mousedown', o));
    n.dispatchEvent(new MouseEvent('mouseup', o));
    return true;
  })()`);
}

async function pressInCard(name, selector) {
  return run(`(function(){
    var card = [].slice.call(document.querySelectorAll('.np-card')).filter(function(c){ return c.dataset.name === ${JSON.stringify(name)}; })[0];
    if (!card) return false;
    var n = card.querySelector(${JSON.stringify(selector)});
    if (!n || n.disabled) return false;
    var o = { bubbles: true, cancelable: true, button: 0 };
    n.dispatchEvent(new MouseEvent('mousedown', o));
    n.dispatchEvent(new MouseEvent('mouseup', o));
    return true;
  })()`);
}

function cardNames() {
  return run("[].slice.call(document.querySelectorAll('.np-card')).map(function(c){ return c.dataset.name; })");
}

async function setDialogInput(selector, value) {
  return run(`(function(){
    var i = document.querySelector(${JSON.stringify(selector)});
    if (!i) return false;
    i.value = ${JSON.stringify(value)};
    i.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  })()`);
}

async function clickDialogPrimary() {
  return run("(function(){ var b = document.querySelectorAll('.wb-dialog-foot button'); if (!b.length) return false; b[b.length - 1].click(); return true; })()");
}

async function closeMessage(title) {
  await waitFor(async () => (await dialogTitle()) === title, 8000);
  const text = await run("(function(){ var d = document.querySelector('.wb-dialog'); return d ? d.textContent : ''; })()");
  await clickDialogPrimary();
  await waitFor(async () => run("document.querySelectorAll('.wb-dialog').length === 0"), 3000);
  return text;
}

async function addSectionViaUi(name) {
  if (!(await press('.np-add-section'))) return false;
  if (!(await waitFor(async () => (await dialogTitle()) === '添加版块', 5000))) return false;
  if (!(await setDialogInput('.wb-dialog .np-section-input', name))) return false;
  await clickDialogPrimary();
  return !!(await waitFor(
    async () => run(`[].slice.call(document.querySelectorAll('.np-card')).some(function(c){ return c.dataset.name === ${JSON.stringify(name)}; })`),
    5000
  ));
}

async function addTagViaUi(cardName, name, index, relPath) {
  if (!(await pressInCard(cardName, '.np-add-tag'))) return false;
  if (!(await waitFor(async () => (await dialogTitle()) === '添加标签（预设）', 5000))) return false;
  const setInputs = await run(`(function(){
    var ins = document.querySelectorAll('.wb-dialog .fd-input');
    if (ins.length < 2) return false;
    ins[0].value = ${JSON.stringify(name)};
    ins[0].dispatchEvent(new Event('input', { bubbles: true }));
    ins[1].value = ${JSON.stringify(index)};
    ins[1].dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  })()`);
  if (!setInputs) return false;
  const picked = await run(`(function(){
    var item = [].slice.call(document.querySelectorAll('.wb-dialog .np-tree-item')).filter(function(n){ return n.dataset.path === ${JSON.stringify(relPath)}; })[0];
    if (!item) return false;
    var o = { bubbles: true, cancelable: true, button: 0 };
    item.dispatchEvent(new MouseEvent('mousedown', o));
    item.dispatchEvent(new MouseEvent('mouseup', o));
    return true;
  })()`);
  if (!picked) return false;
  await clickDialogPrimary();
  return !!(await waitFor(
    async () => run(`(function(){
      var card = [].slice.call(document.querySelectorAll('.np-card')).filter(function(c){ return c.dataset.name === ${JSON.stringify(cardName)}; })[0];
      if (!card) return false;
      return [].slice.call(card.querySelectorAll('.np-tag-index')).some(function(n){ return n.textContent === ${JSON.stringify(index)}; });
    })()`),
    5000
  ));
}

// ---------------- 新建项目界面流程 ----------------

let lastConfirmDetail = '';

async function newProjectViaUi(name) {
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
  const clickedNew = await run(`(function(){
    var items = [].slice.call(document.querySelectorAll('.wb-menu-item'));
    var item = items.filter(function (n) { return n.textContent.indexOf('新建项目') !== -1; })[0];
    if (!item) return false;
    item.click();
    return true;
  })()`);
  if (!clickedNew) return false;
  if (!(await waitFor(async () => run("document.querySelectorAll('.wb-dialog .fd-input').length"), 5000))) return false;
  await setDialogInput('.wb-dialog .fd-input', name);
  await clickDialogPrimary();
  if (!(await waitFor(async () => (await dialogTitle()) === '确认项目目录', 8000))) return false;
  lastConfirmDetail =
    (await run("(function(){ var n = document.querySelector('.wb-dialog .proj-detail'); return n ? n.textContent : ''; })()")) || '';
  await clickDialogPrimary();
  return true;
}

// ---------------- 主流程 ----------------

app.whenReady().then(mainFlow).catch((e) => {
  console.log('FAIL [流程] 冒烟脚本执行异常  · ' + (e && e.stack ? e.stack : e));
  failed++;
  finish();
});

async function mainFlow() {
  const S0 = '0 环境准备';
  const S1 = '1 设置页配置预设';
  const S2 = '2 新建项目应用预设';
  const S3 = '3 已有可用索引优先';
  const S4 = '4 改预设不影响旧项目 / 空预设回退';
  const S5 = '5 卸载关闭残留弹窗';

  sec('0', '环境准备');
  check(S0, '数据目录指向临时根（不写真实数据）', inside(process.env.WB_DATA_DIR) === path.resolve(process.env.WB_DATA_DIR), process.env.WB_DATA_DIR);
  const booted = await bootWindow();
  check(S0, '窗口就绪且内核已启动', booted, '期望 #nav 出现模块按钮');
  if (!booted) return finish();
  await run("window.Workbench.kernel.open('settings')");
  const settingsMounted = await waitFor(async () => run("!!document.querySelector('.np-sec')"), 8000);
  check(S0, '设置页已挂载且出现「新建项目预设」区块', settingsMounted, '未找到 .np-sec');
  if (!settingsMounted) return finish();
  const hintPresent = await run("document.querySelector('.np-sec').textContent.indexOf('未配置时新建项目不创建版块') !== -1");
  check(S0, '未配置时明确提示「未配置时新建项目不创建版块」', !!hintPresent, '未找到提示文案');
  await waitFor(async () => run("!document.querySelector('.np-count').textContent.includes('正在读取')"), 5000);

  // ---- 段 1：设置页配置预设 ----
  sec('1', '设置页配置预设');
  const addedA = await addSectionViaUi('前期资料');
  const addedB = await addSectionViaUi('设计资料');
  const addedC = await addSectionViaUi('临时版块');
  check(S1, '可添加版块（3 个）', addedA && addedB && addedC && (await cardNames()).length === 3, JSON.stringify(await cardNames()));

  // 改名：前期资料 → 前期
  await pressInCard('前期资料', '.np-rename-section');
  const renameOpen = await waitFor(async () => (await dialogTitle()) === '重命名版块', 5000);
  if (renameOpen) {
    await setDialogInput('.wb-dialog .np-section-input', '前期');
    await clickDialogPrimary();
  }
  const renamed = await waitFor(async () => (await cardNames()).indexOf('前期') !== -1, 5000);
  check(S1, '可改名（前期资料 → 前期）', renameOpen && !!renamed, JSON.stringify(await cardNames()));

  // 排序：把设计资料上移一位，再删掉临时版块
  const movedUp = await pressInCard('设计资料', '.np-up-section');
  const reordered = await waitFor(async () => (await cardNames()).join(',') === '设计资料,前期,临时版块', 5000);
  const deleted = await pressInCard('临时版块', '.np-del-section');
  const afterDelete = await waitFor(async () => (await cardNames()).join(',') === '设计资料,前期', 5000);
  check(S1, '可排序（上移）与删除版块', movedUp && reordered && deleted && afterDelete, '实际顺序 ' + JSON.stringify(await cardNames()));

  // 按日期归档开关：给设计资料打开
  const toggled = await run(`(function(){
    var card = [].slice.call(document.querySelectorAll('.np-card')).filter(function(c){ return c.dataset.name === '设计资料'; })[0];
    if (!card) return false;
    var cb = card.querySelector('.np-date-toggle');
    if (!cb) return false;
    cb.checked = true;
    cb.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  })()`);
  const badgeShown = await waitFor(
    async () => run(`(function(){
      var card = [].slice.call(document.querySelectorAll('.np-card')).filter(function(c){ return c.dataset.name === '设计资料'; })[0];
      return !!(card && card.querySelector('.np-badge'));
    })()`),
    3000
  );
  check(S1, '可切换版块的「按日期归档」开关', toggled && badgeShown, '开关或徽标未出现');

  // 添加标签：从标准目录树点选路径
  const t1 = await addTagViaUi('设计资料', '设计2D', 'design_2d', '2_WIP/01_2D');
  const t2 = await addTagViaUi('设计资料', '失败标签', 'fail_idx', '2_WIP/02_3D');
  const t3 = await addTagViaUi('前期', '需求资料', 'req_docs', '1_INCOMING_DATA');
  check(S1, '可通过目录树弹窗添加 3 个标签', t1 && t2 && t3, '添加标签失败');

  // 标签重复：同路径同索引再加一次应被弹窗拦截（不新增行）
  await pressInCard('前期', '.np-add-tag');
  await waitFor(async () => (await dialogTitle()) === '添加标签（预设）', 5000);
  await run(`(function(){
    var ins = document.querySelectorAll('.wb-dialog .fd-input');
    ins[0].value = '重复标签';
    ins[1].value = 'design_2d';
  })()`);
  await run(`(function(){
    var item = [].slice.call(document.querySelectorAll('.wb-dialog .np-tree-item')).filter(function(n){ return n.dataset.path === '2_WIP/01_2D'; })[0];
    var o = { bubbles: true, cancelable: true, button: 0 };
    item.dispatchEvent(new MouseEvent('mousedown', o));
    item.dispatchEvent(new MouseEvent('mouseup', o));
  })()`);
  await clickDialogPrimary();
  const dupBlocked = await waitFor(
    async () => run("document.querySelectorAll('.wb-dialog').length === 1 && document.querySelector('.wb-dialog .proj-field-err:not([hidden])') !== null"),
    3000
  );
  const dupErrText = await run("(function(){var n=document.querySelector('.wb-dialog .proj-field-err:not([hidden])');return n?n.textContent:'';})()");
  if (dupBlocked) {
    const btns = await run("document.querySelectorAll('.wb-dialog-foot button').length");
    if (btns) await run("document.querySelectorAll('.wb-dialog-foot button')[0].click()");
  }
  check(S1, '同路径同索引名在预设内被拦截（弹窗不关闭并提示）', !!dupBlocked && dupErrText.indexOf('不能重复') !== -1, '错误提示=' + JSON.stringify(dupErrText));

  // 保存设置（走 storage.update）
  await run("document.querySelector('.set-foot .btn-primary').click()");
  const savedPreset = await waitFor(() => {
    const d = diskData();
    const p = d.settings && d.settings.newProjectPreset;
    return p && Array.isArray(p.sections) && p.sections.length === 2 ? p : null;
  }, 8000);
  const p0 = savedPreset ? savedPreset.sections[0] : null;
  const p1 = savedPreset ? savedPreset.sections[1] : null;
  check(
    S1,
    '保存后写进 settings.newProjectPreset（版块名 / 顺序 / dateFolder / 标签相对路径）',
    !!savedPreset &&
      p0.name === '设计资料' && p0.dateFolder === true && p0.tags.length === 2 &&
      p0.tags[0].name === '设计2D' && p0.tags[0].index === 'design_2d' && p0.tags[0].path === '2_WIP/01_2D' &&
      p0.tags[1].name === '失败标签' && p0.tags[1].index === 'fail_idx' && p0.tags[1].path === '2_WIP/02_3D' &&
      p1.name === '前期' && p1.dateFolder === false && p1.tags.length === 1 &&
      p1.tags[0].name === '需求资料' && p1.tags[0].index === 'req_docs' && p1.tags[0].path === '1_INCOMING_DATA',
    JSON.stringify(savedPreset)
  );
  const savedStatus = await run("document.querySelector('.set-status').textContent");
  check(S1, '保存成功状态提示', savedStatus === '已保存', JSON.stringify(savedStatus));

  // 恢复默认 → 确认（提示清空自定义目录树）→ 预设草稿清空；放弃修改 → 回到已落盘预设
  await run("document.querySelectorAll('.set-foot button')[0].click()");
  const resetDialog = await waitFor(
    async () => run("document.querySelectorAll('.wb-dialog').length === 1 && (document.querySelector('.wb-dialog-title') || {}).textContent === '恢复默认设置'"),
    3000
  );
  const resetText = await run("(function(){ var d = document.querySelector('.wb-dialog'); return d ? d.textContent : ''; })()");
  if (resetDialog) await clickDialogPrimary();
  const resetCleared = await waitFor(async () => (await cardNames()).length === 0, 3000);
  const emptyVisible = await run("(function(){var e=document.querySelector('.np-empty');return !!e && !e.hidden;})()");
  await run("document.querySelectorAll('.set-foot button')[1].click()");
  const discardRestored = await waitFor(async () => (await cardNames()).join(',') === '设计资料,前期', 5000);
  check(
    S1,
    '恢复默认弹出确认（提示清空自定义目录树）并清空预设草稿，放弃修改回滚回已保存预设',
    !!resetDialog && resetText.indexOf('自定义目录树') !== -1 && resetCleared && emptyVisible && discardRestored,
    '确认=' + !!resetDialog + ' 顺序=' + JSON.stringify(await cardNames())
  );

  // ---- 段 2：新建项目应用预设 ----
  sec('2', '新建项目应用预设');
  await run("window.Workbench.kernel.open('project')");
  const projectMounted = await waitFor(async () => run("!!document.querySelector('.proj-dock')"), 8000);
  check(S2, '项目管理模块已挂载', projectMounted, '未找到 .proj-dock');
  if (!projectMounted) return finish();

  const presetDirName = '预设项目';
  const ensureBefore = ensureCalls.length;
  const createdPreset = await newProjectViaUi(presetDirName);
  const presetProj = createdPreset
    ? await waitFor(() => {
        const p = diskProject(presetDirName);
        return p && p.rootPath ? p : null;
      }, 10000)
    : null;
  check(S2, '界面新建项目后落盘', !!presetProj, '未落盘');
  if (!presetProj) return finish();
  check(
    S2,
    '确认弹窗按预设口径提示（未发现索引 → 按新建项目预设生成版块）',
    lastConfirmDetail.indexOf('按新建项目预设生成版块') !== -1,
    JSON.stringify(lastConfirmDetail)
  );
  const presetRoot = presetProj.rootPath;
  const createMsg = await closeMessage(presetProj ? '项目已创建' : '');
  const pSecs = Array.isArray(presetProj.sections) ? presetProj.sections : [];
  const pTags = Array.isArray(presetProj.tags) ? presetProj.tags : [];
  check(
    S2,
    '项目版块按预设展开（2 个 / 顺序 / dateFolder / 新 sec_* id）',
    pSecs.length === 2 &&
      pSecs[0].name === '设计资料' && pSecs[0].dateFolder === true && pSecs[1].name === '前期' && pSecs[1].dateFolder === false &&
      pSecs.every((s) => typeof s.id === 'string' && s.id.indexOf('sec_') === 0) && pSecs[0].id !== pSecs[1].id,
    JSON.stringify(pSecs)
  );
  const expectTagA = path.join(presetRoot, '2_WIP', '01_2D');
  const expectTagB = path.join(presetRoot, '1_INCOMING_DATA');
  check(
    S2,
    '成功标签按预设展开（section 指向对应版块 / 新 tag_* id / createdAt / 绝对路径）',
    pTags.length === 2 &&
      pTags[0].name === '设计2D' && pTags[0].index === 'design_2d' && pTags[0].section === (pSecs[0] && pSecs[0].id) &&
      pTags[1].name === '需求资料' && pTags[1].index === 'req_docs' && pTags[1].section === (pSecs[1] && pSecs[1].id) &&
      pTags.every((t) => t.id.indexOf('tag_') === 0 && typeof t.createdAt === 'number' && t.createdAt > 0) &&
      pTags[0].path === expectTagA && pTags[1].path === expectTagB,
    JSON.stringify(pTags)
  );
  check(
    S2,
    '标签绝对路径使用反斜杠口径且不含混合斜杠',
    pTags.every((t) => t.path.indexOf('/') === -1) &&
      path.resolve(pTags[0].path) === path.resolve(path.join(presetRoot, '2_WIP', '01_2D')) &&
      path.resolve(pTags[1].path) === path.resolve(path.join(presetRoot, '1_INCOMING_DATA')),
    JSON.stringify(pTags.map((t) => t.path))
  );
  const mdA = path.join(expectTagA, 'design_2d.md');
  const mdB = path.join(expectTagB, 'req_docs.md');
  const mdFail = path.join(presetRoot, '2_WIP', '02_3D', 'fail_idx.md');
  check(
    S2,
    '成功标签补齐 <path>\\<index>.md 且首行是标签名',
    fs.existsSync(mdA) && firstLine(mdA) === '# 设计2D' && fs.existsSync(mdB) && firstLine(mdB) === '# 需求资料',
    'A存在=' + fs.existsSync(mdA) + ' B存在=' + fs.existsSync(mdB)
  );
  check(S2, 'ensureIndex 失败的标签被跳过（不落库、不建 md）', !fs.existsSync(mdFail) && pTags.every((t) => t.index !== 'fail_idx'), 'fail_idx md 存在=' + fs.existsSync(mdFail));
  check(
    S2,
    '新建结果提示被跳过的标签名',
    createMsg.indexOf('项目已创建') !== -1 && createMsg.indexOf('跳过') !== -1 && createMsg.indexOf('失败标签') !== -1,
    JSON.stringify(createMsg)
  );
  const idxFile = path.join(presetRoot, '.work', '项目索引.md');
  const idxText = await waitFor(() => {
    if (!fs.existsSync(idxFile)) return null;
    const t = fs.readFileSync(idxFile, 'utf8');
    return t.indexOf('# 设计资料') !== -1 && t.indexOf('## 需求资料') !== -1 ? t : null;
  }, 10000);
  check(
    S2,
    '预设分支显式回写 .work/项目索引.md（含版块 / 日期分类 / 标签 / 绝对路径，不含被跳过标签）',
    !!idxText &&
      idxText.indexOf('# 设计资料') !== -1 && idxText.indexOf('- 日期分类：是') !== -1 &&
      idxText.indexOf('# 前期') !== -1 && idxText.indexOf('- 日期分类：否') !== -1 &&
      idxText.indexOf('## 设计2D') !== -1 && idxText.indexOf('- 索引：design_2d') !== -1 &&
      idxText.indexOf('- 路径：' + expectTagA) !== -1 &&
      idxText.indexOf('## 需求资料') !== -1 && idxText.indexOf('- 索引：req_docs') !== -1 &&
      idxText.indexOf('失败标签') === -1,
    idxText ? JSON.stringify(idxText) : '索引文件未写出或内容不全'
  );
  check(
    S2,
    '预设分支只为预设标签调用 ensureIndex（含失败项）',
    ensureCalls.slice(ensureBefore).join(',') === 'design_2d,fail_idx,req_docs',
    JSON.stringify(ensureCalls.slice(ensureBefore))
  );

  // ---- 段 3：已有可用索引导入优先 ----
  sec('3', '已有可用索引优先');
  const importName = '已有索引项目';
  const importRoot = path.join(tmpRoot, importName);
  const importWork = path.join(importRoot, '.work');
  fs.mkdirSync(importWork, { recursive: true });
  const importTagPath = path.join(importRoot, '2_WIP', '01_2D');
  const legacyIndexText = '# 导入版块\n- 日期分类：否\n\n## 导入标签\n- 索引：legacy_idx\n- 路径：' + importTagPath + '\n';
  fs.writeFileSync(path.join(importWork, '项目索引.md'), legacyIndexText, 'utf8');
  const ensureBeforeImport = ensureCalls.length;
  const createdImport = await newProjectViaUi(importName);
  const importProj = createdImport
    ? await waitFor(() => {
        const p = diskProject(importName);
        return p && p.rootPath ? p : null;
      }, 10000)
    : null;
  check(S3, '已有索引目录可新建并落盘', !!importProj, '未落盘');
  if (!importProj) return finish();
  await closeMessage('项目已创建');
  const iSecs = Array.isArray(importProj.sections) ? importProj.sections : [];
  const iTags = Array.isArray(importProj.tags) ? importProj.tags : [];
  check(
    S3,
    '已有可用索引时按索引导入，预设不生效',
    iSecs.length === 1 && iSecs[0].name === '导入版块' && iTags.length === 1 && iTags[0].name === '导入标签' && iTags[0].index === 'legacy_idx',
    JSON.stringify({ sections: iSecs, tags: iTags })
  );
  check(
    S3,
    '导入分支不调用 ensureIndex、不补建预设标签 md',
    ensureCalls.length === ensureBeforeImport &&
      !fs.existsSync(path.join(importRoot, '1_INCOMING_DATA', 'req_docs.md')) &&
      !fs.existsSync(path.join(importRoot, '2_WIP', '01_2D', 'design_2d.md')),
    'ensure 调用=' + JSON.stringify(ensureCalls.slice(ensureBeforeImport))
  );
  const importIdxNow = fs.readFileSync(path.join(importRoot, '.work', '项目索引.md'), 'utf8');
  check(
    S3,
    '导入分支不回写索引（索引里无预设版块）',
    importIdxNow.indexOf('# 导入版块') !== -1 && importIdxNow.indexOf('设计资料') === -1 && importIdxNow.indexOf('需求资料') === -1,
    JSON.stringify(importIdxNow)
  );

  // ---- 段 4：改预设不影响已建项目 / 空预设回退 ----
  sec('4', '改预设不影响旧项目 / 空预设回退');
  // 只比「版块 / 标签」：首页固定阶段（home:fixed-stages）会异步给新项目补 M0~M2，不比 stages
  const firstBefore = JSON.stringify(presetFields(diskProject(presetDirName)));
  await run(`window.Workbench.storage.update(function (d) { d.settings.newProjectPreset = { sections: [] }; }, { source: 'smoke:preset-clear' })`);
  const cleared = await waitFor(() => {
    const d = diskData();
    const p = d.settings && d.settings.newProjectPreset;
    return p && Array.isArray(p.sections) && p.sections.length === 0 ? true : null;
  }, 8000);
  const firstAfter = JSON.stringify(presetFields(diskProject(presetDirName)));
  check(S4, '修改预设后已建项目的版块 / 标签保持不变', !!cleared && firstBefore === firstAfter, '已建项目被改动');

  const defaultName = '默认回退项目';
  const createdDefault = await newProjectViaUi(defaultName);
  const defProj = createdDefault
    ? await waitFor(() => {
        const p = diskProject(defaultName);
        return p && p.rootPath ? p : null;
      }, 10000)
    : null;
  check(S4, '空预设下新建项目正常落盘', !!defProj, '未落盘');
  if (!defProj) return finish();
  await closeMessage('项目已创建');
  check(
    S4,
    '空预设新建：显式 sections=[] 且无标签',
    Array.isArray(defProj.sections) && defProj.sections.length === 0 &&
      Array.isArray(defProj.tags) && defProj.tags.length === 0,
    JSON.stringify({ sections: defProj.sections, tags: defProj.tags })
  );
  await sleep(300);
  check(
    S4,
    '空预设 0 版块：不创建 .work 目录 / 项目索引.md，也不建预设标签 md',
    !fs.existsSync(path.join(defProj.rootPath, '.work', '项目索引.md')) &&
      !fs.existsSync(path.join(defProj.rootPath, '.work')) &&
      !fs.existsSync(path.join(defProj.rootPath, '1_INCOMING_DATA', 'req_docs.md')),
    JSON.stringify(fs.existsSync(path.join(defProj.rootPath, '.work')) ? fs.readdirSync(path.join(defProj.rootPath, '.work')) : [])
  );
  const defEmptyUi = await waitFor(
    async () => run("(function(){ var e = document.querySelector('.proj-board .proj-empty'); return !!e && !e.hidden && e.querySelector('.proj-empty-card h2').textContent === '还没有版块'; })()"),
    5000
  );
  const defSecTitles = await run("[].map.call(document.querySelectorAll('.proj-sec-title'), function(n){ return n.textContent; })");
  check(S4, '空预设 0 版块：看板显示空态引导（还没有版块 + 添加版块按钮）', !!defEmptyUi && Array.isArray(defSecTitles) && defSecTitles.length === 0, JSON.stringify({ emptyUi: !!defEmptyUi, titles: defSecTitles }));

  // 原始预设非空但清洗后没有版块（版块名超 10 字被清洗掉）→ 仍按 0 版块保存且不写索引
  await run(
    "window.Workbench.storage.update(function (d) { d.settings.newProjectPreset = { sections: [{ name: '这个名字超过十个字会被清洗', dateFolder: false, tags: [{ name: '坏标签', index: 'bad_idx', path: '9_模板外' }] }] }; }, { source: 'smoke:preset-dirty' })"
  );
  const dirtySaved = await waitFor(() => {
    const d = diskData();
    const p = d.settings && d.settings.newProjectPreset;
    return p && Array.isArray(p.sections) && p.sections.length === 1 ? true : null;
  }, 8000);
  const dirtyName = '清洗回退项目';
  const createdDirty = await newProjectViaUi(dirtyName);
  const dirtyProj = createdDirty
    ? await waitFor(() => {
        const p = diskProject(dirtyName);
        return p && p.rootPath ? p : null;
      }, 10000)
    : null;
  if (dirtyProj) await closeMessage('项目已创建');
  check(
    S4,
    '清洗后无版块的脏预设：确认弹窗提示创建后不创建版块（与结果一致）',
    !!dirtySaved &&
      lastConfirmDetail.indexOf('项目索引：未发现（创建后不创建版块，可在项目中添加）') !== -1 &&
      lastConfirmDetail.indexOf('按新建项目预设') === -1,
    JSON.stringify(lastConfirmDetail)
  );
  await sleep(300);
  check(
    S4,
    '脏预设实际保存 0 版块（不落预设版块 / 标签，不写索引，不建预设标签 md）',
    !!dirtyProj &&
      Array.isArray(dirtyProj.sections) && dirtyProj.sections.length === 0 &&
      Array.isArray(dirtyProj.tags) && dirtyProj.tags.length === 0 &&
      !fs.existsSync(path.join(dirtyProj.rootPath, '.work')) &&
      !fs.existsSync(path.join(dirtyProj.rootPath, '1_INCOMING_DATA', 'bad_idx.md')),
    JSON.stringify({ proj: dirtyProj && { sections: dirtyProj.sections, tags: dirtyProj.tags } })
  );

  // ---- 段 5：卸载设置页关闭残留弹窗 ----
  sec('5', '卸载关闭残留弹窗');
  await run("window.Workbench.kernel.open('settings')");
  await waitFor(async () => run("!!document.querySelector('.np-sec')"), 8000);
  await press('.np-add-section');
  const dialogOpened = await waitFor(async () => run("document.querySelectorAll('.wb-dialog').length === 1"), 5000);
  await run("window.Workbench.kernel.open('project')");
  const dialogClosed = await waitFor(async () => run("document.querySelectorAll('.wb-dialog').length === 0"), 5000);
  check(S5, '切换到其它模块时设置页残留弹窗被关闭', !!dialogOpened && !!dialogClosed, '弹窗=' + (await run("document.querySelectorAll('.wb-dialog').length")));

  // ---- 段 6：激活开关过滤 + 生效树路径带入 + 全停用类别消失 ----
  sec('6', '激活开关过滤与关联目录路径带入');
  const S6 = '6 激活过滤与路径带入';
  const activeTpl = {
    groups: [
      { id: 'tg_a', code: 'A', name: '启用类A' },
      { id: 'tg_b', code: 'B', name: '启用类B' },
      { id: 'tg_off', code: 'C', name: '全停用类' },
    ],
    items: [
      { id: 'i_on_a', groupId: 'tg_a', name: '启用项A', desc: 'a', enabled: true, paths: { t_main: '2_WIP/01_2D', t_other: 'o/sub' } },
      { id: 'i_off_a', groupId: 'tg_a', name: '停用项A', desc: 'b', enabled: false, paths: { t_main: '2_WIP/01_2D', t_other: 'o/sub' } },
      { id: 'i_on_b', groupId: 'tg_b', name: '启用项B', desc: 'c', enabled: true, paths: { t_main: 'docs', t_other: 'o' } },
      { id: 'i_off_c', groupId: 'tg_off', name: '停用项C', desc: 'd', enabled: false, paths: { t_other: 'o' } },
    ],
  };
  const activeTrees = {
    trees: [
      { id: 't_main', name: 'Default', dirs: ['2_WIP', '2_WIP/01_2D', 'docs'] },
      { id: 't_other', name: 'Other', dirs: ['o', 'o/sub'] },
    ],
    activeId: 't_other',
  };
  const setFilterData = await run(
    `window.Workbench.storage.update(function (d) { d.settings.standardTrees = ${JSON.stringify(activeTrees)}; d.settings.template16949 = ${JSON.stringify(activeTpl)}; d.settings.newProjectPreset = { sections: [] }; }, { source: 'smoke:active-filter' }).then(function (r) { return !!(r && r.ok); })`
  );
  const filterName = '激活过滤项目';
  const createdFilter = await newProjectViaUi(filterName);
  const filterProj = createdFilter
    ? await waitFor(() => {
        const p = diskProject(filterName);
        return p && p.rootPath ? p : null;
      }, 10000)
    : null;
  if (filterProj) await closeMessage('项目已创建');
  const filterLc = filterProj && filterProj.lifecycle ? filterProj.lifecycle : null;
  check(
    S6,
    '新建项目只复制启用项（2 项），整类无启用项的全停用类别不生成',
    !!setFilterData &&
      !!filterLc &&
      filterLc.groups.map((g) => g.id).join(',') === 'tg_a,tg_b' &&
      filterLc.items.map((it) => it.id).join(',') === 'i_on_a,i_on_b' &&
      filterLc.items.every((it) => it.status === 'todo' && !('req' in it)),
    JSON.stringify(filterLc && { groups: filterLc.groups, items: filterLc.items })
  );
  check(
    S6,
    '项目条目 path 从当前生效树 paths[activeId] 复制（未生效树路径不取）',
    !!filterLc && filterLc.items[0].path === 'o/sub' && filterLc.items[1].path === 'o',
    JSON.stringify(filterLc && filterLc.items.map((it) => [it.id, it.path]))
  );
  const allOffTpl = {
    groups: [{ id: 'tg_a', code: 'A', name: '启用类A' }],
    items: [
      { id: 'i_1', groupId: 'tg_a', name: '停用1', desc: '', enabled: false, paths: { t_other: 'o' } },
      { id: 'i_2', groupId: 'tg_a', name: '停用2', desc: '', enabled: false, paths: {} },
    ],
  };
  await run(
    `window.Workbench.storage.update(function (d) { d.settings.template16949 = ${JSON.stringify(allOffTpl)}; }, { source: 'smoke:all-off' }).then(function (r) { return !!(r && r.ok); })`
  );
  const offName = '全停用项目';
  const createdOff = await newProjectViaUi(offName);
  const offProj = createdOff
    ? await waitFor(() => {
        const p = diskProject(offName);
        return p && p.rootPath ? p : null;
      }, 10000)
    : null;
  if (offProj) await closeMessage('项目已创建');
  check(
    S6,
    '全部检查项停用：新建项目 lifecycle 生成 0 类 0 项（仍保留阶段）',
    !!offProj &&
      offProj.lifecycle &&
      offProj.lifecycle.groups.length === 0 &&
      offProj.lifecycle.items.length === 0 &&
      offProj.lifecycle.stages.length === 6,
    JSON.stringify(offProj && offProj.lifecycle && { g: offProj.lifecycle.groups.length, i: offProj.lifecycle.items.length })
  );
  check('整体', '运行期间无渲染进程报错', errors.length === 0, '期望 0 条，实际 ' + errors.join(' | '));
  finish();
}

// ---------------- 收尾 ----------------

function finish() {
  console.log('\n===== 新建项目预设冒烟 =====');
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

// ---------------- IPC（与 main.js 一一对应，只换了 pickDirectory / ensureIndex 可注入失败） ----------------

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
handle('wb-project:ensure-index', (dirPath, indexName, title, prevTitle) => {
  ensureCalls.push(indexName);
  if (failEnsureName && indexName === failEnsureName) {
    return { ok: false, path: '', created: false, retitled: false, error: 'busy' };
  }
  return pfs.ensureIndex(inside(dirPath), indexName, title, prevTitle);
});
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
handle('wb-project:dirs-have-files', (rootPath, relPaths, options) => require('../lib/dir-files').dirsHaveFiles(rootPath, relPaths, options));
