/**
 * 首页面板注册表
 * ---------------------------------------------------------------
 * 新增首页元素只需在这里追加一项 { id, title, minSpan, render }，
 * 布局编辑模式会自动把它变成可拖拽缩放的色块，无需改其他文件。
 * render(host, project, api)：host 为面板内容容器；api 由 module.js 提供。
 */
(function (root) {
  'use strict';
  var H = (root.WBHome = root.WBHome || {});

  function el(tag, cls, text) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function panelHead(title, hint, tools) {
    var head = el('header', 'wb-panel-head');
    var left = el('div', 'wb-panel-title');
    left.appendChild(el('h2', null, title));
    if (hint) left.appendChild(el('span', 'wb-hint', hint));
    head.appendChild(left);
    var right = el('div', 'wb-tools');
    (tools || []).forEach(function (t) {
      var btn = el('button', 'btn' + (t.icon ? ' wb-icon-btn' : ''), t.label);
      btn.type = 'button';
      btn.dataset.act = t.act;
      if (t.title) btn.title = t.title;
      right.appendChild(btn);
    });
    head.appendChild(right);
    return head;
  }

  // ---------------- 工作流（自由画布） ----------------

  /**
   * 面板生命周期约定：render 返回 { update(project, api), destroy() }。
   * 外层容器（标题栏、按钮）只建一次，update 只把数据同步给画布。
   * 画布的缩放/平移/选中由画布实例自己持有，update 不重置视图。
   */
  function renderMindmap(host, project, api) {
    host.appendChild(
      panelHead('工作流', '拖动节点排版 · 边缘圆点拉线 · Ctrl+滚轮缩放', [
        { act: 'add', label: '＋ 阶段' },
        { act: 'arrange', label: '整理', title: '按现有顺序横排一行' },
        { act: 'fit', label: '适应窗口', title: '缩放并居中显示全部节点' },
        { act: 'settings', label: '⚙', title: '设置', icon: true },
      ])
    );

    var body = el('div', 'wb-panel-body');
    host.appendChild(body);

    var mapHost = el('div', 'cv-host');
    body.appendChild(mapHost);

    var view = H.canvas.render(mapHost, project, { colors: api.colors, api: api });

    // 面板尺寸变化（改窗口 / 「编辑布局」里拖大）后重新适配，
    // 否则画布停在上一次的缩放与偏移上，节点可能跑到可视区外。
    // 防抖 120ms：拖动调整尺寸时 ResizeObserver 会连发很多次。
    var fitTimer = null;
    var ro =
      typeof ResizeObserver === 'function'
        ? new ResizeObserver(function () {
            if (fitTimer) clearTimeout(fitTimer);
            fitTimer = setTimeout(function () {
              fitTimer = null;
              view.fit();
            }, 120);
          })
        : null;
    if (ro) ro.observe(body);

    host.querySelector('button[data-act="add"]').addEventListener('click', api.onAddStage);
    host.querySelector('button[data-act="arrange"]').addEventListener('click', function () {
      view.arrange();
    });
    host.querySelector('button[data-act="fit"]').addEventListener('click', function () {
      view.fit();
    });
    host.querySelector('button[data-act="settings"]').addEventListener('click', function (e) {
      api.onOpenColors(e.currentTarget);
    });

    return {
      update: function (project, nextApi) {
        view.update(project, nextApi);
      },
      destroy: function () {
        if (fitTimer) {
          clearTimeout(fitTimer);
          fitTimer = null;
        }
        if (ro) {
          ro.disconnect();
          ro = null;
        }
        view.destroy();
      },
    };
  }

  // ---------------- 超期报警 ----------------

  function renderOverdue(host, project, api) {
    var head = panelHead('超期报警', '未完成且已超过截止日期', []);
    var badge = el('span', 'wb-badge');
    head.querySelector('.wb-panel-title h2').appendChild(badge);
    host.appendChild(head);

    var body = el('div', 'wb-panel-body');
    host.appendChild(body);

    function paint(project) {
      var overdue = project.stages.filter(function (s) {
        return H.model.isOverdue(s);
      });

      badge.textContent = String(overdue.length);
      badge.className = 'wb-badge' + (overdue.length ? ' is-alert' : '');

      body.innerHTML = '';
      if (!overdue.length) {
        var empty = el('div', 'wb-empty');
        empty.appendChild(el('span', 'wb-empty-icon', '✓'));
        empty.appendChild(el('span', null, '暂无超期节点'));
        body.appendChild(empty);
        return;
      }

      var list = el('ul', 'od-list');
      overdue.forEach(function (stage) {
        var index = project.stages.indexOf(stage) + 1;
        var li = el('li', 'od-item');
        li.dataset.id = stage.id;
        li.tabIndex = 0;

        li.appendChild(el('span', 'od-idx', String(index).padStart(2, '0')));
        li.appendChild(el('span', 'od-name', stage.name || '未命名阶段'));
        li.appendChild(el('span', 'od-deadline', stage.deadline));
        li.appendChild(el('span', 'od-days', '逾期 ' + H.model.daysOverdue(stage) + ' 天'));
        list.appendChild(li);
      });
      body.appendChild(list);
    }

    paint(project);

    body.addEventListener('click', function (e) {
      var item = e.target.closest('.od-item');
      if (item) api.onEditStage(item.dataset.id);
    });
    body.addEventListener('keydown', function (e) {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      var item = e.target.closest('.od-item');
      if (!item) return;
      e.preventDefault();
      api.onEditStage(item.dataset.id);
    });

    return {
      update: paint,
      destroy: function () {},
    };
  }

  // 注意：id 是持久化主键（写进 layout.home.panels），与显示名称无关。
  // `mindmap` 为历史命名，换成画布实现后也不改，否则旧布局尺寸变孤儿。
  var LIST = [
    { id: 'mindmap', title: '工作流', minSpan: 6, defaultHeight: 560, render: renderMindmap },
    { id: 'overdue', title: '超期报警', minSpan: 3, defaultHeight: 240, render: renderOverdue },
  ];

  function get(id) {
    for (var i = 0; i < LIST.length; i++) if (LIST[i].id === id) return LIST[i];
    return null;
  }

  H.panels = { LIST: LIST, get: get };
})(window);
