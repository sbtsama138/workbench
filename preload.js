'use strict';

const { contextBridge, ipcRenderer, webUtils } = require('electron');

/**
 * 渲染层与主进程之间唯一的通道。
 * 只暴露数据读写，不暴露任何 Node 能力。
 */
contextBridge.exposeInMainWorld('wbHost', {
  load: () => ipcRenderer.invoke('store:load'),
  save: (data) => ipcRenderer.invoke('store:save', data),
  platform: process.platform,
});

/**
 * 项目管理模块的宿主能力（文件层，实现在 lib/project-fs.js）。
 * 一一对应 main.js 的 wb-project:* 通道。
 *
 * getDroppedPath：Electron 32 起拖拽事件不再补 file.path，只能用 webUtils.getPathForFile，
 * 且必须在 preload 里调用后再经 contextBridge 交给渲染层。同步返回，取不到返回空串。
 */
contextBridge.exposeInMainWorld('wbProject', {
  pickDirectory: () => ipcRenderer.invoke('wb-project:pick-directory'),
  createTree: (rootPath) => ipcRenderer.invoke('wb-project:create-tree', rootPath),
  templateDirs: () => ipcRenderer.invoke('wb-project:template-dirs'),
  // 选目录 + 扫描为标准目录树（主进程完成，渲染层拿不到任意路径扫描能力）
  pickTreeFolder: () => ipcRenderer.invoke('wb-tree:pick-folder'),
  // 默认目录树种子（id/name/dirs 来自主进程 assets 模板）
  defaultTreeSeed: () => ipcRenderer.invoke('wb-tree:default-seed'),
  ensureIndex: (dirPath, indexName, title, prevTitle) =>
    ipcRenderer.invoke('wb-project:ensure-index', dirPath, indexName, title, prevTitle),
  appendEntry: (dirPath, indexName, fileName, stamp, title) =>
    ipcRenderer.invoke('wb-project:append-entry', dirPath, indexName, fileName, stamp, title),
  readHistory: (dirPath, indexName) => ipcRenderer.invoke('wb-project:read-history', dirPath, indexName),
  readProjectIndex: (rootPath) => ipcRenderer.invoke('wb-project:read-project-index', rootPath),
  writeProjectIndex: (rootPath, sections, opts) =>
    ipcRenderer.invoke('wb-project:write-project-index', rootPath, sections, opts),
  moveFiles: (dirPath, filePaths, options) =>
    ipcRenderer.invoke('wb-project:move-files', dirPath, filePaths, options),
  trashIndex: (dirPath, indexName) => ipcRenderer.invoke('wb-project:trash-index', dirPath, indexName),
  openPath: (dirPath) => ipcRenderer.invoke('wb-project:open-path', dirPath),
  pathInfo: (targetPath) => ipcRenderer.invoke('wb-project:path-info', targetPath),
  // 批量探测相对目录是否已有文件（只返回 files/empty/missing/error 状态数组）
  dirsHaveFiles: (rootPath, relPaths) => ipcRenderer.invoke('wb-project:dirs-have-files', rootPath, relPaths),
  getDroppedPath: (file) => {
    try {
      return webUtils.getPathForFile(file) || '';
    } catch (_) {
      return '';
    }
  },
});

/**
 * 设置文件导出 / 导入（实现在 lib/settings-io.js）。
 * 渲染层只传文本或取回文本，目标路径由主进程对话框决定。
 */
contextBridge.exposeInMainWorld('wbSettings', {
  exportFile: (text) => ipcRenderer.invoke('wb-settings:export', text),
  importFile: () => ipcRenderer.invoke('wb-settings:import'),
});

/**
 * 托盘 / 悬浮球桥接（主进程实现见 lib/tray-manager.js）。
 * 只暴露待办快照上行与新增请求应答，不暴露任何文件或任意 IPC 能力。
 */
contextBridge.exposeInMainWorld('wbTray', {
  pushTodos: (todos) => ipcRenderer.send('tray:renderer-todos', todos),
  respondAdd: (payload) => ipcRenderer.send('tray:add-response', payload),
  onAddRequest: (cb) => {
    if (typeof cb !== 'function') return;
    ipcRenderer.on('tray:add-request', (_evt, payload) => {
      try {
        cb(payload);
      } catch (err) {
        console.error('[tray] 新增待办处理异常', err);
      }
    });
  },
});
