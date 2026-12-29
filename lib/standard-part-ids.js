'use strict';

/**
 * 标准件文件夹隐藏识别文件（做法 A）
 * ---------------------------------------------------------------
 * 每个标准件文件夹里放一个很小的隐藏文件 `.wb-part-id`（不是 md，只有一行编号，如 SP-0001）。
 * 扫描时读出来，文件夹改名 / 标准件库换位置后靠编号认回，项目参考不失联。
 * 失败不阻断扫描或整理：读不到就当没有编号，写不进在工作台提示重试。
 */
const fs = require('node:fs');
const path = require('node:path');

const ID_FILE = '.wb-part-id';
const CODE_RE = /^SP-\d{4,}$/;

function normCode(raw) {
  const s = String(raw === undefined || raw === null ? '' : raw).trim();
  const line = s.split(/\r?\n/)[0].trim();
  return CODE_RE.test(line) ? line : '';
}

function readCode(partDir) {
  try {
    return normCode(fs.readFileSync(path.join(partDir, ID_FILE), 'utf8'));
  } catch (_) {
    return '';
  }
}

function safeJoin(root, category, name) {
  const base = path.resolve(String(root || ''));
  if (!base) return '';
  const cat = String(category || '').trim();
  const part = String(name || '').trim();
  if (!cat || !part || /[\\/:*?"<>|]/.test(cat) || /[\\/:*?"<>|]/.test(part) || cat === '.' || cat === '..' || part === '.' || part === '..') return '';
  const target = path.resolve(base, cat, part);
  const withSep = base.endsWith(path.sep) ? base : base + path.sep;
  return target.startsWith(withSep) ? target : '';
}

function writeCode(root, category, name, rawCode) {
  const code = normCode(rawCode);
  if (!code) return { ok: false, error: '标准件编号不合法' };
  const dir = safeJoin(root, category, name);
  if (!dir) return { ok: false, error: '标准件路径不合法' };
  try {
    if (!fs.statSync(dir).isDirectory()) return { ok: false, error: '标准件文件夹不存在' };
  } catch (_) {
    return { ok: false, error: '标准件文件夹不存在' };
  }
  const file = path.join(dir, ID_FILE);
  try {
    if (fs.existsSync(file) && normCode(fs.readFileSync(file, 'utf8')) === code) return { ok: true, unchanged: true };
    const tmp = file + '.tmp';
    fs.writeFileSync(tmp, code + '\n', 'utf8');
    try {
      fs.renameSync(tmp, file);
    } catch (_) {
      fs.writeFileSync(file, code + '\n', 'utf8');
      try { fs.unlinkSync(tmp); } catch (_e) {}
    }
    return { ok: true, code: code };
  } catch (e) {
    return { ok: false, error: '写入识别文件失败：' + ((e && e.message) || '未知错误') };
  }
}

function writeMany(root, list) {
  const items = Array.isArray(list) ? list : [];
  const failed = [];
  let written = 0;
  items.forEach(function (it) {
    if (!it) return;
    const res = writeCode(root, it.category, it.name, it.code);
    if (res.ok) written++;
    else failed.push({ category: it.category, name: it.name, error: res.error });
  });
  return { ok: failed.length === 0, written: written, failed: failed };
}

module.exports = { ID_FILE, CODE_RE, normCode, readCode, writeCode, writeMany };
