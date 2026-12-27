/**
 * 日历模块（id: calendar，title: 日历，order: 22）
 * ---------------------------------------------------------------
 * 工作台账 = 从项目交付物/标记/阶段、全局待办、会议派生的事件（不另存副本，随源数据同步）。
 * 视图：月历（选中某天在右侧看当天记录）+ 台账列表；支持关键字、类型、项目、状态筛选。
 * 会议：手动新增 / 编辑 / 删除 / 导出 Markdown（单条或按当前筛选批量）/ 复制纪要；弹窗在 meeting-dialog.js。
 * 写盘只走 storage.update()；切项目走 activeProjectId + kernel.open('home')。
 */
(function () {
  'use strict';
  var esc = window.WBOverlay.esc;
  var WB = window.Workbench;
  var bus = WB.bus;
  var storage = WB.storage;
  var O = window.WBOverlay;
  var M = window.WBCalendarModel;
  var REC = window.WBLifecycleRecord;
  var DLG = window.WBCalendarMeetingDialog;

  var KINDS = [
    ['', '全部'], ['item', '交付物'], ['pin', '标记'], ['todo', '待办'], ['meeting', '会议'], ['stage', '阶段'],
  ];
  var STATES = [
    ['', '全部状态'], ['ontime', '按时完成'], ['late', '超期完成'], ['overdue', '已超期'], ['notes', '待写纪要'],
  ];
  var WEEK = ['日', '一', '二', '三', '四', '五', '六'];

  var ctx = null;
  var root = null;
  var shell = null;
  var state = {
    view: 'month', y: 0, m: 0, selected: '', q: '', kind: '', projectId: '', state: '',
  };
  var handlers = null;

  function data() { return storage.get() || {}; }
  function model() { return data(); }
  function projects() {
    var list = model().projects;
    return (Array.isArray(list) ? list : []).filter(function (p) { return p && p.id; }).map(function (p) {
      return { id: p.id, name: p.name || '未命名项目' };
    });
  }
  function projectName(id) {
    if (!id) return '';
    var hit = projects().filter(function (p) { return p.id === id; })[0];
    return hit ? hit.name : '';
  }
  function meetings() { return M.normalizeMeetings(model().meetings); }
  function todayStr() { return window.WBLifecycleDates ? window.WBLifecycleDates.todayStr() : M.localDate(new Date()); }
  function filtered() {
    var ev = M.buildEvents(model(), todayStr());
    return M.filterEvents(ev, { q: state.q, kind: state.kind, projectId: state.projectId, state: state.state });
  }

  // ---------------- 外壳与筛选条 ----------------
  function buildShell() {
    root.innerHTML =
      '<div class="cal-page">' +
        '<div class="cal-head">' +
          '<div class="cal-title-row"><h2 class="cal-title">工作台账</h2>' +
            '<button class="btn btn-primary btn-sm" type="button" data-act="add-meeting">+ 添加会议</button>' +
            '<button class="btn btn-sm cal-export-btn" type="button" data-act="export-meetings" data-cal-export hidden>导出筛选会议</button>' +
          '</div>' +
          '<div class="cal-toolbar">' +
            '<div class="cal-nav">' +
              '<button class="cal-icon-btn" type="button" data-act="prev-month" title="上个月" aria-label="上个月">‹</button>' +
              '<strong class="cal-month-label" data-cal-month></strong>' +
              '<button class="cal-icon-btn" type="button" data-act="next-month" title="下个月" aria-label="下个月">›</button>' +
              '<button class="cal-today-btn" type="button" data-act="today">今天</button>' +
            '</div>' +
            '<div class="cal-views">' +
              '<button class="cal-view-btn" type="button" data-act="view-month" data-view="month">月历</button>' +
              '<button class="cal-view-btn" type="button" data-act="view-list" data-view="list">台账列表</button>' +
            '</div>' +
          '</div>' +
          '<div class="cal-filters">' +
            '<input class="cal-search" type="search" maxlength="100" placeholder="搜索：名称 / 待办 / 会议标题 / 纪要正文 / 参会人" aria-label="搜索台账">' +
            '<div class="cal-chips" data-cal-chips></div>' +
            '<select class="cal-select" data-cal-project aria-label="按项目筛选"></select>' +
            '<select class="cal-select" data-cal-state aria-label="按状态筛选"></select>' +
          '</div>' +
        '</div>' +
        '<div class="cal-body" data-cal-body></div>' +
      '</div>';
    shell = {
      monthLabel: root.querySelector('[data-cal-month]'),
      search: root.querySelector('.cal-search'),
      chips: root.querySelector('[data-cal-chips]'),
      project: root.querySelector('[data-cal-project]'),
      state: root.querySelector('[data-cal-state]'),
      body: root.querySelector('[data-cal-body]'),
      exportBtn: root.querySelector('[data-cal-export]'),
    };
    shell.chips.innerHTML = KINDS.map(function (k) {
      return '<button class="cal-chip" type="button" data-act="kind" data-kind="' + esc(k[0]) + '">' + esc(k[1]) + '</button>';
    }).join('');
    shell.state.innerHTML = STATES.map(function (s) {
      return '<option value="' + esc(s[0]) + '">' + esc(s[1]) + '</option>';
    }).join('');
  }
  function renderChrome() {
    if (!shell) return;
    shell.monthLabel.textContent = state.y + ' 年 ' + state.m + ' 月';
    Array.prototype.forEach.call(root.querySelectorAll('.cal-view-btn'), function (b) {
      b.classList.toggle('is-active', b.getAttribute('data-view') === state.view);
    });
    Array.prototype.forEach.call(root.querySelectorAll('.cal-chip'), function (b) {
      b.classList.toggle('is-active', (b.getAttribute('data-kind') || '') === state.kind);
    });
    var projHtml = '<option value="">全部项目</option><option value="__global">全局（待办等）</option>' +
      projects().map(function (p) { return '<option value="' + esc(p.id) + '">' + esc(p.name) + '</option>'; }).join('');
    if (shell.project.getAttribute('data-sig') !== projHtml) {
      shell.project.innerHTML = projHtml;
      shell.project.setAttribute('data-sig', projHtml);
    }
    shell.project.value = state.projectId;
    if (shell.project.value !== state.projectId) {
      state.projectId = '';
      shell.project.value = '';
    }
    shell.state.value = state.state;
    if (shell.search.value !== state.q) shell.search.value = state.q;
  }

  // ---------------- 渲染 ----------------
  function dayEventsOf(list, date) {
    return list.filter(function (e) { return e.date === date; }).sort(function (a, b) {
      var ta = a.time || '99:99', tb = b.time || '99:99';
      return ta < tb ? -1 : ta > tb ? 1 : 0;
    });
  }
  function chipHtml(e) {
    var act = e.kind === 'meeting' && e.meetingId ? 'open-meeting' : e.projectId ? 'open-project' : '';
    var label = (e.time ? e.time + ' ' : '') + e.title;
    return '<button class="cal-chip-ev is-' + esc(e.kind) + (e.tone === 'late' || e.tone === 'overdue' ? ' is-late' : e.tone === 'ok' ? ' is-ok' : '') + '" type="button"' +
      (act ? ' data-act="' + act + '"' : ' disabled') +
      (e.meetingId ? ' data-meeting-id="' + esc(e.meetingId) + '"' : '') +
      (e.projectId ? ' data-project="' + esc(e.projectId) + '"' : '') +
      ' title="' + esc(e.phase + ' · ' + e.title + (e.statusText ? ' · ' + e.statusText : '')) + '">' + esc(label) + '</button>';
  }
  function rowHtml(e, showDate) {
    var act = e.kind === 'meeting' && e.meetingId ? 'open-meeting' : e.projectId ? 'open-project' : '';
    var attrs = act ? ' data-act="' + act + '"' : '';
    if (e.meetingId) attrs += ' data-meeting-id="' + esc(e.meetingId) + '"';
    if (e.projectId) attrs += ' data-project="' + esc(e.projectId) + '"';
    var meta = [e.time, e.projectName].filter(Boolean).join(' · ');
    return '<div class="cal-row is-' + esc(e.kind) + (act ? ' is-clickable' : '') + '"' + attrs + '>' +
      (showDate ? '<span class="cal-row-date">' + esc(e.date.slice(5)) + '</span>' : '<span class="cal-row-time">' + esc(e.time || '全天') + '</span>') +
      '<span class="cal-pill is-' + esc(e.kind) + '">' + esc(e.phase || e.kindLabel) + '</span>' +
      '<span class="cal-row-title" title="' + esc(e.title) + '">' + esc(e.title) + '</span>' +
      (e.statusText ? '<span class="cal-row-status tone-' + esc(e.tone) + '">' + esc(e.statusText) + '</span>' : '') +
      '<span class="cal-row-meta">' + esc(meta) + '</span>' +
      '</div>';
  }
  function renderMonth(list) {
    var weeks = M.monthGrid(state.y, state.m, list, todayStr());
    var head = '<div class="cal-week-head">' + ['一', '二', '三', '四', '五', '六', '日'].map(function (w) {
      return '<div class="cal-week-cell">周' + w + '</div>';
    }).join('') + '</div>';
    var grid = weeks.map(function (week) {
      return '<div class="cal-week">' + week.map(function (cell) {
        var evs = dayEventsOf(cell.events, cell.date);
        var shown = evs.slice(0, 3);
        var more = evs.length - shown.length;
        var cls = 'cal-cell' + (cell.inMonth ? '' : ' is-out') + (cell.isToday ? ' is-today' : '') + (cell.date === state.selected ? ' is-sel' : '');
        return '<div class="' + cls + '" data-day="' + esc(cell.date) + '" title="' + esc(cell.date + ' · ' + evs.length + ' 条记录') + '">' +
          '<div class="cal-cell-top"><span class="cal-daynum">' + cell.day + '</span>' + (cell.isToday ? '<span class="cal-today-tag">今天</span>' : '') + '</div>' +
          '<div class="cal-cell-evs">' + shown.map(chipHtml).join('') +
            (more > 0 ? '<span class="cal-more">+' + more + ' 条</span>' : '') + '</div>' +
          '</div>';
      }).join('') + '</div>';
    }).join('');
    var dayEvs = dayEventsOf(list, state.selected);
    var d = new Date(state.selected + 'T00:00:00');
    var wk = isNaN(d.getTime()) ? '' : ' 周' + WEEK[d.getDay()];
    var panel = '<aside class="cal-day-panel">' +
      '<div class="cal-day-head"><strong>' + esc(state.selected || '—') + esc(wk) + '</strong><span class="cal-day-count">' + dayEvs.length + ' 条记录</span></div>' +
      '<div class="cal-day-list">' +
        (dayEvs.length ? dayEvs.map(function (e) { return rowHtml(e, false); }).join('') : '<div class="cal-empty-small">这一天没有台账记录</div>') +
      '</div></aside>';
    shell.body.innerHTML = '<div class="cal-month-wrap"><div class="cal-grid-wrap">' + head + '<div class="cal-grid">' + grid + '</div></div>' + panel + '</div>';
  }
  function renderList(list) {
    if (!list.length) {
      shell.body.innerHTML = '<div class="cal-empty">没有符合条件的台账记录。调整搜索关键字或筛选条件试试。</div>';
      return;
    }
    var groups = [];
    var idx = {};
    list.forEach(function (e) {
      if (!idx[e.date]) { idx[e.date] = { date: e.date, items: [] }; groups.push(idx[e.date]); }
      idx[e.date].items.push(e);
    });
    var html = groups.map(function (g) {
      var d = new Date(g.date + 'T00:00:00');
      var wk = isNaN(d.getTime()) ? '' : ' 周' + WEEK[d.getDay()];
      return '<section class="cal-group"><header class="cal-group-head"><strong>' + esc(g.date) + esc(wk) + '</strong><span>' + g.items.length + ' 条</span></header>' +
        '<div class="cal-group-list">' + g.items.map(function (e) { return rowHtml(e, false); }).join('') + '</div></section>';
    }).join('');
    shell.body.innerHTML = '<div class="cal-list">' + html + '</div>';
  }
  function renderBody() {
    if (!shell) return;
    var list = filtered();
    var mSet = {};
    list.forEach(function (e) { if (e.meetingId) mSet[e.meetingId] = true; });
    var mCount = Object.keys(mSet).length;
    if (shell.exportBtn) {
      shell.exportBtn.hidden = mCount === 0;
      shell.exportBtn.textContent = '导出筛选会议（' + mCount + '）';
    }
    if (state.view === 'list') renderList(list);
    else renderMonth(list);
  }
  function render() {
    if (!shell) return;
    renderChrome();
    renderBody();
  }

  // ---------------- 会议写盘 ----------------
  function mutateMeetings(fn, source) {
    return storage.update(function (draft) {
      draft.meetings = M.normalizeMeetings(draft.meetings);
      fn(draft);
      draft.meetings = M.normalizeMeetings(draft.meetings);
    }, { source: source }).then(function (res) {
      if (res && !res.ok) O.ui.message({ title: '保存失败', text: res.error || '未知错误' });
      return res;
    });
  }
  function saveMeeting(m) {
    var isNew = !m.id;
    var id = m.id || storage.uid('mt');
    var value = Object.assign({}, m, {
      id: id,
      createdAt: m.createdAt || (REC ? REC.nowIso() : new Date().toISOString()),
    });
    return mutateMeetings(function (draft) {
      var list = Array.isArray(draft.meetings) ? draft.meetings : [];
      var hit = list.filter(function (x) { return x && x.id === id; })[0];
      if (hit) Object.assign(hit, value);
      else list.push(value);
      draft.meetings = list;
    }, isNew ? 'calendar:meeting-add' : 'calendar:meeting-edit');
  }
  function deleteMeeting(id) {
    mutateMeetings(function (draft) {
      draft.meetings = (Array.isArray(draft.meetings) ? draft.meetings : []).filter(function (x) { return x && x.id !== id; });
    }, 'calendar:meeting-delete');
  }
  function attendeeHistory(excludeId) {
    var P = window.WBCalendarAttendeeParse;
    var seen = {};
    var out = [];
    meetings().forEach(function (m) {
      if (!m || (excludeId && m.id === excludeId)) return;
      var names = P ? P.splitNames(m.attendees) : [];
      names.forEach(function (n) {
        var k = String(n).toLowerCase().replace(/\s+/g, '');
        if (!k || seen[k]) return;
        seen[k] = true;
        out.push(n);
      });
    });
    return out;
  }
  function openMeeting(meeting, presetDate, extra) {
    if (!DLG) return;
    var opts = {
      meeting: meeting,
      projects: projects(),
      defaultDate: presetDate || state.selected,
      projectName: meeting && meeting.projectId ? projectName(meeting.projectId) : '',
      attendeeHistory: attendeeHistory(meeting && meeting.id),
      onSave: function (value) { saveMeeting(value); },
      onDelete: function (id) { deleteMeeting(id); },
    };
    if (extra && typeof extra === 'object') {
      if (extra.defaultStart) opts.defaultStart = extra.defaultStart;
      if (extra.defaultType) opts.defaultType = extra.defaultType;
      if (extra.defaultPlace) opts.defaultPlace = extra.defaultPlace;
    }
    DLG.open(opts);
  }
  // 会议监测提示点「记录会议」→ 打开添加会议弹窗，预填检测到的开始时间 / 类型 / 平台名
  window.addEventListener('wb-meeting-watch:record', function (e) {
    var d = e && e.detail ? e.detail : {};
    var ms = Number(d.startTs);
    var dt = isFinite(ms) && ms > 0 ? M.localDateTime(new Date(ms)) : '';
    var label = d.label || (d.platform === 'tencent' ? '腾讯会议' : d.platform === 'feishu' ? '飞书会议' : '');
    openMeeting(null, dt ? dt.slice(0, 10) : state.selected, { defaultStart: dt, defaultType: 'video', defaultPlace: label });
  });
  function exportFilteredMeetings() {
    var api = window.wbCalendar;
    if (!api || typeof api.exportMeetings !== 'function') {
      O.ui.message({ title: '无法导出', text: '当前环境不支持导出文件。' });
      return;
    }
    var seen = {};
    var all = meetings();
    var files = [];
    filtered().forEach(function (e) {
      if (e.kind !== 'meeting' || !e.meetingId || seen[e.meetingId]) return;
      seen[e.meetingId] = true;
      var m = all.filter(function (x) { return x.id === e.meetingId; })[0];
      if (!m) return;
      files.push({ fileName: M.exportFileName(m), text: M.meetingMarkdown(m, projectName(m.projectId)) });
    });
    if (!files.length) {
      O.ui.message({ title: '没有可导出的会议', text: '当前筛选结果里没有会议记录。' });
      return;
    }
    Promise.resolve(api.exportMeetings({ files: files })).then(function (res) {
      if (!res) return;
      if (res.ok && res.canceled) return;
      if (res.ok) O.ui.message({ title: '导出完成', text: '已导出 ' + res.count + ' 条会议纪要到：\n' + res.dir });
      else O.ui.message({ title: '导出失败', text: res.error || '未知错误' });
    }, function (e) {
      O.ui.message({ title: '导出失败', text: (e && e.message) || '未知错误' });
    });
  }
  function openProject(id) {
    if (!id) return;
    if (WB.kernel && typeof WB.kernel.open === 'function') {
      // 先切 activeProjectId（写盘成功后切回首页，首页按新项目重绘）
      storage.update(function (draft) {
        if ((draft.projects || []).some(function (p) { return p && p.id === id; })) draft.activeProjectId = id;
      }, { source: 'calendar:open-project' }).then(function (res) {
        if (res && res.ok) WB.kernel.open('home');
      });
    }
  }

  // ---------------- 事件 ----------------
  function shiftMonth(delta) {
    var d = new Date(state.y, state.m - 1 + delta, 1);
    state.y = d.getFullYear();
    state.m = d.getMonth() + 1;
    var today = todayStr();
    if (today.slice(0, 7) === state.y + '-' + String(state.m).padStart(2, '0')) state.selected = today;
    else state.selected = state.y + '-' + String(state.m).padStart(2, '0') + '-01';
  }
  function onClick(e) {
    var t = e.target;
    if (!t || !t.closest) return;
    var actEl = t.closest('[data-act]');
    if (actEl && root.contains(actEl)) {
      var act = actEl.getAttribute('data-act');
      if (act === 'prev-month' || act === 'next-month') {
        shiftMonth(act === 'prev-month' ? -1 : 1);
        render();
      } else if (act === 'today') {
        var td = todayStr();
        state.y = Number(td.slice(0, 4));
        state.m = Number(td.slice(5, 7));
        state.selected = td;
        render();
      } else if (act === 'view-month' || act === 'view-list') {
        state.view = act === 'view-month' ? 'month' : 'list';
        render();
      } else if (act === 'kind') {
        state.kind = actEl.getAttribute('data-kind') || '';
        render();
      } else if (act === 'add-meeting') {
        openMeeting(null, state.selected);
      } else if (act === 'export-meetings') {
        exportFilteredMeetings();
      } else if (act === 'open-meeting') {
        var mid = actEl.getAttribute('data-meeting-id') || '';
        var m = meetings().filter(function (x) { return x.id === mid; })[0];
        if (m) openMeeting(m, m.start.slice(0, 10));
      } else if (act === 'open-project') {
        openProject(actEl.getAttribute('data-project') || '');
      }
      return;
    }
    var cell = t.closest('[data-day]');
    if (cell && root.contains(cell)) {
      state.selected = cell.getAttribute('data-day') || state.selected;
      renderBody();
    }
  }
  function onInput(e) {
    var t = e.target;
    if (t === shell.search) {
      state.q = t.value || '';
      renderBody();
    }
  }
  function onChange(e) {
    var t = e.target;
    if (t === shell.project) {
      state.projectId = t.value || '';
      renderBody();
    } else if (t === shell.state) {
      state.state = t.value || '';
      renderBody();
    }
  }

  WB.register({
    id: 'calendar',
    title: '日历',
    order: 22,
    mount: function (moduleCtx) {
      ctx = moduleCtx;
      root = ctx.container;
      root.classList.add('mod-calendar');
      O.ui.closeTransient();
      var today = todayStr();
      state.view = 'month';
      state.y = Number(today.slice(0, 4));
      state.m = Number(today.slice(5, 7));
      state.selected = today;
      state.q = '';
      state.kind = '';
      state.projectId = '';
      state.state = '';
      buildShell();
      handlers = {
        click: ctx.safe(onClick, 'calendar:click'),
        input: ctx.safe(onInput, 'calendar:input'),
        change: ctx.safe(onChange, 'calendar:change'),
      };
      root.addEventListener('click', handlers.click);
      root.addEventListener('input', handlers.input);
      root.addEventListener('change', handlers.change);
      bus.on('store:changed', ctx.safe(render, 'calendar:store'), { owner: ctx.id });
      bus.on('kernel:module:entered', ctx.safe(function (m) {
        if (m && m.id === ctx.id) render();
      }, 'calendar:entered'), { owner: ctx.id });
      render();
      ctx.log('日历已挂载');
    },
    unmount: function () {
      if (root && handlers) {
        root.removeEventListener('click', handlers.click);
        root.removeEventListener('input', handlers.input);
        root.removeEventListener('change', handlers.change);
      }
      if (O && O.ui) O.ui.closeTransient();
      if (root) {
        root.classList.remove('mod-calendar');
        root.innerHTML = '';
      }
      shell = null;
      handlers = null;
      root = null;
      ctx = null;
    },
  });
})();
