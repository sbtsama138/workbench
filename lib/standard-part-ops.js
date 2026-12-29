'use strict';

/**
 * 标准件库 · 收录与规范整理（主进程文件操作，纯 Node，可注入 trash 便于测试）
 * ---------------------------------------------------------------
 * - inspectSource(paths)：从任意位置选文件/文件夹，整理成收录预览所需的结构
 * - intakePart(root, payload)：把来源文件按规范改名后复制进标准件库（默认复制，同名补充/替换）
 * - fixPart(root, payload)：把已有标准件文件夹按规范改名、重排变体、移出不合规文件
 * - trashWithin(root, absPath)：把库内指定文件/文件夹移入系统回收站（不直接永久删除）
 * 所有操作限制在标准件库 root 内或明确的来源路径；失败清理临时目录，不留下半个标准件。
 */
const fs = require('node:fs');
const path = require('node:path');
const PartIds = require('./standard-part-ids');
const Spec = require('../src/modules/knowledge/standard-part-spec');

const MAX_SOURCE_FILES = 500;
const MAX_DEPTH = 6;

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
function within(root, target) {
  const base = path.resolve(root);
  const abs = path.resolve(target);
  const withSep = base.endsWith(path.sep) ? base : base + path.sep;
  return abs === base || abs.startsWith(withSep) ? abs : '';
}
function requireRoot(root) {
  const raw = typeof root === 'string' ? root.trim() : '';
  if (!raw || !path.isAbsolute(raw)) return { ok: false, error: '请选择有效的标准件库文件夹' };
  const abs = path.resolve(raw);
  if (!isPlainDir(abs)) return { ok: false, error: '标准件库文件夹不存在或已被移动' };
  return { ok: true, root: abs };
}
function readDirSafe(dir) {
  try {
    return fs.readdirSync(dir, { withFileTypes: true });
  } catch (_) {
    return null;
  }
}
function tempName(prefix) {
  return '.' + prefix + '-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
}
function sortNames(list) {
  return list.slice().sort(function (a, b) {
    return String(a).localeCompare(String(b), 'zh-Hans-CN', { numeric: true, sensitivity: 'base' });
  });
}
function attachAllowed(ext) {
  return Spec.ATTACH_KINDS.filter(function (k) { return Spec.ATTACH_EXT[k].indexOf(ext) !== -1; });
}
function rawExtOf(fileName) {
  const s = String(fileName || '');
  const i = s.lastIndexOf('.');
  return i > 0 ? s.slice(i + 1) : '';
}
function writeId(dir, code) {
  if (!code) return;
  try { fs.writeFileSync(path.join(dir, '.wb-part-id'), code + '\n', 'utf8'); } catch (_) {}
}

// ---------------- 来源检查（收录预览） ----------------

function collectSource(inputPaths) {
  const list = (Array.isArray(inputPaths) ? inputPaths : [inputPaths]).filter(function (p) { return typeof p === 'string' && p.trim(); });
  const out = [];
  const skipped = [];
  let count = 0;
  function walk(abs, labelBase, rel, depth) {
    if (depth > MAX_DEPTH) throw new Error('文件夹层级太深（最多 ' + MAX_DEPTH + ' 层）');
    const entries = readDirSafe(abs);
    if (!entries) throw new Error('无法读取：' + labelBase);
    entries.forEach(function (e) {
      if (Spec.isIgnoredName(e.name) || e.isSymbolicLink()) return;
      const child = path.join(abs, e.name);
      const childRel = rel ? rel + '/' + e.name : e.name;
      if (e.isDirectory()) {
        walk(child, labelBase, childRel, depth + 1);
        return;
      }
      if (!e.isFile()) return;
      count++;
      if (count > MAX_SOURCE_FILES) throw new Error('一次最多收录 ' + MAX_SOURCE_FILES + ' 个文件');
      const ext = Spec.extOf(e.name);
      if (Spec.ALL_EXT.indexOf(ext) === -1) {
        skipped.push({ name: e.name, rel: labelBase ? labelBase + '/' + childRel : childRel, reason: '文件类型不在允许清单' });
        return;
      }
      out.push({ path: child, name: e.name, rel: labelBase ? labelBase + '/' + childRel : childRel, ext: ext, fileExt: rawExtOf(e.name) });
    });
  }
  list.forEach(function (raw) {
    const abs = path.resolve(raw.trim());
    let st;
    try {
      st = fs.lstatSync(abs);
    } catch (_) {
      throw new Error('来源不存在或已被移动：' + raw);
    }
    if (st.isSymbolicLink()) throw new Error('不支持符号链接/快捷方式：' + raw);
    if (st.isDirectory()) {
      const label = path.basename(abs);
      walk(abs, label, '', 0);
    } else if (st.isFile()) {
      count++;
      if (count > MAX_SOURCE_FILES) throw new Error('一次最多收录 ' + MAX_SOURCE_FILES + ' 个文件');
      const ext = Spec.extOf(path.basename(abs));
      if (Spec.ALL_EXT.indexOf(ext) === -1) {
        skipped.push({ name: path.basename(abs), rel: path.basename(abs), reason: '文件类型不在允许清单' });
      } else {
        out.push({ path: abs, name: path.basename(abs), rel: path.basename(abs), ext: ext, fileExt: rawExtOf(path.basename(abs)) });
      }
    }
  });
  return { files: out, skipped: skipped };
}

function inspectSource(inputPaths) {
  try {
    const got = collectSource(inputPaths);
    if (!got.files.length) {
      return { ok: false, error: '没有找到可以收录的文件（只收 CATPart、stp、CATDrawing、PDF、Word/Excel 等允许类型）' };
    }
    const mainNames = got.files.filter(function (f) { return !!Spec.mainExt(f.ext); }).map(function (f) { return f.name; });
    const sug = Spec.suggestFromMainFiles(mainNames);
    const groupByName = Object.create(null);
    sug.groups.forEach(function (g) {
      g.files.forEach(function (fn) { groupByName[fn] = g; });
    });
    const files = got.files.map(function (f, i) {
      const medKind = Spec.mainExt(f.ext);
      if (medKind) {
        const g = groupByName[f.name];
        return {
          id: 'f' + i, path: f.path, name: f.name, rel: f.rel, ext: f.ext, fileExt: f.fileExt,
          kind: 'main', medKind: medKind, groupKey: g ? g.key : '',
          suggestedVariant: g ? g.variant : '', suggestedRole: '',
        };
      }
      const roles = attachAllowed(f.ext);
      const guessed = Spec.suggestAttachKind(f.name);
      return {
        id: 'f' + i, path: f.path, name: f.name, rel: f.rel, ext: f.ext, fileExt: f.fileExt,
        kind: 'attach', medKind: '', groupKey: '', suggestedVariant: '',
        suggestedRole: roles.indexOf(guessed) !== -1 ? guessed : roles[0] || '',
      };
    });
    let has3d = false;
    files.forEach(function (f) { if (f.medKind === 'main3d') has3d = true; });
    return {
      ok: true,
      files: files,
      skipped: got.skipped,
      groups: sug.groups.map(function (g) { return { key: g.key, variant: g.variant, exts: g.exts }; }),
      suggestedName: sug.name,
      variantMode: sug.variantMode,
      has3d: has3d,
    };
  } catch (e) {
    return { ok: false, error: (e && e.message) || '读取来源失败' };
  }
}

// ---------------- 目标文件名计算（收录与整理共用） ----------------

/**
 * entries: [{ ext, kind:'main'|'attach'|'trash', variant?, role? }]
 * 返回 { ok, targets:[...], dropped:[...] } 或 { ok:false, error }
 */
function computeTargets(entries, partName, allowNo3d) {
  const normName = Spec.normPartName(partName);
  const nameErr = Spec.partNameError(normName);
  if (nameErr) return { ok: false, error: nameErr };
  const mains = entries.filter(function (e) { return e.kind !== 'trash' && (e.kind === 'main' || !!Spec.mainExt(e.ext)); });
  const attaches = entries.filter(function (e) { return e.kind !== 'trash' && e.kind === 'attach' && !Spec.mainExt(e.ext); });
  const dropped = entries.filter(function (e) { return e.kind === 'trash'; });
  const variants = mains.map(function (e) { return Spec.normVariant(e.variant || ''); });
  const anyVariant = variants.some(function (v) { return !!v; });
  if (anyVariant) {
    for (let i = 0; i < mains.length; i++) {
      const ve = Spec.variantError(variants[i]);
      if (ve) return { ok: false, error: '主数据「' + (mains[i].name || mains[i].rel || '') + '」：' + ve };
    }
  } else if (variants.some(function (v) { return v && v !== ''; })) {
    return { ok: false, error: '变体代号不合法' };
  }
  const targets = [];
  const seen = Object.create(null);
  let cnt3d = 0;
  mains.forEach(function (e, i) {
    const medKind = Spec.mainExt(e.ext);
    if (!medKind) return;
    const target = Spec.targetMainName(normName, variants[i], e.fileExt || e.ext);
    const low = target.toLowerCase();
    if (seen[low]) return targets.push({ error: '文件名重复：' + target });
    seen[low] = true;
    if (medKind === 'main3d') cnt3d++;
    targets.push({ src: e, targetName: target, kind: 'main', variant: variants[i], ext: e.ext });
  });
  if (targets.some(function (t) { return t.error; })) return { ok: false, error: '整理后文件名有重复，请检查变体代号' };
  if (!cnt3d && !allowNo3d) return { ok: false, error: '至少要有 1 份三维主数据（CATPart、stp、step、3dxml 之一）' };
  const counters = Object.create(null);
  for (const e of attaches) {
    if (Spec.ATTACH_KINDS.indexOf(e.role) === -1) return { ok: false, error: '附件「' + (e.name || e.rel || '') + '」请选择用途（说明 / 图纸 / 检验 / 图片）' };
    if (Spec.ATTACH_EXT[e.role].indexOf(e.ext) === -1) return { ok: false, error: '「-' + e.role + '」不能使用 .' + e.ext + ' 文件' };
    const ck = e.role + '|' + e.ext;
    counters[ck] = (counters[ck] || 0) + 1;
    const target = Spec.targetAttachName(normName, e.role, counters[ck], e.fileExt || e.ext);
    const low = target.toLowerCase();
    if (seen[low]) return { ok: false, error: '文件名重复：' + target };
    seen[low] = true;
    targets.push({ src: e, targetName: target, kind: 'attach', role: e.role, index: counters[ck], ext: e.ext });
  }
  return { ok: true, targets: targets, dropped: dropped, has3d: cnt3d > 0 };
}

function copyIntoTemp(stageDir, plan, resolveSrc) {
  fs.mkdirSync(stageDir, { recursive: true });
  const copied = [];
  for (const t of plan.targets) {
    const src = resolveSrc(t.src);
    const dest = path.join(stageDir, t.targetName);
    fs.copyFileSync(src, dest);
    copied.push({ src: src, targetName: t.targetName, kind: t.kind, variant: t.variant || '', role: t.role || '' });
  }
  return copied;
}
function cleanup(dir) {
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_) {}
}
async function trashDir(abs, opts) {
  if (!opts || typeof opts.trash !== 'function') throw new Error('当前环境不支持移到回收站');
  await Promise.resolve(opts.trash(abs));
}
/** 库根目录或大类目录下的散落文件被收录成功后，移走原散落文件（其它位置来源只复制不动） */
function cleanupLooseSources(root, srcs) {
  (srcs || []).forEach(function (src) {
    const abs = path.resolve(src);
    const dir = path.dirname(abs);
    const isLoose = dir.toLowerCase() === root.toLowerCase() || path.dirname(dir).toLowerCase() === root.toLowerCase();
    if (!isLoose) return;
    try {
      if (fs.existsSync(abs) && isPlainFile(abs)) fs.unlinkSync(abs);
    } catch (_) {}
  });
}

function has3dInDir(dir) {
  const list = readDirSafe(dir) || [];
  return list.some(function (e) { return e.isFile() && Spec.mainExt(Spec.extOf(e.name)) === 'main3d'; });
}

// ---------------- 收录 ----------------

async function intakePart(rootInput, payload, opts) {
  const r = requireRoot(rootInput);
  if (!r.ok) return r;
  const root = r.root;
  const p = payload && typeof payload === 'object' ? payload : {};
  const category = String(p.category || '').trim();
  const catErr = Spec.categoryNameError(category);
  if (catErr) return { ok: false, error: '大类：' + catErr };
  const partName = Spec.normPartName(p.name);
  const nameErr = Spec.partNameError(partName);
  if (nameErr) return { ok: false, error: nameErr };
  const alias = String(p.alias || '').trim();
  const aliasErr = Spec.aliasError(alias);
  if (aliasErr) return { ok: false, error: aliasErr };
  const files = Array.isArray(p.files) ? p.files : [];
  if (!files.length) return { ok: false, error: '请先选择要收录的文件' };
  const entries = [];
  for (const f of files) {
    if (!f || typeof f.path !== 'string' || !path.isAbsolute(f.path)) return { ok: false, error: '来源文件路径不合法' };
    if (!isPlainFile(f.path)) return { ok: false, error: '来源文件不存在或已被移动：' + path.basename(f.path) };
    const name = path.basename(f.path);
    const ext = Spec.extOf(name);
    if (Spec.ALL_EXT.indexOf(ext) === -1) return { ok: false, error: '文件类型不允许：' + name };
    const isMain = !!Spec.mainExt(ext);
    const fileExt = rawExtOf(name);
    if (isMain) entries.push({ path: f.path, name: name, ext: ext, fileExt: fileExt, kind: 'main', variant: f.variant || '' });
    else entries.push({ path: f.path, name: name, ext: ext, fileExt: fileExt, kind: 'attach', role: f.role || '' });
  }
  const catAbs = within(root, path.join(root, category));
  if (!catAbs) return { ok: false, error: '大类路径不合法' };
  const targetDir = within(root, path.join(catAbs, partName));
  if (!targetDir) return { ok: false, error: '目标路径不合法' };
  const exists = fs.existsSync(targetDir);
  if (exists && !isPlainDir(targetDir)) return { ok: false, error: '目标位置已有同名文件：' + partName };
  const mode = p.conflictMode === 'supplement' ? 'supplement' : p.conflictMode === 'replace' ? 'replace' : '';
  if (exists && !mode) {
    const existing = (readDirSafe(targetDir) || []).filter(function (e) { return !Spec.isIgnoredName(e.name); }).map(function (e) { return e.name; });
    return { ok: false, conflict: true, error: '已存在同名标准件：' + partName, category: category, name: partName, existing: sortNames(existing) };
  }
  const allowNo3d = mode === 'supplement' && exists && has3dInDir(targetDir);
  const built = computeTargets(entries, partName, allowNo3d);
  if (!built.ok) return built;
  if (fs.existsSync(catAbs) && !isPlainDir(catAbs)) return { ok: false, error: '大类位置已有同名文件' };
  let createdCategory = false;
  if (!fs.existsSync(catAbs)) {
    try { fs.mkdirSync(catAbs); createdCategory = true; } catch (e) { return { ok: false, error: '创建大类失败：' + ((e && e.message) || '未知错误') }; }
  }
  const stage = within(root, path.join(root, tempName('wb-intake')));
  if (!stage) return { ok: false, error: '临时目录不合法' };
  try {
    const copied = copyIntoTemp(stage, built, function (e) { return e.path; });
    const existingCode = exists ? PartIds.readCode(targetDir) : '';
    if (existingCode) writeId(stage, existingCode);
    if (!exists) {
      fs.renameSync(stage, targetDir);
      cleanupLooseSources(root, copied.map(function (x) { return x.src; }));
      return { ok: true, category: category, name: partName, alias: alias, files: copied.map(function (x) { return x.targetName; }), mode: 'new', code: existingCode };
    }
    if (mode === 'supplement') {
      const existingNames = (readDirSafe(targetDir) || []).map(function (e) { return e.name.toLowerCase(); });
      const have = Object.create(null);
      existingNames.forEach(function (n) { have[n] = true; });
      const added = [];
      const addedSrcs = [];
      const skippedExisting = [];
      for (const x of copied) {
        if (have[x.targetName.toLowerCase()]) { skippedExisting.push(x.targetName); continue; }
        fs.renameSync(path.join(stage, x.targetName), path.join(targetDir, x.targetName));
        added.push(x.targetName);
        addedSrcs.push(x.src);
      }
      cleanup(stage);
      cleanupLooseSources(root, addedSrcs);
      return { ok: true, category: category, name: partName, alias: alias, files: added, skippedExisting: skippedExisting, mode: 'supplement', code: existingCode };
    }
    // replace：旧文件夹先移走备份，再换上新文件夹，最后把旧文件夹移入回收站
    const backup = within(root, path.join(root, tempName('wb-old')));
    if (!backup) { cleanup(stage); return { ok: false, error: '备份路径不合法' }; }
    fs.renameSync(targetDir, backup);
    try {
      fs.renameSync(stage, targetDir);
    } catch (e) {
      try { fs.renameSync(backup, targetDir); } catch (_) {}
      cleanup(stage);
      return { ok: false, error: '替换失败：' + ((e && e.message) || '未知错误') };
    }
    let warning = '';
    try {
      await trashDir(backup, opts);
    } catch (e) {
      warning = '旧文件未能移入回收站：' + ((e && e.message) || '未知错误');
    }
    cleanupLooseSources(root, copied.map(function (x) { return x.src; }));
    return { ok: true, category: category, name: partName, alias: alias, files: copied.map(function (x) { return x.targetName; }), mode: 'replace', code: existingCode, warning: warning };
  } catch (e) {
    cleanup(stage);
    if (createdCategory) {
      try { if (fs.readdirSync(catAbs).length === 0) fs.rmdirSync(catAbs); } catch (_) {}
    }
    return { ok: false, error: '收录失败：' + ((e && e.message) || '未知错误') };
  }
}

// ---------------- 已有标准件按规范整理 ----------------

async function fixPart(rootInput, payload, opts) {
  const r = requireRoot(rootInput);
  if (!r.ok) return r;
  const root = r.root;
  const p = payload && typeof payload === 'object' ? payload : {};
  const category = String(p.category || '').trim();
  const oldPart = String(p.part || '').trim();
  const newCategory = String(p.newCategory || category).trim();
  const newName = Spec.normPartName(p.newName || oldPart);
  const nameErr = Spec.partNameError(newName);
  if (nameErr) return { ok: false, error: nameErr };
  const catErr = Spec.categoryNameError(newCategory);
  if (catErr) return { ok: false, error: '大类：' + catErr };
  const oldCatAbs = within(root, path.join(root, category));
  const srcDir = oldCatAbs ? within(root, path.join(oldCatAbs, oldPart)) : '';
  if (!oldCatAbs || !isPlainDir(oldCatAbs)) return { ok: false, error: '大类不存在或已被移动：' + category };
  if (!srcDir || !isPlainDir(srcDir)) return { ok: false, error: '标准件文件夹不存在或已被移动：' + oldPart };
  const dirents = readDirSafe(srcDir) || [];
  const subDirs = dirents.filter(function (e) { return e.isDirectory() && !Spec.isIgnoredName(e.name) && !e.isSymbolicLink(); });
  if (subDirs.length) return { ok: false, error: '文件夹里还有子文件夹，请先点「把文件移到本层」再整理名字' };
  const visible = dirents.filter(function (e) { return e.isFile() && !Spec.isIgnoredName(e.name) && !e.isSymbolicLink(); }).map(function (e) { return e.name; });
  const incoming = Array.isArray(p.files) ? p.files : [];
  const byName = Object.create(null);
  incoming.forEach(function (f) {
    if (!f || !f.name) return;
    byName[String(f.name)] = f;
  });
  const entries = [];
  for (const name of visible) {
    const f = byName[name];
    if (!f) return { ok: false, error: '整理清单缺少文件：' + name + '（请刷新后重试）' };
    const ext = Spec.extOf(name);
    const kind = f.kind === 'trash' ? 'trash' : f.kind === 'attach' || !Spec.mainExt(ext) ? 'attach' : 'main';
    entries.push({ name: name, ext: ext, fileExt: rawExtOf(name), kind: kind, variant: f.variant || '', role: f.role || '' });
  }
  for (const f of incoming) {
    if (f && f.name && visible.indexOf(String(f.name)) === -1) return { ok: false, error: '整理清单里有不存在的文件：' + f.name };
  }
  const built = computeTargets(entries, newName);
  if (!built.ok) return built;
  if (!built.targets.length) return { ok: false, error: '没有可以保留的文件' };

  let newCatAbs = within(root, path.join(root, newCategory));
  if (!newCatAbs) return { ok: false, error: '大类路径不合法' };
  let createdCategory = false;
  if (!fs.existsSync(newCatAbs)) {
    try { fs.mkdirSync(newCatAbs); createdCategory = true; } catch (e) { return { ok: false, error: '创建大类失败：' + ((e && e.message) || '未知错误') }; }
  } else if (!isPlainDir(newCatAbs)) {
    return { ok: false, error: '大类位置已有同名文件' };
  }
  const dstDir = within(root, path.join(newCatAbs, newName));
  if (!dstDir) return { ok: false, error: '目标路径不合法' };
  const samePath = path.resolve(dstDir).toLowerCase() === path.resolve(srcDir).toLowerCase();
  if (!samePath && fs.existsSync(dstDir)) return { ok: false, error: '目标位置已经有同名标准件：' + newName };

  const stage = within(root, path.join(root, tempName('wb-fix')));
  const backup = within(root, path.join(root, tempName('wb-old')));
  if (!stage || !backup) return { ok: false, error: '临时目录不合法' };
  try {
    const copied = copyIntoTemp(stage, built, function (e) { return path.join(srcDir, e.name); });
    const code = PartIds.readCode(srcDir);
    if (code) writeId(stage, code);
    fs.renameSync(srcDir, backup);
    try {
      fs.renameSync(stage, dstDir);
    } catch (e) {
      try { fs.renameSync(backup, srcDir); } catch (_) {}
      cleanup(stage);
      return { ok: false, error: '整理失败：' + ((e && e.message) || '未知错误') };
    }
    let warning = '';
    try {
      await trashDir(backup, opts);
    } catch (e) {
      warning = '旧文件未能移入回收站，已留在标准件库临时目录：' + path.basename(backup);
    }
    return {
      ok: true, category: newCategory, name: newName, code: code,
      files: copied.map(function (x) { return x.targetName; }),
      moved: samePath && newName === oldPart ? 'rename' : 'move',
      warning: warning,
    };
  } catch (e) {
    cleanup(stage);
    if (createdCategory) {
      try { if (fs.readdirSync(newCatAbs).length === 0) fs.rmdirSync(newCatAbs); } catch (_) {}
    }
    return { ok: false, error: '整理失败：' + ((e && e.message) || '未知错误') };
  }
}

async function trashWithin(rootInput, targetAbs, opts) {
  const r = requireRoot(rootInput);
  if (!r.ok) return r;
  const root = r.root;
  const abs = typeof targetAbs === 'string' ? path.resolve(targetAbs) : '';
  if (!abs || !within(root, abs) || abs.toLowerCase() === root.toLowerCase()) return { ok: false, error: '只能移出标准件库里面的文件或文件夹' };
  if (!fs.existsSync(abs)) return { ok: false, error: '要移出的内容已经不在' };
  try {
    await trashDir(abs, opts);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: '移到回收站失败：' + ((e && e.message) || '未知错误') };
  }
}

module.exports = {
  inspectSource: inspectSource,
  computeTargets: computeTargets,
  intakePart: intakePart,
  fixPart: fixPart,
  trashWithin: trashWithin,
};
