/**
 * 项目管理 · 子版块纯逻辑（UMD，Node 可 require，挂 window.WBProjectSubsections）
 * ---------------------------------------------------------------
 * 子版块只是版块内的展示分组：不建文件夹、不影响标签路径与归档规则；
 * 但会写入项目索引（由 project-index-sync 汇总），删除版块后按旧索引重建版块时一并恢复。
 *   project.subsections = [{ id, section, name }]（按数组顺序展示；section = 所属主版块 id）
 *   tag.subsection = 子版块 id（缺省 / 失效 → 留在主版块）
 * 名称校验：trim 后非空、≤10 字、同一主版块下不重名（与其他主版块可同名）。
 */
(function (root, factory) {
  'use strict';
  var api = factory();
  if (root) root.WBProjectSubsections = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : null, function () {
  'use strict';
  var NAME_MAX = 10;

  function str(v) {
    return v === undefined || v === null ? '' : String(v).trim();
  }
  /** 规范化项目子版块表：丢弃非法项、按 id 去重保留第一个 */
  function list(project) {
    var raw = project && Array.isArray(project.subsections) ? project.subsections : [];
    var seen = {};
    var out = [];
    raw.forEach(function (s) {
      if (!s || typeof s !== 'object') return;
      var id = str(s.id);
      var section = str(s.section);
      var name = str(s.name);
      if (!id || !section || !name || seen[id]) return;
      seen[id] = true;
      out.push({ id: id, section: section, name: name.slice(0, NAME_MAX) });
    });
    return out;
  }
  function ofSection(project, sectionId) {
    var sid = str(sectionId);
    if (!sid) return [];
    return list(project).filter(function (s) { return s.section === sid; });
  }
  function find(project, subId) {
    var id = str(subId);
    if (!id) return null;
    var hit = list(project).filter(function (s) { return s.id === id; })[0];
    return hit || null;
  }
  /** 标签归属的有效子版块 id（子版块不存在或跨主版块 → ''，即留在主版块） */
  function subOfTag(project, tag) {
    if (!tag || typeof tag !== 'object') return '';
    var id = str(tag.subsection);
    if (!id) return '';
    var hit = find(project, id);
    return hit && hit.section === str(tag.section) ? hit.id : '';
  }
  /** 名称校验：同一主版块下不重名（改名时 exceptId 排除自己） */
  function validateName(name, project, sectionId, exceptId) {
    var text = str(name);
    if (!text) return { ok: false, error: '请填写子版块名称', value: '' };
    if (text.length > NAME_MAX) return { ok: false, error: '子版块名称不要超过 ' + NAME_MAX + ' 个字', value: text };
    var dup = ofSection(project, sectionId).some(function (s) {
      return s.id !== str(exceptId) && s.name === text;
    });
    if (dup) return { ok: false, error: '该版块下已有同名子版块，请换一个名字', value: text };
    return { ok: true, error: '', value: text };
  }

  return { NAME_MAX: NAME_MAX, list: list, ofSection: ofSection, find: find, subOfTag: subOfTag, validateName: validateName };
});
