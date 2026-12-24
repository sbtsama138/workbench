'use strict';

/**
 * 会议纪要导出 · 主进程文件能力
 * ---------------------------------------------------------------
 * 渲染层只传已拼好的 Markdown 文本 / 文件数组与默认文件名；保存位置只由主进程对话框决定。
 * 单条导出：保存框选文件；批量导出：选文件夹，每个会议一个 .md，同名不覆盖（自动加 (2)、(3)…）。
 * 依赖（fs / dialog / path / defaultDir）可注入，纯 Node 可测，不碰真实桌面目录。
 */
const fs = require('node:fs');
const nodePath = require('node:path');

const MAX_TEXT = 200 * 1024;
const MAX_BATCH = 300;

function safeFileName(name) {
  let s = String(name === undefined || name === null ? '' : name).trim();
  s = s.replace(/[\\/:*?"<>|\r\n\t]/g, '_').replace(/[. ]+$/g, '');
  if (/\.md$/i.test(s)) s = s.slice(0, -3);
  s = s.replace(/[. ]+$/g, '').slice(0, 110) || '会议纪要';
  return s + '.md';
}

function createMeetingIo(deps) {
  const d = deps || {};
  const f = d.fs || fs;
  const path = d.path || nodePath;

  function getDialog() {
    if (d.dialog) return d.dialog;
    try {
      const electron = require('electron');
      return electron && electron.dialog ? electron.dialog : null;
    } catch (_) {
      return null;
    }
  }
  function defaultDir() {
    if (typeof d.defaultDir === 'string' && d.defaultDir) return d.defaultDir;
    try {
      const electron = require('electron');
      const dir = electron.app.getPath('documents');
      if (dir) return dir;
    } catch (_) {}
    return process.cwd();
  }
  function errText(e) {
    const code = e && e.code ? String(e.code) : '';
    if (code === 'EACCES' || code === 'EPERM' || code === 'EROFS') return '没有权限写入该位置';
    if (code === 'ENOSPC') return '磁盘空间不足';
    if (code === 'EBUSY') return '文件正被其它程序占用';
    return (e && e.message) || '未知错误';
  }
  function uniquePath(dir, name) {
    const first = path.join(dir, name);
    if (!f.existsSync(first)) return first;
    const ext = path.extname(name);
    const base = name.slice(0, name.length - ext.length);
    for (let i = 2; i < 1000; i++) {
      const next = path.join(dir, base + ' (' + i + ')' + ext);
      if (!f.existsSync(next)) return next;
    }
    return path.join(dir, base + '-' + Date.now() + ext);
  }

  async function exportSingle(payload, win) {
    const p = payload || {};
    const text = typeof p.text === 'string' ? p.text : '';
    if (!text.trim()) return { ok: false, error: '没有可导出的纪要内容' };
    if (Buffer.byteLength(text, 'utf8') > MAX_TEXT) return { ok: false, error: '纪要内容过大，无法导出' };
    const dlg = getDialog();
    if (!dlg || typeof dlg.showSaveDialog !== 'function') return { ok: false, error: '当前环境不支持导出对话框' };
    const name = safeFileName(p.fileName);
    let res = null;
    try {
      res = await dlg.showSaveDialog(win, {
        title: '导出会议纪要',
        defaultPath: path.join(defaultDir(), name),
        filters: [{ name: 'Markdown', extensions: ['md'] }],
      });
    } catch (e) {
      return { ok: false, error: errText(e) };
    }
    if (!res || res.canceled || !res.filePath) return { ok: true, canceled: true };
    let target = res.filePath;
    if (!/\.md$/i.test(target)) target += '.md';
    try {
      f.writeFileSync(target, text, 'utf8');
      return { ok: true, path: target };
    } catch (e) {
      return { ok: false, error: errText(e) };
    }
  }

  async function exportBatch(payload, win) {
    const p = payload || {};
    const files = Array.isArray(p.files) ? p.files : [];
    if (!files.length) return { ok: false, error: '没有可导出的会议' };
    if (files.length > MAX_BATCH) return { ok: false, error: '一次最多导出 ' + MAX_BATCH + ' 条会议' };
    const dlg = getDialog();
    if (!dlg || typeof dlg.showOpenDialog !== 'function') return { ok: false, error: '当前环境不支持导出对话框' };
    let res = null;
    try {
      res = await dlg.showOpenDialog(win, {
        title: '选择导出文件夹',
        defaultPath: defaultDir(),
        properties: ['openDirectory', 'createDirectory'],
      });
    } catch (e) {
      return { ok: false, error: errText(e) };
    }
    const dir = res && !res.canceled && Array.isArray(res.filePaths) ? res.filePaths[0] : '';
    if (!dir) return { ok: true, canceled: true };
    let count = 0;
    try {
      for (const item of files) {
        const text = item && typeof item.text === 'string' ? item.text : '';
        if (!text.trim() || Buffer.byteLength(text, 'utf8') > MAX_TEXT) continue;
        const name = safeFileName(item.fileName);
        f.writeFileSync(uniquePath(dir, name), text, 'utf8');
        count++;
      }
      return { ok: true, dir: dir, count: count };
    } catch (e) {
      return { ok: false, error: errText(e), dir: dir, count: count };
    }
  }

  return { exportSingle: exportSingle, exportBatch: exportBatch, safeFileName: safeFileName };
}

module.exports = { createMeetingIo: createMeetingIo, safeFileName: safeFileName };
