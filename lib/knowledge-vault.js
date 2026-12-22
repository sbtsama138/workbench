'use strict';

/**
 * 知识库 · 仓库文件层（纯 Node，无 Electron 依赖，可用临时目录直接测试）
 * ---------------------------------------------------------------
 * 只做三件事：读写 knowledge-prefs.json、确保仓库目录存在、把纯逻辑生成的笔记安全落盘。
 * 安全边界：
 *   1. 只覆盖/清理带 `<!-- wb:generated -->` 标记的自动笔记；同名手写文件不覆盖（记入 skippedConflicts）。
 *   2. 经验总结只在文件不存在时创建一次，之后永远不覆盖、不删除。
 *   3. 所有相对路径都解析到 vaultPath 之内，拒绝 `..` 越界。
 */
const fs = require('node:fs');
const path = require('node:path');
const KM = require('../src/modules/knowledge/knowledge-model');
const Notes = require('../src/modules/knowledge/knowledge-notes');

const CONFIG_FILE = 'knowledge-prefs.json';

function isDir(p) {
  try {
    return fs.statSync(p).isDirectory();
  } catch (_) {
    return false;
  }
}

function loadConfig(file) {
  try {
    return KM.normalizeConfig(JSON.parse(fs.readFileSync(file, 'utf8')));
  } catch (_) {
    return KM.normalizeConfig(null);
  }
}

function saveConfig(file, cfg) {
  const norm = KM.normalizeConfig(cfg);
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(norm, null, 2), 'utf8');
    fs.renameSync(tmp, file);
  } catch (_) {
    /* 配置写不进不阻断本次运行，下次操作会重试 */
  }
  return norm;
}

function resolveInVault(vault, rel) {
  const base = path.resolve(vault);
  const parts = String(rel || '').split('/').filter(function (s) {
    return s && s !== '.';
  });
  if (!parts.length || parts.some(function (s) { return s === '..'; })) return '';
  const abs = path.resolve(base, parts.join(path.sep));
  const baseWithSep = base.endsWith(path.sep) ? base : base + path.sep;
  return abs === base || abs.startsWith(baseWithSep) ? abs : '';
}

function writeAtomic(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, text, 'utf8');
  try {
    fs.renameSync(tmp, file);
    return;
  } catch (_) {
    /* 目标被 Obsidian/杀软占用时退化为直接写，tmp 清掉不留半截 */
  }
  fs.writeFileSync(file, text, 'utf8');
  try {
    fs.unlinkSync(tmp);
  } catch (_) {}
}

function walkMarkdown(rootDir, baseRel, out) {
  let list = [];
  try {
    list = fs.readdirSync(rootDir, { withFileTypes: true });
  } catch (_) {
    return;
  }
  list.forEach(function (e) {
    if (e.name === '.obsidian' || e.name === '.trash' || e.name === 'node_modules') return;
    const abs = path.join(rootDir, e.name);
    const rel = baseRel ? baseRel + '/' + e.name : e.name;
    if (e.isDirectory()) walkMarkdown(abs, rel, out);
    else if (e.isFile() && /\.md$/i.test(e.name)) out.push({ abs: abs, rel: rel });
  });
}

function pruneEmptyDirs(rootDir, baseRel, keepRoot) {
  let list = [];
  try {
    list = fs.readdirSync(rootDir, { withFileTypes: true });
  } catch (_) {
    return;
  }
  list.forEach(function (e) {
    if (!e.isDirectory() || e.name === '.obsidian' || e.name === '.trash') return;
    pruneEmptyDirs(path.join(rootDir, e.name), baseRel ? baseRel + '/' + e.name : e.name, false);
  });
  if (keepRoot) return;
  try {
    if (fs.readdirSync(rootDir).length === 0) fs.rmdirSync(rootDir);
  } catch (_) {}
}

/** 确保仓库根目录与最小 .obsidian 存在（不覆盖用户已有 Obsidian 配置） */
function ensureVault(vaultPath) {
  const raw = typeof vaultPath === 'string' ? vaultPath.trim() : '';
  if (!raw || !path.isAbsolute(raw)) return { ok: false, error: '请选择有效的知识库文件夹' };
  const vault = path.resolve(raw);
  try {
    fs.mkdirSync(vault, { recursive: true });
    const obs = path.join(vault, '.obsidian');
    fs.mkdirSync(obs, { recursive: true });
    const appJson = path.join(obs, 'app.json');
    if (!fs.existsSync(appJson)) writeAtomic(appJson, '{}\n');
  } catch (e) {
    return { ok: false, error: '无法创建知识库文件夹：' + ((e && e.message) || '未知错误') };
  }
  return { ok: true, vaultPath: vault };
}

/**
 * 同步知识库（把 data 快照写成自动笔记）。
 * 不直接改 config 文件；返回 projectFolders 供调用方持久化，以及 projectNotes（绝对路径）供打开。
 */
function syncVault(data, config, opts) {
  const cfg = KM.normalizeConfig(config);
  if (!cfg.vaultPath) return { ok: false, error: '尚未设置知识库文件夹' };
  const ensured = ensureVault(cfg.vaultPath);
  if (!ensured.ok) return ensured;
  const vault = ensured.vaultPath;

  let build;
  try {
    build = Notes.buildNotes(data || {}, { today: opts && opts.today, standardPartsPath: cfg.standardPartsPath });
  } catch (e) {
    return { ok: false, error: '生成知识库笔记失败：' + ((e && e.message) || '未知错误') };
  }

  const folders = Object.assign({}, cfg.projectFolders);
  const renamed = [];
  // 项目改名：把旧项目文件夹（连同用户手写笔记）搬到新名字，避免手写内容留在旧目录
  Object.keys(build.projectNotes).forEach(function (id) {
    const desired = build.projectNotes[id].folder;
    const old = folders[id];
    if (old && old !== desired) {
      const oldAbs = resolveInVault(vault, old);
      const newAbs = resolveInVault(vault, desired);
      if (oldAbs && newAbs && isDir(oldAbs) && !fs.existsSync(newAbs)) {
        try {
          fs.renameSync(oldAbs, newAbs);
          renamed.push({ id: id, from: old, to: desired });
          const oldKey = old.split('/').pop();
          const newKey = desired.split('/').pop();
          const oldExp = path.join(newAbs, oldKey + '-经验总结.md');
          const newExp = path.join(newAbs, newKey + '-经验总结.md');
          if (oldExp !== newExp && fs.existsSync(oldExp) && !fs.existsSync(newExp)) {
            try {
              fs.renameSync(oldExp, newExp);
            } catch (_) {}
          }
        } catch (_) {}
      }
    }
    folders[id] = desired;
  });
  Object.keys(folders).forEach(function (id) {
    if (!build.projectNotes[id]) delete folders[id];
  });

  const written = [];
  const skippedConflicts = [];
  const errors = [];
  const desiredSet = Object.create(null);
  build.notes.forEach(function (n) {
    desiredSet[n.rel] = true;
    const abs = resolveInVault(vault, n.rel);
    if (!abs) {
      errors.push({ rel: n.rel, error: '非法路径' });
      return;
    }
    try {
      if (fs.existsSync(abs)) {
        const old = fs.readFileSync(abs, 'utf8');
        if (old.indexOf(Notes.GEN_MARK) === -1) {
          skippedConflicts.push(n.rel);
          return;
        }
        if (old === n.content) return;
      }
      writeAtomic(abs, n.content);
      written.push(n.rel);
    } catch (e) {
      errors.push({ rel: n.rel, error: (e && e.message) || '写入失败' });
    }
  });

  let createdExperience = 0;
  build.experiences.forEach(function (exp) {
    const abs = resolveInVault(vault, exp.rel);
    if (!abs || fs.existsSync(abs)) return;
    try {
      writeAtomic(abs, exp.content);
      createdExperience++;
    } catch (e) {
      errors.push({ rel: exp.rel, error: (e && e.message) || '写入失败' });
    }
  });

  // 清理已删除/改名项目遗留的自动笔记（只删带标记的文件；手写笔记保留）
  const removed = [];
  const managedRoots = ['项目', '主机厂', '外部参考', '标准件'];
  const existing = [];
  managedRoots.forEach(function (sub) {
    const abs = resolveInVault(vault, sub);
    if (abs && isDir(abs)) walkMarkdown(abs, sub, existing);
  });
  existing.forEach(function (f) {
    if (desiredSet[f.rel]) return;
    try {
      const text = fs.readFileSync(f.abs, 'utf8');
      if (text.indexOf(Notes.GEN_MARK) === -1) return;
      fs.unlinkSync(f.abs);
      removed.push(f.rel);
    } catch (_) {}
  });
  managedRoots.forEach(function (sub) {
    const abs = resolveInVault(vault, sub);
    if (!abs || !isDir(abs)) return;
    pruneEmptyDirs(abs, sub, true);
    try {
      if (fs.readdirSync(abs).length === 0) fs.rmdirSync(abs);
    } catch (_) {}
  });
  // 旧版「参考关系总览」已停用：只清理仓库根目录下带自动标记的那一份
  (function removeLegacyRefOverview() {
    const abs = resolveInVault(vault, '参考关系总览.md');
    if (!abs || !fs.existsSync(abs)) return;
    try {
      const text = fs.readFileSync(abs, 'utf8');
      if (text.indexOf(Notes.GEN_MARK) === -1) return;
      fs.unlinkSync(abs);
      removed.push('参考关系总览.md');
    } catch (_) {}
  })();

  const projectNotes = Object.create(null);
  Object.keys(build.projectNotes).forEach(function (id) {
    const abs = resolveInVault(vault, build.projectNotes[id].overview);
    if (abs) projectNotes[id] = abs;
  });
  const homeNote = resolveInVault(vault, build.homeRel);

  return {
    ok: errors.length === 0,
    error: errors.length ? errors[0].error : '',
    vaultPath: vault,
    written: written,
    writtenCount: written.length,
    unchangedCount: build.notes.length - written.length - skippedConflicts.length,
    skippedConflicts: skippedConflicts,
    removed: removed,
    removedCount: removed.length,
    createdExperience: createdExperience,
    renamed: renamed,
    errors: errors,
    projectNotes: projectNotes,
    homeNote: homeNote,
    projectFolders: folders,
    noteCount: build.notes.length,
  };
}

module.exports = {
  CONFIG_FILE,
  loadConfig,
  saveConfig,
  resolveInVault,
  ensureVault,
  syncVault,
};
