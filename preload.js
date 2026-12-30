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
  // 外观主题同步：渲染层告知窗口底色、右上角按钮区底色与符号色（仅主窗口生效）
  setTheme: (payload) => ipcRenderer.send('theme:sync', payload),
});

/**
 * 项目管理模块的宿主能力（文件层，实现在 lib/project-fs.js）。
 * 一一对应 main.js 的 wb-project:* 通道。
 *
 * getDroppedPath：Electron 32 起拖拽事件不再补 file.path，只能用 webUtils.getPathForFile，
 * 且必须在 preload 里调用后再经 contextBridge 交给渲染层。同步返回，取不到返回空串。
 */
/**
 * 主窗口自绘顶栏的窗口按钮（主进程 lib/window-controls.js）：
 * 最小化 / 最大化还原 / 关闭到托盘，并接收最大化状态变化。
 */
contextBridge.exposeInMainWorld('wbWindow', {
  minimize: () => ipcRenderer.send('wb-window:minimize'),
  toggleMaximize: () => ipcRenderer.send('wb-window:toggle-maximize'),
  close: () => ipcRenderer.send('wb-window:close'),
  onMaximizedChange: (cb) => {
    if (typeof cb !== 'function') return function () {};
    const listener = (_evt, on) => {
      try { cb(!!on); } catch (_) {}
    };
    ipcRenderer.on('wb-window:maximized', listener);
    return () => ipcRenderer.removeListener('wb-window:maximized', listener);
  },
});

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
  getUpgradeReport: () => ipcRenderer.invoke('wb-project:get-upgrade-report'),
  ackUpgradeReport: () => ipcRenderer.invoke('wb-project:ack-upgrade-report'),
  writeProjectIndex: (rootPath, sections, opts) =>
    ipcRenderer.invoke('wb-project:write-project-index', rootPath, sections, opts),
  moveFiles: (dirPath, filePaths, options) =>
    ipcRenderer.invoke('wb-project:move-files', dirPath, filePaths, options),
  trashIndex: (dirPath, indexName) => ipcRenderer.invoke('wb-project:trash-index', dirPath, indexName),
  openPath: (dirPath) => ipcRenderer.invoke('wb-project:open-path', dirPath),
  pathInfo: (targetPath) => ipcRenderer.invoke('wb-project:path-info', targetPath),
  // 批量探测相对目录是否已有文件（只返回 files/empty/missing/error 状态数组）
  dirsHaveFiles: (rootPath, relPaths, options) => ipcRenderer.invoke('wb-project:dirs-have-files', rootPath, relPaths, options),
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

/*
 * 知识库 / Obsidian 桥接（主进程实现见 lib/knowledge-manager.js）。
 * 渲染层只传数据快照与知识库内的笔记路径；路径校验、写盘与打开都在主进程完成。
 * main.js 创建主窗口时用 --wb-knowledge 标记开启；测试/冒烟自建窗口不带标记时不暴露，
 * knowledge-bridge 会静默跳过，避免向未注册该通道的测试主进程发 IPC。
 */
if (process.argv.indexOf('--wb-knowledge') !== -1) {
  contextBridge.exposeInMainWorld('wbKnowledge', {
    getConfig: () => ipcRenderer.invoke('wb-knowledge:get-config'),
    pickVault: () => ipcRenderer.invoke('wb-knowledge:pick-vault'),
    setConfig: (patch) => ipcRenderer.invoke('wb-knowledge:set-config', patch),
    registerVault: () => ipcRenderer.invoke('wb-knowledge:register-vault'),
    detect: () => ipcRenderer.invoke('wb-knowledge:detect'),
    sync: (data) => ipcRenderer.invoke('wb-knowledge:sync', data),
    createMyNote: (payload) => ipcRenderer.invoke('wb-knowledge:create-my-note', payload),
    resolveProtected: (rel, action) => ipcRenderer.invoke('wb-knowledge:resolve-protected', rel, action),
    openNote: (notePath) => ipcRenderer.invoke('wb-knowledge:open-note', notePath),
    pickStandardDir: () => ipcRenderer.invoke('wb-knowledge:pick-standard-dir'),
    scanStandardParts: () => ipcRenderer.invoke('wb-knowledge:scan-standard-parts'),
    writeStandardIds: (list) => ipcRenderer.invoke('wb-knowledge:write-standard-ids', list),
    createStandardCategory: (name) => ipcRenderer.invoke('wb-knowledge:create-standard-category', name),
    organizeStandardFiles: (payload) => ipcRenderer.invoke('wb-knowledge:organize-standard-files', payload),
    flattenStandardPart: (payload) => ipcRenderer.invoke('wb-knowledge:flatten-standard-part', payload),
    pickStandardSource: (mode) => ipcRenderer.invoke('wb-knowledge:pick-standard-source', mode),
    inspectStandardSource: (paths) => ipcRenderer.invoke('wb-knowledge:inspect-standard-source', paths),
    intakeStandardPart: (payload) => ipcRenderer.invoke('wb-knowledge:intake-standard-part', payload),
    fixStandardPart: (payload) => ipcRenderer.invoke('wb-knowledge:fix-standard-part', payload),
    trashStandardPath: (absPath) => ipcRenderer.invoke('wb-knowledge:trash-standard-path', absPath),
    getOpenTarget: () => ipcRenderer.invoke('wb-knowledge:get-open-target'),
    onOpenTarget: (cb) => {
      if (typeof cb !== 'function') return;
      ipcRenderer.on('wb-knowledge:open-target', (_evt, target) => {
        try {
          cb(target);
        } catch (err) {
          console.error('[knowledge] 回跳处理异常', err);
        }
      });
    },
  });
}

/**
 * 文件档案库（主进程实现见 lib/asset-manager.js）：版本、关联、关键词检索。
 * 只接收结构化参数，路径扫描范围由渲染层传入的项目目录决定，实际读写全在主进程完成。
 */
contextBridge.exposeInMainWorld('wbAssets', {
  scan: (projects) => ipcRenderer.invoke('wb-assets:scan', projects),
  bump: (assetId, note) => ipcRenderer.invoke('wb-assets:bump', assetId, note),
  restore: (assetId, version) => ipcRenderer.invoke('wb-assets:restore', assetId, version),
  addRef: (input) => ipcRenderer.invoke('wb-assets:ref-add', input),
  removeRef: (refId) => ipcRenderer.invoke('wb-assets:ref-remove', refId),
  catchUpRef: (refId) => ipcRenderer.invoke('wb-assets:ref-catchup', refId),
  markProjectDeleted: (projectId) => ipcRenderer.invoke('wb-assets:mark-project-deleted', projectId),
  purgeProject: (projectId) => ipcRenderer.invoke('wb-assets:purge-project', projectId),
  cleanupDeleted: () => ipcRenderer.invoke('wb-assets:cleanup-deleted'),
  reveal: (assetId) => ipcRenderer.invoke('wb-assets:reveal', assetId),
});

/**
 * 会议纪要导出（主进程实现见 lib/meeting-io.js）：只传文本与默认文件名，保存位置由主进程对话框决定。
 */
contextBridge.exposeInMainWorld('wbCalendar', {
  exportMeeting: (payload) => ipcRenderer.invoke('wb-calendar:export-meeting', payload),
  exportMeetings: (payload) => ipcRenderer.invoke('wb-calendar:export-meetings', payload),
  // 会议参会人截图识别（主进程实现见 lib/meeting-ocr.js）：只回传截图与识别文本行，不落盘
  ocrCapture: () => ipcRenderer.invoke('wb-calendar:ocr-capture'),
  ocrRecognize: (payload) => ipcRenderer.invoke('wb-calendar:ocr-recognize', payload),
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

/**
 * 会议开始/结束监测事件（主进程 lib/meeting-watch.js）：只推送检测事件，不落盘、不写数据。
 * onEvent 返回取消订阅函数。
 */
contextBridge.exposeInMainWorld('wbMeetingWatch', {
  onEvent: (cb) => {
    if (typeof cb !== 'function') return function () {};
    const listener = (_evt, payload) => {
      try {
        cb(payload);
      } catch (err) {
        console.error('[meeting-watch] 回调异常', err);
      }
    };
    ipcRenderer.on('wb-meeting-watch:event', listener);
    return () => ipcRenderer.removeListener('wb-meeting-watch:event', listener);
  },
  // 托盘气泡点击（主窗口未聚焦时）→ 主进程通知直接记录会议：打开添加会议并预填
  onRecord: (cb) => {
    if (typeof cb !== 'function') return function () {};
    const listener = (_evt, payload) => {
      try {
        cb(payload);
      } catch (err) {
        console.error('[meeting-watch] record 回调异常', err);
      }
    };
    ipcRenderer.on('wb-meeting-watch:record', listener);
    return () => ipcRenderer.removeListener('wb-meeting-watch:record', listener);
  },
});
