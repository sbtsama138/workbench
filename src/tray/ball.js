/**
 * 悬浮球渲染层（球窗固定 64×64，不随展开/收起缩放）
 * ---------------------------------------------------------------
 * 悬停停留后请求主进程打开待办面板窗；指针离开球窗通知主进程延时收起；
 * 单击（未拖动）请求以 add 模式打开面板；按住拖动交给主进程轮询光标移动球窗。
 * 待办列表与新增输入在独立面板窗（panel.js）里，球窗只负责球本身。
 */
(function () {
  'use strict';

  var api = window.wbTrayBall;
  if (!api) return;

  var root = document.getElementById('root');
  var ball = document.getElementById('ball');

  var HOVER_OPEN_DELAY = 350; // 悬停停留多久才展开待办：避免划过或想拖动时闪一下面板

  var panelOpen = false;
  var hoverActive = false;
  var hoverArmed = true; // 离开球窗后才重新允许悬停展开，拖完/收起后不原地弹出
  var dragging = false;
  var hoverTimer = null;

  function clearHoverTimer() {
    clearTimeout(hoverTimer);
    hoverTimer = null;
  }

  function applyState(st) {
    panelOpen = !!(st && st.open);
    if (panelOpen) {
      hoverActive = false;
      clearHoverTimer();
    }
  }

  function notifyBallHover(active) {
    if (typeof api.ballHover === 'function') api.ballHover(active === true);
  }

  function openHover() {
    if (dragging || panelOpen || !hoverArmed || !hoverActive) return;
    hoverActive = false;
    Promise.resolve(api.expand('hover')).then(
      function (res) { panelOpen = !!(res && res.ok); },
      function () { panelOpen = false; }
    );
  }

  function enterAddMode() {
    panelOpen = true;
    Promise.resolve(api.expand('add')).then(
      function (res) { if (!(res && res.ok)) panelOpen = false; },
      function () { panelOpen = false; }
    );
  }

  // ---------------- 悬停展开 / 收起通知 ----------------
  ball.addEventListener('pointerenter', function () {
    if (dragging) return;
    notifyBallHover(true);
    if (panelOpen || !hoverArmed) return;
    hoverActive = true;
    clearHoverTimer();
    hoverTimer = setTimeout(function () {
      hoverTimer = null;
      if (!hoverActive || dragging || !hoverArmed || panelOpen) return;
      openHover();
    }, HOVER_OPEN_DELAY);
  });
  ball.addEventListener('pointerleave', function () {
    if (dragging) return;
    hoverActive = false;
    clearHoverTimer();
    notifyBallHover(false);
  });
  root.addEventListener('pointerleave', function () {
    hoverArmed = true;
    hoverActive = false;
    clearHoverTimer();
    notifyBallHover(false);
  });

  // ---------------- 右键菜单：打开工作台 / 退出工作台 ----------------
  ball.addEventListener('contextmenu', function (e) {
    e.preventDefault();
    if (dragging) return;
    if (typeof api.showMenu === 'function') api.showMenu();
  });

  // ---------------- 球：按住拖动 / 未拖动视为单击 ----------------
  ball.addEventListener('pointerdown', function (e) {
    if (e.button !== 0) return;
    e.preventDefault();
    clearHoverTimer();
    hoverArmed = false;
    dragging = true;
    hoverActive = false;
    notifyBallHover(false);
    var startX = e.screenX;
    var startY = e.screenY;
    var localMoved = false;
    var cancelled = false;
    try {
      ball.setPointerCapture(e.pointerId);
    } catch (_) {}

    function onMove(ev) {
      if (Math.abs(ev.screenX - startX) > 4 || Math.abs(ev.screenY - startY) > 4) {
        if (!localMoved) ball.classList.add('is-dragging');
        localMoved = true;
      }
    }
    function finish(ev) {
      if (ev && ev.type === 'pointercancel') cancelled = true;
      ball.classList.remove('is-dragging');
      ball.removeEventListener('pointermove', onMove);
      ball.removeEventListener('pointerup', finish);
      ball.removeEventListener('pointercancel', finish);
      try {
        ball.releasePointerCapture(e.pointerId);
      } catch (_) {}
      dragging = false;
      Promise.resolve(api.dragEnd()).then(
        function (res) {
          var moved = cancelled || localMoved || !!(res && res.moved);
          if (!moved) enterAddMode();
        },
        function () {
          if (!(cancelled || localMoved)) enterAddMode();
        }
      );
    }
    ball.addEventListener('pointermove', onMove);
    ball.addEventListener('pointerup', finish);
    ball.addEventListener('pointercancel', finish);

    api.dragStart();
  });

  // ---------------- 初始状态 ----------------
  if (typeof api.onState === 'function') {
    api.onState(function (st) {
      applyState(st);
    });
  }
  Promise.resolve(api.ready()).then(
    function (res) {
      if (res && res.ok) applyState(res);
    },
    function () {}
  );
})();
