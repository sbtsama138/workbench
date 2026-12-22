'use strict';

const { contextBridge, ipcRenderer } = require('electron');

/**
 * 悬浮球专用 preload：只暴露待办快照读取、展开/收起、拖动与快捷新增，不暴露文件能力。
 */
contextBridge.exposeInMainWorld('wbTrayBall', {
  ready: () => ipcRenderer.invoke('tray:ball-ready'),
  expand: (mode) => ipcRenderer.invoke('tray:ball-expand', mode),
  collapse: () => ipcRenderer.invoke('tray:ball-collapse'),
  dragStart: () => ipcRenderer.send('tray:ball-drag-start'),
  dragEnd: () => ipcRenderer.invoke('tray:ball-drag-end'),
  addTodo: (text) => ipcRenderer.invoke('tray:add-todo', text),
  showMenu: () => ipcRenderer.send('tray:ball-menu'),
  onTodos: (cb) => {
    if (typeof cb !== 'function') return;
    ipcRenderer.on('tray:todos', (_evt, list) => {
      try {
        cb(list);
      } catch (_) {}
    });
  },
});
