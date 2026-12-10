/**
 * 项目管理 · 版块排序
 * ---------------------------------------------------------------
 * 交互：按住版块标题约 0.3 秒进入拖动，上下移动换位置，松手落盘。
 * 为什么用长按而不是直接拖：版块标题上还有「N 个标签」等文字，直接拖会和
 * 将来的点击需求打架；长按手势与右下角悬浮按钮（project/dock.js）保持一致。
 *
 * 边界：
 *   - 只读写 settings.project.sectionOrder 这一个字段，不动标签与项目数据
 *   - 写只走 Workbench.storage.update()（全应用唯一写入口）
 *   - 顺序口径统一交给 model.normalizeSectionOrder（非法项过滤 + 缺项补齐），
 *     所以删版块 / 加版块后旧顺序不会把版块弄丢
 *
 * 对外：window.WBSections
 *   order()            当前生效的版块 id 顺序
 *   attach(boardEl)    给一次渲染出来的 board 挂上长按拖动（每次 render 后调用）
 */
(function (root) {
  'use strict';
  var M = root.WBProjectModel;

  var HOLD_MS = 320;
  var DRAG_CLASS = 'is-sorting';

  var holdTimer = 0;
  var drag = null;

  function storage() {
    return root.Workbench && root.Workbench.storage;
  }

  /** 当前顺序：读不到 / 缺字段时回退到 model 里的声明顺序 */
  function order() {
    var st = storage();
    var data = st && st.get ? st.get() : null;
    var sp = (data && data.settings && data.settings.project) || {};
    return M.normalizeSectionOrder(sp.sectionOrder);
  }

  function save(ids) {
    var st = storage();
    if (!st || typeof st.update !== 'function') return;
    st.update(function (draft) {
      if (!draft.settings) draft.settings = {};
      if (!draft.settings.project) draft.settings.project = { dockOrder: [], hiddenSections: [] };
      draft.settings.project.sectionOrder = ids.slice();
    }, { source: 'project:section-order' });
  }

  function sectionsOf(boardEl) {
    return Array.prototype.slice.call(boardEl.querySelectorAll('.proj-sec'));
  }

  function idsOf(boardEl) {
    return sectionsOf(boardEl).map(function (sec) {
      return sec.dataset.section;
    });
  }

  function clearHold() {
    if (holdTimer) clearTimeout(holdTimer);
    holdTimer = 0;
  }

  /** 指针位置落在哪一段：与「其它版块」的中线比，决定插到谁前面 */
  function reorderAt(clientY) {
    if (!drag) return;
    var boardEl = drag.board;
    var sec = drag.sec;
    var others = sectionsOf(boardEl).filter(function (s) {
      return s !== sec;
    });
    var next = null;
    for (var i = 0; i < others.length; i++) {
      var r = others[i].getBoundingClientRect();
      if (clientY < r.top + r.height / 2) {
        next = others[i];
        break;
      }
    }
    if (next) {
      if (sec.nextElementSibling !== next) boardEl.insertBefore(sec, next);
    } else if (boardEl.lastElementChild !== sec) {
      boardEl.appendChild(sec);
    }
  }

  function onMove(e) {
    if (!drag) return;
    e.preventDefault();
    reorderAt(e.clientY);
  }

  function finish(commit) {
    clearHold();
    if (!drag) return;
    var boardEl = drag.board;
    drag.sec.classList.remove(DRAG_CLASS);
    document.body.classList.remove(DRAG_CLASS);
    drag = null;
    document.removeEventListener('pointermove', onMove, true);
    document.removeEventListener('pointerup', onUp, true);
    document.removeEventListener('pointercancel', onCancel, true);
    if (!commit) return;
    var ids = idsOf(boardEl).filter(Boolean);
    if (!ids.length) return;
    if (JSON.stringify(ids) === JSON.stringify(order())) return;
    save(ids);
  }

  function onUp() {
    finish(true);
  }

  function onCancel() {
    finish(false);
  }

  function beginDrag(boardEl, sec, clientY) {
    drag = { board: boardEl, sec: sec };
    sec.classList.add(DRAG_CLASS);
    document.body.classList.add(DRAG_CLASS);
    document.addEventListener('pointermove', onMove, true);
    document.addEventListener('pointerup', onUp, true);
    document.addEventListener('pointercancel', onCancel, true);
    if (typeof clientY === 'number') reorderAt(clientY);
  }

  function bindHead(boardEl, sec) {
    var head = sec.querySelector('.proj-sec-head');
    if (!head || head.dataset.sortBound) return;
    head.dataset.sortBound = '1';
    head.title = '按住可拖动，调整版块顺序';

    head.addEventListener('pointerdown', function (e) {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      // 标题行将来若放了按钮，别把点击吃掉
      var hit = e.target;
      if (hit && hit.closest && hit.closest('button,a,input,select,textarea')) return;
      clearHold();
      var y = e.clientY;
      holdTimer = setTimeout(function () {
        holdTimer = 0;
        beginDrag(boardEl, sec, y);
      }, HOLD_MS);
    });

    head.addEventListener('pointerup', clearHold);
    head.addEventListener('pointercancel', clearHold);
    head.addEventListener('pointerleave', function () {
      if (!drag) clearHold();
    });
  }

  /** 每次 board 渲染后调用；节点是新建的，绑定标记跟着节点走，不会重复挂 */
  function attach(boardEl) {
    if (!boardEl) return;
    sectionsOf(boardEl).forEach(function (sec) {
      bindHead(boardEl, sec);
    });
  }

  function destroy() {
    clearHold();
    finish(false);
  }

  root.WBSections = { order: order, attach: attach, destroy: destroy };
})(window);
