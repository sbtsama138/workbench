/**
 * 项目管理 · 右下角悬浮按钮区
 * ---------------------------------------------------------------
 * 挂 document.body（同 .module-host 的 transform 问题），模块卸载时 destroy()。
 *
 * 交互规则（见方案 6.5）：
 *   - 按下到松开 < 500ms  → 触发按钮动作
 *   - 500–1000ms 抬手     → 无动作
 *   - 按住满 1000ms       → 进入拖拽排序，拖动期间不触发点击
 *   - 拖拽结束 300ms 内    → 忽略一次点击
 *   - pointermove / pointerup 只在拖拽期间挂到 document，结束立刻摘掉，
 *     destroy() 时再兜底摘一次。
 */
(function (root) {
  'use strict';
  var O = root.WBOverlay;
  var M = root.WBProjectModel;

  /**
   * 四个纯图标按钮：名称只放在 aria-label / data-label（悬停浮层由 CSS 的
   * ::after 读取 data-label 渲染），不设 title——否则会和自制浮层弹两个提示。
   * 图标统一 20×20、viewBox 24、1.7 描边、圆角端点，风格保持一致。
   */
  var ITEMS = [
    { id: 'add-section', label: '添加版块' },
    { id: 'remove-section', label: '移除版块' },
    { id: 'open-root', label: '打开根目录' },
    { id: 'settings', label: '设置' },
  ];

  var ICONS = {
    'add-section': '<path d="M12 6v12M6 12h12"/>',
    'remove-section': '<path d="M6 12h12"/>',
    'open-root': '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
    // 齿轮用的是一份 24 网格的齿形轮廓（含内圆）：只用「圆 + 放射线」会看成太阳
    settings:
      '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"/>',
  };

  var ITEM_IDS = ITEMS.map(function (it) {
    return it.id;
  });

  var PRESS_MAX_MS = 500;
  var DRAG_DELAY_MS = 1000;
  var IGNORE_CLICK_MS = 300;

  function el(tag, cls, text) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function itemById(id) {
    for (var i = 0; i < ITEMS.length; i++) {
      if (ITEMS[i].id === id) return ITEMS[i];
    }
    return null;
  }

  function create(opts) {
    var options = opts || {};
    var el_ = el('div', 'proj-dock');

    var dragBtn = null;
    var dragging = false;
    var pressTimer = null;
    var downAt = 0;
    var pointerId = null;
    var ignoreClickUntil = 0;

    function clearPressTimer() {
      if (pressTimer) {
        clearTimeout(pressTimer);
        pressTimer = null;
      }
    }

    function detachDoc() {
      document.removeEventListener('pointermove', onDocMove, true);
      document.removeEventListener('pointerup', onDocUp, true);
      document.removeEventListener('pointercancel', onDocUp, true);
    }

    function currentOrder() {
      return Array.prototype.slice
        .call(el_.children)
        .map(function (b) {
          return b.dataset.dock;
        })
        .filter(Boolean);
    }

    function sortMove(e) {
      if (!dragBtn) return;
      var y = e.clientY;
      var children = Array.prototype.slice.call(el_.children);
      for (var i = 0; i < children.length; i++) {
        var b = children[i];
        if (b === dragBtn) continue;
        var r = b.getBoundingClientRect();
        if (y < r.top + r.height / 2) {
          if (dragBtn.nextElementSibling !== b) el_.insertBefore(dragBtn, b);
          return;
        }
      }
      if (el_.lastElementChild !== dragBtn) el_.appendChild(dragBtn);
    }

    function onDocMove(e) {
      if (!dragging) return;
      e.preventDefault();
      sortMove(e);
    }

    function onDocUp() {
      finishDrag();
    }

    function startDrag(btn) {
      pressTimer = null;
      if (!btn) return;
      dragging = true;
      dragBtn = btn;
      detachDoc();
      document.addEventListener('pointermove', onDocMove, true);
      document.addEventListener('pointerup', onDocUp, true);
      document.addEventListener('pointercancel', onDocUp, true);
      btn.classList.add('is-dragging');
      el_.classList.add('is-sorting');
    }

    function finishDrag() {
      if (!dragging) return;
      dragging = false;
      detachDoc();
      if (dragBtn) dragBtn.classList.remove('is-dragging');
      dragBtn = null;
      el_.classList.remove('is-sorting');
      ignoreClickUntil = Date.now() + IGNORE_CLICK_MS;
      releaseCapture();
      if (typeof options.onReorder === 'function') options.onReorder(currentOrder());
    }

    function releaseCapture() {
      if (pointerId == null) return;
      try {
        Array.prototype.forEach.call(el_.children, function (b) {
          if (b.releasePointerCapture) b.releasePointerCapture(pointerId);
        });
      } catch (_) {}
      pointerId = null;
    }

    function bindButton(btn) {
      btn.addEventListener('pointerdown', function (e) {
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        downAt = Date.now();
        pointerId = e.pointerId;
        try {
          if (btn.setPointerCapture) btn.setPointerCapture(pointerId);
        } catch (_) {}
        clearPressTimer();
        pressTimer = setTimeout(function () {
          startDrag(btn);
        }, DRAG_DELAY_MS);
      });

      btn.addEventListener('pointerup', function () {
        clearPressTimer();
        if (dragging) {
          finishDrag();
          return;
        }
        var elapsed = downAt ? Date.now() - downAt : -1;
        downAt = 0;
        releaseCapture();
        // 500–1000ms 之间抬手：无动作
        if (elapsed < 0 || elapsed >= PRESS_MAX_MS) return;
        // 拖拽结束后 300ms 内忽略一次点击
        if (Date.now() < ignoreClickUntil) return;
        if (typeof options.onAction === 'function') options.onAction(btn.dataset.dock);
      });

      btn.addEventListener('pointercancel', function () {
        clearPressTimer();
        if (dragging) finishDrag();
        downAt = 0;
        releaseCapture();
      });
    }

    /** 图标外壳：与 ICONS 里的路径拼成完整 SVG（属性统一在这里设一次） */
    function iconSvg(id) {
      return (
        '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor"' +
        ' stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">' +
        (ICONS[id] || '') +
        '</svg>'
      );
    }

    function buildButton(id) {
      var def = itemById(id);
      if (!def) return null;
      var btn = el('button', 'proj-dock-btn');
      btn.type = 'button';
      btn.dataset.dock = id;
      btn.dataset.label = def.label;
      btn.setAttribute('aria-label', def.label);
      btn.innerHTML = iconSvg(id);
      bindButton(btn);
      return btn;
    }

    /** @param {{project:object|null, order:string[]}} state */
    function render(state) {
      // 拖拽排序进行中绝不重建：重建会把正在拖的节点摘出 DOM，排序状态错乱。
      // 顺序已由 finishDrag() 里的 onReorder 落盘，松手后 store:changed 会再进来重排。
      if (dragging) return;
      clearPressTimer();
      downAt = 0;
      pointerId = null;
      var stored = (state && state.order) || [];
      var order = M.normalizeDockOrder(stored, ITEM_IDS);
      el_.innerHTML = '';
      order.forEach(function (id) {
        var btn = buildButton(id);
        if (btn) el_.appendChild(btn);
      });
    }

    function destroy() {
      clearPressTimer();
      detachDoc();
      dragging = false;
      dragBtn = null;
      pointerId = null;
      if (el_.parentNode) el_.parentNode.removeChild(el_);
    }

    document.body.appendChild(el_);
    return { el: el_, render: render, destroy: destroy };
  }

  // ---------------- 设置面板 ----------------

  function settingsRow(labelText, desc) {
    var row = el('div', 'proj-settings-row');
    var info = el('div', 'proj-settings-info');
    info.appendChild(el('div', 'proj-settings-label', labelText));
    if (desc) info.appendChild(el('div', 'proj-settings-desc', desc));
    row.appendChild(info);
    return row;
  }

  /**
   * @param {{project:object, hidden:string[], onOpenRoot:Function, onReselect:Function,
   *          onToggleSection:Function, onCleanup:Function}} cfg
   */
  function openSettings(cfg) {
    var options = cfg || {};
    var project = options.project || { rootPath: '', orphanIndexes: [] };
    var hidden = Array.isArray(options.hidden) ? options.hidden.slice() : [];

    var body = el('div', 'sf-body proj-settings');

    // 1 打开项目根目录
    var rootPath = project.rootPath || '';
    var rootRow = settingsRow('项目根目录', rootPath || '尚未设置，请先重新指定项目目录');
    var openBtn = el('button', 'btn btn-sm', '打开');
    openBtn.type = 'button';
    openBtn.disabled = !rootPath;
    openBtn.addEventListener('click', function () {
      if (typeof options.onOpenRoot === 'function') options.onOpenRoot();
    });
    rootRow.appendChild(openBtn);
    body.appendChild(rootRow);

    // 2 重新指定项目目录
    var reselectRow = settingsRow('重新指定项目目录', '按当前标准目录树补齐缺失目录，不覆盖已有文件');
    var reselectBtn = el('button', 'btn btn-sm', '选择…');
    reselectBtn.type = 'button';
    reselectBtn.addEventListener('click', function () {
      if (typeof options.onReselect === 'function') options.onReselect();
    });
    reselectRow.appendChild(reselectBtn);
    body.appendChild(reselectRow);

    // 3 显隐 / 改名版块（版块表按当前项目解析，自定义版块才能出现在这里）
    var secBlock = el('div', 'proj-settings-block');
    secBlock.appendChild(el('div', 'proj-settings-label', '显示哪些版块'));
    var secList = el('div', 'proj-settings-secs');
    var secRows = M.listSections(project);
    if (!secRows.length) {
      secList.appendChild(
        el('div', 'proj-settings-desc', '还没有版块。点右下角「添加版块」创建后，可在这里控制显示 / 隐藏与改名。')
      );
    }
    secRows.forEach(function (sec) {
      var row = el('div', 'proj-sec-row');
      var label = el('label', 'sf-check');
      var box = el('input');
      box.type = 'checkbox';
      box.dataset.section = sec.id;
      box.checked = hidden.indexOf(sec.id) === -1;
      box.addEventListener('change', function () {
        if (box.checked) hidden = hidden.filter(function (x) {
          return x !== sec.id;
        });
        else if (hidden.indexOf(sec.id) === -1) hidden.push(sec.id);
        if (typeof options.onToggleSection === 'function') options.onToggleSection(sec.id, box.checked);
      });
      label.appendChild(box);
      label.appendChild(el('span', null, sec.name));
      row.appendChild(label);

      var renameBtn = el('button', 'proj-rename-btn', '改名');
      renameBtn.type = 'button';
      renameBtn.addEventListener('click', function () {
        // 先关上设置面板再弹改名框：两层弹窗叠在一起容易点错
        dialog.close();
        if (typeof options.onRenameSection === 'function') options.onRenameSection(sec.id);
      });
      row.appendChild(renameBtn);
      secList.appendChild(row);
    });
    secBlock.appendChild(secList);
    body.appendChild(secBlock);

    // 4 清理失效索引
    var orphans = Array.isArray(project.orphanIndexes) ? project.orphanIndexes : [];
    var cleanRow = settingsRow(
      '清理失效索引',
      orphans.length ? '有 ' + orphans.length + ' 条删除标签时留下的索引记录' : '没有需要清理的残留索引'
    );
    var cleanBtn = el('button', 'btn btn-sm', '打开清理');
    cleanBtn.type = 'button';
    cleanBtn.disabled = !orphans.length;
    cleanBtn.addEventListener('click', function () {
      dialog.close();
      if (typeof options.onCleanup === 'function') options.onCleanup();
    });
    cleanRow.appendChild(cleanBtn);
    body.appendChild(cleanRow);

    var dialog = O.ui.openDialog({
      title: '项目设置',
      body: body,
      width: 520,
      footer: [
        {
          label: '完成',
          primary: true,
          onClick: function () {
            dialog.close();
          },
        },
      ],
    });
    return dialog;
  }

  root.WBProjectDock = { create: create, openSettings: openSettings, ITEM_IDS: ITEM_IDS };
})(window);
