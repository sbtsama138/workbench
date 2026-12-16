/**
 * 首页模块：项目阶段甘特图（时间轴表头阶段色块 + 交付物单条进度条）
 * ---------------------------------------------------------------
 * 顶栏：项目切换 / 当前阶段（今天自动判定）/ 阶段 x/N / 今天 / 添加阶段。
 * 甘特卡片：左侧固定列只放交付物类别与条目；右侧时间轴表头从上到下是阶段色块 + 月份 + 日期刻度，
 *   阶段色块与交付物连续条按日期定位，今天竖线贯穿全图。
 * 交互：点击阶段色块打开编辑弹窗（改名 / 起止日期 / 颜色 / 删除）；拖动色块平移或拖边缘改起止；
 *   点击交付物状态点循环整体进度 todo→doing→done；拖交付物条两端改起止、中段平移；
 *   类别折叠与增删改、交付物增删改；所有写盘只走 ctx.storage.update()。
 * 拖拽改期的 pointer 事件与预览在 home/lifecycle-drag.js；拖完用时间戳 + suppressNextClick 抑制误点击。
 * 弹窗走 WBOverlay，卸载时 closeTransient 收口。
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
  var dragCtl = null;
  var collapsed = {}; // projectId:groupId -> true（仅会话内记忆）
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
  function cycleStatus(itemId) {
    mutate(function (p) {
      var it = findDraftItem(p, itemId);
      if (!it) return;
      it.status = LM.nextProg(it.status || 'todo');
    }, 'home:status');
  }
  function toggleGroup(groupId) {
    var p = activeProject();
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
  function saveItem(itemId, data) {
    if (LM.itemRangeError(data.start, data.end)) return;
    mutate(function (p) {
      var lc = p.lifecycle;
      if (itemId) {
        var it = findDraftItem(p, itemId);
        if (!it) return;
        it.name = data.name;
        it.desc = data.desc;
        if (lc.groups.some(function (g) { return g.id === data.groupId; })) it.groupId = data.groupId;
        it.start = data.start;
        it.end = data.end;
        return;
      }
      var gid = lc.groups.some(function (g) { return g.id === data.groupId; })
        ? data.groupId
        : lc.groups[0] && lc.groups[0].id;
      if (!gid) return;
      var def = LM.itemDefaults(lc);
      lc.items.push({
        id: storage.uid('li'),
        groupId: gid,
        name: data.name,
        desc: data.desc,
        start: data.start || def.start,
        end: data.end || def.end,
        status: 'todo',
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
    if (LM.stageRangeError(data.start, data.end)) return;
    mutate(function (p) {
      var lc = p.lifecycle;
      if (stageId) {
        var s = lc.stages.find(function (x) { return x.id === stageId; });
        if (!s) return;
        s.name = data.name;
        s.start = data.start;
        s.end = data.end;
        s.color = LM.normalizeColor(data.color, s.color);
        return;
      }
      lc.stages.push({
        id: storage.uid('ls'),
        name: data.name,
        start: data.start,
        end: data.end,
        color: LM.normalizeColor(data.color, LM.nextStageColor(lc)),
      });
    }, 'home:stage-save');
  }
  function deleteStage(stageId) {
    mutate(function (p) {
      var lc = p.lifecycle;
      if (lc.stages.length <= 1) return;
      if (!lc.stages.some(function (s) { return s.id === stageId; })) return;
      lc.stages = lc.stages.filter(function (s) { return s.id !== stageId; });
    }, 'home:stage-delete');
  }
  /** 拖拽改期落盘：阶段 / 交付物只改起止日期，不联动对方 */
  function commitDrag(info) {
    if (!info || !info.kind || !info.id) return;
    mutate(function (p) {
      var lc = p.lifecycle;
      if (info.kind === 'stage') {
        var s = lc.stages.find(function (x) { return x.id === info.id; });
        if (!s || LM.stageRangeError(info.start, info.end)) return;
        s.start = info.start;
        s.end = info.end;
      } else if (info.kind === 'item') {
        var it = findDraftItem(p, info.id);
        if (!it || LM.itemRangeError(info.start, info.end)) return;
        it.start = info.start;
        it.end = info.end;
      }
    }, 'home:drag-schedule');
  }
  // ---------------- 弹窗入口 ----------------
  function openItemDialog(itemId, defaultGroupId) {
    var lc = currentLc();
    if (!lc) return;
    var item = itemId ? lc.items.find(function (it) { return it.id === itemId; }) || null : null;
    if (itemId && !item) return;
    DLG.openItem({
      item: item,
      groups: lc.groups,
      defaultGroupId: defaultGroupId,
      defaultRange: item ? null : LM.itemDefaults(lc),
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
    var group = groupId ? lc.groups.find(function (g) { return g.id === groupId; }) || null : null;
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
    var stage = stageId ? lc.stages.find(function (s) { return s.id === stageId; }) || null : null;
    if (stageId && !stage) return;
    DLG.openStage({
      stage: stage,
      canDelete: lc.stages.length > 1,
      defaultRange: stage ? null : LM.nextStageRange(lc, LM.todayStr()),
      defaultColor: stage ? null : LM.nextStageColor(lc),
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
    pruneCollapsed(p.id, lc);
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
      case 'prog':
        cycleStatus(itemId);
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
      onCommit: commitDrag,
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
      handlers = {
        click: ctx.safe(onClick, 'home:click'),
      };
      root.addEventListener('click', handlers.click);
      bindDrag();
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
      if (dragCtl) {
        dragCtl.detach();
        dragCtl = null;
      }
      if (O && O.ui) O.ui.closeTransient();
      if (root) {
        if (handlers) root.removeEventListener('click', handlers.click);
        root.classList.remove('mod-home');
        root.innerHTML = '';
      }
      handlers = null;
      suppressClickUntil = 0;
      root = null;
    },
  });
})();
