/**
 * 首页 · 阶段甘特图视图渲染（纯 DOM 字符串拼装，不读写 storage）
 * ---------------------------------------------------------------
 * 结构：甘特卡片（项目名 / 当前阶段 / 阶段进度在表头左上角固定列内，底部一行图例 + 右下角添加类别/添加阶段）
 *   → 左侧固定列只放交付物类别与条目（名称 + 起止日期范围）；
 *     右侧时间轴表头从上到下是「阶段色块（按起止日期排布、按时间自然排序）」+ 月份 + 周数（WKxx，ISO 周）+ 日期刻度。
 *     交付物每行只渲染一条连续横条（按 item.start/end 定位，圆角），展示进度按今天自动判定
 *     （未开始浅蓝虚线 / 进行中琥珀 / 超期红色 / 已完成绿色），条上 .lc-prog 仅二态（未完成空心圆 / 已完成绿勾）；
 *     阶段色块与交付物条都可拖动改期（pointer 逻辑在 lifecycle-drag.js）。
 * 时间轴范围覆盖今天、全部阶段起止、全部条目起止与全部 pin 日期；日期行下方有 pin 时渲染图钉轨。
 * 长跨度按天数自适应日宽与刻度步长，避免 DOM 爆炸；今天竖线贯穿全图，当前阶段色块高亮描边。
 * 交互全部走 data-act / data-drag-kind / data-pin 标记，由 home/module.js、lifecycle-drag.js、pin-ui.js 处理。
 * 对外：window.WBLifecycleUI = { render(root, state), renderEmpty(root), buildTimeline(lc, today) }
 */
(function (root) {
  'use strict';
  var esc = root.WBOverlay.esc;

  var LM = root.WBLifecycleModel;
  var ALERTS = root.WBLifecycleAlerts;
  var REC = root.WBLifecycleRecord;
  var PROG_LABEL = { todo: '未开始', doing: '进行中', overdue: '已超期', done: '已完成' };
  var PAD_DAYS = 7;
  var MAX_TICKS = 720; // 日期刻度最多渲染的格数，长跨度自动加大步长
  var TICK_MIN_DAY_W = 14; // 单日数字标签（16px 常规日宽）可读的最小格宽
  var TICK_MIN_STEP_W = 34; // 多日日期标签（MM-DD）可读的最小格宽
  var TICK_STEPS = [1, 2, 3, 5, 7, 14, 30, 60, 90, 180, 365, 730, 1460, 3650];
  var PER_DAY_MAX_DAYS = 3660; // 10 年内默认 16px/天、每天独立一格；更长跨度退回自适应防 DOM 爆炸
  var ZOOM_MAX = 4;

  function icon(name, cls) {
    return '<img class="lc-ico' + (cls ? ' ' + cls : '') + '" src="../assets/icons/' + name + '.png" alt="" draggable="false">';
  }
  function shortDate(ymd) {
    return String(ymd || '').slice(5);
  }
  function px(v) {
    return (Math.round(Number(v) * 100) / 100 || 0) + 'px';
  }
  /** 基础日宽：常规跨度固定 16px/天（保证最小档每天一格）；超过 10 年才按旧规则自适应；缩放倍率 1–4 连续叠加 */
  function dayWidthFor(totalDays, factor) {
    var base = totalDays <= PER_DAY_MAX_DAYS ? 16 : totalDays <= 6000 ? 1.5 : 1;
    var f = Number(factor);
    if (!(f >= 1)) f = 1;
    if (f > ZOOM_MAX) f = ZOOM_MAX;
    return Math.round(base * f * 100) / 100;
  }
  /** 按日宽与刻度上限挑步长：单日数字至少 14px，多日日期标签至少 34px；每天一格的跨度放宽刻度上限 */
  function tickStepFor(totalDays, dayW) {
    var cap = totalDays <= PER_DAY_MAX_DAYS ? totalDays : MAX_TICKS;
    for (var i = 0; i < TICK_STEPS.length; i++) {
      var step = TICK_STEPS[i];
      if (Math.ceil(totalDays / step) > cap) continue;
      if (step === 1 ? dayW >= TICK_MIN_DAY_W : step * dayW >= TICK_MIN_STEP_W) return step;
    }
    return Math.max(90, Math.ceil(totalDays / MAX_TICKS));
  }
  /** 月份标签按可用宽度降级：YYYY年M月 → YY年M月 → YY-MM → M月/YY年 → 视觉隐藏（保留节点与 data-month） */
  function monthLabelFor(y, m, width) {
    var yy = ('0' + (y % 100)).slice(-2);
    var mm = (m < 10 ? '0' : '') + m;
    if (width >= 66) return { label: y + '年' + m + '月', cls: '' };
    if (width >= 50) return { label: yy + '年' + m + '月', cls: ' is-compact' };
    if (width >= 38) return { label: yy + '-' + mm, cls: ' is-compact' };
    if (width >= 26) return { label: m === 1 ? yy + '年' : m + '月', cls: ' is-compact is-tiny' };
    return { label: '', cls: ' is-blank' };
  }
  function parseYmd(ymd) {
    var p = String(ymd || '').split('-');
    return { y: Number(p[0]), m: Number(p[1]), d: Number(p[2]) };
  }

  /** 时间范围覆盖今天 + 全部阶段起止 + 全部条目起止，两侧各留 7 天边距（限 1970–2100） */
  function buildTimeline(lc, today, zoomFactor) {
    var dates = [];
    var push = function (d) {
      if (LM.isValidDate(d)) dates.push(d);
    };
    push(today);
    lc.stages.forEach(function (s) {
      push(s.start);
      push(s.end);
    });
    (lc.items || []).forEach(function (it) {
      push(it.start);
      push(it.end);
    });
    (lc.pins || []).forEach(function (p) {
      if (p) push(p.date);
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
    var dayW = dayWidthFor(totalDays, zoomFactor);
    var step = tickStepFor(totalDays, dayW);
    var sp = parseYmd(start);
    var ep = parseYmd(end);
    var months = [];
    var y = sp.y, m = sp.m;
    while (y < ep.y || (y === ep.y && m <= ep.m)) {
      var mm = (m < 10 ? '0' : '') + m;
      var mStart = y + '-' + mm + '-01';
      var lastDay = new Date(y, m, 0).getDate();
      var mEnd = y + '-' + mm + '-' + (lastDay < 10 ? '0' : '') + lastDay;
      var from = mStart < start ? start : mStart;
      var to = mEnd > end ? end : mEnd;
      var cnt = LM.daysBetween(from, to) + 1;
      if (cnt > 0) {
        var mw = cnt * dayW;
        var ml = monthLabelFor(y, m, mw);
        months.push({ key: y + '-' + mm, label: ml.label, cls: ml.cls, full: y + '年' + m + '月', days: cnt, width: mw });
      }
      m++;
      if (m > 12) {
        m = 1;
        y++;
      }
    }
    // 周数行：按 ISO 周（周一至周日）切分并裁到时间轴首尾；格宽 ≥34px 才显示 WKxx
    var weeks = [];
    var wCur = start;
    while (wCur <= end) {
      var wp = parseYmd(wCur);
      var wDow = (new Date(wp.y, wp.m - 1, wp.d).getDay() + 6) % 7;
      var wEnd = LM.addDays(wCur, 6 - wDow);
      if (wEnd > end) wEnd = end;
      var wCount = LM.daysBetween(wCur, wEnd) + 1;
      var iw = LM.isoWeek ? LM.isoWeek(wCur) : null;
      if (!iw) iw = { year: wp.y, week: 1 };
      var wW = wCount * dayW;
      weeks.push({
        key: wCur,
        week: iw.week,
        year: iw.year,
        label: wW >= 34 ? 'WK' + iw.week : '',
        title: iw.year + ' 年第 ' + iw.week + ' 周（' + wCur + ' ~ ' + wEnd + '）',
        width: wW,
        days: wCount,
      });
      if (wEnd >= end) break;
      var wNext = LM.addDays(wEnd, 1);
      if (!wNext || wNext <= wCur) break;
      wCur = wNext;
    }
    var ticks = [];
    for (var off = 0; off < totalDays; off += step) {
      var td = LM.addDays(start, off);
      var count = Math.min(step, totalDays - off);
      var lastD = LM.addDays(start, off + count - 1);
      var tp = parseYmd(td);
      var wd = count === 1 ? new Date(tp.y, tp.m - 1, tp.d).getDay() : -1;
      var w = count * dayW;
      // 单日且格宽足够显示日数字才显示；多日标签（MM-DD）需 ≥34px；过窄的末尾残格留空但保留节点
      var label = count === 1 && w >= TICK_MIN_DAY_W ? String(tp.d) : w >= TICK_MIN_STEP_W ? td.slice(5) : '';
      ticks.push({
        date: td,
        label: label,
        title: td + (count > 1 ? ' ~ ' + lastD : ''),
        width: w,
        span: count,
        isWeekend: count === 1 && (wd === 0 || wd === 6),
        isToday: today >= td && today <= lastD,
      });
    }
    var diffToday = LM.daysBetween(start, today);
    return {
      start: start,
      end: end,
      totalDays: totalDays,
      step: step,
      months: months,
      weeks: weeks,
      ticks: ticks,
      today: today,
      dayW: dayW,
      width: totalDays * dayW,
      xOf: function (date) {
        var n = LM.daysBetween(start, date);
        return isNaN(n) ? 0 : n * dayW;
      },
      todayX: (isNaN(diffToday) ? 0 : diffToday) * dayW + dayW / 2,
    };
  }

  function spanWidth(tl, start, end) {
    var n = LM.daysBetween(start, end);
    return (isNaN(n) ? 1 : Math.max(1, n + 1)) * tl.dayW;
  }

  /** 表头左上角固定列：精简后的项目名 + 当前阶段 / 阶段进度（原顶栏已移除） */
  function renderCorner(project, summary) {
    return (
      '<div class="lc-label lc-corner">' +
        '<h1 class="lc-project-name" title="' + esc(project.name) + '">' + esc(project.name) + '</h1>' +
        '<div class="lc-meta"><span class="lc-chip-main">当前 <b>' + esc(summary.currentName) + '</b></span>' +
          '<span> · </span><span>阶段 ' + (summary.currentIndex + 1) + ' / ' + summary.stageCount + '</span></div>' +
      '</div>'
    );
  }

  function renderStageBlocks(stages, summary, tl) {
    return stages
      .map(function (s, i) {
        var isCur = s.id === summary.currentId;
        var color = LM.stageColor(s, i);
        var left = tl.xOf(s.start);
        var width = spanWidth(tl, s.start, s.end);
        var tip = '阶段「' + s.name + '」 ' + s.start + ' ~ ' + s.end + '（点击编辑；拖动平移 / 拖左右边缘改起止）';
        return (
          '<div class="lc-stage-block' + (isCur ? ' is-cur' : '') + '" role="button" tabindex="0" data-stage-block data-act="stage-edit"' +
            ' data-drag-kind="stage" data-stage="' + esc(s.id) + '" data-start="' + esc(s.start) + '" data-end="' + esc(s.end) + '"' +
            ' style="left:' + px(left) + ';width:' + px(width) + ';--lc-stage-color:' + color + ';--lc-stage-ink:' + LM.stageInk(color) + '" title="' + esc(tip) + '">' +
            '<span class="lc-drag-edge is-left" data-edge="start" aria-hidden="true"></span>' +
            '<span class="lc-stage-title">' + esc(s.name) + '</span>' +
            (isCur ? '<span class="lc-stage-now">当前</span>' : '') +
            '<span class="lc-drag-edge is-right" data-edge="end" aria-hidden="true"></span>' +
          '</div>'
        );
      })
      .join('');
  }

  function renderPinTrack(tl, pins, today) {
    if (!pins || !pins.length) return '';
    var hasResult = false;
    var html = pins
      .map(function (p) {
        var cls = p.done === true ? ' is-done' : today > p.date ? ' is-overdue' : ' is-open';
        var x = tl.xOf(p.date) + tl.dayW / 2;
        var info = REC && p.done === true ? REC.completionOf(p.date, true, p.doneAt, today) : null;
        var badge = '';
        if (info && info.onTime !== null) {
          hasResult = true;
          badge = '<span class="lc-pin-result is-' + (info.onTime ? 'ok' : 'late') + '" title="' + esc(info.label + (info.doneDate ? '（完成 ' + info.doneDate + '）' : '')) + '">' + esc(info.short) + '</span>';
        }
        var label = '标记：' + p.name + '（' + p.date + '）' + (p.done === true ? ' 已完成' : '') + (info && info.onTime !== null ? ' · ' + info.label : '');
        return (
          '<button class="lc-pin' + cls + (badge ? ' has-result' : '') + '" type="button" data-pin="' + esc(p.date) + '" data-pin-date="' + esc(p.date) + '" style="left:' + px(x) + '" aria-label="' + esc(label) + '">' +
            '<span class="lc-pin-dot" aria-hidden="true"></span><span class="lc-pin-tip" role="tooltip">' + esc(p.name) + '</span>' + badge + '</button>'
        );
      })
      .join('');
    return '<div class="lc-pins' + (hasResult ? ' has-result' : '') + '" data-pin-track>' + html + '</div>';
  }

  function renderTimelineHead(tl, stages, summary, pins, today) {
    var months = tl.months
      .map(function (m) {
        return '<div class="lc-month' + m.cls + '" data-month="' + m.key + '" style="width:' + px(m.width) + '" title="' + esc(m.full) + '">' + esc(m.label) + '</div>';
      })
      .join('');
    var days = tl.ticks
      .map(function (d) {
        var cls = 'lc-day' + (d.span > 1 ? ' is-step' : '') + (d.label ? '' : ' is-blank') + (d.isWeekend ? ' is-weekend' : '') + (d.isToday ? ' is-today' : '');
        return '<div class="' + cls + '" data-date="' + d.date + '" data-span="' + d.span + '" style="width:' + px(d.width) + '" title="' + esc(d.title) + '">' + esc(d.label) + '</div>';
      })
      .join('');
    var weeks = (tl.weeks || [])
      .map(function (w) {
        return '<div class="lc-week' + (w.label ? '' : ' is-blank') + '" data-week="WK' + w.week + '" style="width:' + px(w.width) + '" title="' + esc(w.title) + '">' + esc(w.label) + '</div>';
      })
      .join('');
    return (
      '<div class="lc-stage-track" data-stage-track>' + renderStageBlocks(stages, summary, tl) + '</div>' +
      '<div class="lc-months">' + months + '</div><div class="lc-weeks">' + weeks + '</div><div class="lc-days">' + days + '</div>' + renderPinTrack(tl, pins, today) +
      '<div class="lc-head-today" style="left:' + px(tl.todayX) + '" title="今天 ' + esc(tl.today) + '">' +
        '<span class="lc-today-tag">今天</span></div>'
    );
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
          '<button class="lc-mini" type="button" data-act="group-add-item" data-group="' + esc(g.id) + '" title="添加交付物">' + icon('plus') + '</button>' +
          '<button class="lc-mini" type="button" data-act="group-edit" data-group="' + esc(g.id) + '" title="编辑类别">' + icon('edit') + '</button>' +
          '</span>' +
        '</div>'
    );
  }

  function renderItemRow(it, tl, today) {
    var status = it.status === 'done' ? 'done' : 'todo';
    var baseProgress = ALERTS ? ALERTS.progressOf(it, today) : status;
    // 超期仅用于展示层配色（未完成且今天已晚于结束日），不改 progressOf 与持久化状态
    var overdue = status !== 'done' && baseProgress !== 'done' && !!it.end && today > it.end;
    var progress = overdue ? 'overdue' : baseProgress;
    var left = tl.xOf(it.start);
    var width = spanWidth(tl, it.start, it.end);
    var label = PROG_LABEL[progress] || '未开始';
    var rangeText = shortDate(it.start) + ' ~ ' + shortDate(it.end);
    var result = REC && status === 'done' ? REC.completionOf(it.end, true, it.doneAt, today) : null;
    var resultBadge = result && result.onTime !== null
      ? '<span class="lc-item-result is-' + (result.onTime ? 'ok' : 'late') + '" title="' + esc(result.label + (result.doneDate ? '（完成 ' + result.doneDate + '）' : '')) + '">' + esc(result.short) + '</span>'
      : '';
    var tip = it.name + '：' + label + (result && result.onTime !== null ? ' · ' + result.label : '') + '（点状态点切换完成；拖两端改起止，拖中段整体平移）';
    var out = [];
    var dirPath = typeof it.path === 'string' ? it.path.trim() : '';
    var dirBtn = dirPath
      ? '<button class="lc-dir-btn" type="button" data-dir-path="' + esc(dirPath) + '" data-status="loading" title="' + esc('正在检查目录…\n相对路径：' + dirPath) + '" aria-label="打开目录">' +
          icon('folder', 'lc-folder-ico') + '<span class="lc-dir-dot" aria-hidden="true"></span></button>'
      : '';
    out.push('<div class="lc-grow lc-item-row" data-item-row data-item="' + esc(it.id) + '">');
    out.push(
      '<div class="lc-label lc-item-label' + (dirPath ? ' has-dir' : '') + '">' +
        dirBtn +
        '<button class="lc-item-name" type="button" data-act="item-edit" data-item="' + esc(it.id) + '" title="' + esc(it.desc || '点击编辑交付物') + '">' +
          esc(it.name) + '</button>' +
        resultBadge +
        '<span class="lc-item-range" data-start="' + esc(it.start) + '" data-end="' + esc(it.end) + '" title="' +
          esc(it.start + ' ~ ' + it.end) + '">' + esc(rangeText) + '</span>' +
        '</div>'
    );
    out.push('<div class="lc-tl lc-item-track">');
    out.push(
      '<div class="lc-item-bar is-' + progress + '" data-item-bar data-drag-kind="item" data-item="' + esc(it.id) + '" data-status="' + status +
        '" data-start="' + esc(it.start) + '" data-end="' + esc(it.end) + '" style="left:' + px(left) + ';width:' + px(width) + '" title="' + esc(tip) + '">'
    );
    out.push('<span class="lc-drag-edge is-left" data-edge="start" aria-hidden="true"></span>');
    out.push('<span class="lc-bar-fill" aria-hidden="true"></span>');
    out.push('<span class="lc-drag-edge is-right" data-edge="end" aria-hidden="true"></span>');
    out.push(
      '<button class="lc-prog ' + (status === 'done' ? 'is-done' : 'is-open') + '" type="button" data-act="prog" data-item="' + esc(it.id) + '" data-status="' + status +
        '" data-done="' + (status === 'done' ? '1' : '0') + '" aria-pressed="' + (status === 'done' ? 'true' : 'false') + '" title="' + esc(it.name + '：' + label + '（点击切换完成/未完成）') + '"><i></i></button>'
    );
    out.push('</div>');
    out.push('</div>');
    out.push('</div>');
    return out.join('');
  }

  function renderLegend() {
    return [
      '<div class="lc-legend">',
      '<span class="lc-legend-item"><span class="lc-legend-bar is-todo"></span>未开始</span>',
      '<span class="lc-legend-item"><span class="lc-legend-bar is-doing"></span>进行中</span>',
      '<span class="lc-legend-item"><span class="lc-legend-bar is-overdue"></span>超期</span>',
      '<span class="lc-legend-item"><span class="lc-legend-bar is-done"></span>已完成</span>',
      '<span class="lc-legend-sep"></span>',
      '<span class="lc-legend-item"><span class="lc-legend-current"></span>当前阶段</span>',
      '<span class="lc-legend-item"><span class="lc-legend-today"></span>今天</span>',
      '</div>',
    ].join('');
  }

  /** 外壳只建一次：左项目导航 + 中甘特页 + 右侧栏（超期报警/待办）宿主；之后每次重渲染只替换 .lc-page 内容，导航与侧栏输入焦点/滚动不丢 */
  function ensurePage(rootEl) {
    var page = rootEl.querySelector('.lc-shell > .lc-page');
    if (page) return page;
    rootEl.innerHTML =
      '<div class="lc-shell"><aside class="lc-nav" data-home-nav aria-label="项目导航"></aside>' +
      '<div class="lc-page"></div><aside class="lc-side" data-home-side aria-label="超期报警与待办"></aside></div>';
    return rootEl.querySelector('.lc-shell > .lc-page');
  }

  function render(rootEl, st) {
    var p = st.project;
    var lc = st.lc;
    var summary = st.summary;
    var today = st.today || LM.todayStr();
    var collapsed = st.collapsed || {};
    var stages = LM.sortStages(lc.stages);
    var pins = Array.isArray(lc.pins) ? lc.pins : [];
    var zoom = Number(st.zoom);
    if (!(zoom >= 1)) zoom = 1;
    if (zoom > ZOOM_MAX) zoom = ZOOM_MAX;
    var tl = buildTimeline(lc, today, zoom);
    var prevScroll = rootEl.querySelector('.lc-scroll');
    var scrollLeft = prevScroll ? prevScroll.scrollLeft : 0;
    var scrollTop = prevScroll ? prevScroll.scrollTop : 0;
    var pid = p && p.id ? p.id : '';
    var prevPid = rootEl.__wbLcPid || '';
    var shouldCenterToday = !prevScroll || prevPid !== pid;
    var hasDirPaths = lc.items.some(function (it) {
      return !!(it && typeof it.path === 'string' && it.path.trim());
    });
    var labelW = hasDirPaths ? 272 : 252;
    var pageEl = ensurePage(rootEl);
    var html = [];

    html.push('<div class="lc-card">');
    html.push('<div class="lc-scroll">');
    html.push(
      '<div class="lc-chart" data-tl-start="' + esc(tl.start) + '" data-zoom="' + Math.round(zoom * 100) + '" style="--lc-label-w:' + labelW + 'px;--lc-day-w:' + tl.dayW + 'px;--lc-tl-w:' + px(tl.width) + ';--lc-today-x:' + tl.todayX + 'px">'
    );
    html.push(
      '<div class="lc-today-line" data-today="' + esc(today) + '" style="left:calc(var(--lc-label-w) + ' + tl.todayX + 'px)" title="今天 ' + esc(today) + '"></div>'
    );
    html.push(
      '<div class="lc-grow lc-header-row">' + renderCorner(p, summary) + '<div class="lc-tl lc-head-tl">' +
        renderTimelineHead(tl, stages, summary, pins, today) + '</div></div>'
    );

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
            '<div class="lc-grow lc-item-empty-row"><div class="lc-label lc-empty-item">该类别下还没有交付物</div><div class="lc-tl lc-empty-track"></div></div>'
          );
        }
        gItems.forEach(function (it) {
          html.push(renderItemRow(it, tl, today));
        });
      }
    });

    if (!lc.groups.length) {
      html.push('<div class="lc-groups-empty">还没有类别，点下方「添加类别」开始搭建交付物清单。</div>');
    }
    html.push('</div>'); // lc-chart
    html.push('</div>'); // lc-scroll
    html.push('<div class="lc-foot">');
    html.push(renderLegend());
    html.push('<button class="lc-zoom" type="button" data-act="zoom-reset" title="Ctrl + 滚轮横向缩放时间轴，点击复位到 100%"><span>缩放</span><b>' + Math.round(zoom * 100) + '%</b></button>');
    html.push(
      '<div class="lc-actions">' +
        '<button class="lc-add-group" type="button" data-act="group-add">' + icon('plus') + '<span>添加类别</span></button>' +
        '<button class="lc-add-group" type="button" data-act="stage-add">' + icon('plus') + '<span>添加阶段</span></button>' +
      '</div>'
    );
    html.push('</div>');
    html.push('</div>'); // lc-card

    pageEl.innerHTML = html.join('');
    var nextScroll = pageEl.querySelector('.lc-scroll');
    if (nextScroll) {
      rootEl.__wbLcPid = pid;
      if (shouldCenterToday && pid) {
        // 刚进首页/切换项目：把「今天」竖线滚到可视区正中（冻结名称列不算在内）；时间轴到头时自然贴边
        var viewW = nextScroll.clientWidth;
        var target = tl.todayX + labelW / 2 - viewW / 2;
        var maxLeft = Math.max(0, nextScroll.scrollWidth - viewW);
        nextScroll.scrollLeft = Math.max(0, Math.min(maxLeft, target));
      } else if (scrollLeft) {
        nextScroll.scrollLeft = scrollLeft;
      }
      if (scrollTop) nextScroll.scrollTop = scrollTop;
    }
  }

  function renderEmpty(rootEl) {
    rootEl.__wbLcPid = '';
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

  root.WBLifecycleUI = { render: render, renderEmpty: renderEmpty, buildTimeline: buildTimeline };
})(window);
