'use strict';

/**
 * 项目管理 · 主进程文件层
 * ---------------------------------------------------------------
 * 只做「磁盘上发生了什么」，不承载任何业务判断（版块、标签、台账都在渲染层）。
 *
 * 设计约束：
 *   1. 纯 Node 下 require 本文件不得立即加载 electron：dialog / shell / app
 *      全部惰性 require，只在真正调用到那一步时才取。这样 scripts/project-fs-check.js
 *      可以用普通 node 直接跑核心逻辑。
 *   2. 回收站能力可注入：默认走 shell.trashItem，测试传 stub 记录调用。
 *   3. 实际搬移一律复用 lib/store.js 的 moveFile()（rename 失败退化为复制+删除），
 *      这里不重写第二份。
 *
 * 返回结构是对渲染层的契约，字段名不得变更。
 */

const fs = require('node:fs');
const path = require('node:path');

const { moveFile } = require('./store');
const { normDirs } = require('./tree-preset');
const { dirsHaveFiles } = require('./dir-files');
// 索引 md 的实现已搬去 lib/doc-index.js（本文件只剩委托，避免继续膨胀）
const { INDEX_RE, ENTRY_RE, normIndex, indexPathOf, reasonOf, ensureIndex, appendEntry, readHistory } = require('./doc-index');

// 按日期归档的子目录名：只认 8 位数字（20260908），不让调用方传进任意路径片段
const DATE_FOLDER_RE = /^\d{8}$/;

/** 惰性取 electron：纯 Node 环境下不触碰（require('electron') 在那里只是一个路径字符串）。 */
function electronApi() {
  return require('electron');
}

/** 默认回收站实现：Windows 下进系统回收站，可恢复。 */
function defaultTrash(target) {
  return electronApi().shell.trashItem(target);
}

/**
 * 模板文件位置：优先显式传入 / 环境变量，其次按应用目录相对 __dirname 取
 * （打包后 __dirname 在 asar 内，assets 随包发布；纯 Node 也能读，不依赖 electron）。
 */
function resolveTemplatePath(templatePath) {
  if (templatePath) return templatePath;
  if (process.env.WB_PROJECT_TEMPLATE) return process.env.WB_PROJECT_TEMPLATE;
  return path.join(__dirname, '..', 'assets', 'project-template.json');
}

/**
 * 读模板清单：扁平相对路径数组，正斜杠分隔。
 * 清洗口径统一交给 tree-preset.normDirs（拒绝绝对路径 / `..` / 非法段 / 大小写重复等）。
 */
function readTemplate(templatePath) {
  const file = resolveTemplatePath(templatePath);
  const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  return normDirs(raw && Array.isArray(raw.dirs) ? raw.dirs : []);
}

function isDir(p) {
  try {
    return fs.statSync(p).isDirectory();
  } catch (_) {
    return false;
  }
}

/** 目录参数归一：空值 / 非字符串一律视为非法。 */
function normDir(dirPath) {
  if (typeof dirPath !== 'string') return '';
  const p = dirPath.trim();
  return p ? path.resolve(p) : '';
}

/**
 * 路径等价判断：Windows 盘符大小写不敏感（D:\ 与 d:\ 是同一个地方），
 * 直接字符串比会把「已在目标目录」误判成同名冲突。其它平台保持原样。
 */
function samePath(a, b) {
  const ra = path.resolve(a);
  const rb = path.resolve(b);
  if (process.platform === 'win32') return ra.toLowerCase() === rb.toLowerCase();
  return ra === rb;
}

/**
 * 建一个绑定好依赖的实例。
 * deps.trash(target) → Promise，默认 shell.trashItem；
 * deps.templatePath → 模板 JSON 路径，默认按 __dirname 解析；
 * deps.getActiveDirs() → 主进程注入的当前生效树 dirs（生产路径用，渲染层不传路径）。
 * 测试用 createProjectFs({ trash: stub, templatePath: ... }) 完全脱离 electron。
 */
function createProjectFs(deps) {
  const trash = deps && typeof deps.trash === 'function' ? deps.trash : defaultTrash;
  const templatePath = deps && deps.templatePath ? deps.templatePath : '';
  const getActiveDirs = deps && typeof deps.getActiveDirs === 'function' ? deps.getActiveDirs : null;

  function resolveActiveDirs() {
    if (getActiveDirs) {
      try {
        return { ok: true, dirs: normDirs(getActiveDirs()) };
      } catch (_) {
        return { ok: false, dirs: [], error: 'template-missing' };
      }
    }
    try {
      return { ok: true, dirs: readTemplate(templatePath) };
    } catch (_) {
      return { ok: false, dirs: [], error: 'template-missing' };
    }
  }

  // ---------- 选目录 ----------
  async function pickDirectory(parentWindow) {
    const { dialog } = electronApi();
    const opts = {
      title: '选择项目资料目录',
      buttonLabel: '选择此目录',
      properties: ['openDirectory', 'createDirectory'],
    };
    const res = parentWindow
      ? await dialog.showOpenDialog(parentWindow, opts)
      : await dialog.showOpenDialog(opts);
    if (!res || res.canceled || !Array.isArray(res.filePaths) || !res.filePaths.length) return null;
    return res.filePaths[0];
  }

  // ---------- 按目录树建树 ----------
  /**
   * options.dirs：当前生效树（或调用方给定）的目录清单，内部再过一遍 normDirs；
   * options.templatePath：测试兜底，直接读该模板 JSON；
   * 都不传时用 deps.getActiveDirs（没有则读默认模板）。
   * 返回 created / existed 均为目录清单里的相对路径（正斜杠），便于对照。
   */
  async function createTree(rootPath, options) {
    const root = normDir(rootPath);
    const created = [];
    const existed = [];
    if (!root) return { ok: false, created, existed, error: 'invalid-path' };

    const opts = options || {};
    let dirs;
    if (Array.isArray(opts.dirs)) {
      dirs = normDirs(opts.dirs);
    } else if (opts.templatePath) {
      try {
        dirs = readTemplate(opts.templatePath);
      } catch (e) {
        return { ok: false, created, existed, error: 'template-missing' };
      }
    } else {
      const resolved = resolveActiveDirs();
      if (!resolved.ok) return { ok: false, created, existed, error: resolved.error };
      dirs = resolved.dirs;
    }

    try {
      if (fs.existsSync(root)) {
        if (!isDir(root)) return { ok: false, created, existed, error: 'not-a-directory' };
      } else {
        fs.mkdirSync(root, { recursive: true });
      }
    } catch (e) {
      return { ok: false, created, existed, error: reasonOf(e) };
    }

    try {
      for (const rel of dirs) {
        const abs = path.join(root, ...rel.split('/'));
        if (fs.existsSync(abs)) {
          // 同名的是文件而不是目录：不能静默当成「已存在」
          if (!isDir(abs)) return { ok: false, created, existed, error: 'path-blocked' };
          existed.push(rel);
          continue;
        }
        fs.mkdirSync(abs, { recursive: true });
        created.push(rel);
      }
    } catch (e) {
      return { ok: false, created, existed, error: reasonOf(e) };
    }

    return { ok: true, created, existed };
  }

  /** 当前生效树目录清单：返回 { ok, dirs }（正斜杠相对路径）；读不到不抛给 IPC */
  function templateDirs() {
    const resolved = resolveActiveDirs();
    return resolved.ok ? { ok: true, dirs: resolved.dirs } : { ok: false, dirs: [], error: resolved.error };
  }

  // ---------- 索引 md ----------
  // 实现全部在 lib/doc-index.js（ensureIndex / appendEntry / readHistory），
  // 这里只在返回对象里透传，键名与参数保持原契约（ensureIndex / appendEntry 多了 title）。

  /** 单个目标进回收站；文件本就不存在视为已完成（没什么可回收的）。 */
  async function trashOne(target) {
    try {
      if (!fs.existsSync(target)) return { ok: true, missing: true };
    } catch (_) {
      /* 探测失败继续尝试 trash */
    }
    try {
      await trash(target);
      return { ok: true };
    } catch (e) {
      return { ok: false, error: reasonOf(e) };
    }
  }

  /**
   * 按「索引名」把 dirPath 下的 <index>.md 送进回收站。
   * ---------------------------------------------------------------
   * 不接受任意绝对路径：调用方只能给目录 + 索引名，主进程自己拼文件路径，
   * 这样台账被改成 `index:'../x'` 或 `path:'C:\\'` 也删不到目录之外的东西。
   * 不存在 → {ok:true, missing:true}（保持幂等，调用方按成功处理）。
   */
  async function trashIndex(dirPath, indexName) {
    const dir = normDir(dirPath);
    if (!dir) return { ok: false, error: 'invalid-path' };
    const name = normIndex(indexName);
    if (!name) return { ok: false, error: 'invalid-index' };

    const target = indexPathOf(dir, name);
    // 双保险：规范化之后必须仍在 dir 之内（normIndex 已挡住分隔符，这里防未来改动）
    const prefix = dir.endsWith(path.sep) ? dir : dir + path.sep;
    if (!path.resolve(target).startsWith(prefix)) return { ok: false, error: 'outside-dir' };

    let st;
    try {
      st = fs.statSync(target);
    } catch (e) {
      if (e && e.code === 'ENOENT') return { ok: true, missing: true };
      return { ok: false, error: reasonOf(e) };
    }
    if (!st.isFile() || path.extname(target).toLowerCase() !== '.md') {
      return { ok: false, error: 'not-a-file' };
    }
    return trashOne(target);
  }

  /**
   * 批量移动文件到目标目录。
   * ---------------------------------------------------------------
   * - 目标目录不存在：整批 {ok:false, error:'dir-missing'}，一个文件都不动
   * - 同名且 overwrite=false：该文件 skipped reason='exists'
   * - 同名目标是子目录 / 符号链接等非普通文件：skipped reason='target-not-file'，绝不进回收站
   * - 同名且 overwrite=true：先把旧文件进回收站，成功后才放新文件；
   *   回收站失败 → skipped reason='overwrite-failed'
   * - 源文件不存在 → skipped 'missing-source'；拖进来的目录 → 'not-a-file'
   * - 单文件失败不影响其余文件
   * moved 收「已搬迁的源路径」，overwritten 收「被覆盖（已进回收站）的目标路径」。
   * 注意：极端情况下旧文件已进回收站而新文件放失败（如刚好被占用），该文件同时出现在
   * skipped 与 overwritten 里；这是真实状态，渲染层可据此提示「旧文件在回收站」。
   *
   * options.dateFolder（可选，环境件归档用）：传 'YYYYMMDD' 时先在该目录下备好同名子目录，
   * 再把它当作目标根，同名判定也在这个子目录里做。返回值多一个 targetDir（实际落点）。
   *   - 名字不是 8 位数字 → 整批 {ok:false, error:'invalid-date-folder'}
   *   - 该位置被同名普通文件占着 → 整批 {ok:false, error:'dir-conflict'}，不挪任何文件
   * 不传时行为与改造前完全一致。
   */
  async function moveFiles(dirPath, filePaths, options) {
    const dir = normDir(dirPath);
    const overwrite = !!(options && options.overwrite);
    const moved = [];
    const overwritten = [];
    const skipped = [];

    if (!dir) return { ok: false, moved, overwritten, skipped, error: 'invalid-path' };
    if (!isDir(dir)) return { ok: false, moved, overwritten, skipped, error: 'dir-missing' };

    // 可选的按日期归档（环境件用）：先在标签路径下备好 YYYYMMDD 子目录，
    // 再把它当成目标根。不传这个参数时行为与改造前完全一致（零件 / 交付物不受影响）。
    let targetBase = dir;
    const dateFolder = options && options.dateFolder ? String(options.dateFolder).trim() : '';
    if (dateFolder) {
      if (!DATE_FOLDER_RE.test(dateFolder)) return { ok: false, moved, overwritten, skipped, error: 'invalid-date-folder' };
      targetBase = path.join(dir, dateFolder);
      let sub = null;
      try {
        sub = fs.lstatSync(targetBase);
      } catch (_) {
        sub = null;
      }
      // 同名文件占着这个位置时绝不能继续：否则会把文件散落到标签根目录
      if (sub && !sub.isDirectory()) return { ok: false, moved, overwritten, skipped, error: 'dir-conflict' };
      if (!sub) {
        try {
          fs.mkdirSync(targetBase);
        } catch (_) {
          return { ok: false, moved, overwritten, skipped, error: 'dir-missing' };
        }
      }
    }

    const list = Array.isArray(filePaths) ? filePaths : [];

    for (const item of list) {
      const srcRel = typeof item === 'string' ? item : '';
      if (!srcRel.trim()) {
        skipped.push({ path: '', reason: 'missing-source' });
        continue;
      }
      const src = path.resolve(srcRel.trim());

      let stat;
      try {
        stat = fs.statSync(src);
      } catch (_) {
        skipped.push({ path: src, reason: 'missing-source' });
        continue;
      }
      if (!stat.isFile()) {
        skipped.push({ path: src, reason: 'not-a-file' });
        continue;
      }

      const target = path.join(targetBase, path.basename(src));
      if (samePath(target, src)) {
        // 已经在目标目录里：不算失败，也不算覆盖
        moved.push(src);
        continue;
      }

      // 同名目标必须确认是普通文件：是子目录 / 符号链接时绝不能进回收站，
      // 否则目录内容会被一个同名文件顶替掉。
      let targetStat = null;
      try {
        targetStat = fs.lstatSync(target);
      } catch (_) {
        targetStat = null; // 不存在：按新建处理，失败由 moveFile 报回
      }
      if (targetStat && !targetStat.isFile()) {
        skipped.push({ path: src, reason: 'target-not-file' });
        continue;
      }

      if (targetStat) {
        if (!overwrite) {
          skipped.push({ path: src, reason: 'exists' });
          continue;
        }
        const tr = await trashOne(target);
        if (!tr.ok) {
          skipped.push({ path: src, reason: 'overwrite-failed' });
          continue;
        }
        overwritten.push(target);
      }

      try {
        moveFile(src, target);
      } catch (e) {
        skipped.push({ path: src, reason: reasonOf(e) });
        continue;
      }
      moved.push(src);
    }

    return { ok: true, moved, overwritten, skipped, targetDir: targetBase };
  }

  /** 资源管理器打开目录（不是选中文件）。返回空字符串即成功。 */
  async function openPath(dirPath) {
    const dir = normDir(dirPath);
    if (!dir) return { ok: false, error: 'invalid-path' };
    if (!isDir(dir)) return { ok: false, error: 'dir-missing' };
    try {
      const { shell } = electronApi();
      const err = await shell.openPath(dir);
      if (err) return { ok: false, error: String(err) };
      return { ok: true };
    } catch (e) {
      return { ok: false, error: reasonOf(e) };
    }
  }

  /** 路径状态：只判存在不够——同名文件顶着目录位置时界面也要显示「路径失效」 */
  function pathInfo(targetPath) {
    if (typeof targetPath !== 'string' || !targetPath.trim()) return { exists: false, isDirectory: false };
    try {
      const st = fs.statSync(path.resolve(targetPath.trim()));
      return { exists: true, isDirectory: st.isDirectory() };
    } catch (_) {
      return { exists: false, isDirectory: false };
    }
  }

  return {
    pickDirectory,
    createTree,
    templateDirs,
    ensureIndex,
    appendEntry,
    readHistory,
    moveFiles,
    trashIndex,
    openPath,
    pathInfo,
    dirsHaveFiles,
  };
}

const api = createProjectFs();

module.exports = {
  pickDirectory: api.pickDirectory,
  createTree: api.createTree,
  templateDirs: api.templateDirs,
  ensureIndex: api.ensureIndex,
  appendEntry: api.appendEntry,
  readHistory: api.readHistory,
  moveFiles: api.moveFiles,
  trashIndex: api.trashIndex,
  openPath: api.openPath,
  pathInfo: api.pathInfo,
  dirsHaveFiles: api.dirsHaveFiles,
  // 测试与自检用
  createProjectFs,
  resolveTemplatePath,
  readTemplate,
  ENTRY_RE,
  INDEX_RE,
};
