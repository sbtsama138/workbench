'use strict';

/**
 * 设置文件导出 / 导入 · 主进程文件能力
 * ---------------------------------------------------------------
 * 纯 Node 可测：fs / dialog / defaultDir / now 全部可注入；
 * 未注入 dialog 时才惰性 require('electron')，测试不会碰到 electron。
 * 不接收渲染层传来的路径：导出由主进程弹保存框选目标，导入由主进程弹打开框选源文件。
 *
 * 导出：渲染层传已校验序列化 JSON 文本 → 默认文档目录 workbench-settings-YYYYMMDD-HHmmss.json
 * 先写临时文件再 rename 替换，失败只清临时文件、不破坏已有目标。
 * 导入：限制 8MB（与渲染层 MAX_FILE_BYTES 统一）、明确拒绝 UTF-16、支持 UTF-8 BOM。
 */
const fs = require('node:fs');
const nodePath = require('node:path');
const os = require('node:os');

const MAX_FILE_BYTES = 8 * 1024 * 1024;

function pad2(n) {
  return String(n).padStart(2, '0');
}

function defaultFileName(date) {
  const d = date instanceof Date ? date : new Date();
  return (
    'workbench-settings-' +
    d.getFullYear() +
    pad2(d.getMonth() + 1) +
    pad2(d.getDate()) +
    '-' +
    pad2(d.getHours()) +
    pad2(d.getMinutes()) +
    pad2(d.getSeconds()) +
    '.json'
  );
}

function errorText(e, action) {
  const code = e && e.code ? String(e.code) : '';
  if (code === 'EACCES' || code === 'EPERM' || code === 'EROFS') return action + '失败：没有权限访问该位置';
  if (code === 'ENOENT') return action + '失败：文件或目录不存在';
  if (code === 'ENOSPC') return action + '失败：磁盘空间不足';
  if (code === 'EBUSY') return action + '失败：文件正被其它程序占用';
  const msg = e && e.message ? String(e.message) : '未知错误';
  return action + '失败：' + msg;
}

function byteLengthOf(text) {
  if (typeof Buffer !== 'undefined') return Buffer.byteLength(text, 'utf8');
  return new TextEncoder().encode(text).length;
}

function isCanceled(res) {
  return !res || res.canceled === true || !res.filePath;
}

function createSettingsIo(deps) {
  const d = deps || {};
  const f = d.fs || fs;
  const path = d.path || nodePath;
  const now = typeof d.now === 'function' ? d.now : () => new Date();

  function getDialog() {
    if (d.dialog) return d.dialog;
    try {
      const electron = d.electron || require('electron');
      return electron && electron.dialog ? electron.dialog : null;
    } catch (_) {
      return null;
    }
  }

  function defaultDir() {
    if (typeof d.defaultDir === 'string' && d.defaultDir) return d.defaultDir;
    try {
      const electron = d.electron || require('electron');
      if (electron && electron.app && typeof electron.app.getPath === 'function') {
        const docs = electron.app.getPath('documents');
        if (docs) return docs;
      }
    } catch (_) {
      /* 退回用户目录 */
    }
    try {
      return path.join(os.homedir(), 'Documents');
    } catch (_) {
      return os.tmpdir();
    }
  }

  async function exportFile(text, parentWindow) {
    if (typeof text !== 'string' || !text.trim()) return { ok: false, error: '导出内容为空，无法导出' };
    if (byteLengthOf(text) > MAX_FILE_BYTES) return { ok: false, error: '导出内容过大（超过 8MB）' };
    const dialog = getDialog();
    if (!dialog || typeof dialog.showSaveDialog !== 'function') {
      return { ok: false, error: '无法打开保存对话框' };
    }
    const options = {
      title: '导出设置',
      defaultPath: path.join(defaultDir(), defaultFileName(now())),
      filters: [{ name: 'JSON 文件', extensions: ['json'] }],
    };
    let res;
    try {
      res = parentWindow
        ? await dialog.showSaveDialog(parentWindow, options)
        : await dialog.showSaveDialog(options);
    } catch (e) {
      return { ok: false, error: errorText(e, '打开保存对话框') };
    }
    if (isCanceled(res)) return { canceled: true };
    let target = String(res.filePath);
    if (!path.extname(target)) target += '.json';
    const tmp = target + '.tmp-' + process.pid + '-' + Math.floor(Math.random() * 1e9);
    try {
      f.writeFileSync(tmp, text, 'utf8');
      f.renameSync(tmp, target);
    } catch (e) {
      try {
        f.unlinkSync(tmp);
      } catch (_) {
        /* 清理临时文件失败不掩盖原始错误 */
      }
      return { ok: false, error: errorText(e, '写入设置文件') };
    }
    return { ok: true, path: target };
  }

  async function importFile(parentWindow) {
    const dialog = getDialog();
    if (!dialog || typeof dialog.showOpenDialog !== 'function') {
      return { ok: false, error: '无法打开文件选择对话框' };
    }
    const options = {
      title: '导入设置',
      properties: ['openFile'],
      filters: [{ name: 'JSON 文件', extensions: ['json'] }],
    };
    let res;
    try {
      res = parentWindow
        ? await dialog.showOpenDialog(parentWindow, options)
        : await dialog.showOpenDialog(options);
    } catch (e) {
      return { ok: false, error: errorText(e, '打开文件选择对话框') };
    }
    if (!res || res.canceled || !Array.isArray(res.filePaths) || !res.filePaths.length) {
      return { canceled: true };
    }
    const file = String(res.filePaths[0]);
    let stat;
    try {
      stat = f.statSync(file);
    } catch (e) {
      return { ok: false, error: errorText(e, '读取设置文件') };
    }
    if (stat && typeof stat.isFile === 'function' && !stat.isFile()) {
      return { ok: false, error: '所选路径不是文件' };
    }
    if (stat && Number(stat.size) > MAX_FILE_BYTES) {
      return { ok: false, error: '文件过大：设置文件不能超过 8MB' };
    }
    let raw;
    try {
      raw = f.readFileSync(file);
    } catch (e) {
      return { ok: false, error: errorText(e, '读取设置文件') };
    }
    const buf = Buffer.isBuffer(raw) ? raw : Buffer.from(raw);
    if (buf.length > MAX_FILE_BYTES) return { ok: false, error: '文件过大：设置文件不能超过 8MB' };
    if (buf.length >= 2 && ((buf[0] === 0xff && buf[1] === 0xfe) || (buf[0] === 0xfe && buf[1] === 0xff))) {
      return { ok: false, error: '不支持 UTF-16 编码，请用 UTF-8 保存后再导入' };
    }
    for (let i = 0; i < buf.length; i++) {
      if (buf[i] === 0) return { ok: false, error: '文件编码不是 UTF-8（疑似 UTF-16 或二进制文件），请用 UTF-8 保存后再导入' };
    }
    let text = buf.toString('utf8');
    if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
    if (!text) return { ok: false, error: '设置文件为空' };
    return { ok: true, text: text };
  }

  return { exportFile, importFile, defaultDir, getDialog };
}

module.exports = {
  createSettingsIo,
  MAX_FILE_BYTES,
  defaultFileName,
};
