'use strict';

/**
 * 本地数据存储
 * ---------------------------------------------------------------
 * 独立于窗口逻辑，便于测试与将来复用。
 * 特性：原子写入（tmp → rename）、写入前留备份、损坏自动恢复。
 */

const path = require('node:path');
const fs = require('node:fs');

function init(app) {
  const dir = process.env.WB_DATA_DIR || path.join(app.getPath('appData'), 'Workbench');
  const file = path.join(dir, 'workbench-data.json');
  const bak = path.join(dir, 'workbench-data.bak.json');

  function ensureDir() {
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  }

  function defaultData() {
    const now = Date.now();
    const stageNames = ['需求与数据确认', 'DFM 分析', '3D 数据设计', '样件验证', '交付验收'];
    return {
      version: 1,
      activeProjectId: 'p_default',
      savedAt: now,
      projects: [
        {
          id: 'p_default',
          name: '我的项目',
          createdAt: now,
          stages: stageNames.map((name, i) => ({
            id: 's_' + i + '_' + now.toString(36),
            name,
            status: i === 0 ? 'active' : 'pending',
          })),
        },
      ],
    };
  }

  function validateShape(data) {
    if (!data || typeof data !== 'object' || Array.isArray(data)) return '数据根节点必须是对象';
    if (typeof data.version !== 'number') return '缺少 version 字段';
    if (!Array.isArray(data.projects) || data.projects.length === 0) return 'projects 必须是非空数组';
    for (const p of data.projects) {
      if (!p || typeof p.id !== 'string' || !p.id) return '项目缺少 id';
      if (typeof p.name !== 'string') return '项目缺少 name';
      if (!Array.isArray(p.stages)) return '项目缺少 stages';
      for (const s of p.stages) {
        if (!s || typeof s.id !== 'string' || !s.id) return '阶段缺少 id';
        if (typeof s.name !== 'string') return '阶段缺少 name';
        if (!['pending', 'active', 'done'].includes(s.status)) return '阶段状态非法: ' + s.status;
      }
    }
    if (typeof data.activeProjectId !== 'string') return '缺少 activeProjectId';
    if (!data.projects.some((p) => p.id === data.activeProjectId)) return 'activeProjectId 指向不存在的项目';
    return null;
  }

  function writeAtomic(payload) {
    ensureDir();
    const tmp = file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(payload, null, 2), 'utf8');
    if (fs.existsSync(file)) {
      try {
        fs.copyFileSync(file, bak);
      } catch (_) {
        /* 备份失败不阻断主流程 */
      }
    }
    fs.renameSync(tmp, file);
  }

  function load() {
    ensureDir();
    if (!fs.existsSync(file)) {
      const seed = defaultData();
      writeAtomic(seed);
      return { ok: true, data: seed, recovered: false, created: true };
    }

    try {
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
      const err = validateShape(parsed);
      if (err) throw new Error(err);
      return { ok: true, data: parsed, recovered: false, created: false };
    } catch (e) {
      // 损坏文件先归档，再尝试备份，最后回落到默认数据
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      try {
        fs.copyFileSync(file, file + '.corrupt-' + stamp);
      } catch (_) {}

      try {
        if (fs.existsSync(bak)) {
          const backup = JSON.parse(fs.readFileSync(bak, 'utf8'));
          if (!validateShape(backup)) {
            writeAtomic(backup);
            return { ok: true, data: backup, recovered: true, created: false };
          }
        }
      } catch (_) {}

      const seed = defaultData();
      writeAtomic(seed);
      return { ok: true, data: seed, recovered: true, created: true };
    }
  }

  function save(payload) {
    const err = validateShape(payload);
    if (err) return { ok: false, error: err };
    try {
      const toSave = { ...payload, savedAt: Date.now() };
      writeAtomic(toSave);
      return { ok: true, savedAt: toSave.savedAt };
    } catch (e) {
      return { ok: false, error: '写入失败: ' + e.message };
    }
  }

  return { load, save, validateShape, dir, file };
}

module.exports = { init };
