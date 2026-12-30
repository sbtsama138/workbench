'use strict';

/**
 * 主窗口自绘标题栏的窗口按钮控制（最小化 / 最大化还原 / 关闭到托盘）。
 * 主窗口已去掉系统标题栏与右上角原生按钮（frame:false），顶栏三个按钮由渲染层自绘；
 * 这里只接受主窗口 webContents 发来的请求，不做其他窗口管理。
 * 对外：attach(ipcMain, getWindow) / watch(win) 把最大化状态同步给渲染层。
 */
function senderOk(evt, win) {
  return !!win && !win.isDestroyed() && evt && evt.sender === win.webContents;
}

function attach(ipcMain, getWindow) {
  ipcMain.on('wb-window:minimize', function (evt) {
    const w = getWindow && getWindow();
    if (senderOk(evt, w) && typeof w.minimize === 'function') w.minimize();
  });
  ipcMain.on('wb-window:toggle-maximize', function (evt) {
    const w = getWindow && getWindow();
    if (!senderOk(evt, w)) return;
    if (w.isMaximized()) w.unmaximize();
    else w.maximize();
  });
  ipcMain.on('wb-window:close', function (evt) {
    const w = getWindow && getWindow();
    if (senderOk(evt, w) && typeof w.close === 'function') w.close();
  });
}

function watch(win) {
  if (!win) return;
  const send = function () {
    if (win.isDestroyed()) return;
    try {
      win.webContents.send('wb-window:maximized', !!win.isMaximized());
    } catch (_) {}
  };
  win.on('maximize', send);
  win.on('unmaximize', send);
  if (win.webContents && typeof win.webContents.on === 'function') win.webContents.on('did-finish-load', send);
}

module.exports = { attach: attach, watch: watch };
