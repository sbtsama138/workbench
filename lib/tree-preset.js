'use strict';

/**
 * 标准目录树 · 主进程纯逻辑
 * ---------------------------------------------------------------
 * 数据落在 settings.standardTrees = { trees: [{ id, name, dirs }], activeId }：
 *   - 最多 3 棵、至少 1 棵，activeId 必须指向现存树
 *   - 种子默认树 id='default' / name='Default'，dirs 来自 assets/project-template.json
 *   - 树名校验 ^[A-Za-z][A-Za-z0-9]*$（1–20 字符），重名不区分大小写
 *   - 结构完全相同的树（清洗并排序后的 dirs 集合比较）不允许并存
 *   - 默认树可编辑、可删除，但不能删到 0 棵
 *
 * normDirs 是全部入口（种子 / 上传扫描 / 编辑校验 / 导入导出 / 主进程建树）的唯一口径：
 * 只允许相对路径、正斜杠存储；拒绝绝对路径、盘符、`..`、空段、反斜杠、控制字符、
 * Windows 非法段字符 `:*?"<>|`、尾点/尾空格、保留设备名（CON/PRN/AUX/NUL/COM1-9/LPT1-9）；
 * 去首尾空白与尾部斜杠；按 Windows 口径大小写不敏感去重（保留首次出现的写法）；自动补齐父目录；
 * 目录数 ≤ 1000、深度 ≤ 12、单路径 ≤ 512。纯 Node 可 require，不依赖 electron。
 */

const fs = require('node:fs');
const path = require('node:path');

const MAX_TREES = 3;
const MAX_DIRS = 1000;
const MAX_DEPTH = 12;
const MAX_PATH_LEN = 512;
const TREE_NAME_MAX = 20;
const TREE_NAME_RE = /^[A-Za-z][A-Za-z0-9]*$/;
// Windows 保留设备名：按第一个点之前的词干判定（CON.txt 同样非法）
const RESERVED_RE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;
const SEG_ILLEGAL_RE = /[:*?"<>|]/;
// eslint-disable-next-line no-control-regex
const CTRL_RE = /[\u0000-\u001f\u007f]/;

/** 结构比较键：正斜杠存储 + 小写（Windows 大小写不敏感） */
function dirKey(rel) {
  return String(rel).toLowerCase();
}

function validSegment(seg) {
  if (!seg || seg === '.' || seg === '..') return false;
  if (CTRL_RE.test(seg) || SEG_ILLEGAL_RE.test(seg) || seg.indexOf('\\') !== -1) return false;
  if (/[. ]$/.test(seg)) return false; // 尾点 / 尾空格 Windows 会悄悄截掉
  if (RESERVED_RE.test(seg.split('.')[0].trim())) return false;
  return true;
}

/** 单条相对路径清洗：非法返回 null */
function cleanOneDir(raw) {
  if (typeof raw !== 'string') return null;
  const s = raw.trim();
  if (!s) return null;
  if (s.charAt(0) === '/' || s.charAt(0) === '\\') return null; // 绝对路径
  if (/^[A-Za-z]:/.test(s)) return null; // 盘符
  if (s.indexOf('\\') !== -1) return null; // 只允许正斜杠
  if (CTRL_RE.test(s)) return null;
  const rel = s.replace(/\/+$/, '');
  if (!rel || rel.length > MAX_PATH_LEN) return null;
  const segs = rel.split('/');
  if (segs.length > MAX_DEPTH) return null;
  for (let i = 0; i < segs.length; i++) if (!validSegment(segs[i])) return null;
  return segs.join('/');
}

/**
 * 统一清洗目录清单：返回规范化数组（正斜杠相对路径、父目录在前、大小写不敏感去重）。
 * 非法项直接跳过（不抛错）；超过 MAX_DIRS 截断。
 */
function normDirs(raw) {
  const out = [];
  const seen = Object.create(null);
  function add(rel) {
    const key = dirKey(rel);
    if (seen[key]) return;
    if (out.length >= MAX_DIRS) return;
    seen[key] = true;
    out.push(rel);
  }
  const list = Array.isArray(raw) ? raw : [];
  for (let i = 0; i < list.length; i++) {
    if (out.length >= MAX_DIRS) break;
    const rel = cleanOneDir(list[i]);
    if (!rel) continue;
    const segs = rel.split('/');
    for (let j = 1; j < segs.length; j++) add(segs.slice(0, j).join('/'));
    add(rel);
  }
  return out;
}

/** 树名：去空白后合法返回原值，否则返回空串 */
function normalizeTreeName(raw) {
  if (typeof raw !== 'string') return '';
  const s = raw.trim();
  if (!s || s.length > TREE_NAME_MAX || !TREE_NAME_RE.test(s)) return '';
  return s;
}

/** 树名校验：通过返回空串，否则返回中文提示；existingNames 应已排除自身 */
function treeNameError(raw, existingNames) {
  const s = typeof raw === 'string' ? raw.trim() : '';
  if (!s) return '请填写目录树名称';
  if (s.length > TREE_NAME_MAX) return '目录树名称不能超过 ' + TREE_NAME_MAX + ' 个字符';
  if (!TREE_NAME_RE.test(s)) return '目录树名称只能使用英文字母和数字，且必须以字母开头';
  const lower = s.toLowerCase();
  const names = Array.isArray(existingNames) ? existingNames : [];
  if (
    names.some(function (n) {
      return typeof n === 'string' && n.trim().toLowerCase() === lower;
    })
  ) {
    return '已有同名目录树，请换一个名字';
  }
  return '';
}

let seedCache = null;

/** 默认树种子：id 'default'、name 'Default'，dirs 读 assets/project-template.json 并走 normDirs */
function defaultTreeSeed() {
  if (!seedCache) {
    let raw = [];
    try {
      const file = path.join(__dirname, '..', 'assets', 'project-template.json');
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
      raw = parsed && Array.isArray(parsed.dirs) ? parsed.dirs : [];
    } catch (_) {
      raw = [];
    }
    seedCache = normDirs(raw);
  }
  return { id: 'default', name: 'Default', dirs: seedCache.slice() };
}

function defaultStandardTrees() {
  const seed = defaultTreeSeed();
  return { trees: [seed], activeId: seed.id };
}

/** 两套 dirs 清洗后排序集合是否完全一致 */
function sameDirs(a, b) {
  const ka = normDirs(a).map(dirKey).sort();
  const kb = normDirs(b).map(dirKey).sort();
  if (ka.length !== kb.length) return false;
  for (let i = 0; i < ka.length; i++) if (ka[i] !== kb[i]) return false;
  return true;
}

/** 两棵树（对象或 dirs 数组）结构是否完全相同 */
function sameTreeStructure(a, b) {
  const da = Array.isArray(a) ? a : a && Array.isArray(a.dirs) ? a.dirs : [];
  const db = Array.isArray(b) ? b : b && Array.isArray(b.dirs) ? b.dirs : [];
  return sameDirs(da, db);
}

/**
 * 规范化 standardTrees：丢非法/空树/结构重复的树，树名与 id 合法且去重，
 * 最多 3 棵；一棵都没有时回退默认种子；activeId 指向现存树。
 * 幂等：对规范化结果再次调用得到相同结构。
 */
function normalizeStandardTrees(raw) {
  const input = raw && typeof raw === 'object' && Array.isArray(raw.trees) ? raw.trees : [];
  const trees = [];
  const usedIds = Object.create(null);
  const usedNames = Object.create(null);
  const structures = [];

  function uniqueId(base) {
    let id = base;
    let n = 2;
    while (usedIds[id]) {
      id = base + '_' + n;
      n++;
    }
    return id;
  }
  function uniqueName(base) {
    let name = base;
    let n = 2;
    while (usedNames[name.toLowerCase()]) {
      const suffix = String(n);
      name = base.slice(0, TREE_NAME_MAX - suffix.length) + suffix;
      n++;
    }
    return name;
  }

  for (let i = 0; i < input.length; i++) {
    if (trees.length >= MAX_TREES) break;
    const item = input[i];
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const dirs = normDirs(item.dirs);
    if (!dirs.length) continue;
    if (
      structures.some(function (s) {
        return sameDirs(s, dirs);
      })
    ) {
      continue;
    }
    let id = typeof item.id === 'string' ? item.id.trim() : '';
    if (id) id = uniqueId(id);
    else id = uniqueId('tree' + (i + 1));
    usedIds[id] = true;

    const rawName = typeof item.name === 'string' ? item.name.trim() : '';
    let name = normalizeTreeName(rawName);
    if (!name) {
      let cand = rawName.replace(/[^A-Za-z0-9]/g, '');
      if (!/^[A-Za-z]/.test(cand)) cand = 'Tree' + (trees.length + 1);
      cand = cand.slice(0, TREE_NAME_MAX);
      name = normalizeTreeName(cand) || 'Tree' + (trees.length + 1);
    }
    name = uniqueName(name);
    usedNames[name.toLowerCase()] = true;
    structures.push(dirs);
    trees.push({ id: id, name: name, dirs: dirs });
  }

  if (!trees.length) {
    const seed = defaultTreeSeed();
    return { trees: [seed], activeId: seed.id };
  }

  const wanted = raw && typeof raw.activeId === 'string' ? raw.activeId : '';
  const activeId = trees.some(function (t) {
    return t.id === wanted;
  })
    ? wanted
    : trees[0].id;
  return { trees: trees, activeId: activeId };
}

/** settings.standardTrees 兜底补齐：有变化写回并返回 true（migrate 据此置 changed） */
function ensureStandardTrees(settings) {
  if (!settings || typeof settings !== 'object') return false;
  const norm = normalizeStandardTrees(settings.standardTrees);
  if (JSON.stringify(settings.standardTrees) === JSON.stringify(norm)) return false;
  settings.standardTrees = norm;
  return true;
}

/** 当前生效树（settings 缺失/损坏也兜底到默认种子） */
function activeTree(settings) {
  const norm = normalizeStandardTrees(settings && settings.standardTrees);
  for (let i = 0; i < norm.trees.length; i++) {
    if (norm.trees[i].id === norm.activeId) return norm.trees[i];
  }
  return norm.trees[0];
}

function activeTreeDirs(settings) {
  return activeTree(settings).dirs.slice();
}

/**
 * 编辑/新增一棵树时的整份校验（上限、树名、非空、结构判重）。
 * opts.exceptId：编辑现存树时传它的 id（排除自身）。
 * @returns {{ok:boolean, error:string, value?:{name:string, dirs:string[]}}}
 */
function validateTreeDraft(trees, draft, opts) {
  const list = Array.isArray(trees) ? trees : [];
  const exceptId = opts && opts.exceptId ? String(opts.exceptId) : '';
  const others = list.filter(function (t) {
    return t && t.id !== exceptId;
  });
  const isNew = !exceptId || !list.some(function (t) {
    return t && t.id === exceptId;
  });
  const nameErr = treeNameError(
    draft && draft.name,
    others.map(function (t) {
      return t.name;
    })
  );
  if (nameErr) return { ok: false, error: nameErr };
  const dirs = normDirs(draft && draft.dirs);
  if (!dirs.length) return { ok: false, error: '目录树至少要保留一个有效目录' };
  const dupStruct = others.some(function (t) {
    return sameTreeStructure(t.dirs, dirs);
  });
  if (dupStruct) return { ok: false, error: '已有结构完全相同的目录树' };
  if (isNew && list.length >= MAX_TREES) return { ok: false, error: '最多只能保留 ' + MAX_TREES + ' 棵目录树' };
  return { ok: true, error: '', value: { name: normalizeTreeName(draft && draft.name), dirs: dirs } };
}

/**
 * 删除一棵树的前置检查：不能删到 0 棵；删当前生效树前必须另选（isActive 提示调用方）。
 * @returns {{ok:boolean, error:string, isActive?:boolean}}
 */
function canRemoveTree(settings, treeId) {
  const norm = normalizeStandardTrees(settings && settings.standardTrees);
  if (norm.trees.length <= 1) return { ok: false, error: '至少要保留一棵目录树' };
  if (!norm.trees.some(function (t) { return t.id === treeId; })) return { ok: false, error: '目录树不存在' };
  return { ok: true, error: '', isActive: norm.activeId === treeId };
}

module.exports = {
  MAX_TREES,
  MAX_DIRS,
  MAX_DEPTH,
  MAX_PATH_LEN,
  TREE_NAME_MAX,
  TREE_NAME_RE,
  normDirs,
  dirKey,
  normalizeTreeName,
  treeNameError,
  defaultTreeSeed,
  defaultStandardTrees,
  sameTreeStructure,
  normalizeStandardTrees,
  ensureStandardTrees,
  activeTree,
  activeTreeDirs,
  validateTreeDraft,
  canRemoveTree,
};
