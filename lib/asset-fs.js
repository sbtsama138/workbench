'use strict';

/**
 * 文件档案库 · 目录与文件小工具（无状态，Node 可测）
 * ---------------------------------------------------------------
 * 扫描范围：项目根目录 + 不在根目录里的标签目录；跳过软链、.work/.git/node_modules、
 * ~$ 临时锁文件与 .tmp，深度/文件数有上限防止误扫整盘。
 */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const M = require('./asset-model');

const SKIP_DIRS = new Set(['.work', '.git', 'node_modules']);
const MAX_DEPTH = 14;
const MAX_FILES = 20000;

function normKey(p) {
  return path.resolve(String(p || '')).replace(/\\/g, '/').toLowerCase();
}
function mtimeInt(st) {
  return Math.round(st.mtimeMs);
}
function isInside(parent, child) {
  const rel = path.relative(path.resolve(parent), path.resolve(child));
  return !!rel && !rel.startsWith('..') && !path.isAbsolute(rel);
}
function skipFileName(name) {
  return name.startsWith('~$') || /\.tmp$/i.test(name);
}
function cleanNote(note) {
  return M.cleanNote(note);
}
function hashFile(file) {
  return new Promise(function (resolve, reject) {
    const h = crypto.createHash('sha256');
    const s = fs.createReadStream(file);
    s.on('error', reject);
    s.on('data', function (d) {
      h.update(d);
    });
    s.on('end', function () {
      resolve(h.digest('hex'));
    });
  });
}
async function statFile(p) {
  try {
    const st = await fs.promises.stat(p);
    return st.isFile() ? st : null;
  } catch (_) {
    return null;
  }
}
async function exists(p) {
  try {
    await fs.promises.access(p);
    return true;
  } catch (_) {
    return false;
  }
}

async function walkRoot(root) {
  const files = [];
  let truncated = false;
  async function walk(dir, depth) {
    if (depth > MAX_DEPTH) {
      truncated = true;
      return;
    }
    let ents;
    try {
      ents = await fs.promises.readdir(dir, { withFileTypes: true });
    } catch (_) {
      return;
    }
    for (const e of ents) {
      if (files.length >= MAX_FILES) {
        truncated = true;
        return;
      }
      if (e.isSymbolicLink()) continue;
      const abs = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (!SKIP_DIRS.has(e.name)) await walk(abs, depth + 1);
      } else if (e.isFile()) {
        if (!skipFileName(e.name)) files.push(abs);
      }
    }
  }
  await walk(root, 0);
  return { files: files, truncated: truncated };
}

function cleanProjects(raw) {
  const out = [];
  const seen = {};
  (Array.isArray(raw) ? raw : []).slice(0, 100).forEach(function (p) {
    if (!p || typeof p !== 'object') return;
    const id = String(p.id || '').trim();
    if (!id || seen[id]) return;
    seen[id] = true;
    const tagDirs = (Array.isArray(p.tagDirs) ? p.tagDirs : [])
      .filter(function (d) {
        return typeof d === 'string' && d.trim();
      })
      .map(function (d) {
        return d.trim();
      });
    out.push({
      id: id,
      rootPath: typeof p.rootPath === 'string' ? p.rootPath.trim() : '',
      tagDirs: tagDirs,
    });
  });
  return out;
}

/** 一组项目里要扫的根：项目根优先（相对路径按项目根算）；不在根里的标签目录单独扫 */
function rootsOf(project) {
  const roots = [];
  if (project.rootPath) roots.push({ dir: project.rootPath, base: project.rootPath, prefix: '' });
  project.tagDirs.forEach(function (td) {
    if (project.rootPath && (normKey(td) === normKey(project.rootPath) || isInside(project.rootPath, td))) return;
    roots.push({ dir: td, base: td, prefix: path.basename(td) || '' });
  });
  return roots;
}

module.exports = { normKey, mtimeInt, cleanNote, hashFile, statFile, exists, walkRoot, cleanProjects, rootsOf };
