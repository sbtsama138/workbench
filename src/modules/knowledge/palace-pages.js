/**
 * 记忆宫殿 · 主页 / 待办 / 会议只读页（纯函数，Node 可 require）
 * ---------------------------------------------------------------
 * 由 palace-notes.js 调用；只负责生成 Markdown 文本，不读写磁盘。
 */
(function (root, factory) {
  'use strict';
  var api = factory();
  if (root) root.WBKnowledgePalacePages = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : null, function () {
  'use strict';

  function oneLine(v) {
    return String(v === undefined || v === null ? '' : v).replace(/[\r\n]+/g, ' ').trim();
  }

  function buildMeetingNote(m, ctx) {
    var pid = oneLine(m.projectId);
    var projLink = pid && ctx.projectLink ? ctx.projectLink(pid) : '';
    var status = ctx.meetingStatus ? ctx.meetingStatus(m, '') : { label: '' };
    var lines = [
      ctx.frontmatter({ 类型: '会议', 会议: oneLine(m.title), 会议ID: m.id }),
      '# ' + (oneLine(m.title) || '未命名会议'),
      '',
      ctx.autoHint,
      '',
      '返回 ' + ctx.wikilink('主页', '记忆宫殿主页'),
      '',
      '- 类型：' + (m.type === 'video' ? '视频会议' : '线下会议'),
      '- 时间：' + oneLine(m.start) + (m.end && m.end !== m.start ? ' ~ ' + oneLine(m.end) : ''),
      '- 地点/链接：' + (oneLine(m.place) || '—'),
      '- 参会人：' + (oneLine(m.attendees) || '—'),
      '- 关联项目：' + (pid ? (projLink || '已删除项目') : '未关联项目'),
      '- 纪要状态：' + status.label,
      '',
      '## 会议纪要',
      '',
      String(m.notes || '').trim() || '（未填写）',
      '',
    ];
    return lines.join('\n') + '\n';
  }

  function buildHomeNote(o) {
    var home = [
      o.frontmatter({ 类型: '记忆宫殿主页' }),
      '# 工作台记忆宫殿',
      '',
      o.autoHint,
      '',
      '- 项目：' + o.projects.length + ' 个 · 主机厂：' + o.groupOrder.length + ' 家',
      '- 待办：' + o.openTodos + ' 项未完成 → ' + o.wikilink('待办', '待办清单'),
      '- 外部参考：' + o.externalNotes.length + ' 个 · 已用到的标准件：' + o.standardNotes.length + ' 个 · 会议：' + o.meetingNotes.length + ' 场',
      '',
      '## 主机厂',
      '',
    ];
    o.groupOrder.forEach(function (gname) {
      home.push('### ' + gname, '');
      var list = o.projects.filter(function (p) { return o.groupNameOf(p) === gname; });
      if (!list.length) home.push('暂无项目', '');
      else {
        list.forEach(function (p) {
          var info = o.infoById[p.id];
          var pName = oneLine(p.name) || '未命名项目';
          var stage = info.summary.currentName ? ' · ' + info.summary.currentName + '（' + (info.summary.currentIndex + 1) + '/' + info.summary.stageCount + '）' : '';
          home.push('- ' + o.wikilink(info.pageKey, pName) + ' — ' + o.statusLabel(info.status) + stage);
        });
        home.push('');
      }
    });
    home.push('## 外部参考', '');
    if (!o.externalNotes.length) home.push('暂无外部参考');
    o.externalNotes.forEach(function (e) {
      home.push('- ' + o.wikilink(e.key, (e.customer ? e.customer + ' / ' : '') + e.name));
    });
    home.push('', '## 标准件', '');
    if (!o.standardNotes.length) home.push('暂无已用到的标准件');
    o.standardNotes.forEach(function (s) {
      home.push('- ' + o.wikilink(s.key, s.category + ' / ' + s.name + (s.alias ? '（' + s.alias + '）' : '')));
    });
    home.push('', '## 会议', '');
    if (!o.meetingNotes.length) home.push('暂无会议');
    o.meetingNotes.forEach(function (mt) {
      var row = o.meetingRows.filter(function (r) { return r.key === mt.key; })[0];
      var when = row ? oneLine(row.m.start) : '';
      var pl = mt.projectId && o.projectById[mt.projectId] ? ' · ' + o.projectLink(mt.projectId) : '';
      home.push('- ' + o.wikilink(mt.key, mt.title || '未命名会议') + (when ? ' — ' + when : '') + pl);
    });
    home.push('');
    return home.join('\n') + '\n';
  }

  function buildTodosNote(todos, ctx) {
    var lines = [ctx.frontmatter({ 类型: '待办清单' }), '# 待办清单', '', ctx.autoHint, '', '返回 ' + ctx.wikilink('主页', '记忆宫殿主页'), ''];
    var openList = todos.filter(function (t) { return !t.done; });
    var doneList = todos.filter(function (t) { return t.done; });
    lines.push('## 未完成（' + openList.length + '）', '');
    if (!openList.length) lines.push('暂无未完成待办');
    openList.forEach(function (t) { lines.push('- [ ] ' + t.text); });
    lines.push('', '## 已完成（' + doneList.length + '）', '');
    if (!doneList.length) lines.push('暂无已完成待办');
    doneList.forEach(function (t) { lines.push('- [x] ' + t.text); });
    lines.push('');
    return lines.join('\n') + '\n';
  }

  return {
    buildMeetingNote: buildMeetingNote,
    buildHomeNote: buildHomeNote,
    buildTodosNote: buildTodosNote,
  };
});
