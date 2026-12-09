/**
 * 通用浮层：对话框、下拉菜单
 * ---------------------------------------------------------------
 * 浮层挂在 document.body 上，不在模块容器内，
 * 因此 store 重绘不会把正在编辑的表单清掉。
 * 模块卸载时调用 closeTransient() 统一收口，避免残留监听。
 */
(function (root) {
  'use strict';
  var H = (root.WBHome = root.WBHome || {});

  var openDialogs = [];
  var openMenus = [];

  function el(tag, cls, text) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function makeButton(opt) {
    var btn = el('button', 'btn' + (opt.primary ? ' btn-primary' : '') + (opt.danger ? ' is-danger' : ''), opt.label);
    btn.type = 'button';
    if (typeof opt.onClick === 'function') btn.addEventListener('click', opt.onClick);
    return btn;
  }

  /**
   * @param {{title:string, body:Node, footer?:Array, width?:number}} opts
   */
  function openDialog(opts) {
    var overlay = el('div', 'wb-modal');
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

    var handle = {
      el: overlay,
      body: body,
      footer: foot,
      close: close,
      addButton: function (opt) {
        var btn = makeButton(opt);
        foot.appendChild(btn);
        return btn;
      },
    };

    function close() {
      var i = openDialogs.indexOf(handle);
      if (i >= 0) openDialogs.splice(i, 1);
      document.removeEventListener('keydown', onKey, true);
      if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
      if (typeof opts.onClose === 'function') opts.onClose();
    }

    function onKey(e) {
      if (e.key === 'Escape') {
        e.stopPropagation();
        close();
      }
    }

    mask.addEventListener('click', close);
    closeBtn.addEventListener('click', close);
    document.addEventListener('keydown', onKey, true);

    if (opts.footer) opts.footer.forEach(function (opt) {
      handle.addButton(opt);
    });

    document.body.appendChild(overlay);
    openDialogs.push(handle);
    return handle;
  }

  /**
   * 锚点下拉菜单。items: [{label, danger?, onClick}]
   */
  function dropdown(anchor, items) {
    closeMenus();
    var menu = el('div', 'wb-menu');
    items.forEach(function (item) {
      var btn = el('button', 'wb-menu-item' + (item.danger ? ' is-danger' : ''), item.label);
      btn.type = 'button';
      btn.addEventListener('click', function () {
        close();
        if (typeof item.onClick === 'function') item.onClick();
      });
      menu.appendChild(btn);
    });
    document.body.appendChild(menu);

    var rect = anchor.getBoundingClientRect();
    var mw = menu.offsetWidth;
    var mh = menu.offsetHeight;
    var left = Math.min(window.innerWidth - mw - 8, Math.max(8, rect.right - mw));
    var top = rect.bottom + 6;
    if (top + mh > window.innerHeight - 8) top = Math.max(8, rect.top - mh - 6);
    menu.style.left = left + 'px';
    menu.style.top = top + 'px';

    var handle = { el: menu, close: close };

    function onDocDown(e) {
      if (!menu.contains(e.target) && e.target !== anchor) close();
    }
    function onScroll() {
      close();
    }

    function close() {
      var i = openMenus.indexOf(handle);
      if (i >= 0) openMenus.splice(i, 1);
      document.removeEventListener('mousedown', onDocDown, true);
      window.removeEventListener('resize', onScroll);
      if (menu.parentNode) menu.parentNode.removeChild(menu);
    }

    document.addEventListener('mousedown', onDocDown, true);
    window.addEventListener('resize', onScroll);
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
      d.close();
    });
  }

  H.ui = {
    openDialog: openDialog,
    dropdown: dropdown,
    closeMenus: closeMenus,
    closeTransient: closeTransient,
  };
})(window);
