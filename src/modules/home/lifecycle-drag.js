/**
 * 首页 · 甘特条拖拽改期（pointer events；只做 DOM 预览，不读写 storage）
 * ---------------------------------------------------------------
 * 拖动对象：时间轴表头上的阶段色块（data-drag-kind="stage"）与交付物连续条（"item"）。
 * 模式由按下位置决定：按在 [data-edge="start"] 改开始、[data-edge="end"] 改结束，其余按中段整体平移。
 * 纯计算由 WBLifecycleModel.dragRange 完成（按天吸附、最短 1 天、1970–2100、跨度 ≤3660 天）。
 * 拖动过程中只改元素的 left/width 预览并加 is-dragging；pointerup 才回调 onCommit 让模块一次落盘。
 * 一旦越过拖动阈值（everMoved）或日期变化，松手都回调 onSuppress 并调用 WBOverlay.suppressNextClick，
 * 让紧随其后的 click 被抑制（即使拖回原点或被 1970/2100 边界 clamp、日期未变也不误开编辑弹窗）；
 * 只有起止日期实际变化才提交落盘。记录 pointerId，其它指针的 move/up/cancel 一律忽略。
 * 状态点 .lc-prog 不进入拖拽，走点击循环。
 * 对外：window.WBLifecycleDrag = { attach(rootEl, { onCommit, onSuppress }) → { detach() } }
 */
(function (root) {
  'use strict';
  var LM = root.WBLifecycleModel;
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
    function applyPreview(d) {
      d.el.style.left = px(xOf(d.tlStart, d.preview.start, d.dayW));
      d.el.style.width = px(widthOf(d.preview.start, d.preview.end, d.dayW));
    }
    function revertPreview(d) {
      d.el.style.left = px(xOf(d.tlStart, d.origStart, d.dayW));
      d.el.style.width = px(widthOf(d.origStart, d.origEnd, d.dayW));
    }

    function onPointerDown(e) {
      if (drag) return;
      if (e.pointerType === 'mouse' && e.button !== undefined && e.button !== 0) return;
      var target = e.target;
      if (!target || !target.closest) return;
      if (target.closest('.lc-prog')) return; // 状态点走点击循环
      var block = target.closest('[data-drag-kind]');
      if (!block || !rootEl.contains(block)) return;
      var chart = chartOf();
      var tlStart = chart ? chart.dataset.tlStart : '';
      var kind = block.dataset.dragKind;
      var id = kind === 'stage' ? block.dataset.stage : block.dataset.item;
      var start = block.dataset.start || '';
      var end = block.dataset.end || '';
      if (!tlStart || !id || !LM.isValidDate(start) || !LM.isValidDate(end) || end < start) return;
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
      };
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
      var res = LM.dragRange({ start: drag.origStart, end: drag.origEnd }, drag.mode, deltaDays);
      drag.preview = { start: res.start, end: res.end };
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
      var changed = d.preview.start !== d.origStart || d.preview.end !== d.origEnd;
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
        o.onCommit({ kind: d.kind, id: d.id, start: d.preview.start, end: d.preview.end, moved: true });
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
