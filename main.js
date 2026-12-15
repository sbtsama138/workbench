'use strict';

/**
 * 工作台主进程
 * 职责边界：窗口生命周期 + 数据读写通道。
 * 不承载任何业务逻辑；业务全部在渲染层由模块 + 总线完成。
 */

const { app, BrowserWindow, ipcMain, Menu, screen } = require('electron');
const path = require('node:path');
const createStore = require('./lib/store');
const projectFs = require('./lib/project-fs');
const projectIndex = require('./lib/project-index');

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

// ready-to-show 在少数启动中不会触发（实测约 15%）。窗口以 show:false 创建、
// 只在该事件里 show 的话会永久隐藏；隐藏实例还占着单实例锁，之后每次双击都静默退出。
// 因此显示走多条路径，任一到达即可，且用 isVisible 保证幂等。
function revealWindow(win) {
  const target = win || mainWindow;
  if (!target || target.isDestroyed()) return;
  if (target.isVisible()) return;
  target.show();
}

function registerIpc() {
  store = createStore.init(app);

  ipcMain.handle('store:load', () => store.load());

  ipcMain.handle('store:save', (_evt, payload) => store.save(payload));

  // ---------- 项目管理（文件层，见 lib/project-fs.js） ----------
  // 统一前缀 wb-project:*，preload 侧一一对应 window.wbProject
  ipcMain.handle('wb-project:pick-directory', (evt) =>
    projectFs.pickDirectory(BrowserWindow.fromWebContents(evt.sender))
  );
  ipcMain.handle('wb-project:create-tree', (_evt, rootPath) => projectFs.createTree(rootPath));
  ipcMain.handle('wb-project:template-dirs', () => projectFs.templateDirs());
  ipcMain.handle('wb-project:ensure-index', (_evt, dirPath, indexName, title, prevTitle) =>
    projectFs.ensureIndex(dirPath, indexName, title, prevTitle)
  );
  ipcMain.handle('wb-project:append-entry', (_evt, dirPath, indexName, fileName, stamp, title) =>
    projectFs.appendEntry(dirPath, indexName, fileName, stamp, title)
  );
  ipcMain.handle('wb-project:read-history', (_evt, dirPath, indexName) =>
    projectFs.readHistory(dirPath, indexName)
  );
  // 项目级索引 md（<项目根>/.work/项目索引.md），实现在 lib/project-index.js
  ipcMain.handle('wb-project:read-project-index', (_evt, rootPath) => projectIndex.readIndex(rootPath));
  ipcMain.handle('wb-project:write-project-index', (_evt, rootPath, sections, opts) =>
    projectIndex.writeIndex(rootPath, sections, opts)
  );
  ipcMain.handle('wb-project:move-files', (_evt, dirPath, filePaths, options) =>
    projectFs.moveFiles(dirPath, filePaths, options)
  );
  ipcMain.handle('wb-project:trash-index', (_evt, dirPath, indexName) =>
    projectFs.trashIndex(dirPath, indexName)
  );
  ipcMain.handle('wb-project:open-path', (_evt, dirPath) => projectFs.openPath(dirPath));
  ipcMain.handle('wb-project:path-info', (_evt, targetPath) => projectFs.pathInfo(targetPath));
}

// ---------- 窗口 ----------
function createWindow() {
  // 按实际工作区取窗口尺寸，避免在缩放屏上过小或超出屏幕
  const workArea = screen.getPrimaryDisplay().workAreaSize;
  const width = Math.min(1520, Math.max(1080, Math.round(workArea.width * 0.94)));
  const height = Math.min(980, Math.max(700, Math.round(workArea.height * 0.94)));

  const win = new BrowserWindow({
    width,
    height,
    minWidth: 1080,
    minHeight: 700,
    title: APP_TITLE,
    // 开发期窗口与任务栏也用应用图标；打包后的 exe 图标由 pack.js 的 icon 决定
    icon: path.join(__dirname, 'build', 'icon.ico'),
    backgroundColor: '#f6f7f9',
    show: false,
    autoHideMenuBar: true,
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#ffffff', symbolColor: '#5b6675', height: 54 },
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      spellcheck: false,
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

  win.on('closed', () => {
    clearTimeout(fallbackTimer);
    if (mainWindow === win) mainWindow = null;
  });
}

app.on('second-instance', () => {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createWindow();
    return;
  }
  if (mainWindow.isMinimized()) mainWindow.restore();
  // 隐藏窗口（从未显示过或被隐藏）focus 无效，必须显式 show 才能被找回
  revealWindow(mainWindow);
  mainWindow.focus();
});

app.whenReady().then(() => {
  Menu.setApplicationMenu(null);
  registerIpc();
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  app.quit();
});
