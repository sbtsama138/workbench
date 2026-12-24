'use strict';

/**
 * 项目管理 · 项目级索引 md（`<项目根>/.work/项目索引.md`）
 * ---------------------------------------------------------------
 * 只做「读 / 解析 / 合并 / 原子写」四件事，不承载渲染层业务。
 * 纯 Node 可 require：序列化与解析都是纯函数，写盘只在 writeIndex 里发生。
 *
 * 文件格式（两级：版块 → 标签）：
 *   # 零件管理
 *   - 日期分类：否
 *
 *   ## 前保险杠 2D 图
 *   - 索引：front_bumper_2d
 *   - 路径：D:\项目\A1234\2_WIP\01_2D
 *
 *   # 环境件管理
 *   - 日期分类：是
 *
 * 为什么要有这份文件：台账（workbench-data.json）坏了还能从磁盘上的 md 重建，
 * 删版块时索引里保留节点，供以后建同名版块时接回。
 *
 * 路径安全：文件名与 `.work` 由本模块拼接，调用方只给项目根目录，不给目标文件名。
 */

const fs = require('node:fs');
const path = require('node:path');

const WORK_DIR = '.work';
const INDEX_FILE = '项目索引.md';

// 清洗上限：一份脏台账不能写出巨型文件
const SECTION_MAX = 50;
const TAG_MAX = 2000;
const SUB_MAX = 100;
const NAME_MAX = 80;
const PATH_MAX = 1024;

/** 错误归类：与 lib/project-fs.js 同一套可翻译档位 */
function reasonOf(e) {
  const code = e && e.code ? String(e.code) : '';
  if (code === 'ENOENT') return 'missing-source';
  if (code === 'EACCES' || code === 'EROFS') return 'no-permission';
  if (code === 'EBUSY' || code === 'EPERM' || code === 'EMFILE' || code === 'ENFILE') return 'busy';
  return 'failed';
}

/** 单行文本：换行折成空格、trim、按上限截断 */
function cleanText(value, max) {
  const s = String(value == null ? '' : value)
    .replace(/[\r\n]+/g, ' ')
    .trim();
  return max ? s.slice(0, max) : s;
}

/**
 * 统一清洗：版块/标签名 trim + 截断、丢弃空名、丢弃缺 `索引` 或 `路径` 的标签、
 * 路径超长整条丢弃；版块与标签数量按上限截断。
 */
function cleanSections(sections) {
  const out = [];
  (Array.isArray(sections) ? sections : []).forEach((sec) => {
    if (!sec || typeof sec !== 'object' || out.length >= SECTION_MAX) return;
    const name = cleanText(sec.name, NAME_MAX);
    if (!name) return;
    const subs = [];
    const seenSub = Object.create(null);
    const addSub = (value) => {
      const raw = value && typeof value === 'object' ? value.name : value;
      const subName = cleanText(raw, NAME_MAX);
      if (!subName) return '';
      if (seenSub[subName]) return subName;
      if (subs.length >= SUB_MAX) return '';
      seenSub[subName] = true;
      subs.push(subName);
      return subName;
    };
    (Array.isArray(sec.subsections) ? sec.subsections : []).forEach(addSub);
    const tags = [];
    (Array.isArray(sec.tags) ? sec.tags : []).forEach((tag) => {
      if (!tag || typeof tag !== 'object' || tags.length >= TAG_MAX) return;
      const tagName = cleanText(tag.name, NAME_MAX);
      const index = cleanText(tag.index);
      const tagPath = cleanText(tag.path);
      if (!tagName || !index || !tagPath || tagPath.length > PATH_MAX) return;
      const sub = addSub(tag.subsection);
      const item = { name: tagName, index, path: tagPath };
      if (sub) item.subsection = sub;
      tags.push(item);
    });
    const cleaned = { name, dateFolder: !!sec.dateFolder };
    if (subs.length) cleaned.subsections = subs;
    cleaned.tags = tags;
    out.push(cleaned);
  });
  return out;
}

/** 版块数组 → md 文本（末尾带换行；空输入返回空串） */
function serializeIndex(sections) {
  const blocks = cleanSections(sections).map((sec) => {
    const lines = ['# ' + sec.name, '- 日期分类：' + (sec.dateFolder ? '是' : '否')];
    (sec.subsections || []).forEach((name) => {
      lines.push('- 子版块：' + name);
    });
    sec.tags.forEach((tag) => {
      lines.push('', '## ' + tag.name, '- 索引：' + tag.index, '- 路径：' + tag.path);
      if (tag.subsection) lines.push('- 子版块：' + tag.subsection);
    });
    return lines.join('\n');
  });
  return blocks.length ? blocks.join('\n\n') + '\n' : '';
}

/**
 * md 文本 → 版块数组。
 * 容忍空行、前后空格、未知行（忽略）、缺属性：缺 `索引` 或 `路径` 的标签直接丢弃，
 * `日期分类：是` → true，否则 false。
 */
function parseIndex(text) {
  const out = [];
  let sec = null;
  let tag = null;

  const closeTag = () => {
    if (tag && sec && tag.index && tag.path) {
      const item = { name: tag.name, index: tag.index, path: tag.path };
      if (tag.subsection) item.subsection = tag.subsection;
      sec.tags.push(item);
    }
    tag = null;
  };
  const closeSection = () => {
    closeTag();
    if (sec && sec.name) {
      // 标签引用了未在版块级声明的子版块：按标签出现顺序补进列表，保持手改索引也能重建
      sec.tags.forEach((t) => {
        if (!t.subsection) return;
        if (sec.subsections.indexOf(t.subsection) === -1 && sec.subsections.length < SUB_MAX) sec.subsections.push(t.subsection);
        if (sec.subsections.indexOf(t.subsection) === -1) delete t.subsection;
      });
      const cleaned = { name: sec.name, dateFolder: sec.dateFolder };
      if (sec.subsections.length) cleaned.subsections = sec.subsections;
      cleaned.tags = sec.tags;
      out.push(cleaned);
    }
    sec = null;
  };

  String(text == null ? '' : text)
    .split(/\r?\n/)
    .forEach((rawLine) => {
      const line = rawLine.trim();
      if (!line) return;
      // 二级标题：标签（先判，避免被一级标题规则吃掉）
      if (/^##\s+/.test(line)) {
        closeTag();
        if (!sec || sec.tags.length >= TAG_MAX) return;
        const name = cleanText(line.replace(/^##\s+/, ''), NAME_MAX);
        tag = name ? { name, index: '', path: '', subsection: '' } : null;
        return;
      }
      // 一级标题：版块
      if (/^#\s+/.test(line)) {
        closeSection();
        if (out.length >= SECTION_MAX) return;
        const name = cleanText(line.replace(/^#\s+/, ''), NAME_MAX);
        sec = name ? { name, dateFolder: false, tags: [], subsections: [] } : null;
        return;
      }
      // `- 键：值`（中英文冒号都认）
      const kv = /^[-*]\s*([^：:]+)\s*[：:]\s*(.*)$/.exec(line);
      if (!kv) return;
      const key = kv[1].trim();
      const value = kv[2].trim();
      if (key === '日期分类') {
        if (sec) sec.dateFolder = value === '是';
        return;
      }
      if (key === '子版块') {
        const subName = cleanText(value, NAME_MAX);
        if (!subName) return;
        if (tag) {
          if (!tag.subsection) tag.subsection = subName;
        } else if (sec && sec.subsections.length < SUB_MAX && sec.subsections.indexOf(subName) === -1) {
          sec.subsections.push(subName);
        }
        return;
      }
      if (!tag) return;
      if (key === '索引') tag.index = value;
      else if (key === '路径') tag.path = value;
    });

  closeSection();
  return out;
}

/**
 * 合并（纯函数）：以 nextSections 为准，同名覆盖；
 * oldSections 里当前不存在、且不在 dropNames 里的版块原样保留（删版块时留档，供以后重建）。
 * dropNames 用于版块改名时清掉旧名节点。
 */
function mergeIndex(oldSections, nextSections, dropNames) {
  const next = cleanSections(nextSections);
  // 无原型对象：版块名叫 `constructor` / `__proto__` 时，普通对象会命中原型链上的值，
  // 留档节点被当成「已见过」直接吞掉（`seen['__proto__'] = true` 甚至改的是原型）
  const seen = Object.create(null);
  next.forEach((s) => {
    seen[s.name] = true;
  });
  const drops = Object.create(null);
  (Array.isArray(dropNames) ? dropNames : []).forEach((name) => {
    const key = cleanText(name, NAME_MAX);
    if (key) drops[key] = true;
  });

  const kept = [];
  cleanSections(oldSections).forEach((s) => {
    if (seen[s.name] || drops[s.name]) return;
    seen[s.name] = true;
    kept.push(s);
  });
  return next.concat(kept).slice(0, SECTION_MAX);
}

/** 项目根目录归一：只接受非空、规范化后仍为绝对的目录字符串 */
function normRoot(rootPath) {
  if (typeof rootPath !== 'string') return '';
  const p = rootPath.trim();
  if (!p || !path.isAbsolute(p)) return '';
  return path.resolve(p);
}

function indexPathOf(root) {
  return path.join(root, WORK_DIR, INDEX_FILE);
}

function isDir(p) {
  try {
    return fs.statSync(p).isDirectory();
  } catch (_) {
    return false;
  }
}

/**
 * 读项目索引。
 * 目录或文件不存在 → {ok:true, exists:false, sections:[]}（新项目还没写过，不算错误）；
 * 解析异常 → {ok:false, error}。
 */
function readIndex(rootPath) {
  const root = normRoot(rootPath);
  if (!root) return { ok: false, exists: false, path: '', sections: [], error: 'invalid-path' };

  const file = indexPathOf(root);
  if (!isDir(path.join(root, WORK_DIR))) {
    return { ok: true, exists: false, path: file, sections: [] };
  }
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (e) {
    if (e && e.code === 'ENOENT') return { ok: true, exists: false, path: file, sections: [] };
    return { ok: false, exists: false, path: file, sections: [], error: reasonOf(e) };
  }
  try {
    return { ok: true, exists: true, path: file, sections: parseIndex(text) };
  } catch (e) {
    return { ok: false, exists: true, path: file, sections: [], error: 'parse-failed' };
  }
}

/**
 * 原子写：同目录写 `<文件>.tmp` 再 rename。
 * rename 在 Windows 上会因目标被占用而失败，退化为 writeFile + unlink tmp，
 * 失败路径也不留半截文件。
 */
function writeAtomic(file, text) {
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, text, 'utf8');
  try {
    fs.renameSync(tmp, file);
    return;
  } catch (_) {
    /* 被占用 / 权限：退化写，tmp 在下面清掉 */
  }
  fs.writeFileSync(file, text, 'utf8');
  try {
    fs.unlinkSync(tmp);
  } catch (_) {
    /* 清不掉 tmp 不影响本次写入结果 */
  }
}

/**
 * 读旧索引 → 合并 → 序列化 → 原子写。
 * opts.dropNames：版块改名时要清掉的旧名（数组，可省略）。
 * `.work` 不存在会创建（仅当合并结果非空）；rootPath 必须是已存在的绝对目录（不替调用方造项目根）。
 * 合并结果为空且索引文件不存在 → 返回 { ok:true, skipped:true, ... }，不创建目录或空文件；
 * 旧索引已存在时仍按合并结果留档写入。
 */
function writeIndex(rootPath, sections, opts) {
  const root = normRoot(rootPath);
  const empty = { ok: false, path: '', sectionCount: 0, keptCount: 0 };
  if (!root) return Object.assign({}, empty, { error: 'invalid-path' });
  if (!isDir(root)) return Object.assign({}, empty, { error: 'dir-missing' });

  const file = indexPathOf(root);
  const old = readIndex(root);
  // 旧索引读不出来（损坏 / 无权限）按空处理：宁可重建，也不要因为一份坏文件拒绝写
  const merged = mergeIndex(old.ok ? old.sections : [], sections, opts && opts.dropNames);
  // 合并结果为空且索引文件不存在（例如 0 版块的新项目）：不打 .work、不写空文件，按成功跳过
  if (!merged.length && !fs.existsSync(file)) {
    return { ok: true, skipped: true, path: file, sectionCount: 0, keptCount: 0 };
  }
  // 同 mergeIndex 的 seen：普通对象会把 `constructor` 等名字命中原型链上的值，keptCount 算错
  const nextNames = Object.create(null);
  cleanSections(sections).forEach((s) => {
    nextNames[s.name] = true;
  });
  const keptCount = merged.filter((s) => !nextNames[s.name]).length;

  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
  } catch (e) {
    return Object.assign({}, empty, { path: file, error: reasonOf(e) });
  }
  try {
    writeAtomic(file, serializeIndex(merged));
  } catch (e) {
    return Object.assign({}, empty, { path: file, keptCount, error: reasonOf(e) });
  }
  return { ok: true, path: file, sectionCount: merged.length, keptCount };
}

module.exports = {
  serializeIndex,
  parseIndex,
  mergeIndex,
  readIndex,
  writeIndex,
};
