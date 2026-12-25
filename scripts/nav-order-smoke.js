'use strict';

/**
 * 左侧功能导航栏排序 + 设置页外观（配色方案 / 明暗模式）· Electron 冒烟（真实窗口，show:false，临时目录）
 * ---------------------------------------------------------------
 * 验证：默认顺序、拖动换位与落盘、Esc 取消、拖后吞点击不误切页、右键菜单（上移/下移/恢复默认，首末置灰、
 *       键盘 ↑/↓ 与 Esc）、保存失败回滚并提示、重启保持、启动仍先进首页；
 *       设置页新外观（无 RGB 输入、4 张方案卡 + 3 个明暗按钮、点选实时预览、放弃回滚、保存落盘、跟随系统）。
 * 隔离：WB_DATA_DIR 临时目录；IPC 全部桩化，绝不弹原生框/不碰真实数据。
 * 运行：npm run smoke:nav-order
 */
require('./smoke-stdio');
if (!process.versions.electron || process.env.ELECTRON_RUN_AS_NODE) {
  const { spawn } = require('node:child_process');
  const pathMod = require('node:path');
  const electron = require('electron');
  const env = Object.assign({}, process.env);
  delete env.ELECTRON_RUN_AS_NODE;
  const child = spawn(electron, [pathMod.join(__dirname, 'nav-order-smoke.js')], { stdio: 'inherit', env: env });
  child.on('exit', (code) => process.exit(code === null ? 1 : code));
  return;
}
const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-nav-order-smoke-'));
process.env.WB_DATA_DIR = path.join(tmpRoot, 'data');
const store = require('../lib/store');
const inst = store.init({ getPath: () => process.env.WB_DATA_DIR });
const treePreset = require('../lib/tree-preset');
app.on('window-all-closed', () => {});

const seed = store.defaultData();
seed.settings.appearance = { scheme: 'a', mode: 'light' };
inst.save(seed);

let win = null;
const errors = [];
const themeSyncs = [];
const results = [];
let failed = 0;
function check(name, ok, detail) {
  results.push({ name: name, ok: !!ok });
  if (!ok) failed++;
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok || !detail ? '' : '  · ' + detail));
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, ms) {
  const deadline = Date.now() + (ms || 6000);
  while (Date.now() < deadline) {
    try {
      const v = await fn();
      if (v) return v;
    } catch (_) {}
    await sleep(70);
  }
  return null;
}
let run = null;
function disk() {
  return JSON.parse(fs.readFileSync(inst.file, 'utf8'));
}
function navOrder() {
  return run("[].slice.call(document.querySelectorAll('#nav .nav-item')).map(function(b){ return b.dataset.id; }).join(',')");
}
function navRects() {
  return run("[].slice.call(document.querySelectorAll('#nav .nav-item')).map(function(b){ var r=b.getBoundingClientRect(); return { id:b.dataset.id, x:r.left+r.width/2, top:r.top, bottom:r.bottom, h:r.height }; })");
}
function attr(name) {
  return run(`document.documentElement.getAttribute(${JSON.stringify(name)})`);
}
async function drag(id, targetY, opts) {
  const o = opts || {};
  const rects = await navRects();
  const src = rects.filter((r) => r.id === id)[0];
  if (!src) return false;
  await run(`(function(){ var b=document.querySelector('#nav .nav-item[data-id="${id}"]'); var r=b.getBoundingClientRect(); window.__dp={x:r.left+r.width/2,y:r.top+r.height/2}; b.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,cancelable:true,button:0,clientX:window.__dp.x,clientY:window.__dp.y,pointerId:1})); return true; })()`);
  await run(`window.dispatchEvent(new PointerEvent('pointermove',{bubbles:true,cancelable:true,clientX:window.__dp.x,clientY:${targetY},pointerId:1}))`);
  await sleep(40);
  if (o.escape) {
    await run("document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}))");
    await sleep(40);
    await run(`window.dispatchEvent(new PointerEvent('pointerup',{bubbles:true,cancelable:true,clientX:window.__dp.x,clientY:${targetY},pointerId:1}))`);
    await sleep(80);
    return true;
  }
  await run(`window.dispatchEvent(new PointerEvent('pointermove',{bubbles:true,cancelable:true,clientX:window.__dp.x,clientY:${targetY},pointerId:1}))`);
  await sleep(40);
  await run(`window.dispatchEvent(new PointerEvent('pointerup',{bubbles:true,cancelable:true,clientX:window.__dp.x,clientY:${targetY},pointerId:1}))`);
  await sleep(140);
  return true;
}
function openMenu(id) {
  return run(`(function(){ var b=document.querySelector('#nav .nav-item[data-id="${id}"]'); if(!b) return false; var r=b.getBoundingClientRect(); b.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:r.left+20,clientY:r.top+10})); return true; })()`);
}
function menuInfo() {
  return run("[].slice.call(document.querySelectorAll('.wb-menu-item')).map(function(b){ return { label:b.textContent.trim(), disabled:!!b.disabled, focused:document.activeElement===b }; })");
}
function clickMenu(label) {
  return run(`(function(){ var b=[].slice.call(document.querySelectorAll('.wb-menu-item')).filter(function(x){ return x.textContent.trim()===${JSON.stringify(label)}; })[0]; if(!b || b.disabled) return false; b.click(); return true; })()`);
}

ipcMain.handle('store:load', () => inst.load());
ipcMain.handle('store:save', (_e, payload) => inst.save(payload));
ipcMain.handle('wb-tree:default-seed', () => ({ ok: true, seed: treePreset.defaultTreeSeed() }));
ipcMain.handle('wb-tree:pick-folder', () => ({ canceled: true }));
ipcMain.handle('wb-settings:export', () => ({ canceled: true }));
ipcMain.handle('wb-settings:import', () => ({ canceled: true }));
ipcMain.handle('wb-project:dirs-have-files', () => ({}));
ipcMain.handle('wb-project:open-path', async () => ({ ok: true }));
ipcMain.on('theme:sync', (_e, payload) => themeSyncs.push(payload));

async function boot() {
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
  run = (js) => win.webContents.executeJavaScript(js, true);
  await win.loadFile(path.join(__dirname, '..', 'src', 'index.html'));
  return waitFor(async () => (await navOrder()) && (await run("window.Workbench.kernel.active()")) === 'home', 15000);
}

app.whenReady().then(async () => {
  const ready = await boot();
  check('启动：左侧导航 5 项按默认顺序，启动进入首页，默认主题 A 浅色', ready && (await navOrder()) === 'home,project,calendar,knowledge,settings' && (await attr('data-scheme')) === 'a' && (await attr('data-theme')) === 'light', JSON.stringify({ ready, order: await navOrder() }));

  // ---------------- 1. 设置页新外观 ----------------
  await run("document.querySelector('#nav .nav-item[data-id=\"settings\"]').click()");
  const apprShown = await waitFor(async () => (await run("!!document.querySelector('.set-appearance')")), 8000);
  const apprUi = await run("(function(){ return { rgbInputs: document.querySelectorAll('.set-color, .set-channel, .set-color-row, input.is-num').length, cards: document.querySelectorAll('.set-scheme-card').length, modes: document.querySelectorAll('.set-mode-btn').length, onCard: (document.querySelector('.set-scheme-card.is-on')||{}).dataset ? document.querySelector('.set-scheme-card.is-on').dataset.scheme : '', onMode: (document.querySelector('.set-mode-btn.is-on')||{}).dataset ? document.querySelector('.set-mode-btn.is-on').dataset.mode : '' }; })()");
  check('设置页外观：无 RGB 输入，4 张方案卡 + 3 个明暗按钮，初始选中 A / 浅色', !!apprShown && apprUi.rgbInputs === 0 && apprUi.cards === 4 && apprUi.modes === 3 && apprUi.onCard === 'a' && apprUi.onMode === 'light', JSON.stringify(apprUi));
  await run("document.querySelector('.set-scheme-card[data-scheme=\"b\"]').click(); document.querySelector('.set-mode-btn[data-mode=\"dark\"]').click(); true");
  await sleep(120);
  const previewAttrs = { scheme: await attr('data-scheme'), theme: await attr('data-theme') };
  const diskAfterPreview = disk().settings.appearance;
  check('点选方案 B + 深色立即整窗预览，落盘数据未改', previewAttrs.scheme === 'b' && previewAttrs.theme === 'dark' && diskAfterPreview.scheme === 'a' && diskAfterPreview.mode === 'light', JSON.stringify({ previewAttrs, diskAfterPreview }));
  await run("document.querySelector('.set-mode-btn[data-mode=\"system\"]').click(); document.querySelector('.set-scheme-card[data-scheme=\"d\"]').click(); true");
  await sleep(100);
  const sysAttrs = { scheme: await attr('data-scheme'), theme: await attr('data-theme') };
  check('切到方案 D + 跟随系统：属性按系统当下深浅解析', sysAttrs.scheme === 'd' && (sysAttrs.theme === 'light' || sysAttrs.theme === 'dark'), JSON.stringify(sysAttrs));
  await run("[].slice.call(document.querySelectorAll('.set-foot .btn')).filter(function(b){ return b.textContent.trim()==='放弃修改'; })[0].click()");
  await sleep(160);
  const restored = { scheme: await attr('data-scheme'), theme: await attr('data-theme') };
  check('放弃修改：主题预览回滚到已落盘的 A 浅色', restored.scheme === 'a' && restored.theme === 'light', JSON.stringify(restored));
  await run("document.querySelector('.set-scheme-card[data-scheme=\"d\"]').click(); document.querySelector('.set-mode-btn[data-mode=\"dark\"]').click(); [].slice.call(document.querySelectorAll('.set-foot .btn')).filter(function(b){ return b.textContent.trim()==='保存'; })[0].click(); true");
  const savedAppr = await waitFor(() => {
    const a = disk().settings.appearance;
    return a.scheme === 'd' && a.mode === 'dark' ? a : null;
  }, 6000);
  check('保存：方案 D · 深色写入 workbench-data，界面保持深色', !!savedAppr && (await attr('data-scheme')) === 'd' && (await attr('data-theme')) === 'dark', JSON.stringify({ savedAppr, scheme: await attr('data-scheme'), theme: await attr('data-theme') }));
  const hostSync = await waitFor(() => {
    const last = themeSyncs[themeSyncs.length - 1];
    return last && /^#[0-9a-f]{6}$/i.test(last.bg) && String(last.bg).toLowerCase() === '#191622' && String(last.overlay).toLowerCase() === '#1f1c27' ? last : null;
  }, 3000);
  check('窗口外壳主题同步：主进程收到深色窗口底色 / 按钮区底色 / 符号色', !!hostSync, JSON.stringify(themeSyncs[themeSyncs.length - 1] || null));
  await run("document.querySelector('#nav .nav-item[data-id=\"home\"]').click()");
  await waitFor(async () => (await run("window.Workbench.kernel.active()")) === 'home', 5000);

  // ---------------- 2. 拖动换位 ----------------
  const rects0 = await navRects();
  const homeR = rects0.filter((r) => r.id === 'home')[0];
  await drag('calendar', homeR.top + 2);
  const orderAfterDrag = await navOrder();
  const activeAfterDrag = await run("window.Workbench.kernel.active()");
  const diskOrder1 = disk().settings.navOrder;
  check('拖动「日历」到首位：DOM 顺序与落盘一致，当前页面不被误切', orderAfterDrag === 'calendar,home,project,knowledge,settings' && JSON.stringify(diskOrder1) === JSON.stringify(['calendar', 'home', 'project', 'knowledge', 'settings']) && activeAfterDrag === 'home', JSON.stringify({ orderAfterDrag, diskOrder1, activeAfterDrag }));

  // 拖后吞点击：紧随其后的 click 不触发切页
  await run("document.querySelector('#nav .nav-item[data-id=\"calendar\"]').click()");
  await sleep(120);
  check('松手后的这次点击被吞掉，不误切到其它模块', (await run("window.Workbench.kernel.active()")) === 'home');

  // Esc 取消拖动
  const rects1 = await navRects();
  const homeR1 = rects1.filter((r) => r.id === 'home')[0];
  await drag('settings', homeR1.top + 2, { escape: true });
  const afterEsc = { order: await navOrder(), ghost: await run("document.querySelectorAll('.nav-reorder-ghost, .nav-reorder-line').length"), disk: disk().settings.navOrder };
  check('拖动中按 Esc：取消且不保存，顺序不变', afterEsc.order === 'calendar,home,project,knowledge,settings' && afterEsc.ghost === 0 && JSON.stringify(afterEsc.disk) === JSON.stringify(['calendar', 'home', 'project', 'knowledge', 'settings']), JSON.stringify(afterEsc));

  // ---------------- 3. 右键菜单 ----------------
  await openMenu('calendar');
  const menuFirst = await waitFor(async () => { const m = await menuInfo(); return m.length ? m : null; }, 3000);
  check('右键首项：菜单三项齐全，上移置灰', !!menuFirst && menuFirst.map((x) => x.label).join(',') === '上移,下移,恢复默认顺序' && menuFirst[0].disabled === true && menuFirst[1].disabled === false && menuFirst[2].disabled === false, JSON.stringify(menuFirst));
  await run("document.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowDown',bubbles:true,cancelable:true}))");
  await sleep(60);
  const kbFocus = await run("(function(){ var a=document.activeElement; return a ? a.textContent.trim() : ''; })()");
  check('菜单键盘 ↑/↓：按下方向键聚焦首个可用项（跳过禁用的上移）', kbFocus === '下移', kbFocus);
  await run("document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}))");
  await sleep(60);
  check('菜单 Esc 关闭', (await run("document.querySelectorAll('.wb-menu').length")) === 0);
  await openMenu('calendar');
  await waitFor(async () => (await menuInfo()).length > 0, 3000);
  await clickMenu('下移');
  const afterMenuMove = await waitFor(async () => {
    const o = await navOrder();
    return o === 'home,calendar,project,knowledge,settings' && JSON.stringify(disk().settings.navOrder) === JSON.stringify(['home', 'calendar', 'project', 'knowledge', 'settings']) ? o : null;
  }, 4000);
  check('右键「下移」：换位并立即落盘', afterMenuMove === 'home,calendar,project,knowledge,settings', JSON.stringify({ afterMenuMove, order: await navOrder() }));
  await openMenu('settings');
  await waitFor(async () => (await menuInfo()).length > 0, 3000);
  const menuLast = await menuInfo();
  check('右键末项：下移置灰', menuLast.length === 3 && menuLast[1].disabled === true, JSON.stringify(menuLast));
  await clickMenu('恢复默认顺序');
  const afterReset = await waitFor(async () => {
    const o = await navOrder();
    return o === 'home,project,calendar,knowledge,settings' && JSON.stringify(disk().settings.navOrder) === JSON.stringify(['home', 'project', 'calendar', 'knowledge', 'settings']) ? o : null;
  }, 4000);
  check('右键「恢复默认顺序」：回到注册顺序并落盘', afterReset === 'home,project,calendar,knowledge,settings');

  // ---------------- 4. 保存失败回滚 ----------------
  await run("(function(){ var s=window.Workbench.storage; window.__origUpdate=s.update; s.update=function(){ return Promise.resolve({ ok:false, error:'磁盘只读' }); }; return true; })()");
  await openMenu('home');
  await waitFor(async () => (await menuInfo()).length > 0, 3000);
  await clickMenu('下移');
  const rollback = await waitFor(async () => {
    const toast = await run("(function(){ var t=document.querySelector('.nav-reorder-toast'); return t && !t.hidden ? t.textContent : ''; })()");
    return toast.indexOf('保存失败') !== -1 ? { toast: toast, order: await navOrder() } : null;
  }, 4000);
  await run("window.Workbench.storage.update = window.__origUpdate; true");
  check('保存失败：恢复原顺序并弹出提示，落盘未变', !!rollback && rollback.order === 'home,project,calendar,knowledge,settings' && JSON.stringify(disk().settings.navOrder) === JSON.stringify(['home', 'project', 'calendar', 'knowledge', 'settings']), JSON.stringify(rollback));

  // ---------------- 5. 重启保持 + 启动仍进首页 ----------------
  const rects2 = await navRects();
  const homeR2 = rects2.filter((r) => r.id === 'home')[0];
  await drag('knowledge', homeR2.top + 2);
  const orderPersist = await waitFor(async () => {
    const o = await navOrder();
    return o === 'knowledge,home,project,calendar,settings' && JSON.stringify(disk().settings.navOrder) === JSON.stringify(['knowledge', 'home', 'project', 'calendar', 'settings']) ? o : null;
  }, 4000);
  check('拖动「知识库」到首位：落盘成功', orderPersist === 'knowledge,home,project,calendar,settings');
  await win.loadFile(path.join(__dirname, '..', 'src', 'index.html'));
  const boot2 = await waitFor(async () => (await navOrder()) && (await run("window.Workbench.kernel.active()")) === 'home', 15000);
  check('重启（重新加载）：顺序保持，仍默认进入首页', boot2 && (await navOrder()) === 'knowledge,home,project,calendar,settings' && (await run("window.Workbench.kernel.active()")) === 'home' && (await attr('data-scheme')) === 'd' && (await attr('data-theme')) === 'dark', JSON.stringify({ order: await navOrder(), active: await run("window.Workbench.kernel.active()") }));
  // 人为把「设置」排在首位，启动仍应进入首页（排序不改启动默认页）
  const d2 = disk();
  d2.settings.navOrder = ['settings', 'home', 'project', 'calendar', 'knowledge'];
  inst.save(d2);
  await win.loadFile(path.join(__dirname, '..', 'src', 'index.html'));
  const boot3 = await waitFor(async () => (await navOrder()) && (await run("window.Workbench.kernel.active()")) === 'home', 15000);
  check('排序把「设置」排首位时，启动仍默认进入首页', boot3 && (await navOrder()) === 'settings,home,project,calendar,knowledge' && (await run("window.Workbench.kernel.active()")) === 'home', JSON.stringify({ order: await navOrder(), active: await run("window.Workbench.kernel.active()") }));

  check('无渲染进程报错', errors.length === 0, errors.join(' | '));
  finish();
}).catch((e) => {
  check('导航排序与外观冒烟脚本执行', false, e && e.stack ? e.stack : String(e));
  finish();
});

function finish() {
  console.log('\n===== 导航排序与外观冒烟 =====');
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
