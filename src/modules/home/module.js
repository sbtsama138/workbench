/**
 * 首页模块：项目阶段甘特图（阶段条带 + 交付物行）
 * ---------------------------------------------------------------
 * 顶栏：项目切换 / 当前阶段（今天自动判定）/ 阶段序号 / 本阶段必须项交付数 / 添加阶段。
 * 甘特卡片：月份 + 日期刻度横向滚动；左侧固定列放阶段条带与交付物行，右侧按日期定位。
 * 交互：点阶段条带编辑名称与起止日期；拖动阶段条带重排（保留时长从最早开始日顺延）；
 *   点交付物分段循环三态（必须/可选/不需要）；点分段进度点循环进度；类别折叠与增删改。
 * 拖拽重排：事件委托沿用 click；拖放后调 WBOverlay.suppressNextClick 并以时间戳忽略 450ms 内误点击。
 * 写盘只走 ctx.storage.update()；弹窗走 WBOverlay，卸载时 closeTransient 收口。
 */
(function () {
  'use strict';
  var WB = window.Workbench;
  var bus = WB.bus;
  var storage = WB.storage;
  var LM = window.WBLifecycleModel;
  var UI = window.WBLifecycleUI;
  var DLG = window.WBLifecycleDialogs;
  var O = window.WBOverlay;
  var ctx = null;
  var root = null;
  var handlers = null;
  var collapsed = {}; // projectId:groupId -> true（仅会话内记忆）
  var dragStageId = '';
  var suppressClickUntil = 0;
  function activeProject() {
    return storage.activeProject();
  }
  function templateOf() {
    var data = storage.get();
    return (data && data.settings && data.settings.template16949) || LM.defaultTemplate16949();
  }
  /** 读当前项目的规范化生命周期副本（渲染用，不写盘） */
  function currentLc() {
    var p = activeProject();
    return p ? LM.normalizeLifecycle(p.lifecycle, templateOf()) : null;
  }
  function mutate(fn, source) {
    return storage
      .update(
        function (draft) {
          var p = draft.projects.find(function (x) {
            return x.id === draft.activeProjectId;
          });
          if (!p) throw new Error('当前项目不存在');
          var tpl = (draft.settings || {}).template16949;
          p.lifecycle = LM.normalizeLifecycle(p.lifecycle, tpl);
          fn(p, draft);
          p.lifecycle = LM.normalizeLifecycle(p.lifecycle, tpl);
        },
        { source: source || 'home:lifecycle' }
      )
      .then(function (res) {
        if (res && !res.ok) window.alert('保存失败：' + (res.error || '未知错误'));
        return res;
      });
  }
  function findDraftItem(p, itemId) {
    return p.lifecycle.items.find(function (it) {
      return it.id === itemId;
    });
  }
  // ---------------- 操作 ----------------
  function switchProject(id) {
    storage
      .update(
        function (draft) {
          if (!draft.projects.some(function (p) {
            return p.id === id;
          })) throw new Error('项目不存在');
          draft.activeProjectId = id;
        },
        { source: 'home:switch-project' }
      )
      .then(function (res) {
        if (res && !res.ok) window.alert('切换项目失败：' + (res.error || '未知错误'));
      });
  }
  function openProjectMenu(anchor) {
    var data = storage.get() || {};
    var list = Array.isArray(data.projects) ? data.projects : [];
    var activeId = data.activeProjectId;
    var items = list.map(function (p) {
      var cur = p.id === activeId;
      return {
        label: (cur ? '✓ ' : '　') + (p.name || '未命名项目'),
        onClick: function () {
          if (!cur) switchProject(p.id);
        },
      };
    });
    items.push({
      label: '管理项目（新建 / 删除）→',
      onClick: function () {
        WB.kernel.open('project');
      },
    });
    O.ui.dropdown(anchor, items);
  }
  function cycleReq(itemId, stageId) {
    mutate(function (p) {
      var it = findDraftItem(p, itemId);
      if (!it || !(stageId in it.req)) return;
      it.req[stageId] = LM.nextReq(it.req[stageId]);
    }, 'home:cell');
  }
  function cycleProg(itemId, stageId) {
    mutate(function (p) {
      var it = findDraftItem(p, itemId);
      if (!it || !(stageId in it.req) || it.req[stageId] === 'none') return;
      it.progress[stageId] = LM.nextProg(it.progress[stageId] || 'todo');
    }, 'home:progress');
  }
  function toggleGroup(groupId) {
    var p = activeProject();
    if (!p) return;
    var key = p.id + ':' + groupId;
    collapsed[key] = !collapsed[key];
    render();
  }
  function saveItem(itemId, data) {
    mutate(function (p) {
      var lc = p.lifecycle;
      if (itemId) {
        var it = findDraftItem(p, itemId);
        if (!it) return;
        it.name = data.name;
        it.desc = data.desc;
        if (lc.groups.some(function (g) { return g.id === data.groupId; })) it.groupId = data.groupId;
        return;
      }
      var gid = lc.groups.some(function (g) { return g.id === data.groupId; })
        ? data.groupId
        : lc.groups[0] && lc.groups[0].id;
      if (!gid) return;
      var curStage = LM.currentStage(lc, LM.todayStr());
      var curId = (curStage && curStage.id) || (lc.stages[0] && lc.stages[0].id);
      lc.items.push({
        id: storage.uid('li'),
        groupId: gid,
        name: data.name,
        desc: data.desc,
        req: LM.blankReq(lc, curId),
        progress: LM.blankProgress(lc),
      });
      collapsed[p.id + ':' + gid] = false;
    }, 'home:item-save');
  }
  function deleteItem(itemId) {
    mutate(function (p) {
      p.lifecycle.items = p.lifecycle.items.filter(function (it) {
        return it.id !== itemId;
      });
    }, 'home:item-delete');
  }
  function saveGroup(groupId, data) {
    mutate(function (p) {
      var lc = p.lifecycle;
      if (groupId) {
        var g = lc.groups.find(function (x) { return x.id === groupId; });
        if (!g) return;
        g.code = data.code;
        g.name = data.name;
        return;
      }
      lc.groups.push({ id: storage.uid('lg'), code: data.code, name: data.name });
    }, 'home:group-save');
  }
  function deleteGroup(groupId) {
    mutate(function (p) {
      p.lifecycle.groups = p.lifecycle.groups.filter(function (g) {
        return g.id !== groupId;
      });
      p.lifecycle.items = p.lifecycle.items.filter(function (it) {
        return it.groupId !== groupId;
      });
    }, 'home:group-delete');
  }
  function saveStage(stageId, data) {
    mutate(function (p) {
      var lc = p.lifecycle;
      if (stageId) {
        var s = lc.stages.find(function (x) { return x.id === stageId; });
        if (!s) return;
        s.name = data.name;
        s.start = data.start;
        s.end = data.end;
        return;
      }
      var id = storage.uid('ls');
      lc.stages.push({ id: id, name: data.name, start: data.start, end: data.end });
      lc.items.forEach(function (it) {
        it.req[id] = 'none';
        it.progress[id] = 'todo';
      });
    }, 'home:stage-save');
  }
  function deleteStage(stageId) {
    mutate(function (p) {
      var lc = p.lifecycle;
      if (lc.stages.length <= 1) return;
      var idx = lc.stages.findIndex(function (s) { return s.id === stageId; });
      if (idx < 0) return;
      lc.stages.splice(idx, 1);
      lc.items.forEach(function (it) {
        delete it.req[stageId];
        delete it.progress[stageId];
      });
    }, 'home:stage-delete');
  }
  /**
   * 拖拽重排：把 dragId 移到 targetId 的位置（向下拖落在目标之后，向上拖落在目标之前），
   * 再由 LM.reorderStages 保留各阶段原时长并从最早开始日依次顺延。
   */
  function moveStage(dragId, targetId) {
    if (!dragId || !targetId || dragId === targetId) return;
    var lc = currentLc();
    if (!lc) return;
    var ids = lc.stages.map(function (s) {
      return s.id;
    });
    var from = ids.indexOf(dragId);
    var to = ids.indexOf(targetId);
    if (from < 0 || to < 0 || from === to) return;
    var order = ids.slice();
    order.splice(from, 1);
    var at = order.indexOf(targetId);
    order.splice(from < to ? at + 1 : at, 0, dragId);
    mutate(function (p) {
      p.lifecycle.stages = LM.reorderStages(p.lifecycle.stages, order);
    }, 'home:stage-reorder');
  }
  // ---------------- 弹窗入口 ----------------
  function openItemDialog(itemId, defaultGroupId) {
    var lc = currentLc();
    if (!lc) return;
    var item = itemId
      ? lc.items.find(function (it) { return it.id === itemId; }) || null
      : null;
    if (itemId && !item) return;
    DLG.openItem({
      item: item,
      groups: lc.groups,
      defaultGroupId: defaultGroupId,
      onSave: function (data) {
        saveItem(item ? item.id : null, data);
      },
      onDelete: function () {
        deleteItem(item.id);
      },
    });
  }
  function openGroupDialog(groupId) {
    var lc = currentLc();
    if (!lc) return;
    var group = groupId
      ? lc.groups.find(function (g) { return g.id === groupId; }) || null
      : null;
    if (groupId && !group) return;
    var code = String.fromCharCode(65 + (lc.groups.length % 26));
    DLG.openGroup({
      group: group,
      defaultCode: code,
      onSave: function (data) {
        saveGroup(group ? group.id : null, data);
      },
      onDelete: function () {
        deleteGroup(group.id);
      },
    });
  }
  function openStageDialog(stageId) {
    var lc = currentLc();
    if (!lc) return;
    var stage = stageId
      ? lc.stages.find(function (s) { return s.id === stageId; }) || null
      : null;
    if (stageId && !stage) return;
    DLG.openStage({
      stage: stage,
      canDelete: lc.stages.length > 1,
      defaultRange: stage ? null : LM.nextStageRange(lc, LM.todayStr()),
      onSave: function (data) {
        saveStage(stage ? stage.id : null, data);
      },
      onDelete: function () {
        deleteStage(stage.id);
      },
    });
  }
  // ---------------- 渲染与事件 ----------------
  function render() {
    if (!root) return;
    var p = activeProject();
    if (!p) {
      UI.renderEmpty(root);
      return;
    }
    var lc = LM.normalizeLifecycle(p.lifecycle, templateOf());
    var today = LM.todayStr();
    UI.render(root, {
      project: p,
      lc: lc,
      summary: LM.summary(lc, today),
      collapsed: collapsed,
      today: today,
    });
  }
  function onClick(e) {
    if (Date.now() < suppressClickUntil) return;
    var btn = e.target && e.target.closest ? e.target.closest('[data-act]') : null;
    if (!btn || !root.contains(btn)) return;
    var act = btn.dataset.act;
    var itemId = btn.dataset.item || '';
    var stageId = btn.dataset.stage || '';
    var groupId = btn.dataset.group || '';
    switch (act) {
      case 'open-project':
        WB.kernel.open('project');
        break;
      case 'project-menu':
        openProjectMenu(btn);
        break;
      case 'stage-edit':
        openStageDialog(stageId);
        break;
      case 'stage-add':
        openStageDialog(null);
        break;
      case 'group-toggle':
        toggleGroup(groupId);
        break;
      case 'group-add-item':
        openItemDialog(null, groupId);
        break;
      case 'group-edit':
        openGroupDialog(groupId);
        break;
      case 'group-add':
        openGroupDialog(null);
        break;
      case 'item-edit':
        openItemDialog(itemId, '');
        break;
      case 'cell':
        cycleReq(itemId, stageId);
        break;
      case 'prog':
        cycleProg(itemId, stageId);
        break;
      default:
        break;
    }
  }
  // ---------------- 阶段拖拽排序（HTML5 DnD 委托） ----------------
  function rowOf(node) {
    return node && node.closest ? node.closest('[data-stage-row]') : null;
  }
  function clearDragMark() {
    if (!root) return;
    var marked = root.querySelectorAll('.is-dragover, .is-dragging');
    [].slice.call(marked).forEach(function (n) {
      n.classList.remove('is-dragover');
      n.classList.remove('is-dragging');
    });
  }
  function onDragStart(e) {
    var handle = e.target && e.target.closest ? e.target.closest('[data-drag-stage]') : null;
    if (!handle || !root.contains(handle)) return;
    dragStageId = handle.dataset.dragStage || '';
    var row = rowOf(handle);
    if (row) row.classList.add('is-dragging');
    if (e.dataTransfer) {
      e.dataTransfer.effectAllowed = 'move';
      try {
        e.dataTransfer.setData('text/plain', dragStageId);
      } catch (_) {
        /* 合成事件可能没有完整 dataTransfer */
      }
    }
  }
  function onDragOver(e) {
    if (!dragStageId) return;
    var row = rowOf(e.target);
    if (!row || !root.contains(row)) return;
    if (typeof e.preventDefault === 'function') e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
    if (!row.classList.contains('is-dragover')) {
      var prev = root.querySelectorAll('.is-dragover');
      [].slice.call(prev).forEach(function (n) {
        n.classList.remove('is-dragover');
      });
      row.classList.add('is-dragover');
    }
  }
  function resetDrag() {
    dragStageId = '';
    clearDragMark();
  }
  function onDrop(e) {
    var targetRow = rowOf(e.target);
    if (!dragStageId || !targetRow || !root.contains(targetRow)) {
      resetDrag();
      return;
    }
    if (typeof e.preventDefault === 'function') e.preventDefault();
    var dragId = dragStageId;
    var targetId = targetRow.dataset.stage || '';
    dragStageId = '';
    suppressClickUntil = Date.now() + 450;
    O.suppressNextClick(targetRow, 500);
    O.suppressNextClick(root, 500);
    clearDragMark();
    if (targetId && targetId !== dragId) moveStage(dragId, targetId);
  }
  function onDragEnd() {
    if (dragStageId) suppressClickUntil = Date.now() + 250;
    resetDrag();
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
      dragStageId = '';
      suppressClickUntil = 0;
      handlers = {
        click: ctx.safe(onClick, 'home:click'),
        dragstart: ctx.safe(onDragStart, 'home:dragstart'),
        dragover: ctx.safe(onDragOver, 'home:dragover'),
        drop: ctx.safe(onDrop, 'home:drop'),
        dragend: ctx.safe(onDragEnd, 'home:dragend'),
      };
      root.addEventListener('click', handlers.click);
      root.addEventListener('dragstart', handlers.dragstart);
      root.addEventListener('dragover', handlers.dragover);
      root.addEventListener('drop', handlers.drop);
      root.addEventListener('dragend', handlers.dragend);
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
      render();
      ctx.log('首页已挂载');
    },
    unmount: function () {
      if (O && O.ui) O.ui.closeTransient();
      if (root) {
        if (handlers) {
          root.removeEventListener('click', handlers.click);
          root.removeEventListener('dragstart', handlers.dragstart);
          root.removeEventListener('dragover', handlers.dragover);
          root.removeEventListener('drop', handlers.drop);
          root.removeEventListener('dragend', handlers.dragend);
        }
        clearDragMark();
        root.classList.remove('mod-home');
        root.innerHTML = '';
      }
      handlers = null;
      dragStageId = '';
      suppressClickUntil = 0;
      root = null;
    },
  });
})();
