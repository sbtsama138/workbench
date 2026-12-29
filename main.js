'use strict';

/**
 * 工作台主进程
 * 职责边界：窗口生命周期 + 数据读写通道。
 * 不承载任何业务逻辑；业务全部在渲染层由模块 + 总线完成。
 */

const { app, BrowserWindow, Tray, Menu, nativeImage, ipcMain, screen, dialog, shell, desktopCapturer } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const createStore = require('./lib/store');
const projectFs = require('./lib/project-fs');
const projectIndex = require('./lib/project-index');
const projectUpgrade = require('./lib/project-upgrade');
const treePreset = require('./lib/tree-preset');
const treeScan = require('./lib/tree-scan');
const settingsIo = require('./lib/settings-io');
const meetingIo = require('./lib/meeting-io');
const meetingOcr = require('./lib/meeting-ocr');
const meetingWatch = require('./lib/meeting-watch').createMeetingWatch();
const meetingHint = require('./lib/meeting-hint').createMeetingHint({ getWindow: () => mainWindow, showMain: showMainWindow, showBalloon: (o) => !!(trayMgr && trayMgr.showBalloon(o)) });
const trayManager = require('./lib/tray-manager');
const knowledgeManager = require('./lib/knowledge-manager');
const knowledgeObsidian = require('./lib/knowledge-obsidian');
const { createAssetManager } = require('./lib/asset-manager');

const APP_TITLE = '工作台';

app.setAppUserModelId('com.su.workbench');

// ---------- 单实例 ----------
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
  return;
}

let mainWindow = null;
let store = null;
let trayMgr = null;
let knowledgeMgr = null;
let isQuitting = false;
let pendingOpenTarget = null;
// 当前生效标准目录树 dirs：只在 store:load / store:save 成功或启动初始化时更新，
// 供建树与目录清单读取使用；store 数据损坏回退或读不到时兜底到默认种子。
let activeTreeDirs = treePreset.defaultTreeSeed().dirs;
// 启动时 store.load() 的结果留给渲染层第一次 store:load 复用，避免首次创建 / 损坏恢复结果被提前消耗
let bootResult = null;
let bootPending = false;
let nativeDialogDepth = 0;
let blurBallTimer = null;
let ocrCaptureBusy = false;

/** 包一层系统对话框：弹框期间主窗口失焦不算真正离开，先不显示悬浮球 */
function wrapNativeDialogs() {
  ['showOpenDialog', 'showSaveDialog', 'showMessageBox'].forEach(function (name) {
    const orig = dialog[name];
    if (typeof orig !== 'function' || orig.__wbWrapped) return;
    const wrapped = function () {
      const args = arguments;
      nativeDialogDepth++;
      return Promise.resolve()
        .then(function () {
          return orig.apply(dialog, args);
        })
        .finally(function () {
          nativeDialogDepth = Math.max(0, nativeDialogDepth - 1);
          if (nativeDialogDepth === 0) {
            setTimeout(function () {
              if (isQuitting) return;
              if (mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible() && !mainWindow.isFocused()) scheduleBallOnBlur();
            }, 60);
          }
        });
    };
    wrapped.__wbWrapped = true;
    dialog[name] = wrapped;
  });
}

function cancelBallOnBlur() {
  if (blurBallTimer) {
    clearTimeout(blurBallTimer);
    blurBallTimer = null;
  }
}

/** 主窗口真正可见且非最小化时才收起悬浮球；任务栏关闭补发的迟到 focus/show 不误销毁球 */
function hideBallIfMainShown(win) {
  if (!win || win.isDestroyed()) return;
  if (typeof win.isVisible === 'function' && !win.isVisible()) return;
  if (typeof win.isMinimized === 'function' && win.isMinimized()) return;
  cancelBallOnBlur();
  if (trayMgr) trayMgr.hideBall();
}

/** 主窗口失焦/最小化后稍等片刻再显示悬浮球（短促闪失焦不打扰，系统弹框期间不显示） */
function scheduleBallOnBlur() {
  if (isQuitting || nativeDialogDepth > 0) return;
  cancelBallOnBlur();
  blurBallTimer = setTimeout(function () {
    blurBallTimer = null;
    if (isQuitting || nativeDialogDepth > 0 || !trayMgr) return;
    if (!mainWindow || mainWindow.isDestroyed()) return;
    if (typeof mainWindow.isVisible === 'function' && !mainWindow.isVisible()) return;
    if (typeof mainWindow.isFocused === 'function' && mainWindow.isFocused()) return;
    trayMgr.showBall();
  }, 180);
}

/** 外观 → 窗口外壳：右上角窗口按钮区底色 / 符号色、窗口启动底色（渲染层 theme.js 同步） */
const THEME_HEX_RE = /^#[0-9a-fA-F]{6}$/;
function themePrefsPath() {
  try {
    return path.join((store && store.dir) || app.getPath('userData'), 'theme-prefs.json');
  } catch (_) {
    return null;
  }
}
function cleanTheme(p) {
  if (!p || typeof p !== 'object') return null;
  const out = {};
  for (const k of ['bg', 'overlay', 'symbol']) {
    const v = typeof p[k] === 'string' ? p[k].trim() : '';
    if (!THEME_HEX_RE.test(v)) return null;
    out[k] = v.toLowerCase();
  }
  return out;
}
function readThemePrefs() {
  try {
    const file = themePrefsPath();
    if (!file) return null;
    return cleanTheme(JSON.parse(fs.readFileSync(file, 'utf8')));
  } catch (_) {
    return null;
  }
}
function saveThemePrefs(p) {
  try {
    const file = themePrefsPath();
    if (file) fs.writeFileSync(file, JSON.stringify(p), 'utf8');
  } catch (_) {}
}
function applyWindowTheme(win, p) {
  if (!win || win.isDestroyed() || !p) return;
  try {
    win.setBackgroundColor(p.bg);
  } catch (_) {}
  try {
    if (typeof win.setTitleBarOverlay === 'function') win.setTitleBarOverlay({ color: p.overlay, symbolColor: p.symbol, height: 54 });
  } catch (_) {}
}

function pickTreeDirs(data) {
  try {
    const st = data && data.settings && data.settings.standardTrees;
    const norm = treePreset.normalizeStandardTrees(st);
    for (const t of norm.trees) {
      if (t.id === norm.activeId) return t.dirs.slice();
    }
  } catch (_) {
    /* 落不下去时走下面的种子兜底 */
  }
  return treePreset.defaultTreeSeed().dirs;
}

function updateTreeCache(payload) {
  activeTreeDirs = pickTreeDirs(payload);
}

// ready-to-show 在少数启动中不会触发（实测约 15%）。窗口以 show:false 创建、
// 只在该事件里 show 的话会永久隐藏；隐藏实例还占着单实例锁，之后每次双击都静默退出。
// 因此显示走多条路径，任一到达即可，且用 isVisible 保证幂等。
function revealWindow(win) {
  const target = win || mainWindow;
  if (!target || target.isDestroyed()) return;
  if (target.isVisible()) return;
  target.show();
}

/** 托盘/二次启动恢复主窗口：隐藏的窗口直接显示，已销毁则重建；同时收起悬浮球 */
function showMainWindow() {
  if (trayMgr) trayMgr.hideBall();
  if (!mainWindow || mainWindow.isDestroyed()) {
    createWindow();
    return;
  }
  if (mainWindow.isMinimized()) mainWindow.restore();
  revealWindow(mainWindow);
  mainWindow.focus();
}

function requestQuit() {
  isQuitting = true;
  app.quit();
}

function registerIpc() {
  store = createStore.init(app);
  projectUpgrade.registerIpc(ipcMain);
  createAssetManager({ ipcMain, dataDir: store.dir, shell, getMainWindow: () => mainWindow });
  try {
    bootResult = store.load();
    bootPending = true;
    if (bootResult && bootResult.ok) {
      projectUpgrade.run(store, bootResult.data);
      updateTreeCache(bootResult.data);
    }
  } catch (_) {
    bootResult = null;
    activeTreeDirs = treePreset.defaultTreeSeed().dirs;
  }

  // save 失败（校验不过 / 只读保护 / 写盘异常）绝不更新生效树缓存
  ipcMain.handle('store:load', () => {
    let res = null;
    if (bootPending) {
      bootPending = false;
      res = bootResult;
      bootResult = null;
    }
    if (!res) res = store.load();
    if (res && res.ok) updateTreeCache(res.data);
    return res;
  });

  ipcMain.handle('store:save', (_evt, payload) => {
    const res = store.save(payload);
    if (res && res.ok) updateTreeCache(payload);
    return res;
  });

  // ---------- 项目管理（文件层，见 lib/project-fs.js） ----------
  // 统一前缀 wb-project:*，preload 侧一一对应 window.wbProject
  ipcMain.handle('wb-project:pick-directory', (evt) =>
    projectFs.pickDirectory(BrowserWindow.fromWebContents(evt.sender))
  );
  ipcMain.handle('wb-project:create-tree', (_evt, rootPath) =>
    projectFs.createTree(rootPath, { dirs: activeTreeDirs })
  );
  ipcMain.handle('wb-project:template-dirs', () => ({ ok: true, dirs: activeTreeDirs.slice() }));
  // 选文件夹 + 扫描合并成一个通道：不向渲染层暴露任意路径扫描能力
  ipcMain.handle('wb-tree:pick-folder', (evt) =>
    treeScan.pickAndScan(dialog, BrowserWindow.fromWebContents(evt.sender))
  );
  // 默认目录树种子（渲染层拿不到 assets，恢复默认时向主进程取）
  ipcMain.handle('wb-tree:default-seed', () => ({ ok: true, seed: treePreset.defaultTreeSeed() }));
  // 设置文件导出 / 导入：路径选择与读写只在主进程完成
  const settingsIoApi = settingsIo.createSettingsIo();
  ipcMain.handle('wb-settings:export', (evt, text) =>
    settingsIoApi.exportFile(text, BrowserWindow.fromWebContents(evt.sender))
  );
  ipcMain.handle('wb-settings:import', (evt) =>
    settingsIoApi.importFile(BrowserWindow.fromWebContents(evt.sender))
  );
  const meetingIoApi = meetingIo.createMeetingIo();
  ipcMain.handle('wb-calendar:export-meeting', (evt, payload) => meetingIoApi.exportSingle(payload, BrowserWindow.fromWebContents(evt.sender)));
  ipcMain.handle('wb-calendar:export-meetings', (evt, payload) => meetingIoApi.exportBatch(payload, BrowserWindow.fromWebContents(evt.sender)));
  // 参会人截图识别：截屏前隐藏主窗口并压住悬浮球（blur 期间不弹球），识别完恢复窗口
  const ocrApi = meetingOcr.createMeetingOcr({
    desktopCapturer, screen, nativeImage, ipcMain,
    getMainWindow: () => mainWindow,
    onCaptureStart: () => { ocrCaptureBusy = true; cancelBallOnBlur(); if (trayMgr) trayMgr.hideBall(); },
    onCaptureEnd: () => { ocrCaptureBusy = false; },
  });
  ocrApi.registerIpc();
  ipcMain.handle('wb-project:read-history', (_evt, dirPath, indexName) =>
    projectFs.readHistory(dirPath, indexName)
  );
  // 项目级索引 md（<项目根>/.work/项目索引.md），实现在 lib/project-index.js
  ipcMain.handle('wb-project:ensure-index', (_evt, d, i, t, p) => projectFs.ensureIndex(d, i, t, p));
  ipcMain.handle('wb-project:append-entry', (_evt, d, i, n, s, t) => projectFs.appendEntry(d, i, n, s, t));
  ipcMain.handle('wb-project:read-project-index', (_evt, rootPath) => projectIndex.readIndex(rootPath));
  ipcMain.handle('wb-project:write-project-index', (_evt, r, sec, o) => projectIndex.writeIndex(r, sec, o));
  ipcMain.handle('wb-project:move-files', (_evt, dirPath, filePaths, options) =>
    projectFs.moveFiles(dirPath, filePaths, options)
  );
  ipcMain.handle('wb-project:trash-index', (_evt, dirPath, indexName) =>
    projectFs.trashIndex(dirPath, indexName)
  );
  ipcMain.handle('wb-project:open-path', (_evt, dirPath) => projectFs.openPath(dirPath));
  ipcMain.handle('wb-project:path-info', (_evt, targetPath) => projectFs.pathInfo(targetPath));
  ipcMain.handle('wb-project:dirs-have-files', (_evt, rootPath, relPaths, options) => projectFs.dirsHaveFiles(rootPath, relPaths, options));

  // Obsidian 笔记回跳工作台：workbench://project/<id>（渲染层 knowledge-bridge 消费）
  ipcMain.handle('wb-knowledge:get-open-target', (evt) => {
    if (!mainWindow || mainWindow.isDestroyed() || evt.sender !== mainWindow.webContents) return null;
    const t = pendingOpenTarget;
    pendingOpenTarget = null;
    return t;
  });

  // 主题同步（仅主窗口）：更新窗口底色与右上角按钮区颜色，并记到数据目录 theme-prefs.json 供下次启动先铺底
  ipcMain.on('theme:sync', (evt, payload) => {
    if (!mainWindow || mainWindow.isDestroyed() || evt.sender !== mainWindow.webContents) return;
    const p = cleanTheme(payload);
    if (!p) return;
    applyWindowTheme(mainWindow, p);
    saveThemePrefs(p);
  });
}

/** 把待处理的项目回跳目标送进渲染层；窗口未就绪时留给 get-open-target 读取 */
function deliverOpenTarget() {
  if (!pendingOpenTarget) return;
  const mw = mainWindow;
  if (!mw || mw.isDestroyed() || mw.webContents.isLoading()) return;
  const target = pendingOpenTarget;
  pendingOpenTarget = null;
  try {
    mw.webContents.send('wb-knowledge:open-target', target);
  } catch (_) {}
}

/** 注册 workbench:// 协议（开发态需带上入口脚本路径，打包后直接用 exe） */
function registerWorkbenchProtocol() {
  try {
    if (process.defaultApp) {
      if (process.argv.length >= 2) app.setAsDefaultProtocolClient('workbench', process.execPath, [path.resolve(process.argv[1])]);
    } else {
      app.setAsDefaultProtocolClient('workbench');
    }
  } catch (_) {}
}

// ---------- 窗口 ----------
function createWindow() {
  // 按实际工作区取窗口尺寸，避免在缩放屏上过小或超出屏幕
  const workArea = screen.getPrimaryDisplay().workAreaSize;
  const width = Math.min(1520, Math.max(1080, Math.round(workArea.width * 0.94)));
  const height = Math.min(980, Math.max(700, Math.round(workArea.height * 0.94)));

  const tp = readThemePrefs();
  const win = new BrowserWindow({
    width,
    height,
    minWidth: 1080,
    minHeight: 700,
    title: APP_TITLE,
    // 开发期窗口与任务栏也用应用图标；打包后的 exe 图标由 pack.js 的 icon 决定
    icon: path.join(__dirname, 'build', 'icon.ico'),
    backgroundColor: tp ? tp.bg : '#f6f7f9',
    show: false,
    autoHideMenuBar: true,
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: tp ? tp.overlay : '#ffffff', symbolColor: tp ? tp.symbol : '#5b6675', height: 54 },
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      spellcheck: false,
      additionalArguments: ['--wb-knowledge'],
    },
  });

  mainWindow = win;
  win.removeMenu();
  win.setMenuBarVisibility(false);

  const showOnce = () => revealWindow(win);

  // 显示路径一：首帧就绪
  win.once('ready-to-show', showOnce);
  // 显示路径二：页面加载完成后再等一帧，避免露出未渲染的白屏
  win.webContents.once('did-finish-load', () => setTimeout(showOnce, 60));
  // 显示路径三：加载失败也要把窗口交出来，否则又是隐形实例
  win.webContents.once('did-fail-load', showOnce);
  // 显示路径四：兜底定时器；页面仍在加载就不抢跑，交给路径二
  const fallbackTimer = setTimeout(() => {
    if (!win.isDestroyed() && !win.webContents.isLoading()) showOnce();
  }, 1500);

  win.loadFile(path.join(__dirname, 'src', 'index.html'));

  // F12 开发者工具（保留，便于排查问题）
  win.webContents.on('before-input-event', (event, input) => {
    if (input.key === 'F12' && input.type === 'keyDown') {
      win.webContents.toggleDevTools();
      event.preventDefault();
    }
  });

  win.on('show', () => {
    hideBallIfMainShown(win);
  });
  win.on('focus', () => {
    hideBallIfMainShown(win);
  });
  win.on('blur', () => {
    if (isQuitting || ocrCaptureBusy) return;
    if (nativeDialogDepth > 0) return;
    scheduleBallOnBlur();
  });
  win.on('minimize', () => {
    if (isQuitting || ocrCaptureBusy) return;
    if (nativeDialogDepth > 0) return;
    scheduleBallOnBlur();
  });

  // 关闭窗口 -> 隐藏到托盘并显示悬浮球；真正退出走托盘「退出」/系统关机（isQuitting）
  win.on('close', (event) => {
    if (isQuitting) return;
    event.preventDefault();
    win.hide();
    if (trayMgr) trayMgr.showBall();
  });
  win.on('session-end', () => {
    isQuitting = true;
  });

  win.on('closed', () => {
    clearTimeout(fallbackTimer);
    if (mainWindow === win) mainWindow = null;
  });
}

app.on('second-instance', (_evt, commandLine) => {
  const target = knowledgeObsidian.extractOpenTarget(commandLine);
  if (target) pendingOpenTarget = target;
  showMainWindow();
  deliverOpenTarget();
});
app.on('open-url', (evt, url) => {
  evt.preventDefault();
  const target = knowledgeObsidian.parseWorkbenchUri(url);
  if (!target) return;
  pendingOpenTarget = target;
  showMainWindow();
  deliverOpenTarget();
});

app.whenReady().then(() => {
  Menu.setApplicationMenu(null);
  wrapNativeDialogs();
  registerIpc();
  pendingOpenTarget = knowledgeObsidian.extractOpenTarget(process.argv);
  knowledgeMgr = knowledgeManager.createKnowledgeManager({
    ipcMain,
    dialog,
    shell,
    getMainWindow: () => mainWindow,
    dataDir: store.dir,
    configPath: path.join(store.dir, 'knowledge-prefs.json'),
  });
  knowledgeMgr.registerIpc();
  registerWorkbenchProtocol();
  trayMgr = trayManager.createTrayManager({
    app,
    BrowserWindow,
    Tray,
    Menu,
    nativeImage,
    ipcMain,
    screen,
    iconPath: path.join(__dirname, 'assets', 'app-icon.png'),
    preloadPath: path.join(__dirname, 'src', 'tray', 'preload.js'),
    htmlPath: path.join(__dirname, 'src', 'tray', 'index.html'),
    panelHtmlPath: path.join(__dirname, 'src', 'tray', 'panel.html'),
    prefsPath: path.join(store.dir, 'tray-prefs.json'),
    getMainWindow: () => mainWindow,
    onShowMain: showMainWindow,
    onQuit: requestQuit,
  });
  trayMgr.registerIpc();
  trayMgr.createTray();
  createWindow();
  // 会议开始/结束监测（窗口信号；只推送事件，不落盘；用户确认后才建会议；未聚焦时托盘气泡提示）
  meetingWatch.start({
    onEvent: (evt) => {
      console.log('[meeting-watch] ' + ((evt && evt.type) || '') + ' ' + ((evt && evt.platform) || ''));
      if (!mainWindow || mainWindow.isDestroyed()) return;
      const viaBalloon = !!(evt && evt.type === 'start' && !mainWindow.isFocused() && meetingHint.onEvent(evt));
      mainWindow.webContents.send('wb-meeting-watch:event', viaBalloon ? Object.assign({}, evt, { viaBalloon: true }) : evt);
      if (evt && evt.type === 'start' && !mainWindow.isFocused()) mainWindow.flashFrame(true);
    },
    onError: (msg) => console.warn('[meeting-watch] ' + msg),
  });

  app.on('activate', () => {
    if (!mainWindow || mainWindow.isDestroyed()) createWindow();
    else showMainWindow();
  });
});

app.on('before-quit', () => {
  isQuitting = true;
  meetingWatch.stop();
  if (trayMgr) trayMgr.dispose();
});

app.on('window-all-closed', () => {
  if (isQuitting) app.quit();
});
