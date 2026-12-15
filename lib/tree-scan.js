'use strict';

/**
 * 标准目录树 · 本地目录扫描（纯 Node，不依赖 electron）
 * ---------------------------------------------------------------
 * 扫描给定根目录的子目录，生成相对正斜杠 dirs（根目录本身不列入），
 * 再把根文件夹名作为建议树名返回（树名校验不在这里做）。
 *
 * 跳过：点前缀/隐藏、node_modules、.work、$RECYCLE.BIN、System Volume Information、
 * Thumbs.db、desktop.ini、~$* 等；不跟随符号链接 / junction（lstat 判定）。
 * 上限：MAX_DIRS=1000、MAX_DEPTH=12、MAX_ENTRIES=5000、MAX_PATH_LEN=512、默认时间预算 8s，
 * 任一触顶都会截断并在 stats.truncated 标出，防止扫描巨型目录时卡死。
 * 权限错误 / ENOENT 跳过并计入 stats.skippedCount（明细进 skipped，最多记 100 条）。
 *
 * 错误码：invalid-path（非绝对路径 / 空）、not-a-directory（不存在或不是目录）、
 * no-permission（根目录不可读）、empty-tree（没有任何有效子目录）。
 * fs 与时间源可注入（opts.fs / opts.now），测试不依赖真实桌面。
 */

const fsPromises = require('node:fs/promises');
const path = require('node:path');
const { normDirs } = require('./tree-preset');

const MAX_DIRS = 1000;
const MAX_DEPTH = 12;
const MAX_ENTRIES = 5000;
const MAX_PATH_LEN = 512;
const TIME_BUDGET_MS = 8000;
const MAX_SKIPPED_RECORD = 100;

const SKIP_NAMES = new Set(['node_modules', '.git', '.svn', '.hg', '.work', '$recycle.bin', 'system volume information', 'thumbs.db', 'desktop.ini']);

function shouldSkipName(name) {
  if (!name) return true;
  if (name.charAt(0) === '.') return true;
  if (name.charAt(0) === '~' && name.charAt(1) === '$') return true;
  return SKIP_NAMES.has(name.toLowerCase());
}

function errCode(e) {
  return e && e.code ? String(e.code) : '';
}

function errReason(e) {
  const code = errCode(e);
  if (code === 'EACCES' || code === 'EPERM' || code === 'EROFS') return 'no-permission';
  if (code === 'ENOENT' || code === 'ENOTDIR') return 'missing';
  return 'error';
}

function numOpt(value, fallback) {
  const n = Number(value);
  return isFinite(n) && n >= 0 ? Math.floor(n) : fallback;
}

function depthOf(rel) {
  return rel ? rel.split('/').length : 0;
}

/**
 * @param {string} rootPath 必须是非空绝对路径
 * @param {{fs?:object, maxDirs?:number, maxDepth?:number, maxEntries?:number,
 *          maxPathLen?:number, timeBudgetMs?:number, now?:Function}} [options]
 * @returns {Promise<{ok:true,name:string,dirs:string[],stats:{dirCount:number,depth:number,
 *          skippedCount:number,truncated:boolean},skipped:Array<{path:string,reason:string}>}
 *          | {ok:false,error:string}>}
 */
async function scanTree(rootPath, options) {
  const opts = options || {};
  const fsp = opts.fs || fsPromises;
  const maxDirs = numOpt(opts.maxDirs, MAX_DIRS);
  const maxDepth = numOpt(opts.maxDepth, MAX_DEPTH);
  const maxEntries = numOpt(opts.maxEntries, MAX_ENTRIES);
  const maxPathLen = numOpt(opts.maxPathLen, MAX_PATH_LEN);
  const budget = numOpt(opts.timeBudgetMs, TIME_BUDGET_MS);
  const nowFn = typeof opts.now === 'function' ? opts.now : Date.now;

  if (typeof rootPath !== 'string') return { ok: false, error: 'invalid-path' };
  const rawPath = rootPath.trim();
  if (!rawPath || !path.isAbsolute(rawPath)) return { ok: false, error: 'invalid-path' };
  const root = path.resolve(rawPath);

  let rootStat;
  try {
    rootStat = await fsp.lstat(root);
  } catch (e) {
    return { ok: false, error: errReason(e) === 'no-permission' ? 'no-permission' : 'not-a-directory' };
  }
  if (!rootStat || rootStat.isSymbolicLink() || !rootStat.isDirectory()) return { ok: false, error: 'not-a-directory' };

  const fallbackName = path.parse(root).root.replace(/[\\/:]/g, '') || 'Tree';
  const name = path.basename(root) || fallbackName;

  const dirs = [];
  const skipped = [];
  let skippedCount = 0;
  let entriesSeen = 0;
  let truncated = false;
  const start = nowFn();

  function skip(rel, reason) {
    skippedCount++;
    if (skipped.length < MAX_SKIPPED_RECORD) skipped.push({ path: rel, reason: reason });
  }
  function outOfTime() {
    return nowFn() - start >= budget;
  }

  const queue = [{ abs: root, rel: '', depth: 0 }];
  let stop = false;

  while (queue.length && !stop) {
    if (outOfTime()) {
      truncated = true;
      break;
    }
    const cur = queue.shift();
    let entries;
    try {
      entries = await fsp.readdir(cur.abs, { withFileTypes: true });
    } catch (e) {
      if (!cur.rel) {
        const reason = errReason(e);
        return { ok: false, error: reason === 'no-permission' ? 'no-permission' : 'not-a-directory' };
      }
      // 进不去（无权限/已被删）的目录不留在结果里，否则用户选中后会建不出来的目录
      const at = dirs.indexOf(cur.rel);
      if (at !== -1) dirs.splice(at, 1);
      skip(cur.rel, errReason(e));
      continue;
    }
    for (let i = 0; i < entries.length; i++) {
      if (outOfTime()) {
        truncated = true;
        stop = true;
        break;
      }
      entriesSeen++;
      if (entriesSeen > maxEntries) {
        truncated = true;
        stop = true;
        break;
      }
      const ent = entries[i];
      const ename = typeof ent === 'string' ? ent : ent && ent.name;
      if (!ename) continue;
      const rel = cur.rel ? cur.rel + '/' + ename : ename;
      if (shouldSkipName(ename)) {
        skip(rel, 'ignored');
        continue;
      }
      const typed = ent && typeof ent.isDirectory === 'function';
      if (typed && ent.isFile()) continue; // 普通文件不是目录，静默忽略
      if (typed && typeof ent.isSymbolicLink === 'function' && ent.isSymbolicLink()) {
        skip(rel, 'symlink');
        continue;
      }
      const absChild = path.join(cur.abs, ename);
      let st;
      try {
        st = await fsp.lstat(absChild);
      } catch (e) {
        skip(rel, errReason(e));
        continue;
      }
      if (st && st.isSymbolicLink && st.isSymbolicLink()) {
        skip(rel, 'symlink');
        continue;
      }
      if (!st || !st.isDirectory()) continue;
      const depth = cur.depth + 1;
      if (depth > maxDepth) {
        truncated = true;
        skip(rel, 'depth');
        continue;
      }
      if (rel.length > maxPathLen) {
        truncated = true;
        skip(rel, 'too-long');
        continue;
      }
      if (dirs.length >= maxDirs) {
        truncated = true;
        stop = true;
        break;
      }
      dirs.push(rel);
      queue.push({ abs: absChild, rel: rel, depth: depth });
    }
  }

  const clean = normDirs(dirs);
  if (!clean.length) return { ok: false, error: 'empty-tree' };
  let depth = 0;
  for (let i = 0; i < clean.length; i++) {
    const d = depthOf(clean[i]);
    if (d > depth) depth = d;
  }
  return {
    ok: true,
    name: name,
    dirs: clean,
    stats: { dirCount: clean.length, depth: depth, skippedCount: skippedCount, truncated: truncated },
    skipped: skipped,
  };
}

/**
 * 选目录 + 扫描合成一个动作（IPC 只暴露这一个入口，不把任意路径扫描能力交给渲染层）。
 * dialog 由主进程注入（测试传替身，不弹原生对话框）。
 */
async function pickAndScan(dialog, parentWindow, opts) {
  const o = opts || {};
  const dialogOpts = {
    title: o.title || '选择目录（作为标准目录树）',
    buttonLabel: o.buttonLabel || '使用此目录',
    properties: ['openDirectory'],
  };
  let res;
  try {
    res = parentWindow ? await dialog.showOpenDialog(parentWindow, dialogOpts) : await dialog.showOpenDialog(dialogOpts);
  } catch (_) {
    return { ok: false, error: 'dialog-failed' };
  }
  if (!res || res.canceled || !Array.isArray(res.filePaths) || !res.filePaths.length) {
    return { ok: false, canceled: true, error: 'canceled' };
  }
  return scanTree(res.filePaths[0], o.scan);
}

module.exports = {
  MAX_DIRS,
  MAX_DEPTH,
  MAX_ENTRIES,
  MAX_PATH_LEN,
  TIME_BUDGET_MS,
  scanTree,
  pickAndScan,
};
