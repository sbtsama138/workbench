/**
 * 首页 · 右侧栏「超期报警 + 待办」视图与交互控制器
 * ---------------------------------------------------------------
 * 持久宿主（.lc-side）：骨架只建一次，之后 update(state) 只局部重绘两个列表，
 * 待办输入框（顶部）与列表滚动位置/编辑焦点不因重绘丢失。
 *   - 超期报警：当前项目未完成且超期的交付物 + pin（数据由 lifecycle-alerts.collectAlerts 提供），
 *     每行含类型标签（交付物/标记）、名称、日期、超期 N 天；顶部显示数量；空态「暂无超期项」。
 *   - 待办：全工作台共用；顶部输入框回车或点添加按钮新增（空白不添加，新增后保持输入焦点）；
 *     行 = 圆形勾选框 + 任务名 + hover 出现的编辑/删除图标；
 *     编辑为行内输入（Enter/失焦保存，Esc 取消，空白不改）；
 *     完成后移入底部「已完成 N」分组（默认折叠、会话内记忆），可取消完成、改名、删除。
 * 不读写 storage：所有写操作回调 opts.{ onAdd, onToggle, onRename, onRemove }。
 * 对外：window.WBHomeSidePanels = { create(opts) -> { mount, update, destroy } }
 */
(function (root) {
  'use strict';
  var esc = root.WBOverlay.esc;
  function icon(name, cls) {
    return '<img class="sd-ico' + (cls ? ' ' + cls : '') + '" src="../assets/icons/' + name + '.png" alt="" draggable="false">';
  }

  function create(opts) {
    var o = opts || {};
    var host = null;
    var refs = null;
    var state = { alerts: [], todos: [], today: '' };
    var doneOpen = false;
    var editingId = '';
    var editingDraft = '';
    var rendering = false;
    var adding = false;

    function alertRowHtml(a) {
      var kind = a && a.kind === 'pin' ? 'pin' : 'item';
      var label = a && a.typeLabel ? a.typeLabel : kind === 'pin' ? '标记' : '交付物';
      return (
        '<div class="sd-alert-row is-' + kind + '" data-alert-kind="' + kind + '" data-alert-date="' + esc(a && a.date) + '">' +
          '<span class="sd-alert-tag is-' + kind + '">' + esc(label) + '</span>' +
          '<span class="sd-alert-name" title="' + esc(a && a.name) + '">' + esc(a && a.name) + '</span>' +
          '<span class="sd-alert-meta">' +
            '<span class="sd-alert-date">' + esc(a && a.date) + '</span>' +
            '<span class="sd-alert-days">超期 ' + (Number(a && a.days) || 0) + ' 天</span>' +
          '</span>' +
        '</div>'
      );
    }
    function todoRowHtml(t, isDone) {
      var id = esc(t.id);
      if (editingId && editingId === t.id) {
        return (
          '<div class="sd-todo-row is-editing' + (isDone ? ' is-done' : '') + '" data-todo-id="' + id + '">' +
            '<input class="sd-todo-edit" type="text" maxlength="200" data-id="' + id + '" value="' + esc(editingDraft) + '" aria-label="编辑待办">' +
          '</div>'
        );
      }
      return (
        '<div class="sd-todo-row' + (isDone ? ' is-done' : '') + '" data-todo-id="' + id + '">' +
          '<button class="sd-todo-check" type="button" data-sd-act="toggle" data-id="' + id + '" data-done="' + (isDone ? '1' : '0') + '" role="checkbox" aria-checked="' + (isDone ? 'true' : 'false') + '" aria-label="' + (isDone ? '标记为未完成' : '标记为已完成') + '" title="' + (isDone ? '标记为未完成' : '标记为已完成') + '"><i></i></button>' +
          '<span class="sd-todo-text" title="' + esc(t.text) + '">' + esc(t.text) + '</span>' +
          '<span class="sd-todo-acts">' +
            '<button class="sd-todo-act sd-todo-edit-btn" type="button" data-sd-act="edit" data-id="' + id + '" title="编辑" aria-label="编辑待办">' + icon('edit') + '</button>' +
            '<button class="sd-todo-act sd-todo-del" type="button" data-sd-act="remove" data-id="' + id + '" title="删除" aria-label="删除待办">' + icon('trash') + '</button>' +
          '</span>' +
        '</div>'
      );
    }

    function build() {
      adding = false;
      host.innerHTML =
        '<section class="sd-card sd-alerts" aria-label="超期报警">' +
          '<header class="sd-card-head"><h3 class="sd-card-title">超期报警</h3><span class="sd-count sd-alert-count" data-alert-count>0</span><span class="sd-more">点卡片看全部</span></header>' +
          '<div class="sd-alert-list" data-alert-list></div>' +
        '</section>' +
        '<section class="sd-card sd-todos" aria-label="待办">' +
          '<header class="sd-card-head"><h3 class="sd-card-title">待办</h3><span class="sd-count sd-todo-count" data-todo-count></span><span class="sd-more">点卡片看全部</span></header>' +
          '<div class="sd-todo-add">' +
            '<input class="sd-todo-input" type="text" maxlength="200" placeholder="添加待办，回车保存" spellcheck="false" aria-label="添加待办">' +
            '<button class="sd-todo-add-btn" type="button" data-sd-act="add" title="添加待办" aria-label="添加待办">' + icon('plus') + '</button>' +
          '</div>' +
          '<div class="sd-todo-list" data-todo-list></div>' +
          '<div class="sd-todo-done" data-todo-done></div>' +
        '</section>';
      refs = {
        alertCount: host.querySelector('[data-alert-count]'),
        alertList: host.querySelector('[data-alert-list]'),
        todoCount: host.querySelector('[data-todo-count]'),
        input: host.querySelector('.sd-todo-input'),
        todoList: host.querySelector('[data-todo-list]'),
        doneBox: host.querySelector('[data-todo-done]'),
      };
      host.addEventListener('click', onClick);
      host.addEventListener('click', onCardClick);
      host.addEventListener('keydown', onKeydown);
      host.addEventListener('input', onInput);
      host.addEventListener('focusout', onFocusOut);
    }

    /** 新增：等保存结果再清空输入，失败保留原文；保存进行中忽略重复提交 */
    function submitAdd() {
      if (!refs || adding) return;
      var input = refs.input;
      var val = input.value.trim();
      if (!val) {
        input.focus();
        return;
      }
      var myRefs = refs;
      adding = true;
      var pending;
      try {
        pending = typeof o.onAdd === 'function' ? o.onAdd(val) : undefined;
      } catch (err) {
        pending = Promise.reject(err);
      }
      input.focus();
      Promise.resolve(pending).then(function (res) {
        if (refs !== myRefs) return;
        adding = false;
        if (res && res.ok === false) {
          myRefs.input.focus();
          return;
        }
        if (myRefs.input.value.trim() === val) myRefs.input.value = '';
        myRefs.input.focus();
      }, function () {
        if (refs !== myRefs) return;
        adding = false;
        myRefs.input.focus();
      });
    }
    function findTodo(id) {
      return (state.todos || []).filter(function (t) { return t.id === id; })[0] || null;
    }
    /** 只替换被编辑的当前行，不重绘整表：保证 focusout 后紧接的 click 仍落在原节点上 */
    function replaceRow(id, todo) {
      if (!host) return false;
      var rows = host.querySelectorAll('.sd-todo-row');
      for (var i = 0; i < rows.length; i++) {
        if (rows[i].dataset.todoId === id) {
          rows[i].outerHTML = todoRowHtml(todo, rows[i].classList.contains('is-done'));
          return true;
        }
      }
      return false;
    }
    function commitEdit(id, value) {
      if (!editingId) return;
      var target = id || editingId;
      var raw = value === undefined ? editingDraft : value;
      var text = String(raw === undefined || raw === null ? '' : raw).trim();
      editingId = '';
      editingDraft = '';
      var todo = findTodo(target);
      if (!todo || !replaceRow(target, todo)) renderTodos();
      if (text && typeof o.onRename === 'function') o.onRename(target, text);
    }
    function onClick(e) {
      var btn = e.target && e.target.closest ? e.target.closest('[data-sd-act]') : null;
      if (!btn || !host || !host.contains(btn)) return;
      var act = btn.dataset.sdAct;
      var id = btn.dataset.id || '';
      if (act === 'add') {
        submitAdd();
      } else if (act === 'toggle') {
        var cur = (state.todos || []).filter(function (t) { return t.id === id; })[0];
        if (cur && typeof o.onToggle === 'function') o.onToggle(id, !cur.done);
      } else if (act === 'edit') {
        var cur2 = (state.todos || []).filter(function (t) { return t.id === id; })[0];
        if (!cur2) return;
        editingId = id;
        editingDraft = cur2.text;
        renderTodos();
      } else if (act === 'remove') {
        if (editingId === id) {
          editingId = '';
          editingDraft = '';
        }
        if (typeof o.onRemove === 'function') o.onRemove(id);
      } else if (act === 'toggle-done') {
        doneOpen = !doneOpen;
        editingId = '';
        editingDraft = '';
        renderTodos();
      }
    }
    /** 点击卡片空白区域（或非按钮的行文本）打开详情弹窗；卡片内按钮/输入框保持原操作 */
    function onCardClick(e) {
      if (typeof o.onOpenDetail !== 'function') return;
      var t = e.target;
      if (!t || !t.closest) return;
      if (t.closest('button, input, textarea, select, a, label')) return;
      var card = t.closest('.sd-card');
      if (!card || !host || !host.contains(card)) return;
      o.onOpenDetail(card.classList.contains('sd-alerts') ? 'alerts' : 'todos');
    }
    function onKeydown(e) {
      var t = e.target;
      if (!t || !t.classList) return;
      if (t.classList.contains('sd-todo-edit')) {
        if (e.key === 'Enter') {
          e.preventDefault();
          commitEdit(t.dataset.id, t.value);
        } else if (e.key === 'Escape') {
          e.preventDefault();
          editingId = '';
          editingDraft = '';
          renderTodos();
        }
      } else if (t.classList.contains('sd-todo-input')) {
        if (e.key === 'Enter') {
          e.preventDefault();
          submitAdd();
        }
      }
    }
    function onInput(e) {
      var t = e.target;
      if (t && t.classList && t.classList.contains('sd-todo-edit')) editingDraft = t.value;
    }
    function onFocusOut(e) {
      if (rendering) return;
      var t = e.target;
      if (!t || !t.classList || !t.classList.contains('sd-todo-edit')) return;
      commitEdit(t.dataset.id || editingId, t.value);
    }

    function renderAlerts() {
      if (!refs) return;
      var list = Array.isArray(state.alerts) ? state.alerts : [];
      refs.alertCount.textContent = String(list.length);
      refs.alertCount.classList.toggle('has-items', list.length > 0);
      var prevTop = refs.alertList.scrollTop;
      refs.alertList.innerHTML = list.length
        ? list.map(alertRowHtml).join('')
        : '<div class="sd-empty sd-alert-empty">暂无超期项</div>';
      refs.alertList.scrollTop = prevTop;
    }
    function renderTodos() {
      if (!refs) return;
      var todos = Array.isArray(state.todos) ? state.todos : [];
      var pending = todos.filter(function (t) { return !t.done; });
      var done = todos.filter(function (t) { return t.done; });
      refs.todoCount.textContent = pending.length ? String(pending.length) : '';
      var prevTop = refs.todoList.scrollTop;
      rendering = true;
      refs.todoList.innerHTML = pending.length
        ? pending.map(function (t) { return todoRowHtml(t, false); }).join('')
        : '<div class="sd-empty sd-todo-empty">暂无待办，输入后回车添加</div>';
      refs.doneBox.innerHTML = done.length
        ? '<button class="sd-todo-done-head' + (doneOpen ? ' is-open' : '') + '" type="button" data-sd-act="toggle-done" aria-expanded="' + (doneOpen ? 'true' : 'false') + '">' +
            '<img class="sd-done-chev' + (doneOpen ? ' is-open' : '') + '" src="../assets/icons/chevron-down.png" alt="" draggable="false">' +
            '<span>已完成 ' + done.length + '</span></button>' +
            (doneOpen ? '<div class="sd-todo-done-list">' + done.map(function (t) { return todoRowHtml(t, true); }).join('') + '</div>' : '')
        : '';
      refs.todoList.scrollTop = prevTop;
      rendering = false;
      if (editingId) {
        var inp = refs.todoList.querySelector('.sd-todo-edit') || refs.doneBox.querySelector('.sd-todo-edit');
        if (inp) {
          inp.focus();
          try {
            var len = inp.value.length;
            inp.setSelectionRange(len, len);
          } catch (_) {}
        }
      }
    }

    function mount(node) {
      if (!node || node === host) return;
      host = node;
      refs = null;
      build();
      renderAlerts();
      renderTodos();
    }
    function update(next) {
      state = next || state;
      if (editingId && !(state.todos || []).some(function (t) { return t.id === editingId; })) {
        editingId = '';
        editingDraft = '';
      }
      renderAlerts();
      renderTodos();
    }
    function destroy() {
      if (host) {
        host.removeEventListener('click', onClick);
        host.removeEventListener('click', onCardClick);
        host.removeEventListener('keydown', onKeydown);
        host.removeEventListener('input', onInput);
        host.removeEventListener('focusout', onFocusOut);
      }
      host = null;
      refs = null;
      adding = false;
      editingId = '';
      editingDraft = '';
    }

    return { mount: mount, update: update, destroy: destroy };
  }

  root.WBHomeSidePanels = { create: create };
})(window);
