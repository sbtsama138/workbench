'use strict';

/**
 * 托盘悬浮球纯逻辑与主进程管理器检查（Node，无窗口、无系统托盘）
 * ---------------------------------------------------------------
 * 覆盖：球窗/独立面板窗几何、tray-prefs 读写、待办快照规范化、
 *       管理器两窗创建（球窗固定 64×64 不缩放、面板窗 260×300 贴靠）、sender 校验、
 *       悬停面板打开/球与面板 hover 协调收起、快捷新增请求-响应、
 *       拖动超阈值才移动并记住位置、未超阈值视为单击、隐藏时清理挂起请求并销毁两窗。
 * 运行：node scripts/tray-check.js
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const M = require('../lib/tray-model');
const { createTrayManager, BALL_SIZE, PANEL_W, PANEL_H, EXPANDED_W } = require('../lib/tray-manager');
const V = require('../lib/tray-visibility');

let failed = 0;
let total = 0;
function check(name, ok, detail) {
  total++;
  if (!ok) failed++;
  console.log((ok ? '  ok  ' : '  失败  ') + name + (ok || detail === undefined ? '' : '  · ' + detail));
}

// ---------------- 1. 几何 ----------------
{
  const wa = { x: 0, y: 0, width: 1920, height: 1080 };
  const def = M.defaultBallPos(wa);
  check('默认位置：屏幕右侧中部（x=1840，y=508，距右 16px）', def.x === 1840 && def.y === 508, JSON.stringify(def));

  const off = { x: -1920, y: 0, width: 1920, height: 1080 };
  const cl = M.clampBallPos({ x: -5000, y: 5000 }, off);
  check('多屏负坐标工作区：越界球夹回该屏范围', cl.x === -1920 && cl.y === 1016, JSON.stringify(cl));

  const rightTop = M.expandedLayout({ x: 1840, y: 100 }, wa);
  check(
    '球在右上：面板向左展开、dirH=left、球屏幕位置不变',
    rightTop.dirH === 'left' && rightTop.dirV === 'top' && rightTop.width === EXPANDED_W && rightTop.height === PANEL_H &&
      rightTop.x === 1840 - (EXPANDED_W - BALL_SIZE) && rightTop.y === 100,
    JSON.stringify(rightTop)
  );

  const leftBottom = M.expandedLayout({ x: 100, y: 900 }, wa);
  check(
    '球在左下：面板向右展开、dirH=right',
    leftBottom.dirH === 'right' && leftBottom.dirV === 'bottom' && leftBottom.x === 100 &&
      leftBottom.y === 900 - (PANEL_H - BALL_SIZE),
    JSON.stringify(leftBottom)
  );

  const results = [
    ['右上球 → 面板在球左侧、顶对齐', M.panelLayout({ x: 1840, y: 100 }, wa), { x: 1840 - (PANEL_W + M.PANEL_GAP), y: 100, dirH: 'left', dirV: 'top' }],
    ['左下球 → 面板在球右侧、底对齐', M.panelLayout({ x: 100, y: 900 }, wa), { x: 100 + BALL_SIZE + M.PANEL_GAP, y: 900 - (PANEL_H - BALL_SIZE), dirH: 'right', dirV: 'bottom' }],
    ['左上半球 → 面板在右、顶对齐', M.panelLayout({ x: 500, y: 100 }, wa), { x: 500 + BALL_SIZE + M.PANEL_GAP, y: 100, dirH: 'right', dirV: 'top' }],
  ];
  for (const [name, pl, exp] of results) {
    check(
      name + '（宽高固定 260×300）',
      pl.width === PANEL_W && pl.height === PANEL_H && pl.x === exp.x && pl.y === exp.y && pl.dirH === exp.dirH && pl.dirV === exp.dirV,
      JSON.stringify(pl)
    );
  }

  const tiny = M.expandedLayout({ x: 0, y: 0 }, { x: 0, y: 0, width: 300, height: 260 });
  check(
    '超小工作区：面板 bounds 不出现负坐标/越界崩溃',
    tiny.width === EXPANDED_W && tiny.height === PANEL_H && tiny.x >= 0 && tiny.y >= 0,
    JSON.stringify(tiny)
  );
}

// ---------------- 2. 偏好读写 ----------------
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-tray-check-'));
  const file = path.join(dir, 'nested', 'tray-prefs.json');
  const saved = M.savePrefs(file, { x: 321.4, y: 654.6 });
  const loaded = M.loadPrefs(file);
  check('tray-prefs 写入并读回（取整）', saved === true && !!loaded && loaded.x === 321 && loaded.y === 655, JSON.stringify(loaded));
  fs.writeFileSync(file, '{bad json', 'utf8');
  check('损坏偏好文件返回 null 不抛错', M.loadPrefs(file) === null);
  fs.rmSync(dir, { recursive: true, force: true });
}

// ---------------- 3. 待办快照规范化 ----------------
{
  const long = 'x'.repeat(230);
  const list = M.normalizeTodos([
    { id: 'a', text: '  第一项  ', done: false },
    { id: 'b', text: '', done: false },
    { text: long, done: 'yes' },
    null,
    { id: 3, text: '第三项', done: true },
  ]);
  check(
    '待办快照规范化：去空白、截断 200 字、done 仅严格 true、丢弃空项',
    list.length === 3 && list[0].text === '第一项' && list[0].done === false &&
      list[1].text.length === M.MAX_TODO_TEXT && list[1].done === false && list[2].id === '3' && list[2].done === true,
    JSON.stringify(list.map((t) => ({ id: t.id, len: t.text.length, done: t.done })))
  );
  check('sanitizeTodoText 空白归空串', M.sanitizeTodoText('   ') === '');
}

// ---------------- 4. 管理器假 Electron ----------------
function makeFakeElectron(screenState, extra) {
  const deferLoad = !!(extra && extra.deferLoad);
  const ipcOn = {};
  const ipcHandle = {};
  const created = { windows: [], trays: [], popupCalls: [] };
  const ipcMain = {
    on: (ch, fn) => { ipcOn[ch] = fn; },
    handle: (ch, fn) => { ipcHandle[ch] = fn; },
  };
  class FakeWC extends EventEmitter {
    constructor(win) {
      super();
      this.win = win;
      this.sent = [];
      this.destroyed = false;
    }
    send(ch, payload) { this.sent.push({ ch, payload }); }
    isDestroyed() { return this.destroyed; }
    focus() {}
  }
  class FakeWin extends EventEmitter {
    constructor(opts) {
      super();
      this.opts = opts;
      this.bounds = { x: opts.x, y: opts.y, width: opts.width, height: opts.height };
      this.webContents = new FakeWC(this);
      this.destroyed = false;
      this.visible = false;
      this.focused = false;
      this.showCalls = 0;
      this.hideCalls = 0;
      this.moveCalls = 0;
      created.windows.push(this);
    }
    isDestroyed() { return this.destroyed; }
    isVisible() { return this.visible; }
    loadFile() {
      if (deferLoad) return;
      this.emit('ready-to-show');
      this.webContents.emit('did-finish-load');
    }
    setBounds(b) { this.moveCalls++; this.bounds = { x: b.x, y: b.y, width: b.width, height: b.height }; }
    getBounds() { return Object.assign({}, this.bounds); }
    setAlwaysOnTop() {}
    showInactive() { this.showCalls++; this.visible = true; }
    hide() { this.hideCalls++; this.visible = false; }
    advance() {}
    focus() { this.focused = true; }
    blur() { this.focused = false; }
    isFocused() { return this.focused; }
    destroy() {
      if (this.destroyed) return;
      this.destroyed = true;
      this.webContents.destroyed = true;
      this.emit('closed');
    }
  }
  class FakeTray extends EventEmitter {
    constructor(icon) {
      super();
      this.icon = icon;
      this.menu = null;
      this.tooltip = '';
      created.trays.push(this);
    }
    setToolTip(v) { this.tooltip = v; }
    setContextMenu(m) { this.menu = m; }
    destroy() { this.destroyed = true; }
  }
  const Menu = {
    buildFromTemplate: (tpl) => {
      const arr = tpl.slice();
      arr.popup = function (opts) { created.popupCalls.push({ menu: arr, opts: opts }); };
      return arr;
    },
  };
  const nativeImage = {
    createFromPath: () => ({ isEmpty: () => false, resize: () => ({}) }),
    createEmpty: () => ({ isEmpty: () => true }),
  };
  const screen = {
    getPrimaryDisplay: () => ({ workArea: screenState.wa }),
    getDisplayMatching: () => ({ workArea: screenState.wa }),
    getAllDisplays: () => screenState.displays || [{ bounds: screenState.wa, workArea: screenState.wa }],
    getCursorScreenPoint: () => ({ x: screenState.cursor.x, y: screenState.cursor.y }),
  };
  return { ipcMain, ipcOn, ipcHandle, created, FakeWin, FakeTray, Menu, nativeImage, screen };
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function managerFlow() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-tray-mgr-'));
  const prefsPath = path.join(tmp, 'tray-prefs.json');
  const screenState = { wa: { x: 0, y: 0, width: 1920, height: 1080 }, cursor: { x: 0, y: 0 } };
  const fake = makeFakeElectron(screenState);
  const mainWin = new fake.FakeWin({ x: 0, y: 0, width: 1200, height: 800 });
  let showMainCalls = 0;
  let quitCalls = 0;
  let mainAlive = true;
  const mgr = createTrayManager({
    app: { quit() {} },
    BrowserWindow: fake.FakeWin,
    Tray: fake.FakeTray,
    Menu: fake.Menu,
    nativeImage: fake.nativeImage,
    ipcMain: fake.ipcMain,
    screen: fake.screen,
    iconPath: 'assets/app-icon.png',
    preloadPath: 'src/tray/preload.js',
    htmlPath: 'src/tray/index.html',
    panelHtmlPath: 'src/tray/panel.html',
    prefsPath,
    getMainWindow: () => (mainAlive ? mainWin : null),
    onShowMain: () => showMainCalls++,
    onQuit: () => quitCalls++,
  });
  mgr.registerIpc();
  mgr.createTray();

  const tray = fake.created.trays[0];
  check('托盘创建：tooltip 工作台，菜单含「打开工作台 / 退出」，点击调用打开回调', !!tray && tray.tooltip === '工作台' && tray.menu[0].label === '打开工作台' && tray.menu[2].label === '退出' && (tray.menu[2].click(), quitCalls === 1) && (tray.emit('click'), showMainCalls === 1));

  mgr.showBall();
  const ball = fake.created.windows[1];
  check(
    '显示悬浮球：透明置顶固定 64×64、skipTaskbar、无边框、默认在右侧中部',
    !!ball && fake.created.windows.length === 2 && ball.opts.transparent === true && ball.opts.alwaysOnTop === true && ball.opts.skipTaskbar === true && ball.opts.frame === false &&
      ball.bounds.width === 64 && ball.bounds.height === 64 && ball.bounds.x === 1840 && ball.bounds.y === 508,
    JSON.stringify(ball && { bounds: ball.bounds, opts: { t: ball.opts.transparent, f: ball.opts.frame } })
  );
  check('悬浮球窗口使用独立 preload 与上下文隔离', ball.opts.webPreferences.preload === 'src/tray/preload.js' && ball.opts.webPreferences.contextIsolation === true && ball.opts.webPreferences.nodeIntegration === false);

  const ballSender = ball.webContents;
  const mainSender = mainWin.webContents;

  // 悬浮球右键菜单：打开工作台 / 退出工作台
  const beforeMenuShow = showMainCalls;
  const beforeMenuQuit = quitCalls;
  fake.ipcOn['tray:ball-menu']({ sender: mainSender });
  check('悬浮球右键菜单忽略非悬浮球来源', fake.created.popupCalls.length === 0);
  fake.ipcOn['tray:ball-menu']({ sender: ballSender });
  const ballMenu = fake.created.popupCalls[fake.created.popupCalls.length - 1];
  check('悬浮球右键菜单：弹出两个选项并绑定到悬浮球窗口',
    !!ballMenu && ballMenu.opts && ballMenu.opts.window === ball && ballMenu.menu[0].label === '打开工作台' && ballMenu.menu[2].label === '退出工作台',
    JSON.stringify(ballMenu && ballMenu.menu.map((x) => x.label)));
  if (ballMenu) {
    ballMenu.menu[0].click();
    ballMenu.menu[2].click();
  }
  check('悬浮球右键菜单：打开工作台/退出工作台复用主进程回调', showMainCalls === beforeMenuShow + 1 && quitCalls === beforeMenuQuit + 1, JSON.stringify({ showMainCalls, quitCalls }));

  // 快照来源校验与推送
  fake.ipcOn['tray:renderer-todos']({ sender: ballSender }, [{ id: 'hack', text: '非法来源', done: false }]);
  const ready0 = fake.ipcHandle['tray:ball-ready']({ sender: ballSender });
  check('非主窗口发来的待办快照被忽略，球窗就绪返回空快照', ready0.ok === true && ready0.todos.length === 0 && ready0.open === false && ready0.mode === '', JSON.stringify(ready0));

  fake.ipcOn['tray:renderer-todos']({ sender: mainSender }, [
    { id: 't1', text: '未完成一', done: false },
    { id: 't2', text: '已完成二', done: true },
  ]);
  check('主窗口快照转发到已就绪球窗', ballSender.sent.some((m) => m.ch === 'tray:todos' && m.payload.length === 2 && m.payload[0].text === '未完成一'));

  // 悬停展开：球窗不缩放，另建独立面板窗（先在屏幕外完成首次显示，避免系统淡入被看到）
  const isOnScreen = (w) => !!w && w.bounds.x >= 0 && w.bounds.x + w.bounds.width <= screenState.wa.width;
  const exp = fake.ipcHandle['tray:ball-expand']({ sender: ballSender }, 'hover');
  const panel = fake.created.windows[2];
  check(
    '悬停展开：球窗保持 64×64，另建 260×300 面板窗并先在屏幕外显示',
    exp.ok === true && exp.dirH === 'left' && exp.dirV === 'top' && exp.mode === 'hover' &&
      ball.bounds.width === 64 && ball.bounds.height === 64 && ball.bounds.x === 1840 && ball.bounds.y === 508 &&
      !!panel && panel.opts.transparent === true && panel.opts.alwaysOnTop === true && panel.opts.skipTaskbar === true &&
      panel.bounds.width === PANEL_W && panel.bounds.height === PANEL_H &&
      panel.bounds.x < 0 && !isOnScreen(panel) && panel.visible === true && panel.showCalls === 1,
    JSON.stringify({ exp, ball: ball.bounds, panel: panel && { bounds: panel.bounds, visible: panel.visible, showCalls: panel.showCalls } })
  );
  check('面板窗使用独立页面与 preload', panel.opts.webPreferences.preload === 'src/tray/preload.js' && panel.opts.webPreferences.contextIsolation === true && panel.opts.webPreferences.nodeIntegration === false);
  const panelSender = panel.webContents;
  check('打开面板后通知球窗当前状态', ballSender.sent.some((m) => m.ch === 'tray:ball-state' && m.payload.open === true && m.payload.mode === 'hover'));

  const badPr = fake.ipcHandle['tray:panel-ready']({ sender: ballSender });
  check('非面板来源的就绪调用被拒', badPr.ok === false);
  const pr = fake.ipcHandle['tray:panel-ready']({ sender: panelSender });
  check('面板就绪返回当前待办快照与模式', pr.ok === true && pr.todos.length === 2 && pr.mode === 'hover', JSON.stringify(pr));
  check('面板就绪但渲染层尚未回传内容就绪时仍在屏幕外', !isOnScreen(panel) && panel.bounds.x < 0 && panel.showCalls === 1, JSON.stringify({ bounds: panel.bounds, showCalls: panel.showCalls }));
  fake.ipcOn['tray:panel-shown']({ sender: ballSender });
  check('非面板来源的内容就绪信号被忽略', !isOnScreen(panel) && panel.showCalls === 1);
  fake.ipcOn['tray:panel-shown']({ sender: panelSender });
  await wait(280);
  check('面板就绪且内容就绪并等离屏显示动画结束后才移入球旁（只 showInactive 一次）', isOnScreen(panel) && panel.bounds.x === 1840 - (PANEL_W + M.PANEL_GAP) && panel.bounds.y === 508 && panel.showCalls === 1 && panel.hideCalls === 0, JSON.stringify({ bounds: panel.bounds, showCalls: panel.showCalls, hideCalls: panel.hideCalls }));
  fake.ipcOn['tray:renderer-todos']({ sender: mainSender }, [{ id: 't3', text: '面板新增', done: false }]);
  check('主窗口快照转发到已就绪面板窗', panelSender.sent.some((m) => m.ch === 'tray:todos' && m.payload.length === 1 && m.payload[0].text === '面板新增'));

  // 球/面板 hover 协调收起
  fake.ipcOn['tray:ball-hover']({ sender: ballSender }, false);
  await wait(170);
  check('球与面板都离开 hover 后面板延时收起（移回屏幕外，不隐藏窗口），球窗保留', !isOnScreen(panel) && panel.bounds.x < 0 && panel.hideCalls === 0 && mgr.isExpanded() === '' && ball.isDestroyed() === false, JSON.stringify({ bounds: panel.bounds, hideCalls: panel.hideCalls }));

  fake.ipcHandle['tray:ball-expand']({ sender: ballSender }, 'hover');
  check('再次悬停复用同一面板窗，只移动入屏不再 showInactive（不触发系统淡入）', fake.created.windows.length === 3 && isOnScreen(panel) && panel.bounds.x === 1840 - (PANEL_W + M.PANEL_GAP) && panel.showCalls === 1 && panel.hideCalls === 0 && mgr.isExpanded() === 'hover', JSON.stringify({ bounds: panel.bounds, showCalls: panel.showCalls }));
  fake.ipcOn['tray:panel-hover']({ sender: panelSender }, true);
  fake.ipcOn['tray:ball-hover']({ sender: ballSender }, false);
  await wait(170);
  check('指针在面板上时球离开 hover 不收起面板', isOnScreen(panel) && mgr.isExpanded() === 'hover');
  fake.ipcOn['tray:panel-hover']({ sender: panelSender }, false);
  await wait(170);
  check('指针离开面板后延时收起面板', !isOnScreen(panel) && panel.bounds.x < 0 && mgr.isExpanded() === '');

  fake.ipcHandle['tray:ball-expand']({ sender: ballSender }, 'add');
  check('add 模式：面板显示且球窗尺寸不变', isOnScreen(panel) && mgr.isExpanded() === 'add' && ball.bounds.width === 64 && ball.bounds.height === 64);
  const col = fake.ipcHandle['tray:ball-collapse']({ sender: panelSender });
  check('面板 Esc/失焦收起走面板来源：面板移回屏幕外且球窗保留', col.ok === true && !isOnScreen(panel) && panel.bounds.x < 0 && panel.hideCalls === 0 && mgr.isExpanded() === '' && ball.isDestroyed() === false);
  check('主窗口来源的面板收起调用被拒', fake.ipcHandle['tray:ball-collapse']({ sender: mainSender }).ok === false);
  check('非球窗来源的展开调用被拒', fake.ipcHandle['tray:ball-expand']({ sender: panelSender }, 'hover').ok === false);

  // 快捷新增请求 -> 主窗口响应
  const addPromise = fake.ipcHandle['tray:add-todo']({ sender: panelSender }, '  新待办  ');
  const reqMsg = mainSender.sent.filter((m) => m.ch === 'tray:add-request').pop();
  check('快捷新增：校验来源后转发主窗口渲染层，文本已 trim', !!reqMsg && reqMsg.payload.text === '新待办' && /^tr_/.test(reqMsg.payload.reqId), JSON.stringify(reqMsg && reqMsg.payload));
  fake.ipcOn['tray:add-response']({ sender: panelSender }, { reqId: reqMsg.payload.reqId, ok: true });
  fake.ipcOn['tray:add-response']({ sender: mainSender }, { reqId: reqMsg.payload.reqId + '_x', ok: false, error: '未知请求' });
  fake.ipcOn['tray:add-response']({ sender: mainSender }, { reqId: reqMsg.payload.reqId, ok: true });
  const addRes = await addPromise;
  check('非主窗口/未知 reqId 应答被忽略，主窗口正确应答返回成功', addRes.ok === true, JSON.stringify(addRes));

  const denied = await fake.ipcHandle['tray:add-todo']({ sender: mainWin.webContents }, '越权');
  check('非悬浮球/面板来源调用新增被拒', denied.ok === false && denied.error === '无权限', JSON.stringify(denied));
  const blank = await fake.ipcHandle['tray:add-todo']({ sender: panelSender }, '   ');
  check('空白待办不转发、直接提示', blank.ok === false && blank.error === '请输入待办内容', JSON.stringify(blank));

  mainAlive = false;
  const noMain = await fake.ipcHandle['tray:add-todo']({ sender: panelSender }, '离线');
  check('主窗口不可用（未就绪/关闭）时新增快速失败', noMain.ok === false && noMain.error.indexOf('主窗口') !== -1, JSON.stringify(noMain));
  mainAlive = true;

  // 拖动：未超阈值不移动；拖动时先收起面板
  fake.ipcHandle['tray:ball-expand']({ sender: ballSender }, 'hover');
  screenState.cursor = { x: 1860, y: 540 };
  fake.ipcOn['tray:ball-drag-start']({ sender: ballSender });
  check('按下拖动先收起已展开的面板（移回屏幕外）', !isOnScreen(panel) && panel.bounds.x < 0 && panel.hideCalls === 0 && mgr.isExpanded() === '');
  const endClick = fake.ipcHandle['tray:ball-drag-end']({ sender: ballSender });
  check('按下未拖动：判定为单击，不写位置偏好', endClick.ok === true && endClick.moved === false && !fs.existsSync(prefsPath), JSON.stringify(endClick));

  // 拖动：移动并记住位置
  screenState.cursor = { x: 1860, y: 540 };
  fake.ipcOn['tray:ball-drag-start']({ sender: ballSender });
  screenState.cursor = { x: 300, y: 260 };
  await wait(45);
  const endDrag = fake.ipcHandle['tray:ball-drag-end']({ sender: ballSender });
  const pref = M.loadPrefs(prefsPath);
  check(
    '按住拖动：球窗随光标移动，松手夹回工作区并写入 tray-prefs.json',
    endDrag.ok === true && endDrag.moved === true && ball.bounds.x === 300 - 20 && ball.bounds.y === 260 - 32 && ball.bounds.width === 64 &&
      !!pref && pref.x === ball.bounds.x && pref.y === ball.bounds.y,
    JSON.stringify({ endDrag, bounds: ball.bounds, pref })
  );

  // 隐藏球 -> 两窗销毁并清理挂起请求
  const pendingAdd = fake.ipcHandle['tray:add-todo']({ sender: panelSender }, '挂起待办');
  mgr.hideBall();
  const pendingRes = await pendingAdd;
  check('隐藏悬浮球：挂起的新增请求被拒绝并清理', pendingRes.ok === false && pendingRes.error === '悬浮球已关闭', JSON.stringify(pendingRes));
  check('隐藏悬浮球：球窗与面板窗一起销毁、释放渲染进程', ball.isDestroyed() === true && panel.isDestroyed() === true);
  mgr.dispose();
  check('dispose 销毁托盘实例', tray.destroyed === true);
  fs.rmSync(tmp, { recursive: true, force: true });
}

// ---------------- 4.5 面板首帧显示时机（悬停弹出闪烁复现） ----------------
async function panelRevealFlow() {
  const screenState = { wa: { x: 0, y: 0, width: 1920, height: 1080 }, cursor: { x: 0, y: 0 } };
  const isOnScreen = (w) => !!w && w.bounds.x >= 0 && w.bounds.x + w.bounds.width <= screenState.wa.width;
  function makeManager(tag, autoExpand) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-tray-reveal-' + tag + '-'));
    const fake = makeFakeElectron(screenState, { deferLoad: true });
    const mainWin = new fake.FakeWin({ x: 0, y: 0, width: 1200, height: 800 });
    const mgr = createTrayManager({
      app: { quit() {} }, BrowserWindow: fake.FakeWin, Tray: fake.FakeTray, Menu: fake.Menu,
      nativeImage: fake.nativeImage, ipcMain: fake.ipcMain, screen: fake.screen,
      iconPath: 'assets/app-icon.png', preloadPath: 'src/tray/preload.js',
      htmlPath: 'src/tray/index.html', panelHtmlPath: 'src/tray/panel.html',
      prefsPath: path.join(tmp, 'tray-prefs.json'),
      getMainWindow: () => mainWin,
    });
    mgr.registerIpc();
    mgr.createTray();
    mgr.showBall();
    const ball = fake.created.windows[1];
    if (autoExpand !== false) fake.ipcHandle['tray:ball-expand']({ sender: ball.webContents }, 'hover');
    const panel = fake.created.windows[2] || null;
    return { tmp, fake, mgr, ball, panel, ballSender: ball.webContents, panelSender: panel ? panel.webContents : null };
  }

  // 场景 A：渲染层先就绪并回传内容就绪，首帧绘制（ready-to-show）后才移入屏幕
  {
    const t = makeManager('a');
    check('真实加载时序：面板窗创建后停在屏幕外，不提前移入屏幕', !!t.panel && !isOnScreen(t.panel) && t.panel.bounds.x < 0 && t.panel.showCalls === 0, JSON.stringify({ bounds: t.panel && t.panel.bounds, showCalls: t.panel && t.panel.showCalls }));
    const pr = t.fake.ipcHandle['tray:panel-ready']({ sender: t.panelSender });
    check('真实加载时序：面板就绪先在屏幕外完成显示（淡入发生在屏幕外）', pr.ok === true && t.panel.bounds.x < 0 && !isOnScreen(t.panel) && t.panel.visible === true && t.panel.showCalls === 1, JSON.stringify({ pr, bounds: t.panel.bounds, showCalls: t.panel.showCalls }));
    t.fake.ipcOn['tray:panel-shown']({ sender: t.panelSender });
    check('真实加载时序：内容就绪但首帧未绘制时仍停在屏幕外', !isOnScreen(t.panel) && t.panel.bounds.x < 0 && t.panel.showCalls === 1, JSON.stringify({ bounds: t.panel.bounds, showCalls: t.panel.showCalls }));
    t.panel.emit('ready-to-show');
    await wait(280);
    check('真实加载时序：首帧绘制且离屏显示稳定后移入球旁，全程只 showInactive 一次', isOnScreen(t.panel) && t.panel.bounds.x === 1840 - (PANEL_W + M.PANEL_GAP) && t.panel.showCalls === 1 && t.panel.hideCalls === 0, JSON.stringify({ bounds: t.panel.bounds, showCalls: t.panel.showCalls, hideCalls: t.panel.hideCalls }));
    t.fake.ipcOn['tray:ball-hover']({ sender: t.ballSender }, false);
    await wait(180);
    check('真实加载时序：收起只移回屏幕外，不 hide 窗口', !isOnScreen(t.panel) && t.panel.bounds.x < 0 && t.panel.hideCalls === 0 && t.mgr.isExpanded() === '', JSON.stringify({ bounds: t.panel.bounds, hideCalls: t.panel.hideCalls }));
    t.fake.ipcHandle['tray:ball-expand']({ sender: t.ballSender }, 'hover');
    check('真实加载时序：再次悬停只移动回球旁，不再次 showInactive（无系统淡入闪烁）', isOnScreen(t.panel) && t.panel.showCalls === 1 && t.panel.hideCalls === 0 && t.mgr.isExpanded() === 'hover', JSON.stringify({ bounds: t.panel.bounds, showCalls: t.panel.showCalls }));
    t.mgr.dispose();
    fs.rmSync(t.tmp, { recursive: true, force: true });
  }

  // 场景 B：首帧先绘制，渲染层后回传内容就绪 → 齐备且离屏稳定后才移入屏幕
  {
    const t = makeManager('b');
    t.panel.emit('ready-to-show');
    check('先绘制后应用内容：首帧绘制后在屏幕外完成显示，仍不移入屏幕', t.panel.bounds.x < 0 && !isOnScreen(t.panel) && t.panel.showCalls === 1);
    t.fake.ipcHandle['tray:panel-ready']({ sender: t.panelSender });
    check('先绘制后应用内容：面板就绪时仍停在屏幕外', !isOnScreen(t.panel) && t.panel.bounds.x < 0 && t.panel.showCalls === 1);
    t.fake.ipcOn['tray:panel-shown']({ sender: t.panelSender });
    await wait(280);
    check('先绘制后应用内容：内容就绪且离屏稳定后移入球旁', isOnScreen(t.panel) && t.panel.showCalls === 1 && t.panel.hideCalls === 0, JSON.stringify({ bounds: t.panel.bounds, showCalls: t.panel.showCalls }));
    t.mgr.dispose();
    fs.rmSync(t.tmp, { recursive: true, force: true });
  }

  // 场景 C：悬停信号提前创建面板（停留 350ms 期间就在屏幕外加载，展开时几乎立刻可见）
  {
    const t = makeManager('c', false);
    const before = t.fake.created.windows.length;
    t.fake.ipcOn['tray:ball-hover']({ sender: t.ballSender }, true);
    const panel = t.fake.created.windows[2];
    check('悬停信号提前在屏幕外创建面板窗', t.fake.created.windows.length === before + 1 && !!panel && panel.bounds.x < 0 && !isOnScreen(panel));
    t.fake.ipcHandle['tray:ball-expand']({ sender: t.ballSender }, 'hover');
    check('正式展开复用提前创建的面板窗（不重复创建）', t.fake.created.windows.length === before + 1 && t.fake.created.windows[2] === panel);
    t.fake.ipcHandle['tray:panel-ready']({ sender: panel.webContents });
    t.fake.ipcOn['tray:panel-shown']({ sender: panel.webContents });
    panel.emit('ready-to-show');
    await wait(280);
    check('提前创建的面板齐备后移入球旁', isOnScreen(panel) && panel.showCalls === 1 && panel.bounds.x === 1840 - (PANEL_W + M.PANEL_GAP));
    t.mgr.dispose();
    fs.rmSync(t.tmp, { recursive: true, force: true });
  }
}

// ---------------- 5. 悬浮球悬停延时与球窗交互（源码约束） ----------------
{
  const ballSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'tray', 'ball.js'), 'utf8');
  const m = /HOVER_OPEN_DELAY\s*=\s*(\d+)/.exec(ballSrc);
  check('悬停展开有停留延时（≥250ms）', !!m && Number(m[1]) >= 250, m ? m[1] : 'missing');
  check('延时到期才调用 openHover', /hoverTimer\s*=\s*setTimeout\(function \(\) \{[\s\S]{0,240}?openHover\(\);[\s\S]{0,40}?\}, HOVER_OPEN_DELAY\);/.test(ballSrc));
  check('按下鼠标/离开球窗都会取消悬停定时器', /ball\.addEventListener\('pointerdown'[\s\S]{0,220}?clearHoverTimer\(\);/.test(ballSrc) && /root\.addEventListener\('pointerleave'[\s\S]{0,120}?clearHoverTimer\(\);/.test(ballSrc) && /ball\.addEventListener\('pointerleave'[\s\S]{0,120}?clearHoverTimer\(\);/.test(ballSrc));
  const panelSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'tray', 'panel.js'), 'utf8');
  check('面板接入就绪/模式/悬停/快捷新增与 Esc 收起', /panelReady\(\)/.test(panelSrc) && /onPanelMode/.test(panelSrc) && /panelHover\(true\)/.test(panelSrc) && /panelHover\(false\)/.test(panelSrc) && /api\.addTodo\(/.test(panelSrc) && /key === 'Escape'/.test(panelSrc));
}

// ---------------- 5.5 右键菜单 / 光标 / 失焦联动（源码约束） ----------------
{
  const srcOf = (rel) => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');
  const ballJs = srcOf('src/tray/ball.js');
  const trayPreload = srcOf('src/tray/preload.js');
  const trayCss = srcOf('src/tray/tray.css');
  const mainJs = srcOf('main.js');
  const mgrJs = srcOf('lib/tray-manager.js');
  check('悬浮球右键事件与 preload 菜单通道已接线', /addEventListener\('contextmenu'/.test(ballJs) && /api\.showMenu\(\)/.test(ballJs) && /showMenu:.*tray:ball-menu/.test(trayPreload));
  check('悬浮球悬停不再变手形（仅拖动时抓取）', /\.tray-ball \{[^}]*cursor: default;/.test(trayCss) && /\.tray-ball:hover \{[^}]*cursor: default;/.test(trayCss) && !/\.tray-ball \{[^}]*cursor: grab;/.test(trayCss) && /\.tray-ball\.is-dragging \{[^}]*cursor: grabbing;/.test(trayCss) && /classList\.add\('is-dragging'\)/.test(ballJs));
  check(
    '主窗口失焦/最小化显示悬浮球、聚焦收起，系统弹框期间不触发（显隐判定走 tray-visibility）',
    /function hideBallIfMainShown[\s\S]{0,260}?shouldHideBall\(\{ visible: win\.isVisible\(\), minimized: win\.isMinimized\(\) \}\)[\s\S]{0,120}?hideBall\(\)/.test(mainJs) &&
      /win\.on\('focus'[\s\S]{0,80}?hideBallIfMainShown\(win\)/.test(mainJs) && /win\.on\('show'[\s\S]{0,80}?hideBallIfMainShown\(win\)/.test(mainJs) &&
      /win\.on\('blur'/.test(mainJs) && /win\.on\('minimize'/.test(mainJs) && /wrapNativeDialogs\(\)/.test(mainJs) &&
      /shouldShowBall\(\{ visible: mainWindow\.isVisible\(\), minimized: mainWindow\.isMinimized\(\), focused: mainWindow\.isFocused\(\) \}\)/.test(mainJs) && /trayMgr\.showBall\(\)/.test(mainJs) && /win\.on\('restore', \(\) => hideBallIfMainShown\(win\)\)/.test(mainJs) && /if \(mainWindow && !mainWindow\.isDestroyed\(\)\) scheduleBallOnBlur\(\)/.test(mainJs)
  );
  // 2026-12-30 回归：Electron 实测最小化后 isVisible()=false、isMinimized()=true、isFocused() 仍为 true（只发 minimize 不发 blur）
  check(
    '最小化后显示悬浮球（不受 isVisible=false / focused 仍为 true 的上报影响）',
    V.shouldShowBall({ visible: false, minimized: true, focused: true }) === true &&
      V.shouldShowBall({ visible: false, minimized: true, focused: false }) === true &&
      V.shouldShowBall({ visible: true, minimized: true, focused: true }) === true
  );
  check(
    '失焦未最小化显示悬浮球；仍聚焦或已隐藏（关闭到托盘）不走失焦路径',
    V.shouldShowBall({ visible: true, minimized: false, focused: false }) === true &&
      V.shouldShowBall({ visible: true, minimized: false, focused: true }) === false &&
      V.shouldShowBall({ visible: false, minimized: false, focused: false }) === false &&
      V.shouldShowBall({ destroyed: true, visible: true, minimized: false, focused: false }) === false
  );
  check(
    '收起判定：仅真正可见且未最小化才收起；隐藏/最小化态迟到的 focus/show 不误销毁悬浮球',
    V.shouldHideBall({ visible: true, minimized: false }) === true &&
      V.shouldHideBall({ visible: false, minimized: true }) === false &&
      V.shouldHideBall({ visible: false, minimized: false }) === false &&
      V.shouldHideBall({ visible: true, minimized: true }) === false &&
      V.shouldHideBall({ destroyed: true, visible: true, minimized: false }) === false
  );
  check('两窗分离：球窗不再缩放、面板按 panelLayout 定位、主进程接线 panel.html', /panelLayout\(pos/.test(mgrJs) && /makeTrayWindow\(PANEL_W, PANEL_H/.test(mgrJs) && !/width: EXPANDED_W/.test(mgrJs) && /panelHtmlPath/.test(mainJs) && /makeTrayWindow\(BALL_SIZE, BALL_SIZE/.test(mgrJs));
  check('两窗 IPC 覆盖球/面板 hover、就绪与状态推送', /tray:ball-hover/.test(mgrJs) && /tray:panel-hover/.test(mgrJs) && /tray:panel-ready/.test(mgrJs) && /tray:ball-state/.test(mgrJs) && /tray:panel-mode/.test(mgrJs) && /panelReady:/.test(trayPreload) && /onPanelMode:/.test(trayPreload));
  check(
    '面板显示握手：渲染层应用初始状态后回传 panelShown，主进程等首帧绘制与内容就绪齐备才显示',
    /panelShown:\s*\(\)\s*=>\s*ipcRenderer\.send\('tray:panel-shown'\)/.test(trayPreload) &&
      /api\.panelShown\(\)/.test(srcOf('src/tray/panel.js')) &&
      /ipcMain\.on\('tray:panel-shown'/.test(mgrJs) && /showPanelIfReady\(\)/.test(mgrJs)
  );
  check(
    '防悬停闪烁：面板在离屏位置预显示、悬停只移入屏幕，收起不 hide；悬浮球去掉原生 title 提示',
    /offscreenPanelPos\(/.test(mgrJs) && /stagePanel\(/.test(mgrJs) && /movePanelOnScreen\(/.test(mgrJs) && /movePanelOffScreen\(/.test(mgrJs) &&
      !/panelWin\.hide\(\)/.test(mgrJs) &&
      !/id="ball"[^>]*\btitle=/.test(srcOf('src/tray/index.html')) && /id="ball"[^>]*aria-label=/.test(srcOf('src/tray/index.html'))
  );

  // E2 图标方案落地：主图标/悬浮球资源接线、球体外观去蓝底、打包排除设计存档
  const hasFile = (rel) => fs.existsSync(path.join(__dirname, '..', rel));
  check(
    '图标资源接线：侧栏徽标 app-icon / 悬浮球 tray-orb / 托盘 iconPath，旧 emblem 已移除',
    /class="brand-emblem" src="\.\.\/assets\/app-icon\.png"/.test(srcOf('src/index.html')) &&
      /class="tray-ball-ico" src="\.\.\/\.\.\/assets\/tray-orb\.png"/.test(srcOf('src/tray/index.html')) &&
      /iconPath:\s*path\.join\(__dirname, 'assets', 'app-icon\.png'\)/.test(mainJs) &&
      hasFile('assets/app-icon.png') && hasFile('assets/tray-orb.png') && !hasFile('assets/emblem.png'),
    JSON.stringify({ appIcon: hasFile('assets/app-icon.png'), trayOrb: hasFile('assets/tray-orb.png'), oldEmblem: hasFile('assets/emblem.png') })
  );
  const ballRule = (/\.tray-ball \{([^}]*)\}/.exec(trayCss) || [])[1] || '';
  const ballIcoRule = (/\.tray-ball-ico \{([^}]*)\}/.exec(trayCss) || [])[1] || '';
  check(
    '悬浮球换米白圆底 E2：球体透明底无蓝渐变/白边、52px 填满，pack 排除 icon-options 存档',
    !/radial-gradient/.test(trayCss) && !/#2563eb|#1d4ed8|#60a5fa/.test(ballRule) && !/border:\s*2px/.test(ballRule) &&
      /background:\s*transparent/.test(ballRule) && /drop-shadow\(/.test(ballRule) && /\.tray-ball:hover \{[^}]*drop-shadow\(/.test(trayCss) &&
      /width:\s*52px/.test(ballIcoRule) && /height:\s*52px/.test(ballIcoRule) &&
      /const IGNORE = \/[^\n]*icon-options[^\n]*\/;/.test(srcOf('scripts/pack.js')),
    JSON.stringify({ ballRule: ballRule.replace(/\s+/g, ' ').trim().slice(0, 140) })
  );
}

(async function () {
  console.log('[1] 悬浮球几何与位置记忆');
  await managerFlow();
  console.log('\n[2] 面板首帧显示时机');
  await panelRevealFlow();
  console.log('\n通过 ' + (total - failed) + ' / ' + total + ' 项');
  process.exit(failed ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
