/**
 * 项目管理 · 参考抽屉数据与行视图辅助（纯工具，UMD，挂 window.WBProjectRefModel）
 * ---------------------------------------------------------------
 * 三类参考（工作台项目 / 外部参考 / 标准件）的查找、搜索与行 HTML 都在这里，
 * 让 ref-rail.js 只负责交互与定位，避免单文件膨胀。
 */
(function (root, factory) {
  'use strict';
  var api = factory(root);
  if (root) root.WBProjectRefModel = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : null, function (root) {
  'use strict';

  function esc(v) {
    return String(v === undefined || v === null ? '' : v).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function km() {
    return root.WBKnowledgeModel || null;
  }
  function findProject(list, id) {
    for (var i = 0; i < list.length; i++) if (list[i] && list[i].id === id) return list[i];
    return null;
  }

  function snapshot(data, projectId) {
    var list = data && Array.isArray(data.projects) ? data.projects : [];
    var project = null;
    for (var i = 0; i < list.length; i++) {
      if (list[i] && list[i].id === projectId) project = list[i];
    }
    var K = km();
    var outgoing = project && K ? K.refsOf(project) : [];
    var incoming = [];
    if (project && K) {
      list.forEach(function (p) {
        if (!p || p.id === project.id) return;
        K.refsOf(p).forEach(function (r) {
          if (r && r.kind === 'project' && r.targetId === project.id) incoming.push({ from: p, ref: r });
        });
      });
    }
    return { project: project, list: list, outgoing: outgoing, incoming: incoming };
  }

  function searchText(ref, list) {
    var kind = ref.kind || 'project';
    if (kind === 'external') return [ref.name, ref.customer, ref.path, ref.part, ref.note].join(' ');
    if (kind === 'standard') return [ref.category, ref.name, ref.note].join(' ');
    var t = findProject(list, ref.targetId);
    return [t ? t.name : '', ref.part, ref.note].join(' ');
  }

  function detailHtml(part, note) {
    var html = '';
    if (part) {
      html +=
        '<span class="proj-ref-row-part"><span class="proj-ref-row-part-k">零件</span>' +
        '<span class="proj-ref-row-part-v">' + esc(part) + '</span></span>';
    }
    if (note) html += '<span class="proj-ref-row-note"><span class="proj-ref-row-note-k">说明</span>' + esc(note) + '</span>';
    return html;
  }

  function stdAlias(ref, standards) {
    var list = Array.isArray(standards) ? standards : [];
    for (var i = 0; i < list.length; i++) {
      var it = list[i];
      if (!it) continue;
      if (ref.refId && it.id === ref.refId) return it.alias || '';
      if (String(it.category).toLowerCase() === String(ref.category).toLowerCase() && String(it.name).toLowerCase() === String(ref.name).toLowerCase()) return it.alias || '';
    }
    return '';
  }

  function rowHtml(ref, list, standards) {
    var kind = ref.kind || 'project';
    if (kind === 'external') {
      var cust = ref.customer ? '<span class="proj-ref-row-sub">主机厂：' + esc(ref.customer) + '</span>' : '';
      var pathLine = '<span class="proj-ref-row-sub proj-ref-row-path" title="' + esc(ref.path) + '">' + esc(ref.path) + '</span>';
      return (
        '<div class="proj-ref-row" data-ref-kind="external">' +
          '<div class="proj-ref-row-main is-static">' +
            '<span class="proj-ref-row-name"><span class="proj-ref-badge is-external">外部</span>' + esc(ref.name || '未命名外部参考') + '</span>' +
            cust + pathLine + detailHtml(ref.part, ref.note) +
          '</div>' +
          '<div class="proj-ref-row-acts">' +
            '<button class="np-mini" type="button" data-ref-act="open-folder" data-ref-id="' + esc(ref.id) + '" title="打开参考所在文件夹">打开文件夹</button>' +
            '<button class="np-mini" type="button" data-ref-act="edit" data-ref-id="' + esc(ref.id) + '" title="编辑项目参考">编辑</button>' +
            '<button class="np-mini is-danger" type="button" data-ref-act="del" data-ref-id="' + esc(ref.id) + '" title="删除项目参考">删除</button>' +
          '</div>' +
        '</div>'
      );
    }
    if (kind === 'standard') {
      return (
        '<div class="proj-ref-row" data-ref-kind="standard" data-std-category="' + esc(ref.category) + '" data-std-name="' + esc(ref.name) + '">' +
          '<div class="proj-ref-row-main is-static">' +
            '<span class="proj-ref-row-name"><span class="proj-ref-badge is-standard">标准件</span>' + esc(ref.category) + ' / ' + esc(ref.name) + (stdAlias(ref, standards) ? '（' + esc(stdAlias(ref, standards)) + '）' : '') + '</span>' +
            '<span class="proj-ref-row-sub proj-ref-std-state" hidden>找不到这个标准件文件夹</span>' +
            detailHtml('', ref.note) +
          '</div>' +
          '<div class="proj-ref-row-acts">' +
            '<button class="np-mini" type="button" data-ref-act="edit" data-ref-id="' + esc(ref.id) + '" title="修改说明">编辑</button>' +
            '<button class="np-mini is-danger" type="button" data-ref-act="del" data-ref-id="' + esc(ref.id) + '" title="删除项目参考">删除</button>' +
          '</div>' +
        '</div>'
      );
    }
    var target = findProject(list, ref.targetId);
    var name = target ? target.name || '未命名项目' : '已删除项目';
    return (
      '<div class="proj-ref-row" data-ref-kind="project">' +
        '<button class="proj-ref-row-main" type="button" data-ref-act="jump" data-ref-target="' +
          esc(target ? target.id : '') + '"' + (target ? '' : ' disabled') +
          ' title="' + (target ? '跳到该项目' : '目标项目已删除') + '">' +
          '<span class="proj-ref-row-name">' + esc(name) + '</span>' +
          detailHtml(ref.part, ref.note) +
        '</button>' +
        '<div class="proj-ref-row-acts">' +
          '<button class="np-mini" type="button" data-ref-act="edit" data-ref-id="' + esc(ref.id) + '" title="编辑项目参考">编辑</button>' +
          '<button class="np-mini is-danger" type="button" data-ref-act="del" data-ref-id="' + esc(ref.id) + '" title="删除项目参考">删除</button>' +
        '</div>' +
      '</div>'
    );
  }

  return {
    esc: esc,
    findProject: findProject,
    snapshot: snapshot,
    searchText: searchText,
    detailHtml: detailHtml,
    rowHtml: rowHtml,
  };
});
