/**
 * 首页模块：项目阶段甘特图（时间轴表头阶段色块 + 交付物连续进度条）+ 左侧项目导航 + 右侧超期报警/待办
 * 交互：阶段/条目弹窗与拖拽（lifecycle-drag.js）、二态完成点、类别与条目增删改（home-actions.js）、
 * 日期表头点击与 pin 交互（pin-ui.js）、右侧栏（side-panels.js）、关联目录按钮（item-files.js）。
 * 写盘只走 storage.update()；弹窗走 WBOverlay。
 */
(function () {
  'use strict';
  var WB = window.Workbench;
  var bus = WB.bus;
  var storage = WB.storage;
  var LM = window.WBLifecycleModel;
  var UI = window.WBLifecycleUI;
  var O = window.WBOverlay;
  var FILES = window.WBHomeItemFiles;
  var NAV = window.WBHomeProjectNav;
  var NAVM = window.WBHomeProjectNavModel;
  var CUST = window.WBHomeCustomers;
  var PINUI = window.WBLifecyclePinUI;
  var SIDE = window.WBHomeSidePanels;
  var ALERTS = window.WBLifecycleAlerts;
  var TODOS = window.WBLifecycleTodos;
  var ACTIONS = window.WBHomeActions;
  var ZOOM = window.WBLifecycleZoom;
  var ctx = null;
  var root = null;
  var handlers = null;
  var topBtn = null;
  var topHandler = null;
  var dragCtl = null, filesCtl = null, navCtl = null, pinCtl = null, sideCtl = null, actions = null;
  var collapsed = {}; // projectId:groupId -> true（仅会话内记忆）
  var zoomByProject = {}; // projectId -> 缩放倍率（仅本次运行记住，默认/最小 1×）
  var zoomRaf = 0, pendingZoom = null;
  var detailCtl = null, detailKind = '', detailHandle = null, lastSide = null;
  var suppressClickUntil = 0;

  function toggleGroup(groupId) {
    var p = actions ? actions.activeProject() : null;
    if (!p) return;
    var key = p.id + ':' + groupId;
    collapsed[key] = !collapsed[key];
    render();
  }
  /** 清掉已删除类别 / 已删除项目的折叠状态残留键（仅会话内记忆） */
  function pruneCollapsed(projectId, lc) {
    var data = storage.get();
    var projIds = {};
    ((data && data.projects) || []).forEach(function (x) {
      projIds[x.id] = true;
    });
    var keep = {};
    lc.groups.forEach(function (g) {
      keep[projectId + ':' + g.id] = true;
    });
    Object.keys(collapsed).forEach(function (k) {
      var pid = k.slice(0, k.indexOf(':'));
      if (pid === projectId) {
        if (!keep[k]) delete collapsed[k];
      } else if (!projIds[pid]) {
        delete collapsed[k];
      }
    });
  }
  // ---------------- 渲染与事件 ----------------
  function renderNav() {
    if (!root || !NAV || !NAVM || !navCtl) return;
    var host = root.querySelector('[data-home-nav]');
    if (!host) return;
    var data = storage.get() || {};
    var list = Array.isArray(data.projects) ? data.projects : [];
    var st = NAVM.buildState(list, actions.templateOf(), LM.todayStr(), data.customers);
    st.activeId = data.activeProjectId || '';
    navCtl.mount(host);
    navCtl.update(st);
  }
  function sideState(lc, today, data) {
    return {
      alerts: ALERTS ? ALERTS.collectAlerts(lc, today) : [],
      todos: TODOS ? TODOS.visibleTodos(data && data.todos, today) : [],
      today: today,
    };
  }
  function detailTitle(kind, st) {
    if (kind === 'alerts') return '超期报警（' + ((st.alerts && st.alerts.length) || 0) + '）';
    var pending = (st.todos || []).filter(function (t) { return !t.done; }).length;
    return '待办（' + pending + '）';
  }
  /** 下方卡片：超期报警统计当前项目（交付物 + pin），待办为全工作台共用列表；打开详情弹窗时同步刷新弹窗内容 */
  function renderSide(lc, today, data) {
    if (!root) return;
    var st = sideState(lc, today, data);
    lastSide = st;
    var host = root.querySelector('[data-home-side]');
    if (host && sideCtl) {
      sideCtl.mount(host);
      sideCtl.update(st);
    }
    if (detailCtl) {
      if (detailHandle && !detailHandle.el.isConnected) {
        detailCtl = null;
        detailKind = '';
        detailHandle = null;
      } else {
        detailCtl.update(st);
        if (detailHandle) {
          var tt = detailHandle.el.querySelector('.wb-dialog-title');
          if (tt) tt.textContent = detailTitle(detailKind, st);
        }
      }
    }
  }
  /** 点卡片空白区域打开详情弹窗：复用同一套侧栏控制器渲染完整列表（可滚动、可勾选/编辑/删除/新增待办） */
  function openDetail(kind) {
    if (detailCtl || !SIDE || !actions || !lastSide) return;
    var st = lastSide;
    if (kind === 'alerts' && !(st.alerts && st.alerts.length)) return;
    if (kind === 'todos' && !(st.todos && st.todos.length)) return;
    var body = document.createElement('div');
    body.className = 'sd-detail is-' + kind;
    var ctl = SIDE.create({
      onAdd: actions.todoAdd,
      onToggle: actions.todoToggle,
      onRename: actions.todoRename,
      onRemove: actions.todoRemove,
    });
    ctl.mount(body);
    ctl.update(st);
    detailCtl = ctl;
    detailKind = kind;
    var dlg = O.ui.openDialog({
      title: detailTitle(kind, st),
      body: body,
      width: 640,
      footer: [{ label: '关闭', primary: true, onClick: function () { dlg.close(); } }],
      onClose: function () {
        if (detailCtl === ctl) {
          detailCtl = null;
          detailKind = '';
          detailHandle = null;
        }
        ctl.destroy();
      },
    });
    detailHandle = dlg;
  }
  function render(opts) {
    if (!root || !actions) return;
    var p = actions.activeProject();
    if (!p) {
      UI.renderEmpty(root);
      if (filesCtl) filesCtl.refresh(null, null);
      return;
    }
    var data = storage.get() || {};
    var lc = LM.normalizeLifecycle(p.lifecycle, actions.templateOf());
    pruneCollapsed(p.id, lc);
    var today = LM.todayStr();
    UI.render(root, {
      project: p,
      lc: lc,
      summary: LM.summary(lc, today),
      collapsed: collapsed,
      today: today,
      zoom: zoomByProject[p.id] || 1,
    });
    if (opts && opts.ganttOnly) return;
    renderNav();
    renderSide(lc, today, data);
    if (filesCtl) filesCtl.refresh(p, lc);
  }
  // ---------------- 甘特横向无级缩放（Ctrl + 滚轮） ----------------
  function applyZoom(p, factor, dayIndex, cursorOffset) {
    zoomByProject[p.id] = factor;
    render({ ganttOnly: true });
    if (!root) return;
    var scrollEl = root.querySelector('.lc-scroll');
    var chart = root.querySelector('.lc-chart');
    if (!scrollEl || !chart) return;
    var newDayW = parseFloat(chart.style.getPropertyValue('--lc-day-w')) || 16;
    var labelW = parseFloat(chart.style.getPropertyValue('--lc-label-w')) || 252;
    var maxScroll = Math.max(0, scrollEl.scrollWidth - scrollEl.clientWidth);
    scrollEl.scrollLeft = ZOOM
      ? ZOOM.scrollLeftForAnchor({ dayIndex: dayIndex, newDayW: newDayW, labelW: labelW, cursorOffset: cursorOffset, maxScroll: maxScroll })
      : scrollEl.scrollLeft;
  }
  function flushZoom() {
    zoomRaf = 0;
    var pz = pendingZoom;
    pendingZoom = null;
    if (!pz || !root || !actions) return;
    var p = actions.activeProject();
    if (!p || p.id !== pz.pid) return;
    applyZoom(p, pz.factor, pz.dayIndex, pz.cursorOffset);
  }
  function onWheel(e) {
    if (!e.ctrlKey || !root) return;
    var scrollEl = e.target && e.target.closest ? e.target.closest('.lc-scroll') : null;
    if (!scrollEl || !root.contains(scrollEl)) return;
    e.preventDefault(); // 拦掉 Electron 页面整体缩放；只在甘特滚动区生效
    if (dragCtl && typeof dragCtl.isDragging === 'function' && dragCtl.isDragging()) return;
    var p = actions && actions.activeProject();
    if (!p) return;
    var cur = zoomByProject[p.id] || 1;
    if (pendingZoom && pendingZoom.pid === p.id) cur = pendingZoom.factor;
    var next = ZOOM ? ZOOM.nextFactor(cur, e.deltaY) : cur;
    if (next === cur) return;
    var chart = root.querySelector('.lc-chart');
    if (!chart) return;
    var labelW = parseFloat(chart.style.getPropertyValue('--lc-label-w')) || 252;
    var oldDayW = parseFloat(chart.style.getPropertyValue('--lc-day-w')) || 16;
    var sr = scrollEl.getBoundingClientRect();
    var cursorOffset = e.clientX - sr.left;
    var dayIndex = ZOOM
      ? ZOOM.anchorDayIndex({ cursorX: e.clientX, scrollLeft: scrollEl.scrollLeft, scrollRectLeft: sr.left, labelW: labelW, dayW: oldDayW })
      : 0;
    pendingZoom = { pid: p.id, factor: next, dayIndex: dayIndex, cursorOffset: cursorOffset };
    if (!zoomRaf) zoomRaf = requestAnimationFrame(flushZoom);
  }
  function resetZoom() {
    var p = actions && actions.activeProject();
    if (!p || !root) return;
    var cur = zoomByProject[p.id] || 1;
    if (cur === 1) return;
    var scrollEl = root.querySelector('.lc-scroll');
    var chart = root.querySelector('.lc-chart');
    if (!scrollEl || !chart) {
      zoomByProject[p.id] = 1;
      render();
      return;
    }
    var sr = scrollEl.getBoundingClientRect();
    var cursorOffset = scrollEl.clientWidth / 2;
    var labelW = parseFloat(chart.style.getPropertyValue('--lc-label-w')) || 252;
    var oldDayW = parseFloat(chart.style.getPropertyValue('--lc-day-w')) || 16;
    var dayIndex = ZOOM
      ? ZOOM.anchorDayIndex({ cursorX: sr.left + cursorOffset, scrollLeft: scrollEl.scrollLeft, scrollRectLeft: sr.left, labelW: labelW, dayW: oldDayW })
      : 0;
    applyZoom(p, 1, dayIndex, cursorOffset);
  }
  function onClick(e) {
    if (Date.now() < suppressClickUntil) return;
    var btn = e.target && e.target.closest ? e.target.closest('[data-act]') : null;
    if (!btn || !root.contains(btn) || !actions) return;
    var act = btn.dataset.act;
    var itemId = btn.dataset.item || '';
    var stageId = btn.dataset.stage || '';
    var groupId = btn.dataset.group || '';
    switch (act) {
      case 'open-project':
        WB.kernel.open('project');
        break;
      case 'stage-edit':
        actions.openStageDialog(stageId);
        break;
      case 'stage-add':
        actions.openStageDialog(null);
        break;
      case 'group-toggle':
        toggleGroup(groupId);
        break;
      case 'group-add-item':
        actions.openItemDialog(null, groupId);
        break;
      case 'group-edit':
        actions.openGroupDialog(groupId);
        break;
      case 'group-add':
        actions.openGroupDialog(null);
        break;
      case 'item-edit':
        actions.openItemDialog(itemId, '');
        break;
      case 'prog':
        actions.toggleDone(itemId);
        break;
      case 'zoom-reset':
        resetZoom();
        break;
      default:
        break;
    }
  }
  function bindDrag() {
    if (!window.WBLifecycleDrag) return;
    dragCtl = window.WBLifecycleDrag.attach(root, {
      // WBOverlay.suppressNextClick 由 lifecycle-drag 统一调用，这里只关模块级 click 时间窗
      onSuppress: function () {
        suppressClickUntil = Date.now() + 450;
      },
      onCommit: function (info) {
        if (actions) actions.commitDrag(info);
      },
    });
  }
  function bindPinUi() {
    if (!PINUI) return;
    pinCtl = PINUI.attach(root, {
      onDayClick: function (date) {
        if (actions) actions.openPinDialog(date);
      },
      onPinClick: function (date) {
        if (actions) actions.openPinDialog(date);
      },
      onPinMenu: function (date, e) {
        if (actions) actions.pinMenu(date, e);
      },
    });
  }
  /** 主机厂列表维护（全局 data.customers）：校验在 customers-model，成功由 store:changed 触发导航刷新 */
  function knownCustomers(data) {
    var names = Array.isArray(data && data.customers) ? data.customers.slice() : [];
    ((data && data.projects) || []).forEach(function (p) {
      if (p && typeof p.customer === 'string' && p.customer.trim()) names.push(p.customer);
    });
    return CUST.normalizeCustomers(names);
  }
  function addCustomer(name) {
    if (!CUST) return Promise.resolve({ ok: false, error: '主机厂模型未加载' });
    // 查重覆盖显式列表与项目里已在使用的主机厂名（同名分组已在导航出现，不能重复添加）
    var check = CUST.addCustomer(knownCustomers(storage.get()), name);
    if (!check.ok) return Promise.resolve({ ok: false, error: check.error });
    return storage
      .update(function (draft) { draft.customers = CUST.addCustomer(draft.customers, name).list; }, { source: 'home:customer-add' })
      .then(function (res) {
        if (res && !res.ok) return { ok: false, error: res.error || '添加失败' };
        return { ok: true };
      });
  }
  function openProjectInObsidian() {
    var p = storage.activeProject && storage.activeProject();
    if (!p) {
      O.ui.message({ title: '请先选择项目', text: '当前没有可打开的项目。' });
      return;
    }
    var b = window.WBKnowledgeBridge;
    if (!b || !b.available) {
      O.ui.message({ title: '记忆宫殿不可用', text: '当前环境未提供记忆宫殿桥接。' });
      return;
    }
    b.openProject(p.id).then(function (res) {
      if (res && res.ok) return;
      var text = (res && res.error) || '无法打开项目笔记';
      if (text === '请先设置记忆宫殿文件夹' || text === '请先设置知识库文件夹') text = '请先到左侧「记忆宫殿」页选择记忆宫殿文件夹。';
      O.ui.message({ title: '无法在 Obsidian 打开', text: text });
    });
  }
  function mountTopbarAction() {
    var host = document.getElementById('topbar-actions');
    if (!host || !ctx) return;
    topBtn = document.createElement('button');
    topBtn.type = 'button';
    topBtn.className = 'btn btn-sm';
    topBtn.id = 'home-open-obsidian';
    topBtn.textContent = '在 Obsidian 打开';
    topBtn.title = '打开当前项目的记忆宫殿笔记';
    topHandler = ctx.safe(openProjectInObsidian, 'home:open-obsidian');
    topBtn.addEventListener('click', topHandler);
    host.appendChild(topBtn);
  }
  function unmountTopbarAction() {
    if (topBtn) {
      if (topHandler) topBtn.removeEventListener('click', topHandler);
      if (topBtn.parentNode) topBtn.parentNode.removeChild(topBtn);
    }
    topBtn = null;
    topHandler = null;
  }
  function moveProjectCustomer(projectId, name) {
    if (!CUST) return Promise.resolve({ ok: false, error: '主机厂模型未加载' });
    var target = NAVM ? NAVM.cleanCustomer(name) : String(name || '').trim().slice(0, 20);
    if (!target || !projectId) return Promise.resolve({ ok: false, error: '主机厂名称无效' });
    return storage
      .update(
        function (draft) {
          var hit = null;
          (draft.projects || []).forEach(function (p) {
            if (p && p.id === projectId) hit = p;
          });
          if (!hit) throw new Error('项目不存在');
          hit.customer = target;
        },
        { source: 'home:project-customer' }
      )
      .then(function (res) {
        return res && res.ok ? { ok: true } : { ok: false, error: (res && res.error) || '保存失败' };
      });
  }
  function removeCustomer(name) {
    if (!CUST) return;
    storage
      .update(function (draft) { draft.customers = CUST.removeCustomer(draft.customers, name); }, { source: 'home:customer-remove' })
      .then(function (res) {
        if (res && !res.ok) O.ui.message({ title: '移除主机厂失败', text: res.error || '未知错误' });
      });
  }
  WB.register({
    id: 'home',
    title: '首页',
    order: 10,
    mount: function (moduleCtx) {
      ctx = moduleCtx;
      root = ctx.container;
      root.classList.add('mod-home');
      O.ui.closeTransient();
      suppressClickUntil = 0;
      actions = ACTIONS.create({
        onItemAdded: function (projectId, groupId) {
          collapsed[projectId + ':' + groupId] = false;
        },
        onRefresh: function () {
          render();
        },
      });
      handlers = {
        click: ctx.safe(onClick, 'home:click'),
        wheel: ctx.safe(onWheel, 'home:wheel'),
      };
      root.addEventListener('click', handlers.click);
      root.addEventListener('wheel', handlers.wheel, { passive: false });
      if (NAV) navCtl = NAV.create({ onSwitch: actions.switchProject, onAddCustomer: addCustomer, onRemoveCustomer: removeCustomer, onMoveProject: moveProjectCustomer });
      bindDrag();
      bindPinUi();
      filesCtl = FILES ? FILES.attach(root, {}) : null;
      if (SIDE) {
        sideCtl = SIDE.create({
          onAdd: actions.todoAdd,
          onToggle: actions.todoToggle,
          onRename: actions.todoRename,
          onRemove: actions.todoRemove,
          onOpenDetail: openDetail,
        });
      }
      bus.on(
        'store:changed',
        ctx.safe(function () {
          render();
        }, 'home:store-changed'),
        { owner: ctx.id }
      );
      bus.on(
        'kernel:module:entered',
        ctx.safe(function (m) {
          if (m && m.id === ctx.id) render();
        }, 'home:entered'),
        { owner: ctx.id }
      );
      mountTopbarAction();
      render();
      ctx.log('首页已挂载');
    },
    unmount: function () {
      unmountTopbarAction();
      if (dragCtl) {
        dragCtl.detach();
        dragCtl = null;
      }
      if (pinCtl) {
        pinCtl.detach();
        pinCtl = null;
      }
      if (detailCtl) {
        detailCtl.destroy();
        detailCtl = null;
        detailKind = '';
        detailHandle = null;
      }
      if (sideCtl) {
        sideCtl.destroy();
        sideCtl = null;
      }
      if (zoomRaf) {
        cancelAnimationFrame(zoomRaf);
        zoomRaf = 0;
      }
      pendingZoom = null;
      if (filesCtl) {
        filesCtl.destroy();
        filesCtl = null;
      }
      if (navCtl) {
        navCtl.destroy();
        navCtl = null;
      }
      if (O && O.ui) O.ui.closeTransient();
      if (root) {
        if (handlers) {
          root.removeEventListener('click', handlers.click);
          root.removeEventListener('wheel', handlers.wheel);
        }
        root.classList.remove('mod-home');
        root.innerHTML = '';
      }
      handlers = null;
      actions = null;
      suppressClickUntil = 0;
      root = null;
    },
  });
})();
