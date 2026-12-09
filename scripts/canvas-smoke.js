'use strict';

/**
 * 画布交互冒烟（需 Electron，无界面）
 * ---------------------------------------------------------------
 * 在真实渲染进程里派发鼠标/键盘事件，验证：
 *   旧数据横排一行 → 拖节点落盘 → 端口拉线 → 删线 → 一键整理 → 缩放不落盘
 * 全程使用临时数据目录，不触碰真实 %APPDATA%\Workbench。
 *
 * 运行：npx electron scripts/canvas-smoke.js
 */

const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-canvas-smoke-'));
process.env.WB_DATA_DIR = path.join(tmpRoot, 'Workbench');

const store = require('../lib/store');
const inst = store.init({ getPath: () => process.env.WB_DATA_DIR });

// v2 旧数据：3 个阶段，没有任何画布字段
const legacy = {
  version: 2,
  activeProjectId: 'p1',
  savedAt: 1765200000000,
  settings: { mindmap: { currentColor: '#2563eb', normalColor: '#eef2f7' } },
  layout: { home: { panels: { mindmap: { span: 12, height: 600 }, overdue: { span: 12, height: 240 } } } },
  projects: [
    {
      id: 'p1',
      name: '冒烟项目',
      createdAt: 1765100000000,
      fields: [{ id: 'f1', name: '负责人', type: 'text' }],
      stages: [
        { id: 's1', name: '需求确认', status: 'done', deadline: '2026-12-01', isCurrent: false, values: { f1: '张三' } },
        { id: 's2', name: 'DFM 分析', status: 'pending', deadline: '2026-12-05', isCurrent: true, values: {} },
        { id: 's3', name: '3D 设计', status: 'pending', deadline: '2026-12-20', isCurrent: false, values: {} },
      ],
    },
  ],
};

fs.mkdirSync(process.env.WB_DATA_DIR, { recursive: true });
fs.writeFileSync(path.join(process.env.WB_DATA_DIR, 'workbench-data.json'), JSON.stringify(legacy), 'utf8');

let win = null;
const errors = [];
const results = [];
let failed = 0;

function check(name, ok, detail) {
  results.push({ name: name, ok: !!ok, detail: detail === undefined ? '' : String(detail) });
  if (!ok) failed++;
}

function disk() {
  return JSON.parse(fs.readFileSync(inst.file, 'utf8'));
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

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

/**
 * 真实输入事件。
 * 不能用 dispatchEvent 造 MouseEvent / KeyboardEvent：那样可以手动指定 target 与焦点，
 * 会和真实交互产生分歧（例如「点 SVG 连线后焦点落在哪」）。
 */
function realClick(p) {
  win.webContents.sendInputEvent({ type: 'mouseMove', x: p.x, y: p.y });
  win.webContents.sendInputEvent({ type: 'mouseDown', x: p.x, y: p.y, button: 'left', clickCount: 1 });
  win.webContents.sendInputEvent({ type: 'mouseUp', x: p.x, y: p.y, button: 'left', clickCount: 1 });
}

function realKey(keyCode) {
  win.webContents.sendInputEvent({ type: 'keyDown', keyCode: keyCode });
  win.webContents.sendInputEvent({ type: 'keyUp', keyCode: keyCode });
}

/** 取连线折线上一个真正点得到的屏幕坐标（包围盒中心可能压在节点上）。 */
function linkMidpoint() {
  return run(`(function(){
    var p = document.querySelector('.cv-link-hit');
    if (!p) return null;
    var m = p.getScreenCTM();
    var len = p.getTotalLength();
    for (var i = 1; i < 20; i++) {
      var t = i / 20;
      var q = p.getPointAtLength(len * t);
      var x = q.x * m.a + q.y * m.c + m.e;
      var y = q.x * m.b + q.y * m.d + m.f;
      var hit = document.elementFromPoint(x, y);
      if (hit && hit.classList && hit.classList.contains('cv-link-hit')) {
        return { x: Math.round(x), y: Math.round(y), at: t };
      }
    }
    return null;
  })()`);
}

function activeEl() {
  return run("(function(){ var a = document.activeElement; return (a && (a.className || a.tagName)) || 'none'; })()");
}

/** 从第一个节点的右侧端口拉一条线到第二个节点。 */
function createLinkByDrag() {
  return run(`(function(){
    var nodes = document.querySelectorAll('.cv-node');
    var port = nodes[0].querySelector('.cv-port-r');
    var pr = port.getBoundingClientRect();
    var tr = nodes[1].getBoundingClientRect();
    var sx = pr.left + pr.width / 2, sy = pr.top + pr.height / 2;
    var tx = tr.left + tr.width / 2, ty = tr.top + tr.height / 2;
    port.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, clientX: sx, clientY: sy, button: 0 }));
    document.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: tx, clientY: ty }));
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: tx, clientY: ty }));
  })()`);
}

/** 从第 i 个节点的右侧端口拉一条线到第 j 个节点。落点在卡片偏上处，避开连线自身的命中区。 */
function dragLinkFromTo(i, j) {
  return run(`(function(){
    var nodes = document.querySelectorAll('.cv-node');
    var a = nodes[${i}], b = nodes[${j}];
    var port = a.querySelector('.cv-port-r');
    var pr = port.getBoundingClientRect();
    var br = b.getBoundingClientRect();
    var sx = pr.left + pr.width / 2, sy = pr.top + pr.height / 2;
    var tx = br.left + br.width / 2, ty = br.top + 28;
    port.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, clientX: sx, clientY: sy, button: 0 }));
    document.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: (sx + tx) / 2, clientY: sy - 30 }));
    document.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: tx, clientY: ty }));
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: tx, clientY: ty }));
    return { from: a.dataset.id, to: b.dataset.id };
  })()`);
}

ipcMain.handle('store:load', () => inst.load());
ipcMain.handle('store:save', (_e, payload) => inst.save(payload));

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
    // 忽略 Electron 自带的安全提示（未打包时必有），只记真正的报错
    if (message && message.indexOf('Electron Security Warning') !== -1) return;
    if (level >= 2) errors.push(message);
  });
  win.webContents.on('render-process-gone', (_e, d) => errors.push('renderer gone: ' + d.reason));

  await win.loadFile(path.join(__dirname, '..', 'src', 'index.html'));

  const ready = await waitFor(async () => run("document.querySelectorAll('.cv-node').length"), 12000);
  check('首页画布渲染出节点', ready === 3, '节点数 ' + ready);

  if (!ready) return finish();

  const layout = await run(`(function(){
    var ns = [].map.call(document.querySelectorAll('.cv-node'), function(n){
      return { id: n.dataset.id, x: parseFloat(n.style.left), y: parseFloat(n.style.top),
               w: parseFloat(n.style.width), h: parseFloat(n.style.height) };
    });
    return { nodes: ns, links: document.querySelectorAll('.cv-line, .cv-link:not(.is-draft)').length };
  })()`);

  check(
    '旧数据横排一行（y 相同，x 递增）',
    layout.nodes.length === 3 &&
      new Set(layout.nodes.map((n) => n.y)).size === 1 &&
      layout.nodes[1].x > layout.nodes[0].x &&
      layout.nodes[2].x > layout.nodes[1].x,
    JSON.stringify(layout.nodes.map((n) => [n.x, n.y, n.w, n.h]))
  );

  const diskAfterLoad = disk();
  check(
    '迁移已落盘 v3 且保留 3 个阶段',
    diskAfterLoad.version === 3 && diskAfterLoad.projects[0].stages.length === 3,
    'v' + diskAfterLoad.version
  );

  // ---- 从右侧端口拉线到第二个节点 ----
  // 注意：连线的点选/删除用例放在拖动节点之前。两个卡片一旦拖到互相重叠，
  // 连线会被节点盖住，真实点击只能点中卡片，测出来的失败与焦点无关。
  await createLinkByDrag();

  const linked = await waitFor(async () => {
    const l = disk().projects[0].links;
    return Array.isArray(l) && l.length === 1 ? l[0] : null;
  }, 5000);
  check('端口拖到另一节点后建立连线', !!linked, linked ? linked.from + '→' + linked.to : '无连线');

  const painted = await run("document.querySelectorAll('.cv-link:not(.is-draft)').length");
  check('连线已绘制到画布', painted === 1, 'path 数 ' + painted);

  // ---- 点选连线后按 Delete（真实鼠标/键盘，不手动指定焦点）----
  // 用例 A：此前没点过画布（焦点在 body）时，点连线也必须能删
  await run("document.activeElement && document.activeElement.blur && document.activeElement.blur(); true");
  const ptA = await linkMidpoint();
  check('连线上存在可点击位置', !!ptA, ptA ? 'x=' + ptA.x + ' y=' + ptA.y : '整条线被节点盖住');
  if (ptA) {
    await realClick(ptA);
    await sleep(200);
    check(
      '真实点击连线进入选中态（此前未点过画布）',
      !!(await run("!!document.querySelector('.cv-link.is-selected')")),
      'activeElement=' + (await activeEl())
    );
    // 同一状态下 Escape 也应可达，证明修复的是整条键盘通路而非只补 Delete
    realKey('Escape');
    await sleep(150);
    check(
      'Escape 取消连线选中（键盘可达）',
      !(await run("!!document.querySelector('.cv-link.is-selected')")),
      'links=' + disk().projects[0].links.length
    );
    await realClick(await linkMidpoint());
    await sleep(150);
    realKey('Delete');
    const afterDelete = await waitFor(async () => {
      const l = disk().projects[0].links;
      return Array.isArray(l) && l.length === 0;
    }, 4000);
    check('未先点节点：点连线按 Delete 即删除并落盘', !!afterDelete, JSON.stringify(disk().projects[0].links));
  }

  // 用例 B：焦点已在画布内（先点过节点）时同样能删——防止修复反向破坏
  await createLinkByDrag();
  await waitFor(async () => disk().projects[0].links.length === 1, 4000);

  const nodePt = await run(`(function(){
    var n = document.querySelector('.cv-node');
    var r = n.getBoundingClientRect();
    return { x: Math.round(r.left + 30), y: Math.round(r.top + 30) };
  })()`);
  await realClick(nodePt);
  await sleep(150);
  check('点击节点后焦点在画布内', (await activeEl()) === 'cv-host', 'activeElement=' + (await activeEl()));

  await realClick(await linkMidpoint());
  await sleep(150);
  realKey('Delete');
  const afterDelete2 = await waitFor(async () => {
    const l = disk().projects[0].links;
    return Array.isArray(l) && l.length === 0;
  }, 4000);
  check('焦点已在画布内时同样能删线', !!afterDelete2, JSON.stringify(disk().projects[0].links));

  // ---- 画布旧快照不冲掉别处新增的连线 ----
  // 画布落盘固定带 skipPanels:['mindmap']，落盘后面板不重绘，state.project 仍是旧快照。
  // 这里先让画布自己落一次盘，再绕过界面重绘往数据层塞一条连线，最后从画布拉新线：
  // 写回的 links 必须基于数据层最新项目（latestProject），不能拿旧快照整表覆盖。
  const ownDrag = await dragLinkFromTo(0, 1);
  const ownSaved = await waitFor(async () => {
    const l = disk().projects[0].links;
    return Array.isArray(l) && l.length === 1 ? l : null;
  }, 5000);
  check(
    '前置：画布自己落盘一条连线（此后画布 state.project 为旧快照）',
    !!ownSaved && ownSaved[0].from === 's1' && ownSaved[0].to === 's2',
    ownDrag ? ownDrag.from + '→' + ownDrag.to + ' links=' + JSON.stringify(disk().projects[0].links.length) : '未落盘'
  );
  await sleep(300);

  const extWrite = await run(`(function(){
    return window.Workbench.storage.update(function (d) {
      d.projects[0].links.push({ id: 'ext_link', from: 's2', to: 's3', label: '外部' });
    }, { skipPanels: ['mindmap'] });
  })()`);
  const extSaved = await waitFor(async () => {
    const l = disk().projects[0].links;
    return Array.isArray(l) && l.some((x) => x.id === 'ext_link');
  }, 5000);
  const linksDrawnAfterExt = await run("document.querySelectorAll('.cv-link:not(.is-draft)').length");
  check(
    '前置：绕过重绘写入 ext_link 后画布仍是旧画面（未重绘，快照未刷新）',
    !!extWrite && extWrite.ok === true && !!extSaved && linksDrawnAfterExt === 1,
    'ok=' + (extWrite && extWrite.ok) + ' 已落盘=' + !!extSaved + ' 画布连线数=' + linksDrawnAfterExt
  );

  const secondDrag = await dragLinkFromTo(2, 0);
  const mergedLinks = await waitFor(async () => {
    const l = disk().projects[0].links;
    if (!Array.isArray(l) || l.length !== 3) return null;
    const hasExt = l.some((x) => x.id === 'ext_link');
    const hasNew = l.some((x) => x.from === 's3' && x.to === 's1');
    return hasExt && hasNew ? l : null;
  }, 5000);
  const linksAtEnd = disk().projects[0].links || [];
  check(
    '画布再次拉线时不会用旧快照冲掉外部新增的连线',
    !!mergedLinks && linksAtEnd.length === 3 && linksAtEnd.some((x) => x.id === 'ext_link'),
    'links=' + JSON.stringify(linksAtEnd.map((x) => x.id + ':' + x.from + '→' + x.to))
  );

  // 空格平移：焦点进得来之后，按键必须真的到达画布的键盘处理器
  win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Space' });
  await sleep(120);
  const spaceCursor = await run("document.querySelector('.cv-host').style.cursor");
  win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Space' });
  await sleep(80);
  check('空格进入平移模式（键盘可达）', spaceCursor === 'grab', 'cursor=' + spaceCursor);

  // ---- 拖动第一个节点 ----
  const dragInfo = await run(`(function(){
    var n = document.querySelectorAll('.cv-node')[0];
    var r = n.getBoundingClientRect();
    var cx = r.left + r.width / 2, cy = r.top + 40;
    n.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, clientX: cx, clientY: cy, button: 0 }));
    document.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: cx + 140, clientY: cy + 90 }));
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: cx + 140, clientY: cy + 90 }));
    return { id: n.dataset.id, cx: cx, cy: cy };
  })()`);

  const moved = await waitFor(async () => {
    const s = disk().projects[0].stages.find((x) => x.id === dragInfo.id);
    return s && s.x > 48 ? s : null;
  }, 5000);
  check('拖动节点后坐标落盘', !!moved, moved ? 'x=' + moved.x + ' y=' + moved.y : '未变化');

  // ---- 一键整理 ----
  await run(`(function(){
    var btn = document.querySelector('button[data-act="arrange"]');
    btn.click();
  })()`);
  const arranged = await waitFor(async () => {
    const stages = disk().projects[0].stages;
    const ys = new Set(stages.map((s) => s.y));
    const sorted = stages.slice().sort((a, b) => a.x - b.x);
    let ok = ys.size === 1 && ys.has(48);
    for (let i = 1; i < sorted.length; i++) if (sorted[i].x < sorted[i - 1].x + sorted[i - 1].w) ok = false;
    return ok ? stages.map((s) => [s.x, s.y]) : null;
  }, 4000);
  check('一键整理后回到横排一行并落盘', !!arranged, arranged ? JSON.stringify(arranged) : '坐标未整齐');

  // ---- 新建阶段 ----
  await run("document.querySelector('button[data-act=\"add\"]').click()");
  const added = await waitFor(async () => {
    const st = disk().projects[0].stages;
    return st.length === 4 ? st[3] : null;
  }, 5000);
  check('新建阶段落在最右侧并落盘', !!added && added.x > 900, added ? 'x=' + added.x + ' y=' + added.y : '未新增');
  await run("(function(){ var b=document.querySelector('.wb-close'); if(b) b.click(); })()");

  // ---- 缩放不落盘 ----
  const savedBefore = disk().savedAt;
  const scaleInfo = await run(`(function(){
    var host = document.querySelector('.cv-host');
    var before = document.querySelector('.cv-world').style.transform;
    host.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: -120, ctrlKey: true, clientX: 400, clientY: 300 }));
    var after = document.querySelector('.cv-world').style.transform;
    return { before: before, after: after };
  })()`);
  await sleep(400);
  check('Ctrl+滚轮缩放生效', scaleInfo.before !== scaleInfo.after, scaleInfo.after);
  check('缩放不写盘', disk().savedAt === savedBefore, 'savedAt ' + savedBefore + ' → ' + disk().savedAt);

  // ---- 视图状态在数据刷新后保留 ----
  const keepView = await run(`(function(){
    var t0 = document.querySelector('.cv-world').style.transform;
    var s = window.Workbench.storage;
    return s.update(function(){ }, { source: 'smoke:noop' }).then(function(){
      var t1 = document.querySelector('.cv-world').style.transform;
      return { t0: t0, t1: t1, nodes: document.querySelectorAll('.cv-node').length };
    });
  })()`);
  check('数据刷新后缩放/平移不被重置', keepView && keepView.t0 === keepView.t1, keepView ? keepView.t0 + ' | ' + keepView.t1 : '');

  check('运行期间无渲染进程报错', errors.length === 0, errors.join(' | '));

  // ---- 上移 / 下移：顺序变化必须在画布上可见 ----
  // 画布坐标是绝对值，只改数组顺序界面不会动。这里断言「矩形集合不变、只是换了主人」。
  const beforeOrder = disk().projects[0].stages.map((s) => ({ id: s.id, x: s.x, y: s.y, w: s.w, h: s.h }));
  const targetStage = beforeOrder[2];
  const openedDialog = await run(`(function(){
    var nodes = document.querySelectorAll('.cv-node');
    for (var i = 0; i < nodes.length; i++) {
      if (nodes[i].dataset.id === ${JSON.stringify(targetStage.id)}) {
        nodes[i].dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true }));
        return true;
      }
    }
    return false;
  })()`);
  const footerBtns = await run("document.querySelectorAll('.wb-dialog-foot button').length");
  check('双击节点打开阶段对话框', openedDialog === true && footerBtns >= 5, '按钮数 ' + footerBtns);

  await run(`(function(){
    var btns = document.querySelectorAll('.wb-dialog-foot button');
    btns[1].click();  // 上移
    btns[4].click();  // 保存
  })()`);

  const movedStages = await waitFor(async () => {
    const st = disk().projects[0].stages;
    return st.findIndex((s) => s.id === targetStage.id) === 1 ? st : null;
  }, 5000);

  const rectKey = (s) => [s.x, s.y, s.w, s.h].join(',');
  const beforeRects = beforeOrder.map(rectKey).join('|');
  const afterRects = movedStages ? movedStages.map(rectKey).join('|') : '';
  const orderChanged =
    !!movedStages && movedStages.map((s) => s.id).join(',') !== beforeOrder.map((s) => s.id).join(',');
  check(
    '上移后阶段顺序变化，且坐标按新顺序重新分配',
    orderChanged && afterRects === beforeRects,
    'order=' + (movedStages ? movedStages.map((s) => s.id).join('>') : '未变化') + ' rects=' + afterRects
  );

  // ---- 面板尺寸变化后重新适配 ----
  const transformBefore = await run("document.querySelector('.cv-world').style.transform");
  win.setSize(1000, 760);
  const transformAfter = await waitFor(async () => {
    const t = await run("document.querySelector('.cv-world').style.transform");
    return t && t !== transformBefore ? t : null;
  }, 4000);
  const allInside = await run(`(function(){
    var host = document.querySelector('.cv-host').getBoundingClientRect();
    var ns = [].slice.call(document.querySelectorAll('.cv-node'));
    if (!ns.length) return false;
    return ns.every(function(n){
      var r = n.getBoundingClientRect();
      return r.left >= host.left - 1 && r.right <= host.right + 1 &&
             r.top >= host.top - 1 && r.bottom <= host.bottom + 1;
    });
  })()`);
  check(
    '窗口尺寸变化后画布重新适配（节点仍在可视区内）',
    !!transformAfter && allInside === true,
    (transformBefore || '?') + ' → ' + (transformAfter || '未变化') + ' | inside=' + allInside
  );
  win.setSize(1440, 900);
  await sleep(400);

  // ---- 保存失败：回滚 + alert 只弹一次 ----
  const failMode = await run(`(function(){
    window.__alertCount = 0;
    window.__origAlert = window.alert;
    window.alert = function(){ window.__alertCount++; };
    window.__origSave = null;
    window.__origUpdate = null;
    var fake = function(){ return Promise.resolve({ ok: false, error: 'test' }); };
    var host = window.wbHost;
    if (host && host.save) {
      var orig = host.save;
      try { host.save = fake; } catch (_) {}
      if (host.save === fake) window.__origSave = orig;
    }
    if (!window.__origSave) {
      // contextBridge 暴露的对象通常是只读的：退到数据层注入失败，
      // saveCanvas 拿到的结果与真实写盘失败完全一致
      var st = window.Workbench.storage;
      window.__origUpdate = st.update;
      st.update = function(){ return Promise.resolve({ ok: false, error: 'test' }); };
      return 'storage.update';
    }
    return 'wbHost.save';
  })()`);

  const persisted = disk().projects[0].stages.map((s) => ({ id: s.id, x: s.x, y: s.y }));
  const dragBy = (dx, dy) =>
    run(`(function(){
      var n = document.querySelectorAll('.cv-node')[0];
      var r = n.getBoundingClientRect();
      var cx = r.left + r.width / 2, cy = r.top + 40;
      n.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, clientX: cx, clientY: cy, button: 0 }));
      document.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: cx + ${dx}, clientY: cy + ${dy} }));
      document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: cx + ${dx}, clientY: cy + ${dy} }));
      return n.dataset.id;
    })()`);

  await dragBy(150, 100);
  const alertOnce = await waitFor(async () => {
    const n = await run('window.__alertCount');
    return n >= 1 ? n : null;
  }, 3000);
  await sleep(200);

  const domGeom = await run(`(function(){
    var out = {};
    [].forEach.call(document.querySelectorAll('.cv-node'), function(n){
      out[n.dataset.id] = [parseFloat(n.style.left), parseFloat(n.style.top)];
    });
    return out;
  })()`);
  const diskNow = disk().projects[0].stages;
  const diskUnchanged = persisted.every((s) => {
    const cur = diskNow.filter((x) => x.id === s.id)[0];
    return !!cur && cur.x === s.x && cur.y === s.y;
  });
  const domRolledBack = diskNow.every((s) => {
    const g = domGeom[s.id];
    return !!g && Math.abs(g[0] - s.x) < 1 && Math.abs(g[1] - s.y) < 1;
  });
  check(
    '保存失败：磁盘坐标不变，DOM 回滚到已落盘位置',
    diskUnchanged && domRolledBack,
    'via ' + failMode + ' diskSame=' + diskUnchanged + ' domBack=' + domRolledBack
  );
  check('保存失败：alert 只弹一次', alertOnce === 1, 'alert=' + alertOnce);

  await dragBy(-90, -60);
  await sleep(500);
  const alertCount2 = await run('window.__alertCount');
  check('连续失败不再重复弹窗（节流）', alertCount2 === 1, 'alert=' + alertCount2);

  await run(`(function(){
    if (window.__origSave) { window.wbHost.save = window.__origSave; window.__origSave = null; }
    if (window.__origUpdate) { window.Workbench.storage.update = window.__origUpdate; window.__origUpdate = null; }
    window.alert = window.__origAlert;
  })()`);

  const beforeRetry = disk().projects[0].stages.map((s) => s.x + ':' + s.y).join('|');
  await dragBy(-120, -70);
  const retryOk = await waitFor(async () => {
    return disk().projects[0].stages.map((s) => s.x + ':' + s.y).join('|') !== beforeRetry ? true : null;
  }, 5000);
  check('恢复后再次拖动可正常保存', !!retryOk, retryOk ? '已落盘' : '仍未保存');

  // ---- 重叠保存：失败只回滚本次改动的节点 ----
  // 时序：拖 A（第一笔保存挂起）→ 拖 B（真写盘，成功回报压后）→ 让 A 失败 → 再放行 B。
  // 按 state.project 全量还原会把 B 也拖回旧位置，而 B 的成功只换引用、不回写几何，
  // 画面就停在旧坐标而磁盘已是新坐标。
  const domGeomExpr = `(function(){
    var out = {};
    [].forEach.call(document.querySelectorAll('.cv-node'), function(n){
      out[n.dataset.id] = [parseFloat(n.style.left), parseFloat(n.style.top)];
    });
    return out;
  })()`;

  const overlapNodes = await run(`(function(){
    return [].map.call(document.querySelectorAll('.cv-node'), function(n){ return n.dataset.id; });
  })()`);
  const overlapRows = () => disk().projects[0].stages;

  const overlapInjected = await run(`(function(){
    window.__alertCount = 0;
    window.__origAlert = window.alert;
    window.alert = function(){ window.__alertCount++; };
    var st = window.Workbench.storage;
    window.__origUpdate = st.update;
    var seq = 0;
    window.__failFirst = null;
    window.__releaseSecond = null;
    st.update = function(){
      seq++;
      var args = arguments;
      if (seq === 1) {
        // 第一笔：挂起，稍后由脚本判它失败
        return new Promise(function(resolve){
          window.__failFirst = function(){
            window.__failFirst = null;
            resolve({ ok: false, error: 'test' });
          };
        });
      }
      // 第二笔：真写盘，但把成功回报压到 A 失败之后
      var real = window.__origUpdate.apply(st, args);
      return new Promise(function(resolve){
        window.__releaseSecond = function(){
          window.__releaseSecond = null;
          resolve(real);
        };
      });
    };
    return true;
  })()`);

  const dragNodeByIndex = (index, dx, dy) =>
    run(`(function(){
      var n = document.querySelectorAll('.cv-node')[${index}];
      var r = n.getBoundingClientRect();
      var cx = r.left + r.width / 2, cy = r.top + 40;
      n.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, clientX: cx, clientY: cy, button: 0 }));
      document.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: cx + ${dx}, clientY: cy + ${dy} }));
      document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: cx + ${dx}, clientY: cy + ${dy} }));
      return n.dataset.id;
    })()`);

  const overlapBefore = overlapRows().map((s) => ({ id: s.id, x: s.x, y: s.y }));

  await dragNodeByIndex(0, 120, 80); // A：保存挂起
  await dragNodeByIndex(1, 40, 100); // B：真写盘，成功回报压后

  const secondWritten = await waitFor(async () => {
    const before = overlapBefore.filter((s) => s.id === overlapNodes[1])[0];
    const now = overlapRows().filter((s) => s.id === overlapNodes[1])[0];
    return before && now && (before.x !== now.x || before.y !== now.y) ? now : null;
  }, 4000);
  check('前置：第二笔保存已写盘（第一笔仍在途）', !!secondWritten, secondWritten ? 'x=' + secondWritten.x + ' y=' + secondWritten.y : '未写盘');

  await run('window.__failFirst && window.__failFirst(); true'); // A 失败 → 只应回滚 A
  await sleep(300);
  const domAfterFail = await run(domGeomExpr);

  await run('window.__releaseSecond && window.__releaseSecond(); true'); // 放行 B 的成功
  await sleep(400);

  const overlapAfter = overlapRows();
  const domAfterOk = await run(domGeomExpr);
  const mismatched = overlapAfter.filter((s) => {
    const g = domAfterOk[s.id];
    return !g || Math.abs(g[0] - s.x) > 1 || Math.abs(g[1] - s.y) > 1;
  });
  const mismatch = mismatched.map((s) => s.id);
  const failedNodeKeptDrag = (function () {
    const g = domAfterFail[overlapNodes[0]];
    const before = overlapBefore.filter((s) => s.id === overlapNodes[0])[0];
    return !!g && !!before && Math.abs(g[0] - before.x) < 2 && Math.abs(g[1] - before.y) < 2;
  })();
  check(
    '重叠保存：失败只回滚本次改动的节点，画面与磁盘一致',
    overlapInjected === true && mismatch.length === 0,
    '不一致=' + (mismatch.join(',') || '无') + ' 失败节点已回滚=' + failedNodeKeptDrag +
      ' 明细=' + JSON.stringify(mismatched.map((s) => [s.id, s.x, s.y, (domAfterOk[s.id] || [])[0], (domAfterOk[s.id] || [])[1]]))
  );

  await run(`(function(){
    var st = window.Workbench.storage;
    if (window.__origUpdate) { st.update = window.__origUpdate; window.__origUpdate = null; }
    window.__failFirst = null;
    window.__releaseSecond = null;
    window.alert = window.__origAlert;
  })()`);

  // ---- 失败恢复后再拖同一节点：磁盘坐标与画面坐标一致（不停在旧位置） ----
  const sameBefore = overlapRows().filter((s) => s.id === overlapNodes[0])[0];
  await dragNodeByIndex(0, -90, -50);
  const sameSaved = await waitFor(async () => {
    const now = overlapRows().filter((s) => s.id === overlapNodes[0])[0];
    return now && sameBefore && (now.x !== sameBefore.x || now.y !== sameBefore.y) ? now : null;
  }, 5000);
  await sleep(300);
  const sameDom = await run(domGeomExpr);
  const sameGeom = sameDom[overlapNodes[0]];
  check(
    '失败恢复后再拖同一节点：磁盘与画面坐标一致',
    !!sameSaved && !!sameGeom && Math.abs(sameGeom[0] - sameSaved.x) < 1 && Math.abs(sameGeom[1] - sameSaved.y) < 1,
    sameSaved ? 'disk=' + sameSaved.x + ',' + sameSaved.y + ' dom=' + (sameGeom || []).join(',') : '未保存'
  );

  check('新增用例期间无渲染进程报错', errors.length === 0, errors.join(' | '));

  finish();
}).catch((e) => {
  check('冒烟脚本执行', false, e && e.stack);
  finish();
});

function finish() {
  console.log('\n===== 画布冒烟 =====');
  results.forEach((r) => console.log((r.ok ? '  ok  ' : '  FAIL ') + r.name + (r.detail ? '  [' + r.detail + ']' : '')));
  if (errors.length) console.log('renderer errors: ' + errors.join(' | '));
  console.log(failed ? failed + ' 项失败 / ' + results.length : '全部通过：' + results.length + ' 项');
  try {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  } catch (_) {}
  app.exit(failed ? 1 : 0);
}
