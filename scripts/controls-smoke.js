'use strict';

/**
 * 应用内控件换肤 · Electron 冒烟（真实窗口，show:false，临时目录）
 * ---------------------------------------------------------------
 * 验证：controls.css 已加载；原生 select / date / datetime-local / color / search / checkbox 自动接管；
 *   自定义下拉在普通区域和弹窗（顶层 dialog）内都能展开并写回 value + change；
 *   月历选日期写回 YYYY-MM-DD 并关闭；日期时间步进与确定写回 YYYY-MM-DDTHH:mm；
 *   阶段色板写回颜色；搜索框点右侧清空并同步类；复选框自绘尺寸与勾选色；
 *   提示气泡延迟显示时暂存 title、离开还原；顶栏三个自绘窗口按钮存在，IPC 事件与最大化图标同步正常。
 * 运行：npm run smoke:controls
 */
require('./smoke-stdio');
if (require('./smoke-stdio').relaunch(__filename)) return;
const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-controls-smoke-'));
process.env.WB_DATA_DIR = path.join(tmpRoot, 'data');
const store = require('../lib/store');
const inst = store.init({ getPath: () => process.env.WB_DATA_DIR });
app.on('window-all-closed', () => {});
inst.save(store.defaultData());

let win = null;
const errors = [];
const results = [];
let failed = 0;
let winEvents = [];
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

ipcMain.handle('store:load', () => inst.load());
ipcMain.handle('store:save', (_e, payload) => inst.save(payload));
ipcMain.handle('wb-tree:default-seed', () => ({ ok: true, seed: { dirs: [] } }));
ipcMain.handle('wb-project:dirs-have-files', async (_e, relPaths) => (Array.isArray(relPaths) ? relPaths : []).map(() => 'missing'));
ipcMain.handle('wb-project:get-upgrade-report', async () => ({ ok: true, report: null }));
ipcMain.handle('wb-settings:get', async () => ({ ok: true }));
ipcMain.handle('wb-knowledge:get-config', async () => ({ ok: true, config: {} }));
ipcMain.handle('wb-knowledge:sync', async () => ({ ok: true }));
ipcMain.handle('wb-project:path-info', async () => ({ ok: true, exists: false }));
ipcMain.on('wb-window:minimize', () => winEvents.push('minimize'));
ipcMain.on('wb-window:toggle-maximize', () => {
  winEvents.push('maximize');
  try { win.webContents.send('wb-window:maximized', true); } catch (_) {}
});
ipcMain.on('wb-window:close', () => winEvents.push('close'));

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
  const ready = await waitFor(() => run("!!window.WBControls && !!document.querySelector('.wb-winbtns') && document.querySelectorAll('.wb-win-btn').length === 3"), 12000);
  check('页面就绪：WBControls、顶栏三个自绘窗口按钮、controls.css 已加载', !!ready && (await run("[].slice.call(document.styleSheets).some(function(s){ return s.href && s.href.indexOf('controls.css') !== -1; })")), 'ready=' + ready);
  if (!ready) return finish();

  // 注入测试节点（真实模块里的原生控件同样由 MutationObserver 自动接管）
  await run(`(function(){
    var w = document.createElement('div');
    w.id = 'ctlTest';
    w.style.cssText = 'position:fixed;left:60px;top:90px;z-index:1;display:flex;flex-direction:column;gap:10px;width:240px;background:transparent;';
    w.innerHTML = '<select id="tS" class="lc-select"><option value="a">甲方案</option><option value="b" selected>乙方案</option><option value="c">丙方案</option></select>' +
      '<input id="tD" class="lc-input lc-date" type="date" value="2026-04-18">' +
      '<input id="tDT" class="lc-input" type="datetime-local" value="2026-04-18T10:30">' +
      '<input id="tC" class="lc-color-pick" type="color" value="#8fa8b9">' +
      '<input id="tQ" class="pn-search" type="search" value="门板">' +
      '<label><input id="tCB" type="checkbox" checked> 测试勾选</label>' +
      '<button id="tTip" type="button" title="测试提示文字">悬停提示</button>';
    document.body.appendChild(w);
    window.__ctlEvents = { sel: 0, date: 0, dt: 0, color: 0, search: 0 };
    ['tS','tD','tDT','tC','tQ'].forEach(function(id, i){
      var k = ['sel','date','dt','color','search'][i];
      document.getElementById(id).addEventListener('change', function(){ window.__ctlEvents[k]++; });
    });
    return true;
  })()`);
  await sleep(120);

  const cls = await run("(function(){ var g=function(id){ return document.getElementById(id); }; var cb=g('tCB'); var cs=getComputedStyle(cb); return { sel:g('tS').classList.contains('wb-select'), date:g('tD').classList.contains('wb-date'), dt:g('tDT').classList.contains('wb-date'), color:g('tC').classList.contains('wb-color'), search:g('tQ').classList.contains('wb-search') && g('tQ').classList.contains('wb-has-val'), cbW:cs.width, cbR:cs.borderRadius, cbBg:cs.backgroundColor }; })()");
  check('自动接管：select/date/datetime/color/search 加增强类，复选框自绘 17px/6px 圆角并带主题勾选底色',
    cls.sel && cls.date && cls.dt && cls.color && cls.search && cls.cbW === '17px' && cls.cbR === '6px' && cls.cbBg !== 'rgba(0, 0, 0, 0)', JSON.stringify(cls));

  // 1. 下拉
  const selOpen = await run("(function(){ var s=document.getElementById('tS'); var r=s.getBoundingClientRect(); s.dispatchEvent(new MouseEvent('mousedown',{bubbles:true,cancelable:true,button:0,clientX:r.left+10,clientY:r.top+10})); return true; })()");
  const pop1 = await waitFor(() => run("(function(){ var p=document.querySelector('.wb-sel-pop'); if(!p) return null; var r=p.getBoundingClientRect(); var s=document.getElementById('tS').getBoundingClientRect(); return { open:p.matches(':popover-open'), items:p.querySelectorAll('.wb-pop-item').length, sel:p.querySelectorAll('.wb-pop-item.is-sel').length, top:r.top, left:r.left, sw:r.width, sRight:s.right, sBottom:s.bottom }; })()"), 3000);
  check('自定义下拉展开：顶层浮层打开、3 个选项、当前项高亮、位置贴近触发框', !!selOpen && !!pop1 && pop1.open && pop1.items === 3 && pop1.sel === 1 && pop1.sw >= 240 && Math.abs(pop1.left - (pop1.sRight - pop1.sw)) < 3 && pop1.top >= pop1.sBottom, JSON.stringify(pop1));
  if (pop1) {
    await run("(function(){ var items=document.querySelectorAll('.wb-sel-pop .wb-pop-item'); items[2].click(); return true; })()");
    const after = await run("(function(){ return { v:document.getElementById('tS').value, ev:window.__ctlEvents.sel, pop:!!document.querySelector('.wb-sel-pop') }; })()");
    check('点选项写回 select.value 并触发 change，浮层关闭', after.v === 'c' && after.ev === 1 && !after.pop, JSON.stringify(after));
  }

  // 1.5 弹窗内的下拉（dialog 顶层不遮挡 popover）
  await run(`(function(){
    var d = document.createElement('dialog'); d.id='tDlg'; d.style.cssText='padding:20px';
    d.innerHTML = '<select id="tS2" class="lc-select"><option value="x">弹窗甲</option><option value="y">弹窗乙</option></select>';
    document.body.appendChild(d); d.showModal();
    return true;
  })()`);
  await sleep(100);
  const inDlg = await run("(function(){ var s=document.querySelector('#tDlg select'); if(!s) return false; var r=s.getBoundingClientRect(); s.dispatchEvent(new MouseEvent('mousedown',{bubbles:true,cancelable:true,button:0,clientX:r.left+5,clientY:r.top+5})); return true; })()");
  const popDlg = await waitFor(() => run("(function(){ var p=document.querySelector('.wb-sel-pop'); if(!p) return null; return { open:p.matches(':popover-open') }; })()"), 3000);
  const dlgRes = await run("(function(){ var items=document.querySelectorAll('.wb-sel-pop .wb-pop-item'); if(items[1]) items[1].click(); var v=(document.getElementById('tS2')||{}).value||''; var d=document.getElementById('tDlg'); if(d) d.close(); if(d) d.remove(); return { v:v }; })()");
  check('弹窗（顶层 dialog）内下拉同样可展开到最上层并写回', !!inDlg && !!popDlg && popDlg.open && dlgRes.v === 'y', JSON.stringify({ popDlg, dlgRes }));

  // 2. 日期
  await run("(function(){ var s=document.getElementById('tD'); var r=s.getBoundingClientRect(); s.dispatchEvent(new MouseEvent('mousedown',{bubbles:true,cancelable:true,button:0,clientX:r.left+10,clientY:r.top+10})); return true; })()");
  const calOpen = await waitFor(() => run("(function(){ var p=document.querySelector('.wb-cal-pop'); if(!p) return null; var sel=p.querySelector('.wb-cal-day.is-sel'); return { open:p.matches(':popover-open'), title:(p.querySelector('.wb-cal-title')||{}).textContent||'', days:p.querySelectorAll('.wb-cal-day').length, sel:sel?sel.getAttribute('data-ymd'):'', today:!!p.querySelector('.wb-cal-day.is-today') }; })()"), 3000);
  check('日期框展开自绘月历：2026年4月、42 格、当前值 2026-04-18 高亮', !!calOpen && calOpen.open && calOpen.title === '2026年4月' && calOpen.days === 42 && calOpen.sel === '2026-04-18', JSON.stringify(calOpen));
  await run("(function(){ var b=document.querySelector('.wb-cal-day[data-ymd=\"2026-04-20\"]'); if(b) b.click(); return true; })()");
  const dateRes = await waitFor(() => run("(function(){ return { v:document.getElementById('tD').value, ev:window.__ctlEvents.date, pop:!!document.querySelector('.wb-cal-pop') }; })()"), 2000);
  check('点 20 日写回 2026-04-20、触发 change 且收起月历', !!dateRes && dateRes.v === '2026-04-20' && dateRes.ev === 1 && !dateRes.pop, JSON.stringify(dateRes));

  // 3. 日期时间
  await run("(function(){ var s=document.getElementById('tDT'); var r=s.getBoundingClientRect(); s.dispatchEvent(new MouseEvent('mousedown',{bubbles:true,cancelable:true,button:0,clientX:r.left+10,clientY:r.top+10})); return true; })()");
  const dtOpen = await waitFor(() => run("(function(){ var p=document.querySelector('.wb-cal-pop'); return p ? { time:!!p.querySelector('.wb-cal-time'), ok:!!p.querySelector('.wb-cal-ok'), steps:p.querySelectorAll('.wb-cal-step').length } : null; })()"), 3000);
  check('日期时间展开月历 + 时分步进 + 确定按钮', !!dtOpen && dtOpen.time && dtOpen.ok && dtOpen.steps === 4, JSON.stringify(dtOpen));
  await run("(function(){ var h=document.querySelector('.wb-cal-step[data-t=\"h\"][data-d=\"1\"]'); if(h) h.click(); var ok=document.querySelector('.wb-cal-ok'); if(ok) ok.click(); return true; })()");
  const dtRes = await waitFor(() => run("(function(){ return { v:document.getElementById('tDT').value, ev:window.__ctlEvents.dt, pop:!!document.querySelector('.wb-cal-pop') }; })()"), 2000);
  check('小时 +1 再点确定：写回 2026-04-18T11:30 并收起', !!dtRes && dtRes.v === '2026-04-18T11:30' && dtRes.ev >= 1 && !dtRes.pop, JSON.stringify(dtRes));

  // 4. 颜色
  await run("(function(){ var s=document.getElementById('tC'); var r=s.getBoundingClientRect(); s.dispatchEvent(new MouseEvent('mousedown',{bubbles:true,cancelable:true,button:0,clientX:r.left+8,clientY:r.top+8})); return true; })()");
  const palOpen = await waitFor(() => run("(function(){ var p=document.querySelector('.wb-pal-pop'); return p ? { open:p.matches(':popover-open'), sw:p.querySelectorAll('.wb-pal-sw').length, sel:p.querySelectorAll('.wb-pal-sw.is-sel').length } : null; })()"), 3000);
  check('阶段色板展开：16 个柔和色、当前色 #8fa8b9 高亮', !!palOpen && palOpen.open && palOpen.sw === 16 && palOpen.sel === 1, JSON.stringify(palOpen));
  await run("(function(){ var b=document.querySelector('.wb-pal-sw[data-c=\"#b9837e\"]'); if(b) b.click(); return true; })()");
  const colorRes = await run("(function(){ return { v:document.getElementById('tC').value, ev:window.__ctlEvents.color, pop:!!document.querySelector('.wb-pal-pop') }; })()");
  check('点色块写回颜色并触发 change、色板关闭', colorRes.v === '#b9837e' && colorRes.ev >= 1 && !colorRes.pop, JSON.stringify(colorRes));

  // 5. 搜索清除
  await run("(function(){ var s=document.getElementById('tQ'); var r=s.getBoundingClientRect(); s.dispatchEvent(new MouseEvent('mousedown',{bubbles:true,cancelable:true,button:0,clientX:r.right-10,clientY:r.top+r.height/2})); return true; })()");
  const qRes = await run("(function(){ return { v:document.getElementById('tQ').value, has:document.getElementById('tQ').classList.contains('wb-has-val') }; })()");
  check('搜索框点右侧清除按钮：清空内容、去掉有值样式', qRes.v === '' && !qRes.has, JSON.stringify(qRes));

  // 6. 提示气泡
  await run("(function(){ var b=document.getElementById('tTip'); b.dispatchEvent(new MouseEvent('mouseover',{bubbles:true})); return true; })()");
  const tipOut = await waitFor(() => run("(function(){ var t=document.querySelector('.wb-tip.is-in'); var b=document.getElementById('tTip'); return t ? { text:t.textContent, title:b.getAttribute('title'), data:b.getAttribute('data-wb-tip') } : null; })()"), 2500);
  check('悬停提示：约 0.4 秒后显示自绘气泡，原 title 暂存到 data-wb-tip（不弹原生）', !!tipOut && tipOut.text === '测试提示文字' && tipOut.title === null && tipOut.data === '测试提示文字', JSON.stringify(tipOut));
  await run("(function(){ var b=document.getElementById('tTip'); b.dispatchEvent(new MouseEvent('mouseout',{bubbles:true,relatedTarget:document.body})); return true; })()");
  await sleep(80);
  const tipBack = await run("(function(){ var t=document.querySelector('.wb-tip.is-in'); var b=document.getElementById('tTip'); return { show:!!t, title:b.getAttribute('title'), data:b.getAttribute('data-wb-tip') }; })()");
  check('移出后气泡收起、title 还原', !tipBack.show && tipBack.title === '测试提示文字' && tipBack.data === null, JSON.stringify(tipBack));

  // 7. 顶栏窗口按钮（IPC 桩模拟主进程）
  const api = await run("({ m:typeof window.wbWindow.minimize, t:typeof window.wbWindow.toggleMaximize, c:typeof window.wbWindow.close })");
  await run("(function(){ document.querySelector('.wb-win-btn[data-win=\"minimize\"]').click(); document.querySelector('.wb-win-btn[data-win=\"maximize\"]').click(); document.querySelector('.wb-win-btn[data-win=\"close\"]').click(); return true; })()");
  await sleep(120);
  const maxCls = await run("(function(){ var b=document.querySelector('.wb-win-btn[data-win=\"maximize\"]'); return { max:b.classList.contains('is-max'), title:b.getAttribute('title') }; })()");
  check('自绘窗口按钮：三个按钮调用 wbWindow 通道，最大化状态回传后图标切到「还原」', api.m === 'function' && api.t === 'function' && api.c === 'function' && winEvents.join(',') === 'minimize,maximize,close' && maxCls.max && maxCls.title === '还原', JSON.stringify({ api, winEvents, maxCls }));

  check('无渲染进程报错', errors.length === 0, errors.join(' | '));
  finish();
}).catch((e) => {
  check('控件冒烟脚本执行', false, e && e.stack ? e.stack : String(e));
  finish();
});

function finish() {
  console.log('\n===== 应用内控件换肤冒烟（原生外观接管 / 浮层 / 提示 / 窗口按钮） =====');
  const passed = results.length - failed;
  console.log(failed ? '通过 ' + passed + ' 项，失败 ' + failed + ' 项' : '通过 ' + passed + ' 项（全部通过）');
  if (errors.length) console.log('渲染进程报错: ' + errors.join(' | '));
  if (failed) console.log('临时目录未清理，便于排查: ' + tmpRoot);
  else { try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch (_) {} }
  app.exit(failed ? 1 : 0);
}
