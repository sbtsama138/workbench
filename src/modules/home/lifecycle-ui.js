/**
 * 首页 · 阶段甘特图视图渲染（纯 DOM 字符串拼装，不读写 storage）
 * ---------------------------------------------------------------
 * 结构：顶栏（项目切换 / 当前阶段 / 阶段进度 / 本阶段必须项已交付数 / 添加阶段）
 *   → 甘特卡片：横向可滚动的月份 + 日期刻度表头；左侧固定列放阶段条带行与交付物行，
 *     右侧时间网格按日期定位：阶段条带占满起止区间，交付物横条从首个需要阶段到最后一个
 *     需要阶段按阶段分段（必须 = 深色实心、可选 = 浅色描边，不需要留空），点击分段循环三态；
 *     分段内进度点循环「未开始 / 进行中 / 已交付」。今天竖线贯穿全图，当前阶段区间高亮。
 * 交互全部走 data-act 标记，由 home/module.js 在容器上事件委托统一处理。
 * 对外：window.WBLifecycleUI = { render(root, state), renderEmpty(root) }
 */
(function (root) {
  'use strict';

  var LM = root.WBLifecycleModel;
  var REQ_LABEL = { must: '必须完成', optional: '可选 / 按需', none: '不需要' };
  var PROG_LABEL = { todo: '未开始', doing: '进行中', done: '已交付' };
  var DAY_W = 16;
  var PAD_DAYS = 7;
  var MAX_TIMELINE_DAYS = 4000; // 按天渲染的硬顶，避免异常数据生成海量 DOM 卡死

  function esc(v) {
    return String(v === undefined || v === null ? '' : v).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function icon(name, cls) {
    return '<img class="lc-ico' + (cls ? ' ' + cls : '') + '" src="../assets/icons/' + name + '.png" alt="" draggable="false">';
  }

  function shortDate(ymd) {
    return String(ymd || '').slice(5);
  }

  /** 时间范围覆盖全部阶段与今天，两侧各留 7 天边距；生成月份 / 日期刻度与定位函数 */
  function buildTimeline(lc, today) {
    var dates = [];
    var push = function (d) {
      if (LM.isValidDate(d)) dates.push(d);
    };
    push(today);
    lc.stages.forEach(function (s) {
      push(s.start);
      push(s.end);
    });
    if (!dates.length) dates.push(LM.todayStr());
    var minD = dates[0];
    var maxD = dates[0];
    dates.forEach(function (d) {
      if (d < minD) minD = d;
      if (d > maxD) maxD = d;
    });
    var start = LM.addDays(minD, -PAD_DAYS);
    var end = LM.addDays(maxD, PAD_DAYS);
    var totalDays = LM.daysBetween(start, end) + 1;
    if (!(totalDays > 0)) {
      start = today;
      end = LM.addDays(today, 13);
      totalDays = 14;
    }
    if (totalDays > MAX_TIMELINE_DAYS) {
      end = LM.addDays(start, MAX_TIMELINE_DAYS - 1);
      totalDays = MAX_TIMELINE_DAYS;
    }
    var days = [];
    var months = [];
    for (var i = 0; i < totalDays; i++) {
      var d = LM.addDays(start, i);
      var parts = d.split('-');
      var y = Number(parts[0]);
      var m = Number(parts[1]);
      var dd = Number(parts[2]);
      var wd = new Date(y, m - 1, dd).getDay();
      days.push({ date: d, day: dd, month: m, weekday: wd, isWeekend: wd === 0 || wd === 6, isToday: d === today });
      var mk = d.slice(0, 7);
      if (!months.length || months[months.length - 1].key !== mk) {
        months.push({ key: mk, label: y + '年' + m + '月', days: 1 });
      } else {
        months[months.length - 1].days++;
      }
    }
    var diffToday = LM.daysBetween(start, today);
    return {
      start: start,
      end: end,
      totalDays: totalDays,
      days: days,
      months: months,
      today: today,
      dayW: DAY_W,
      width: totalDays * DAY_W,
      xOf: function (date) {
        var n = LM.daysBetween(start, date);
        return isNaN(n) ? 0 : n * DAY_W;
      },
      todayX: (isNaN(diffToday) ? 0 : diffToday) * DAY_W + DAY_W / 2,
    };
  }

  function spanWidth(tl, start, end) {
    var n = LM.daysBetween(start, end);
    return (isNaN(n) ? 1 : Math.max(1, n + 1)) * tl.dayW;
  }

  function renderTop(project, summary, count, today) {
    var out = [];
    out.push('<header class="lc-top">');
    out.push(
      '<button class="lc-project" type="button" data-act="project-menu" title="切换项目">' +
        '<span class="lc-project-name">' + esc(project.name) + '</span>' + icon('chevron-down', 'lc-caret') + '</button>'
    );
    out.push('<div class="lc-meta">');
    out.push(
      '<span class="lc-chip lc-chip-main">当前 <b>' + esc(summary.currentName) + '</b></span>' +
        '<span class="lc-chip">阶段 ' + (summary.currentIndex + 1) + ' / ' + count + '</span>' +
        '<span class="lc-chip">今天 ' + esc(today) + '</span>' +
        (summary.mustTotal
          ? '<span class="lc-chip">本阶段必须项 <b>' + summary.mustDone + '</b> / ' + summary.mustTotal + ' 已交付</span>'
          : '<span class="lc-chip">本阶段无必须项</span>')
    );
    out.push('</div>');
    out.push(
      '<div class="lc-actions"><button class="btn lc-btn" type="button" data-act="stage-add">' + icon('plus') + '<span>添加阶段</span></button></div>'
    );
    out.push('</header>');
    return out.join('');
  }

  function renderTimelineHead(tl) {
    var months = tl.months
      .map(function (m) {
        return '<div class="lc-month" data-month="' + m.key + '" style="width:' + m.days * tl.dayW + 'px">' + esc(m.label) + '</div>';
      })
      .join('');
    var days = tl.days
      .map(function (d) {
        return (
          '<div class="lc-day' + (d.isWeekend ? ' is-weekend' : '') + (d.isToday ? ' is-today' : '') + '" data-date="' + d.date +
          '" style="width:' + tl.dayW + 'px" title="' + d.date + '">' + d.day + '</div>'
        );
      })
      .join('');
    return '<div class="lc-months">' + months + '</div><div class="lc-days">' + days + '</div>';
  }

  function renderStageRows(lc, summary, tl) {
    var out = [];
    lc.stages.forEach(function (s) {
      var isCur = s.id === summary.currentId;
      var left = tl.xOf(s.start);
      var width = spanWidth(tl, s.start, s.end);
      out.push(
        '<div class="lc-grow lc-stage-row' + (isCur ? ' is-cur' : '') + '" data-stage-row data-stage="' + esc(s.id) +
          '" data-start="' + esc(s.start) + '" data-end="' + esc(s.end) + '">'
      );
      out.push(
        '<div class="lc-label lc-stage-label" data-drag-stage="' + esc(s.id) +
          '" draggable="true" title="点击编辑阶段；按住拖动可重排（保留各阶段时长并按顺序顺延）">'
      );
      out.push('<span class="lc-grip" aria-hidden="true"></span>');
      out.push(
        '<button class="lc-stage-edit" type="button" data-act="stage-edit" data-stage="' + esc(s.id) + '" title="编辑阶段「' + esc(s.name) + '」">' +
          '<span class="lc-stage-name">' + esc(s.name) + '</span>' +
          '<span class="lc-stage-dates">' + esc(s.start) + ' ~ ' + esc(s.end) + '</span></button>'
      );
      if (isCur) out.push('<span class="lc-stage-tag">当前</span>');
      out.push('</div>');
      out.push(
        '<div class="lc-tl lc-stage-track">' +
          '<div class="lc-gantt-bar' + (isCur ? ' is-cur' : '') + '" data-stage-bar data-stage="' + esc(s.id) +
          '" style="left:' + left + 'px;width:' + width + 'px"><span class="lc-bar-label">' + esc(s.name) + '</span></div>' +
          '</div>'
      );
      out.push('</div>');
    });
    return out.join('');
  }

  function renderGroupHead(g, count, open) {
    return (
      '<div class="lc-label lc-group-label">' +
        '<button class="lc-group-toggle" type="button" data-act="group-toggle" data-group="' + esc(g.id) + '" title="' + (open ? '折叠' : '展开') + '">' +
          icon('chevron-down', 'lc-chev' + (open ? ' is-open' : '')) +
          '<span class="lc-group-code">' + esc(g.code) + '</span>' +
          '<span class="lc-group-name">' + esc(g.name) + '</span>' +
          '<span class="lc-group-count">' + count + '</span>' +
          '</button>' +
        '<span class="lc-group-tools">' +
          '<button class="lc-mini" type="button" data-act="group-add-item" data-group="' + esc(g.id) + '" title="添加检查项">' + icon('plus') + '</button>' +
          '<button class="lc-mini" type="button" data-act="group-edit" data-group="' + esc(g.id) + '" title="编辑类别">' + icon('edit') + '</button>' +
          '</span>' +
        '</div>'
    );
  }

  function itemRange(it, stages) {
    var start = '';
    var end = '';
    stages.forEach(function (s) {
      var req = (it.req && it.req[s.id]) || 'none';
      if (req === 'none') return;
      if (!start || s.start < start) start = s.start;
      if (!end || s.end > end) end = s.end;
    });
    return { start: start, end: end };
  }

  function renderItemRow(it, stages, summary, tl) {
    var out = [];
    var range = itemRange(it, stages);
    var rangeText = range.start ? shortDate(range.start) + ' ~ ' + shortDate(range.end) : '不需要';
    out.push('<div class="lc-grow lc-item-row" data-item-row data-item="' + esc(it.id) + '">');
    out.push(
      '<div class="lc-label lc-item-label">' +
        '<button class="lc-item-name" type="button" data-act="item-edit" data-item="' + esc(it.id) + '" title="' + esc(it.desc || '点击编辑检查项') + '">' +
          esc(it.name) + '</button>' +
        '<span class="lc-item-range" data-start="' + esc(range.start) + '" data-end="' + esc(range.end) + '" title="' +
          esc(range.start ? range.start + ' ~ ' + range.end : '所有阶段都不需要') + '">' + esc(rangeText) + '</span>' +
        '</div>'
    );
    out.push('<div class="lc-tl lc-item-track">');
    stages.forEach(function (s) {
      var req = (it.req && it.req[s.id]) || 'none';
      var prog = (it.progress && it.progress[s.id]) || 'todo';
      var isCur = s.id === summary.currentId;
      var left = tl.xOf(s.start);
      var width = spanWidth(tl, s.start, s.end);
      out.push(
        '<div class="lc-band is-' + req + (isCur ? ' is-cur' : '') + '" data-act="cell" data-item="' + esc(it.id) + '" data-stage="' + esc(s.id) +
          '" data-req="' + req + '" data-prog="' + prog + '" style="left:' + left + 'px;width:' + width + 'px" title="' +
          esc(it.name + ' · ' + s.name + '：' + REQ_LABEL[req] + '（点击切换要求）') + '">'
      );
      out.push('<span class="lc-seg"></span>');
      if (req !== 'none') {
        out.push(
          '<button class="lc-prog is-' + prog + '" type="button" data-act="prog" data-item="' + esc(it.id) + '" data-stage="' + esc(s.id) +
            '" data-prog="' + prog + '" title="' + esc(it.name + ' · ' + s.name + '：' + PROG_LABEL[prog] + '（点击切换进度）') + '"><i></i></button>'
        );
      }
      out.push('</div>');
    });
    out.push('</div>');
    out.push('</div>');
    return out.join('');
  }

  function renderLegend() {
    return [
      '<div class="lc-legend">',
      '<span class="lc-legend-item"><span class="lc-seg-swatch is-must"></span>必须完成</span>',
      '<span class="lc-legend-item"><span class="lc-seg-swatch is-optional"></span>可选 / 按需</span>',
      '<span class="lc-legend-item"><span class="lc-seg-swatch is-none"></span>不需要</span>',
      '<span class="lc-legend-sep"></span>',
      '<span class="lc-legend-item"><span class="lc-prog is-todo"><i></i></span>未开始</span>',
      '<span class="lc-legend-item"><span class="lc-prog is-doing"><i></i></span>进行中</span>',
      '<span class="lc-legend-item"><span class="lc-prog is-done"><i></i></span>已交付</span>',
      '<span class="lc-legend-sep"></span>',
      '<span class="lc-legend-item"><span class="lc-legend-current"></span>当前阶段</span>',
      '<span class="lc-legend-item"><span class="lc-legend-today"></span>今天</span>',
      '</div>',
    ].join('');
  }

  function render(rootEl, st) {
    var p = st.project;
    var lc = st.lc;
    var summary = st.summary;
    var today = st.today || LM.todayStr();
    var collapsed = st.collapsed || {};
    var stages = lc.stages;
    var tl = buildTimeline(lc, today);
    var html = [];

    html.push('<div class="lc-page">');
    html.push(renderTop(p, summary, stages.length, today));
    html.push('<div class="lc-card">');
    html.push('<div class="lc-scroll">');
    html.push(
      '<div class="lc-chart" style="--lc-label-w:252px;--lc-day-w:' + tl.dayW + 'px;--lc-tl-w:' + tl.width + 'px;--lc-today-x:' + tl.todayX + 'px">'
    );
    html.push(
      '<div class="lc-today-line" data-today="' + esc(today) + '" style="left:calc(var(--lc-label-w) + ' + tl.todayX + 'px)" title="今天 ' + esc(today) + '">' +
        '<span class="lc-today-tag">今天</span></div>'
    );
    html.push(
      '<div class="lc-grow lc-header-row"><div class="lc-label lc-corner">阶段 / 交付物</div><div class="lc-tl lc-head-tl">' +
        renderTimelineHead(tl) + '</div></div>'
    );
    html.push(renderStageRows(lc, summary, tl));

    lc.groups.forEach(function (g) {
      var gItems = lc.items.filter(function (it) {
        return it.groupId === g.id;
      });
      var open = !collapsed[p.id + ':' + g.id];
      html.push('<div class="lc-grow lc-group-row" data-group-row data-group="' + esc(g.id) + '">');
      html.push(renderGroupHead(g, gItems.length, open));
      html.push('<div class="lc-tl lc-group-track"></div>');
      html.push('</div>');
      if (open) {
        if (!gItems.length) {
          html.push(
            '<div class="lc-grow lc-item-empty-row"><div class="lc-label lc-empty-item">该类别下还没有检查项</div><div class="lc-tl lc-empty-track"></div></div>'
          );
        }
        gItems.forEach(function (it) {
          html.push(renderItemRow(it, stages, summary, tl));
        });
      }
    });

    if (!lc.groups.length) {
      html.push('<div class="lc-groups-empty">还没有类别，点下方「添加类别」开始搭建 16949 检查清单。</div>');
    }
    html.push('</div>'); // lc-chart
    html.push('</div>'); // lc-scroll
    html.push('<div class="lc-add-line"><button class="lc-add-group" type="button" data-act="group-add">' + icon('plus') + '<span>添加类别</span></button></div>');
    html.push(renderLegend());
    html.push('</div>'); // lc-card
    html.push('</div>'); // lc-page

    rootEl.innerHTML = html.join('');
  }

  function renderEmpty(rootEl) {
    rootEl.innerHTML = [
      '<div class="lc-empty">',
      '<div class="lc-empty-card">',
      '<h2>还没有项目</h2>',
      '<p>首页是当前项目的阶段甘特图。先到「项目管理」新建一个项目，或切换已有项目。</p>',
      '<button class="btn btn-primary" type="button" data-act="open-project">去项目管理</button>',
      '</div>',
      '</div>',
    ].join('');
  }

  root.WBLifecycleUI = { render: render, renderEmpty: renderEmpty };
})(window);
