/**
 * 项目管理 · 版块表 / 顺序 / 显隐
 * ---------------------------------------------------------------
 * 交互：按住版块标题约 0.3 秒进入拖动，上下移动换位置，松手落盘。
 * 为什么用长按而不是直接拖：版块标题上还有「N 个标签」等文字，直接拖会和
 * 将来的点击需求打架；长按手势与右下角悬浮按钮（project/dock.js）保持一致。
 *
 * 边界：
 *   - 只读写 project.sections / sectionOrder / hiddenSections 与标签，不动文件
 *   - 写只走 Workbench.storage.update()（全应用唯一写入口）
 *   - 顺序 / 显隐口径统一交给 model（非法项过滤 + 缺项补齐），所以删版块 /
 *     加版块后旧数据不会把版块弄丢；老项目缺项目级字段时回退全局旧字段
 *
 * 对外：window.WBSections
 *   sections()                 当前项目的完整版块表
 *   order()                    当前生效的版块 id 顺序
 *   hidden()                   当前项目隐藏的版块 id
 *   save(ids)                  落盘顺序
 *   toggleHidden(id, visible)  落盘单项显隐
 *   attach(boardEl)            给一次渲染出来的 board 挂上长按拖动（每次 render 后调用）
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

  function data() {
    var st = storage();
    return st && st.get ? st.get() : null;
  }

  function findActive(draft) {
    if (!draft || !Array.isArray(draft.projects)) return null;
    return (
      draft.projects.find(function (p) {
        return p.id === draft.activeProjectId;
      }) ||
      draft.projects[0] ||
      null
    );
  }

  function activeProject() {
    var st = storage();
    if (st && typeof st.activeProject === 'function') return st.activeProject();
    return findActive(data());
  }

  /** 老的全局字段：只有项目里缺对应字段时才读，写入后不再更新它 */
  function legacy() {
    var d = data();
    return (d && d.settings && d.settings.project) || {};
  }

  function sections() {
    return M.listSections(activeProject());
  }

  function order() {
    return M.sectionOrderOf(activeProject(), legacy().sectionOrder);
  }

  function hidden() {
    return M.hiddenSectionsOf(activeProject(), legacy().hiddenSections);
  }

  /** 统一写路径：找不到当前项目就抛错（storage.update 只认抛错） */
  function updateProject(source, fn) {
    var st = storage();
    if (!st || typeof st.update !== 'function') return Promise.resolve({ ok: false });
    return st.update(function (draft) {
      var p = findActive(draft);
      if (!p) throw new Error('当前项目不存在');
      fn(p);
    }, { source: source });
  }

  function save(ids) {
    var next = (Array.isArray(ids) ? ids : []).slice();
    return updateProject('project:section-order', function (p) {
      p.sectionOrder = next;
    }).then(function (r) {
      // 项目索引里的版块顺序就是这个顺序：台账落盘成功才写索引，失败别把索引改成错的
      if (r && r.ok && root.WBProjectIndexSync) root.WBProjectIndexSync.sync();
      return r;
    });
  }

  function toggleHidden(id, visible) {
    var next = hidden().filter(function (x) {
      return x !== id;
    });
    if (!visible) next.push(id);
    return updateProject('project:section-hidden', function (p) {
      p.hiddenSections = next;
    });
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

  root.WBSections = {
    sections: sections,
    order: order,
    hidden: hidden,
    save: save,
    toggleHidden: toggleHidden,
    attach: attach,
    destroy: destroy,
  };
})(window);
