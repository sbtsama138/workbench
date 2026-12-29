'use strict';

/**
 * 文件档案库（主进程）：扫描项目目录 → 建档 v1 / 标出改动 → 手动升版 / 取回 / 关联
 * ---------------------------------------------------------------
 * 存放：<数据目录>/assets/state.json（索引）+ assets/blobs/<hash 前两位>/<sha256>（副本，按内容去重）
 * 原则：只读项目目录里的原文件（除「取回」写回原路径）；不锁文件、不改名、不动结构。
 * 所有写操作在主进程串行队列里执行；只由 lib/asset-manager.js 的 IPC 暴露给主窗口。
 */

const fs = require('node:fs');
const fsp = fs.promises;
const path = require('node:path');
const M = require('./asset-model');
const AT = require('./asset-text');
const Remove = require('./asset-remove');

const F = require('./asset-fs');
const normKey = F.normKey;
const mtimeInt = F.mtimeInt;
const cleanNote = F.cleanNote;
const hashFile = F.hashFile;
const statFile = F.statFile;
const exists = F.exists;
const walkRoot = F.walkRoot;
const cleanProjects = F.cleanProjects;
const rootsOf = F.rootsOf;

function createAssetStore(opts) {
  const options = opts || {};
  if (!options.dataDir) throw new Error('缺少数据目录');
  const baseDir = path.join(options.dataDir, 'assets');
  const blobsDir = path.join(baseDir, 'blobs');
  const statePath = path.join(baseDir, 'state.json');

  let state = null;
  let tail = Promise.resolve();

  function run(fn) {
    const p = tail.then(fn);
    tail = p.then(
      function () {},
      function () {}
    );
    return p;
  }
  async function load() {
    if (state) return;
    try {
      state = M.normalizeState(JSON.parse(await fsp.readFile(statePath, 'utf8')));
    } catch (_) {
      state = M.emptyState();
    }
  }
  async function save() {
    await fsp.mkdir(baseDir, { recursive: true });
    const tmp = statePath + '.tmp-' + process.pid;
    await fsp.writeFile(tmp, JSON.stringify(state), 'utf8');
    await fsp.rename(tmp, statePath);
  }
  function blobPath(hash) {
    return path.join(blobsDir, hash.slice(0, 2), hash);
  }
  async function ensureBlob(hash, srcFile) {
    const dest = blobPath(hash);
    if (await exists(dest)) return;
    await fsp.mkdir(path.dirname(dest), { recursive: true });
    const tmp = dest + '.tmp-' + process.pid + '-' + Date.now();
    try {
      await fsp.copyFile(srcFile, tmp);
      await fsp.rename(tmp, dest);
    } catch (err) {
      try {
        await fsp.unlink(tmp);
      } catch (_) {}
      if (!(await exists(dest))) throw err;
    }
  }
  function fail(msg, extra) {
    return Object.assign({ ok: false, error: msg, data: state }, extra || {});
  }

  // ---------------- 扫描 / 建档 ----------------

  async function scanProjects(projectsRaw) {
    await load();
    const projects = cleanProjects(projectsRaw);
    let changed = false;
    for (const project of projects) {
      const roots = rootsOf(project);
      if (!roots.length) continue;
      const scanned = new Map();
      for (const root of roots) {
        const res = await walkRoot(root.dir);
        res.files.forEach(function (abs) {
          const key = normKey(abs);
          if (scanned.has(key)) return;
          const rel = path.relative(root.base, abs).replace(/\\/g, '/');
          scanned.set(key, { abs: abs, relPath: root.prefix ? root.prefix + '/' + rel : rel });
        });
      }

      const existing = new Map();
      Object.keys(state.assets).forEach(function (id) {
        const a = state.assets[id];
        if (a && a.projectId === project.id) existing.set(normKey(a.path), a);
      });
      const absent = [];
      existing.forEach(function (a, key) {
        if (!scanned.has(key)) absent.push(a);
      });

      const seenIds = new Set();
      const keys = Array.from(scanned.keys()).sort();
      for (const key of keys) {
        const entry = scanned.get(key);
        const abs = entry.abs;
        const st = await statFile(abs);
        if (!st) continue;
        const size = st.size;
        const mtimeMs = mtimeInt(st);
        let a = existing.get(key);
        if (a) {
          const latest = M.latestVersion(a);
          const dirty = latest.size !== size || latest.mtimeMs !== mtimeMs;
          if (a.relPath !== entry.relPath) {
            a.relPath = entry.relPath;
            changed = true;
          }
          if (a.disk.size !== size || a.disk.mtimeMs !== mtimeMs) {
            a.disk = { size: size, mtimeMs: mtimeMs };
            changed = true;
          }
          if (a.dirty !== dirty) {
            a.dirty = dirty;
            changed = true;
          }
          if (a.missing) {
            a.missing = false;
            changed = true;
          }
          seenIds.add(a.id);
          continue;
        }

        let hash;
        try {
          hash = await hashFile(abs);
        } catch (_) {
          continue;
        }
        // 同项目里原路径消失、内容指纹相同的资产视为改名/移动
        // shortcut: 改名时若同时带未升版的修改（指纹对不上任何旧版），会按新文件建 v1，需手工整理
        let moved = null;
        for (let i = absent.length - 1; i >= 0; i--) {
          const cand = absent[i];
          if (cand.projectId !== project.id) continue;
          const hit = cand.versions.some(function (v) {
            return v.size === size && v.hash === hash;
          });
          if (hit) {
            moved = cand;
            absent.splice(i, 1);
            break;
          }
        }
        if (moved) {
          moved.path = abs;
          moved.name = path.basename(abs);
          moved.relPath = entry.relPath;
          moved.disk = { size: size, mtimeMs: mtimeMs };
          const movedLatest = M.latestVersion(moved);
          moved.dirty = !(movedLatest && movedLatest.hash === hash);
          moved.missing = false;
          moved.updatedAt = Date.now();
          seenIds.add(moved.id);
          changed = true;
          continue;
        }

        await ensureBlob(hash, abs);
        const text = await AT.extractText(abs);
        const now = Date.now();
        const id = M.newId(state, 'a');
        state.assets[id] = {
          id: id,
          projectId: project.id,
          name: path.basename(abs),
          path: abs,
          relPath: entry.relPath,
          createdAt: now,
          updatedAt: now,
          current: 1,
          versions: [{ v: 1, hash: hash, size: size, mtimeMs: mtimeMs, at: now, note: '' }],
          dirty: false,
          missing: false,
          disk: { size: size, mtimeMs: mtimeMs },
          text: text.slice(0, M.MAX_TEXT),
        };
        seenIds.add(id);
        changed = true;
      }

      Object.keys(state.assets).forEach(function (id) {
        const a = state.assets[id];
        if (!a || a.projectId !== project.id || seenIds.has(id)) return;
        if (!a.missing || a.dirty) {
          a.missing = true;
          a.dirty = false;
          changed = true;
        }
      });
    }
    if (changed) await save();
    return { ok: true, data: state };
  }

  // ---------------- 升版 / 取回 ----------------

  async function bumpAsset(assetId, note) {
    await load();
    const a = state.assets[assetId];
    if (!a) return fail('文件不存在');
    const st = await statFile(a.path);
    if (!st) return fail('原位置找不到这个文件，无法升版（可先取回旧版）');
    let hash;
    try {
      hash = await hashFile(a.path);
    } catch (_) {
      return fail('读取文件失败，可能正被其它程序占用，稍后再试');
    }
    const latest = M.latestVersion(a);
    const mtimeMs = mtimeInt(st);
    if (latest && hash === latest.hash) {
      a.disk = { size: st.size, mtimeMs: mtimeMs };
      a.dirty = false;
      a.missing = false;
      await save();
      return fail('文件内容和当前最新版 v' + latest.v + ' 一样，不用升版', { reason: 'same' });
    }
    await ensureBlob(hash, a.path);
    const text = await AT.extractText(a.path);
    const now = Date.now();
    const v = (latest ? latest.v : 0) + 1;
    a.versions.push({ v: v, hash: hash, size: st.size, mtimeMs: mtimeMs, at: now, note: cleanNote(note) });
    a.current = v;
    a.disk = { size: st.size, mtimeMs: mtimeMs };
    a.dirty = false;
    a.missing = false;
    a.updatedAt = now;
    a.text = text.slice(0, M.MAX_TEXT);
    await save();
    return { ok: true, data: state, version: v };
  }

  async function restoreVersion(assetId, version) {
    await load();
    const a = state.assets[assetId];
    if (!a) return fail('文件不存在');
    const target = a.versions.find(function (x) {
      return x.v === version;
    });
    if (!target) return fail('找不到 v' + version);
    if (!(await exists(blobPath(target.hash)))) return fail('档案库里缺少 v' + version + ' 的副本，无法取回');
    const targetHash = target.hash;
    const latestNow = M.latestVersion(a);
    const diskStat = await statFile(a.path);
    let diskHash = '';
    if (diskStat) {
      try {
        diskHash = await hashFile(a.path);
      } catch (_) {
        return fail('读取当前文件失败，可能正被其它程序占用，稍后再试');
      }
    }
    let autoSaved = null;
    if (diskHash === targetHash) {
      a.disk = { size: diskStat.size, mtimeMs: mtimeInt(diskStat) };
      a.dirty = targetHash !== latestNow.hash;
      a.missing = false;
      await save();
      return { ok: true, data: state, unchanged: true, restored: version };
    }
    if (diskHash && diskHash !== latestNow.hash) {
      // 取回前先保住磁盘上还没升版的修改
      await ensureBlob(diskHash, a.path);
      const text = await AT.extractText(a.path);
      const now = Date.now();
      autoSaved = latestNow.v + 1;
      a.versions.push({
        v: autoSaved,
        hash: diskHash,
        size: diskStat.size,
        mtimeMs: mtimeInt(diskStat),
        at: now,
        note: '取回 v' + version + ' 前自动保存',
      });
      a.current = autoSaved;
      a.updatedAt = now;
      a.text = text.slice(0, M.MAX_TEXT);
    }
    await fsp.mkdir(path.dirname(a.path), { recursive: true });
    const tmp = a.path + '.wb-restore.tmp';
    try {
      await fsp.copyFile(blobPath(targetHash), tmp);
      await fsp.rename(tmp, a.path);
    } catch (err) {
      try {
        await fsp.unlink(tmp);
      } catch (_) {}
      if (autoSaved) await save();
      return fail('写回原文件失败，可能文件正被其它程序打开：' + ((err && err.code) || ''));
    }
    const st = await statFile(a.path);
    if (st) a.disk = { size: st.size, mtimeMs: mtimeInt(st) };
    const latest = M.latestVersion(a);
    a.dirty = latest ? latest.hash !== targetHash : true;
    a.missing = false;
    a.updatedAt = Date.now();
    await save();
    return { ok: true, data: state, restored: version, autoSaved: autoSaved };
  }

  // ---------------- 关联 ----------------

  async function addRef(input) {
    await load();
    const form = input && typeof input === 'object' ? input : {};
    const from = state.assets[form.from];
    if (!from) return fail('来源文件不存在');
    const type = M.REF_TYPES.indexOf(form.type) !== -1 ? form.type : '';
    if (!type) return fail('未知的关联类型');
    const note = cleanNote(form.note);
    let ref;
    if (type === 'deliver') {
      const label = M.cleanLabel(form.targetLabel);
      if (!label) return fail('请填写交付对象');
      ref = {
        id: M.newId(state, 'r'),
        from: from.id,
        type: type,
        to: '',
        targetLabel: label,
        mode: '',
        fromVersion: from.current,
        toVersion: null,
        note: note,
        createdAt: Date.now(),
      };
    } else {
      const to = state.assets[form.to];
      if (!to) return fail('请选择要关联的文件');
      if (to.id === from.id) return fail('不能关联这个文件自己');
      const mode = form.mode === 'latest' ? 'latest' : 'pin';
      const dup = state.refs.find(function (r) {
        return r.from === from.id && r.type === type && r.to === to.id && r.mode === mode;
      });
      if (dup) return fail('这条「' + M.REF_LABELS[type] + '」关联已经存在');
      ref = {
        id: M.newId(state, 'r'),
        from: from.id,
        type: type,
        to: to.id,
        targetLabel: '',
        mode: mode,
        fromVersion: from.current,
        toVersion: mode === 'pin' ? to.current : null,
        note: note,
        createdAt: Date.now(),
      };
    }
    state.refs.push(ref);
    await save();
    return { ok: true, data: state, refId: ref.id };
  }

  async function removeRef(refId) {
    await load();
    const before = state.refs.length;
    state.refs = state.refs.filter(function (r) {
      return r.id !== refId;
    });
    if (state.refs.length === before) return fail('关联不存在');
    await save();
    return { ok: true, data: state };
  }

  async function catchUpRef(refId) {
    await load();
    const ref = state.refs.find(function (r) {
      return r.id === refId;
    });
    if (!ref) return fail('关联不存在');
    if (ref.type === 'deliver' || ref.mode === 'latest') return { ok: true, data: state };
    const to = state.assets[ref.to];
    const from = state.assets[ref.from];
    if (!to || !from) return fail('关联的文件不存在');
    ref.toVersion = to.current;
    ref.fromVersion = from.current;
    await save();
    return { ok: true, data: state };
  }

  // ---------------- 删除项目后的档案处理 ----------------

  async function markProjectDeleted(projectId) {
    await load();
    var target = String(projectId || '');
    var count = 0;
    Object.keys(state.assets).forEach(function (id) {
      var a = state.assets[id];
      if (a && a.projectId === target && !a.projectDeleted) {
        a.projectDeleted = true;
        count++;
      }
    });
    if (count) await save();
    return { ok: true, data: state, count: count };
  }

  async function purgeProject(projectId) {
    await load();
    var target = String(projectId || '');
    return dropAndSave(Object.keys(state.assets).filter(function (id) { return state.assets[id] && state.assets[id].projectId === target; }));
  }

  async function dropAndSave(ids) {
    var removed = Remove.dropAssets(state, ids, function (hash) {
      try { fs.unlinkSync(blobPath(hash)); } catch (_) {}
    });
    if (removed) await save();
    return { ok: true, data: state, removed: removed };
  }

  async function cleanupDeleted() {
    await load();
    return dropAndSave(Object.keys(state.assets).filter(function (id) { return state.assets[id] && state.assets[id].projectDeleted; }));
  }

  // ---------------- 只读查询给核验 / 打开位置 ----------------

  async function assetLocation(assetId) {
    await load();
    const a = state.assets[assetId];
    if (!a) return fail('文件不存在');
    return { ok: true, path: a.path, exists: !!(await statFile(a.path)) };
  }

  function getState() {
    return run(async () => (await load(), { ok: true, data: state }));
  }

  return {
    scan: function (projects) {
      return run(function () {
        return scanProjects(projects);
      });
    },
    bump: function (assetId, note) {
      return run(function () {
        return bumpAsset(assetId, note);
      });
    },
    restore: function (assetId, version) {
      return run(function () {
        return restoreVersion(assetId, version);
      });
    },
    addRef: function (input) {
      return run(function () {
        return addRef(input);
      });
    },
    removeRef: function (refId) {
      return run(function () {
        return removeRef(refId);
      });
    },
    catchUpRef: function (refId) {
      return run(function () {
        return catchUpRef(refId);
      });
    },
    assetLocation: function (assetId) {
      return run(function () {
        return assetLocation(assetId);
      });
    },
    markProjectDeleted: (id) => run(() => markProjectDeleted(id)),
    purgeProject: (id) => run(() => purgeProject(id)),
    cleanupDeleted: () => run(() => cleanupDeleted()),
    getState: getState,
    blobPath: blobPath,
  };
}

module.exports = { createAssetStore };
