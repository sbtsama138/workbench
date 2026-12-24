/**
 * 首页 · 数据写操作与弹窗入口（从 module.js 拆出；只做业务，不碰 DOM 渲染）
 * ---------------------------------------------------------------
 * 所有写盘只走 storage.update()：交付物/类别/阶段增删改、拖拽落盘、二态完成切换、
 * 日期 pin 新增/改名/完成/删除与右键菜单、全局待办增删改勾选、项目切换。
 * 弹窗统一走 lifecycle-dialogs.js（WBOverlay），写盘前经 normalizeLifecycle 规范化。
 * 对外：window.WBHomeActions = { create({ onItemAdded }) -> { activeProject, templateOf, currentLc, mutate,
 *   switchProject, toggleDone, commitDrag, openItemDialog, openGroupDialog, openStageDialog,
 *   openPinDialog, pinMenu, todoAdd, todoToggle, todoRename, todoRemove }；opts.onRefresh 供改期取消后刷新预览 */
(function (root) {
  'use strict';
  var WB = root.Workbench;
  var storage = WB.storage;
  var LM = root.WBLifecycleModel;
  var CHAIN = root.WBLifecycleChain;
  var DLG = root.WBLifecycleDialogs;
  var O = root.WBOverlay;
  var Pins = root.WBLifecyclePins;
  var Todos = root.WBLifecycleTodos;
  var REC = root.WBLifecycleRecord;

  function create(opts) {
    var o = opts || {};

    function activeProject() {
      return storage.activeProject();
    }
    function templateOf() {
      var data = storage.get();
      return (data && data.settings && data.settings.template16949) || LM.defaultTemplate16949();
    }
    /** 读当前项目的规范化生命周期副本（渲染/弹窗用，不写盘） */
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
          if (res && !res.ok) O.ui.message({ title: '保存失败', text: res.error || '未知错误' });
          return res;
        });
    }
    function findDraftItem(p, itemId) {
      return p.lifecycle.items.find(function (it) {
        return it.id === itemId;
      });
    }
    /** 链模块返回的新阶段日期按 id 映射回草稿（只写通过起止校验的项） */
    function applyStageRanges(lc, list) {
      var map = {};
      (list || []).forEach(function (r) {
        if (r && r.id) map[r.id] = r;
      });
      lc.stages.forEach(function (s) {
        var r = map[s.id];
        if (r && !LM.stageRangeError(r.start, r.end)) {
          s.start = r.start;
          s.end = r.end;
        }
      });
    }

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
          if (res && !res.ok) O.ui.message({ title: '切换项目失败', text: res.error || '未知错误' });
        });
    }
    /** 二态完成切换：done ⇄ todo（进行中/未开始由日期自动判定，不持久化 doing） */
    function toggleDone(itemId) {
      mutate(function (p) {
        var it = findDraftItem(p, itemId);
        if (!it) return;
        it.status = it.status === 'done' ? 'todo' : 'done';
        if (it.status === 'done') it.doneAt = REC.nowIso();
        else delete it.doneAt;
      }, 'home:status');
    }

    function writeItem(itemId, data, record) {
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
          if (record) it.reschedules = REC.appendReschedule(it.reschedules, record, 'item');
          return;
        }
        var gid = lc.groups.some(function (g) { return g.id === data.groupId; })
          ? data.groupId
          : lc.groups[0] && lc.groups[0].id;
        if (!gid) return;
        var def = LM.itemDefaults(lc);
        lc.items.push({
          id: storage.uid('li'), groupId: gid, name: data.name, desc: data.desc,
          start: data.start || def.start, end: data.end || def.end, status: 'todo',
        });
        if (typeof o.onItemAdded === 'function') o.onItemAdded(p.id, gid);
      }, 'home:item-save');
    }
    /** 已有交付物改期：先确认是否记录此次改期（记录 / 不记录 / 取消），取消不保存 */
    function saveItem(itemId, data) {
      if (LM.itemRangeError(data.start, data.end)) return;
      var lc = currentLc();
      var exist = itemId && lc ? lc.items.find(function (it) { return it.id === itemId; }) : null;
      if (exist && (exist.start !== data.start || exist.end !== data.end)) {
        DLG.confirmReschedule({
          kind: 'item', fromStart: exist.start, fromEnd: exist.end, toStart: data.start, toEnd: data.end,
        }).then(function (choice) {
          if (choice === 'cancel') return;
          var record = choice === 'record' ? REC.itemRecord(REC.nowIso(), exist.start, exist.end, data.start, data.end) : null;
          writeItem(itemId, data, record);
        });
        return;
      }
      writeItem(itemId, data, null);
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
    /** 弹窗改期结果：日期未变（仅改名/改色）只贴齐整链，不把原日期当改期去拉长前一阶段 */
    function stageChangeResult(stages, stage, data) {
      return data.start === stage.start && data.end === stage.end
        ? { stages: CHAIN.alignStages(stages), error: '' }
        : CHAIN.editStage(stages, stage.id, data.start, data.end);
    }
    function saveStage(stageId, data) {
      if (LM.stageRangeError(data.start, data.end)) return;
      mutate(function (p) {
        var lc = p.lifecycle;
        if (stageId) {
          var s = lc.stages.find(function (x) { return x.id === stageId; });
          if (!s) return;
          if (!CHAIN) {
            s.name = data.name;
            s.start = data.start;
            s.end = data.end;
            s.color = LM.normalizeColor(data.color, s.color);
            return;
          }
          var res = stageChangeResult(lc.stages, s, data);
          if (res.error) return;
          applyStageRanges(lc, res.stages);
          s.name = data.name;
          s.color = LM.normalizeColor(data.color, s.color);
          return;
        }
        var newId = storage.uid('ls');
        var color = LM.normalizeColor(data.color, LM.nextStageColor(lc));
        if (!CHAIN) {
          lc.stages.push({ id: newId, name: data.name, start: data.start, end: data.end, color: color });
          return;
        }
        var resAdd = CHAIN.addStage(lc.stages, { id: newId, start: data.start, end: data.end });
        if (resAdd.error || !resAdd.added) return;
        applyStageRanges(lc, resAdd.stages);
        lc.stages.push({
          id: newId,
          name: data.name,
          start: resAdd.added.start,
          end: resAdd.added.end,
          color: color,
        });
      }, 'home:stage-save');
    }
    function deleteStage(stageId) {
      mutate(function (p) {
        var lc = p.lifecycle;
        if (lc.stages.length <= 1) return;
        if (!lc.stages.some(function (s) { return s.id === stageId; })) return;
        if (!CHAIN) {
          lc.stages = lc.stages.filter(function (s) { return s.id !== stageId; });
          return;
        }
        var res = CHAIN.deleteStage(lc.stages, stageId);
        if (res.error) return;
        applyStageRanges(lc, res.stages);
        lc.stages = lc.stages.filter(function (s) { return s.id !== stageId; });
      }, 'home:stage-delete');
    }
    /** 拖拽改期落盘：阶段按链模块一次原子写回多阶段 / 交付物改期先确认是否记录，取消则刷新回原位 */
    function commitDrag(info) {
      if (!info || !info.kind || !info.id) return;
      if (info.kind === 'item') {
        var lc = currentLc();
        var exist = lc ? lc.items.find(function (it) { return it.id === info.id; }) : null;
        if (exist && (exist.start !== info.start || exist.end !== info.end)) {
          DLG.confirmReschedule({
            kind: 'item', fromStart: exist.start, fromEnd: exist.end, toStart: info.start, toEnd: info.end,
          }).then(function (choice) {
            if (choice === 'cancel') {
              if (typeof o.onRefresh === 'function') o.onRefresh();
              return;
            }
            mutate(function (p) {
              var it = findDraftItem(p, info.id);
              if (!it || LM.itemRangeError(info.start, info.end)) return;
              it.start = info.start;
              it.end = info.end;
              if (choice === 'record') {
                it.reschedules = REC.appendReschedule(it.reschedules, REC.itemRecord(REC.nowIso(), exist.start, exist.end, info.start, info.end), 'item');
              }
            }, 'home:drag-schedule');
          });
          return;
        }
      }
      mutate(function (p) {
        var lc2 = p.lifecycle;
        if (info.kind === 'stage') {
          if (Array.isArray(info.stages) && info.stages.length) {
            var map = {};
            var bad = false;
            info.stages.forEach(function (r) { if (r && r.id) map[r.id] = r; });
            lc2.stages.forEach(function (s) {
              var r = map[s.id];
              if (r && LM.stageRangeError(r.start, r.end)) bad = true;
            });
            if (bad) return;
            lc2.stages.forEach(function (s) {
              var r = map[s.id];
              if (r) { s.start = r.start; s.end = r.end; }
            });
            return;
          }
          var s2 = lc2.stages.find(function (x) { return x.id === info.id; });
          if (!s2 || LM.stageRangeError(info.start, info.end)) return;
          s2.start = info.start;
          s2.end = info.end;
        } else if (info.kind === 'item') {
          var it = findDraftItem(p, info.id);
          if (!it || LM.itemRangeError(info.start, info.end)) return;
          it.start = info.start;
          it.end = info.end;
        }
      }, 'home:drag-schedule');
    }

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
      var today = LM.todayStr();
      var next = !stage && CHAIN ? CHAIN.nextRange(lc.stages, today) : null;
      if (next && next.error) {
        O.ui.message(next.error);
        return;
      }
      var defaultRange = stage ? null : next ? { start: next.start, end: next.end } : LM.nextStageRange(lc, today);
      DLG.openStage({
        stage: stage,
        canDelete: lc.stages.length > 1,
        defaultRange: defaultRange,
        defaultColor: stage ? null : LM.nextStageColor(lc),
        validate: function (data) {
          if (!CHAIN) return '';
          var res = stage
            ? stageChangeResult(lc.stages, stage, data)
            : CHAIN.addStage(lc.stages, { id: '__new_stage__', start: data.start, end: data.end });
          return res.error || '';
        },
        onSave: function (data) {
          saveStage(stage ? stage.id : null, data);
        },
        onDelete: function () {
          deleteStage(stage.id);
        },
      });
    }

    // ---------------- 日期 pin ----------------
    function openPinDialog(date) {
      var lc = currentLc();
      if (!lc || !LM.isValidDate(date)) return;
      var pin = Pins.findPin(lc.pins, date);
      DLG.openPin({
        mode: pin ? 'edit' : 'add',
        date: date,
        pin: pin,
        validateDate: function (nextDate) {
          if (nextDate === date) return '';
          return Pins.findPin(lc.pins, nextDate) ? '该日期已有标记「' + Pins.findPin(lc.pins, nextDate).name + '」，请先处理原标记或换一个日期' : '';
        },
        onSave: function (data) {
          var name = data && data.name;
          var nextDate = (data && data.date) || date;
          if (!name) return;
          if (nextDate !== date) {
            DLG.confirmReschedule({ kind: 'pin', from: date, to: nextDate }).then(function (choice) {
              if (choice === 'cancel') return;
              mutate(function (p) {
                var record = choice === 'record' ? REC.pinRecord(REC.nowIso(), date, nextDate) : null;
                p.lifecycle.pins = Pins.movePin(p.lifecycle.pins || [], date, nextDate, record);
                if (name !== pin.name) {
                  var moved = Pins.findPin(p.lifecycle.pins, nextDate);
                  if (moved) p.lifecycle.pins = Pins.upsertPin(p.lifecycle.pins, Object.assign({}, moved, { name: name }));
                }
              }, 'home:pin-reschedule');
            });
            return;
          }
          mutate(function (p) {
            var cur = Pins.findPin(p.lifecycle.pins || [], date);
            var next = { date: date, name: name, done: cur ? cur.done === true : false };
            if (cur && cur.doneAt) next.doneAt = cur.doneAt;
            if (cur && cur.reschedules && cur.reschedules.length) next.reschedules = cur.reschedules.slice();
            p.lifecycle.pins = Pins.upsertPin(p.lifecycle.pins || [], next);
          }, pin ? 'home:pin-edit' : 'home:pin-add');
        },
        onDelete: function () {
          mutate(function (p) {
            p.lifecycle.pins = Pins.removePin(p.lifecycle.pins || [], date);
          }, 'home:pin-delete');
        },
      });
    }
    function setPinDone(date, done) {
      mutate(function (p) {
        p.lifecycle.pins = Pins.setPinDone(p.lifecycle.pins || [], date, done === true, done === true ? REC.nowIso() : '');
      }, 'home:pin-done');
    }
    function removePin(date) {
      mutate(function (p) {
        p.lifecycle.pins = Pins.removePin(p.lifecycle.pins || [], date);
      }, 'home:pin-delete');
    }
    function pinMenu(date, e) {
      var lc = currentLc();
      var pin = lc ? Pins.findPin(lc.pins, date) : null;
      if (!pin) return;
      if (!O || !O.ui || typeof O.ui.dropdown !== 'function') return;
      var x = e && typeof e.clientX === 'number' ? e.clientX : 0;
      var y = e && typeof e.clientY === 'number' ? e.clientY : 0;
      var isDone = pin.done === true;
      var applyDone = function (next) {
        if ((pin.done === true) === next) return;
        setPinDone(date, next);
      };
      O.ui.dropdown(null, [
        { label: '已完成', current: isDone, disabled: isDone, onClick: function () { applyDone(true); } },
        { label: '未完成', current: !isDone, disabled: !isDone, onClick: function () { applyDone(false); } },
        { label: '删除', danger: true, onClick: function () { removePin(date); } },
      ], { left: x, top: y });
    }

    // ---------------- 全局待办 ----------------
    function todoMutate(fn, source) {
      return storage
        .update(function (draft) {
          draft.todos = Todos.normalizeTodos(draft.todos);
          fn(draft);
          draft.todos = Todos.normalizeTodos(draft.todos);
        }, { source: source })
        .then(function (res) {
          if (res && !res.ok) O.ui.message({ title: '保存失败', text: res.error || '未知错误' });
          return res;
        });
    }
    function cleanTodoText(text) {
      return String(text === undefined || text === null ? '' : text).trim();
    }
    function todoAdd(text) {
      var t = cleanTodoText(text);
      if (!t) return Promise.resolve({ ok: false, error: '' });
      return todoMutate(function (d) {
        d.todos = Todos.addTodo(d.todos, t, storage.uid('td'), REC.nowIso());
      }, 'home:todo-add');
    }
    function todoToggle(id, done) {
      todoMutate(function (d) {
        d.todos = Todos.toggleTodo(d.todos, id, done, REC.nowIso());
      }, 'home:todo-toggle');
    }
    function todoRename(id, text) {
      var t = cleanTodoText(text);
      if (!t) return;
      todoMutate(function (d) {
        d.todos = Todos.renameTodo(d.todos, id, t);
      }, 'home:todo-rename');
    }
    function todoRemove(id) {
      todoMutate(function (d) {
        d.todos = Todos.removeTodo(d.todos, id);
      }, 'home:todo-remove');
    }

    return {
      activeProject: activeProject,
      templateOf: templateOf,
      currentLc: currentLc,
      mutate: mutate,
      switchProject: switchProject,
      toggleDone: toggleDone,
      commitDrag: commitDrag,
      openItemDialog: openItemDialog,
      openGroupDialog: openGroupDialog,
      openStageDialog: openStageDialog,
      openPinDialog: openPinDialog,
      pinMenu: pinMenu,
      todoAdd: todoAdd,
      todoToggle: todoToggle,
      todoRename: todoRename,
      todoRemove: todoRemove,
    };
  }

  root.WBHomeActions = { create: create };
})(window);
