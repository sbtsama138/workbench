/**
 * 日历 · 工作台账与会议纯逻辑（UMD，Node 可 require，挂 window.WBCalendarModel）
 * ---------------------------------------------------------------
 * 台账不另存副本：buildEvents(data, today) 从项目（交付物 / 标记 / 阶段）、待办、会议派生事件；
 * 源数据改了（改期、取消完成、删除）日历自动跟随。会议存顶层 data.meetings（不进 validateShape）。
 * 会议 = { id, title, type:'video'|'offline', start:'YYYY-MM-DD HH:mm', end, place, attendees, projectId, notes, notesAt, createdAt }。
 * 搜索 / 筛选 / 月历网格均为纯函数；不碰 DOM 与 storage。
 */
(function (root, factory) {
  'use strict';
  var D = root && root.WBLifecycleDates ? root.WBLifecycleDates : null;
  if (!D && typeof module !== 'undefined' && module.exports) D = require('../home/lifecycle-dates.js');
  var REC = root && root.WBLifecycleRecord ? root.WBLifecycleRecord : null;
  if (!REC && typeof module !== 'undefined' && module.exports) REC = require('../home/lifecycle-record.js');
  var api = factory(D, REC);
  if (root) root.WBCalendarModel = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : null, function (D, REC) {
  'use strict';
  var MAX_TITLE = 60;
  var MAX_TEXT = 200;
  var MAX_NOTES = 20000;
  var DT_RE = /^(\d{4}-\d{2}-\d{2}) ([01]\d|2[0-3]):([0-5]\d)$/;

  function pad2(n) { return String(n).padStart(2, '0'); }
  function str(v, max) {
    var s = v === undefined || v === null ? '' : String(v).trim();
    return max && s.length > max ? s.slice(0, max) : s;
  }
  function localDate(value) {
    var d = value instanceof Date ? value : new Date(value);
    if (isNaN(d.getTime())) return '';
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }
  function localDateTime(value) {
    var d = value instanceof Date ? value : new Date(value);
    if (isNaN(d.getTime())) return '';
    return localDate(d) + ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes());
  }
  function nowDateTime() { return localDateTime(new Date()); }
  function isValidDateTime(v) {
    var m = typeof v === 'string' ? v.match(DT_RE) : null;
    return !!(m && D.isValidDate(m[1]));
  }
  function typeLabel(type) { return type === 'video' ? '视频会议' : '线下会议'; }
  function sameMeetings(a, b) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    for (var i = 0; i < a.length; i++) {
      if (JSON.stringify(a[i]) !== JSON.stringify(b[i])) return false;
    }
    return true;
  }

  // ---------------- 会议 ----------------
  /** 规范化会议列表：标题/开始必填，结束不早于开始，类型仅 video/offline；缺 id 补稳定 id */
  function normalizeMeetings(raw) {
    var seen = {};
    var out = [];
    (Array.isArray(raw) ? raw : []).forEach(function (m, i) {
      if (!m || typeof m !== 'object') return;
      var title = str(m.title, MAX_TITLE);
      if (!title || !isValidDateTime(m.start)) return;
      var id = str(m.id, 60) || 'mt_' + (i + 1);
      if (seen[id]) id = id + '_' + (i + 1);
      seen[id] = true;
      var start = str(m.start, 16);
      var end = isValidDateTime(m.end) && m.end >= start ? str(m.end, 16) : start;
      var notes = m.notes === undefined || m.notes === null ? '' : String(m.notes).slice(0, MAX_NOTES);
      var notesAt = notes.trim() && REC.isValidStamp(m.notesAt) ? m.notesAt : '';
      out.push({
        id: id,
        title: title,
        type: m.type === 'video' ? 'video' : 'offline',
        start: start,
        end: end,
        place: str(m.place, MAX_TEXT),
        attendees: str(m.attendees, MAX_TEXT),
        projectId: str(m.projectId, 60),
        notes: notes,
        notesAt: notesAt,
        createdAt: REC.isValidStamp(m.createdAt) ? m.createdAt : '',
      });
    });
    return out;
  }
  /** 会议状态：有纪要 → 已写纪要；已过结束时间 → 待写纪要；进行中 / 未开始 */
  function meetingStatus(m, nowDt) {
    if (!m) return { code: '', label: '' };
    if (String(m.notes || '').trim()) return { code: 'noted', label: '已写纪要' };
    var now = isValidDateTime(nowDt) ? nowDt : nowDateTime();
    if (now > m.end) return { code: 'pending-notes', label: '待写纪要' };
    if (now >= m.start) return { code: 'ongoing', label: '进行中' };
    return { code: 'upcoming', label: '未开始' };
  }
  /** 单条会议导出 Markdown（纯函数；导出与复制共用） */
  function meetingMarkdown(m, projectName) {
    if (!m) return '';
    var st = meetingStatus(m, '');
    var lines = [
      '# ' + (m.title || '未命名会议'),
      '',
      '- 类型：' + typeLabel(m.type),
      '- 时间：' + m.start + (m.end && m.end !== m.start ? ' ~ ' + m.end : ''),
      '- 地点/链接：' + (m.place || '—'),
      '- 参会人：' + (m.attendees || '—'),
      '- 关联项目：' + (projectName || '未关联项目'),
      '- 纪要状态：' + st.label,
      '',
      '## 会议纪要',
      '',
      String(m.notes || '').trim() || '（未填写）',
      '',
    ];
    return lines.join('\n');
  }
  function safeFileName(name) {
    var s = String(name || '会议').trim() || '会议';
    s = s.replace(/[\\/:*?"<>|\r\n\t]/g, '_').replace(/[. ]+$/g, '');
    return s.slice(0, 80) || '会议';
  }
  function exportFileName(m) {
    return String((m && m.start) || '').slice(0, 10) + '_' + safeFileName(m && m.title) + '.md';
  }

  // ---------------- 台账事件 ----------------
  function makeEvent(e) {
    var search = [e.title, e.phase, e.detail, e.projectName, e.statusText, e.search].filter(Boolean).join(' ').toLowerCase();
    return {
      id: e.id, kind: e.kind, kindLabel: e.kindLabel, phase: e.phase || '',
      date: e.date, time: e.time || '', title: e.title || '', detail: e.detail || '',
      statusText: e.statusText || '', tone: e.tone || 'info', stateKey: e.stateKey || '',
      projectId: e.projectId || '', projectName: e.projectName || '', meetingId: e.meetingId || '',
      searchText: search,
    };
  }
  function completionMeta(info) {
    if (info.state === 'done') {
      if (info.onTime === false) return { text: info.label, tone: 'late', key: 'late' };
      if (info.onTime === true) return { text: info.label, tone: 'ok', key: 'ontime' };
      return { text: info.label, tone: 'info', key: '' };
    }
    if (info.state === 'overdue') return { text: info.label, tone: 'overdue', key: 'overdue' };
    return { text: info.label, tone: 'info', key: '' };
  }
  function buildEvents(data, today) {
    var events = [];
    var t = D.isValidDate(today) ? today : D.todayStr();
    var projects = data && Array.isArray(data.projects) ? data.projects : [];
    projects.forEach(function (p) {
      if (!p || typeof p !== 'object') return;
      var pname = str(p.name, 60) || '未命名项目';
      var lc = p.lifecycle && typeof p.lifecycle === 'object' ? p.lifecycle : {};
      var stages = Array.isArray(lc.stages) ? lc.stages : [];
      var items = Array.isArray(lc.items) ? lc.items : [];
      var pins = Array.isArray(lc.pins) ? lc.pins : [];
      stages.forEach(function (s, i) {
        if (!s || !D.isValidDate(s.start) || !D.isValidDate(s.end)) return;
        var status = t > s.end ? '已结束' : t >= s.start ? '进行中' : '未开始';
        events.push(makeEvent({
          id: 'stage-start:' + p.id + ':' + (s.id || i), kind: 'stage', kindLabel: '阶段', phase: '阶段开始',
          date: s.start, title: s.name || '阶段', detail: s.start + ' ~ ' + s.end, statusText: status,
          tone: 'info', projectId: p.id, projectName: pname,
        }));
        events.push(makeEvent({
          id: 'stage-end:' + p.id + ':' + (s.id || i), kind: 'stage', kindLabel: '阶段', phase: '阶段结束',
          date: s.end, title: s.name || '阶段', detail: s.start + ' ~ ' + s.end, statusText: status,
          tone: 'info', projectId: p.id, projectName: pname,
        }));
      });
      items.forEach(function (it, i) {
        if (!it || !D.isValidDate(it.end)) return;
        var iid = it.id || i;
        var name = str(it.name, 60) || '未命名交付物';
        var info = REC.completionOf(it.end, it.status === 'done', it.doneAt, t);
        var meta = completionMeta(info);
        events.push(makeEvent({
          id: 'item-plan:' + p.id + ':' + iid, kind: 'item', kindLabel: '交付物', phase: '计划完成',
          date: it.end, title: name, detail: str(it.desc, 400), statusText: meta.text, tone: meta.tone, stateKey: meta.key,
          projectId: p.id, projectName: pname,
        }));
        if (it.status === 'done' && REC.isValidStamp(it.doneAt)) {
          var parts = REC.localParts(it.doneAt);
          if (parts) {
            events.push(makeEvent({
              id: 'item-done:' + p.id + ':' + iid, kind: 'item', kindLabel: '交付物', phase: '实际完成',
              date: parts.date, time: parts.time, title: name, detail: '计划 ' + it.end + ' 完成', statusText: meta.text,
              tone: meta.tone, stateKey: meta.key, projectId: p.id, projectName: pname,
            }));
          }
        }
      });
      pins.forEach(function (p2, i) {
        if (!p2 || !D.isValidDate(p2.date)) return;
        var pname2 = str(p2.name, 40) || '未命名标记';
        var pinfo = REC.completionOf(p2.date, p2.done === true, p2.doneAt, t);
        var pmeta = completionMeta(pinfo);
        events.push(makeEvent({
          id: 'pin-plan:' + p.id + ':' + p2.date, kind: 'pin', kindLabel: '标记', phase: '计划日期',
          date: p2.date, title: pname2, statusText: pmeta.text, tone: pmeta.tone, stateKey: pmeta.key,
          projectId: p.id, projectName: pname,
        }));
        if (p2.done === true && REC.isValidStamp(p2.doneAt)) {
          var pparts = REC.localParts(p2.doneAt);
          if (pparts) {
            events.push(makeEvent({
              id: 'pin-done:' + p.id + ':' + p2.date, kind: 'pin', kindLabel: '标记', phase: '实际完成',
              date: pparts.date, time: pparts.time, title: pname2, detail: '计划 ' + p2.date + ' 完成', statusText: pmeta.text,
              tone: pmeta.tone, stateKey: pmeta.key, projectId: p.id, projectName: pname,
            }));
          }
        }
      });
    });
    // 待办（全局）：创建与完成；删掉的待办不保留历史
    var todos = Array.isArray(data && data.todos) ? data.todos : [];
    todos.forEach(function (td, i) {
      if (!td || !str(td.text)) return;
      var tid = td.id || i;
      if (REC.isValidStamp(td.createdAt)) {
        var cparts = REC.localParts(td.createdAt);
        if (cparts) {
          events.push(makeEvent({
            id: 'todo-create:' + tid, kind: 'todo', kindLabel: '待办', phase: '创建待办',
            date: cparts.date, time: cparts.time, title: str(td.text, 200), statusText: td.done === true ? '已完成' : '待办中',
            tone: 'info', projectName: '全局',
          }));
        }
      }
      if (td.done === true && REC.isValidStamp(td.doneAt)) {
        var dparts = REC.localParts(td.doneAt);
        if (dparts) {
          events.push(makeEvent({
            id: 'todo-done:' + tid, kind: 'todo', kindLabel: '待办', phase: '完成待办',
            date: dparts.date, time: dparts.time, title: str(td.text, 200), detail: '已完成',
            statusText: '已完成', tone: 'ok', projectId: '', projectName: '全局',
          }));
        }
      }
    });
    // 会议
    var projNames = {};
    projects.forEach(function (p) { if (p && p.id) projNames[p.id] = str(p.name, 60) || '未命名项目'; });
    var meetings = normalizeMeetings(data && data.meetings);
    meetings.forEach(function (m) {
      var st = meetingStatus(m, nowDateTime());
      var pname3 = m.projectId && projNames[m.projectId] ? projNames[m.projectId] : '';
      events.push(makeEvent({
        id: 'meeting:' + m.id, kind: 'meeting', kindLabel: '会议', phase: typeLabel(m.type),
        date: m.start.slice(0, 10), time: m.start.slice(11, 16), title: m.title,
        detail: m.start + ' ~ ' + m.end + (m.place ? ' · ' + m.place : ''),
        statusText: st.label, tone: st.code === 'pending-notes' ? 'late' : st.code === 'noted' ? 'ok' : st.code === 'ongoing' ? 'warn' : 'info',
        stateKey: st.code === 'pending-notes' ? 'notes' : '', projectId: m.projectId, projectName: pname3, meetingId: m.id,
        search: [m.place, m.attendees, m.notes].join(' '),
      }));
    });
    events.sort(function (a, b) {
      var ka = a.date + ' ' + (a.time || '00:00');
      var kb = b.date + ' ' + (b.time || '00:00');
      if (ka !== kb) return ka < kb ? 1 : -1;
      if (a.kind !== b.kind) return a.kind < b.kind ? -1 : 1;
      return 0;
    });
    return events;
  }
  /** 筛选：q 关键字（名称/描述/纪要/参会人等）；kind 类型；projectId（'__global' 全局）；state */
  function filterEvents(events, opts) {
    var o = opts || {};
    var q = str(o.q, 200).toLowerCase();
    var kind = o.kind || '';
    var projectId = o.projectId || '';
    var state = o.state || '';
    var words = q ? q.split(/\s+/).filter(Boolean) : [];
    return (Array.isArray(events) ? events : []).filter(function (e) {
      if (kind && e.kind !== kind) return false;
      if (projectId === '__global' && e.projectId) return false;
      if (projectId && projectId !== '__global' && e.projectId !== projectId) return false;
      if (state && e.stateKey !== state) return false;
      if (words.length) {
        var hay = e.searchText || '';
        for (var i = 0; i < words.length; i++) if (hay.indexOf(words[i]) === -1) return false;
      }
      return true;
    });
  }
  /** 月历网格（周一起始）：返回按周分组的 [{date, day, inMonth, isToday, events}] */
  function monthGrid(year, month, events, today) {
    var y = Number(year) || new Date().getFullYear();
    var m = Math.min(12, Math.max(1, Number(month) || 1));
    var first = new Date(y, m - 1, 1);
    var last = new Date(y, m, 0);
    var offset = (first.getDay() + 6) % 7;
    var start = new Date(y, m - 1, 1 - offset);
    var total = Math.ceil((offset + last.getDate()) / 7) * 7;
    var byDate = {};
    (Array.isArray(events) ? events : []).forEach(function (e) {
      if (!e || !e.date) return;
      (byDate[e.date] = byDate[e.date] || []).push(e);
    });
    var weeks = [];
    for (var i = 0; i < total; i++) {
      var d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
      var key = localDate(d);
      var cell = {
        date: key, day: d.getDate(), inMonth: d.getMonth() === m - 1, isToday: key === today,
        events: byDate[key] || [],
      };
      if (i % 7 === 0) weeks.push([]);
      weeks[weeks.length - 1].push(cell);
    }
    return weeks;
  }

  return {
    MAX_TITLE: MAX_TITLE, MAX_TEXT: MAX_TEXT, MAX_NOTES: MAX_NOTES,
    localDate: localDate, localDateTime: localDateTime, nowDateTime: nowDateTime, isValidDateTime: isValidDateTime,
    typeLabel: typeLabel, sameMeetings: sameMeetings,
    normalizeMeetings: normalizeMeetings, meetingStatus: meetingStatus,
    meetingMarkdown: meetingMarkdown, safeFileName: safeFileName, exportFileName: exportFileName,
    buildEvents: buildEvents, filterEvents: filterEvents, monthGrid: monthGrid,
  };
});
