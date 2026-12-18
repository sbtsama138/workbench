/**
 * 首页 · 甘特条拖拽改期（pointer events；只做 DOM 预览，不读写 storage）
 * ---------------------------------------------------------------
 * 拖动对象：时间轴表头上的阶段色块（data-drag-kind="stage"）与交付物连续条（"item"）。
 * 模式由按下位置决定：按在 [data-edge="start"] 改开始、[data-edge="end"] 改结束，其余按中段整体平移。
 * 交付物纯计算由 WBLifecycleModel.dragRange 完成（按天吸附、最短 1 天、1970–2100、跨度 ≤3660 天）；
 * 阶段纯计算由 WBLifecycleChain.dragStages 完成（链式互换：右移越过阈值与后续阶段互换、左移越过阈值磁吸交换、
 * 左右缘改期联动前序 / 后续阶段），预览时同步刷新所有受影响阶段色块的位置、宽度与 data-start/end。
 * 拖动过程中只改元素样式预览并加 is-dragging；pointerup 才回调 onCommit 让模块一次落盘（阶段一次提交多阶段）。
 * 一旦越过拖动阈值（everMoved）或日期变化，松手都回调 onSuppress 并调用 WBOverlay.suppressNextClick，
 * 让紧随其后的 click 被抑制（即使拖回原点或被 1970/2100 边界 clamp、日期未变也不误开编辑弹窗）；
 * 取消 / 未变时全部还原到按下前位置。记录 pointerId，其它指针的 move/up/cancel 一律忽略。
 * 状态点 .lc-prog 不进入拖拽，走点击二态切换（未完成 ⇄ 已完成）。
 * 对外：window.WBLifecycleDrag = { attach(rootEl, { onCommit, onSuppress }) → { detach() } }
 */
(function (root) {
  'use strict';
  var LM = root.WBLifecycleModel;
  var CHAIN = root.WBLifecycleChain;
  var O = root.WBOverlay;
  var DRAGGING_CLASS = 'is-dragging';
  var DRAG_THRESHOLD = 4; // 越过该像素位移即视为拖动（即使最终拖回原点或边界 clamp）

  function px(v) {
    return (Math.round(Number(v) * 100) / 100 || 0) + 'px';
  }

  function attach(rootEl, opts) {
    var o = opts || {};
    var drag = null;
    var docBound = false;

    function chartOf() {
      return rootEl.querySelector('.lc-chart');
    }
    function dayWidthOf(chart) {
      var v = parseFloat(getComputedStyle(chart).getPropertyValue('--lc-day-w'));
      if (!(v > 0)) v = parseFloat(chart.style.getPropertyValue('--lc-day-w'));
      return v > 0 ? v : 16;
    }
    function xOf(tlStart, date, dayW) {
      var n = LM.daysBetween(tlStart, date);
      return isNaN(n) ? 0 : n * dayW;
    }
    function widthOf(dateA, dateB, dayW) {
      var n = LM.daysBetween(dateA, dateB);
      return (isNaN(n) ? 1 : Math.max(1, n + 1)) * dayW;
    }
    function placeEl(el, d, start, end) {
      if (!el) return;
      el.style.left = px(xOf(d.tlStart, start, d.dayW));
      el.style.width = px(widthOf(start, end, d.dayW));
      if (el.dataset && el.dataset.start !== undefined) el.dataset.start = start;
      if (el.dataset && el.dataset.end !== undefined) el.dataset.end = end;
    }
    function stageNodes() {
      var map = {};
      var nodes = rootEl.querySelectorAll('[data-drag-kind="stage"]');
      for (var i = 0; i < nodes.length; i++) {
        var id = nodes[i].dataset.stage;
        if (id) map[id] = nodes[i];
      }
      return map;
    }
    function readStages() {
      var out = [];
      var nodes = rootEl.querySelectorAll('[data-drag-kind="stage"]');
      for (var i = 0; i < nodes.length; i++) {
        var n = nodes[i];
        if (n.dataset.stage && LM.isValidDate(n.dataset.start) && LM.isValidDate(n.dataset.end) && n.dataset.end >= n.dataset.start) {
          out.push({ id: n.dataset.stage, start: n.dataset.start, end: n.dataset.end });
        }
      }
      return out;
    }
    function applyStageList(d, list) {
      for (var i = 0; i < list.length; i++) {
        placeEl(d.stageEls[list[i].id], d, list[i].start, list[i].end);
      }
    }
    function findRange(list, id) {
      for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
      return null;
    }
    function applyPreview(d) {
      if (d.kind === 'stage') {
        applyStageList(d, d.previewStages);
        return;
      }
      placeEl(d.el, d, d.preview.start, d.preview.end);
    }
    function revertPreview(d) {
      if (d.kind === 'stage') {
        applyStageList(d, d.origStages);
        return;
      }
      placeEl(d.el, d, d.origStart, d.origEnd);
    }

    function onPointerDown(e) {
      if (drag) return;
      if (e.pointerType === 'mouse' && e.button !== undefined && e.button !== 0) return;
      var target = e.target;
      if (!target || !target.closest) return;
      if (target.closest('.lc-prog')) return; // 状态点走点击二态切换
      var block = target.closest('[data-drag-kind]');
      if (!block || !rootEl.contains(block)) return;
      var chart = chartOf();
      var tlStart = chart ? chart.dataset.tlStart : '';
      var kind = block.dataset.dragKind;
      var id = kind === 'stage' ? block.dataset.stage : block.dataset.item;
      var start = block.dataset.start || '';
      var end = block.dataset.end || '';
      if (!tlStart || !id || !LM.isValidDate(start) || !LM.isValidDate(end) || end < start) return;
      if (kind === 'stage' && !CHAIN) return;
      var edge = target.closest('[data-edge]');
      var mode = edge && (edge.dataset.edge === 'start' || edge.dataset.edge === 'end') ? edge.dataset.edge : 'move';
      drag = {
        kind: kind,
        id: id,
        mode: mode,
        el: block,
        origStart: start,
        origEnd: end,
        startX: e.clientX,
        pointerId: e.pointerId,
        dayW: dayWidthOf(chart),
        tlStart: tlStart,
        preview: { start: start, end: end },
        everMoved: false,
        origStages: null,
        stageEls: null,
        resultStages: null,
        previewStages: null,
        changed: false,
      };
      if (kind === 'stage') {
        drag.origStages = readStages();
        drag.stageEls = stageNodes();
        drag.resultStages = drag.origStages.map(function (s) {
          return { id: s.id, start: s.start, end: s.end };
        });
        drag.previewStages = drag.resultStages;
        if (!drag.origStages.length) {
          drag = null;
          return;
        }
      }
      block.classList.add(DRAGGING_CLASS);
      if (typeof block.setPointerCapture === 'function' && e.pointerId !== undefined) {
        try {
          block.setPointerCapture(e.pointerId);
        } catch (_) {
          // 合成事件 / 指针已失效时忽略
        }
      }
      bindDoc();
    }

    function onMove(e) {
      if (!drag) return;
      if (drag.pointerId !== undefined && e.pointerId !== drag.pointerId) return;
      var dx = e.clientX - drag.startX;
      if (!drag.everMoved && Math.abs(dx) >= DRAG_THRESHOLD) drag.everMoved = true;
      var deltaDays = Math.round(dx / drag.dayW);
      if (drag.kind === 'stage') {
        var res = CHAIN.dragStages(drag.origStages, drag.id, drag.mode, deltaDays);
        drag.resultStages = res.stages;
        drag.previewStages = res.preview || res.stages;
        drag.changed = !!res.changed;
      } else {
        var itemRes = LM.dragRange({ start: drag.origStart, end: drag.origEnd }, drag.mode, deltaDays);
        drag.preview = { start: itemRes.start, end: itemRes.end };
      }
      applyPreview(drag);
      if (typeof e.preventDefault === 'function') e.preventDefault();
    }

    function finish(commit) {
      if (!drag) return;
      var d = drag;
      drag = null;
      unbindDoc();
      d.el.classList.remove(DRAGGING_CLASS);
      try {
        if (d.el.releasePointerCapture && d.pointerId !== undefined) d.el.releasePointerCapture(d.pointerId);
      } catch (_) {
        // 未实际捕获或指针已失效时忽略
      }
      var changed;
      if (d.kind === 'stage') changed = !!d.changed;
      else changed = d.preview.start !== d.origStart || d.preview.end !== d.origEnd;
      var suppress = d.everMoved || changed;
      if (!commit || !changed) revertPreview(d);
      if (!commit) return;
      if (suppress) {
        // 先抑制点击再提交：click 在 pointerup 之后同步派发
        if (typeof o.onSuppress === 'function') o.onSuppress(d.el);
        if (O && typeof O.suppressNextClick === 'function') {
          O.suppressNextClick(d.el, 500);
          O.suppressNextClick(rootEl, 500);
        }
      }
      if (changed && typeof o.onCommit === 'function') {
        if (d.kind === 'stage') {
          var r = findRange(d.resultStages, d.id) || { start: d.origStart, end: d.origEnd };
          o.onCommit({ kind: d.kind, id: d.id, start: r.start, end: r.end, stages: d.resultStages, moved: true });
        } else {
          o.onCommit({ kind: d.kind, id: d.id, start: d.preview.start, end: d.preview.end, moved: true });
        }
      }
    }
    function onUp(e) {
      if (!drag) return;
      if (drag.pointerId !== undefined && e.pointerId !== drag.pointerId) return;
      if (typeof e.preventDefault === 'function') e.preventDefault();
      finish(true);
    }
    function onCancel(e) {
      if (!drag) return;
      if (e && drag.pointerId !== undefined && e.pointerId !== drag.pointerId) return;
      finish(false);
    }
    function bindDoc() {
      if (docBound) return;
      docBound = true;
      document.addEventListener('pointermove', onMove, true);
      document.addEventListener('pointerup', onUp, true);
      document.addEventListener('pointercancel', onCancel, true);
    }
    function unbindDoc() {
      if (!docBound) return;
      docBound = false;
      document.removeEventListener('pointermove', onMove, true);
      document.removeEventListener('pointerup', onUp, true);
      document.removeEventListener('pointercancel', onCancel, true);
    }

    rootEl.addEventListener('pointerdown', onPointerDown);
    return {
      detach: function () {
        if (drag) finish(false);
        unbindDoc();
        rootEl.removeEventListener('pointerdown', onPointerDown);
      },
      isDragging: function () {
        return !!drag;
      },
    };
  }

  root.WBLifecycleDrag = { attach: attach };
})(window);
