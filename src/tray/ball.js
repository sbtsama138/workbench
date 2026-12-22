/**
 * 悬浮球渲染层
 * ---------------------------------------------------------------
 * 折叠：只显示 52px 球；悬停展开只读待办清单；单击球进入快捷添加输入（回车保存 / Esc 收起）；
 * 按住拖动交给主进程轮询鼠标位置，松手由主进程夹回屏幕工作区并记住位置。
 * 列表只读未完成待办；已保存数据由主窗口渲染层通过 IPC 推送过来，球本身不读写文件。
 */
(function () {
  'use strict';

  var api = window.wbTrayBall;
  if (!api) return;

  var root = document.getElementById('root');
  var ball = document.getElementById('ball');
  var form = document.getElementById('add-form');
  var input = document.getElementById('add-input');
  var listEl = document.getElementById('list');
  var countEl = document.getElementById('count');
  var errEl = document.getElementById('err');

  var HOVER_OPEN_DELAY = 350; // 悬停停留多久才展开待办：避免划过或想拖动时闪一下面板

  var expanded = false;
  var mode = ''; // '' | hover | add
  var hoverActive = false;
  var hoverArmed = true; // 离开球后才重新允许悬停展开，拖完/收起后不原地弹出
  var dragging = false;
  var saving = false;
  var hoverTimer = null;
  var leaveTimer = null;
  var todos = [];

  function setError(msg) {
    if (msg) {
      errEl.textContent = msg;
      errEl.hidden = false;
    } else {
      errEl.textContent = '';
      errEl.hidden = true;
    }
  }

  function renderList() {
    var pending = (todos || []).filter(function (t) {
      return t && t.text && t.done !== true;
    });
    countEl.textContent = pending.length ? String(pending.length) : '';
    listEl.innerHTML = '';
    if (!pending.length) {
      var empty = document.createElement('div');
      empty.className = 'tray-empty';
      empty.textContent = '暂无待办';
      listEl.appendChild(empty);
      return;
    }
    pending.forEach(function (t) {
      var row = document.createElement('div');
      row.className = 'tray-row';
      row.setAttribute('role', 'listitem');
      var dot = document.createElement('span');
      dot.className = 'tray-dot';
      var text = document.createElement('span');
      text.className = 'tray-text';
      text.textContent = t.text;
      text.title = t.text;
      row.appendChild(dot);
      row.appendChild(text);
      listEl.appendChild(row);
    });
  }

  function setTodos(next) {
    todos = Array.isArray(next) ? next : [];
    renderList();
  }

  function focusInput() {
    setTimeout(function () {
      try {
        input.focus();
        input.select();
      } catch (_) {}
    }, 30);
  }

  function applyLayout(res) {
    if (!res || !res.ok) return false;
    root.dataset.h = res.dirH === 'right' ? 'right' : 'left';
    root.dataset.v = res.dirV === 'bottom' ? 'bottom' : 'top';
    root.classList.remove('is-expanding');
    root.classList.add('is-expanded');
    expanded = true;
    return true;
  }

  /** 折叠态先按当前屏幕方位摆好球槽（面板仍隐藏），主进程扩窗后球不跳位 */
  function preArrange() {
    if (expanded) return;
    var scr = window.screen || {};
    var sx = typeof window.screenX === 'number' ? window.screenX : 0;
    var sy = typeof window.screenY === 'number' ? window.screenY : 0;
    var left = typeof scr.availLeft === 'number' ? scr.availLeft : 0;
    var top = typeof scr.availTop === 'number' ? scr.availTop : 0;
    var sw = scr.availWidth || 1920;
    var sh = scr.availHeight || 1080;
    root.dataset.h = sx + 32 > left + sw / 2 ? 'left' : 'right';
    root.dataset.v = sy + 32 > top + sh / 2 ? 'bottom' : 'top';
    root.classList.add('is-expanding');
  }

  function clearHoverTimer() {
    clearTimeout(hoverTimer);
    hoverTimer = null;
  }

  function collapseLocal(clearInput) {
    clearTimeout(leaveTimer);
    clearHoverTimer();
    expanded = false;
    mode = '';
    hoverActive = false;
    form.hidden = true;
    setError('');
    root.classList.remove('is-expanded', 'is-expanding');
    if (clearInput) input.value = '';
  }

  function collapse(clearInput) {
    collapseLocal(clearInput !== false);
    Promise.resolve(api.collapse()).catch(function () {});
  }

  function scheduleHoverClose() {
    clearTimeout(leaveTimer);
    leaveTimer = setTimeout(function () {
      if (mode === 'hover' && !hoverActive && !dragging) collapse(true);
    }, 140);
  }

  function openHover() {
    if (dragging || mode === 'add' || expanded) return;
    mode = 'hover';
    form.hidden = true;
    setError('');
    preArrange();
    Promise.resolve(api.expand('hover')).then(
      function (res) {
        if (mode === 'hover' && hoverActive && !dragging) {
          if (applyLayout(res)) renderList();
          else collapse(true);
        } else if (expanded && mode === 'hover' && !hoverActive) {
          // 展开完成前鼠标已经离开：立即收回
          collapse(true);
        }
      },
      function () {
        if (mode === 'hover') collapseLocal(true);
      }
    );
  }

  function enterAddMode() {
    hoverActive = false;
    mode = 'add';
    form.hidden = false;
    setError('');
    preArrange();
    Promise.resolve(api.expand('add')).then(
      function (res) {
        if (mode === 'add' && applyLayout(res)) {
          renderList();
          focusInput();
        }
      },
      function () {
        if (mode === 'add') collapseLocal(false);
      }
    );
  }

  function submit() {
    if (saving) return;
    var submitted = (input.value || '').trim();
    if (!submitted) {
      input.focus();
      return;
    }
    saving = true;
    setError('');
    Promise.resolve(api.addTodo(submitted)).then(
      function (res) {
        saving = false;
        if (res && res.ok) {
          if ((input.value || '').trim() === submitted) input.value = '';
          setError('');
          focusInput();
        } else {
          setError((res && res.error) || '保存失败');
          focusInput();
        }
      },
      function (err) {
        saving = false;
        setError((err && err.message) || '保存失败');
        focusInput();
      }
    );
  }

  // ---------------- 悬停展开 / 收起 ----------------
  ball.addEventListener('pointerenter', function () {
    if (dragging || mode === 'add' || expanded || !hoverArmed) return;
    hoverActive = true;
    clearTimeout(leaveTimer);
    clearHoverTimer();
    hoverTimer = setTimeout(function () {
      hoverTimer = null;
      if (!hoverActive || dragging || mode === 'add' || expanded) return;
      openHover();
    }, HOVER_OPEN_DELAY);
  });
  root.addEventListener('pointerleave', function () {
    hoverArmed = true;
    hoverActive = false;
    clearHoverTimer();
    if (mode === 'hover') scheduleHoverClose();
  });
  root.addEventListener('pointerenter', function () {
    if (mode === 'hover') {
      hoverActive = true;
      clearTimeout(leaveTimer);
    }
  });
  window.addEventListener('blur', function () {
    clearHoverTimer();
    if (saving) return;
    if (mode === 'add') {
      clearTimeout(leaveTimer);
      leaveTimer = setTimeout(function () {
        if (mode === 'add' && !saving && !document.hasFocus()) collapse(true);
      }, 80);
    } else if (mode === 'hover' && !dragging) {
      hoverActive = false;
      scheduleHoverClose();
    }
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
    clearTimeout(leaveTimer);
    clearHoverTimer();
    hoverArmed = false;
    dragging = true;
    hoverActive = false;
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
          if (moved) collapseLocal(true);
          else enterAddMode();
        },
        function () {
          if (cancelled || localMoved) collapseLocal(true);
          else enterAddMode();
        }
      );
    }
    ball.addEventListener('pointermove', onMove);
    ball.addEventListener('pointerup', finish);
    ball.addEventListener('pointercancel', finish);

    if (expanded) {
      // 主进程 dragStart 会立即缩回 64×64；先只隐藏表单与文字，保留展开类避免球在扩容窗口里跳位
      mode = '';
      hoverActive = false;
      form.hidden = true;
      setError('');
    }
    api.dragStart();
  });

  // ---------------- 快捷添加 ----------------
  form.addEventListener('submit', function (e) {
    e.preventDefault();
    submit();
  });
  input.addEventListener('keydown', function (e) {
    if (e.key === 'Enter' && !e.isComposing) {
      e.preventDefault();
      submit();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      if (!saving) collapse(true);
    }
  });

  // ---------------- 初始数据 ----------------
  if (typeof api.onTodos === 'function') {
    api.onTodos(function (list) {
      setTodos(list);
    });
  }
  renderList();
  Promise.resolve(api.ready()).then(
    function (res) {
      if (res && res.ok && Array.isArray(res.todos)) setTodos(res.todos);
    },
    function () {}
  );
})();
