/**
 * 记忆宫殿 · 笔记布局与 Markdown 生成（纯函数，Node 可 require）
 * ---------------------------------------------------------------
 * 输入工作台数据快照，输出要写入 Obsidian 仓库的相对路径与 Markdown 文本，不读写磁盘。
 * 布局（第二步）：
 *   记忆宫殿/主页.md、待办.md、项目/<项目名>-<短编号>.md、项目/项目索引-<项目名>-<短编号>.md、
 *   外部参考/…、标准件/…、会议/…
 * 规矩：
 *   - 自动页都带 `<!-- wb:generated -->` 标记，只覆盖带标记的文件；手写内容放「我的笔记/」，不覆盖不删除；
 *   - 页内互相引用全部自动写双链（唯一文件名 | 显示名）；
 *   - 不写每天变化的「生成日期」，内容相同就不落盘。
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
  var CM = root && root.WBCalendarModel ? root.WBCalendarModel : req ? req('../calendar/calendar-model.js') : null;
  var RN = root && root.WBKnowledgeRefNotes ? root.WBKnowledgeRefNotes : req ? req('./knowledge-ref-notes.js') : null;
  var PI = root && root.WBKnowledgeIndex ? root.WBKnowledgeIndex : req ? req('./palace-index.js') : null;
  var PP = root && root.WBKnowledgePalacePages ? root.WBKnowledgePalacePages : req ? req('./palace-pages.js') : null;
  var RR = root && root.WBRefRegistry ? root.WBRefRegistry : req ? req('./ref-registry-model.js') : null;
  var api = factory(KM, LM, AL, D, CM, RN, PI, PP, RR);
  if (root) root.WBKnowledgeNotes = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : null, function (KM, LM, AL, D, CM, RN, PI, PP, RR) {
  'use strict';

  var GEN_MARK = '<!-- wb:generated -->';
  var AUTO_ROOT = '记忆宫殿';
  var UNGROUPED = '未分组';
  var STATUS_LABEL = (KM && KM.STATUS_LABEL) || { doing: '进行中', done: '已完成' };
  var ITEM_LABEL = { todo: '未开始', doing: '进行中', overdue: '超期', done: '已完成' };
  var AUTO_NOTE_HINT = '> 此页由工作台自动生成，在这里修改会被覆盖；要写心得请到「我的笔记」。';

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
  function mdKey(rel) {
    var base = String(rel || '').split('/').pop() || '';
    return base.replace(/\.md$/i, '');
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
  function uniqueKey(used, base, fallback) {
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
  function keyedName(name, id) {
    var base = safeName(name || '未命名', '未命名').slice(0, 48).replace(/[. ]+$/g, '');
    return base + '-' + shortId(id);
  }
  /** 旧版（第一步之前）项目文件夹与经验总结路径，升级迁移时用来把旧经验总结登记为「我的笔记」 */
  function legacyExperienceRel(p, projects) {
    var list = Array.isArray(projects) ? projects : [];
    var counts = Object.create(null);
    list.forEach(function (x) {
      var k = (oneLine(x && x.name) || '未命名项目').toLowerCase();
      counts[k] = (counts[k] || 0) + 1;
    });
    var used = Object.create(null);
    var oldKey = '';
    list.forEach(function (x) {
      var name = oneLine(x && x.name) || '未命名项目';
      var raw = counts[name.toLowerCase()] > 1 ? name + '（' + shortId(x && x.id) + '）' : name;
      var k = uniqueKey(used, raw, '项目-' + shortId(x && x.id));
      if (x && x.id === p.id) oldKey = k;
    });
    return '项目/' + oldKey + '/' + oldKey + '-经验总结.md';
  }

  /** 项目生命周期摘要（与首页同一套自动进度口径） */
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
  function todosOf(data) {
    var arr = data && Array.isArray(data.todos) ? data.todos : [];
    var out = [];
    arr.forEach(function (t) {
      if (!t || typeof t !== 'object') return;
      var text = oneLine(t.text);
      if (!text) return;
      out.push({ text: text.slice(0, 200), done: t.done === true });
    });
    return out;
  }
  function meetingsOf(data) {
    if (CM && typeof CM.normalizeMeetings === 'function') return CM.normalizeMeetings(data && data.meetings);
    var arr = data && Array.isArray(data.meetings) ? data.meetings : [];
    return arr.filter(function (m) { return m && oneLine(m.title) && oneLine(m.start); });
  }
  function meetingKey(m, used) {
    var day = oneLine(m.start).slice(0, 10);
    var base = '会议-' + day + '-' + (oneLine(m.title) || '未命名会议') + '-' + shortId(m.id);
    return uniqueKey(used, base, '会议-' + shortId(m.id));
  }

  /** 生成整个记忆宫殿要写的自动页（纯数据） */
  function buildNotes(data, opts) {
    var o = opts || {};
    var today = o.today || (D ? D.todayStr() : '');
    var projects = projectList(data);
    var assetsState = o.assetsState && typeof o.assetsState === 'object' ? o.assetsState : {};
    var myNotes = o.myNotes && typeof o.myNotes === 'object' ? o.myNotes : {};
    var used = Object.create(null);
    ['主页', '待办', '项目索引'].forEach(function (k) { used[k] = true; });

    var projectById = Object.create(null);
    var pageKeyById = Object.create(null);
    projects.forEach(function (p) {
      projectById[p.id] = p;
      var base = keyedName(oneLine(p.name) || '未命名项目', p.id);
      var key = uniqueKey(used, base, '项目-' + shortId(p.id));
      pageKeyById[p.id] = key;
    });
    var homeRel = AUTO_ROOT + '/主页.md';
    var todosRel = AUTO_ROOT + '/待办.md';

    var infoById = Object.create(null);
    projects.forEach(function (p) {
      var info = lifecycleInfo(p, data, today);
      info.pageKey = pageKeyById[p.id];
      info.pageRel = AUTO_ROOT + '/项目/' + info.pageKey + '.md';
      info.indexKey = uniqueKey(used, '项目索引-' + info.pageKey, '项目索引-' + shortId(p.id));
      info.indexRel = AUTO_ROOT + '/项目/' + info.indexKey + '.md';
      infoById[p.id] = info;
    });

    var refIndex = RN
      ? RN.buildRefIndex(projects, KM, { reserved: used, safeName: safeName, data: data, registry: RR })
      : { outgoingByProject: {}, incomingByProject: {}, externals: [], standards: [] };
    var outgoing = refIndex.outgoingByProject;
    var incoming = refIndex.incomingByProject;

    var notes = [];
    function push(rel, content, kind, projectId) {
      notes.push({ rel: rel, content: content, kind: kind, projectId: projectId || '' });
    }
    function projectLink(pid) {
      var p = projectById[pid];
      if (!p) return '';
      return wikilink(pageKeyById[pid], oneLine(p.name) || '未命名项目');
    }

    var meetings = meetingsOf(data);
    var meetingRows = [];
    meetings.forEach(function (m) {
      var key = meetingKey(m, used);
      meetingRows.push({ m: m, key: key, rel: AUTO_ROOT + '/会议/' + key + '.md' });
    });
    var meetingsByProject = Object.create(null);
    meetingRows.forEach(function (row) {
      var pid = oneLine(row.m.projectId);
      if (!pid) return;
      if (!meetingsByProject[pid]) meetingsByProject[pid] = [];
      meetingsByProject[pid].push(row);
    });

    // 1) 每项目一张项目页 + 一张项目索引页
    projects.forEach(function (p) {
      var info = infoById[p.id];
      var key = info.pageKey;
      var name = oneLine(p.name) || '未命名项目';
      var cust = groupNameOf(p);
      var status = info.status;
      var lines = [
        frontmatter({ 类型: '项目', 项目: name, 项目ID: p.id, 主机厂: cust, 状态: statusLabel(status) }),
        '# ' + name,
        '',
        '> [!info] 工作台',
        '> ' + workbenchLink(p.id),
        '',
        AUTO_NOTE_HINT,
        '',
        '- 主机厂：' + cust,
        '- 状态：' + statusLabel(status),
        '- 当前阶段：' + (info.summary.currentName ? info.summary.currentName + '（第 ' + (info.summary.currentIndex + 1) + ' / ' + info.summary.stageCount + ' 阶段）' : '—'),
        '- 资料目录：' + (oneLine(p.rootPath) ? '`' + oneLine(p.rootPath) + '`' : '未设置'),
        '- 项目索引：' + wikilink(info.indexKey, '目录、文件与版本清单'),
      ];
      var mine = myNotes[p.id] ? oneLine(myNotes[p.id]) : '';
      lines.push('- 我的笔记：' + (mine ? wikilink(mdKey(mine), name + ' - 我的笔记') : '还没有（可在工作台「记忆宫殿」页点「我的笔记」新建）'));

      lines.push('', '## 阶段', '');
      if (info.stages.length) {
        lines.push('| 阶段 | 开始 | 结束 |', '| --- | --- | --- |');
        info.stages.forEach(function (s) {
          lines.push('| ' + oneLine(s.name) + ' | ' + oneLine(s.start) + ' | ' + oneLine(s.end) + ' |');
        });
      } else lines.push('暂无阶段');

      lines.push('', '## 交付物检查表', '');
      if (!info.items.length) lines.push('暂无交付物');
      else {
        lines.push('已完成 ' + info.stats.done + ' / ' + info.stats.total + '（进行中 ' + info.stats.doing + ' · 未开始 ' + info.stats.todo + ' · 超期 ' + info.stats.overdue + '）', '');
        var groupSeen = Object.create(null);
        info.groups.forEach(function (g) {
          var list = info.items.filter(function (it) { return it && it.groupId === g.id; });
          if (!list.length) return;
          groupSeen[g.id] = true;
          lines.push('### ' + oneLine((g.code ? g.code + ' ' : '') + (g.name || '未命名类别')), '');
          list.forEach(function (it) {
            var prog = itemProgress(it, today);
            var line = '- **' + ITEM_LABEL[prog] + '** ' + oneLine(it.name || '未命名交付物');
            if (it.start || it.end) line += '（' + oneLine(it.start) + ' ~ ' + oneLine(it.end) + '）';
            lines.push(line);
            if (it.desc) lines.push('  - ' + oneLine(it.desc));
          });
          lines.push('');
        });
        var orphans = info.items.filter(function (it) { return it && !groupSeen[it.groupId]; });
        if (orphans.length) {
          lines.push('### 其他', '');
          orphans.forEach(function (it) {
            lines.push('- **' + ITEM_LABEL[itemProgress(it, today)] + '** ' + oneLine(it.name || '未命名交付物'));
          });
          lines.push('');
        }
      }

      lines.push('## 项目参考', '');
      var outInfo = outgoing[p.id] || { projects: [], externals: [], standards: [] };
      lines.push('### 参考项目', '');
      if (!outInfo.projects.length) lines.push('暂无');
      outInfo.projects.forEach(function (r) {
        var target = projectById[r.targetId];
        var head = target ? projectLink(target.id) : '已删除项目（' + r.targetId + '）';
        lines.push('- ' + head + RN.detailText(r.part, r.note));
      });
      lines.push('', '### 外部参考', '');
      if (!outInfo.externals.length) lines.push('暂无');
      outInfo.externals.forEach(function (it) {
        var label = (it.item.customer ? it.item.customer + ' / ' : '') + it.item.name;
        lines.push('- ' + wikilink(it.item.fileKey, label) + RN.detailText(it.ref.part, it.ref.note));
      });
      lines.push('', '### 标准件', '');
      if (!outInfo.standards.length) lines.push('暂无');
      outInfo.standards.forEach(function (it) {
        var s = it.item;
        lines.push('- ' + wikilink(s.fileKey, s.category + ' / ' + s.name + (s.alias ? '（' + s.alias + '）' : '')) + RN.detailText('', it.ref.note));
      });
      lines.push('', '### 被以下项目参考', '');
      var ins = incoming[p.id] || [];
      if (!ins.length) lines.push('暂无');
      ins.forEach(function (it) {
        var src = projectById[it.fromId];
        var head = src ? projectLink(src.id) : '已删除项目（' + it.fromId + '）';
        lines.push('- ' + head + RN.detailText(it.ref.part, it.ref.note));
      });

      var relMeetings = meetingsByProject[p.id] || [];
      lines.push('', '## 相关会议', '');
      if (!relMeetings.length) lines.push('暂无');
      relMeetings.forEach(function (row) {
        lines.push('- ' + wikilink(row.key, oneLine(row.m.title) || '未命名会议') + '（' + oneLine(row.m.start) + '）');
      });
      lines.push('', '返回 ' + wikilink('主页', '记忆宫殿主页'));
      push(info.pageRel, lines.join('\n') + '\n', 'project', p.id);

      if (PI) {
        var idxCtx = { frontmatter: frontmatter, wikilink: wikilink, workbenchLink: workbenchLink };
        push(info.indexRel, PI.buildProjectIndexNote(p, info, idxCtx, assetsState), 'index', p.id);
      }
    });

    // 2) 外部参考 / 标准件只读页（只为被项目用到的生成）
    var noteCtx = {
      homeRel: homeRel,
      standardRoot: o.standardPartsPath ? String(o.standardPartsPath) : '',
      frontmatter: frontmatter,
      wikilink: wikilink,
      projectLink: projectLink,
    };
    var externalNotes = [];
    var standardNotes = [];
    if (RN) {
      refIndex.externals.forEach(function (item) {
        push(item.rel, RN.buildExternalNote(item, noteCtx), 'external', '');
        externalNotes.push({ rel: item.rel, key: item.fileKey, name: item.name, customer: item.customer });
      });
      refIndex.standards.forEach(function (item) {
        push(item.rel, RN.buildStandardNote(item, noteCtx), 'standard', '');
        standardNotes.push({ rel: item.rel, key: item.fileKey, category: item.category, name: item.name, alias: item.alias || '' });
      });
    }

    // 3) 每场会议一张只读页
    var meetingNotes = [];
    var meetingCtx = {
      frontmatter: frontmatter,
      wikilink: wikilink,
      autoHint: AUTO_NOTE_HINT,
      projectLink: projectLink,
      meetingStatus: CM && CM.meetingStatus ? CM.meetingStatus : null,
    };
    meetingRows.forEach(function (row) {
      var m = row.m;
      push(row.rel, PP ? PP.buildMeetingNote(m, meetingCtx) : '', 'meeting', '');
      meetingNotes.push({ rel: row.rel, key: row.key, title: oneLine(m.title), projectId: oneLine(m.projectId) });
    });

    // 4) 主页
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
    projects.forEach(function (p) { addGroup(groupNameOf(p)); });
    var todos = todosOf(data);
    var openTodos = todos.filter(function (t) { return !t.done; }).length;
    if (PP) {
      push(homeRel, PP.buildHomeNote({
        frontmatter: frontmatter,
        wikilink: wikilink,
        autoHint: AUTO_NOTE_HINT,
        projects: projects,
        groupOrder: groupOrder,
        groupNameOf: groupNameOf,
        infoById: infoById,
        statusLabel: statusLabel,
        externalNotes: externalNotes,
        standardNotes: standardNotes,
        meetingNotes: meetingNotes,
        meetingRows: meetingRows,
        projectById: projectById,
        projectLink: projectLink,
        openTodos: openTodos,
      }), 'home', '');
      // 5) 待办只读清单
      push(todosRel, PP.buildTodosNote(todos, {
        frontmatter: frontmatter,
        wikilink: wikilink,
        autoHint: AUTO_NOTE_HINT,
      }), 'todos', '');
    }

    var projectNotes = Object.create(null);
    projects.forEach(function (p) {
      projectNotes[p.id] = {
        page: infoById[p.id].pageRel,
        index: infoById[p.id].indexRel,
        key: infoById[p.id].pageKey,
        indexKey: infoById[p.id].indexKey,
      };
    });
    return {
      today: today,
      notes: notes,
      projectNotes: projectNotes,
      externalNotes: externalNotes,
      standardNotes: standardNotes,
      meetingNotes: meetingNotes,
      homeRel: homeRel,
      todosRel: todosRel,
    };
  }

  return {
    GEN_MARK: GEN_MARK,
    AUTO_ROOT: AUTO_ROOT,
    AUTO_NOTE_HINT: AUTO_NOTE_HINT,
    safeName: safeName,
    shortId: shortId,
    statusLabel: statusLabel,
    wikilink: wikilink,
    workbenchLink: workbenchLink,
    mdKey: mdKey,
    legacyExperienceRel: legacyExperienceRel,
    buildNotes: buildNotes,
  };
});
