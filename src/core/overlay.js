/**
 * 通用浮层（core）：对话框、锚点下拉
 * ---------------------------------------------------------------
 * 从 modules/home/ui.js 抽出，供首页与项目管理模块共用。
 * 浮层挂在 document.body 上，不在模块容器内，因此 store 重绘不会
 * 把正在编辑的表单清掉；模块卸载时调用 closeTransient() 统一收口。
 *
 * 对外：
 *   WBOverlay.ui = { openDialog, confirm, message, dropdown, closeMenus, closeTransient }
 *   WBOverlay.el(tag, cls, text) / esc(v) / form = { fieldRow, errNode, showErr, field, input }
 *   WBOverlay.pressClick(el, fn)       统一点击规则：mouseup 触发，按下超过 500ms 不触发
 *   WBOverlay.suppressNextClick(el, ms) 暂时屏蔽某元素的下一次 pressClick（拖放落点用）
 *
 * 确认 / 提示统一用 ui.confirm / ui.message，不在渲染层调用原生 window.confirm/alert：
 * Electron 在 Windows 上原生对话框关闭后窗口会失去键盘焦点，之后输入框无法键入。
 */
(function (root) {
  'use strict';
  var O = (root.WBOverlay = root.WBOverlay || {});

  var openDialogs = [];
  var openMenus = [];
  var closingDialogs = []; // 正在播放退场动画的弹窗：新弹窗打开或模块卸载时立即收尾

  // 统一点击规则参数：按下到松开超过该时长视为「长按」，不触发点击
  var PRESS_MAX_MS = 500;

  function el(tag, cls, text) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function esc(v) {
    return String(v === undefined || v === null ? '' : v).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function fieldRow(labelText, control, errorNode) {
    var box = el('div', 'sf-control');
    box.appendChild(control);
    if (errorNode) box.appendChild(errorNode);
    var wrap = el('div', 'sf-row');
    wrap.appendChild(el('label', 'sf-label', labelText));
    wrap.appendChild(box);
    return wrap;
  }

  function errNode() {
    var node = el('div', 'proj-field-err');
    node.hidden = true;
    return node;
  }

  function showErr(node, text) {
    node.textContent = text || '';
    node.hidden = !text;
  }

  function lcField(labelText, control) {
    var row = el('div', 'lc-field');
    row.appendChild(el('span', 'lc-field-label', labelText));
    row.appendChild(control);
    return row;
  }

  function lcInput(value, maxLen, placeholder) {
    var node = el('input', 'lc-input');
    node.type = 'text';
    node.maxLength = maxLen;
    node.spellcheck = false;
    node.placeholder = placeholder || '';
    node.value = value || '';
    return node;
  }

  function makeButton(opt) {
    var btn = el('button', 'btn' + (opt.primary ? ' btn-primary' : '') + (opt.danger ? ' is-danger' : ''), opt.label);
    btn.type = 'button';
    if (typeof opt.onClick === 'function') btn.addEventListener('click', opt.onClick);
    return btn;
  }

  /**
   * @param {{title:string, body:Node, footer?:Array, width?:number, onClose?:Function}} opts
   */
  function openDialog(opts) {
    // 新弹窗打开前把仍在退场动画里的旧弹窗立即收尾，避免旧节点干扰选择器
    closingDialogs.slice().forEach(function (c) { c.finalize(); });
    // 记录触发控件：弹窗从它的大小和位置放大出来，关闭时缩回原处
    var DM = root.WBDialogMotion;
    var originEl = DM ? DM.pickOrigin(opts) : null;
    var originInfo = DM ? DM.measure(originEl) : null;
    var prevFocus = document.activeElement;
    // 用原生 dialog + showModal 进入顶层，弹窗永远相对窗口居中，不受页面滚动/容器变换影响
    var overlay = document.createElement('dialog');
    overlay.className = 'wb-modal';
    var mask = el('div', 'wb-mask');
    var dialog = el('div', 'wb-dialog');
    if (opts.width) dialog.style.maxWidth = opts.width + 'px';

    var head = el('header', 'wb-dialog-head');
    var title = el('h3', 'wb-dialog-title', opts.title || '');
    var closeBtn = el('button', 'wb-close', '×');
    closeBtn.type = 'button';
    closeBtn.title = '关闭';
    head.appendChild(title);
    head.appendChild(closeBtn);

    var body = el('div', 'wb-dialog-body');
    body.appendChild(opts.body);

    var foot = el('footer', 'wb-dialog-foot');

    overlay.appendChild(mask);
    overlay.appendChild(dialog);
    dialog.appendChild(head);
    dialog.appendChild(body);
    dialog.appendChild(foot);

    var motionCtl = DM
      ? DM.create({ overlay: overlay, mask: mask, dialog: dialog, head: head, body: body, foot: foot, originEl: originEl, originRect: originInfo })
      : null;
    var closing = false, finalized = false;

    var handle = {
      el: overlay,
      body: body,
      footer: foot,
      close: close,
      finalize: finalize,
      addButton: function (opt) {
        var btn = makeButton(opt);
        foot.appendChild(btn);
        return btn;
      },
    };

    function finalize() {
      if (finalized) return;
      finalized = true;
      var i = openDialogs.indexOf(handle);
      if (i >= 0) openDialogs.splice(i, 1);
      var ci = closingDialogs.indexOf(handle);
      if (ci >= 0) closingDialogs.splice(ci, 1);
      document.removeEventListener('keydown', onKey, true);
      try {
        if (overlay.open) overlay.close();
      } catch (_) {}
      if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
      restoreFocus(prevFocus);
      if (typeof opts.onClose === 'function') opts.onClose();
    }

    /** immediate=true（模块卸载等）跳过退场动画立即收尾；正常关闭缩回触发控件后收尾 */
    function close(immediate) {
      if (closing) return;
      closing = true;
      var i = openDialogs.indexOf(handle);
      if (i >= 0) openDialogs.splice(i, 1);
      document.removeEventListener('keydown', onKey, true);
      if (immediate || !motionCtl) {
        finalize();
        return;
      }
      closingDialogs.push(handle);
      overlay.classList.add('is-closing');
      if (!motionCtl.playLeave(finalize)) finalize();
    }

    function onKey(e) {
      // 只关闭最上层对话框：叠开的确认框按 Esc 不连带关掉下面的编辑弹窗
      if (e.key === 'Escape' && openDialogs[openDialogs.length - 1] === handle) {
        e.stopPropagation();
        close();
      }
    }

    mask.addEventListener('click', function () { close(); });
    closeBtn.addEventListener('click', function () { close(); });
    overlay.addEventListener('cancel', function (e) {
      e.preventDefault();
      close();
    });
    document.addEventListener('keydown', onKey, true);

    if (opts.footer)
      opts.footer.forEach(function (opt) {
        handle.addButton(opt);
      });

    document.body.appendChild(overlay);
    try {
      overlay.showModal();
    } catch (_) {
      overlay.setAttribute('open', '');
    }
    if (motionCtl) motionCtl.playEnter();
    // 避免默认把焦点落在右上角关闭按钮上：优先聚焦第一个文本输入，其次主按钮，否则聚焦弹窗容器
    function applyInitialFocus() {
      if (!overlay.isConnected) return;
      try {
        var focusTarget = body.querySelector('input[type="text"]:not([disabled]), input:not([type]):not([disabled]), textarea:not([disabled])');
        if (!focusTarget) focusTarget = body.querySelector('select:not([disabled])');
        if (!focusTarget) {
          var fbtns = foot.querySelectorAll('button:not(:disabled)');
          focusTarget = fbtns.length ? fbtns[fbtns.length - 1] : null;
        }
        if (focusTarget && typeof focusTarget.focus === 'function') focusTarget.focus();
        else {
          dialog.setAttribute('tabindex', '-1');
          dialog.focus();
        }
      } catch (_) {}
    }
    applyInitialFocus();
    setTimeout(applyInitialFocus, 0);
    openDialogs.push(handle);
    return handle;
  }

  /** 关闭后把焦点还给触发前的元素（仍挂在文档上时） */
  function restoreFocus(prev) {
    if (prev && prev.isConnected && typeof prev.focus === 'function') prev.focus();
  }

  /**
   * 页面内确认框（替代 window.confirm）
   * @param {string|{title?:string,message?:string,text?:string,detail?:string,confirmLabel?:string,cancelLabel?:string,danger?:boolean,width?:number}} opts
   * @returns {Promise<boolean>}
   */
  function confirmDialog(opts) {
    var o = typeof opts === 'string' ? { message: opts } : opts || {};
    var msg = o.message !== undefined ? o.message : o.text || '';
    return new Promise(function (resolve) {
      var settled = false;
      var prev = document.activeElement;
      function done(value) {
        if (settled) return;
        settled = true;
        resolve(value);
      }
      var body = el('div', 'sf-body');
      if (msg) body.appendChild(el('p', 'sf-hint proj-confirm-msg', msg));
      if (o.detail) {
        var pre = el('pre', 'proj-detail');
        pre.textContent = o.detail;
        body.appendChild(pre);
      }
      var dlg = openDialog({
        title: o.title || '请确认',
        body: body,
        width: o.width || 460,
        onClose: function () {
          done(false);
          restoreFocus(prev);
        },
        footer: [
          { label: o.cancelLabel || '取消', onClick: function () { done(false); dlg.close(); } },
          { label: o.confirmLabel || '确定', primary: !o.danger, danger: !!o.danger, onClick: function () { done(true); dlg.close(); } },
        ],
      });
    });
  }

  /**
   * 页面内提示框（替代 window.alert）
   * @param {string|{title?:string,text?:string,message?:string,detail?:string,okLabel?:string,width?:number}} opts
   * @returns {Promise<void>}
   */
  function messageDialog(opts) {
    var o = typeof opts === 'string' ? { text: opts } : opts || {};
    var text = o.text !== undefined ? o.text : o.message || '';
    return new Promise(function (resolve) {
      var settled = false;
      var prev = document.activeElement;
      function done() {
        if (settled) return;
        settled = true;
        resolve();
      }
      var body = el('div', 'sf-body');
      if (text) body.appendChild(el('p', 'sf-hint', text));
      if (o.detail) {
        var pre = el('pre', 'proj-detail');
        pre.textContent = o.detail;
        body.appendChild(pre);
      }
      var dlg = openDialog({
        title: o.title || '提示',
        body: body,
        width: o.width || 420,
        onClose: function () {
          done();
          restoreFocus(prev);
        },
        footer: [{ label: o.okLabel || '我知道了', primary: true, onClick: function () { done(); dlg.close(); } }],
      });
    });
  }

  /**
   * 锚点下拉菜单。items: [{label, danger?, check?, onClick}]
   * check 为 true/false 时菜单启用固定勾选列（所有名字同一左边界）；不传则保持纯文本老样子。
   * opts 可选：{left, top, align}，用于右键菜单按坐标定位（此时 anchor 可为 null）
   */
  function dropdown(anchor, items, opts) {
    closeMenus();
    var menu = el('div', 'wb-menu');
    var checkable = items.some(function (item) {
      return item && (item.check === true || item.check === false);
    });
    if (checkable) menu.classList.add('wb-menu-checkable');
    items.forEach(function (item) {
      var btn = el('button', 'wb-menu-item' + (item.danger ? ' is-danger' : '') + (item.current ? ' is-current' : ''), checkable ? '' : item.label);
      btn.type = 'button';
      if (checkable) {
        var mark = el('span', 'wb-menu-check');
        if (item.check === true) {
          var tick = el('img', 'wb-menu-check-ico');
          tick.src = '../assets/icons/check.png';
          tick.alt = '';
          tick.draggable = false;
          mark.appendChild(tick);
        }
        btn.appendChild(mark);
        btn.appendChild(el('span', 'wb-menu-label', item.label));
      }
      if (item.current) {
        btn.disabled = true;
        btn.setAttribute('aria-current', 'true');
        btn.title = '当前状态';
      } else if (item.disabled) {
        btn.disabled = true;
        btn.setAttribute('aria-disabled', 'true');
      }
      btn.addEventListener('click', function () {
        if (item.disabled) return;
        close();
        if (typeof item.onClick === 'function') item.onClick();
      });
      menu.appendChild(btn);
    });
    document.body.appendChild(menu);

    var mw = menu.offsetWidth;
    var mh = menu.offsetHeight;
    var left, top;
    var rect = null;
    if (opts && (opts.left != null || opts.top != null)) {
      left = opts.left || 0;
      top = opts.top || 0;
    } else if (anchor && typeof anchor.getBoundingClientRect === 'function') {
      rect = anchor.getBoundingClientRect();
      left = Math.min(window.innerWidth - mw - 8, Math.max(8, rect.right - mw));
      top = rect.bottom + 6;
    } else {
      left = 8;
      top = 8;
    }
    left = Math.max(8, Math.min(window.innerWidth - mw - 8, left));
    // 菜单贴底时上翻：等价于旧实现的 rect.top - mh - 6（top = rect.bottom + 6），
    // 即再回退锚点高度与上下各 6px 间距，首页下拉位置与改动前一致
    if (top + mh > window.innerHeight - 8) top = Math.max(8, rect ? top - mh - rect.height - 12 : top - mh);
    menu.style.left = left + 'px';
    menu.style.top = top + 'px';

    var handle = { el: menu, close: close };

    function onDocDown(e) {
      if (!menu.contains(e.target) && e.target !== anchor) close();
    }
    function onScroll() {
      close();
    }

    /** 键盘操作：↑/↓ 在可用项间移动焦点，Home/End 到首尾，Esc 关闭；回车走按钮原生点击 */
    function enabledButtons() {
      return Array.prototype.slice.call(menu.querySelectorAll('.wb-menu-item:not(:disabled)'));
    }
    function moveFocus(step) {
      var list = enabledButtons();
      if (!list.length) return;
      var at = list.indexOf(document.activeElement);
      var next = at < 0 ? (step > 0 ? 0 : list.length - 1) : (at + step + list.length) % list.length;
      list[next].focus();
    }
    function onMenuKey(e) {
      if (!menu.parentNode) return;
      var ae = document.activeElement;
      var typing = ae && ae !== menu && (ae.tagName === 'INPUT' || ae.tagName === 'TEXTAREA' || ae.tagName === 'SELECT' || ae.isContentEditable);
      if (typing) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        close();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        moveFocus(1);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        moveFocus(-1);
      } else if (e.key === 'Home') {
        e.preventDefault();
        var l1 = enabledButtons();
        if (l1.length) l1[0].focus();
      } else if (e.key === 'End') {
        e.preventDefault();
        var l2 = enabledButtons();
        if (l2.length) l2[l2.length - 1].focus();
      }
    }

    function close() {
      var i = openMenus.indexOf(handle);
      if (i >= 0) openMenus.splice(i, 1);
      document.removeEventListener('mousedown', onDocDown, true);
      window.removeEventListener('resize', onScroll);
      document.removeEventListener('keydown', onMenuKey, true);
      if (menu.parentNode) menu.parentNode.removeChild(menu);
    }

    document.addEventListener('mousedown', onDocDown, true);
    window.addEventListener('resize', onScroll);
    document.addEventListener('keydown', onMenuKey, true);
    openMenus.push(handle);
    return handle;
  }

  function closeMenus() {
    openMenus.slice().forEach(function (m) {
      m.close();
    });
  }

  function closeTransient() {
    closeMenus();
    openDialogs.slice().forEach(function (d) {
      d.close(true);
    });
    closingDialogs.slice().forEach(function (c) { c.finalize(); });
  }

  /**
   * 统一点击规则：mousedown 记录时间，mouseup 在 500ms 内才触发。
   * 只响应左键；子元素上的事件冒泡同样有效。
   */
  function pressClick(node, handler) {
    var downAt = 0;
    node.addEventListener('mousedown', function (e) {
      if (e.button !== undefined && e.button !== 0) {
        downAt = 0;
        return;
      }
      downAt = Date.now();
    });
    node.addEventListener('mouseup', function (e) {
      if (e.button !== undefined && e.button !== 0) return;
      var t = downAt ? Date.now() - downAt : -1;
      downAt = 0;
      if (t < 0 || t > PRESS_MAX_MS) return;
      if (node.__wbPressSuppressUntil && Date.now() < node.__wbPressSuppressUntil) return;
      handler(e);
    });
    node.addEventListener('mouseleave', function () {
      downAt = 0;
    });
  }

  /** 拖放结束后暂时屏蔽点击，避免松手时打开目录 */
  function suppressNextClick(node, ms) {
    if (!node) return;
    node.__wbPressSuppressUntil = Date.now() + (ms || 400);
  }

  O.ui = {
    openDialog: openDialog,
    confirm: confirmDialog,
    message: messageDialog,
    dropdown: dropdown,
    closeMenus: closeMenus,
    closeTransient: closeTransient,
  };
  O.el = el;
  O.esc = esc;
  O.form = {
    fieldRow: fieldRow,
    errNode: errNode,
    showErr: showErr,
    field: lcField,
    input: lcInput,
  };
  O.pressClick = pressClick;
  O.suppressNextClick = suppressNextClick;
})(window);
