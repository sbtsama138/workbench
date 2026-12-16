/**
 * 首页 · 生命线视图渲染（纯 DOM 字符串拼装，不读写 storage）
 * ---------------------------------------------------------------
 * 结构：顶栏 → 阶段生命线（横向主轴）→ 交付物泳道矩阵（列与阶段对齐）。
 * 当前阶段列用浅蓝底贯穿：每个 cell 自己带 is-cur 底，连续成一条光带。
 * 交互全部走 data-act 标记，由 home/module.js 在容器上事件委托统一处理。
 * 对外：window.WBLifecycleUI = { render(root, state), renderEmpty(root) }
 */
(function (root) {
  'use strict';

  var REQ_LABEL = { must: '必须完成', optional: '可选 / 按需', none: '不需要' };
  var PROG_LABEL = { todo: '未开始', doing: '进行中', done: '已交付' };

  function esc(v) {
    return String(v === undefined || v === null ? '' : v).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function icon(name, cls) {
    return '<img class="lc-ico' + (cls ? ' ' + cls : '') + '" src="../assets/icons/' + name + '.png" alt="" draggable="false">';
  }

  function renderTop(project, summary, count) {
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

  function renderSpine(stages, curIdx) {
    var out = [];
    out.push('<div class="lc-row lc-spine-row">');
    out.push('<div class="lc-corner">交付物 / 阶段</div>');
    stages.forEach(function (s, i) {
      var state = i === curIdx ? ' is-cur' : i < curIdx ? ' is-done' : ' is-future';
      if (i === 0) state += ' is-first';
      if (i === stages.length - 1) state += ' is-last';
      out.push('<div class="lc-stage-cell' + state + '">');
      out.push(
        '<button class="lc-stage-btn" type="button" data-act="stage-current" data-stage="' + esc(s.id) + '" title="设为当前阶段">' +
          '<span class="lc-stage-head"><span class="lc-stage-node' + state + '">' + (i < curIdx ? '<i class="lc-check"></i>' : '') + '</span></span>' +
          '<span class="lc-stage-name">' + esc(s.name) + '</span>' +
          (i === curIdx ? '<span class="lc-stage-tag">当前</span>' : '') +
          '</button>'
      );
      out.push(
        '<button class="lc-stage-more" type="button" data-act="stage-edit" data-stage="' + esc(s.id) + '" title="编辑阶段">⋯</button>'
      );
      out.push('</div>');
    });
    out.push('</div>');
    return out.join('');
  }

  function renderGroupHead(g, count, open) {
    var out = [];
    out.push('<div class="lc-group-label">');
    out.push(
      '<button class="lc-group-toggle" type="button" data-act="group-toggle" data-group="' + esc(g.id) + '" title="' + (open ? '折叠' : '展开') + '">' +
        icon('chevron-down', 'lc-chev' + (open ? ' is-open' : '')) +
        '<span class="lc-group-code">' + esc(g.code) + '</span>' +
        '<span class="lc-group-name">' + esc(g.name) + '</span>' +
        '<span class="lc-group-count">' + count + '</span>' +
        '</button>'
    );
    out.push(
      '<span class="lc-group-tools">' +
        '<button class="lc-mini" type="button" data-act="group-add-item" data-group="' + esc(g.id) + '" title="添加交付物">' + icon('plus') + '</button>' +
        '<button class="lc-mini" type="button" data-act="group-edit" data-group="' + esc(g.id) + '" title="编辑类别">⋯</button>' +
        '</span>'
    );
    out.push('</div>');
    return out.join('');
  }

  function renderItemRow(it, stages, curIdx) {
    var out = [];
    out.push('<div class="lc-row lc-item-row">');
    out.push(
      '<div class="lc-item-label"><button class="lc-item-name" type="button" data-act="item-edit" data-item="' + esc(it.id) +
        '" title="' + esc(it.desc || '点击编辑交付物') + '">' + esc(it.name) + '</button></div>'
    );
    stages.forEach(function (s, i) {
      var req = it.req[s.id] || 'none';
      var isCur = i === curIdx;
      var gCls = req === 'must' ? 'is-must' : req === 'optional' ? 'is-opt' : 'is-none';
      var prog = (it.progress && it.progress[s.id]) || 'todo';
      out.push('<div class="lc-cellwrap' + (isCur ? ' is-cur' : '') + '">');
      out.push(
        '<button class="lc-cell ' + gCls + (isCur ? ' is-cur' : '') + '" type="button" data-act="cell" data-item="' + esc(it.id) +
          '" data-stage="' + esc(s.id) + '" title="' + esc(it.name + ' · ' + s.name + '：' + REQ_LABEL[req] + '（点击切换）') +
          '"><span class="lc-glyph"></span></button>'
      );
      if (isCur && req !== 'none') {
        out.push(
          '<button class="lc-prog is-' + prog + '" type="button" data-act="prog" data-item="' + esc(it.id) + '" data-stage="' +
            esc(s.id) + '" title="' + esc(PROG_LABEL[prog]) + '（点击切换）"><i></i></button>'
        );
      }
      out.push('</div>');
    });
    out.push('</div>');
    return out.join('');
  }

  function renderLegend() {
    return [
      '<div class="lc-legend">',
      '<span class="lc-legend-item"><span class="lc-glyph is-must"></span>必须完成</span>',
      '<span class="lc-legend-item"><span class="lc-glyph is-opt"></span>可选 / 按需</span>',
      '<span class="lc-legend-item"><span class="lc-glyph is-none"></span>不需要</span>',
      '<span class="lc-legend-sep"></span>',
      '<span class="lc-legend-item"><span class="lc-prog is-todo"><i></i></span>未开始</span>',
      '<span class="lc-legend-item"><span class="lc-prog is-doing"><i></i></span>进行中</span>',
      '<span class="lc-legend-item"><span class="lc-prog is-done"><i></i></span>已交付</span>',
      '<span class="lc-legend-sep"></span>',
      '<span class="lc-legend-item"><span class="lc-legend-band"></span>当前阶段列</span>',
      '</div>',
    ].join('');
  }

  function render(rootEl, st) {
    var p = st.project;
    var lc = st.lc;
    var summary = st.summary;
    var collapsed = st.collapsed || {};
    var stages = lc.stages;
    var curIdx = summary.currentIndex;
    var html = ['<div class="lc-page">'];

    html.push(renderTop(p, summary, stages.length));
    html.push('<div class="lc-card">');
    html.push('<div class="lc-matrix" style="--lc-cols:' + stages.length + '">');
    html.push(renderSpine(stages, curIdx));

    lc.groups.forEach(function (g) {
      var gItems = lc.items.filter(function (it) {
        return it.groupId === g.id;
      });
      var open = !collapsed[p.id + ':' + g.id];
      html.push('<div class="lc-row lc-group-row">');
      html.push(renderGroupHead(g, gItems.length, open));
      stages.forEach(function (_s, i) {
        html.push('<div class="lc-cellwrap lc-group-cell' + (i === curIdx ? ' is-cur' : '') + '"></div>');
      });
      html.push('</div>');
      if (open) {
        gItems.forEach(function (it) {
          html.push(renderItemRow(it, stages, curIdx));
        });
      }
    });

    if (!lc.groups.length) {
      html.push('<div class="lc-groups-empty">还没有类别，点下方「添加类别」开始搭建交付物清单。</div>');
    }
    html.push('</div>');
    html.push('<div class="lc-add-line"><button class="lc-add-group" type="button" data-act="group-add">' + icon('plus') + '<span>添加类别</span></button></div>');
    html.push(renderLegend());
    html.push('</div>');

    html.push('</div>');
    rootEl.innerHTML = html.join('');
  }

  function renderEmpty(rootEl) {
    rootEl.innerHTML = [
      '<div class="lc-empty">',
      '<div class="lc-empty-card">',
      '<h2>还没有项目</h2>',
      '<p>首页是当前项目的生命线视图。先到「项目管理」新建一个项目，或切换已有项目。</p>',
      '<button class="btn btn-primary" type="button" data-act="open-project">去项目管理</button>',
      '</div>',
      '</div>',
    ].join('');
  }

  root.WBLifecycleUI = { render: render, renderEmpty: renderEmpty };
})(window);
