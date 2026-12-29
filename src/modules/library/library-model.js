/**
 * 资料库 · 纯逻辑（UMD，Node 可 require，渲染层挂 window.WBLibraryModel）
 * ---------------------------------------------------------------
 * 只做汇总，不改数据：
 *   - externalGroups(data)：把所有项目 refs 里 kind=external 的记录按
 *     「名称 + 主机厂 + 路径（忽略斜杠方向/大小写/末尾斜杠）」合并成一组，
 *     每组带被哪些项目引用、各项目自己的备注/零件。
 */
(function (root, factory) {
  'use strict';
  var api = factory(root);
  if (root) root.WBLibraryModel = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : null, function (root) {
  'use strict';

  function str(v) {
    var s = v === undefined || v === null ? '' : String(v).trim();
    return s;
  }
  function normPath(p) {
    return str(p).replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
  }
  function km() {
    return root && root.WBKnowledgeModel ? root.WBKnowledgeModel : null;
  }

  /** 所有项目的外部参考按 名称+主机厂+路径 合并；保持首次出现的顺序 */
  function externalGroups(data) {
    var list = data && Array.isArray(data.projects) ? data.projects : [];
    var K = km();
    var map = Object.create(null);
    var order = [];
    list.forEach(function (p) {
      if (!p || !p.id) return;
      var refs = K && typeof K.refsOf === 'function' ? K.refsOf(p) : Array.isArray(p.refs) ? p.refs : [];
      refs.forEach(function (r) {
        if (!r || r.kind !== 'external') return;
        var name = str(r.name);
        var customer = str(r.customer);
        var path = str(r.path);
        if (!name && !path) return;
        var key = (customer + '|' + name + '|' + normPath(path)).toLowerCase();
        var g = map[key];
        if (!g) {
          g = map[key] = { key: key, name: name, customer: customer, path: path, uses: [] };
          order.push(g);
        }
        g.uses.push({
          refId: str(r.id),
          projectId: str(p.id),
          projectName: str(p.name) || '未命名项目',
          part: str(r.part),
          note: str(r.note),
          createdAt: Number(r.createdAt) || 0,
        });
      });
    });
    return order;
  }

  return {
    normPath: normPath,
    externalGroups: externalGroups,
  };
});
