'use strict';

/**
 * 目录内容快速探测（主进程文件层，纯 Node 可测）
 * ---------------------------------------------------------------
 * dirsHaveFiles(rootPath, relPaths) 批量探测「项目根下若干相对目录是否已有文件」：
 *   - 每项按顺序返回 'files' | 'empty' | 'missing' | 'error'
 *   - 只返回状态枚举，不返回任何文件名
 *   - 先 fsp.realpath(rootPath) 并校验为目录；相对路径逐段 lstat：
 *     拒绝符号链接 / junction（任一段命中即 error）、中间段必须是目录、拒绝绝对路径与 .. 段，
 *     最终路径必须经 path.relative 确认仍在 rootReal 内，才进入扫描
 *   - 扫描不跟随符号链接 / junction；忽略以 . 开头的项及大小写不敏感的 Thumbs.db、desktop.ini
 *   - 可选 options.ignoreFiles（相对项目根的精确文件路径数组）：扫描时跳过这些文件
 *     （版块文件检查用来排除程序自动生成的标签索引 md）
 *   - 异步 fs，带目录数 / 条目数预算防止异常耗时；任何异常都吞成 'error'，绝不抛给 IPC
 */

const fsp = require('node:fs').promises;
const path = require('node:path');

const MAX_QUERY_DIRS = 200;
const SCAN_MAX_DIRS = 4000;
const SCAN_MAX_ENTRIES = 20000;
const MISSING_CODES = { ENOENT: true, ENOTDIR: true };

function ignoredName(name) {
  if (!name) return true;
  if (name.charAt(0) === '.') return true;
  const lower = name.toLowerCase();
  return lower === 'thumbs.db' || lower === 'desktop.ini';
}

/** 拆相对路径段：拒绝绝对路径 / 盘符 / UNC / 空串 / NUL / . 与 .. 段 */
function splitRelPath(rel) {
  if (typeof rel !== 'string') return null;
  const raw = rel.trim();
  if (!raw || raw.indexOf('\0') !== -1) return null;
  if (path.isAbsolute(raw) || /^[A-Za-z]:/.test(raw) || /^[\\/]/.test(raw)) return null;
  const body = raw.replace(/[\\/]+$/, '');
  if (!body) return null;
  const segs = body.split(/[\\/]+/);
  for (let i = 0; i < segs.length; i++) {
    const seg = segs[i];
    if (!seg || seg === '.' || seg === '..') return null;
  }
  return segs;
}

/** 根目录先取真实路径并确认是目录；返回 { real } 或 { status } */
async function prepareRoot(rootPath) {
  if (typeof rootPath !== 'string' || !rootPath.trim()) return { status: 'error' };
  let real;
  try {
    real = await fsp.realpath(rootPath.trim());
  } catch (e) {
    if (e && MISSING_CODES[e.code]) return { status: 'missing' };
    return { status: 'error' };
  }
  try {
    const st = await fsp.stat(real);
    if (!st || !st.isDirectory()) return { status: 'missing' };
  } catch (e) {
    if (e && MISSING_CODES[e.code]) return { status: 'missing' };
    return { status: 'error' };
  }
  return { real };
}

/** 逐段 lstat 走到目标目录：任一段为链接（含 junction）→ error；非目录 / 不存在 → missing */
async function resolveDirNoLinks(rootReal, segs) {
  let cur = rootReal;
  for (let i = 0; i < segs.length; i++) {
    const next = path.join(cur, segs[i]);
    let st;
    try {
      st = await fsp.lstat(next);
    } catch (e) {
      if (e && MISSING_CODES[e.code]) return { status: 'missing' };
      return { status: 'error' };
    }
    if (st.isSymbolicLink()) return { status: 'error' };
    if (!st.isDirectory()) return { status: 'missing' };
    cur = next;
  }
  const relToRoot = path.relative(rootReal, cur);
  if (!relToRoot || relToRoot === '..' || relToRoot.indexOf('..' + path.sep) === 0 || path.isAbsolute(relToRoot)) {
    return { status: 'error' };
  }
  return { dir: cur };
}

function ignoreKey(abs) {
  const resolved = path.resolve(abs);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

/** 相对项目根的忽略文件表 → 绝对路径集合（非法项直接忽略，不抛错） */
function makeIgnored(rootReal, options) {
  const raw = options && Array.isArray(options.ignoreFiles) ? options.ignoreFiles : [];
  if (!raw.length) return null;
  const set = new Set();
  raw.slice(0, 2000).forEach((rel) => {
    const segs = splitRelPath(rel);
    if (segs) set.add(ignoreKey(path.join(rootReal, ...segs)));
  });
  return set.size ? set : null;
}

async function dirHasFiles(abs, ignored) {
  let dirsLeft = SCAN_MAX_DIRS;
  let entriesLeft = SCAN_MAX_ENTRIES;
  const stack = [abs];
  while (stack.length) {
    if (--dirsLeft < 0) return 'error';
    const cur = stack.pop();
    let list;
    try {
      list = await fsp.readdir(cur, { withFileTypes: true });
    } catch (e) {
      if (e && MISSING_CODES[e.code]) continue; // 扫描期间子目录消失：跳过
      return 'error';
    }
    for (let i = 0; i < list.length; i++) {
      if (--entriesLeft < 0) return 'error';
      const ent = list[i];
      if (!ent || ignoredName(ent.name)) continue;
      if (ent.isSymbolicLink()) continue; // 不跟随符号链接 / junction
      if (ent.isFile()) {
        if (ignored && ignored.has(ignoreKey(path.join(cur, ent.name)))) continue;
        return 'files';
      }
      if (ent.isDirectory()) stack.push(path.join(cur, ent.name));
    }
  }
  return 'empty';
}

async function dirsHaveFiles(rootPath, relPaths, options) {
  const list = Array.isArray(relPaths) ? relPaths : [];
  if (!list.length) return [];
  if (list.length > MAX_QUERY_DIRS) return list.map(() => 'error');
  const prep = await prepareRoot(rootPath);
  if (prep.status) return list.map(() => prep.status);
  const rootReal = prep.real;
  const ignored = makeIgnored(rootReal, options);
  const out = [];
  for (let i = 0; i < list.length; i++) {
    try {
      const segs = splitRelPath(list[i]);
      if (!segs) {
        out.push('error');
        continue;
      }
      const walk = await resolveDirNoLinks(rootReal, segs);
      if (walk.status) {
        out.push(walk.status);
        continue;
      }
      out.push(await dirHasFiles(walk.dir, ignored));
    } catch (_) {
      out.push('error');
    }
  }
  return out;
}

module.exports = { dirsHaveFiles, MAX_QUERY_DIRS };
