/**
 * 记忆宫殿 · 参考关系索引与外部/标准件只读页（纯函数，Node 可 require）
 * ---------------------------------------------------------------
 * 把三类项目参考（工作台项目 / 外部参考 / 标准件）整理成笔记需要的索引：
 *   - 自动页统一生成到 记忆宫殿/ 下，文件名带类型前缀和短编号（防重名、改名不撞车）；
 *   - 外部参考按「主机厂 + 名称 + 路径」合并成一篇只读页，多个项目共用；
 *   - 标准件按「大类 + 名称」合并成一篇只读页，只为已被项目用到的生成；
 *   - 链接写成「唯一文件名 | 显示名」，Obsidian 按文件名解析，不会链错。
 */
(function (root, factory) {
  'use strict';
  var api = factory();
  if (root) root.WBKnowledgeRefNotes = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : null, function () {
  'use strict';

  var AUTO_ROOT = '记忆宫殿';

  function oneLine(v) {
    return String(v === undefined || v === null ? '' : v).replace(/[\r\n]+/g, ' ').trim();
  }
  function normPath(p) {
    return String(p || '').trim().replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
  }
  function hashKey(s) {
    var h = 0;
    var str = String(s || '');
    for (var i = 0; i < str.length; i++) h = (h * 31 + str.charCodeAt(i)) >>> 0;
    return (h % 16777619).toString(36) || 'x';
  }
  function nameKey(v) {
    return oneLine(v).toLowerCase();
  }

  /**
   * @param {Array} projects
   * @param {object} KM WBKnowledgeModel
   * @param {{reserved?:object, safeName:Function}} opts
   */
  function buildRefIndex(projects, KM, opts) {
    var o = opts || {};
    var safeName = o.safeName || function (x) { return x; };
    var registry = o.registry || null;
    var regData = o.data || {};
    var used = Object.create(null);
    function reserve(key) {
      if (key) used[String(key).toLowerCase()] = true;
    }
    Object.keys(o.reserved || {}).forEach(function (k) {
      if (o.reserved[k]) reserve(k);
    });
    function uniqueKey(base, fallback) {
      var b = safeName(base, fallback || '未命名');
      var key = b;
      var n = 2;
      while (used[key.toLowerCase()]) {
        key = b + '-' + n;
        n++;
      }
      reserve(key);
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
            var exEntry = registry && typeof registry.externalOf === 'function' ? registry.externalOf(regData, ref) : null;
            var eShort = exEntry && exEntry.code ? exEntry.code : hashKey(eKey);
            var fileKey = uniqueKey('外部参考-' + (oneLine(ref.customer) || '未分组') + '-' + oneLine(ref.name) + '-' + eShort, '外部参考-' + eShort);
            ext = {
              key: eKey,
              fileKey: fileKey,
              rel: AUTO_ROOT + '/外部参考/' + fileKey + '.md',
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
          var spEntry = registry && typeof registry.standardOf === 'function' ? registry.standardOf(regData, ref) : null;
          var sCat = oneLine(spEntry && spEntry.category ? spEntry.category : ref.category) || '未分类';
          var sName = oneLine(spEntry && spEntry.name ? spEntry.name : ref.name) || '未命名标准件';
          var sAlias = oneLine(spEntry && spEntry.alias);
          var sKey = spEntry ? 'reg:' + spEntry.id : nameKey(sCat) + '|' + nameKey(sName);
          var std = standardByKey[sKey];
          if (!std) {
            var sShort = spEntry && spEntry.code ? spEntry.code : hashKey(sKey);
            var sFileKey = uniqueKey('标准件-' + sCat + '-' + sName + '-' + sShort, '标准件-' + sShort);
            std = {
              key: sKey,
              fileKey: sFileKey,
              rel: AUTO_ROOT + '/标准件/' + sFileKey + '.md',
              category: sCat,
              name: sName,
              alias: sAlias,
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
        名称: item.name,
        主机厂: item.customer || '未分组',
        路径: item.path,
      }),
      '# 外部参考：' + item.name,
      '',
      '> 此页由工作台自动生成，在这里修改会被覆盖；要写心得请到「我的笔记」。',
      '',
      '返回 ' + ctx.wikilink(ctx.homeRel, '记忆宫殿主页'),
      '',
      '- 主机厂：' + (item.customer || '未分组'),
      '- 文件夹：`' + item.path + '`',
      '',
      '## 被以下项目参考',
      '',
    ];
    if (!item.usedBy.length) lines.push('暂无');
    item.usedBy.forEach(function (u) {
      var link = ctx.projectLink(u.projectId);
      lines.push('- ' + (link || '已删除项目') + detailText(u.part, u.note));
    });
    return lines.join('\n') + '\n';
  }

  function buildStandardNote(item, ctx) {
    var lines = [
      ctx.frontmatter({
        类型: '标准件',
        大类: item.category,
        标准件: item.name,
      }),
      '# 标准件：' + item.name + (item.alias ? '（' + item.alias + '）' : ''),
      '',
      '> 此页由工作台自动生成，在这里修改会被覆盖；要写心得请到「我的笔记」。',
      '',
      '返回 ' + ctx.wikilink(ctx.homeRel, '记忆宫殿主页'),
      '',
      '- 所属大类：' + item.category,
      '- 标准件名：' + item.name,
      (item.alias ? '- 说明名：' + item.alias : null),
      '- 标准件文件夹：`标准件库/' + item.category + '/' + item.name + '`',
    ];
    if (ctx.standardRoot) lines.push('- 本机位置：`' + ctx.standardRoot + '\\' + item.category + '\\' + item.name + '`');
    lines = lines.filter(function (x) { return x !== null; });
    lines.push('', '## 被以下项目使用', '');
    if (!item.usedBy.length) lines.push('暂无');
    item.usedBy.forEach(function (u) {
      var link = ctx.projectLink(u.projectId);
      lines.push('- ' + (link || '已删除项目') + detailText('', u.note));
    });
    return lines.join('\n') + '\n';
  }

  return {
    AUTO_ROOT: AUTO_ROOT,
    normPath: normPath,
    hashKey: hashKey,
    buildRefIndex: buildRefIndex,
    detailText: detailText,
    buildExternalNote: buildExternalNote,
    buildStandardNote: buildStandardNote,
  };
});
