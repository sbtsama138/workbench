'use strict';

/**
 * 标准件库 · 主进程文件层（纯 Node，无 Electron 依赖，可用临时目录直接测试）
 * ---------------------------------------------------------------
 * 目录结构（根目录由用户在资料库页选择并保存在 knowledge-prefs.json）：
 *   标准件库/大类A/标准件名/  ← 两层文件夹，标准件名 = 文件夹名 = CATIA 安全名
 * 规范见 docs/standard-parts-spec.md；命名/变体/文件分类规则在
 * src/modules/knowledge/standard-part-spec.js（Node 与渲染层共用）。
 * 本模块负责只读扫描 + 旧整理接口（新建大类、压平子文件夹等）；新的「收录/规范整理」
 * 在 lib/standard-part-ops.js。所有写操作限制在 root 内，拒绝越界与同名覆盖，不删除用户文件。
 */

const fs = require('node:fs');
const path = require('node:path');
const PartIds = require('./standard-part-ids');
const Spec = require('../src/modules/knowledge/standard-part-spec');

const IGNORED = Spec.IGNORED;
const MAX_CATEGORIES = 100;
const MAX_PARTS = 2000;
const MAX_FILES = 5000;
const MAX_NESTED_FILES = 500;
const MAX_DEPTH = 5;
const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

function isIgnoredName(name) {
  return Spec.isIgnoredName(name);
}
function isDir(p) {
  try {
    return fs.lstatSync(p).isDirectory();
  } catch (_) {
    return false;
  }
}
function isPlainDir(p) {
  try {
    const st = fs.lstatSync(p);
    return st.isDirectory() && !st.isSymbolicLink();
  } catch (_) {
    return false;
  }
}
function isPlainFile(p) {
  try {
    const st = fs.lstatSync(p);
    return st.isFile() && !st.isSymbolicLink();
  } catch (_) {
    return false;
  }
}
/** 通用目录名合法性（旧接口 / 压平子文件夹用；标准件名请用 Spec.partNameError） */
function nameError(raw) {
  const s = String(raw === undefined || raw === null ? '' : raw).trim();
  if (!s) return '名称不能为空';
  if (s.length > 60) return '名称不能超过 60 个字';
  if (/[\\/:*?"<>|\u0000-\u001f]/.test(s)) return '名称不能包含 \\ / : * ? " < > | 等字符';
  if (s === '.' || s === '..') return '名称不合法';
  if (/[. ]$/.test(s)) return '名称不能以点或空格结尾';
  if (RESERVED.test(s)) return '名称与 Windows 保留名冲突';
  return '';
}
function cleanName(raw) {
  return String(raw === undefined || raw === null ? '' : raw).trim();
}
function baseName(fileName) {
  return Spec.baseName(fileName);
}
function extOf(fileName) {
  return Spec.extOf(fileName);
}
function within(root, target) {
  const base = path.resolve(root);
  const abs = path.resolve(target);
  const withSep = base.endsWith(path.sep) ? base : base + path.sep;
  return abs === base || abs.startsWith(withSep) ? abs : '';
}
function readDirSafe(dir) {
  try {
    return fs.readdirSync(dir, { withFileTypes: true });
  } catch (_) {
    return null;
  }
}
function sortNames(list) {
  return list.slice().sort(function (a, b) {
    return String(a).localeCompare(String(b), 'zh-Hans-CN', { numeric: true, sensitivity: 'base' });
  });
}
function looseBase(fileName) {
  return baseName(fileName).replace(/-(说明|图纸|检验|图片)\d*$/i, '');
}
function groupLoose(files) {
  if (!files.length) return [];
  const groups = Object.create(null);
  files.forEach(function (f) {
    const nm = looseBase(f);
    const key = nm.toLowerCase();
    if (!groups[key]) groups[key] = { key: key, name: nm, files: [] };
    groups[key].files.push(f);
  });
  return Object.keys(groups).sort(function (a, b) {
    return a.localeCompare(b, 'zh-Hans-CN');
  }).map(function (key) {
    const g = groups[key];
    g.files = sortNames(g.files);
    g.extensions = sortNames(g.files.map(extOf).filter(Boolean));
    return g;
  });
}
function requireRoot(root) {
  const raw = typeof root === 'string' ? root.trim() : '';
  if (!raw || !path.isAbsolute(raw)) return { ok: false, error: '请选择有效的标准件库文件夹' };
  const abs = path.resolve(raw);
  if (!isDir(abs)) return { ok: false, error: '标准件库文件夹不存在或已被移动' };
  return { ok: true, root: abs };
}

function partIssuesToScan(catName, partName, issues) {
  return issues.map(function (it) {
    const files = Array.isArray(it.files) ? it.files : [];
    const isDetail = files.length && typeof files[0] === 'object';
    return {
      id: it.type + ':' + catName + ':' + partName,
      type: it.type,
      source: 'category',
      sourceCategory: catName,
      category: catName,
      name: partName,
      partIssue: true,
      message: it.message || '',
      files: isDetail ? files.map(function (x) { return x.name; }) : files.slice(),
      fileDetails: isDetail ? files : undefined,
      subDirs: it.subDirs,
    };
  });
}

/** 扫描标准件库：返回大类、标准件、文件清单、合规判定与不合规问题 */
function scan(rootInput) {
  const r = requireRoot(rootInput);
  if (!r.ok) return r;
  const root = r.root;
  const warnings = [];
  const issues = [];
  const categories = [];
  const top = readDirSafe(root);
  if (!top) return { ok: false, error: '无法读取标准件库文件夹（可能没有权限）' };

  let totalParts = 0;
  let totalFiles = 0;
  let truncated = false;
  const rootFiles = [];
  const catEntries = [];

  top.forEach(function (e) {
    if (isIgnoredName(e.name)) return;
    const abs = path.join(root, e.name);
    if (e.isSymbolicLink()) return;
    if (e.isDirectory()) catEntries.push(e.name);
    else if (e.isFile()) rootFiles.push(e.name);
  });

  groupLoose(rootFiles).forEach(function (g) {
    issues.push({
      id: 'root-files:' + g.key, type: 'root-files', source: 'root', sourceCategory: '', category: '',
      name: g.name, files: g.files, extensions: g.extensions,
    });
  });

  const catNames = sortNames(catEntries);
  if (catNames.length > MAX_CATEGORIES) {
    truncated = true;
    warnings.push('大类数量超过 ' + MAX_CATEGORIES + ' 个，只显示前 ' + MAX_CATEGORIES + ' 个');
  }

  catNames.slice(0, MAX_CATEGORIES).forEach(function (catName) {
    const catAbs = path.join(root, catName);
    if (!isPlainDir(catAbs)) return;
    const entries = readDirSafe(catAbs);
    if (!entries) {
      warnings.push('无法读取大类「' + catName + '」');
      return;
    }
    const partDirs = [];
    const looseFiles = [];
    entries.forEach(function (e) {
      if (isIgnoredName(e.name)) return;
      const abs = path.join(catAbs, e.name);
      if (e.isSymbolicLink()) return;
      if (e.isDirectory()) partDirs.push(e.name);
      else if (e.isFile()) looseFiles.push(e.name);
    });

    const cat = { name: catName, relPath: catName, parts: [], issueCount: 0 };
    const catErr = Spec.categoryNameError(catName);
    if (catErr) {
      issues.push({
        id: 'bad-category:' + catName, type: 'bad-category', source: 'category', sourceCategory: catName,
        category: catName, name: '', partIssue: false, message: '大类名不合规：' + catErr, files: [],
      });
      cat.issueCount++;
    }

    groupLoose(looseFiles).forEach(function (g) {
      issues.push({
        id: 'flat:' + catName + ':' + g.key, type: 'flat-files', source: 'category', sourceCategory: catName,
        category: catName, name: g.name, files: g.files, extensions: g.extensions,
      });
      cat.issueCount++;
    });

    const partNames = sortNames(partDirs);
    partNames.forEach(function (partName) {
      if (totalParts >= MAX_PARTS) {
        truncated = true;
        return;
      }
      const partAbs = path.join(catAbs, partName);
      if (!isPlainDir(partAbs)) return;
      const pEntries = readDirSafe(partAbs);
      if (!pEntries) {
        warnings.push('无法读取标准件「' + catName + ' / ' + partName + '」');
        return;
      }
      const files = [];
      const subDirs = [];
      pEntries.forEach(function (e) {
        if (isIgnoredName(e.name)) return;
        if (e.isSymbolicLink()) return;
        if (e.isDirectory()) subDirs.push(e.name);
        else if (e.isFile()) files.push(e.name);
      });
      const sortedFiles = sortNames(files);
      const sortedSubs = sortNames(subDirs);
      totalParts++;
      totalFiles += sortedFiles.length;
      if (totalFiles > MAX_FILES) truncated = true;
      const analysis = Spec.analyzePart(partName, sortedFiles);
      const partIssues = analysis.issues.slice();
      if (sortedSubs.length) {
        partIssues.unshift({
          type: 'nested-dir',
          message: '标准件「' + catName + ' / ' + partName + '」里面有子文件夹：' + sortedSubs.join('、'),
          files: [],
          subDirs: sortedSubs,
        });
      }
      partIssuesToScan(catName, partName, partIssues).forEach(function (it) {
        if (it.type === 'nested-dir') {
          it.subDirs = sortedSubs;
          delete it.files;
        }
        issues.push(it);
        cat.issueCount++;
      });
      cat.parts.push({
        name: partName,
        category: catName,
        code: PartIds.readCode(partAbs),
        relPath: catName + '/' + partName,
        files: sortedFiles.map(function (f) {
          return { name: f, ext: extOf(f) };
        }),
        empty: sortedFiles.length === 0 && sortedSubs.length === 0,
        nested: sortedSubs,
        compliant: partIssues.length === 0,
        issues: partIssues.map(function (it) { return { type: it.type, message: it.message || '' }; }),
        variants: analysis.variants,
        has3d: analysis.has3d,
      });
    });
    categories.push(cat);
  });

  if (truncated) warnings.push('标准件数量较多，当前只展示已扫描的部分');
  return {
    ok: true,
    root: root,
    categories: categories,
    issues: issues,
    totalCategories: categories.length,
    totalParts: totalParts,
    totalFiles: totalFiles,
    truncated: truncated,
    warnings: warnings,
  };
}

/** 在根目录下新建大类文件夹 */
function createCategory(rootInput, rawName) {
  const r = requireRoot(rootInput);
  if (!r.ok) return r;
  const name = cleanName(rawName);
  const err = Spec.categoryNameError(name);
  if (err) return { ok: false, error: err };
  const dest = within(r.root, path.join(r.root, name));
  if (!dest) return { ok: false, error: '名称不合法' };
  if (fs.existsSync(dest)) return { ok: false, error: '已经有同名的大类或文件：' + name };
  try {
    fs.mkdirSync(dest);
    return { ok: true, name: name, root: r.root };
  } catch (e) {
    return { ok: false, error: '新建大类失败：' + ((e && e.message) || '未知错误') };
  }
}

/** 旧接口：把散落文件移进标准件文件夹（不改文件名；新界面统一走收录向导） */
function organizeFiles(rootInput, opts) {
  const r = requireRoot(rootInput);
  if (!r.ok) return r;
  const o = opts && typeof opts === 'object' ? opts : {};
  const files = Array.isArray(o.files) ? o.files.map(String) : [];
  if (!files.length) return { ok: false, error: '没有要整理的文件' };
  const targetCategory = cleanName(o.category);
  const name = cleanName(o.name);
  let err = nameError(targetCategory);
  if (err) return { ok: false, error: '目标大类无效：' + err };
  err = nameError(name);
  if (err) return { ok: false, error: '标准件名称无效：' + err };
  const source = o.source === 'root' ? 'root' : 'category';
  const sourceCategory = source === 'root' ? '' : cleanName(o.sourceCategory);
  if (source === 'category') {
    err = nameError(sourceCategory);
    if (err) return { ok: false, error: '来源大类无效：' + err };
  }
  const catAbs = within(r.root, path.join(r.root, targetCategory));
  if (!catAbs || !isPlainDir(catAbs)) return { ok: false, error: '目标大类不存在，请先新建大类' };
  const sourceAbs = source === 'root' ? r.root : within(r.root, path.join(r.root, sourceCategory));
  if (!sourceAbs || !isPlainDir(sourceAbs)) return { ok: false, error: '来源文件夹不存在或已被移动' };
  const destDir = within(r.root, path.join(catAbs, name));
  if (!destDir) return { ok: false, error: '目标路径不合法' };
  if (fs.existsSync(destDir) && !isPlainDir(destDir)) return { ok: false, error: '目标位置已有同名文件，无法创建标准件文件夹' };

  const seen = Object.create(null);
  const list = [];
  for (const f of files) {
    const fn = cleanName(f);
    if (!fn || fn !== f || fn.indexOf('/') !== -1 || fn.indexOf('\\') !== -1 || fn === '.' || fn === '..') {
      return { ok: false, error: '文件名不合法：' + f };
    }
    const key = fn.toLowerCase();
    if (seen[key]) return { ok: false, error: '文件重复：' + fn };
    seen[key] = true;
    const src = within(sourceAbs, path.join(sourceAbs, fn));
    if (!src || !isPlainFile(src)) return { ok: false, error: '文件不存在或已被移动：' + fn };
    if (source === 'category' && path.dirname(src) !== sourceAbs) return { ok: false, error: '只能整理当前大类下的散落文件：' + fn };
    if (fs.existsSync(path.join(destDir, fn))) return { ok: false, error: '目标文件夹里已有同名文件：' + fn };
    list.push({ from: src, to: path.join(destDir, fn), name: fn });
  }
  if (isPlainDir(destDir)) {
    const existing = readDirSafe(destDir) || [];
    const low = Object.create(null);
    existing.forEach(function (e) { low[e.name.toLowerCase()] = true; });
    for (const it of list) {
      if (low[it.name.toLowerCase()]) return { ok: false, error: '目标文件夹里已有同名文件：' + it.name };
    }
  }
  let createdDir = false;
  if (!fs.existsSync(destDir)) {
    try {
      fs.mkdirSync(destDir);
      createdDir = true;
    } catch (e) {
      return { ok: false, error: '创建标准件文件夹失败：' + ((e && e.message) || '未知错误') };
    }
  }
  const moved = [];
  try {
    for (const it of list) {
      fs.renameSync(it.from, it.to);
      moved.push(it);
    }
  } catch (e) {
    moved.forEach(function (it) {
      try { fs.renameSync(it.to, it.from); } catch (_) {}
    });
    if (createdDir) {
      try {
        if ((readDirSafe(destDir) || []).length === 0) fs.rmdirSync(destDir);
      } catch (_) {}
    }
    return { ok: false, error: '移动文件失败：' + ((e && e.message) || '未知错误') };
  }
  return { ok: true, category: targetCategory, name: name, movedCount: moved.length };
}

function collectNestedFiles(dir, depth, out, relPrefix) {
  if (depth > MAX_DEPTH) throw new Error('子文件夹层级过深');
  const entries = readDirSafe(dir);
  if (!entries) return;
  entries.forEach(function (e) {
    if (isIgnoredName(e.name) || e.isSymbolicLink()) return;
    const abs = path.join(dir, e.name);
    if (e.isDirectory()) collectNestedFiles(abs, depth + 1, out, relPrefix + e.name + '/');
    else if (e.isFile()) {
      if (out.length >= MAX_NESTED_FILES) throw new Error('子文件夹里的文件过多');
      out.push({ abs: abs, name: e.name, rel: relPrefix + e.name });
    }
  });
}

/** 把标准件文件夹里嵌套子文件夹中的文件移到标准件文件夹本层（不覆盖同名文件） */
function flattenPart(rootInput, opts) {
  const r = requireRoot(rootInput);
  if (!r.ok) return r;
  const o = opts && typeof opts === 'object' ? opts : {};
  const category = cleanName(o.category);
  const name = cleanName(o.part !== undefined ? o.part : o.name);
  let err = nameError(category);
  if (err) return { ok: false, error: '大类无效：' + err };
  err = nameError(name);
  if (err) return { ok: false, error: '标准件名称无效：' + err };
  const catAbs = within(r.root, path.join(r.root, category));
  const partAbs = catAbs ? within(r.root, path.join(catAbs, name)) : '';
  if (!catAbs || !isPlainDir(catAbs)) return { ok: false, error: '大类不存在或已被移动' };
  if (!partAbs || !isPlainDir(partAbs)) return { ok: false, error: '标准件文件夹不存在或已被移动' };

  const entries = readDirSafe(partAbs) || [];
  const subDirs = [];
  const taken = Object.create(null);
  entries.forEach(function (e) { if (e.isFile()) taken[e.name.toLowerCase()] = e.name; });
  entries.forEach(function (e) {
    if (!e.isDirectory() || e.isSymbolicLink() || isIgnoredName(e.name)) return;
    subDirs.push(e.name);
  });
  if (!subDirs.length) return { ok: false, error: '这个标准件文件夹里没有需要整理的子文件夹' };

  const nested = [];
  try {
    subDirs.forEach(function (d) { collectNestedFiles(path.join(partAbs, d), 1, nested, d + '/'); });
  } catch (e) {
    return { ok: false, error: (e && e.message) || '读取子文件夹失败' };
  }
  if (!nested.length) return { ok: false, error: '子文件夹里没有文件' };
  const seen = Object.create(null);
  for (const it of nested) {
    const key = it.name.toLowerCase();
    if (seen[key] || taken[key]) return { ok: false, error: '标准件文件夹本层已有同名文件，请先手动处理：' + it.name };
    seen[key] = true;
  }
  const moved = [];
  try {
    for (const it of nested) {
      const to = path.join(partAbs, it.name);
      fs.renameSync(it.abs, to);
      moved.push({ from: it.abs, to: to });
    }
  } catch (e) {
    moved.forEach(function (m) {
      try { fs.renameSync(m.to, m.from); } catch (_) {}
    });
    return { ok: false, error: '移动文件失败：' + ((e && e.message) || '未知错误') };
  }
  let removedDirs = 0;
  function pruneEmpty(dir) {
    const list = readDirSafe(dir);
    if (!list) return;
    list.forEach(function (e) {
      if (e.isDirectory() && !e.isSymbolicLink() && !isIgnoredName(e.name)) pruneEmpty(path.join(dir, e.name));
    });
    try {
      if (fs.readdirSync(dir).length === 0) { fs.rmdirSync(dir); removedDirs++; }
    } catch (_) {}
  }
  subDirs.forEach(function (d) { pruneEmpty(path.join(partAbs, d)); });
  return { ok: true, movedCount: moved.length, removedDirs: removedDirs };
}

module.exports = {
  IGNORED: IGNORED,
  MAX_CATEGORIES: MAX_CATEGORIES,
  MAX_PARTS: MAX_PARTS,
  MAX_FILES: MAX_FILES,
  isIgnoredName: isIgnoredName,
  nameError: nameError,
  baseName: baseName,
  extOf: extOf,
  scan: scan,
  createCategory: createCategory,
  organizeFiles: organizeFiles,
  flattenPart: flattenPart,
  readCode: PartIds.readCode,
  writePartId: PartIds.writeCode,
  writePartIds: PartIds.writeMany,
};
