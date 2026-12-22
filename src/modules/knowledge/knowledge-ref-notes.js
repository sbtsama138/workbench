/**
 * 知识库 · 参考关系与外部/标准件笔记辅助（纯函数，Node 可 require）
 * ---------------------------------------------------------------
 * 把三类参考关系（工作台项目 / 外部参考 / 标准件）整理成笔记需要的索引：
 *   - 外部参考按「主机厂 + 项目名 + 路径」合并成一篇笔记，多个项目共用同一篇；
 *   - 标准件按「大类 + 标准件名」合并成一篇笔记，只给已被项目用到的标准件生成；
 *   - 项目「参考资料」里分别列出三类去向和「被以下项目参考」。
 */
(function (root, factory) {
  'use strict';
  var api = factory();
  if (root) root.WBKnowledgeRefNotes = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : null, function () {
  'use strict';

  function oneLine(v) {
    return String(v === undefined || v === null ? '' : v).replace(/[\r\n]+/g, ' ').trim();
  }

  function normPath(p) {
    var s = String(p || '').trim().replace(/\\/g, '/').replace(/\/+$/, '');
    return s.toLowerCase();
  }

  function hashKey(s) {
    var h = 0;
    var str = String(s || '');
    for (var i = 0; i < str.length; i++) h = (h * 31 + str.charCodeAt(i)) >>> 0;
    return (h % 1679616).toString(36) || 'x';
  }

  function nameKey(v) {
    return oneLine(v).toLowerCase();
  }

  /**
   * @param {Array} projects
   * @param {object} KM WBKnowledgeModel
   * @param {{reserved?:object, safeName:Function, joinLabel?:Function}} opts
   */
  function buildRefIndex(projects, KM, opts) {
    var o = opts || {};
    var safeName = o.safeName || function (x) {
      return x;
    };
    var used = Object.create(null);
    Object.keys(o.reserved || {}).forEach(function (k) {
      used[String(k).toLowerCase()] = true;
    });
    function uniqueKey(base, fallback) {
      var b = safeName(base, fallback || '未命名');
      var key = b;
      var n = 2;
      while (used[key.toLowerCase()]) {
        key = b + '-' + n;
        n++;
      }
      used[key.toLowerCase()] = true;
      return key;
    }

    var outgoing = Object.create(null);
    var incoming = Object.create(null);
    var externalByKey = Object.create(null);
    var externalList = [];
    var standardByKey = Object.create(null);
    var standardList = [];
    var projectById = Object.create(null);
    projects.forEach(function (p) {
      if (p && p.id) projectById[p.id] = p;
    });

    function ensureOut(pid) {
      if (!outgoing[pid]) outgoing[pid] = { projects: [], externals: [], standards: [] };
      return outgoing[pid];
    }

    projects.forEach(function (p) {
      if (!p || !p.id) return;
      var out = ensureOut(p.id);
      var refs = KM ? KM.refsOf(p) : [];
      refs.forEach(function (ref) {
        if (!ref) return;
        if (ref.kind === 'external') {
          var pathKey = normPath(ref.path);
          var eKey = nameKey(ref.customer) + '|' + nameKey(ref.name) + '|' + pathKey;
          var ext = externalByKey[eKey];
          if (!ext) {
            var base = '外部参考-' + (oneLine(ref.customer) || '未分组') + '-' + oneLine(ref.name);
            var fileKey = uniqueKey(base, '外部参考-' + hashKey(eKey));
            ext = {
              key: eKey,
              fileKey: fileKey,
              rel: '外部参考/' + fileKey + '.md',
              name: oneLine(ref.name) || '未命名外部参考',
              customer: oneLine(ref.customer),
              path: oneLine(ref.path),
              usedBy: [],
            };
            externalByKey[eKey] = ext;
            externalList.push(ext);
          }
          ext.usedBy.push({ projectId: p.id, part: ref.part || '', note: ref.note || '' });
          out.externals.push({ ref: ref, item: ext });
        } else if (ref.kind === 'standard') {
          var sKey = nameKey(ref.category) + '|' + nameKey(ref.name);
          var std = standardByKey[sKey];
          if (!std) {
            var sBase = '标准件-' + oneLine(ref.category) + '-' + oneLine(ref.name);
            var sFileKey = uniqueKey(sBase, '标准件-' + hashKey(sKey));
            std = {
              key: sKey,
              fileKey: sFileKey,
              rel: '标准件/' + sFileKey + '.md',
              category: oneLine(ref.category) || '未分类',
              name: oneLine(ref.name) || '未命名标准件',
              usedBy: [],
            };
            standardByKey[sKey] = std;
            standardList.push(std);
          }
          std.usedBy.push({ projectId: p.id, note: ref.note || '' });
          out.standards.push({ ref: ref, item: std });
        } else {
          out.projects.push(ref);
          if (projectById[ref.targetId]) {
            if (!incoming[ref.targetId]) incoming[ref.targetId] = [];
            incoming[ref.targetId].push({ fromId: p.id, ref: ref });
          }
        }
      });
    });

    externalList.sort(function (a, b) {
      return (a.customer + a.name).localeCompare(b.customer + b.name, 'zh-Hans-CN');
    });
    standardList.sort(function (a, b) {
      return (a.category + a.name).localeCompare(b.category + b.name, 'zh-Hans-CN');
    });

    return {
      outgoingByProject: outgoing,
      incomingByProject: incoming,
      externals: externalList,
      standards: standardList,
    };
  }

  function detailText(part, note) {
    var detail = [];
    if (part) detail.push('零件/结构：' + oneLine(part));
    if (note) detail.push('说明：' + oneLine(note));
    return detail.length ? ' — ' + detail.join('；') : '';
  }

  function buildExternalNote(item, ctx) {
    var lines = [
      ctx.frontmatter({
        类型: '外部参考',
        项目: item.name,
        主机厂: item.customer || '未分组',
        路径: item.path,
        生成日期: ctx.today,
      }),
      '# 外部参考：' + item.name,
      '',
      '返回 ' + ctx.wikilink('主页', '工作台知识库主页'),
      '',
      '- 主机厂：' + (item.customer || '未分组'),
      '- 文件夹：`' + item.path + '`',
      '',
      '## 被以下项目参考',
      '',
    ];
    if (!item.usedBy.length) lines.push('暂无');
    item.usedBy.forEach(function (u) {
      var pinfo = ctx.projectInfo(u.projectId);
      var head = pinfo ? ctx.wikilink(pinfo.key + '-总览', pinfo.name) : '已删除项目';
      lines.push('- ' + head + detailText(u.part, u.note));
    });
    return lines.join('\n') + '\n';
  }

  function buildStandardNote(item, ctx) {
    var lines = [
      ctx.frontmatter({
        类型: '标准件',
        大类: item.category,
        标准件: item.name,
        生成日期: ctx.today,
      }),
      '# 标准件：' + item.name,
      '',
      '返回 ' + ctx.wikilink('主页', '工作台知识库主页'),
      '',
      '- 所属大类：' + item.category,
      '- 标准件文件夹：`标准件库/' + item.category + '/' + item.name + '`',
    ];
    if (ctx.standardRoot) lines.push('- 本机位置：`' + ctx.standardRoot + '\\' + item.category + '\\' + item.name + '`');
    lines.push('', '## 被以下项目使用', '');
    if (!item.usedBy.length) lines.push('暂无');
    item.usedBy.forEach(function (u) {
      var pinfo = ctx.projectInfo(u.projectId);
      var head = pinfo ? ctx.wikilink(pinfo.key + '-总览', pinfo.name) : '已删除项目';
      lines.push('- ' + head + detailText('', u.note));
    });
    return lines.join('\n') + '\n';
  }

  return {
    normPath: normPath,
    hashKey: hashKey,
    buildRefIndex: buildRefIndex,
    detailText: detailText,
    buildExternalNote: buildExternalNote,
    buildStandardNote: buildStandardNote,
  };
});
