'use strict';

/**
 * 托盘悬浮球纯逻辑与主进程管理器检查（Node，无窗口、无系统托盘）
 * ---------------------------------------------------------------
 * 覆盖：球默认位置/夹取/展开 bounds、tray-prefs 读写、待办快照规范化、
 *       管理器 showBall/hideBall、sender 校验、展开/收起、快捷新增请求-响应、
 *       拖动超阈值才移动并记住位置、未超阈值视为单击、隐藏时清理挂起请求。
 * 运行：node scripts/tray-check.js
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const M = require('../lib/tray-model');
const { createTrayManager, BALL_SIZE, EXPANDED_W, PANEL_H } = require('../lib/tray-manager');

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
    '球在右上：面板向左展开、球槽贴右上，球屏幕位置不变',
    rightTop.dirH === 'left' && rightTop.dirV === 'top' && rightTop.width === EXPANDED_W && rightTop.height === PANEL_H &&
      rightTop.x === 1840 - (EXPANDED_W - BALL_SIZE) && rightTop.y === 100 &&
      rightTop.x + EXPANDED_W - BALL_SIZE === 1840 && rightTop.y === 100,
    JSON.stringify(rightTop)
  );

  const leftBottom = M.expandedLayout({ x: 100, y: 900 }, wa);
  check(
    '球在左下：面板向右展开、球槽贴左下，球屏幕位置不变',
    leftBottom.dirH === 'right' && leftBottom.dirV === 'bottom' && leftBottom.x === 100 &&
      leftBottom.y === 900 - (PANEL_H - BALL_SIZE) && leftBottom.y + PANEL_H - BALL_SIZE === 900,
    JSON.stringify(leftBottom)
  );

  const tiny = M.expandedLayout({ x: 0, y: 0 }, { x: 0, y: 0, width: 300, height: 260 });
  check(
    '超小工作区：展开 bounds 不出现负坐标/越界崩溃',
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
function makeFakeElectron(screenState) {
  const ipcOn = {};
  const ipcHandle = {};
  const created = { windows: [], trays: [], popupCalls: [] };
  const ipcMain = {
    on: (ch, fn) => {
      ipcOn[ch] = fn;
    },
    handle: (ch, fn) => {
      ipcHandle[ch] = fn;
    },
  };
  class FakeWC extends EventEmitter {
    constructor(win) {
      super();
      this.win = win;
      this.sent = [];
      this.destroyed = false;
    }
    send(ch, payload) {
      this.sent.push({ ch, payload });
    }
    isDestroyed() {
      return this.destroyed;
    }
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
      created.windows.push(this);
    }
    isDestroyed() {
      return this.destroyed;
    }
    loadFile() {
      this.emit('ready-to-show');
      this.webContents.emit('did-finish-load');
    }
    setBounds(b) {
      this.bounds = { x: b.x, y: b.y, width: b.width, height: b.height };
    }
    setAlwaysOnTop() {}
    showInactive() {
      this.visible = true;
    }
    advance() {}
    focus() {
      this.focused = true;
    }
    blur() {
      this.focused = false;
    }
    isFocused() {
      return this.focused;
    }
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
    setToolTip(v) {
      this.tooltip = v;
    }
    setContextMenu(m) {
      this.menu = m;
    }
    destroy() {
      this.destroyed = true;
    }
  }
  const Menu = {
    buildFromTemplate: (tpl) => {
      const arr = tpl.slice();
      arr.popup = function (opts) {
        created.popupCalls.push({ menu: arr, opts: opts });
      };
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
    getCursorScreenPoint: () => ({ x: screenState.cursor.x, y: screenState.cursor.y }),
  };
  return { ipcMain, ipcOn, ipcHandle, created, FakeWin, FakeTray, Menu, nativeImage, screen };
}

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
    iconPath: 'assets/emblem.png',
    preloadPath: 'src/tray/preload.js',
    htmlPath: 'src/tray/index.html',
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
    '显示悬浮球：透明置顶 64×64、skipTaskbar、无边框、默认在右侧中部',
    !!ball && ball.opts.transparent === true && ball.opts.alwaysOnTop === true && ball.opts.skipTaskbar === true && ball.opts.frame === false &&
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
  fake.ipcOn['tray:renderer-todos']({ sender: ballSender }, [{ id: 'hack', text: '非法来源', done: false }]);
  const ready0 = fake.ipcHandle['tray:ball-ready']({ sender: ballSender });
  check('非主窗口发来的待办快照被忽略', ready0.ok === true && ready0.todos.length === 0, JSON.stringify(ready0));

  fake.ipcOn['tray:renderer-todos']({ sender: mainSender }, [
    { id: 't1', text: '未完成一', done: false },
    { id: 't2', text: '已完成二', done: true },
  ]);
  check('主窗口快照转发到已就绪悬浮球', ballSender.sent.some((m) => m.ch === 'tray:todos' && m.payload.length === 2 && m.payload[0].text === '未完成一'));

  const exp = fake.ipcHandle['tray:ball-expand']({ sender: ballSender }, 'hover');
  check('悬停展开：bounds 扩为 332×300 且球锚点不变、方向来自左侧', exp.ok === true && exp.dirH === 'left' && exp.dirV === 'top' && ball.bounds.width === EXPANDED_W && ball.bounds.height === PANEL_H && ball.bounds.x === 1840 - (EXPANDED_W - BALL_SIZE) && ball.bounds.y === 508, JSON.stringify({ exp, bounds: ball.bounds }));
  const col = fake.ipcHandle['tray:ball-collapse']({ sender: ballSender });
  check('收起恢复 64×64 且回到原锚点', col.ok === true && ball.bounds.width === 64 && ball.bounds.height === 64 && ball.bounds.x === 1840 && ball.bounds.y === 508, JSON.stringify(ball.bounds));

  // 快捷新增请求 -> 主窗口响应
  const addPromise = fake.ipcHandle['tray:add-todo']({ sender: ballSender }, '  新待办  ');
  const reqMsg = mainSender.sent.filter((m) => m.ch === 'tray:add-request').pop();
  check('快捷新增：校验来源后转发主窗口渲染层，文本已 trim', !!reqMsg && reqMsg.payload.text === '新待办' && /^tr_/.test(reqMsg.payload.reqId), JSON.stringify(reqMsg && reqMsg.payload));
  fake.ipcOn['tray:add-response']({ sender: ballSender }, { reqId: reqMsg.payload.reqId, ok: true });
  fake.ipcOn['tray:add-response']({ sender: mainSender }, { reqId: reqMsg.payload.reqId + '_x', ok: false, error: '未知请求' });
  fake.ipcOn['tray:add-response']({ sender: mainSender }, { reqId: reqMsg.payload.reqId, ok: true });
  const addRes = await addPromise;
  check('非主窗口/未知 reqId 应答被忽略，主窗口正确应答返回成功', addRes.ok === true, JSON.stringify(addRes));

  const denied = await fake.ipcHandle['tray:add-todo']({ sender: mainWin.webContents }, '越权');
  check('非悬浮球来源调用新增被拒', denied.ok === false && denied.error === '无权限', JSON.stringify(denied));
  const blank = await fake.ipcHandle['tray:add-todo']({ sender: ballSender }, '   ');
  check('空白待办不转发、直接提示', blank.ok === false && blank.error === '请输入待办内容', JSON.stringify(blank));

  // 主窗口不在时立即失败
  mainAlive = false;
  const noMain = await fake.ipcHandle['tray:add-todo']({ sender: ballSender }, '离线');
  check('主窗口不可用（未就绪/关闭）时新增快速失败', noMain.ok === false && noMain.error.indexOf('主窗口') !== -1, JSON.stringify(noMain));
  mainAlive = true;

  // 拖动：未超阈值不移动
  screenState.cursor = { x: 1860, y: 540 };
  fake.ipcOn['tray:ball-drag-start']({ sender: ballSender });
  const endClick = fake.ipcHandle['tray:ball-drag-end']({ sender: ballSender });
  check('按下未拖动：判定为单击，不写位置偏好', endClick.ok === true && endClick.moved === false && !fs.existsSync(prefsPath), JSON.stringify(endClick));

  // 拖动：移动并记住位置
  screenState.cursor = { x: 1860, y: 540 };
  fake.ipcOn['tray:ball-drag-start']({ sender: ballSender });
  screenState.cursor = { x: 300, y: 260 };
  await new Promise((r) => setTimeout(r, 45));
  const endDrag = fake.ipcHandle['tray:ball-drag-end']({ sender: ballSender });
  const pref = M.loadPrefs(prefsPath);
  check(
    '按住拖动：窗口随光标移动，松手夹回工作区并写入 tray-prefs.json',
    endDrag.ok === true && endDrag.moved === true && ball.bounds.x === 300 - 20 && ball.bounds.y === 260 - 32 &&
      !!pref && pref.x === ball.bounds.x && pref.y === ball.bounds.y,
    JSON.stringify({ endDrag, bounds: ball.bounds, pref })
  );

  // 隐藏球 -> 清理并销毁
  mgr.hideBall();
  check('隐藏悬浮球：销毁窗口、释放球渲染进程', ball.isDestroyed() === true);
  mgr.dispose();
  check('dispose 销毁托盘实例', tray.destroyed === true);
  fs.rmSync(tmp, { recursive: true, force: true });
}

// ---------------- 5. 悬浮球悬停延时（源码约束） ----------------
{
  const ballSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'tray', 'ball.js'), 'utf8');
  const m = /HOVER_OPEN_DELAY\s*=\s*(\d+)/.exec(ballSrc);
  check('悬停展开有停留延时（≥250ms）', !!m && Number(m[1]) >= 250, m ? m[1] : 'missing');
  check('延时到期才调用 openHover', /hoverTimer\s*=\s*setTimeout\(function \(\) \{[\s\S]{0,240}?openHover\(\);[\s\S]{0,40}?\}, HOVER_OPEN_DELAY\);/.test(ballSrc));
  check('按下鼠标/离开/收起都会取消悬停定时器', /ball\.addEventListener\('pointerdown'[\s\S]{0,220}?clearHoverTimer\(\);/.test(ballSrc) && /root\.addEventListener\('pointerleave'[\s\S]{0,120}?clearHoverTimer\(\);/.test(ballSrc) && /function collapseLocal[\s\S]{0,80}?clearHoverTimer\(\);/.test(ballSrc));
}

// ---------------- 5.5 右键菜单 / 光标 / 失焦联动（源码约束） ----------------
{
  const srcOf = (rel) => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');
  const ballJs = srcOf('src/tray/ball.js');
  const trayPreload = srcOf('src/tray/preload.js');
  const trayCss = srcOf('src/tray/tray.css');
  const mainJs = srcOf('main.js');
  check('悬浮球右键事件与 preload 菜单通道已接线', /addEventListener\('contextmenu'/.test(ballJs) && /api\.showMenu\(\)/.test(ballJs) && /showMenu:.*tray:ball-menu/.test(trayPreload));
  check('悬浮球悬停不再变手形（仅拖动时抓取）', /\.tray-ball \{[^}]*cursor: default;/.test(trayCss) && /\.tray-ball:hover \{[^}]*cursor: default;/.test(trayCss) && !/\.tray-ball \{[^}]*cursor: grab;/.test(trayCss) && /\.tray-ball\.is-dragging \{[^}]*cursor: grabbing;/.test(trayCss) && /classList\.add\('is-dragging'\)/.test(ballJs));
  check('主窗口失焦/最小化显示悬浮球、聚焦收起，系统弹框期间不触发', /win\.on\('blur'/.test(mainJs) && /win\.on\('minimize'/.test(mainJs) && /win\.on\('focus'[\s\S]{0,120}?hideBall\(\)/.test(mainJs) && /wrapNativeDialogs\(\)/.test(mainJs) && /scheduleBallOnBlur/.test(mainJs));
}

(async function () {
  console.log('[1] 悬浮球几何与位置记忆');
  await managerFlow();
  console.log('\n通过 ' + (total - failed) + ' / ' + total + ' 项');
  process.exit(failed ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
