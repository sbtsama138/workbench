'use strict';

const { contextBridge, ipcRenderer } = require('electron');

/**
 * 渲染层与主进程之间唯一的通道。
 * 只暴露数据读写，不暴露任何 Node 能力。
 */
contextBridge.exposeInMainWorld('wbHost', {
  load: () => ipcRenderer.invoke('store:load'),
  save: (data) => ipcRenderer.invoke('store:save', data),
  platform: process.platform,
});
