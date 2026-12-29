'use strict';

/**
 * 主进程 · 托盘驻留与桌面悬浮球管理
 * ---------------------------------------------------------------
 *  - 托盘菜单（打开工作台 / 退出）；主窗口关闭隐藏到托盘时显示球窗，恢复时销毁球窗与面板窗。
 *  - 两窗分离：球窗固定 64×64 不缩放（透明窗缩放会闪白）；独立待办面板窗 260×300 贴靠球侧，
 *    hover 停留在球上显示，球/面板 hover 状态由主进程协调保持与 140ms 延时收起。
 *  - 单击球以 add 模式打开面板并聚焦输入；拖动轮询光标位置，松手夹回工作区并记 tray-prefs.json。
 *  - 渲染层经受限 IPC 通信，主进程校验 sender；纯几何/偏好/规范化在 tray-model.js，供 tray-check.js 快测。
 */

const path = require('node:path');
const M = require('./tray-model');
const {
  BALL_SIZE, PANEL_W, PANEL_H, PANEL_GAP, EXPANDED_W, normalizeWorkArea, clampBallPos, defaultBallPos,
  expandedLayout, panelLayout, offscreenPanelPos, loadPrefs, savePrefs, sanitizeTodoText, normalizeTodos,
} = M;

const ADD_TIMEOUT_MS = 3000;
const DRAG_THRESHOLD = 3;

function createTrayManager(opts) {
  const o = opts || {};
  const { app, BrowserWindow, Tray, Menu, nativeImage, ipcMain, screen } = o;
  if (!app || !BrowserWindow || !Tray || !Menu || !ipcMain || !screen) throw new Error('tray-manager 缺少 Electron 依赖');
  const panelHtmlPath = o.panelHtmlPath || path.join(path.dirname(o.htmlPath || ''), 'panel.html');
  const prefsPath = o.prefsPath || '';

  let tray = null, ballWin = null, panelWin = null;
  let ballVisible = false, ballReady = false, panelReady = false;
  let panelPainted = false, panelContentReady = false;
  // 面板先离屏显示并稳定存在，悬停时只移动入屏（Windows 对 show/hide 窗口有淡入淡出动画，会看起来闪一下）
  let panelOnScreen = false, panelStaged = false, panelStagedAt = 0, panelRevealTimer = null;
  const PANEL_SETTLE_MS = 220;
  let panelMode = '', hoverBall = false, hoverPanel = false, panelCloseTimer = null;
  let latestTodos = [], pos = null, dragInfo = null;
  const pending = new Map();
  let reqSeq = 0, disposed = false;
  let balloonClick = null;

  function getMainWindow() { return typeof o.getMainWindow === 'function' ? o.getMainWindow() : null; }
  function workAreaFor(p) {
    try {
      const display = p ? screen.getDisplayMatching({ x: p.x, y: p.y, width: BALL_SIZE, height: BALL_SIZE }) : screen.getPrimaryDisplay();
      if (display && display.workArea) return normalizeWorkArea(display.workArea);
    } catch (_) {}
    return normalizeWorkArea(screen.getPrimaryDisplay().workArea);
  }
  function ensurePos() {
    if (pos) return pos;
    const saved = loadPrefs(prefsPath);
    pos = saved ? clampBallPos(saved, workAreaFor(saved)) : defaultBallPos(workAreaFor(null));
    return pos;
  }
  function sendTodos() {
    const send = function (win, ready) {
      if (!win || win.isDestroyed() || !ready) return;
      try { win.webContents.send('tray:todos', latestTodos); } catch (_) {}
    };
    send(ballWin, ballReady);
    send(panelWin, panelReady);
  }
  function sendBallState() {
    if (!ballWin || ballWin.isDestroyed() || !ballReady) return;
    try { ballWin.webContents.send('tray:ball-state', { open: panelMode !== '', mode: panelMode }); } catch (_) {}
  }
  function sendPanelMode() {
    if (!panelWin || panelWin.isDestroyed() || !panelReady) return;
    try { panelWin.webContents.send('tray:panel-mode', { mode: panelMode }); } catch (_) {}
  }
  /** 面板窗离屏位置（多显示器取最左边界以外） */
  function offscreenPos() {
    let ds = []; try { ds = screen.getAllDisplays ? screen.getAllDisplays() : []; } catch (_) {}
    return offscreenPanelPos(pos, workAreaFor(pos), ds);
  }
  function clearPanelRevealTimer() { if (panelRevealTimer) { clearTimeout(panelRevealTimer); panelRevealTimer = null; } }
  /** 面板窗先在离屏位置 showInactive 一次；后续收起/展开只移动窗口，不再 hide/show，避开系统淡入闪烁 */
  function stagePanel() {
    if (panelStaged || disposed || !panelWin || panelWin.isDestroyed()) return;
    panelStaged = true; panelStagedAt = Date.now();
    try { panelWin.showInactive(); } catch (_) {}
  }
  function movePanelOnScreen() {
    if (disposed || !panelWin || panelWin.isDestroyed()) return false;
    const l = panelLayout(pos, workAreaFor(pos));
    try { panelWin.setBounds({ x: l.x, y: l.y, width: PANEL_W, height: PANEL_H }, false); } catch (_) {}
    panelOnScreen = true;
    if (panelMode === 'add') focusPanel(panelWin);
    return true;
  }
  function movePanelOffScreen() {
    clearPanelRevealTimer(); if (!panelStaged || !panelWin || panelWin.isDestroyed()) return;
    const off = offscreenPos();
    try { panelWin.setBounds({ x: off.x, y: off.y, width: PANEL_W, height: PANEL_H }, false); } catch (_) {}
  }
  /** 内容就绪、首帧绘制完成且离屏显示稳定后，把面板移到球旁；之后只移动不重新显示 */
  function showPanelIfReady() {
    if (disposed || !panelWin || panelWin.isDestroyed() || !panelMode) return false;
    if (!panelReady || !panelContentReady || !panelPainted) return false;
    if (panelOnScreen) { if (panelMode === 'add') focusPanel(panelWin); return true; }
    stagePanel();
    if (!panelStaged) return false;
    const settle = PANEL_SETTLE_MS - (Date.now() - panelStagedAt);
    if (settle > 0) {
      if (!panelRevealTimer) panelRevealTimer = setTimeout(function () { panelRevealTimer = null; if (panelMode && !panelOnScreen) showPanelIfReady(); }, settle);
      return false;
    }
    return movePanelOnScreen();
  }
  function clearPanelCloseTimer() {
    if (panelCloseTimer) { clearTimeout(panelCloseTimer); panelCloseTimer = null; }
  }
  function stopDrag() {
    if (dragInfo && dragInfo.timer) clearInterval(dragInfo.timer);
    dragInfo = null;
  }
  function focusPanel(win) {
    const w = win || panelWin;
    if (!w || w.isDestroyed()) return;
    try { w.focus(); if (w.webContents && typeof w.webContents.focus === 'function') w.webContents.focus(); } catch (_) {}
  }
  function applyCollapsed() {
    if (!ballWin || ballWin.isDestroyed()) return;
    ensurePos();
    try { ballWin.setBounds({ x: pos.x, y: pos.y, width: BALL_SIZE, height: BALL_SIZE }, false); } catch (_) {}
  }
  function makeTrayWindow(width, height, x, y) {
    const win = new BrowserWindow({
      width: width, height: height, x: x, y: y, frame: false, transparent: true, resizable: false, movable: false,
      minimizable: false, maximizable: false, fullscreenable: false, skipTaskbar: true, alwaysOnTop: true,
      hasShadow: false, show: false, backgroundColor: '#00000000',
      webPreferences: { preload: o.preloadPath, contextIsolation: true, nodeIntegration: false, sandbox: false, spellcheck: false },
    });
    try { win.setAlwaysOnTop(true, 'screen-saver'); } catch (_) {}
    return win;
  }
  function attachReveal(win, alive, onShown) {
    let shown = false;
    const reveal = function () {
      if (shown || win.isDestroyed() || disposed || !alive()) return;
      shown = true;
      try { win.showInactive(); } catch (_) {}
      if (onShown) onShown();
    };
    win.once('ready-to-show', reveal);
    win.webContents.once('did-finish-load', function () { setTimeout(reveal, 30); });
    setTimeout(reveal, 1200);
  }

  function createBall() {
    if (disposed) return null;
    if (ballWin && !ballWin.isDestroyed()) return ballWin;
    ensurePos();
    pos = clampBallPos(pos, workAreaFor(pos));
    const win = makeTrayWindow(BALL_SIZE, BALL_SIZE, pos.x, pos.y);
    ballWin = win;
    ballReady = false;
    attachReveal(win, function () { return ballWin === win && ballVisible; });
    win.on('closed', function () {
      if (ballWin !== win) return;
      stopDrag();
      clearPanelCloseTimer();
      ballWin = null;
      ballReady = false;
      ballVisible = false;
      panelMode = '';
      hoverBall = false;
      hoverPanel = false;
      panelOnScreen = panelStaged = false;
      clearPanelRevealTimer();
      if (panelWin && !panelWin.isDestroyed()) { try { panelWin.destroy(); } catch (_) {} }
      panelWin = null;
      panelReady = false;
    });
    try { win.loadFile(o.htmlPath); } catch (err) { console.error('[tray] 悬浮球页面加载失败', err); }
    return win;
  }

  function createPanel() {
    if (disposed) return null;
    if (panelWin && !panelWin.isDestroyed()) return panelWin;
    ensurePos();
    const off = offscreenPanelPos();
    const win = makeTrayWindow(PANEL_W, PANEL_H, off.x, off.y);
    panelWin = win;
    panelReady = panelPainted = panelContentReady = false;
    panelOnScreen = panelStaged = false;
    panelStagedAt = 0;
    clearPanelRevealTimer();
    // 页面就绪后先在离屏位置显示一次（系统淡入发生在屏幕外），悬停时只把窗口移到球旁
    let painted = false;
    const markPainted = function () {
      if (painted || win.isDestroyed()) return;
      painted = true;
      if (panelWin !== win) return;
      panelPainted = true;
      stagePanel();
      showPanelIfReady();
    };
    win.once('ready-to-show', markPainted);
    win.webContents.once('did-finish-load', function () { setTimeout(markPainted, 30); });
    setTimeout(markPainted, 1200);
    win.on('closed', function () {
      if (panelWin !== win) return;
      clearPanelCloseTimer();
      clearPanelRevealTimer();
      panelWin = null;
      panelReady = panelPainted = panelContentReady = false;
      panelOnScreen = panelStaged = false;
      panelMode = '';
      hoverPanel = false;
    });
    try { win.loadFile(panelHtmlPath); } catch (err) { console.error('[tray] 待办面板加载失败', err); }
    return win;
  }

  function showBall() {
    if (disposed) return;
    ballVisible = true;
    if (ballWin && !ballWin.isDestroyed()) {
      try { ballWin.showInactive(); } catch (_) {}
      return;
    }
    ensurePos();
    pos = clampBallPos(pos, workAreaFor(pos));
    createBall();
  }
  function finishPending(res) {
    pending.forEach(function (item) { try { item.finish(res); } catch (_) {} });
    pending.clear();
  }
  function hideBall() {
    ballVisible = false;
    clearPanelCloseTimer();
    clearPanelRevealTimer();
    stopDrag();
    panelMode = '';
    hoverBall = false;
    hoverPanel = false;
    ballReady = panelReady = panelPainted = panelContentReady = false;
    panelOnScreen = panelStaged = false;
    finishPending({ ok: false, error: '悬浮球已关闭' });
    if (panelWin && !panelWin.isDestroyed()) { try { panelWin.destroy(); } catch (_) {} }
    panelWin = null;
    if (ballWin && !ballWin.isDestroyed()) { try { ballWin.destroy(); } catch (_) {} }
    ballWin = null;
  }

  /** 托盘气泡提示（Windows；主窗口隐藏/最小化时的会议提示）；点击气泡触发 opts.onClick。返回是否已请求显示 */
  function showBalloon(opts) {
    if (disposed || !tray || typeof tray.displayBalloon !== 'function') return false;
    const b = opts || {};
    balloonClick = typeof b.onClick === 'function' ? b.onClick : null;
    try {
      tray.displayBalloon({ iconType: 'info', title: String(b.title || '').slice(0, 60), content: String(b.content || '').slice(0, 240) });
      return true;
    } catch (_) { return false; }
  }

  function createTray() {
    if (disposed || tray) return tray;
    let img = o.iconPath ? nativeImage.createFromPath(o.iconPath) : nativeImage.createEmpty();
    if (img && !img.isEmpty()) img = img.resize({ width: 16, height: 16 });
    tray = new Tray(img);
    tray.setToolTip('工作台');
    const menu = Menu.buildFromTemplate([
      { label: '打开工作台', click: function () { if (typeof o.onShowMain === 'function') o.onShowMain(); } },
      { type: 'separator' },
      { label: '退出', click: function () { if (typeof o.onQuit === 'function') o.onQuit(); else app.quit(); } },
    ]);
    tray.setContextMenu(menu);
    const open = function () { if (typeof o.onShowMain === 'function') o.onShowMain(); };
    tray.on('click', open);
    tray.on('double-click', open);
    tray.on('balloon-click', function () {
      const cb = balloonClick;
      if (typeof cb === 'function') { try { cb(); } catch (_) {} }
    });
    return tray;
  }

  // ---------------- 渲染层 / 球窗 / 面板窗 IPC ----------------
  function isMainSender(evt) {
    const mw = getMainWindow();
    return !!(mw && !mw.isDestroyed() && mw.webContents === evt.sender);
  }
  function isBallSender(evt) { return !!(ballWin && !ballWin.isDestroyed() && ballWin.webContents === evt.sender); }
  function isPanelSender(evt) { return !!(panelWin && !panelWin.isDestroyed() && panelWin.webContents === evt.sender); }
  function isTraySender(evt) { return isBallSender(evt) || isPanelSender(evt); }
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
      if (!t) { resolve({ ok: false, error: '请输入待办内容' }); return; }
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
      try { mw.webContents.send('tray:add-request', { reqId: reqId, text: t }); } catch (_) {
        resolvePending(reqId, { ok: false, error: '无法连接主窗口' });
      }
    });
  }

  function openPanel(mode) {
    if (disposed || !ballWin || ballWin.isDestroyed() || !ballVisible) return { ok: false };
    ensurePos();
    const m = mode === 'add' ? 'add' : 'hover';
    clearPanelCloseTimer();
    panelMode = m;
    const l = panelLayout(pos, workAreaFor(pos));
    if (!panelWin || panelWin.isDestroyed()) createPanel();
    sendPanelMode();
    sendBallState();
    showPanelIfReady();
    return { ok: true, dirH: l.dirH, dirV: l.dirV, mode: m };
  }
  function closePanel() {
    clearPanelCloseTimer();
    const was = panelMode;
    panelMode = '';
    hoverPanel = false;
    movePanelOffScreen();
    panelOnScreen = false;
    if (was) { sendPanelMode(); sendBallState(); }
    return { ok: true };
  }
  function scheduleHoverClose() {
    if (panelMode !== 'hover') return;
    clearPanelCloseTimer();
    panelCloseTimer = setTimeout(function () {
      panelCloseTimer = null;
      if (panelMode === 'hover' && !hoverBall && !hoverPanel && !dragInfo) closePanel();
    }, 140);
  }

  function startDrag() {
    stopDrag();
    if (!ballWin || ballWin.isDestroyed()) return;
    ensurePos();
    closePanel();
    hoverBall = false;
    applyCollapsed();
    let cur = null;
    try { cur = screen.getCursorScreenPoint(); } catch (_) { return; }
    const info = { startX: cur.x, startY: cur.y, grabDX: cur.x - pos.x, grabDY: cur.y - pos.y, moved: false, timer: null };
    dragInfo = info;
    info.timer = setInterval(function () {
      if (dragInfo !== info || !ballWin || ballWin.isDestroyed()) { stopDrag(); return; }
      let c = null;
      try { c = screen.getCursorScreenPoint(); } catch (_) { return; }
      if (!info.moved) {
        if (Math.abs(c.x - info.startX) < DRAG_THRESHOLD && Math.abs(c.y - info.startY) < DRAG_THRESHOLD) return;
        info.moved = true;
      }
      const nx = Math.round(c.x - info.grabDX), ny = Math.round(c.y - info.grabDY);
      pos = { x: nx, y: ny };
      try { ballWin.setBounds({ x: nx, y: ny, width: BALL_SIZE, height: BALL_SIZE }, false); } catch (_) {}
    }, 16);
  }
  function endDrag() {
    const info = dragInfo;
    stopDrag();
    ensurePos();
    if (!ballWin || ballWin.isDestroyed()) return { ok: false, moved: !!(info && info.moved) };
    if (info && info.moved) {
      pos = clampBallPos(pos, workAreaFor(pos));
      try { ballWin.setBounds({ x: pos.x, y: pos.y, width: BALL_SIZE, height: BALL_SIZE }, false); } catch (_) {}
      savePrefs(prefsPath, pos);
    } else {
      applyCollapsed();
    }
    return { ok: true, moved: !!(info && info.moved), x: pos.x, y: pos.y };
  }

  function openBallMenu() {
    if (!ballWin || ballWin.isDestroyed()) return;
    const menu = Menu.buildFromTemplate([
      { label: '打开工作台', click: function () { if (typeof o.onShowMain === 'function') o.onShowMain(); } },
      { type: 'separator' },
      { label: '退出工作台', click: function () { if (typeof o.onQuit === 'function') o.onQuit(); else app.quit(); } },
    ]);
    try { if (typeof ballWin.focus === 'function') ballWin.focus(); } catch (_) {}
    if (menu && typeof menu.popup === 'function') {
      try { menu.popup({ window: ballWin }); } catch (_) {}
    }
  }

  function registerIpc() {
    ipcMain.on('tray:ball-menu', function (evt) { if (!isBallSender(evt)) return; openBallMenu(); });
    ipcMain.on('tray:renderer-todos', function (evt, list) {
      if (!isMainSender(evt)) return;
      latestTodos = normalizeTodos(list);
      sendTodos();
    });
    ipcMain.on('tray:add-response', function (evt, res) {
      if (!isMainSender(evt) || !res || typeof res !== 'object') return;
      resolvePending(res.reqId, { ok: res.ok === true, error: typeof res.error === 'string' ? res.error : '' });
    });
    ipcMain.on('tray:ball-hover', function (evt, active) {
      if (!isBallSender(evt)) return;
      hoverBall = active === true;
      if (hoverBall) {
        clearPanelCloseTimer();
        // 悬停停留 350ms 才展开；提前把面板窗在离屏位置加载/显示好，避免悬停时系统淡入或等待加载
        if (ballVisible && (!panelWin || panelWin.isDestroyed())) createPanel();
      } else scheduleHoverClose();
    });
    ipcMain.on('tray:panel-hover', function (evt, active) {
      if (!isPanelSender(evt)) return;
      hoverPanel = active === true;
      if (hoverPanel) clearPanelCloseTimer(); else scheduleHoverClose();
    });
    ipcMain.handle('tray:ball-ready', function (evt) {
      if (!isBallSender(evt)) return { ok: false, todos: [] };
      ballReady = true;
      return { ok: true, todos: latestTodos, open: panelMode !== '', mode: panelMode };
    });
    ipcMain.handle('tray:panel-ready', function (evt) {
      if (!isPanelSender(evt)) return { ok: false, todos: [], mode: '' };
      panelReady = true;
      sendPanelMode();
      stagePanel();
      showPanelIfReady();
      return { ok: true, todos: latestTodos, mode: panelMode };
    });
    ipcMain.on('tray:panel-shown', function (evt) {
      if (!isPanelSender(evt)) return;
      panelContentReady = true;
      stagePanel();
      showPanelIfReady();
    });
    ipcMain.handle('tray:ball-expand', function (evt, mode) {
      if (!isBallSender(evt)) return { ok: false };
      return openPanel(mode === 'add' ? 'add' : 'hover');
    });
    ipcMain.handle('tray:ball-collapse', function (evt) {
      if (!isTraySender(evt)) return { ok: false };
      return closePanel();
    });
    ipcMain.on('tray:ball-drag-start', function (evt) { if (!isBallSender(evt)) return; startDrag(); });
    ipcMain.handle('tray:ball-drag-end', function (evt) {
      if (!isBallSender(evt)) return { ok: false, moved: false };
      return endDrag();
    });
    ipcMain.handle('tray:add-todo', function (evt, text) {
      if (!isTraySender(evt)) return { ok: false, error: '无权限' };
      return requestAdd(text);
    });
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    hideBall();
    if (tray) { try { tray.destroy(); } catch (_) {} tray = null; }
  }

  return {
    createTray: createTray,
    registerIpc: registerIpc,
    showBall: showBall,
    hideBall: hideBall,
    showBalloon: showBalloon,
    dispose: dispose,
    isExpanded: function () { return panelMode; },
    getPos: function () { return pos ? { x: pos.x, y: pos.y } : null; },
  };
}

module.exports = {
  BALL_SIZE: BALL_SIZE, PANEL_W: PANEL_W, PANEL_H: PANEL_H, PANEL_GAP: PANEL_GAP, EXPANDED_W: EXPANDED_W,
  ADD_TIMEOUT_MS: ADD_TIMEOUT_MS, clampBallPos: clampBallPos, defaultBallPos: defaultBallPos,
  expandedLayout: expandedLayout, panelLayout: panelLayout, loadPrefs: loadPrefs, savePrefs: savePrefs,
  sanitizeTodoText: sanitizeTodoText, normalizeTodos: normalizeTodos, createTrayManager: createTrayManager,
};
