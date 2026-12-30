'use strict';

/**
 * 弹窗进出场 / 模块切换浮现 / 设置页动效速度 · Electron 冒烟（真实窗口，show:false，临时目录）
 * ---------------------------------------------------------------
 * 验证：默认标准 1×；弹窗从触发控件位置等比放大（起点缩放 <1、原点锚定控件中心），关闭缩回原处并移除；
 *   速度档位方向（舒缓 0.75× 更慢、轻快 1.35× 更快）；关闭档瞬间完成无动画；
 *   切换模块内容逐块浮现（淡入 + 上移 4px）；设置页「动效」四档点选即时预览、保存落盘 settings.motion；
 *   系统减少动态效果时只保留 150ms 淡入淡出（无缩放位移）。
 * 运行：npm run smoke:motion
 */
require('./smoke-stdio');
if (require('./smoke-stdio').relaunch(__filename)) return;
const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-motion-smoke-'));
process.env.WB_DATA_DIR = path.join(tmpRoot, 'data');
const store = require('../lib/store');
const inst = store.init({ getPath: () => process.env.WB_DATA_DIR });
const treePreset = require('../lib/tree-preset');
app.on('window-all-closed', () => {});
inst.save(store.defaultData());

let win = null;
const errors = [];
const results = [];
let failed = 0;
function check(name, ok, detail) {
  results.push({ name, ok: !!ok });
  if (!ok) failed++;
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok || !detail ? '' : '  · ' + detail));
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function run(js) { return win.webContents.executeJavaScript(js, true); }
async function waitFor(fn, ms) {
  const deadline = Date.now() + (ms || 5000);
  while (Date.now() < deadline) {
    try { const v = await fn(); if (v) return v; } catch (_) {}
    await sleep(60);
  }
  return null;
}
const disk = () => JSON.parse(fs.readFileSync(inst.file, 'utf8'));

ipcMain.handle('store:load', () => inst.load());
ipcMain.handle('store:save', (_e, payload) => inst.save(payload));
ipcMain.handle('wb-tree:default-seed', () => ({ ok: true, seed: treePreset.defaultTreeSeed() }));
ipcMain.handle('wb-project:dirs-have-files', async (_e, relPaths) => (Array.isArray(relPaths) ? relPaths : []).map(() => 'missing'));
ipcMain.handle('wb-project:get-upgrade-report', async () => ({ ok: true, report: null }));
ipcMain.handle('wb-settings:get', async () => ({ ok: true }));
ipcMain.handle('wb-knowledge:get-config', async () => ({ ok: true, config: {} }));
ipcMain.handle('wb-knowledge:sync', async () => ({ ok: true }));
ipcMain.handle('wb-project:path-info', async () => ({ ok: true, exists: false }));
ipcMain.handle('wb-settings:export', async () => ({ ok: true }));
ipcMain.handle('wb-settings:import', async () => ({ ok: false, canceled: true }));

app.whenReady().then(async () => {
  win = new BrowserWindow({
    width: 1280, height: 860, show: false,
    webPreferences: { preload: path.join(__dirname, '..', 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: false },
  });
  win.webContents.on('console-message', (_e, level, message) => {
    if (message && message.indexOf('Electron Security Warning') !== -1) return;
    if (level >= 2) errors.push(message);
  });
  await win.loadFile(path.join(__dirname, '..', 'src', 'index.html'));
  const ready = await waitFor(() => run("!!window.WBMotion && !!window.WBDialogMotion && !!window.WBOverlay && document.querySelectorAll('#nav .nav-item').length >= 4"), 12000);
  check('页面就绪：动效模块、弹窗模块与首页已加载', !!ready);
  if (!ready) return finish();

  const init = await run("(function(){ var h=document.documentElement; return { motion:h.getAttribute('data-motion'), k:h.style.getPropertyValue('--motion-k') }; })()");
  check('默认动效档位：normal / --motion-k 1', init.motion === 'normal' && init.k === '1', JSON.stringify(init));

  // 准备触发控件（真实 pointerdown 记录起点）
  await run(`(function(){
    var b = document.createElement('button');
    b.id = 'mTrig'; b.type = 'button'; b.textContent = '打开弹窗';
    b.style.cssText = 'position:fixed;left:120px;top:140px;width:132px;height:34px;border-radius:9px;z-index:5';
    document.body.appendChild(b);
    b.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, clientX: 150, clientY: 156 }));
    return true;
  })()`);

  // 1. 标准档打开弹窗：从控件位置等比放大
  await run(`(function(){
    var body = document.createElement('div'); body.innerHTML = '<p>测试内容</p>';
    window.__mDlg = window.WBOverlay.ui.openDialog({ title: '动效测试', body: body, width: 480, footer: [{ label: '取消' }, { label: '确定', primary: true }] });
    return true;
  })()`);
  const openInfo = await run(`(function(){
    var d = document.querySelector('.wb-dialog'); if (!d) return null;
    var tr = document.getElementById('mTrig').getBoundingClientRect();
    var anims = d.getAnimations();
    var kf = anims.length ? anims[0].effect.getKeyframes() : [];
    var timing = anims.length ? anims[0].effect.getTiming() : {};
    var ox = tr.left + tr.width / 2, oy = tr.top + tr.height / 2;
    // 弹窗未缩放时的布局位置（固定居中于视口）
    var dlgLeft = (window.innerWidth - d.offsetWidth) / 2, dlgTop = (window.innerHeight - d.offsetHeight) / 2;
    var dlgOx = ox - dlgLeft, dlgOy = oy - dlgTop;
    var to = (d.style.transformOrigin || '').replace('px', '').split(' ');
    return { anims: anims.length, dur: timing.duration, firstTransform: kf.length ? kf[0].transform : '', origin: d.style.transformOrigin, expectX: Math.round(dlgOx), expectY: Math.round(dlgOy), gotX: parseFloat(to[0]), gotY: parseFloat(to[1]), bodyAnims: document.querySelectorAll('.wb-dialog-body')[0].getAnimations().length };
  })()`);
  const scaleM = openInfo && /scale\(([\d.]+)\)/.exec(openInfo.firstTransform || '');
  check('弹窗进场：锚定触发控件中心、起点等比缩小后放大（280ms 标准档）',
    !!openInfo && openInfo.anims > 0 && openInfo.dur === 280 && !!scaleM && parseFloat(scaleM[1]) < 1 && parseFloat(scaleM[1]) >= 0.16 &&
      Math.abs(openInfo.gotX - openInfo.expectX) <= 2 && Math.abs(openInfo.gotY - openInfo.expectY) <= 2 && openInfo.bodyAnims > 0,
    JSON.stringify(openInfo));

  // 2. 关闭：缩回触发控件（退场动画约 190ms），结束后移除
  await run("document.querySelector('.wb-dialog .wb-close').click(); true");
  const closingInfo = await run("(function(){ var m=document.querySelector('.wb-modal.is-closing'); var d=m?m.querySelector('.wb-dialog'):null; var a=d?d.getAnimations():[]; return { closing:!!m, anims:a.length, dur:a.length?a[0].effect.getTiming().duration:0 }; })()");
  const closed = await waitFor(async () => (await run("document.querySelectorAll('.wb-dialog').length")) === 0, 3000);
  check('弹窗退场：缩回原控件（190ms 加速曲线），结束后节点移除',
    !!closingInfo && closingInfo.closing && closingInfo.anims > 0 && closingInfo.dur === 190 && !!closed, JSON.stringify({ closingInfo, closed }));

  // 3. 速度档位方向：轻快更快、舒缓更慢
  const speedDurs = await run(`(function(){
    var out = {};
    ['slow', 'fast'].forEach(function(lv){
      window.WBMotion.preview(lv);
      var body = document.createElement('div');
      var h = window.WBOverlay.ui.openDialog({ title: '速度' + lv, body: body, width: 420 });
      var d = document.querySelector('.wb-dialog');
      var a = d.getAnimations();
      out[lv] = { dur: a.length ? a[0].effect.getTiming().duration : 0, k: document.documentElement.style.getPropertyValue('--motion-k'), attr: document.documentElement.getAttribute('data-motion') };
      h.finalize();
    });
    window.WBMotion.preview('normal');
    return out;
  })()`);
  check('速度档位方向正确：舒缓 0.75× 时长 373ms（更慢）、轻快 1.35× 时长 207ms（更快）',
    speedDurs.slow.dur === 373 && speedDurs.fast.dur === 207 && speedDurs.slow.dur > 280 && speedDurs.fast.dur < 280 && speedDurs.slow.k === '0.75' && speedDurs.fast.k === '1.35' && speedDurs.slow.attr === 'slow' && speedDurs.fast.attr === 'fast',
    JSON.stringify(speedDurs));

  // 4. 关闭档：无动画、瞬间完成
  const offRes = await run(`(function(){
    window.WBMotion.preview('off');
    var body = document.createElement('div');
    var h = window.WBOverlay.ui.openDialog({ title: '关闭档', body: body, width: 420 });
    var d = document.querySelector('.wb-dialog');
    var openAnims = d.getAnimations().length;
    h.close();
    var stillThere = !!document.querySelector('.wb-dialog');
    window.WBMotion.preview('normal');
    return { attr: 'off', openAnims: openAnims, stillThere: stillThere };
  })()`);
  check('关闭档：弹窗无动画、关闭立即移除', offRes.openAnims === 0 && offRes.stillThere === false, JSON.stringify(offRes));

  // 5. 切换模块内容浮现
  const revealRes = await run(`(function(){
    document.querySelector('#nav .nav-item[data-id="calendar"]').click();
    var host = document.querySelector('.module-host[data-module="calendar"]');
    var anims = host ? host.getAnimations({ subtree: true }) : [];
    var kfs = anims.length ? anims[0].effect.getKeyframes() : [];
    return { anims: anims.length, dur: anims.length ? anims[0].effect.getTiming().duration : 0, delay2: anims.length > 1 ? anims[1].effect.getTiming().delay : 0, firstTransform: kfs.length ? kfs[0].transform : '' };
  })()`);
  check('切换模块：内容块淡入并上移 4px、按块错峰（单块 220ms、第 2 块延迟 30ms）',
    revealRes.anims > 0 && revealRes.dur === 220 && revealRes.delay2 === 30 && String(revealRes.firstTransform).indexOf('translateY(4px)') !== -1,
    JSON.stringify(revealRes));
  await sleep(350);

  // 6. 设置页动效选项：四档、即时预览、保存落盘
  await run("document.querySelector('#nav .nav-item[data-id=\"settings\"]').click(); true");
  const setShown = await waitFor(() => run("(function(){ var s=document.querySelector('.set-motion'); return s ? { btns:[].slice.call(s.querySelectorAll('[data-motion]')).map(function(b){ return b.textContent.trim(); }), on:(s.querySelector('.set-mode-btn.is-on')||{}).dataset ? s.querySelector('.set-mode-btn.is-on').dataset.motion : '' } : null; })()"), 8000);
  check('设置页新增「动效」一栏：四档按钮（关闭/舒缓/标准/轻快），默认选中标准',
    !!setShown && setShown.btns.length === 4 && setShown.btns[0] === '关闭' && setShown.btns[1].indexOf('舒缓 0.75×') !== -1 && setShown.btns[2].indexOf('标准 1×') !== -1 && setShown.btns[3].indexOf('轻快 1.35×') !== -1 && setShown.on === 'normal',
    JSON.stringify(setShown));
  await run("document.querySelector('.set-motion [data-motion=\"fast\"]').click(); true");
  await sleep(120);
  const previewRes = await run("(function(){ var h=document.documentElement; return { attr:h.getAttribute('data-motion'), k:h.style.getPropertyValue('--motion-k') }; })()");
  check('点选「轻快 1.35×」立即预览：html data-motion=fast、--motion-k=1.35，且尚未落盘',
    previewRes.attr === 'fast' && previewRes.k === '1.35' && disk().settings.motion !== 'fast', JSON.stringify(previewRes));
  await run("[].slice.call(document.querySelectorAll('.set-foot .btn')).filter(function(b){ return b.textContent.trim()==='保存'; })[0].click(); true");
  const savedMotion = await waitFor(() => { const m = disk().settings.motion; return m === 'fast' ? m : null; }, 5000);
  check('保存设置：动效速度 fast 写入 workbench-data，界面保持轻快', savedMotion === 'fast' && (await run("document.documentElement.getAttribute('data-motion')")) === 'fast', JSON.stringify({ savedMotion }));

  // 7. 系统减少动态效果：仅 150ms 淡入淡出，无缩放位移
  const reduceRes = await run(`(function(){
    var orig = window.matchMedia;
    window.matchMedia = function(q){ return q && q.indexOf('prefers-reduced-motion') !== -1 ? { matches: true, addEventListener: function(){}, addListener: function(){} } : orig.call(window, q); };
    var body = document.createElement('div');
    var h = window.WBOverlay.ui.openDialog({ title: '减弱动态', body: body, width: 420 });
    var d = document.querySelector('.wb-dialog');
    var a = d.getAnimations();
    var kf = a.length ? a[0].effect.getKeyframes() : [];
    var out = { mode: window.WBMotion.mode(), dur: a.length ? a[0].effect.getTiming().duration : 0, firstTransform: kf.length ? kf[0].transform : '', hasTransform: kf.some(function(f){ return !!f.transform; }) };
    h.finalize();
    window.matchMedia = orig;
    return out;
  })()`);
  check('系统减少动态效果：降级为 150ms 仅淡入淡出（无缩放位移）',
    reduceRes.mode === 'fade' && reduceRes.dur === 150 && reduceRes.hasTransform === false, JSON.stringify(reduceRes));

  check('无渲染进程报错', errors.length === 0, errors.join(' | '));
  finish();
}).catch((e) => {
  check('动效冒烟脚本执行', false, e && e.stack ? e.stack : String(e));
  finish();
});

function finish() {
  console.log('\n===== 弹窗与模块切换动效冒烟（进出场 / 速度档位 / 设置保存 / 减弱动态） =====');
  const passed = results.length - failed;
  console.log(failed ? '通过 ' + passed + ' 项，失败 ' + failed + ' 项' : '通过 ' + passed + ' 项（全部通过）');
  if (errors.length) console.log('渲染进程报错: ' + errors.join(' | '));
  if (failed) console.log('临时目录未清理，便于排查: ' + tmpRoot);
  else { try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch (_) {} }
  app.exit(failed ? 1 : 0);
}
