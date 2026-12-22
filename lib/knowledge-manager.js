'use strict';

/**
 * 知识库 · 主进程管理器
 * ---------------------------------------------------------------
 * 负责 wb-knowledge:* IPC、knowledge-prefs.json 读写、同步串行队列与 Obsidian 打开。
 * 数据快照由渲染层传入（唯一写入口仍是 storage.update），这里只把快照生成笔记写进仓库。
 * 只有主窗口 sender 能调用这些通道；Electron 依赖全部由 main.js 注入，便于临时目录测试。
 */
const fs = require('node:fs');
const path = require('node:path');
const Vault = require('./knowledge-vault');
const Obs = require('./knowledge-obsidian');
const Std = require('./standard-parts');

function createKnowledgeManager(opts) {
  const o = opts || {};
  const ipcMain = o.ipcMain;
  const dialog = o.dialog;
  const shell = o.shell;
  const env = o.env || process.env;
  const configFile = o.configPath || path.join(o.dataDir || '', Vault.CONFIG_FILE);

  let config = Vault.loadConfig(configFile);
  let lastResult = null;
  let chain = Promise.resolve();

  function obsidianConfigPath() {
    return Obs.defaultObsidianConfigPath(env);
  }
  function isMain(evt) {
    const mw = typeof o.getMainWindow === 'function' ? o.getMainWindow() : null;
    if (!mw || mw.isDestroyed()) return false;
    return !!evt && evt.sender === mw.webContents;
  }
  function persist(next) {
    config = Vault.saveConfig(configFile, next);
    return config;
  }
  function tryRegister(vaultPath) {
    if (!vaultPath) return { ok: false, reason: 'empty' };
    const running = Obs.isObsidianRunning(o.runningProbe);
    return Obs.registerVault({ configPath: obsidianConfigPath(), vaultPath: vaultPath, running: running });
  }

  function registerIpc() {
    ipcMain.handle('wb-knowledge:get-config', (evt) => {
      if (!isMain(evt)) return { ok: false, error: '无权限' };
      config = Vault.loadConfig(configFile);
      const obs = Obs.detectObsidian(env);
      return {
        ok: true,
        config: config,
        obsidian: obs,
        vaultExists: !!config.vaultPath && fs.existsSync(config.vaultPath),
        vaultRegistered: !!config.vaultPath && Obs.isVaultRegistered(obsidianConfigPath(), config.vaultPath),
      };
    });

    ipcMain.handle('wb-knowledge:pick-vault', async (evt) => {
      if (!isMain(evt)) return { ok: false, error: '无权限' };
      const mw = typeof o.getMainWindow === 'function' ? o.getMainWindow() : null;
      const dlgOpts = { title: '选择或新建知识库文件夹', buttonLabel: '使用此文件夹', properties: ['openDirectory', 'createDirectory'] };
      const res = mw ? await dialog.showOpenDialog(mw, dlgOpts) : await dialog.showOpenDialog(dlgOpts);
      if (!res || res.canceled || !Array.isArray(res.filePaths) || !res.filePaths.length) return { ok: false, canceled: true };
      return { ok: true, vaultPath: res.filePaths[0] };
    });

    ipcMain.handle('wb-knowledge:set-config', (evt, patch) => {
      if (!isMain(evt)) return { ok: false, error: '无权限' };
      const src = patch && typeof patch === 'object' ? patch : {};
      const next = Object.assign({}, config);
      if (Object.prototype.hasOwnProperty.call(src, 'vaultPath')) {
        const raw = typeof src.vaultPath === 'string' ? src.vaultPath.trim() : '';
        if (raw) {
          const ensured = Vault.ensureVault(raw);
          if (!ensured.ok) return { ok: false, error: ensured.error || '知识库文件夹不可用' };
          if (path.resolve(raw) !== path.resolve(config.vaultPath || '.')) {
            next.projectFolders = {};
            next.lastSyncAt = 0;
          }
          next.vaultPath = ensured.vaultPath;
        } else {
          next.vaultPath = '';
          next.projectFolders = {};
          next.lastSyncAt = 0;
        }
      }
      if (Object.prototype.hasOwnProperty.call(src, 'autoSync')) next.autoSync = src.autoSync !== false;
      if (Object.prototype.hasOwnProperty.call(src, 'standardPartsPath')) {
        const raw = typeof src.standardPartsPath === 'string' ? src.standardPartsPath.trim() : '';
        if (raw) {
          const abs = path.resolve(raw);
          let isDirNow = false;
          try {
            isDirNow = fs.statSync(abs).isDirectory();
          } catch (_) {}
          if (!isDirNow) return { ok: false, error: '标准件库文件夹不存在或不可用' };
          next.standardPartsPath = abs;
        } else {
          next.standardPartsPath = '';
        }
      }
      const saved = persist(next);
      let registered = { ok: false, reason: 'empty' };
      if (saved.vaultPath) registered = tryRegister(saved.vaultPath);
      return {
        ok: true,
        config: saved,
        obsidian: Obs.detectObsidian(env),
        registered: registered,
        vaultRegistered: registered.ok === true,
      };
    });

    ipcMain.handle('wb-knowledge:register-vault', (evt) => {
      if (!isMain(evt)) return { ok: false, error: '无权限' };
      config = Vault.loadConfig(configFile);
      if (!config.vaultPath) return { ok: false, reason: 'empty' };
      const res = tryRegister(config.vaultPath);
      return Object.assign({ vaultRegistered: res.ok === true }, res);
    });

    ipcMain.handle('wb-knowledge:detect', (evt) => {
      if (!isMain(evt)) return { ok: false, error: '无权限' };
      return { ok: true, obsidian: Obs.detectObsidian(env) };
    });

    ipcMain.handle('wb-knowledge:sync', (evt, data) => {
      if (!isMain(evt)) return { ok: false, error: '无权限' };
      const run = () => {
        config = Vault.loadConfig(configFile);
        const res = Vault.syncVault(data, config, {});
        if (res && (res.ok || res.vaultPath || res.projectFolders)) {
          const merged = Object.assign({}, config, {
            projectFolders: res.projectFolders || config.projectFolders,
            lastSyncAt: Date.now(),
          });
          config = Vault.saveConfig(configFile, merged);
        }
        lastResult = res;
        return res;
      };
      const p = chain.then(run, run);
      chain = p.catch(() => {});
      return p;
    });

    ipcMain.handle('wb-knowledge:pick-standard-dir', async (evt) => {
      if (!isMain(evt)) return { ok: false, error: '无权限' };
      const mw = typeof o.getMainWindow === 'function' ? o.getMainWindow() : null;
      const dlgOpts = { title: '选择标准件库文件夹', buttonLabel: '使用此文件夹', properties: ['openDirectory', 'createDirectory'] };
      const res = mw ? await dialog.showOpenDialog(mw, dlgOpts) : await dialog.showOpenDialog(dlgOpts);
      if (!res || res.canceled || !Array.isArray(res.filePaths) || !res.filePaths.length) return { ok: false, canceled: true };
      return { ok: true, path: res.filePaths[0] };
    });

    ipcMain.handle('wb-knowledge:scan-standard-parts', (evt) => {
      if (!isMain(evt)) return { ok: false, error: '无权限' };
      config = Vault.loadConfig(configFile);
      if (!config.standardPartsPath) return { ok: false, error: '尚未设置标准件库文件夹', empty: true };
      return Std.scan(config.standardPartsPath);
    });

    ipcMain.handle('wb-knowledge:create-standard-category', (evt, name) => {
      if (!isMain(evt)) return { ok: false, error: '无权限' };
      config = Vault.loadConfig(configFile);
      return Std.createCategory(config.standardPartsPath, name);
    });

    ipcMain.handle('wb-knowledge:organize-standard-files', (evt, payload) => {
      if (!isMain(evt)) return { ok: false, error: '无权限' };
      config = Vault.loadConfig(configFile);
      return Std.organizeFiles(config.standardPartsPath, payload);
    });

    ipcMain.handle('wb-knowledge:flatten-standard-part', (evt, payload) => {
      if (!isMain(evt)) return { ok: false, error: '无权限' };
      config = Vault.loadConfig(configFile);
      return Std.flattenPart(config.standardPartsPath, payload);
    });

    ipcMain.handle('wb-knowledge:open-note', async (evt, notePath) => {
      if (!isMain(evt)) return { ok: false, error: '无权限' };
      config = Vault.loadConfig(configFile);
      if (!config.vaultPath) return { ok: false, error: '请先设置知识库文件夹' };
      const base = path.resolve(config.vaultPath);
      const abs = path.resolve(String(notePath || ''));
      const inVault = abs === base || abs.startsWith(base + path.sep);
      if (!inVault) return { ok: false, error: '只能打开知识库里的笔记' };
      if (!/\.md$/i.test(abs)) return { ok: false, error: '只能打开 Markdown 笔记' };
      if (!fs.existsSync(abs)) return { ok: false, error: '笔记文件不存在，请先同步知识库' };
      try {
        await Promise.resolve(shell.openExternal(Obs.buildObsidianUri(abs)));
        return { ok: true, uri: Obs.buildObsidianUri(abs) };
      } catch (e) {
        return { ok: false, error: '无法调用 Obsidian：' + ((e && e.message) || '未知错误') };
      }
    });
  }

  return {
    registerIpc: registerIpc,
    getConfig: () => config,
    getLastResult: () => lastResult,
    configFile: configFile,
  };
}

module.exports = { createKnowledgeManager };
