/**
 * 项目管理 · 项目索引导入（纯逻辑）
 * ---------------------------------------------------------------
 * 把 `<项目根>/.work/项目索引.md` 读出来的版块节点整理成可写进台账的形状：
 *   planImport(res)                  读索引结果 → { sections, 统计 }
 *   usableTags(nodeTags, existing)   单个节点里的标签逐条体检
 *   findIndexNode(res, name, names)  索引里是否已有同名版块（供「曾经删除的同名版块」警告）
 *
 * 边界：不碰 DOM、不碰 storage、不自己读盘（索引读取交给 WBProjectIndexSync / 主进程），
 * 因此可直接在 Node 下 require 做用例（scripts/project-index-import-check.js）。
 *
 * 为什么单独一份：导入（新建项目时按索引建版块/标签）与「添加版块时恢复旧版块」
 * 用的是同一套清洗口径，复制两份迟早走偏。
 */
(function (root) {
  'use strict';
  var M = root && root.WBProjectModel ? root.WBProjectModel : null;
  var SM = root && root.WBProjectSubsections ? root.WBProjectSubsections : null;
  // Node 用例：模型层直接 require；浏览器里由 manifest 先加载 project/model.js / subsection-model.js
  if (!M && typeof require === 'function') M = require('./model');
  if (!SM && typeof require === 'function') SM = require('./subsection-model');

  function sectionNameMax() {
    return (M && M.SECTION_NAME_MAX) || 10;
  }

  function subsectionNameMax() {
    return (SM && SM.NAME_MAX) || 10;
  }

  function trim(value) {
    return typeof value === 'string' ? value.trim() : '';
  }

  /** 版块名清洗：trim + 截到上限（索引 md 允许更长的旧名，台账只收上限内） */
  function cleanSectionName(raw) {
    var name = trim(raw);
    return name ? name.slice(0, sectionNameMax()) : '';
  }

  /** 子版块名清洗：与台账同口径（trim + 截到 10 字） */
  function cleanSubsectionName(raw) {
    var name = trim(raw);
    return name ? name.slice(0, subsectionNameMax()) : '';
  }

  /**
   * 把「版块级子版块顺序 + 标签归属」整理成可写形状：
   * 空名丢弃、截断后重名去重保序、标签引用但未声明的子版块按标签顺序补入；
   * 没有子版块时不给版块加 subsections 字段（兼容旧索引与旧用例）。
   * @returns {{subsections:string[], tags:Array}}
   */
  function resolveSubsections(secSubsections, tags) {
    var names = [];
    var seen = Object.create(null);
    var SUB_MAX = (SM && SM.SUB_MAX) || 100;
    function add(raw) {
      var name = cleanSubsectionName(raw);
      if (!name) return '';
      if (seen[name]) return name;
      if (names.length >= SUB_MAX) return '';
      seen[name] = true;
      names.push(name);
      return name;
    }
    (Array.isArray(secSubsections) ? secSubsections : []).forEach(function (s) {
      add(s && typeof s === 'object' ? s.name : s);
    });
    var out = [];
    (Array.isArray(tags) ? tags : []).forEach(function (t) {
      if (!t || typeof t !== 'object') return;
      var sub = add(t.subsection);
      var copy = { name: t.name, index: t.index, path: t.path };
      if (sub) copy.subsection = sub;
      out.push(copy);
    });
    return { subsections: names, tags: out };
  }

  /**
   * 索引节点里的标签逐条体检：`index` 合法（与表单同一正则）、`path` / `name` 非空、
   * 不与已收条目撞同一个 `path + index`。返回 { list, skipped }。
   * skipped 是被丢掉的条数，用来在提示里说实话。
   */
  function usableTags(nodeTags, existing) {
    var keys = Object.create(null);
    (Array.isArray(existing) ? existing : []).forEach(function (t) {
      if (t) keys[M.pathKey(t.path) + '|' + String(t.index)] = true;
    });
    var list = [];
    var skipped = 0;
    (Array.isArray(nodeTags) ? nodeTags : []).forEach(function (t) {
      var name = trim(t && t.name);
      var index = trim(t && t.index);
      var tagPath = trim(t && t.path);
      var key = M.pathKey(tagPath) + '|' + index;
      if (!name || !tagPath || !index || !M.INDEX_NAME_RE.test(index) || keys[key]) {
        skipped++;
        return;
      }
      keys[key] = true; // 节点内自己重复的也只留第一条
      var item = { name: name, index: index, path: tagPath };
      var sub = trim(t && t.subsection);
      if (sub) item.subsection = sub;
      list.push(item);
    });
    return { list: list, skipped: skipped };
  }

  /**
   * 索引里有、当前项目里没有的同名版块节点 → 视为「曾经删除的版块」留档。
   * 已属于当前项目的同名版块不算（表单校验阶段就会顶回来）。
   *
   * 比较用「截到上限后的名字」两侧同口径：索引 md 里允许写更长的旧名，
   * 用户现在只能填 10 字，按原名比对会永远对不上、同名版块就白警告了。
   * 返回值 name 是截断后的（就是将要创建的版块名），rawName 是索引里的原名。
   */
  function findIndexNode(res, name, currentNames) {
    var target = cleanSectionName(name);
    if (!target) return null;
    var exists = (Array.isArray(currentNames) ? currentNames : []).some(function (n) {
      return cleanSectionName(n) === target;
    });
    if (exists) return null;
    if (!res || !res.ok || !Array.isArray(res.sections)) return null;
    for (var i = 0; i < res.sections.length; i++) {
      var s = res.sections[i];
      if (s && cleanSectionName(s.name) === target) {
        var node = {
          name: target,
          rawName: typeof s.name === 'string' ? s.name.trim() : target,
          dateFolder: !!s.dateFolder,
          tags: Array.isArray(s.tags) ? s.tags : [],
        };
        if (Array.isArray(s.subsections) && s.subsections.length) node.subsections = s.subsections.slice();
        return node;
      }
    }
    return null;
  }

  /**
   * 读索引结果 → 可写的版块树。
   * 过滤：空名版块、截断后撞名的版块（保留第一个）、缺 name/path/index 或 index 非法的标签、
   * 跨版块撞同一个 `path + index` 的标签。索引本身读不出来时返回 ok:false 的空计划。
   *
   * @returns {{ok:boolean, sections:Array, sectionCount:number, tagCount:number,
   *            skippedSections:number, skippedTags:number, truncatedNames:number}}
   */
  function planImport(res) {
    var empty = {
      ok: false,
      sections: [],
      sectionCount: 0,
      tagCount: 0,
      skippedSections: 0,
      skippedTags: 0,
      truncatedNames: 0,
    };
    if (!res || !res.ok || !Array.isArray(res.sections)) return empty;

    var out = [];
    var seen = Object.create(null);
    var tagKeys = Object.create(null);
    var tagCount = 0;
    var skippedSections = 0;
    var skippedTags = 0;
    var truncated = 0;

    res.sections.forEach(function (sec) {
      if (!sec || typeof sec !== 'object') return;
      var rawName = trim(sec.name);
      if (!rawName) return;
      var name = cleanSectionName(rawName);
      if (!name) return;
      if (seen[name]) {
        skippedSections++;
        return;
      }
      // 只对真正收下的版块计「截断」：撞名被丢掉的那条不该算进导入提示
      if (name.length < rawName.length) truncated++;
      seen[name] = true;
      var checked = usableTags(sec.tags, []);
      skippedTags += checked.skipped;
      var tags = [];
      checked.list.forEach(function (t) {
        // 跨版块撞同一个 `path + index` 只收第一条：同一份 md 不能挂到两个版块里
        var key = M.pathKey(t.path) + '|' + t.index;
        if (tagKeys[key]) {
          skippedTags++;
          return;
        }
        tagKeys[key] = true;
        tags.push(t);
      });
      var resolved = resolveSubsections(sec.subsections, tags);
      tagCount += resolved.tags.length;
      var sectionOut = { name: name, dateFolder: !!sec.dateFolder };
      if (resolved.subsections.length) sectionOut.subsections = resolved.subsections;
      sectionOut.tags = resolved.tags;
      out.push(sectionOut);
    });

    return {
      ok: true,
      sections: out,
      sectionCount: out.length,
      tagCount: tagCount,
      skippedSections: skippedSections,
      skippedTags: skippedTags,
      truncatedNames: truncated,
    };
  }

  /** 把一个现行版块连同它的子版块、标签整理成留档节点（删版块时存进 project.sectionArchive） */
  function nodeOfSection(project, sectionId) {
    var list = M && typeof M.listSections === 'function' ? M.listSections(project) : [];
    var sec = list.filter(function (s) { return s && s.id === sectionId; })[0];
    if (!sec) return null;
    var subs = (Array.isArray(project && project.subsections) ? project.subsections : []).filter(function (s) {
      return s && s.section === sectionId;
    });
    var subName = Object.create(null);
    subs.forEach(function (s) { subName[s.id] = s.name; });
    var tags = (Array.isArray(project && project.tags) ? project.tags : [])
      .filter(function (t) { return t && t.section === sectionId; })
      .map(function (t) {
        var item = { name: t.name, index: t.index, path: t.path };
        if (t.subsection && subName[t.subsection]) item.subsection = subName[t.subsection];
        return item;
      });
    return {
      name: sec.name,
      dateFolder: !!sec.dateFolder,
      subsections: subs.map(function (s) { return s.name; }),
      tags: tags,
      archivedAt: Date.now(),
    };
  }

  var API = {
    cleanSectionName: cleanSectionName,
    nodeOfSection: nodeOfSection,
    cleanSubsectionName: cleanSubsectionName,
    resolveSubsections: resolveSubsections,
    usableTags: usableTags,
    findIndexNode: findIndexNode,
    planImport: planImport,
  };

  if (root) root.WBProjectIndexImport = API;
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
})(typeof window !== 'undefined' ? window : null);
