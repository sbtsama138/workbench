/**
 * 知识库 · 笔记布局与 Markdown 生成（UMD，Node 可 require）
 * ---------------------------------------------------------------
 * 纯函数：输入工作台数据快照，输出要写入知识库仓库的相对路径与 Markdown 文本，不读写磁盘。
 * 约定：
 *   - 所有自动生成的笔记都带 `<!-- wb:generated -->` 标记（主进程只覆盖/清理带标记的文件）；
 *   - 经验总结只给初始模板，归用户所有，工作台永不覆盖；
 *   - 项目笔记用「项目名-总览 / 检查表 / 参考资料 / 经验总结」唯一文件名，链接跨项目不歧义。
 */
(function (root, factory) {
  'use strict';
  var req = typeof require === 'function' ? require : null;
  var KM = root && root.WBKnowledgeModel ? root.WBKnowledgeModel : req ? req('./knowledge-model.js') : null;
  var LM = root && root.WBLifecycleModel ? root.WBLifecycleModel : null;
  if (!LM && req) LM = req('../home/lifecycle-model.js');
  var AL = root && root.WBLifecycleAlerts ? root.WBLifecycleAlerts : null;
  if (!AL && req) AL = req('../home/lifecycle-alerts.js');
  var D = root && root.WBLifecycleDates ? root.WBLifecycleDates : null;
  if (!D && req) D = req('../home/lifecycle-dates.js');
  var RN = root && root.WBKnowledgeRefNotes ? root.WBKnowledgeRefNotes : req ? req('./knowledge-ref-notes.js') : null;
  var api = factory(KM, LM, AL, D, RN);
  if (root) root.WBKnowledgeNotes = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : null, function (KM, LM, AL, D, RN) {
  'use strict';

  var GEN_MARK = '<!-- wb:generated -->';
  var UNGROUPED = '未分组';
  var STATUS_LABEL = (KM && KM.STATUS_LABEL) || { doing: '进行中', done: '已完成' };

  function str(v, max) {
    var s = v === undefined || v === null ? '' : String(v).trim();
    return max && s.length > max ? s.slice(0, max) : s;
  }
  function oneLine(v) {
    return String(v === undefined || v === null ? '' : v).replace(/[\r\n]+/g, ' ').trim();
  }
  function yamlVal(v) {
    return JSON.stringify(v === undefined || v === null ? '' : v);
  }
  /** Windows 合法文件名：去非法字符 / 首尾点空格 / 保留设备名，最长 60 */
  function safeName(raw, fallback) {
    var s = String(raw === undefined || raw === null ? '' : raw)
      .replace(/[\u0000-\u001f<>:"/\\|?*#^\[\]]/g, '-')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/[. ]+$/g, '');
    if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(s)) s = '_' + s;
    if (!s) s = fallback || '未命名';
    return s.length > 60 ? s.slice(0, 60).trim() : s;
  }
  function shortId(id) {
    var s = String(id === undefined || id === null ? '' : id).replace(/[^A-Za-z0-9]/g, '');
    if (s.length > 4) s = s.slice(-4);
    if (s) return s;
    var h = 0;
    for (var i = 0; i < String(id || '').length; i++) h = (h * 31 + String(id).charCodeAt(i)) >>> 0;
    return (h % 1679616).toString(36) || 'x';
  }
  function statusLabel(status) {
    return STATUS_LABEL[status] || STATUS_LABEL.doing;
  }
  function wikilink(target, label) {
    var text = oneLine(label).replace(/[\[\]|]/g, ' ');
    return text && text !== target ? '[[' + target + '|' + text + ']]' : '[[' + target + ']]';
  }
  function workbenchLink(projectId) {
    return '[在工作台中打开此项目](workbench://project/' + encodeURIComponent(String(projectId || '')) + ')';
  }
  function frontmatter(fields) {
    var lines = ['---', 'wb_generated: true'];
    Object.keys(fields || {}).forEach(function (k) {
      if (fields[k] === undefined) return;
      lines.push(k + ': ' + yamlVal(fields[k]));
    });
    lines.push('---', '', GEN_MARK, '');
    return lines.join('\n');
  }

  function projectList(data) {
    var arr = data && Array.isArray(data.projects) ? data.projects : [];
    return arr.filter(function (p) {
      return p && typeof p === 'object' && typeof p.id === 'string' && p.id;
    });
  }
  function customerOf(p) {
    var c = oneLine(p && p.customer);
    if (c.length > 20) c = c.slice(0, 20);
    return c === UNGROUPED ? '' : c;
  }
  function groupNameOf(p) {
    return customerOf(p) || UNGROUPED;
  }
  /** 同名项目追加短 ID，保证笔记文件名与链接唯一 */
  function uniqueProjectKeys(projects) {
    var counts = Object.create(null);
    projects.forEach(function (p) {
      var k = (oneLine(p.name) || '未命名项目').toLowerCase();
      counts[k] = (counts[k] || 0) + 1;
    });
    var used = Object.create(null);
    var keys = Object.create(null);
    projects.forEach(function (p) {
      var name = oneLine(p.name) || '未命名项目';
      var raw = counts[name.toLowerCase()] > 1 ? name + '（' + shortId(p.id) + '）' : name;
      var base = safeName(raw, '项目-' + shortId(p.id));
      var key = base;
      var n = 2;
      while (used[key.toLowerCase()]) {
        key = base + '-' + n;
        n++;
      }
      used[key.toLowerCase()] = true;
      keys[p.id] = key;
    });
    return keys;
  }

  /** 项目生命周期摘要（使用与首页同一套自动进度口径） */
  function lifecycleInfo(p, data, today) {
    var template = data && data.settings ? data.settings.template16949 : null;
    var lc = LM ? LM.normalizeLifecycle(p && p.lifecycle, template, today) : null;
    var stages = lc && LM ? LM.sortStages(lc.stages) : [];
    var items = lc && Array.isArray(lc.items) ? lc.items : [];
    var groups = lc && Array.isArray(lc.groups) ? lc.groups : [];
    var summary = LM ? LM.summary(lc, today) : { currentIndex: 0, stageCount: 0, currentName: '' };
    var stats = { total: items.length, done: 0, doing: 0, todo: 0, overdue: 0 };
    items.forEach(function (it) {
      if (!it) return;
      var prog = AL ? AL.progressOf(it, today) : it.status === 'done' ? 'done' : 'todo';
      if (it.status === 'done' || prog === 'done') stats.done++;
      else if (D && D.isValidDate(it.end) && today > it.end) stats.overdue++;
      else if (prog === 'doing') stats.doing++;
      else stats.todo++;
    });
    return {
      lc: lc,
      stages: stages,
      groups: groups,
      items: items,
      summary: summary,
      stats: stats,
      status: AL ? AL.projectStatus(lc, today) : 'doing',
    };
  }
  function itemProgress(it, today) {
    if (!it) return 'todo';
    if (it.status === 'done') return 'done';
    if (D && D.isValidDate(it.end) && today > it.end) return 'overdue';
    var prog = AL ? AL.progressOf(it, today) : 'todo';
    return prog === 'doing' ? 'doing' : 'todo';
  }
  var ITEM_LABEL = { todo: '未开始', doing: '进行中', overdue: '超期', done: '已完成' };

  /** 生成整个知识库要写的笔记（纯数据） */
  function buildNotes(data, opts) {
    var today = D ? D.todayStr() : (opts && opts.today) || '';
    var projects = projectList(data);
    var keys = uniqueProjectKeys(projects);
    var projectById = Object.create(null);
    projects.forEach(function (p) {
      projectById[p.id] = p;
    });

    // 主机厂：显式列表在前，项目中出现的名称随后；未分组最后
    var groupOrder = [];
    function addGroup(name) {
      if (!name || groupOrder.indexOf(name) !== -1) return;
      groupOrder.push(name);
    }
    var explicit = data && Array.isArray(data.customers) ? data.customers : [];
    explicit.forEach(function (name) {
      var c = oneLine(name);
      if (c && c !== UNGROUPED) addGroup(c);
    });
    projects.forEach(function (p) {
      addGroup(groupNameOf(p));
    });
    var usedCust = Object.create(null);
    var customers = groupOrder.map(function (name) {
      var base = safeName('主机厂-' + name, '主机厂');
      var key = base;
      var n = 2;
      while (usedCust[key.toLowerCase()]) {
        key = base + '-' + n;
        n++;
      }
      usedCust[key.toLowerCase()] = true;
      return { name: name, key: key, rel: '主机厂/' + key + '.md' };
    });
    var customerByName = Object.create(null);
    customers.forEach(function (c) {
      customerByName[c.name] = c;
    });

    var infoById = Object.create(null);
    projects.forEach(function (p) {
      var key = keys[p.id];
      var info = lifecycleInfo(p, data, today);
      infoById[p.id] = info;
      var folder = '项目/' + key;
      info.key = key;
      info.folder = folder;
      info.notes = {
        overview: folder + '/' + key + '-总览.md',
        checklist: folder + '/' + key + '-检查表.md',
        references: folder + '/' + key + '-参考资料.md',
        experience: folder + '/' + key + '-经验总结.md',
      };
    });

    var reserved = Object.create(null);
    reserved['主页'] = true;
    projects.forEach(function (p) {
      reserved[keys[p.id]] = true;
    });
    customers.forEach(function (c) {
      reserved[c.key] = true;
    });
    var refIndex = RN
      ? RN.buildRefIndex(projects, KM, { reserved: reserved, safeName: safeName })
      : { outgoingByProject: {}, incomingByProject: {}, externals: [], standards: [] };
    var outgoingById = refIndex.outgoingByProject;
    var incoming = refIndex.incomingByProject;

    var notes = [];
    function push(rel, content, kind, projectId) {
      notes.push({ rel: rel, content: content, kind: kind, projectId: projectId || '' });
    }

    // 1) 项目笔记
    var experiences = [];
    projects.forEach(function (p) {
      var info = infoById[p.id];
      var key = info.key;
      var name = oneLine(p.name) || '未命名项目';
      var cust = groupNameOf(p);
      var custNote = customerByName[cust];
      var status = info.status;
      var meta = {
        类型: '项目',
        项目: name,
        项目ID: p.id,
        主机厂: cust,
        状态: statusLabel(status),
        生成日期: today,
      };

      // 项目总览
      var ov = [frontmatter(meta), '# ' + name, '', '> [!info] 工作台', '> ' + workbenchLink(p.id), ''];
      ov.push('- 主机厂：' + (custNote ? wikilink(custNote.key, custNote.name) : cust) );
      ov.push('- 状态：' + statusLabel(status));
      ov.push('- 当前阶段：' + (info.summary.currentName ? info.summary.currentName + '（第 ' + (info.summary.currentIndex + 1) + ' / ' + info.summary.stageCount + ' 阶段）' : '—'));
      ov.push('- 资料目录：' + (oneLine(p.rootPath) ? '`' + oneLine(p.rootPath) + '`' : '未设置'));
      ov.push('- 相关笔记：' + wikilink(key + '-检查表', '交付物检查表') + ' · ' + wikilink(key + '-参考资料', '参考资料') + ' · ' + wikilink(key + '-经验总结', '经验总结'));
      ov.push('', '## 阶段', '');
      if (info.stages.length) {
        ov.push('| 阶段 | 开始 | 结束 |', '| --- | --- | --- |');
        info.stages.forEach(function (s) {
          ov.push('| ' + oneLine(s.name) + ' | ' + oneLine(s.start) + ' | ' + oneLine(s.end) + ' |');
        });
      } else ov.push('暂无阶段');
      ov.push('', '## 交付物', '');
      if (info.stats.total) {
        ov.push('- 已完成 ' + info.stats.done + ' / ' + info.stats.total + '（进行中 ' + info.stats.doing + ' · 未开始 ' + info.stats.todo + ' · 超期 ' + info.stats.overdue + '）');
        ov.push('- 详见 ' + wikilink(key + '-检查表', '交付物检查表'));
      } else ov.push('暂无交付物');
      ov.push('', '## 参考关系', '');
      var outInfo = outgoingById[p.id] || { projects: [], externals: [], standards: [] };
      ov.push(
        '- 参考项目 ' + outInfo.projects.length + ' 条 · 外部参考 ' + outInfo.externals.length + ' 条 · 标准件 ' + outInfo.standards.length + ' 个 · 被 ' +
          ((incoming[p.id] || []).length) + ' 个项目参考'
      );
      ov.push('- 详见 ' + wikilink(key + '-参考资料', '参考资料'));
      ov.push('', '返回 ' + wikilink('主页', '工作台知识库主页'));
      push(info.notes.overview, ov.join('\n') + '\n', 'overview', p.id);

      // 检查表
      var ck = [frontmatter({ 类型: '交付物检查表', 项目: name, 项目ID: p.id, 生成日期: today }), '# ' + name + ' - 交付物检查表', ''];
      ck.push('返回 ' + wikilink(key + '-总览', name) + ' · ' + workbenchLink(p.id));
      ck.push('', '> 状态由工作台按今天自动同步；勾选/修改请在「工作台」里操作。', '');
      if (!info.items.length) ck.push('暂无交付物');
      var groupSeen = Object.create(null);
      info.groups.forEach(function (g) {
        var list = info.items.filter(function (it) {
          return it && it.groupId === g.id;
        });
        if (!list.length) return;
        groupSeen[g.id] = true;
        ck.push('## ' + oneLine((g.code ? g.code + ' ' : '') + (g.name || '未命名类别')), '');
        list.forEach(function (it) {
          var prog = itemProgress(it, today);
          var line = '- **' + ITEM_LABEL[prog] + '** ' + oneLine(it.name || '未命名交付物');
          if (it.start || it.end) line += '（' + oneLine(it.start) + ' ~ ' + oneLine(it.end) + '）';
          ck.push(line);
          if (it.desc) ck.push('  - ' + oneLine(it.desc));
        });
        ck.push('');
      });
      var orphans = info.items.filter(function (it) {
        return it && !groupSeen[it.groupId];
      });
      if (orphans.length) {
        ck.push('## 其他', '');
        orphans.forEach(function (it) {
          ck.push('- **' + ITEM_LABEL[itemProgress(it, today)] + '** ' + oneLine(it.name || '未命名交付物'));
        });
        ck.push('');
      }
      push(info.notes.checklist, ck.join('\n') + '\n', 'checklist', p.id);

      // 参考资料
      var rf = [frontmatter({ 类型: '参考资料', 项目: name, 项目ID: p.id, 生成日期: today }), '# ' + name + ' - 参考资料', ''];
      rf.push('返回 ' + wikilink(key + '-总览', name), '');

      rf.push('## 参考项目', '');
      var outs = outInfo.projects || [];
      if (!outs.length) rf.push('暂无');
      outs.forEach(function (r) {
        var target = projectById[r.targetId];
        var tKey = target ? infoById[target.id].key : '';
        var tName = target ? oneLine(target.name) || '未命名项目' : '';
        var head = target ? wikilink(tKey + '-总览', tName) : '已删除项目（' + r.targetId + '）';
        rf.push('- ' + head + RN.detailText(r.part, r.note));
      });

      rf.push('', '## 外部参考', '');
      var outsExt = outInfo.externals || [];
      if (!outsExt.length) rf.push('暂无');
      outsExt.forEach(function (it) {
        var item = it.item;
        var label = (item.customer ? item.customer + ' / ' : '') + item.name;
        rf.push('- ' + wikilink(item.fileKey, label) + RN.detailText(it.ref.part, it.ref.note));
      });

      rf.push('', '## 引用标准件', '');
      var outsStd = outInfo.standards || [];
      if (!outsStd.length) rf.push('暂无');
      outsStd.forEach(function (it) {
        var s = it.item;
        rf.push('- ' + wikilink(s.fileKey, s.category + ' / ' + s.name) + RN.detailText('', it.ref.note));
      });

      rf.push('', '## 被以下项目参考', '');
      var ins = incoming[p.id] || [];
      if (!ins.length) rf.push('暂无');
      ins.forEach(function (it) {
        var src = projectById[it.fromId];
        var sKey = src ? infoById[src.id].key : '';
        var head = src ? wikilink(sKey + '-总览', oneLine(src.name) || '未命名项目') : '已删除项目（' + it.fromId + '）';
        rf.push('- ' + head + RN.detailText(it.ref.part, it.ref.note));
      });
      push(info.notes.references, rf.join('\n') + '\n', 'references', p.id);

      // 经验总结（仅首次创建；不参与覆盖/清理）
      var expCust = groupNameOf(p);
      var exp = [
        '---',
        'wb_kind: 项目经验',
        '项目: ' + yamlVal(name),
        '项目ID: ' + yamlVal(p.id),
        '主机厂: ' + yamlVal(expCust),
        '---',
        '',
        '# ' + name + ' - 经验总结',
        '',
        '> 这篇笔记归你维护，工作台不会覆盖或删除它。',
        '> ' + workbenchLink(p.id) + ' · 返回 ' + wikilink(key + '-总览', name),
        '',
        '## 可复用的结构与方案',
        '',
        '## 踩过的坑与规避办法',
        '',
        '## 给后续项目的建议',
        '',
        '## 相关项目',
        '',
      ].join('\n');
      experiences.push({ rel: info.notes.experience, content: exp, projectId: p.id });
    });

    // 1.5) 外部参考 / 标准件笔记（只为被项目用到的条目生成）
    var noteCtx = {
      today: today,
      standardRoot: opts && opts.standardPartsPath ? String(opts.standardPartsPath) : '',
      frontmatter: frontmatter,
      wikilink: wikilink,
      projectInfo: function (pid) {
        var p = projectById[pid];
        var info = infoById[pid];
        if (!p || !info) return null;
        return { key: info.key, name: oneLine(p.name) || '未命名项目' };
      },
    };
    var externalNotes = [];
    var standardNotes = [];
    if (RN) {
      refIndex.externals.forEach(function (item) {
        var rel = item.rel;
        push(rel, RN.buildExternalNote(item, noteCtx), 'external', '');
        externalNotes.push({ rel: rel, key: item.fileKey, name: item.name, customer: item.customer });
      });
      refIndex.standards.forEach(function (item) {
        var rel = item.rel;
        push(rel, RN.buildStandardNote(item, noteCtx), 'standard', '');
        standardNotes.push({ rel: rel, key: item.fileKey, category: item.category, name: item.name });
      });
    }

    // 2) 主机厂笔记 + 主页
    var home = [frontmatter({ 类型: '知识库主页', 生成日期: today }), '# 工作台知识库', ''];
    home.push('- 项目：' + projects.length + ' 个 · 主机厂：' + customers.length + ' 家');
    home.push('- 外部参考：' + externalNotes.length + ' 个 · 已用到的标准件：' + standardNotes.length + ' 个');
    home.push('', '## 主机厂', '');
    customers.forEach(function (c) {
      var list = projects.filter(function (p) {
        return groupNameOf(p) === c.name;
      });
      var cLines = [frontmatter({ 类型: '主机厂', 主机厂: c.name, 生成日期: today }), '# 主机厂：' + c.name, ''];
      cLines.push('返回 ' + wikilink('主页', '工作台知识库主页'), '');
      cLines.push('## 项目', '');
      if (!list.length) {
        home.push('### ' + wikilink(c.key, c.name), '暂无项目', '');
        cLines.push('暂无项目');
      } else {
        home.push('### ' + wikilink(c.key, c.name));
        list.forEach(function (p) {
          var info = infoById[p.id];
          var pName = oneLine(p.name) || '未命名项目';
          var stage = info.summary.currentName ? ' · ' + info.summary.currentName + '（' + (info.summary.currentIndex + 1) + '/' + info.summary.stageCount + '）' : '';
          var line = '- ' + wikilink(info.key + '-总览', pName) + ' — ' + statusLabel(info.status) + stage;
          home.push(line);
          cLines.push(line);
        });
        home.push('');
      }
      push(c.rel, cLines.join('\n') + '\n', 'customer', '');
    });

    home.push('', '## 外部参考', '');
    if (!externalNotes.length) home.push('暂无外部参考');
    externalNotes.forEach(function (e) {
      var label = (e.customer ? e.customer + ' / ' : '') + e.name;
      home.push('- ' + wikilink(e.key, label));
    });
    home.push('', '## 标准件', '');
    if (!standardNotes.length) home.push('暂无已用到的标准件');
    standardNotes.forEach(function (s) {
      home.push('- ' + wikilink(s.key, s.category + ' / ' + s.name));
    });
    home.push('');
    push('主页.md', home.join('\n') + '\n', 'home', '');

    var projectNotes = Object.create(null);
    projects.forEach(function (p) {
      projectNotes[p.id] = {
        overview: infoById[p.id].notes.overview,
        checklist: infoById[p.id].notes.checklist,
        references: infoById[p.id].notes.references,
        experience: infoById[p.id].notes.experience,
        key: infoById[p.id].key,
        folder: infoById[p.id].folder,
      };
    });
    return {
      today: today,
      notes: notes,
      experiences: experiences,
      projectNotes: projectNotes,
      externalNotes: externalNotes,
      standardNotes: standardNotes,
      homeRel: '主页.md',
    };
  }

  return {
    GEN_MARK: GEN_MARK,
    safeName: safeName,
    shortId: shortId,
    statusLabel: statusLabel,
    wikilink: wikilink,
    workbenchLink: workbenchLink,
    buildNotes: buildNotes,
  };
});
