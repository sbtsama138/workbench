/**
 * 独立待办面板窗渲染层（260×300）
 * ---------------------------------------------------------------
 * 只读未完成待办清单；add 模式显示快捷新增输入（回车保存 / Esc 收起），
 * 面板悬停/离开通知主进程保持或延时收起面板；失焦时 add 模式自动收起。
 * 数据由主窗口渲染层经主进程推送，面板本身不读写文件。
 */
(function () {
  'use strict';

  var api = window.wbTrayBall;
  if (!api) return;

  var panel = document.getElementById('panel');
  var form = document.getElementById('add-form');
  var input = document.getElementById('add-input');
  var listEl = document.getElementById('list');
  var countEl = document.getElementById('count');
  var errEl = document.getElementById('err');

  var mode = ''; // '' | hover | add
  var saving = false;
  var blurTimer = null;
  var todos = [];
  var shownReported = false;

  // 通知主进程初始状态已应用到 DOM，主进程等首帧绘制与本信号齐备后才显示窗口
  function reportShown() {
    if (shownReported) return;
    shownReported = true;
    if (typeof api.panelShown === 'function') api.panelShown();
  }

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

  function setMode(next) {
    var m = next === 'add' ? 'add' : next === 'hover' ? 'hover' : '';
    var was = mode;
    mode = m;
    if (m === 'add') {
      form.hidden = false;
      setError('');
      renderList();
      focusInput();
    } else if (m === 'hover') {
      form.hidden = true;
      setError('');
      renderList();
    } else {
      clearTimeout(blurTimer);
      form.hidden = true;
      setError('');
      if (was) input.value = '';
    }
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
        checkBlurAfterSave();
      },
      function (err) {
        saving = false;
        setError((err && err.message) || '保存失败');
        focusInput();
        checkBlurAfterSave();
      }
    );
  }

  // ---------------- 面板悬停 / 失焦 ----------------
  function scheduleBlurCheck() {
    clearTimeout(blurTimer);
    blurTimer = setTimeout(function () {
      if (mode === 'add' && !saving && !document.hasFocus()) {
        Promise.resolve(api.collapse()).catch(function () {});
      }
    }, 80);
  }
  function checkBlurAfterSave() {
    if (mode === 'add' && !document.hasFocus()) scheduleBlurCheck();
  }
  panel.addEventListener('pointerenter', function () {
    if (typeof api.panelHover === 'function') api.panelHover(true);
  });
  panel.addEventListener('pointerleave', function () {
    if (typeof api.panelHover === 'function') api.panelHover(false);
  });
  window.addEventListener('blur', function () {
    scheduleBlurCheck();
  });
  window.addEventListener('focus', function () {
    clearTimeout(blurTimer);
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
    }
  });
  window.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && !e.isComposing) {
      e.preventDefault();
      if (!saving && mode === 'add') Promise.resolve(api.collapse()).catch(function () {});
    }
  });

  // ---------------- 初始状态与数据 ----------------
  if (typeof api.onTodos === 'function') {
    api.onTodos(function (list) {
      setTodos(list);
    });
  }
  if (typeof api.onPanelMode === 'function') {
    api.onPanelMode(function (st) {
      setMode(st && st.mode);
    });
  }
  renderList();
  Promise.resolve(api.panelReady()).then(
    function (res) {
      if (res && res.ok) {
        setTodos(res.todos || []);
        setMode(res.mode || '');
      }
      reportShown();
    },
    function () {
      reportShown();
    }
  );
})();
