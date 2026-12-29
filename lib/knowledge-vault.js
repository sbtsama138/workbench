'use strict';

/**
 * 记忆宫殿 · 仓库文件层（纯 Node，无 Electron 依赖，可用临时目录直接测试）
 * ---------------------------------------------------------------
 * 生成区固定在 记忆宫殿/ 下（整页可重写，只覆盖带 `<!-- wb:generated -->` 的自动页）；
 * 我的笔记/ 归用户，不覆盖、不删除、不搬家。
 * 安全边界：
 *   1. 带标记的自动页被手改（与上次写入的指纹不一致）→ 恢复标准内容并记入 restored 提示一次；
 *   2. 标记被删或同名手写文件 → 不覆盖、不删除，记入 protectedFiles，由用户选「转为我的笔记 / 恢复自动生成」；
 *   3. 升级（旧布局 → 新布局）先整份备份旧配置 / 数据 / 旧笔记，备份失败不做任何改动；
 *   4. 所有相对路径都解析到 vaultPath 之内，拒绝 `..` 越界。
 */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const KM = require('../src/modules/knowledge/knowledge-model');
const Notes = require('../src/modules/knowledge/knowledge-notes');

const CONFIG_FILE = 'knowledge-prefs.json';
const AUTO_ROOT = Notes.AUTO_ROOT;
const MY_ROOT = '我的笔记';
const LEGACY_ROOTS = ['项目', '主机厂', '外部参考', '标准件'];

function isDir(p) {
  try {
    return fs.statSync(p).isDirectory();
  } catch (_) {
    return false;
  }
}
function hashText(text) {
  return crypto.createHash('sha1').update(String(text || ''), 'utf8').digest('hex').slice(0, 16);
}
function stamp() {
  const d = new Date();
  const p2 = (n) => String(n).padStart(2, '0');
  return d.getFullYear() + p2(d.getMonth() + 1) + p2(d.getDate()) + '-' + p2(d.getHours()) + p2(d.getMinutes()) + p2(d.getSeconds());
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

function pruneEmptyDirs(rootDir, keepRoot) {
  let list = [];
  try {
    list = fs.readdirSync(rootDir, { withFileTypes: true });
  } catch (_) {
    return;
  }
  list.forEach(function (e) {
    if (!e.isDirectory() || e.name === '.obsidian' || e.name === '.trash') return;
    pruneEmptyDirs(path.join(rootDir, e.name), false);
  });
  if (keepRoot) return;
  try {
    if (fs.readdirSync(rootDir).length === 0) fs.rmdirSync(rootDir);
  } catch (_) {}
}

/** 确保仓库根目录与最小 .obsidian 存在（不覆盖用户已有 Obsidian 配置） */
function ensureVault(vaultPath) {
  const raw = typeof vaultPath === 'string' ? vaultPath.trim() : '';
  if (!raw || !path.isAbsolute(raw)) return { ok: false, error: '请选择有效的记忆宫殿文件夹' };
  const vault = path.resolve(raw);
  try {
    fs.mkdirSync(vault, { recursive: true });
    const obs = path.join(vault, '.obsidian');
    fs.mkdirSync(obs, { recursive: true });
    const appJson = path.join(obs, 'app.json');
    if (!fs.existsSync(appJson)) writeAtomic(appJson, '{}\n');
  } catch (e) {
    return { ok: false, error: '无法创建记忆宫殿文件夹：' + ((e && e.message) || '未知错误') };
  }
  return { ok: true, vaultPath: vault };
}

/**
 * 升级前整份备份：知识库配置、工作台数据、文件档案索引、旧布局里的全部 .md。
 * 任何一步失败都抛错，由调用方中止迁移（不改动任何笔记）。
 */
function backupBeforeUpgrade(vault, opts) {
  const o = opts || {};
  const base = o.backupRoot || (o.dataDir ? path.join(o.dataDir, 'backups') : path.join(vault, '.wb-backup'));
  const dest = path.join(base, 'memory-palace-upgrade-' + stamp());
  fs.mkdirSync(dest, { recursive: true });
  const copied = [];
  function copyOne(src, rel) {
    if (!fs.existsSync(src)) return;
    const to = path.join(dest, rel);
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.copyFileSync(src, to);
    copied.push(rel);
  }
  if (o.configPath) copyOne(o.configPath, 'knowledge-prefs.json');
  if (o.dataDir) {
    copyOne(path.join(o.dataDir, 'workbench-data.json'), 'workbench-data.json');
    copyOne(path.join(o.dataDir, 'assets', 'state.json'), 'assets-state.json');
  }
  const oldNotes = [];
  [AUTO_ROOT].concat(LEGACY_ROOTS).forEach(function (sub) {
    const abs = path.join(vault, sub);
    if (isDir(abs)) walkMarkdown(abs, sub, oldNotes);
  });
  ['主页.md', '参考关系总览.md'].forEach(function (f) {
    const abs = path.join(vault, f);
    if (fs.existsSync(abs)) oldNotes.push({ abs: abs, rel: f });
  });
  oldNotes.forEach(function (f) {
    copyOne(f.abs, path.join('vault', f.rel));
  });
  return { dir: dest, copied: copied };
}

/**
 * 同步记忆宫殿（把 data 快照写成只读自动页）。
 * opts: { today, assetsState, dataDir, configPath, backupRoot }
 */
function syncVault(data, config, opts) {
  const o = opts || {};
  const cfg = KM.normalizeConfig(config);
  if (!cfg.vaultPath) return { ok: false, error: '尚未设置记忆宫殿文件夹' };
  const ensured = ensureVault(cfg.vaultPath);
  if (!ensured.ok) return ensured;
  const vault = ensured.vaultPath;
  const migrating = cfg.layout !== 2;
  const myNotes = Object.assign({}, cfg.myNotes);
  let upgradeBackup = '';

  if (migrating) {
    try {
      upgradeBackup = backupBeforeUpgrade(vault, o).dir;
    } catch (e) {
      return { ok: false, error: '升级前备份失败，本次没有改动任何笔记：' + ((e && e.message) || '未知错误') };
    }
    const projects = Array.isArray(data && data.projects) ? data.projects : [];
    projects.forEach(function (p) {
      if (!p || !p.id || myNotes[p.id]) return;
      const rel = Notes.legacyExperienceRel(p, projects);
      const abs = resolveInVault(vault, rel);
      if (abs && fs.existsSync(abs)) myNotes[p.id] = rel;
    });
  }

  let build;
  try {
    build = Notes.buildNotes(data || {}, {
      today: o.today,
      standardPartsPath: cfg.standardPartsPath,
      assetsState: o.assetsState || null,
      myNotes: myNotes,
    });
  } catch (e) {
    return { ok: false, error: '生成记忆宫殿笔记失败：' + ((e && e.message) || '未知错误') };
  }

  const digests = Object.assign({}, cfg.digests);
  const written = [];
  const restored = [];
  const protectedFiles = [];
  const errors = [];
  let unchanged = 0;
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
          protectedFiles.push(n.rel);
          return;
        }
        if (old === n.content) {
          unchanged++;
          digests[n.rel] = hashText(n.content);
          return;
        }
        if (digests[n.rel] && digests[n.rel] !== hashText(old)) restored.push(n.rel);
        writeAtomic(abs, n.content);
        digests[n.rel] = hashText(n.content);
        written.push(n.rel);
      } else {
        writeAtomic(abs, n.content);
        digests[n.rel] = hashText(n.content);
        written.push(n.rel);
      }
    } catch (e) {
      errors.push({ rel: n.rel, error: (e && e.message) || '写入失败' });
    }
  });

  // 清理自动区里不再需要的自动页（只删带标记的文件；非标记文件绝不动）
  const removed = [];
  const existing = [];
  const autoAbs = resolveInVault(vault, AUTO_ROOT);
  if (autoAbs && isDir(autoAbs)) walkMarkdown(autoAbs, AUTO_ROOT, existing);
  existing.forEach(function (f) {
    if (desiredSet[f.rel]) return;
    try {
      const text = fs.readFileSync(f.abs, 'utf8');
      if (text.indexOf(Notes.GEN_MARK) === -1) return;
      fs.unlinkSync(f.abs);
      removed.push(f.rel);
    } catch (_) {}
  });
  if (autoAbs && isDir(autoAbs)) pruneEmptyDirs(autoAbs, true);

  // 清理旧布局遗留在仓库根部的自动页（只删带标记的；手写经验等原样保留）
  const legacyFiles = [];
  LEGACY_ROOTS.forEach(function (sub) {
    const abs = resolveInVault(vault, sub);
    if (abs && isDir(abs)) walkMarkdown(abs, sub, legacyFiles);
  });
  ['主页.md', '参考关系总览.md'].forEach(function (f) {
    const abs = resolveInVault(vault, f);
    if (abs && fs.existsSync(abs)) legacyFiles.push({ abs: abs, rel: f });
  });
  legacyFiles.forEach(function (f) {
    try {
      const text = fs.readFileSync(f.abs, 'utf8');
      if (text.indexOf(Notes.GEN_MARK) === -1) return;
      fs.unlinkSync(f.abs);
      removed.push(f.rel);
    } catch (_) {}
  });
  LEGACY_ROOTS.forEach(function (sub) {
    const abs = resolveInVault(vault, sub);
    if (abs && isDir(abs)) pruneEmptyDirs(abs, true);
  });

  const projectNotes = Object.create(null);
  const projectIndexNotes = Object.create(null);
  Object.keys(build.projectNotes).forEach(function (id) {
    const abs = resolveInVault(vault, build.projectNotes[id].page);
    if (abs) projectNotes[id] = abs;
    const idxAbs = resolveInVault(vault, build.projectNotes[id].index);
    if (idxAbs) projectIndexNotes[id] = idxAbs;
  });
  const homeNote = resolveInVault(vault, build.homeRel);
  const todosNote = resolveInVault(vault, build.todosRel);
  const meetingNotes = Object.create(null);
  (build.meetingNotes || []).forEach(function (m) {
    const abs = resolveInVault(vault, m.rel);
    if (abs) meetingNotes[m.key] = abs;
  });

  return {
    ok: errors.length === 0,
    error: errors.length ? errors[0].error : '',
    vaultPath: vault,
    layout: 2,
    upgradeBackup: upgradeBackup,
    written: written,
    writtenCount: written.length,
    unchangedCount: unchanged,
    restored: restored,
    protectedFiles: protectedFiles,
    skippedConflicts: protectedFiles,
    removed: removed,
    removedCount: removed.length,
    errors: errors,
    projectNotes: projectNotes,
    projectIndexNotes: projectIndexNotes,
    meetingNotes: meetingNotes,
    homeNote: homeNote,
    todosNote: todosNote,
    myNotes: myNotes,
    digests: digests,
    noteCount: build.notes.length,
  };
}

/** 新建（或取回）某个项目的「我的笔记」：只在不存在时写一次模板，不改已有内容 */
function createMyNote(vaultPath, config, payload) {
  const cfg = KM.normalizeConfig(config);
  const raw = typeof vaultPath === 'string' && vaultPath.trim() ? vaultPath.trim() : cfg.vaultPath;
  if (!raw) return { ok: false, error: '尚未设置记忆宫殿文件夹' };
  const vault = path.resolve(raw);
  const p = payload && typeof payload === 'object' ? payload : {};
  const id = String(p.id || '').trim().slice(0, 80);
  if (!id) return { ok: false, error: '缺少项目编号' };
  const myNotes = Object.assign({}, cfg.myNotes);
  if (myNotes[id]) {
    const oldAbs = resolveInVault(vault, myNotes[id]);
    if (oldAbs && fs.existsSync(oldAbs)) return { ok: true, rel: myNotes[id], abs: oldAbs, existed: true, myNotes: myNotes };
  }
  const name = String(p.name || '').trim() || '未命名项目';
  const base = Notes.safeName(name, '项目').slice(0, 48).replace(/[. ]+$/g, '') + '-' + Notes.shortId(id);
  let rel = MY_ROOT + '/项目/我的笔记-' + base + '.md';
  let abs = resolveInVault(vault, rel);
  if (!abs) return { ok: false, error: '笔记路径不合法' };
  let existed = fs.existsSync(abs);
  if (!existed) {
    let n = 2;
    while (existed) {
      rel = MY_ROOT + '/项目/我的笔记-' + base + '-' + n + '.md';
      abs = resolveInVault(vault, rel);
      existed = fs.existsSync(abs);
      n++;
    }
    const content = [
      '---',
      'wb_kind: 项目笔记',
      '项目: ' + JSON.stringify(name),
      '项目ID: ' + JSON.stringify(id),
      '---',
      '',
      '# ' + name + ' - 我的笔记',
      '',
      '> 这篇笔记归你维护：工作台不会覆盖、不会删除，也不会因项目改名搬动它。',
      '> ' + Notes.workbenchLink(id),
      '',
      '## 想记的要点',
      '',
      '## 经验与踩坑',
      '',
      '',
    ].join('\n');
    try {
      writeAtomic(abs, content);
    } catch (e) {
      return { ok: false, error: '无法创建笔记：' + ((e && e.message) || '未知错误') };
    }
  }
  // 路径冲突时 existed 可能为 true（同名不同项目），仍按本次已用路径登记，绝不覆盖已有文件
  myNotes[id] = rel;
  return { ok: true, rel: rel, abs: abs, existed: existed, myNotes: myNotes };
}

/** 处理被手写的自动页：adopt=转为我的笔记（移出自动区）；restore=恢复自动生成（删掉手写占位，下次同步重写） */
function resolveProtected(vaultPath, rel, action) {
  const raw = typeof vaultPath === 'string' ? vaultPath.trim() : '';
  if (!raw) return { ok: false, error: '尚未设置记忆宫殿文件夹' };
  const vault = path.resolve(raw);
  const relStr = String(rel || '').replace(/\\/g, '/');
  if (relStr.indexOf(AUTO_ROOT + '/') !== 0) return { ok: false, error: '只能处理「' + AUTO_ROOT + '」自动区里的页面' };
  const abs = resolveInVault(vault, relStr);
  if (!abs) return { ok: false, error: '页面路径不合法' };
  if (action === 'restore') {
    try {
      if (fs.existsSync(abs)) fs.unlinkSync(abs);
    } catch (e) {
      return { ok: false, error: '恢复失败：' + ((e && e.message) || '未知错误') };
    }
    return { ok: true, rel: relStr, action: 'restore' };
  }
  if (action === 'adopt') {
    if (!fs.existsSync(abs)) return { ok: false, error: '这页已经不存在了' };
    const base = path.basename(abs);
    let targetRel = MY_ROOT + '/保留/' + stamp() + '-' + base;
    let targetAbs = resolveInVault(vault, targetRel);
    let n = 2;
    while (targetAbs && fs.existsSync(targetAbs)) {
      targetRel = MY_ROOT + '/保留/' + stamp() + '-' + n + '-' + base;
      targetAbs = resolveInVault(vault, targetRel);
      n++;
    }
    try {
      fs.mkdirSync(path.dirname(targetAbs), { recursive: true });
      try {
        fs.renameSync(abs, targetAbs);
      } catch (_) {
        fs.copyFileSync(abs, targetAbs);
        fs.unlinkSync(abs);
      }
    } catch (e) {
      return { ok: false, error: '转为我的笔记失败：' + ((e && e.message) || '未知错误') };
    }
    return { ok: true, rel: relStr, action: 'adopt', movedTo: targetRel };
  }
  return { ok: false, error: '不支持的操作' };
}

module.exports = {
  CONFIG_FILE,
  AUTO_ROOT,
  MY_ROOT,
  loadConfig,
  saveConfig,
  resolveInVault,
  ensureVault,
  syncVault,
  createMyNote,
  resolveProtected,
};
