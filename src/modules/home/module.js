/**
 * 首页模块：项目阶段生命线 + 交付物泳道矩阵
 * ---------------------------------------------------------------
 * 替代原工作流画布：顶部横向阶段（可自定义）组成生命线，下方按类别分组的
 * 交付物泳道与阶段列严格对齐；当前阶段整列高亮成光带。
 * 写盘只走 ctx.storage.update()；弹窗走 WBOverlay，卸载时 closeTransient 收口。
 *
 * 交互：
 *   - 点阶段节点 → 设为当前阶段；⋯ → 改名 / 删除
 *   - 点格子 → 必须 / 可选 / 不需要 三态循环
 *   - 当前阶段必须·可选项右下进度点 → 未开始 / 进行中 / 已交付 循环
 *   - 点交付物名 → 编辑名称 / 描述 / 所属类别 / 删除
 *   - 组头 → 折叠、添加交付物、编辑类别；底部 → 添加类别；顶栏 → 添加阶段、切换项目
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
  var clickHandler = null;
  var collapsed = {}; // projectId:groupId -> true（仅会话内记忆）

  function activeProject() {
    return storage.activeProject();
  }

  function templateOf() {
    var data = storage.get();
    return (data && data.settings && data.settings.deliverableTemplate) || LM.defaultTemplate();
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
          p.lifecycle = LM.normalizeLifecycle(p.lifecycle, (draft.settings || {}).deliverableTemplate);
          fn(p, draft);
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

  function setStage(stageId) {
    mutate(function (p) {
      var lc = p.lifecycle;
      if (lc.stages.some(function (s) { return s.id === stageId; })) lc.currentStageId = stageId;
    }, 'home:stage-current');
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
      var lc = p.lifecycle;
      if (stageId !== lc.currentStageId) return;
      var it = findDraftItem(p, itemId);
      if (!it || it.req[stageId] === 'none') return;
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
      lc.items.push({
        id: storage.uid('li'),
        groupId: gid,
        name: data.name,
        desc: data.desc,
        req: LM.blankReq(lc, lc.currentStageId),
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
        if (s) s.name = data.name;
        return;
      }
      var id = storage.uid('ls');
      lc.stages.push({ id: id, name: data.name });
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
      if (lc.currentStageId === stageId) {
        lc.currentStageId = lc.stages[Math.min(idx, lc.stages.length - 1)].id;
      }
    }, 'home:stage-delete');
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
    UI.render(root, {
      project: p,
      lc: lc,
      summary: LM.summary(lc),
      collapsed: collapsed,
    });
  }

  function onClick(e) {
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
      case 'stage-current':
        setStage(stageId);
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

  WB.register({
    id: 'home',
    title: '首页',
    order: 10,

    mount: function (moduleCtx) {
      ctx = moduleCtx;
      root = ctx.container;
      root.classList.add('mod-home');
      O.ui.closeTransient();
      clickHandler = ctx.safe(onClick, 'home:click');
      root.addEventListener('click', clickHandler);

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
        if (clickHandler) root.removeEventListener('click', clickHandler);
        root.classList.remove('mod-home');
        root.innerHTML = '';
      }
      clickHandler = null;
      root = null;
    },
  });
})();
