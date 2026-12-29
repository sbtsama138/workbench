'use strict';

/**
 * 记忆宫殿 · Obsidian 衔接（纯 Node，可注入测试）
 * ---------------------------------------------------------------
 * - 检测本机 Obsidian 安装位置；
 * - 首次把记忆宫殿文件夹登记到 Obsidian 仓库列表（%APPDATA%\Obsidian\obsidian.json，仅在 Obsidian 未运行时写入并先备份）；
 * - 生成 obsidian://open?path=... 跳转链接；
 * - 解析应用自带的 workbench://project/<id> 回跳链接。
 */
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');

function defaultObsidianConfigPath(env) {
  const e = env || process.env;
  if (process.platform === 'win32') {
    const appData = e.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
    return path.join(appData, 'Obsidian', 'obsidian.json');
  }
  if (process.platform === 'darwin') {
    return path.join(os.homedir(), 'Library', 'Application Support', 'obsidian', 'obsidian.json');
  }
  return path.join(e.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'obsidian', 'obsidian.json');
}

function detectObsidian(env, exists) {
  const e = env || process.env;
  const has = typeof exists === 'function' ? exists : fs.existsSync;
  const candidates = [];
  if (e.LOCALAPPDATA) {
    candidates.push(path.join(e.LOCALAPPDATA, 'Obsidian', 'Obsidian.exe'));
    candidates.push(path.join(e.LOCALAPPDATA, 'Programs', 'Obsidian', 'Obsidian.exe'));
  }
  if (e.ProgramFiles) candidates.push(path.join(e.ProgramFiles, 'Obsidian', 'Obsidian.exe'));
  if (e['ProgramFiles(x86)']) candidates.push(path.join(e['ProgramFiles(x86)'], 'Obsidian', 'Obsidian.exe'));
  for (const p of candidates) {
    try {
      if (has(p)) return { found: true, exePath: p };
    } catch (_) {}
  }
  return { found: false, exePath: '' };
}

function isObsidianRunning(runner) {
  if (process.platform !== 'win32' && !runner) return false;
  try {
    const exec = typeof runner === 'function' ? runner : execFileSync;
    const out = exec('tasklist', ['/FI', 'IMAGENAME eq Obsidian.exe', '/NH'], { windowsHide: true, timeout: 2500 });
    return /Obsidian\.exe/i.test(String(out || ''));
  } catch (_) {
    return false;
  }
}

function pathKey(p) {
  const s = path.resolve(String(p || '')).replace(/[\\/]+$/, '');
  return process.platform === 'win32' ? s.toLowerCase() : s;
}

/** 只读检查：记忆宫殿路径是否已登记在 obsidian.json 里 */
function isVaultRegistered(configPath, vaultPath) {
  if (!configPath || !vaultPath) return false;
  try {
    const data = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    const vaults = data && data.vaults && typeof data.vaults === 'object' ? data.vaults : {};
    const target = pathKey(vaultPath);
    return Object.keys(vaults).some(function (id) {
      const v = vaults[id];
      return v && typeof v.path === 'string' && pathKey(v.path) === target;
    });
  } catch (_) {
    return false;
  }
}

/** 把记忆宫殿路径登记进 obsidian.json；已登记则直接返回其 id */
function registerVault(opts) {
  const o = opts || {};
  const configPath = o.configPath || '';
  const vaultPath = o.vaultPath ? path.resolve(o.vaultPath) : '';
  if (!configPath || !vaultPath) return { ok: false, reason: 'invalid' };
  if (o.running) return { ok: false, reason: 'running' };
  if (!fs.existsSync(configPath)) return { ok: false, reason: 'no-config' };
  let data = null;
  try {
    data = JSON.parse(fs.readFileSync(configPath, 'utf8'));
  } catch (_) {
    return { ok: false, reason: 'bad-config' };
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return { ok: false, reason: 'bad-config' };
  if (!data.vaults || typeof data.vaults !== 'object' || Array.isArray(data.vaults)) data.vaults = {};
  const target = pathKey(vaultPath);
  for (const id of Object.keys(data.vaults)) {
    const v = data.vaults[id];
    if (v && typeof v.path === 'string' && pathKey(v.path) === target) {
      return { ok: true, existed: true, vaultId: id };
    }
  }
  const id = crypto.randomBytes(8).toString('hex');
  data.vaults[id] = { path: vaultPath, ts: Date.now() };
  try {
    fs.copyFileSync(configPath, configPath + '.wb-backup');
    const tmp = configPath + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(data), 'utf8');
    fs.renameSync(tmp, configPath);
  } catch (e) {
    return { ok: false, reason: 'write-failed', error: (e && e.message) || '' };
  }
  return { ok: true, existed: false, vaultId: id };
}

/** Obsidian 跳转链接：绝对路径转正斜杠后整体编码 */
function buildObsidianUri(notePath) {
  const normalized = String(notePath || '').replace(/\\/g, '/');
  return 'obsidian://open?path=' + encodeURIComponent(normalized);
}

function buildWorkbenchUri(projectId) {
  return 'workbench://project/' + encodeURIComponent(String(projectId || ''));
}

/** 解析 workbench://project/<id>（支持从命令行参数数组里找） */
function parseWorkbenchUri(url) {
  const raw = String(url || '').trim().replace(/^["']|["']$/g, '');
  const m = /^workbench:\/\/project\/([^/?#]+)/i.exec(raw);
  if (!m) return null;
  let id = '';
  try {
    id = decodeURIComponent(m[1]);
  } catch (_) {
    return null;
  }
  id = id.trim();
  return id ? { type: 'project', projectId: id } : null;
}

function extractOpenTarget(argv) {
  const list = Array.isArray(argv) ? argv : [];
  for (const arg of list) {
    const target = parseWorkbenchUri(arg);
    if (target) return target;
  }
  return null;
}

module.exports = {
  defaultObsidianConfigPath,
  detectObsidian,
  isObsidianRunning,
  isVaultRegistered,
  registerVault,
  buildObsidianUri,
  buildWorkbenchUri,
  parseWorkbenchUri,
  extractOpenTarget,
};
