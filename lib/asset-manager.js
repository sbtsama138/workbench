'use strict';

/**
 * 文件档案库 · 主进程 IPC 薄封装（wb-assets:*）
 * 只接受主窗口调用；业务与落盘全在 lib/asset-store.js。
 */
const { createAssetStore } = require('./asset-store');

function createAssetManager(opts) {
  const o = opts || {};
  const store = createAssetStore({ dataDir: o.dataDir });
  const ipcMain = o.ipcMain;

  function isMain(evt) {
    const win = typeof o.getMainWindow === 'function' ? o.getMainWindow() : null;
    return !!(win && !win.isDestroyed() && evt && evt.sender === win.webContents);
  }
  function handle(channel, fn) {
    ipcMain.handle(channel, async function (evt) {
      if (!isMain(evt)) return { ok: false, error: '仅主窗口可操作' };
      try {
        return await fn.apply(null, Array.prototype.slice.call(arguments, 1));
      } catch (err) {
        return { ok: false, error: (err && err.message) || '操作失败' };
      }
    });
  }

  handle('wb-assets:scan', function (projects) {
    return store.scan(projects);
  });
  handle('wb-assets:bump', function (assetId, note) {
    return store.bump(assetId, note);
  });
  handle('wb-assets:restore', function (assetId, version) {
    return store.restore(assetId, version);
  });
  handle('wb-assets:ref-add', function (input) {
    return store.addRef(input);
  });
  handle('wb-assets:ref-remove', function (refId) {
    return store.removeRef(refId);
  });
  handle('wb-assets:ref-catchup', function (refId) {
    return store.catchUpRef(refId);
  });
  handle('wb-assets:mark-project-deleted', function (projectId) {
    return store.markProjectDeleted(projectId);
  });
  handle('wb-assets:purge-project', function (projectId) {
    return store.purgeProject(projectId);
  });
  handle('wb-assets:cleanup-deleted', function () {
    return store.cleanupDeleted();
  });
  handle('wb-assets:reveal', async function (assetId) {
    const loc = await store.assetLocation(assetId);
    if (!loc || !loc.ok) return loc || { ok: false, error: '文件不存在' };
    if (!loc.exists) return { ok: false, error: '原位置已找不到该文件，可在详情里取回旧版' };
    if (o.shell && typeof o.shell.showItemInFolder === 'function') o.shell.showItemInFolder(loc.path);
    return { ok: true };
  });

  return { store: store };
}

module.exports = { createAssetManager };
