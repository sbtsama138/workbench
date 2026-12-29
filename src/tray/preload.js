'use strict';

const { contextBridge, ipcRenderer } = require('electron');

/**
 * 悬浮球 / 待办面板共用 preload：只暴露球窗交互、面板状态与快捷新增，不暴露文件能力。
 */
contextBridge.exposeInMainWorld('wbTrayBall', {
  ready: () => ipcRenderer.invoke('tray:ball-ready'),
  expand: (mode) => ipcRenderer.invoke('tray:ball-expand', mode),
  collapse: () => ipcRenderer.invoke('tray:ball-collapse'),
  dragStart: () => ipcRenderer.send('tray:ball-drag-start'),
  dragEnd: () => ipcRenderer.invoke('tray:ball-drag-end'),
  addTodo: (text) => ipcRenderer.invoke('tray:add-todo', text),
  showMenu: () => ipcRenderer.send('tray:ball-menu'),
  ballHover: (active) => ipcRenderer.send('tray:ball-hover', active === true),
  onState: (cb) => {
    if (typeof cb !== 'function') return;
    ipcRenderer.on('tray:ball-state', (_evt, st) => {
      try { cb(st); } catch (_) {}
    });
  },
  panelReady: () => ipcRenderer.invoke('tray:panel-ready'),
  panelShown: () => ipcRenderer.send('tray:panel-shown'),
  panelHover: (active) => ipcRenderer.send('tray:panel-hover', active === true),
  onPanelMode: (cb) => {
    if (typeof cb !== 'function') return;
    ipcRenderer.on('tray:panel-mode', (_evt, st) => {
      try { cb(st); } catch (_) {}
    });
  },
  onTodos: (cb) => {
    if (typeof cb !== 'function') return;
    ipcRenderer.on('tray:todos', (_evt, list) => {
      try { cb(list); } catch (_) {}
    });
  },
});
