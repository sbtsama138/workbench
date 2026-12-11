'use strict';

/**
 * 项目管理 · 标签索引 md（归档记录）
 * ---------------------------------------------------------------
 * 两级结构：
 *   首行 `# <标签名>`                        —— 一级标题只放标签名，标签改名时跟着改
 *   之后每条归档追加 `## <文件名> 2026-12-09 18:30`
 *
 * 旧文件（首行就是 `# 文件名 时间` 条目）只读兼容：
 *   - readHistory 认 `#` 与 `##` 两种带时间戳的行，旧条目照样能读回来
 *   - ensureIndex 绝不把带时间戳的首行当标题覆盖（一个字节都不动），
 *     用户手写的首行同样不动：只有确认「这行就是旧标签名」才跟着改名
 *
 * 从 project-fs.js 搬出：那边只剩委托，主进程文件层不再继续膨胀。
 * 纯 Node 可 require：不触碰 electron。
 */

const fs = require('node:fs');
const path = require('node:path');

// 索引名：与渲染层同一口径（英文 / 数字 / 下划线 / 短横线）
const INDEX_RE = /^[A-Za-z0-9_-]+$/;
// 归档条目：`# 文件名 2026-12-09 18:30`（旧）或 `## 文件名 2026-12-09 18:30`（新）
const ENTRY_RE = /^#{1,2}\s+(.+?)\s+(\d{4}-\d{2}-\d{2})\s+(\d{2}:\d{2})\s*$/;
// 单个 # + 任意文字的首行（`##` 不会命中：第二个字符是 # 不是空白）
const HEADING_RE = /^#\s+(.+?)\s*$/;

/** 目录参数归一：空值 / 非字符串一律视为非法。 */
function normDir(dirPath) {
  if (typeof dirPath !== 'string') return '';
  const p = dirPath.trim();
  return p ? path.resolve(p) : '';
}

function isDir(p) {
  try {
    return fs.statSync(p).isDirectory();
  } catch (_) {
    return false;
  }
}

/** 索引名归一：不通过返回空串，由调用方转成 invalid-index。 */
function normIndex(indexName) {
  const name = typeof indexName === 'string' ? indexName.trim() : '';
  return INDEX_RE.test(name) ? name : '';
}

function indexPathOf(dir, name) {
  return path.join(dir, name + '.md');
}

/**
 * 错误归类：给渲染层的 reason 只要几个可翻译的档位，不要把 errno 原文丢过去。
 * EPERM 在 Windows 上既可能是「文件被占用」也可能是权限，统一按 busy 处理。
 */
function reasonOf(e) {
  const code = e && e.code ? String(e.code) : '';
  if (code === 'ENOENT') return 'missing-source';
  if (code === 'EACCES' || code === 'EROFS') return 'no-permission';
  if (code === 'EBUSY' || code === 'EPERM' || code === 'EMFILE' || code === 'ENFILE') return 'busy';
  return 'failed';
}

/** 标题/文件名清洗：换行折成空格，空值回退到 fallback */
function cleanLabel(value, fallback) {
  const text = String(value == null ? '' : value)
    .replace(/[\r\n]+/g, ' ')
    .trim();
  return text || fallback;
}

/** 读整份 md；不存在返回 null，其它错误原样抛给调用方归类 */
function readFileOrNull(file) {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch (e) {
    if (e && e.code === 'ENOENT') return null;
    throw e;
  }
}

/**
 * 确保索引 md 存在且首行是标签名。
 * ---------------------------------------------------------------
 * - 文件不存在 / 为空 → 写一行 `# <title 或 indexName>\n`，created:true
 * - 已存在 → 只看首行，下列情况一律一个字节都不动，retitled:false：
 *     1) 首行带时间戳（旧格式条目）—— 那是历史归档，不是标题，覆盖等于永久丢一条记录
 *     2) 首行不是「单个 # + 文字」—— 用户手写的东西，不该被我们猜
 *     3) prevTitle 为空，或首行文字 != prevTitle —— 无法确认「这行就是旧标签名」
 *   只有确认首行就是旧标签名（文字 == prevTitle 且不等于 title）时才改写首行，retitled:true。
 *
 * 为什么要 prevTitle：标签改名时若本无条件改写首行，用户手写的 `# 备注` 会被冲掉；
 * 首行恰好等于旧标签名，才说明这行是应用当初写进去的标题，可以跟着改名走。
 */
function ensureIndex(dirPath, indexName, title, prevTitle) {
  const dir = normDir(dirPath);
  const name = normIndex(indexName);
  const fail = (error) => ({ ok: false, path: '', created: false, retitled: false, error });
  if (!dir) return fail('invalid-path');
  if (!name) return fail('invalid-index');
  if (!isDir(dir)) return fail('dir-missing');

  const file = indexPathOf(dir, name);
  const want = cleanLabel(title, name);
  const prev = cleanLabel(prevTitle, '');

  let text;
  try {
    text = readFileOrNull(file);
  } catch (e) {
    return { ok: false, path: file, created: false, retitled: false, error: reasonOf(e) };
  }

  if (text === null || !text.trim()) {
    try {
      fs.writeFileSync(file, '# ' + want + '\n', 'utf8');
    } catch (e) {
      return { ok: false, path: file, created: false, retitled: false, error: reasonOf(e) };
    }
    return { ok: true, path: file, created: true, retitled: false };
  }

  const nl = text.indexOf('\n');
  // 先 trim 再判：首行行尾可能带空格 / 制表符（`# 文件名 2026-12-09 18:30 `），
  // 不 trim 就会认不出它是旧条目，被当成标题覆盖
  const first = (nl === -1 ? text : text.slice(0, nl)).replace(/\r$/, '').trim();
  const m = HEADING_RE.exec(first);
  const heading = m ? m[1].trim() : '';
  // 旧条目（ENTRY_RE 命中）/ 已是想要的标题 / prevTitle 缺失或不匹配首行 —— 三种都不改
  if (!heading || ENTRY_RE.test(first) || heading === want || !prev || heading !== prev) {
    return { ok: true, path: file, created: false, retitled: false };
  }

  const eol = text.indexOf('\r\n') === -1 ? '\n' : '\r\n';
  const rest = nl === -1 ? '' : text.slice(nl + 1);
  try {
    fs.writeFileSync(file, '# ' + want + eol + rest, 'utf8');
  } catch (e) {
    return { ok: false, path: file, created: false, retitled: false, error: reasonOf(e) };
  }
  return { ok: true, path: file, created: false, retitled: true };
}

/**
 * 追加一条 `## 文件名 2026-12-09 18:30`。
 * ---------------------------------------------------------------
 * 只 append 不重写全文；md 不存在（或为空）先按 ensureIndex 的规则建首行标题；
 * 已有内容但末尾不以换行结尾时先补换行，保证每条占独立一行。
 * 旧文件没有首行标题时只追加二级条目，不擅自补标题（旧文件只读兼容）。
 */
function appendEntry(dirPath, indexName, fileName, stamp, title) {
  const dir = normDir(dirPath);
  const name = normIndex(indexName);
  const file = indexPathOf(dir, name);
  if (!dir) return { ok: false, path: '', error: 'invalid-path' };
  if (!name) return { ok: false, path: '', error: 'invalid-index' };
  if (!isDir(dir)) return { ok: false, path: '', error: 'dir-missing' };

  let existing;
  try {
    existing = readFileOrNull(file);
  } catch (e) {
    return { ok: false, path: file, error: reasonOf(e) };
  }

  if (existing === null || !existing.trim()) {
    const made = ensureIndex(dir, name, title);
    if (!made.ok) return { ok: false, path: made.path || file, error: made.error };
    try {
      existing = fs.readFileSync(file, 'utf8');
    } catch (e) {
      return { ok: false, path: file, error: reasonOf(e) };
    }
  }

  const label = cleanLabel(fileName, '未命名');
  const ts = String(stamp == null ? '' : stamp)
    .replace(/\s+/g, ' ')
    .trim();
  const line = '## ' + label + (ts ? ' ' + ts : '');
  let prefix = '';
  if (existing && !existing.endsWith('\n')) prefix = existing.indexOf('\r\n') === -1 ? '\n' : '\r\n';

  try {
    fs.appendFileSync(file, prefix + line + '\n', 'utf8');
  } catch (e) {
    return { ok: false, path: file, error: reasonOf(e) };
  }
  return { ok: true, path: file };
}

/**
 * 读历史条目，按文件顺序返回。
 * 只认带时间戳的 `#` / `##` 行；一级标题（标签名）与二级无日期标题都不算条目，
 * 用户手写的其它内容也不影响。
 */
function readHistory(dirPath, indexName) {
  const dir = normDir(dirPath);
  const name = normIndex(indexName);
  const entries = [];
  if (!dir) return { ok: false, entries, error: 'invalid-path' };
  if (!name) return { ok: false, entries, error: 'invalid-index' };
  if (!isDir(dir)) return { ok: false, entries, error: 'dir-missing' };

  const file = indexPathOf(dir, name);
  let text;
  try {
    text = readFileOrNull(file);
  } catch (e) {
    return { ok: false, entries, error: reasonOf(e) };
  }
  if (text === null) return { ok: false, entries, error: 'file-missing' };

  text.split(/\r?\n/).forEach((rawLine) => {
    const line = rawLine.trim();
    const m = ENTRY_RE.exec(line);
    if (!m) return;
    entries.push({ date: m[2], time: m[3], title: m[1].trim(), raw: line });
  });
  return { ok: true, entries };
}

module.exports = {
  INDEX_RE,
  ENTRY_RE,
  normIndex,
  indexPathOf,
  reasonOf,
  ensureIndex,
  appendEntry,
  readHistory,
};
