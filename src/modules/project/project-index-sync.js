/**
 * 项目管理 · 项目结构快照（改从工作台数据库读，不再往项目文件夹写 md）
 * ---------------------------------------------------------------
 * 旧版会把项目版块/标签写到 `<项目根>/.work/项目索引.md`；第三步起索引与历史都存数据库：
 *   - 现行结构在 project.sections / subsections / tags；
 *   - 删除过的版块留档在 project.sectionArchive（同名再建时用来提醒与恢复）；
 *   - 归档记录在 project.archiveLog（拖文件归档与旧 md 收编进来）。
 * sync() 保留为兼容空操作（不再写任何文件）。
 * 对外：window.WBProjectIndexSync = { sync(opts), read() }
 */
(function (root) {
  'use strict';

  function storage() {
    return root.Workbench && root.Workbench.storage;
  }

  function current() {
    var st = storage();
    return st && typeof st.activeProject === 'function' ? st.activeProject() : null;
  }

  /** 读留档版块节点（供「同名版块再建」警告与恢复）；形状与旧索引导出节点一致 */
  function read() {
    var p = current();
    if (!p) return Promise.resolve({ ok: false, exists: false, sections: [], error: 'no-project' });
    var archived = Array.isArray(p.sectionArchive) ? p.sectionArchive : [];
    var sections = archived
      .filter(function (s) {
        return s && typeof s === 'object' && typeof s.name === 'string' && s.name;
      })
      .map(function (s) {
        return {
          name: s.name,
          dateFolder: !!s.dateFolder,
          subsections: Array.isArray(s.subsections) ? s.subsections.slice() : [],
          tags: Array.isArray(s.tags) ? s.tags.slice() : [],
          archivedAt: s.archivedAt || 0,
        };
      });
    return Promise.resolve({ ok: true, exists: sections.length > 0, sections: sections, from: 'database' });
  }

  /** 不再写文件夹 md：保留空操作让旧调用不报错（写盘入口只有 storage.update） */
  function sync() {
    return Promise.resolve({ ok: true, skipped: true, db: true });
  }

  root.WBProjectIndexSync = { sync: sync, read: read };
})(window);
