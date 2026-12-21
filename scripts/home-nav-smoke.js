'use strict';

/**
 * 首页左侧项目导航栏 · Electron 冒烟（真实窗口，show:false，临时目录）
 * ---------------------------------------------------------------
 * 验证：首页左侧导航栏按主机厂分组（无图标、无「新建项目」入口、未分组排最后）；
 *       筛选芯片四类计数与筛选（已完成为零跑组并自动展开）；主机厂组折叠/展开；
 *       搜索同时过滤项目名与主机厂名、无结果空提示；搜索框在甘特重渲染间不重建（焦点保留）；
 *       点击项目卡片切换当前项目（首页标题/甘特/卡片高亮同步），再切回原项目；
 *       主机厂管理：弹窗添加（空/未分组/查重校验）、空组默认展开「暂无项目」、有项目禁止移除、移除空组、未分组不可删。
 * 隔离：WB_DATA_DIR 临时目录；IPC 全部桩化，绝不弹原生框/不碰真实数据。
 * 运行：npm run smoke:nav
 */
require('./smoke-stdio');
if (!process.versions.electron || process.env.ELECTRON_RUN_AS_NODE) {
  const { spawn } = require('node:child_process');
  const pathMod = require('node:path');
  const electron = require('electron');
  const env = Object.assign({}, process.env);
  delete env.ELECTRON_RUN_AS_NODE;
  const child = spawn(electron, [pathMod.join(__dirname, 'home-nav-smoke.js')], { stdio: 'inherit', env: env });
  child.on('exit', (code) => process.exit(code === null ? 1 : code));
  return;
}
const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-home-nav-smoke-'));
process.env.WB_DATA_DIR = path.join(tmpRoot, 'data');
const store = require('../lib/store');
const inst = store.init({ getPath: () => process.env.WB_DATA_DIR });
const LM = require('../src/modules/home/lifecycle-model');
const treePreset = require('../lib/tree-preset');
app.on('window-all-closed', () => {});

const seed = store.defaultData();
const tpl = seed.settings.template16949;
const today = LM.todayStr();
function pastLifecycle(allDone) {
  const lc = LM.buildLifecycle(tpl, LM.addDays(today, -100));
  lc.items.forEach((it) => { it.status = allDone ? 'done' : 'todo'; });
  return lc;
}
function mk(id, name, customer, status, lc) {
  return {
    id: id,
    name: name,
    customer: customer,
    status: status,
    createdAt: 1765100000000,
    fields: [],
    stages: [],
    links: [],
    rootPath: '',
    tags: [],
    sections: [],
    orphanIndexes: [],
    lifecycle: lc || LM.buildLifecycle(tpl, today),
  };
}
// 旧 status 故意写乱：界面应按甘特自动判（p1 进行中、p2 超期且全部勾完→已完成、p3 超期仍有未勾→进行中·超期）
seed.projects = [
  mk('p1', '冒烟项目', '北汽', 'archived'),
  mk('p2', '零跑侧围项目', '零跑', 'doing', pastLifecycle(true)),
  mk('p3', '超期遗留项目', '', 'done', pastLifecycle(false)),
];
seed.activeProjectId = 'p1';
inst.save(seed);

let win = null;
const errors = [];
const results = [];
let failed = 0;
function check(name, ok, detail) {
  results.push({ name: name, ok: !!ok });
  if (!ok) failed++;
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok || !detail ? '' : '  · ' + detail));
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
  return run(`(function(){ var n=document.querySelector(${JSON.stringify(sel)}); if(!n) return false; n.click(); return true; })()`);
}
function setVal(sel, value) {
  return run(`(function(){ var n=document.querySelector(${JSON.stringify(sel)}); if(!n) return false; n.value=${JSON.stringify(value)}; n.dispatchEvent(new Event('input',{bubbles:true})); return true; })()`);
}
function count(sel) {
  return run(`document.querySelectorAll(${JSON.stringify(sel)}).length`);
}
function disk() {
  return JSON.parse(fs.readFileSync(inst.file, 'utf8'));
}
function dlgTitle() {
  return run("(function(){ var n=document.querySelector('.wb-dialog-title'); return n ? n.textContent : ''; })()");
}
function dlgErr() {
  return run("(function(){ var n=document.querySelector('.wb-dialog .lc-form-err:not([hidden])'); return n ? n.textContent : ''; })()");
}
function dlgClick(label) {
  return run("(function(){ var bs=[].slice.call(document.querySelectorAll('.wb-dialog-foot button')); var b=bs.filter(function(x){ return x.textContent.trim()===" + JSON.stringify(label) + "; })[0]; if(!b) return false; b.click(); return true; })()");
}
function clickMenuExact(label) {
  return run("(function(){ var b=[].slice.call(document.querySelectorAll('.wb-menu-item')).filter(function(n){ return n.textContent.trim()===" + JSON.stringify(label) + "; })[0]; if(!b || b.disabled) return false; b.click(); return true; })()");
}

ipcMain.handle('store:load', () => inst.load());
ipcMain.handle('store:save', (_e, payload) => inst.save(payload));
ipcMain.handle('wb-tree:default-seed', () => ({ ok: true, seed: treePreset.defaultTreeSeed() }));
ipcMain.handle('wb-tree:pick-folder', () => ({ canceled: true }));
ipcMain.handle('wb-settings:export', () => ({ canceled: true }));
ipcMain.handle('wb-settings:import', () => ({ canceled: true }));
ipcMain.handle('wb-project:dirs-have-files', () => ({}));
ipcMain.handle('wb-project:open-path', async () => ({ ok: true }));

app.whenReady().then(async () => {
  win = new BrowserWindow({
    width: 1440,
    height: 900,
    show: false,
    webPreferences: { preload: path.join(__dirname, '..', 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: false },
  });
  win.webContents.on('console-message', (_e, level, message) => {
    if (message && message.indexOf('Electron Security Warning') !== -1) return;
    if (level >= 2) errors.push(message);
  });
  await win.loadFile(path.join(__dirname, '..', 'src', 'index.html'));
  run = (js) => win.webContents.executeJavaScript(js, true);
  const ready = await waitFor(async () => (await count('.lc-nav .pn-card')) > 0 && (await count('.lc-item-row')) === 31, 15000);
  check('首页左侧导航栏与甘特图同时渲染（3 项目 / 当前项目 31 条交付物）', !!ready, JSON.stringify({ ready: !!ready }));
  if (!ready) return finish();

  // 1. 结构 / 分组 / 计数 / 卡片摘要
  const navShape = await run(`(function(){
    var nav = document.querySelector('.lc-nav');
    var chips = [].slice.call(nav.querySelectorAll('.pn-chip')).map(function(b){ return { val: b.dataset.val, text: b.textContent.replace(/\\s+/g, ' ').trim(), active: b.classList.contains('is-active') }; });
    var groups = [].slice.call(nav.querySelectorAll('.pn-branch')).map(function(br){
      var gb = br.querySelector('.pn-group');
      return { name: gb.dataset.name, count: gb.querySelector('.pn-group-count').textContent, open: !!br.querySelector('.pn-items'), cards: [].slice.call(br.querySelectorAll('.pn-card')).map(function(c){ return { id: c.dataset.id, text: c.textContent.replace(/\\s+/g, ' ').trim(), active: c.classList.contains('is-active') }; }) };
    });
    return {
      title: nav.querySelector('.pn-title').textContent, count: nav.querySelector('.pn-count').textContent,
      search: !!nav.querySelector('.pn-search'), chips: chips, groups: groups,
      oemIcons: nav.querySelectorAll('.pn-group img:not(.pn-group-chev), .pn-group svg').length,
      hasNewProject: nav.textContent.indexOf('新建项目') !== -1,
      activeCard: (nav.querySelector('.pn-card.is-active') || {}).dataset ? nav.querySelector('.pn-card.is-active').dataset.id : '',
    };
  })()`);
  const p1Group = navShape.groups.filter(function (g) { return g.cards.some(function (c) { return c.id === 'p1'; }); })[0];
  check('左侧项目导航栏：主机厂 2 家、按主机厂分组无图标、当前项目组默认展开、无新建项目入口、卡片含状态/阶段剩余天数/交付物数',
    navShape.title === '主机厂' && navShape.count === '2 家' && navShape.search === true && navShape.oemIcons === 0 && navShape.hasNewProject === false &&
    navShape.groups.map(function (g) { return g.name + ':' + g.count; }).join(',') === '北汽:1,零跑:1,未分组:1' &&
    p1Group && p1Group.open === true && p1Group.cards[0].active === true && p1Group.cards[0].text.indexOf('进行中') !== -1 && p1Group.cards[0].text.indexOf('剩') !== -1 && p1Group.cards[0].text.indexOf('交付物 0/31') !== -1 &&
    navShape.groups.filter(function (g) { return g.name === '零跑'; })[0].open === false && navShape.activeCard === 'p1', JSON.stringify(navShape));
  const chipsText = navShape.chips.map(function (c) { return c.text; }).join('|');
  check('状态筛选计数：全部3 / 进行中2 / 已完成1（无已归档），默认「全部」选中', chipsText === '全部3|进行中2|已完成1' && navShape.chips[0].active === true && navShape.chips.every(function (c) { return c.val !== 'archived'; }), chipsText);

  // 2. 折叠 / 展开主机厂组
  await click('.pn-group[data-name="零跑"]');
  await sleep(120);
  const zeroOpen = await run("(function(){ var br=[].slice.call(document.querySelectorAll('.pn-branch')).filter(function(x){return x.querySelector('.pn-group').dataset.name==='零跑';})[0]; return br ? br.querySelectorAll('.pn-card').length : 0; })()");
  await click('.pn-group[data-name="北汽"]');
  await sleep(120);
  const beiqiClosed = await run("(function(){ var br=[].slice.call(document.querySelectorAll('.pn-branch')).filter(function(x){return x.querySelector('.pn-group').dataset.name==='北汽';})[0]; return br ? br.querySelectorAll('.pn-card').length : -1; })()");
  await click('.pn-group[data-name="北汽"]');
  await sleep(120);
  check('主机厂组可折叠 / 展开（零跑展开出 1 张卡片、北汽折叠后 0 张再展开恢复）', zeroOpen === 1 && beiqiClosed === 0, JSON.stringify({ zeroOpen: zeroOpen, beiqiClosed: beiqiClosed }));

  // 3. 筛选：已完成 / 进行中 / 全部
  await click('.pn-chip[data-val="done"]');
  await sleep(150);
  const doneFilter = await run("(function(){ return { groups: [].slice.call(document.querySelectorAll('.pn-branch .pn-group')).map(function(g){return g.dataset.name;}), cards: [].slice.call(document.querySelectorAll('.pn-card')).map(function(c){return c.dataset.id;}) }; })()");
  const doneCardText = await run("(function(){ var c=document.querySelector('.pn-card'); return c ? c.textContent.replace(/\\s+/g,' ').trim() : ''; })()");
  await click('.pn-chip[data-val="doing"]');
  await sleep(150);
  const doingFilter = await run("(function(){ return { groups: [].slice.call(document.querySelectorAll('.pn-branch .pn-group')).map(function(g){return g.dataset.name;}), cards: [].slice.call(document.querySelectorAll('.pn-card')).map(function(c){return c.dataset.id;}) }; })()");
  const doingCardTexts = await run("[].slice.call(document.querySelectorAll('.pn-card')).map(function(c){ return c.dataset.id + ':' + c.textContent.replace(/\\s+/g,' ').trim(); })");
  await click('.pn-chip[data-val="all"]');
  await sleep(120);
  check('状态筛选：已完成 → 仅零跑组 p2；进行中 → 北汽 p1 + 未分组 p3', doneFilter.groups.join(',') === '零跑' && doneFilter.cards.join(',') === 'p2' && doingFilter.groups.join(',') === '北汽,未分组' && doingFilter.cards.join(',') === 'p1,p3', JSON.stringify({ doneFilter: doneFilter, doingFilter: doingFilter }));
  check('自动状态（忽略旧手动 status）：过期且交付物全勾 → 已完成；过期仍有未勾 → 仍进行中并显示超期',
    doneCardText.indexOf('已完成') !== -1 && doneCardText.indexOf('超期') === -1 &&
    doingCardTexts.some(function (t) { return t.indexOf('p3:') === 0 && t.indexOf('进行中') !== -1 && t.indexOf('超期') !== -1; }),
    JSON.stringify({ doneCardText: doneCardText, doingCardTexts: doingCardTexts }));

  // 4. 搜索：项目名 / 主机厂名 / 无结果
  await setVal('.pn-search', '超期遗留');
  await sleep(150);
  const searchProject = await run("(function(){ return { groups: [].slice.call(document.querySelectorAll('.pn-branch .pn-group')).map(function(g){return g.dataset.name;}), cards: [].slice.call(document.querySelectorAll('.pn-card')).map(function(c){return c.dataset.id;}) }; })()");
  await setVal('.pn-search', '零跑');
  await sleep(150);
  const searchOem = await run("(function(){ return { groups: [].slice.call(document.querySelectorAll('.pn-branch .pn-group')).map(function(g){return g.dataset.name;}), cards: [].slice.call(document.querySelectorAll('.pn-card')).map(function(c){return c.dataset.id;}) }; })()");
  await setVal('.pn-search', '不存在');
  await sleep(150);
  const searchNone = await run("(document.querySelector('.pn-list') || {}).textContent || ''");
  await setVal('.pn-search', '');
  await sleep(120);
  check('搜索同时过滤项目名与主机厂名，无结果显示空提示', searchProject.groups.join(',') === '未分组' && searchProject.cards.join(',') === 'p3' && searchOem.groups.join(',') === '零跑' && searchOem.cards.join(',') === 'p2' && searchNone.indexOf('没有匹配的项目') !== -1, JSON.stringify({ p: searchProject, o: searchOem, none: searchNone }));

  // 5. 搜索框焦点在甘特重渲染间保持（宿主持久，不重建导航栏）
  const focusKeep = await run("(function(){ var i=document.querySelector('.pn-search'); i.focus(); i.value='零'; i.dispatchEvent(new Event('input',{bubbles:true})); var same=document.querySelector('.pn-search')===i; return { same: same, focused: document.activeElement===i }; })()");
  await setVal('.pn-search', '');
  await sleep(120);
  check('搜索输入框与导航栏宿主在甘特重渲染间保持不重建（焦点不丢）', focusKeep.same === true && focusKeep.focused === true, JSON.stringify(focusKeep));

  // 6. 点击项目卡片切换当前项目并同步甘特，再切回
  await click('.pn-card[data-id="p2"]');
  const switched = await waitFor(async () => disk().activeProjectId === 'p2' && (await run("(document.querySelector('.lc-project-name')||{}).textContent")) === '零跑侧围项目', 4000);
  await sleep(200);
  const switchedCard = await run("(function(){ var c=document.querySelector('.pn-card.is-active'); return c ? c.dataset.id : ''; })()");
  const switchedBadge = await run("(document.querySelector('.lc-nav .pn-card.is-active .pn-badge')||{}).textContent || ''");
  check('点击项目卡片切换当前项目（首页标题/甘特/卡片高亮/状态徽标同步）', !!switched && switchedCard === 'p2' && switchedBadge === '已完成', JSON.stringify({ switched: !!switched, active: switchedCard, badge: switchedBadge }));
  await click('.pn-card[data-id="p1"]');
  const backP1 = await waitFor(async () => disk().activeProjectId === 'p1' && (await run("(document.querySelector('.lc-project-name')||{}).textContent")) === '冒烟项目', 4000);
  await sleep(250);
  check('切回原项目后甘特恢复并可继续交互', !!backP1 && (await count('.lc-item-row')) === 31, JSON.stringify({ backP1: !!backP1 }));

  // 7. 主机厂管理：添加校验 / 空组展开显示暂无项目 / 有项目禁止移除 / 移除空组 / 未分组不可删
  const rmBefore = await run("(function(){ return { named: document.querySelectorAll('.pn-group[data-name]').length, removes: document.querySelectorAll('.pn-remove').length, ungroupedRemove: document.querySelectorAll('.pn-branch[data-group-name=\"未分组\"] .pn-remove').length }; })()");
  check('有名分组带移除按钮、未分组无移除按钮', rmBefore.named === 3 && rmBefore.removes === 2 && rmBefore.ungroupedRemove === 0, JSON.stringify(rmBefore));
  await click('.pn-add');
  const addDlg = await waitFor(async () => (await dlgTitle()) === '添加主机厂', 3000);
  await dlgClick('添加');
  await sleep(100);
  const errEmpty = await dlgErr();
  await setVal('.wb-dialog .pn-customer-input', '未分组');
  await dlgClick('添加');
  await sleep(100);
  const errReserved = await dlgErr();
  await setVal('.wb-dialog .pn-customer-input', '北汽');
  await dlgClick('添加');
  await sleep(100);
  const errDup = await dlgErr();
  check('添加主机厂弹窗校验：空 / 未分组 / 已存在 均拦截并提示、弹窗不关闭不落盘', !!addDlg && errEmpty.indexOf('请输入主机厂名称') !== -1 && errReserved.indexOf('系统保留分组') !== -1 && errDup.indexOf('已存在') !== -1 && (await dlgTitle()) === '添加主机厂' && disk().customers.length === 0, JSON.stringify({ errEmpty, errReserved, errDup }));
  await setVal('.wb-dialog .pn-customer-input', ' 吉利 ');
  await dlgClick('添加');
  const addedCust = await waitFor(async () => { const d = disk(); return d.customers.length === 1 && d.customers[0] === '吉利' && (await run("(function(){ var br=document.querySelector('.pn-branch[data-group-name=\"吉利\"]'); return br && br.querySelector('.pn-empty') ? '暂无项目' : ''; })()")) === '暂无项目' && (await run("document.querySelector('.pn-count').textContent")) === '3 家' ? d.customers : null; }, 4000);
  const addedShape = await run("(function(){ var br=document.querySelector('.pn-branch[data-group-name=\"吉利\"]'); return { empty: (br && br.querySelector('.pn-empty')||{}).textContent||'', open: !!(br && br.querySelector('.pn-items')) }; })()");
  check('添加主机厂「吉利」落盘并出现在导航（显式空组默认展开显示「暂无项目」、主机厂数 3 家）', !!addedCust && addedShape.open === true && addedShape.empty === '暂无项目', JSON.stringify({ addedCust, addedShape }));
  // 有项目的主机厂禁止移除：弹提示且数据不变
  await click('.pn-branch[data-group-name="北汽"] .pn-remove');
  await waitFor(async () => (await dlgTitle()) === '无法移除主机厂', 3000);
  const blockText = await run("(document.querySelector('.wb-dialog .lc-form-hint')||{}).textContent||''");
  await dlgClick('知道了');
  await sleep(120);
  const afterBlock = await run("(function(){ return { dlg: document.querySelectorAll('.wb-dialog').length, hasBeiqi: !!document.querySelector('.pn-branch[data-group-name=\"北汽\"]') }; })()");
  check('有项目的主机厂禁止移除：弹窗提示先在首页导航移动项目，确认后分组与数据都不变', blockText.indexOf('还有 1 个项目') !== -1 && blockText.indexOf('移到其他主机厂') !== -1 && afterBlock.dlg === 0 && afterBlock.hasBeiqi === true && disk().customers.join(',') === '吉利', JSON.stringify({ blockText, afterBlock }));
  // 移除空组：直接移除并重渲染
  await click('.pn-branch[data-group-name="吉利"] .pn-remove');
  const removedCust = await waitFor(async () => { const d = disk(); const none = await run("!document.querySelector('.pn-branch[data-group-name=\"吉利\"]')"); const cnt = await run("document.querySelector('.pn-count').textContent"); return d.customers.length === 0 && none === true && cnt === '2 家' ? d : null; }, 4000);
  check('移除空主机厂：数据移除并消失、主机厂数回到 2 家、原项目不变', !!removedCust && disk().projects.length === 3, JSON.stringify({ removedCust: !!removedCust, projects: disk().projects.map((p) => p.id + ':' + p.customer) }));

  // 8. 主机厂移动：卡片悬停按钮下拉（固定勾选列）→ 选已有主机厂 / 新建主机厂；拖拽卡片到另一主机厂
  const moveBtnOk = await run("!!document.querySelector('.pn-card-move[data-id=\"p1\"]')");
  await click('.pn-card-move[data-id="p1"]');
  const moveMenu = await waitFor(async () => {
    const m = await run("(function(){ var menu=document.querySelector('.wb-menu'); if(!menu) return null; var items=[].slice.call(menu.querySelectorAll('.wb-menu-item')).map(function(b){ var l=b.querySelector('.wb-menu-label'); return { text:(l||b).textContent.trim(), left:l?Math.round(l.getBoundingClientRect().left):0, disabled:!!b.disabled, check:!!b.querySelector('.wb-menu-check-ico') }; }); return items.length ? { checkable:menu.classList.contains('wb-menu-checkable'), items:items } : null; })()");
    return m && m.items.length ? m : null;
  }, 3000);
  const sameLeft = !!moveMenu && moveMenu.items.every((it) => it.left === moveMenu.items[0].left);
  check('换主机厂菜单：固定勾选列对齐、当前主机厂打勾禁用、可新建主机厂', !!moveBtnOk && !!moveMenu && moveMenu.checkable === true && sameLeft &&
    moveMenu.items.map((x) => x.text).join('|') === '北汽|零跑|＋ 新建主机厂…' && moveMenu.items[0].check === true && moveMenu.items[0].disabled === true,
    JSON.stringify(moveMenu));
  await run("(function(){ var b=[].slice.call(document.querySelectorAll('.wb-menu-item')).filter(function(n){ return n.textContent.trim()==='零跑'; })[0]; if(b) b.click(); return !!b; })()");
  const movedToZero = await waitFor(async () => {
    const d = disk();
    const p1 = d.projects.find((p) => p.id === 'p1');
    const inGroup = await run("(function(){ var br=[].slice.call(document.querySelectorAll('.pn-branch')).filter(function(x){return x.dataset.groupName==='零跑';})[0]; return !!br && [].slice.call(br.querySelectorAll('.pn-card')).some(function(c){ return c.dataset.id==='p1'; }); })()");
    return p1 && p1.customer === '零跑' && inGroup ? true : null;
  }, 4000);
  check('选择已有主机厂：项目立即移入该组并落盘（卡片自动出现在目标主机厂下）', !!movedToZero, JSON.stringify({ c: disk().projects.find((p) => p.id === 'p1').customer }));
  await click('.pn-card-move[data-id="p1"]');
  await waitFor(async () => (await run("document.querySelectorAll('.wb-menu .wb-menu-item').length")) >= 2, 3000);
  await clickMenuExact('＋ 新建主机厂…');
  const newCustDlg = await waitFor(async () => (await dlgTitle()) === '添加主机厂', 3000);
  await setVal('.wb-dialog .pn-customer-input', '比亚迪');
  await dlgClick('添加');
  const movedNew = await waitFor(async () => {
    const d = disk();
    const p1 = d.projects.find((p) => p.id === 'p1');
    const inGroup = await run("(function(){ var br=[].slice.call(document.querySelectorAll('.pn-branch')).filter(function(x){return x.dataset.groupName==='比亚迪';})[0]; return !!br && [].slice.call(br.querySelectorAll('.pn-card')).some(function(c){ return c.dataset.id==='p1'; }); })()");
    return p1 && p1.customer === '比亚迪' && d.customers.indexOf('比亚迪') !== -1 && inGroup ? true : null;
  }, 5000);
  check('换主机厂菜单里新建「比亚迪」：先加入主机厂列表，再把项目移入该组', !!newCustDlg && !!movedNew, JSON.stringify({ customers: disk().customers, p1: disk().projects.find((p) => p.id === 'p1').customer }));
  const dragRes = await run(`(function(){
    var dt = new DataTransfer();
    var wrap = document.querySelector('.pn-card-wrap[data-project-id="p2"]');
    var branch = [].slice.call(document.querySelectorAll('.pn-branch')).filter(function(b){ return b.dataset.groupName === '比亚迪'; })[0];
    if (!wrap || !branch) return 'missing';
    var target = branch.querySelector('.pn-group');
    wrap.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: dt }));
    target.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt }));
    target.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
    wrap.dispatchEvent(new DragEvent('dragend', { bubbles: true, cancelable: true, dataTransfer: dt }));
    return 'ok';
  })()`);
  const draggedMoved = await waitFor(async () => {
    const d = disk();
    const p2 = d.projects.find((p) => p.id === 'p2');
    const n = await run("(function(){ var br=[].slice.call(document.querySelectorAll('.pn-branch')).filter(function(x){return x.dataset.groupName==='比亚迪';})[0]; return br ? br.querySelectorAll('.pn-card').length : 0; })()");
    return p2 && p2.customer === '比亚迪' && n === 2 ? true : null;
  }, 4000);
  check('拖拽项目卡片到另一主机厂标题：项目移到目标主机厂并落盘', dragRes === 'ok' && !!draggedMoved, JSON.stringify({ dragRes, p2: disk().projects.find((p) => p.id === 'p2').customer }));

  check('无渲染进程报错', errors.length === 0, errors.join(' | '));
  finish();
}).catch((e) => {
  check('首页导航栏冒烟脚本执行', false, e && e.stack ? e.stack : String(e));
  finish();
});

function finish() {
  console.log('\n===== 首页项目导航栏冒烟 =====');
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
