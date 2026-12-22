'use strict';

/**
 * 主进程 · 托盘驻留与桌面悬浮球管理
 * ---------------------------------------------------------------
 * 职责：
 *  - 托盘图标与菜单（打开工作台 / 退出）；Tray 实例在主进程常驻引用。
 *  - 关闭主窗口隐藏到托盘后显示置顶透明悬浮球；恢复主窗口时销毁悬浮球释放其渲染进程。
 *  - 悬浮球单窗口动态变尺寸：折叠 64×64，展开 332×300（面板 260 + 间隙 8 + 球槽 64），
 *    始终以球锚点反向扩展，保证悬停展开时球在屏幕上的位置不跳。
 *  - 左键单击 -> 向主窗口渲染层请求快捷新增待办（唯一写入口 storage.update），带超时与失败回传。
 *  - 按住拖动由主进程轮询鼠标位置（仅拖动期间 16ms），松手夹回屏幕工作区并写 tray-prefs.json 记住位置。
 *  - 渲染层与悬浮球各自只通过受限 IPC 通信，主进程校验 sender。
 *
 * 纯几何/偏好/规范化函数供 Node 快测（scripts/tray-check.js）直接 require。
 */

const M = require('./tray-model');
const {
  BALL_SIZE,
  PANEL_W,
  PANEL_H,
  PANEL_GAP,
  EXPANDED_W,
  normalizeWorkArea,
  clampBallPos,
  defaultBallPos,
  expandedLayout,
  loadPrefs,
  savePrefs,
  sanitizeTodoText,
  normalizeTodos,
} = M;

const ADD_TIMEOUT_MS = 3000;
const DRAG_THRESHOLD = 3;

function createTrayManager(opts) {
  const o = opts || {};
  const app = o.app;
  const BrowserWindow = o.BrowserWindow;
  const Tray = o.Tray;
  const Menu = o.Menu;
  const nativeImage = o.nativeImage;
  const ipcMain = o.ipcMain;
  const screen = o.screen;
  if (!app || !BrowserWindow || !Tray || !Menu || !ipcMain || !screen) {
    throw new Error('tray-manager 缺少 Electron 依赖');
  }

  const prefsPath = o.prefsPath || '';
  let tray = null;
  let ballWin = null;
  let ballVisible = false;
  let ballReady = false;
  let expandedMode = '';
  let latestTodos = [];
  let pos = null;
  let dragInfo = null;
  const pending = new Map();
  let reqSeq = 0;
  let disposed = false;

  function getMainWindow() {
    return typeof o.getMainWindow === 'function' ? o.getMainWindow() : null;
  }
  function workAreaFor(p) {
    try {
      const display = p
        ? screen.getDisplayMatching({ x: p.x, y: p.y, width: BALL_SIZE, height: BALL_SIZE })
        : screen.getPrimaryDisplay();
      if (display && display.workArea) return normalizeWorkArea(display.workArea);
    } catch (_) {
      /* 落到主屏 */
    }
    return normalizeWorkArea(screen.getPrimaryDisplay().workArea);
  }
  function ensurePos() {
    if (pos) return pos;
    const saved = loadPrefs(prefsPath);
    if (saved) {
      pos = clampBallPos(saved, workAreaFor(saved));
    } else {
      pos = defaultBallPos(workAreaFor(null));
    }
    return pos;
  }
  function sendTodos() {
    if (!ballWin || ballWin.isDestroyed() || !ballReady) return;
    try {
      ballWin.webContents.send('tray:todos', latestTodos);
    } catch (_) {}
  }
  function stopDrag() {
    if (dragInfo && dragInfo.timer) clearInterval(dragInfo.timer);
    dragInfo = null;
  }
  function applyCollapsed(blur) {
    if (!ballWin || ballWin.isDestroyed()) return;
    ensurePos();
    expandedMode = '';
    try {
      ballWin.setBounds({ x: pos.x, y: pos.y, width: BALL_SIZE, height: BALL_SIZE }, false);
    } catch (_) {}
    if (blur && typeof ballWin.isFocused === 'function' && ballWin.isFocused()) {
      try {
        ballWin.blur();
      } catch (_) {}
    }
  }

  function createBall() {
    if (disposed) return null;
    if (ballWin && !ballWin.isDestroyed()) return ballWin;
    ensurePos();
    pos = clampBallPos(pos, workAreaFor(pos));
    const win = new BrowserWindow({
      width: BALL_SIZE,
      height: BALL_SIZE,
      x: pos.x,
      y: pos.y,
      frame: false,
      transparent: true,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      hasShadow: false,
      show: false,
      backgroundColor: '#00000000',
      webPreferences: {
        preload: o.preloadPath,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: false,
        spellcheck: false,
      },
    });
    ballWin = win;
    ballReady = false;
    expandedMode = '';
    try {
      win.setAlwaysOnTop(true, 'screen-saver');
    } catch (_) {}
    let shown = false;
    const reveal = function () {
      if (shown || ballWin !== win || win.isDestroyed() || !ballVisible || disposed) return;
      shown = true;
      try {
        win.showInactive();
      } catch (_) {}
    };
    win.once('ready-to-show', reveal);
    win.webContents.once('did-finish-load', function () {
      setTimeout(reveal, 30);
    });
    setTimeout(reveal, 1200);
    win.on('closed', function () {
      if (ballWin === win) {
        stopDrag();
        ballWin = null;
        ballReady = false;
        expandedMode = '';
        ballVisible = false;
      }
    });
    try {
      win.loadFile(o.htmlPath);
    } catch (err) {
      console.error('[tray] 悬浮球页面加载失败', err);
    }
    return win;
  }

  function showBall() {
    if (disposed) return;
    ballVisible = true;
    if (ballWin && !ballWin.isDestroyed()) {
      try {
        ballWin.showInactive();
      } catch (_) {}
      return;
    }
    ensurePos();
    pos = clampBallPos(pos, workAreaFor(pos));
    createBall();
  }

  function finishPending(res) {
    pending.forEach(function (item) {
      try {
        item.finish(res);
      } catch (_) {}
    });
    pending.clear();
  }
  function hideBall() {
    ballVisible = false;
    stopDrag();
    expandedMode = '';
    ballReady = false;
    finishPending({ ok: false, error: '悬浮球已关闭' });
    if (ballWin && !ballWin.isDestroyed()) {
      try {
        ballWin.destroy();
      } catch (_) {}
    }
    ballWin = null;
  }

  function createTray() {
    if (disposed || tray) return tray;
    let img = o.iconPath ? nativeImage.createFromPath(o.iconPath) : nativeImage.createEmpty();
    if (img && !img.isEmpty()) img = img.resize({ width: 16, height: 16 });
    tray = new Tray(img);
    tray.setToolTip('工作台');
    const menu = Menu.buildFromTemplate([
      {
        label: '打开工作台',
        click: function () {
          if (typeof o.onShowMain === 'function') o.onShowMain();
        },
      },
      { type: 'separator' },
      {
        label: '退出',
        click: function () {
          if (typeof o.onQuit === 'function') o.onQuit();
          else app.quit();
        },
      },
    ]);
    tray.setContextMenu(menu);
    const open = function () {
      if (typeof o.onShowMain === 'function') o.onShowMain();
    };
    tray.on('click', open);
    tray.on('double-click', open);
    return tray;
  }

  // ---------------- 渲染层 / 球窗 IPC ----------------
  function isMainSender(evt) {
    const mw = getMainWindow();
    return !!(mw && !mw.isDestroyed() && mw.webContents === evt.sender);
  }
  function isBallSender(evt) {
    return !!(ballWin && !ballWin.isDestroyed() && ballWin.webContents === evt.sender);
  }
  function resolvePending(reqId, res) {
    const key = String(reqId === undefined || reqId === null ? '' : reqId);
    const item = pending.get(key);
    if (!item) return;
    pending.delete(key);
    item.finish(res);
  }
  function requestAdd(text) {
    return new Promise(function (resolve) {
      const t = sanitizeTodoText(text);
      if (!t) {
        resolve({ ok: false, error: '请输入待办内容' });
        return;
      }
      const mw = getMainWindow();
      if (!mw || mw.isDestroyed() || !mw.webContents || mw.webContents.isDestroyed()) {
        resolve({ ok: false, error: '主窗口数据尚未就绪' });
        return;
      }
      const reqId = 'tr_' + ++reqSeq + '_' + Date.now();
      let done = false;
      const timer = setTimeout(function () {
        if (done) return;
        done = true;
        pending.delete(reqId);
        resolve({ ok: false, error: '保存超时，请稍后重试' });
      }, ADD_TIMEOUT_MS);
      pending.set(reqId, {
        finish: function (res) {
          if (done) return;
          done = true;
          clearTimeout(timer);
          resolve(res || { ok: false, error: '保存失败' });
        },
      });
      try {
        mw.webContents.send('tray:add-request', { reqId: reqId, text: t });
      } catch (_) {
        resolvePending(reqId, { ok: false, error: '无法连接主窗口' });
      }
    });
  }
  function expandBall(mode) {
    if (!ballWin || ballWin.isDestroyed()) return { ok: false };
    ensurePos();
    const layout = expandedLayout(pos, workAreaFor(pos));
    expandedMode = mode;
    try {
      ballWin.setBounds({ x: layout.x, y: layout.y, width: layout.width, height: layout.height }, false);
    } catch (_) {
      return { ok: false };
    }
    if (mode === 'add') {
      try {
        ballWin.focus();
        if (ballWin.webContents && typeof ballWin.webContents.focus === 'function') ballWin.webContents.focus();
      } catch (_) {}
    }
    return { ok: true, dirH: layout.dirH, dirV: layout.dirV, mode: mode };
  }
  function startDrag() {
    stopDrag();
    if (!ballWin || ballWin.isDestroyed()) return;
    ensurePos();
    applyCollapsed(false);
    let cur = null;
    try {
      cur = screen.getCursorScreenPoint();
    } catch (_) {
      return;
    }
    const info = {
      startX: cur.x,
      startY: cur.y,
      grabDX: cur.x - pos.x,
      grabDY: cur.y - pos.y,
      moved: false,
      timer: null,
    };
    dragInfo = info;
    info.timer = setInterval(function () {
      if (dragInfo !== info || !ballWin || ballWin.isDestroyed()) {
        stopDrag();
        return;
      }
      let c = null;
      try {
        c = screen.getCursorScreenPoint();
      } catch (_) {
        return;
      }
      if (!info.moved) {
        if (Math.abs(c.x - info.startX) < DRAG_THRESHOLD && Math.abs(c.y - info.startY) < DRAG_THRESHOLD) return;
        info.moved = true;
      }
      const nx = Math.round(c.x - info.grabDX);
      const ny = Math.round(c.y - info.grabDY);
      pos = { x: nx, y: ny };
      try {
        ballWin.setBounds({ x: nx, y: ny, width: BALL_SIZE, height: BALL_SIZE }, false);
      } catch (_) {}
    }, 16);
  }
  function endDrag() {
    const info = dragInfo;
    stopDrag();
    ensurePos();
    if (!ballWin || ballWin.isDestroyed()) return { ok: false, moved: !!(info && info.moved) };
    if (info && info.moved) {
      pos = clampBallPos(pos, workAreaFor(pos));
      try {
        ballWin.setBounds({ x: pos.x, y: pos.y, width: BALL_SIZE, height: BALL_SIZE }, false);
      } catch (_) {}
      savePrefs(prefsPath, pos);
    } else {
      applyCollapsed(false);
    }
    return { ok: true, moved: !!(info && info.moved), x: pos.x, y: pos.y };
  }

  function openBallMenu() {
    if (!ballWin || ballWin.isDestroyed()) return;
    const menu = Menu.buildFromTemplate([
      {
        label: '打开工作台',
        click: function () {
          if (typeof o.onShowMain === 'function') o.onShowMain();
        },
      },
      { type: 'separator' },
      {
        label: '退出工作台',
        click: function () {
          if (typeof o.onQuit === 'function') o.onQuit();
          else app.quit();
        },
      },
    ]);
    try {
      if (typeof ballWin.focus === 'function') ballWin.focus();
    } catch (_) {}
    if (menu && typeof menu.popup === 'function') {
      try {
        menu.popup({ window: ballWin });
      } catch (_) {}
    }
  }

  function registerIpc() {
    ipcMain.on('tray:ball-menu', function (evt) {
      if (!isBallSender(evt)) return;
      openBallMenu();
    });
    ipcMain.on('tray:renderer-todos', function (evt, list) {
      if (!isMainSender(evt)) return;
      latestTodos = normalizeTodos(list);
      sendTodos();
    });
    ipcMain.on('tray:add-response', function (evt, res) {
      if (!isMainSender(evt) || !res || typeof res !== 'object') return;
      resolvePending(res.reqId, { ok: res.ok === true, error: typeof res.error === 'string' ? res.error : '' });
    });
    ipcMain.handle('tray:ball-ready', function (evt) {
      if (!isBallSender(evt)) return { ok: false, todos: [] };
      ballReady = true;
      return { ok: true, todos: latestTodos };
    });
    ipcMain.handle('tray:ball-expand', function (evt, mode) {
      if (!isBallSender(evt)) return { ok: false };
      return expandBall(mode === 'add' ? 'add' : 'hover');
    });
    ipcMain.handle('tray:ball-collapse', function (evt) {
      if (!isBallSender(evt)) return { ok: false };
      expandedMode = '';
      applyCollapsed(true);
      return { ok: true };
    });
    ipcMain.on('tray:ball-drag-start', function (evt) {
      if (!isBallSender(evt)) return;
      startDrag();
    });
    ipcMain.handle('tray:ball-drag-end', function (evt) {
      if (!isBallSender(evt)) return { ok: false, moved: false };
      return endDrag();
    });
    ipcMain.handle('tray:add-todo', function (evt, text) {
      if (!isBallSender(evt)) return { ok: false, error: '无权限' };
      return requestAdd(text);
    });
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    hideBall();
    if (tray) {
      try {
        tray.destroy();
      } catch (_) {}
      tray = null;
    }
  }

  return {
    createTray: createTray,
    registerIpc: registerIpc,
    showBall: showBall,
    hideBall: hideBall,
    dispose: dispose,
    isExpanded: function () {
      return expandedMode;
    },
    getPos: function () {
      return pos ? { x: pos.x, y: pos.y } : null;
    },
  };
}

module.exports = {
  BALL_SIZE: BALL_SIZE,
  PANEL_W: PANEL_W,
  PANEL_H: PANEL_H,
  PANEL_GAP: PANEL_GAP,
  EXPANDED_W: EXPANDED_W,
  ADD_TIMEOUT_MS: ADD_TIMEOUT_MS,
  clampBallPos: clampBallPos,
  defaultBallPos: defaultBallPos,
  expandedLayout: expandedLayout,
  loadPrefs: loadPrefs,
  savePrefs: savePrefs,
  sanitizeTodoText: sanitizeTodoText,
  normalizeTodos: normalizeTodos,
  createTrayManager: createTrayManager,
};
