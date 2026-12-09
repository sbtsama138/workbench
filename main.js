'use strict';

/**
 * 工作台主进程
 * 职责边界：窗口生命周期 + 数据读写通道。
 * 不承载任何业务逻辑；业务全部在渲染层由模块 + 总线完成。
 */

const { app, BrowserWindow, ipcMain, Menu, screen } = require('electron');
const path = require('node:path');
const createStore = require('./lib/store');

const APP_TITLE = '工作台';

app.setAppUserModelId('com.su.workbench');

// ---------- 单实例 ----------
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
}

let mainWindow = null;
let store = null;

function registerIpc() {
  store = createStore.init(app);

  ipcMain.handle('store:load', () => store.load());

  ipcMain.handle('store:save', (_evt, payload) => store.save(payload));
}

// ---------- 窗口 ----------
function createWindow() {
  // 按实际工作区取窗口尺寸，避免在缩放屏上过小或超出屏幕
  const workArea = screen.getPrimaryDisplay().workAreaSize;
  const width = Math.min(1520, Math.max(1080, Math.round(workArea.width * 0.94)));
  const height = Math.min(980, Math.max(700, Math.round(workArea.height * 0.94)));

  mainWindow = new BrowserWindow({
    width,
    height,
    minWidth: 1080,
    minHeight: 700,
    title: APP_TITLE,
    backgroundColor: '#f6f7f9',
    show: true,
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

  mainWindow.removeMenu();
  mainWindow.setMenuBarVisibility(false);

  mainWindow.loadFile(path.join(__dirname, 'src', 'index.html'));

  // F12 开发者工具（保留，便于排查问题）
  mainWindow.webContents.on('before-input-event', (event, input) => {
    if (input.key === 'F12' && input.type === 'keyDown') {
      mainWindow.webContents.toggleDevTools();
      event.preventDefault();
    }
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

app.on('second-instance', () => {
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  }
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
