/**
 * 左侧功能导航栏排序 · 交互层
 * ---------------------------------------------------------------
 *  - 按住任意导航项上下拖动：4px 起拖阈值，拖动时该项浮起、其他项让位、插入线指示落点；
 *    松手落到目标位置并立即保存；Esc / 拖回原位取消；拖完吞掉这一次点击不误切页。
 *  - 右键菜单：上移 / 下移 / 恢复默认顺序（首项不能上移、末项不能下移，置灰）。
 *  - 保存走唯一写入口 WB.storage.update（只写 settings.navOrder），失败回滚并提示。
 * 不改模块加载与启动顺序；启动仍默认进入首页。
 */
(function (root) {
  'use strict';

  var WB = root.Workbench;
  var NO = root.WBNavOrder;
  if (!WB || !NO) return;

  var DRAG_THRESHOLD = 4;
  var navEl = null;
  var drag = null;
  var suppressClickUntil = 0;
  var toastTimer = null;

  function navItems() {
    return navEl ? Array.prototype.slice.call(navEl.querySelectorAll('.nav-item')) : [];
  }

  function currentIds() {
    return navItems().map(function (b) {
      return b.dataset.id;
    });
  }

  function defaultIds() {
    var k = WB.kernel;
    if (k && typeof k.defaultOrder === 'function') return k.defaultOrder();
    return currentIds();
  }

  function toast(text) {
    var node = document.querySelector('.nav-reorder-toast');
    if (!node) {
      node = document.createElement('div');
      node.className = 'nav-reorder-toast';
      node.setAttribute('role', 'status');
      document.body.appendChild(node);
    }
    node.textContent = text;
    node.hidden = false;
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      node.hidden = true;
    }, 2400);
  }

  function revert(prev) {
    if (WB.kernel && typeof WB.kernel.setNavOrder === 'function') WB.kernel.setNavOrder(prev);
  }

  /** 先改界面再落盘；失败恢复原顺序并提示 */
  function persist(nextIds, prevIds) {
    if (WB.kernel && typeof WB.kernel.setNavOrder === 'function') WB.kernel.setNavOrder(nextIds);
    var st = WB.storage;
    if (!st || typeof st.update !== 'function') {
      revert(prevIds);
      return;
    }
    Promise.resolve(
      st.update(
        function (d) {
          if (!d.settings) d.settings = {};
          d.settings.navOrder = nextIds.slice();
        },
        { source: 'nav:reorder' }
      )
    ).then(
      function (res) {
        if (res && res.ok) {
          // 落盘成功后交回数据源（settings.navOrder）为准，清掉运行时覆盖
          if (WB.kernel && typeof WB.kernel.setNavOrder === 'function') WB.kernel.setNavOrder(null);
          return;
        }
        revert(prevIds);
        toast('排序保存失败，已恢复原顺序');
      },
      function () {
        revert(prevIds);
        toast('排序保存失败，已恢复原顺序');
      }
    );
  }

  function applyOrder(nextIds) {
    var prev = currentIds();
    if (NO.sameOrder(prev, nextIds)) return;
    persist(nextIds, prev);
  }

  // ---------------- 拖动 ----------------
  function cleanupDrag() {
    if (!drag) return;
    window.removeEventListener('pointermove', onMove, true);
    window.removeEventListener('pointerup', onUp, true);
    window.removeEventListener('pointercancel', onCancel, true);
    window.removeEventListener('keydown', onKey, true);
    document.body.classList.remove('is-nav-reordering');
    if (drag.ghost && drag.ghost.parentNode) drag.ghost.parentNode.removeChild(drag.ghost);
    if (drag.line && drag.line.parentNode) drag.line.parentNode.removeChild(drag.line);
    if (drag.source) drag.source.classList.remove('is-nav-dragging');
    drag = null;
  }

  function cancelDrag() {
    if (!drag) return;
    cleanupDrag();
    suppressClickUntil = Date.now() + 320;
  }

  function startDragVisual(e) {
    var source = drag.source;
    var rect = source.getBoundingClientRect();
    drag.rect = rect;
    drag.offsetY = e.clientY - rect.top;
    drag.active = true;
    drag.prev = currentIds();
    drag.origIndex = drag.prev.indexOf(drag.id);
    source.classList.add('is-nav-dragging');

    var ghost = source.cloneNode(true);
    ghost.classList.add('nav-reorder-ghost');
    ghost.classList.remove('is-nav-dragging');
    ghost.style.width = rect.width + 'px';
    ghost.style.height = rect.height + 'px';
    ghost.style.left = rect.left + 'px';
    ghost.style.top = rect.top + 'px';
    document.body.appendChild(ghost);
    drag.ghost = ghost;

    var line = document.createElement('div');
    line.className = 'nav-reorder-line';
    line.hidden = true;
    document.body.appendChild(line);
    drag.line = line;
    document.body.classList.add('is-nav-reordering');
  }

  function onMove(e) {
    if (!drag) return;
    if (!drag.active) {
      var dy = e.clientY - drag.startY;
      var dx = e.clientX - drag.startX;
      if (Math.abs(dy) < DRAG_THRESHOLD && Math.abs(dx) < DRAG_THRESHOLD) return;
      if (Math.abs(dy) < DRAG_THRESHOLD) return; // 仅纵向拖动排序
      startDragVisual(e);
    }
    e.preventDefault();
    drag.ghost.style.top = e.clientY - drag.offsetY + 'px';

    var others = navItems().filter(function (b) {
      return b !== drag.source;
    });
    var k = others.length;
    for (var i = 0; i < others.length; i++) {
      var r = others[i].getBoundingClientRect();
      if (e.clientY < r.top + r.height / 2) {
        k = i;
        break;
      }
    }
    drag.dest = k;
    if (k === drag.origIndex) {
      drag.line.hidden = true;
      return;
    }
    var top;
    var hostRect = navEl.getBoundingClientRect();
    if (k < others.length) {
      top = others[k].getBoundingClientRect().top - 3;
    } else {
      top = others.length ? others[others.length - 1].getBoundingClientRect().bottom + 1 : hostRect.top;
    }
    drag.line.hidden = false;
    drag.line.style.left = hostRect.left + 8 + 'px';
    drag.line.style.width = Math.max(20, hostRect.width - 16) + 'px';
    drag.line.style.top = top + 'px';
  }

  function onUp(e) {
    if (!drag) return;
    if (!drag.active) {
      cleanupDrag();
      return;
    }
    var info = drag;
    // 松手后吞掉紧随其后的 click，避免误切页或误触未保存提醒
    suppressClickUntil = Date.now() + 400;
    cleanupDrag();
    if (typeof info.dest !== 'number' || info.dest === info.origIndex) return;
    var next = NO.move(info.prev, info.origIndex, info.dest);
    if (NO.sameOrder(next, info.prev)) return;
    e.preventDefault();
    persist(next, info.prev);
  }

  function onCancel() {
    cancelDrag();
  }

  function onKey(e) {
    if (drag && drag.active && e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      cancelDrag();
    }
  }

  function onPointerDown(e) {
    if (e.button !== undefined && e.button !== 0) return;
    if (drag) return;
    var target = e.target && e.target.closest ? e.target.closest('.nav-item') : null;
    if (!target || !navEl.contains(target)) return;
    drag = {
      id: target.dataset.id,
      source: target,
      startX: e.clientX,
      startY: e.clientY,
      active: false,
    };
    window.addEventListener('pointermove', onMove, true);
    window.addEventListener('pointerup', onUp, true);
    window.addEventListener('pointercancel', onCancel, true);
    window.addEventListener('keydown', onKey, true);
  }

  // ---------------- 右键菜单 ----------------
  function onContextMenu(e) {
    var target = e.target && e.target.closest ? e.target.closest('.nav-item') : null;
    if (!target || !navEl.contains(target)) return;
    e.preventDefault();
    if (drag) cancelDrag();
    var cur = currentIds();
    var id = target.dataset.id;
    var i = cur.indexOf(id);
    var def = defaultIds();
    var O = root.WBOverlay;
    if (!O || !O.ui || typeof O.ui.dropdown !== 'function') return;
    O.ui.dropdown(
      null,
      [
        {
          label: '上移',
          disabled: i <= 0,
          onClick: function () {
            applyOrder(NO.moveUp(currentIds(), id));
          },
        },
        {
          label: '下移',
          disabled: i < 0 || i >= cur.length - 1,
          onClick: function () {
            applyOrder(NO.moveDown(currentIds(), id));
          },
        },
        {
          label: '恢复默认顺序',
          disabled: NO.sameOrder(cur, NO.arrange(def, def)),
          onClick: function () {
            applyOrder(NO.arrange(def, def));
          },
        },
      ],
      { left: e.clientX, top: e.clientY }
    );
  }

  function init() {
    navEl = document.getElementById('nav');
    if (!navEl) return;
    if (navEl.__navReorderBound) return;
    navEl.__navReorderBound = true;
    navEl.addEventListener('pointerdown', onPointerDown);
    navEl.addEventListener('contextmenu', onContextMenu);
    navEl.addEventListener(
      'click',
      function (e) {
        if (Date.now() < suppressClickUntil) {
          e.preventDefault();
          e.stopPropagation();
        }
      },
      true
    );
    window.addEventListener('blur', function () {
      if (drag) cancelDrag();
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})(window);
