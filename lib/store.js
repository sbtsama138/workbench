'use strict';

/**
 * 本地数据存储（v3）
 * ---------------------------------------------------------------
 * 独立于窗口逻辑，便于测试与将来复用。
 * 特性：原子写入（tmp → rename）、写入前留备份、损坏自动恢复、旧版本自动迁移。
 *
 * v1 → v2：
 *   阶段 status 三态（pending/active/done）收敛为二态（pending/done），
 *   active 迁移为 pending 且置 isCurrent；新增 deadline / values / fields、
 *   首页布局 layout 与标签配色 settings.mindmap。
 * v2 → v3：
 *   工作流改为自由画布：阶段补 x/y/w/h，项目补 links[]。
 *   缺几何的阶段按数组顺序横排一行（x 递增、y 相同），已有坐标原样保留。
 *   迁移发生在校验之前，避免旧文件被误判为损坏而覆盖。
 */

const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const { ensurePreset } = require('./project-preset');
const DATA_VERSION = 3;

// 画布默认几何：与 canvas-model.js 的 DEFAULT_* 保持一致（自检有断言）
const CANVAS_DEFAULT_W = 280;
const CANVAS_DEFAULT_H = 200;
const CANVAS_GAP = 36;
const CANVAS_ORIGIN_X = 48;
const CANVAS_ORIGIN_Y = 48;
const MAX_LINKS = 500;
const MAX_LABEL = 200;
const DEFAULT_MINDMAP = {
  currentColor: '#2563eb',
  normalColor: '#eef2f7',
};

/**
 * 首页面板默认布局：span 为 12 栅格列数，height 单位 px。
 *
 * 注意：这里的键是**持久化主键**，会写进用户数据 layout.home.panels。
 * `mindmap` 是历史命名（当时是思维导图），现在指「工作流」面板，实现换成画布后
 * 键名也不改——改名会让旧数据里的 span/height 变成孤儿配置，用户调过的尺寸丢失。
 * 若将来一定要改，必须同时做 alias 迁移并同步 panels.js 与 scripts/selfcheck.js。
 */
const DEFAULT_PANELS = {
  mindmap: { span: 12, height: 600 },
  overdue: { span: 12, height: 240 },
};

const HEX_RE = /^#[0-9a-fA-F]{6}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
function pad2(n) {
  return String(n).padStart(2, '0');
}

function localDate(d) {
  const t = d instanceof Date ? d : new Date();
  return t.getFullYear() + '-' + pad2(t.getMonth() + 1) + '-' + pad2(t.getDate());
}
function shiftDays(days) {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return localDate(d);
}

function clampNum(v, min, max, fallback) {
  const n = Number(v);
  if (!isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

/**
 * 补齐画布几何：缺 x/y/w/h 的阶段按数组顺序横排一行。
 * ---------------------------------------------------------------
 * 只在字段缺失时补值，已有坐标一律不动。
 * 全部阶段都缺几何（v2 及更早的数据）时严格按索引横排，
 * 保证「旧数据首次打开长什么样」可预期；混合场景把缺的追加到最右侧，
 * 避免与已有节点重叠。
 */
function ensureGeometry(project) {
  let changed = false;
  const stages = Array.isArray(project.stages) ? project.stages : [];

  function complete(s) {
    return s && typeof s === 'object' && 'x' in s && 'y' in s && 'w' in s && 'h' in s;
  }

  const missing = stages.filter((s) => s && typeof s === 'object' && !complete(s));
  if (missing.length) {
    const allMissing = missing.length === stages.length;
    let cursor = CANVAS_ORIGIN_X;
    stages.forEach((s) => {
      if (!complete(s)) return;
      const right = Number(s.x) + Number(s.w);
      if (right + CANVAS_GAP > cursor) cursor = right + CANVAS_GAP;
    });
    stages.forEach((s, i) => {
      if (!s || typeof s !== 'object' || complete(s)) return;
      s.x = allMissing ? CANVAS_ORIGIN_X + i * (CANVAS_DEFAULT_W + CANVAS_GAP) : cursor;
      s.y = CANVAS_ORIGIN_Y;
      s.w = CANVAS_DEFAULT_W;
      s.h = CANVAS_DEFAULT_H;
      cursor = s.x + CANVAS_DEFAULT_W + CANVAS_GAP;
      changed = true;
    });
  }

  if (!Array.isArray(project.links)) {
    project.links = [];
    changed = true;
  }
  return changed;
}

/**
 * 表现层字段清洗：画布坐标、节点尺寸、连线。
 * ---------------------------------------------------------------
 * 这些字段只影响「怎么画」，不影响「数据是什么」。一旦写进 validateShape，
 * 一个 NaN 坐标就会让整份文件被判定为损坏 —— load() 会归档原文件、回退备份，
 * 备份也不可用时用默认数据覆盖，用户看到的就是「项目没了」。
 * 因此这里只做静默修正，永不报错：
 *   - 字段不存在 → 不补值（未升级到画布的数据保持原样，不触发无谓落盘）
 *   - 数值非法 → 回到默认位置/尺寸
 *   - 超界 → 收敛到合法区间
 *   - 连线指向不存在的阶段、自环、重复 → 丢弃
 */
function sanitizeProjectCanvas(project) {
  let changed = false;

  if (Array.isArray(project.stages)) {
    project.stages.forEach((s, i) => {
      if (!s || typeof s !== 'object') return;
      const hasGeom = 'x' in s || 'y' in s || 'w' in s || 'h' in s;
      if (!hasGeom) return;
      const x = clampNum(s.x, -20000, 20000, CANVAS_ORIGIN_X + i * (CANVAS_DEFAULT_W + CANVAS_GAP));
      const y = clampNum(s.y, -20000, 20000, CANVAS_ORIGIN_Y);
      const w = clampNum(s.w, 120, 1600, CANVAS_DEFAULT_W);
      const h = clampNum(s.h, 56, 1200, CANVAS_DEFAULT_H);
      if (x !== s.x || y !== s.y || w !== s.w || h !== s.h) {
        s.x = x;
        s.y = y;
        s.w = w;
        s.h = h;
        changed = true;
      }
    });
  }

  if ('links' in project) {
    const raw = Array.isArray(project.links) ? project.links : [];
    const ids = new Set((Array.isArray(project.stages) ? project.stages : []).map((s) => s && s.id).filter(Boolean));
    const seen = new Set();
    const clean = [];
    raw.forEach((l) => {
      if (!l || typeof l !== 'object') return;
      if (typeof l.id !== 'string' || !l.id) return;
      if (!ids.has(l.from) || !ids.has(l.to) || l.from === l.to) return;
      const key = l.from + '\u0000' + l.to;
      if (seen.has(key)) return;
      seen.add(key);
      const label = typeof l.label === 'string' ? l.label.slice(0, MAX_LABEL) : '';
      if (label !== l.label) changed = true;
      clean.push({ id: l.id, from: l.from, to: l.to, label });
    });
    if (clean.length > MAX_LINKS) {
      clean.length = MAX_LINKS;
      changed = true;
    }
    if (clean.length !== raw.length) changed = true;
    project.links = clean;
  }

  return changed;
}

function defaultLayout() {
  const panels = {};
  Object.keys(DEFAULT_PANELS).forEach((id) => {
    panels[id] = { span: DEFAULT_PANELS[id].span, height: DEFAULT_PANELS[id].height };
  });
  return { home: { panels } };
}

function defaultData() {
  const now = Date.now();
  const stageNames = ['需求与数据确认', 'DFM 分析', '3D 数据设计', '样件验证', '交付验收'];
  const offsets = [3, 8, 16, 26, 38];
  return {
    version: DATA_VERSION,
    activeProjectId: 'p_default',
    savedAt: now,
    settings: {
      mindmap: { currentColor: DEFAULT_MINDMAP.currentColor, normalColor: DEFAULT_MINDMAP.normalColor },
      newProjectPreset: { sections: [] },
    },
    layout: defaultLayout(),
    projects: [
      {
        id: 'p_default',
        name: '我的项目',
        createdAt: now,
        fields: [],
        links: [],
        stages: stageNames.map((name, i) => ({
          id: 's_' + i + '_' + now.toString(36),
          name,
          status: 'pending',
          deadline: shiftDays(offsets[i]),
          isCurrent: i === 0,
          values: {},
          x: CANVAS_ORIGIN_X + i * (CANVAS_DEFAULT_W + CANVAS_GAP),
          y: CANVAS_ORIGIN_Y,
          w: CANVAS_DEFAULT_W,
          h: CANVAS_DEFAULT_H,
        })),
      },
    ],
  };
}

/**
 * v1 → v2 迁移。幂等：已是 v2 时只做防御性补齐。
 * 不抛错：无法识别的结构原样返回，交给 validateShape 判定。
 */
function migrate(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { data: raw, changed: false };
  const data = raw;
  let changed = false;

  if (!data.settings || typeof data.settings !== 'object') {
    data.settings = {};
    changed = true;
  }
  if (!data.settings.mindmap || typeof data.settings.mindmap !== 'object') {
    data.settings.mindmap = {};
    changed = true;
  }
  const mm = data.settings.mindmap;
  ['currentColor', 'normalColor'].forEach((k) => {
    if (!HEX_RE.test(typeof mm[k] === 'string' ? mm[k] : '')) {
      mm[k] = DEFAULT_MINDMAP[k];
      changed = true;
    }
  });

  // 项目管理模块的设置默认值。只补缺失，不改已有值：老数据打开即带上悬浮按钮顺序，
  // 不依赖用户先点一次设置。刻意不进 validateShape（缺了也能跑）。
  if (!data.settings.project || typeof data.settings.project !== 'object' || Array.isArray(data.settings.project)) {
    data.settings.project = { dockOrder: ['settings'], hiddenSections: [] };
    changed = true;
  }
  // 新建项目预设默认空配置（不进 validateShape；只补结构）
  if (ensurePreset(data.settings)) changed = true;

  if (!data.layout || typeof data.layout !== 'object') {
    data.layout = {};
    changed = true;
  }
  if (!data.layout.home || typeof data.layout.home !== 'object') {
    data.layout.home = {};
    changed = true;
  }
  if (!data.layout.home.panels || typeof data.layout.home.panels !== 'object') {
    data.layout.home.panels = {};
    changed = true;
  }
  const panels = data.layout.home.panels;
  Object.keys(DEFAULT_PANELS).forEach((id) => {
    const def = DEFAULT_PANELS[id];
    const cur = panels[id];
    if (!cur || typeof cur !== 'object') {
      panels[id] = { span: def.span, height: def.height };
      changed = true;
      return;
    }
    const span = clampNum(cur.span, 1, 12, def.span);
    const height = clampNum(cur.height, 180, 1600, def.height);
    if (span !== cur.span || height !== cur.height) {
      cur.span = span;
      cur.height = height;
      changed = true;
    }
  });

  if (!Array.isArray(data.projects) || data.projects.length === 0) {
    if (data.version !== DATA_VERSION) {
      data.version = DATA_VERSION;
      changed = true;
    }
    return { data, changed };
  }

  data.projects.forEach((p) => {
    if (!p || typeof p !== 'object') return;

    // 单个项目结构异常只跳过该项目，不能让整个迁移抛错
    // （抛错会被 load 当成「文件损坏」，进而回退备份甚至覆盖原文件）
    try {
      if (!Array.isArray(p.fields)) {
      p.fields = [];
      changed = true;
    }
    const cleanFields = p.fields.filter(
      (f) => f && typeof f.id === 'string' && f.id && typeof f.name === 'string' && typeof f.type === 'string'
    );
    if (cleanFields.length !== p.fields.length) {
      p.fields = cleanFields;
      changed = true;
    }

    // 项目管理模块的项目级字段（同样只补缺失，不改已有值，不进 validateShape）。
    // 缺 tags 时模块按空数组处理，这里落盘只是让字段尽早存在。
    if (typeof p.rootPath !== 'string') {
      p.rootPath = '';
      changed = true;
    }
    if (!Array.isArray(p.tags)) {
      p.tags = [];
      changed = true;
    }
    if (!Array.isArray(p.orphanIndexes)) {
      p.orphanIndexes = [];
      changed = true;
    }

    if (!Array.isArray(p.stages)) {
      p.stages = [];
      changed = true;
    }

    let currentCount = 0;
    p.stages.forEach((s) => {
      if (!s || typeof s !== 'object') return;
      const wasActive = s.status === 'active';
      if (s.status !== 'done' && s.status !== 'pending') {
        s.status = 'pending';
        changed = true;
      }
      if (typeof s.deadline !== 'string' || (s.deadline && !DATE_RE.test(s.deadline))) {
        s.deadline = '';
        changed = true;
      }
      if (!s.values || typeof s.values !== 'object' || Array.isArray(s.values)) {
        s.values = {};
        changed = true;
      }
      if (typeof s.isCurrent !== 'boolean') {
        s.isCurrent = wasActive;
        changed = true;
      }
      if (s.isCurrent) currentCount++;
    });

    // 当前阶段最多一个：多余的全部收起
    if (currentCount > 1) {
      let seen = false;
      p.stages.forEach((s) => {
        if (!s || !s.isCurrent) return;
        if (seen) s.isCurrent = false;
        else seen = true;
      });
      changed = true;
    }
    // 没有当前阶段但有未完成阶段：默认取第一个未完成
    if (currentCount === 0) {
      const first = p.stages.find((s) => s && s.status !== 'done');
      if (first) {
        first.isCurrent = true;
        changed = true;
      }
    }

    if (ensureGeometry(p)) changed = true;
    if (sanitizeProjectCanvas(p)) changed = true;
    } catch (e) {
      // 该项目结构异常：跳过其清理，交给 validateShape 判定，迁移本身不中断
      console.warn('[store] 项目迁移跳过: ' + (e && e.message));
    }
  });

  if (data.version !== DATA_VERSION) {
    data.version = DATA_VERSION;
    changed = true;
  }

  return { data, changed };
}

/**
 * 结构校验：只判「缺了就运行不起来」的字段；失败会触发 load() 的恢复流程，代价极大 ——
 * 画布坐标、节点尺寸、连线、布局尺寸、配色一律不得写进本函数（见 migrate 的静默修正）。
 * 空工作台也合法，但必须与 activeProjectId === '' 自洽，否则仍按损坏处理。
 */
function validateShape(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return '数据根节点必须是对象';
  if (data.version !== DATA_VERSION) return '数据版本必须为 ' + DATA_VERSION;
  if (!Array.isArray(data.projects)) return 'projects 必须是数组';
  if (!data.projects.length) return data.activeProjectId === '' ? null : '空工作台必须没有当前项目';
  for (const p of data.projects) {
    if (!p || typeof p.id !== 'string' || !p.id) return '项目缺少 id';
    if (typeof p.name !== 'string') return '项目缺少 name';
    if (!Array.isArray(p.stages)) return '项目缺少 stages';
    if (!Array.isArray(p.fields)) return '项目缺少 fields';
    for (const f of p.fields) {
      if (!f || typeof f.id !== 'string' || !f.id) return '字段缺少 id';
      if (typeof f.name !== 'string') return '字段缺少 name';
      if (typeof f.type !== 'string') return '字段缺少 type';
    }
    for (const s of p.stages) {
      if (!s || typeof s.id !== 'string' || !s.id) return '阶段缺少 id';
      if (typeof s.name !== 'string') return '阶段缺少 name';
      if (s.status !== 'done' && s.status !== 'pending') return '阶段状态非法: ' + s.status;
      if (typeof s.deadline !== 'string') return '阶段 deadline 必须是字符串';
      if (typeof s.isCurrent !== 'boolean') return '阶段 isCurrent 必须是布尔值';
      if (!s.values || typeof s.values !== 'object') return '阶段 values 必须是对象';
    }
  }
  if (typeof data.activeProjectId !== 'string') return '缺少 activeProjectId';
  if (!data.projects.some((p) => p.id === data.activeProjectId)) return 'activeProjectId 指向不存在的项目';
  return null;
}

/**
 * 搬一个文件：优先 rename（同一设备下原子、快），跨设备或占用失败时退化为复制 + 删除。
 * 复制成功但删除失败不算失败——目标文件已经就位，调用方按「已搬迁」处理。
 */
function moveFile(from, to) {
  try {
    fs.renameSync(from, to);
    return;
  } catch (_) {
    /* 跨设备（EXDEV）、被占用（EPERM/EBUSY）等：走复制 */
  }
  fs.copyFileSync(from, to);
  try {
    fs.unlinkSync(from);
  } catch (_) {
    /* 源文件删不掉不阻断：目标已就位，旧文件留着也无害 */
  }
}

/**
 * 判断一个文件是不是「能用的数据文件」：读得出、JSON 能解析、且是非 null 对象。
 * 复制中途被打断（进程被杀 / 磁盘写满 / EACCES）会留下 0 字节或截断的文件，
 * 这种半成品一旦被当成「已搬迁」，旧目录里完好的数据就再也不会被读取。
 */
function isValidDataFile(file) {
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    return !!parsed && typeof parsed === 'object' && !Array.isArray(parsed);
  } catch (_) {
    return false;
  }
}

/**
 * 计算实际数据目录，并把旧位置的数据一次性搬到 data/ 子目录。
 * ---------------------------------------------------------------
 * 旧位置 %APPDATA%\Workbench 就是 Electron 的 userData 目录，Cache/、Local Storage/
 * 也在里面；用户清缓存 / 重置应用数据时会连带打掉数据文件。因此数据改放
 * %APPDATA%\Workbench\data，与缓存目录分开。
 *
 * 搬迁规则：
 *   - 新目录已有**可解析**的数据文件 → 什么都不做（以新目录为准，绝不覆盖）
 *   - 新目录的主文件是半成品（0 字节 / 截断 / 坏 JSON）→ 删掉它，仍从旧目录搬
 *   - 旧目录的主文件搬过去后必须校验：读不出就删掉半成品，继续用旧目录
 *   - 旧目录只剩 .bak（主文件被删 / 被隔离）→ 也要把 .bak 搬过去
 *   - 搬迁抛错（EPERM / 占用等）→ 不抛给调用方；以「目标文件是否可用」决定用哪个目录，
 *     不可用就继续用旧目录，保证用户不会看到空数据
 *
 * 返回值 { dir, legacyDir }：recover() 需要在本地没有可用 .bak 时退到旧目录那份。
 */
function resolveDataDir(appData) {
  const legacyDir = path.join(appData, 'Workbench');
  const targetDir = path.join(legacyDir, 'data');
  const targetFile = path.join(targetDir, 'workbench-data.json');
  const targetBak = path.join(targetDir, 'workbench-data.bak.json');
  const legacyFile = path.join(legacyDir, 'workbench-data.json');
  const legacyBak = path.join(legacyDir, 'workbench-data.bak.json');

  // 新目录已有可用的主文件：以新目录为准
  if (fs.existsSync(targetFile) && isValidDataFile(targetFile)) return { dir: targetDir, legacyDir };

  const hasLegacyMain = fs.existsSync(legacyFile);
  const hasLegacyBak = fs.existsSync(legacyBak);

  // 旧目录连主文件都没有：新目录残留的主文件交给 load() 的归档/恢复流程处理，
  // 但旧目录那份 .bak 仍要搬过去，否则新目录永远没有可回退的备份。
  if (!hasLegacyMain) {
    if (hasLegacyBak && !fs.existsSync(targetBak)) {
      try {
        fs.mkdirSync(targetDir, { recursive: true });
        moveFile(legacyBak, targetBak);
      } catch (e) {
        // 搬不过去不算错：recover() 会退到 legacyDir 直接读这份备份
        console.warn('[store] 备份搬迁失败，继续使用目标目录: ' + (e && e.message));
      }
    }
    return { dir: targetDir, legacyDir };
  }

  // 新目录的主文件存在却读不出 = 上次复制被打断留下的半成品，不能当成「已搬迁」
  if (fs.existsSync(targetFile)) {
    try {
      fs.unlinkSync(targetFile);
    } catch (e) {
      // 删不掉就留给 load() 归档，别在这里覆盖任何东西
      console.warn('[store] 无法清理不完整的数据文件: ' + (e && e.message));
      return { dir: targetDir, legacyDir };
    }
  }

  try {
    fs.mkdirSync(targetDir, { recursive: true });
    moveFile(legacyFile, targetFile);
    // 校验搬过去的内容：残缺就说明复制被打断，删掉半成品，旧文件此时仍在，继续用旧目录
    if (!isValidDataFile(targetFile)) {
      try {
        fs.unlinkSync(targetFile);
      } catch (_) {
        /* 删不掉也不采信，见下：直接用旧目录 */
      }
      console.warn('[store] 搬移后的数据文件不完整，继续使用原目录');
      return { dir: legacyDir, legacyDir };
    }
  } catch (e) {
    console.warn('[store] 数据目录搬迁失败，继续使用原目录: ' + (e && e.message));
    // 主文件若已落到新位置（复制成功、删除失败，或复制中途抛错），一律以可用性为准
    if (fs.existsSync(targetFile)) {
      if (isValidDataFile(targetFile)) return { dir: targetDir, legacyDir };
      try {
        fs.unlinkSync(targetFile);
      } catch (_) {
        /* 半成品删不掉：回到旧目录，下次启动再清理 */
      }
    }
    return { dir: legacyDir, legacyDir };
  }

  // 主文件搬成功也要把 .bak 搬过去，否则新目录没有备份，主文件一坏就只剩默认数据
  if (hasLegacyBak) {
    try {
      moveFile(legacyBak, targetBak);
    } catch (e) {
      console.warn('[store] 备份搬迁失败，下次写盘会重建: ' + (e && e.message));
    }
  }

  return { dir: targetDir, legacyDir };
}

function init(app) {
  const resolved = process.env.WB_DATA_DIR
    ? { dir: process.env.WB_DATA_DIR, legacyDir: null }
    : resolveDataDir(app.getPath('appData'));
  const dir = resolved.dir;
  // 旧位置：recover() 在本地没有可用备份时最后才看它
  const legacyDir = resolved.legacyDir && path.resolve(resolved.legacyDir) !== path.resolve(dir)
    ? resolved.legacyDir
    : null;
  const file = path.join(dir, 'workbench-data.json');
  const bak = path.join(dir, 'workbench-data.bak.json');
  const legacyBak = legacyDir ? path.join(legacyDir, 'workbench-data.bak.json') : null;

  function ensureDir() {
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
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

  // 只读保护：原文件异常且无法归档时置位，此后拒绝一切写盘，避免覆盖唯一副本
  let readOnly = false;

  function load() {
    ensureDir();
    if (!fs.existsSync(file)) {
      const seed = defaultData();
      writeAtomic(seed);
      return { ok: true, data: seed, recovered: false, created: true };
    }

    let parsed;
    try {
      parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch (e) {
      return recover('JSON 解析失败: ' + e.message);
    }

    // 迁移独立捕获：迁移代码自身抛错不得等同于「数据损坏」，
    // 否则一个批次里的意外异常就会让整份数据被判废并覆盖。
    let mig;
    try {
      mig = migrate(parsed);
    } catch (e) {
      console.warn('[store] 迁移异常，按原样校验: ' + (e && e.message));
      mig = { data: parsed, changed: false, migrateError: e && e.message };
    }

    const err = validateShape(mig.data);
    if (err) return recover(err);

    // 迁移结果立即落盘，避免下次启动重复迁移，也让 .bak 跟上新格式
    if (mig.changed) writeAtomic(mig.data);
    return { ok: true, data: mig.data, recovered: false, created: false };
  }

  /**
   * 数据异常时的恢复流程。
   * 第一步永远是「原文件先归档」，归档不成功就绝不覆盖：
   * 宁可本次只读，也不能把用户唯一的数据换成空白。
   */
  function recover(reason) {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    let archived = false;
    try {
      fs.copyFileSync(file, file + '.corrupt-' + stamp);
      archived = true;
    } catch (_) {
      archived = false;
    }

    if (!archived) {
      readOnly = true;
      const seed = defaultData();
      return {
        ok: true,
        data: seed,
        recovered: true,
        created: false,
        readOnly: true,
        reason: String(reason || '数据文件异常'),
      };
    }

    // 备份按「本地 → 旧目录」顺序试：本地 .bak 不存在的场景（搬迁时只搬了主文件、
    // 或旧目录只剩备份）只有退到旧目录那一步能救回数据
    const backups = legacyBak ? [bak, legacyBak] : [bak];
    for (const b of backups) {
      try {
        if (!fs.existsSync(b)) continue;
        const bm = migrate(JSON.parse(fs.readFileSync(b, 'utf8')));
        if (!validateShape(bm.data)) {
          writeAtomic(bm.data);
          return { ok: true, data: bm.data, recovered: true, created: false };
        }
      } catch (_) {
        /* 这份备份不可用，试下一份 */
      }
    }

    const seed = defaultData();
    writeAtomic(seed);
    return { ok: true, data: seed, recovered: true, created: true };
  }

  function save(payload) {
    if (readOnly) {
      return { ok: false, error: '数据文件异常，已进入只读保护模式（原文件未被改写）' };
    }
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

  return { load, save, validateShape, migrate, dir, dataDir: dir, file, legacyDir };
}

module.exports = {
  init,
  DATA_VERSION,
  DEFAULT_PANELS,
  CANVAS_DEFAULTS: {
    width: CANVAS_DEFAULT_W,
    height: CANVAS_DEFAULT_H,
    gap: CANVAS_GAP,
    originX: CANVAS_ORIGIN_X,
    originY: CANVAS_ORIGIN_Y,
  },
  migrate,
  validateShape,
  isValidDataFile,
  sanitizeProjectCanvas,
  ensureGeometry,
  defaultData,
  // 跨盘兜底搬移：项目模块（lib/project-fs.js）复用它，不另写一份
  moveFile,
  // 自检脚本用：把数据目录指到临时目录，避免触碰真实用户数据
  tempInit(dir) {
    const target = dir || fs.mkdtempSync(path.join(os.tmpdir(), 'wb-store-'));
    return init({ getPath: () => target });
  },
};
