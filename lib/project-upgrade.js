'use strict';

/**
 * 项目文件夹旧 md 索引收编（第三步 · 升级关卡）
 * ---------------------------------------------------------------
 * 启动加载数据后、渲染层使用数据前执行一次：
 *   1. 找出已纳管项目根 `.work/项目索引.md` 与各标签目录里的 `<索引名>.md`；
 *   2. 先把工作台数据、文件档案索引、全部旧 md 原文整份备份到
 *      `<数据目录>/backups/project-md-upgrade-<时间>/`；任一步失败 → 不迁移、不改任何文件；
 *   3. 旧项目索引里的现行版块以数据库为准，备份原文 + 把现行没有的版块记进留档（不复活已删版块）；
 *      标签 md 的归档行收进 project.archiveLog（哪个文件、什么时间、归到哪一条标签）；
 *   4. 保存数据成功后，把原 md 文件从项目文件夹移走（备份夹里已留原文）；
 *   5. 文件档案索引里这些旧 md 的记录一并清掉，免得留下无意义的「文件缺失」。
 * 之后新建项目/加标签/拖文件归档都不再往项目文件夹写 md。
 */

const fs = require('node:fs');
const path = require('node:path');
const projectIndex = require('./project-index');

const ENTRY_RE = /^#{1,2}\s+(.+?)\s+(\d{4}-\d{2}-\d{2})\s+(\d{2}:\d{2})\s*$/;
const MAX_RAW = 200000;
const MAX_ARCHIVE_LOG = 5000;

let lastReport = { has: false, acked: true, ok: true, mdCount: 0, backupDir: '', summary: '', error: '' };

function stamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + '-' + p(d.getHours()) + p(d.getMinutes()) + p(d.getSeconds());
}
function normKey(p) {
  return String(p || '').trim().replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
}
function isFile(p) {
  try {
    return fs.statSync(p).isFile();
  } catch (_) {
    return false;
  }
}

function collect(data) {
  const out = [];
  const projects = Array.isArray(data && data.projects) ? data.projects : [];
  projects.forEach(function (proj) {
    if (!proj || !proj.id) return;
    const root = typeof proj.rootPath === 'string' ? proj.rootPath.trim() : '';
    if (root && path.isAbsolute(root)) {
      const idx = path.join(root, '.work', '项目索引.md');
      if (isFile(idx)) out.push({ kind: 'project-index', projectId: proj.id, abs: idx, raw: idx });
    }
    (Array.isArray(proj.tags) ? proj.tags : []).forEach(function (tag) {
      if (!tag || !tag.path || !tag.index) return;
      const md = path.join(tag.path, tag.index + '.md');
      if (isFile(md)) out.push({ kind: 'tag-index', projectId: proj.id, tagId: tag.id || '', tagName: tag.name || '', tagPath: tag.path, tagIndex: tag.index, abs: md });
    });
  });
  // 同一份文件只收一次
  const seen = Object.create(null);
  return out.filter(function (f) {
    const k = normKey(f.abs);
    if (seen[k]) return false;
    seen[k] = true;
    return true;
  });
}

function parseLines(text) {
  const out = [];
  String(text || '').split(/\r?\n/).forEach(function (line) {
    const m = ENTRY_RE.exec(line.trim());
    if (m) out.push({ fileName: m[1].trim(), date: m[2], time: m[3], at: m[2] + ' ' + m[3] });
  });
  return out;
}

function cleanAssetState(dataDir, movedKeys) {
  if (!dataDir) return { removed: 0 };
  const statePath = path.join(dataDir, 'assets', 'state.json');
  let state;
  try {
    state = JSON.parse(fs.readFileSync(statePath, 'utf8'));
  } catch (_) {
    return { removed: 0 };
  }
  const assets = state && state.assets && typeof state.assets === 'object' ? state.assets : {};
  const dropIds = Object.create(null);
  Object.keys(assets).forEach(function (id) {
    const a = assets[id];
    if (!a) return;
    const abs = String(a.path || '');
    const rel = String(a.relPath || '').replace(/\\/g, '/');
    const isWorkIndex = /(^|\/)\.work\/项目索引\.md$/i.test(abs) || /(^|\/)\.work\/项目索引\.md$/i.test(rel);
    if (movedKeys[normKey(abs)] || isWorkIndex) dropIds[id] = true;
  });
  const ids = Object.keys(dropIds);
  if (!ids.length) return { removed: 0 };
  ids.forEach(function (id) { delete assets[id]; });
  if (Array.isArray(state.refs)) {
    state.refs = state.refs.filter(function (r) {
      return !(r && (dropIds[r.from] || (r.to && dropIds[r.to])));
    });
  }
  try {
    fs.writeFileSync(statePath + '.tmp', JSON.stringify(state), 'utf8');
    fs.renameSync(statePath + '.tmp', statePath);
  } catch (_) {
    return { removed: 0, error: '写回文件档案索引失败' };
  }
  return { removed: ids.length };
}

/**
 * 执行收编。store 提供 dir / save(data)；data 是刚 load 出来的数据对象（就地修改并保存）。
 * 返回报告；失败时不改数据文件、不动旧 md。
 */
function run(store, data) {
  try {
    const dir = store && store.dir ? store.dir : '';
    const files = collect(data);
    if (!files.length) {
      lastReport = { has: false, acked: true, ok: true, mdCount: 0, backupDir: '', summary: '', error: '' };
      return lastReport;
    }
    const now = Date.now();
    const backupDir = path.join(dir || '.', 'backups', 'project-md-upgrade-' + stamp());
    // 1) 先备份：数据 + 文件档案索引 + 旧 md 原文；任何失败直接中止，不修改
    try {
      fs.mkdirSync(path.join(backupDir, 'md'), { recursive: true });
      const dataFile = path.join(dir, 'workbench-data.json');
      if (dir && isFile(dataFile)) fs.copyFileSync(dataFile, path.join(backupDir, 'workbench-data.json'));
      const assetsFile = path.join(dir, 'assets', 'state.json');
      if (dir && isFile(assetsFile)) fs.copyFileSync(assetsFile, path.join(backupDir, 'assets-state.json'));
      files.forEach(function (f, i) {
        const safeName = (i + 1) + '-' + path.basename(f.abs);
        const dest = path.join(backupDir, 'md', safeName);
        fs.copyFileSync(f.abs, dest);
        f.backup = dest;
      });
    } catch (e) {
      lastReport = { has: true, acked: false, ok: false, mdCount: 0, backupDir: '', summary: '', error: '升级前备份失败，旧索引没有收编：' + ((e && e.message) || '未知错误') };
      return lastReport;
    }

    // 2) 在内存里收编进数据库
    const projects = Array.isArray(data.projects) ? data.projects : [];
    const projById = Object.create(null);
    projects.forEach(function (p) { if (p && p.id) projById[p.id] = p; });
    let archivedSections = 0;
    let importedLogs = 0;
    files.forEach(function (f) {
      const proj = projById[f.projectId];
      if (!proj) return;
      const text = fs.readFileSync(f.abs, 'utf8');
      if (!Array.isArray(proj.mdArchive)) proj.mdArchive = [];
      proj.mdArchive.push({ kind: f.kind, path: f.abs, tagId: f.tagId || '', text: String(text).slice(0, MAX_RAW), importedAt: now });
      if (f.kind === 'project-index') {
        const parsed = projectIndex.parseIndex(text);
        if (!Array.isArray(proj.sectionArchive)) proj.sectionArchive = [];
        const currentNames = Object.create(null);
        (Array.isArray(proj.sections) ? proj.sections : []).forEach(function (s) {
          if (s && s.name) currentNames[String(s.name).trim()] = true;
        });
        parsed.forEach(function (node) {
          if (!node || !node.name || currentNames[node.name]) return;
          proj.sectionArchive = proj.sectionArchive.filter(function (x) { return !x || x.name !== node.name; });
          proj.sectionArchive.push({
            name: node.name,
            dateFolder: !!node.dateFolder,
            subsections: Array.isArray(node.subsections) ? node.subsections : [],
            tags: Array.isArray(node.tags) ? node.tags : [],
            archivedAt: now,
            imported: true,
          });
          archivedSections++;
        });
      } else if (f.kind === 'tag-index') {
        if (!Array.isArray(proj.archiveLog)) proj.archiveLog = [];
        parseLines(text).forEach(function (en) {
          const dup = proj.archiveLog.some(function (e) {
            return e && e.path === f.tagPath && e.index === f.tagIndex && e.fileName === en.fileName && e.at === en.at;
          });
          if (dup) return;
          proj.archiveLog.push({
            tagId: f.tagId,
            tagName: f.tagName,
            path: f.tagPath,
            index: f.tagIndex,
            fileName: en.fileName,
            date: en.date,
            time: en.time,
            at: en.at,
            imported: true,
          });
          importedLogs++;
        });
        if (proj.archiveLog.length > MAX_ARCHIVE_LOG) proj.archiveLog = proj.archiveLog.slice(-MAX_ARCHIVE_LOG);
      }
    });

    // 3) 写盘成功后才移走旧 md（备份夹里已有原文）
    let saved = { ok: true };
    if (store && typeof store.save === 'function') saved = store.save(data);
    if (!saved || !saved.ok) {
      lastReport = { has: true, acked: false, ok: false, mdCount: 0, backupDir: backupDir, summary: '', error: '保存升级后的数据失败：' + ((saved && saved.error) || '未知错误') };
      return lastReport;
    }
    const movedKeys = Object.create(null);
    const stuck = [];
    files.forEach(function (f) {
      try {
        fs.unlinkSync(f.abs);
        movedKeys[normKey(f.abs)] = true;
      } catch (e) {
        stuck.push({ file: f.abs, error: (e && e.message) || '无法移除' });
      }
    });
    const assetRes = cleanAssetState(dir, movedKeys);
    const summary = '收编旧索引 ' + files.length + ' 份；归档版块留档 ' + archivedSections + ' 个；收编归档记录 ' + importedLogs + ' 条' +
      (assetRes.removed ? '；清理文件档案里的旧索引记录 ' + assetRes.removed + ' 条' : '') +
      (stuck.length ? '；' + stuck.length + ' 份原文件未能移走（备份夹里有副本）' : '');
    lastReport = { has: true, acked: false, ok: true, mdCount: files.length, backupDir: backupDir, summary: summary, error: '', stuck: stuck };
    return lastReport;
  } catch (e) {
    lastReport = { has: true, acked: false, ok: false, mdCount: 0, backupDir: '', summary: '', error: (e && e.message) || '未知错误' };
    return lastReport;
  }
}

function registerIpc(ipcMain) {
  try {
    ipcMain.handle('wb-project:get-upgrade-report', () => Object.assign({}, lastReport));
    ipcMain.handle('wb-project:ack-upgrade-report', () => {
      lastReport = Object.assign({}, lastReport, { acked: true });
      return { ok: true };
    });
  } catch (_) {}
}

module.exports = { run, registerIpc, collect };
