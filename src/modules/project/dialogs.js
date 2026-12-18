/**
 * 项目管理 · 弹窗
 * ---------------------------------------------------------------
 * 全部基于 WBOverlay.ui.openDialog，不自己造浮层：
 *   openNewProjectDialog  新建项目（填名称 → 由调用方弹目录选择）
 *   openTagDialog         新建 / 修改标签（三项必填 + 索引名正则）
 *   confirm               确认框（返回 Promise<boolean>）
 *   message               单按钮提示（含可复制的路径详情）
 */
(function (root) {
  'use strict';
  var O = root.WBOverlay;
  var M = root.WBProjectModel;

  function el(tag, cls, text) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function row(labelText, control) {
    var wrap = el('div', 'sf-row');
    wrap.appendChild(el('label', 'sf-label', labelText));
    var box = el('div', 'sf-control');
    box.appendChild(control);
    wrap.appendChild(box);
    return wrap;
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

  // ---------------- 新建项目 ----------------

  /** Windows 目录名里不能出现的字符：路径分隔符与保留符号 */
  var NAME_ILLEGAL_RE = /[\\/:*?"<>|]/g;

  /**
   * 项目名称清洗：去掉非法字符与首尾空格 / 点（Windows 不允许目录名以点或空格结尾）。
   * 返回值直接用于建目录与显示，避免 `..\..\temp` 这类名字把目录建到父目录之外。
   */
  function sanitizeProjectName(raw) {
    var v = String(raw === undefined || raw === null ? '' : raw);
    v = v.replace(NAME_ILLEGAL_RE, '');
    return v.replace(/^[\s.]+|[\s.]+$/g, '');
  }

  /** 名称校验：通过返回空串，否则返回中文提示；只有通过后才允许提交 */
  function projectNameError(raw) {
    var clean = sanitizeProjectName(raw);
    if (!clean) return '项目名称不能为空，也不能只由空格、点或路径符号组成';
    if (clean === '.' || clean === '..') return '项目名称不能是「.」或「..」';
    if (clean.length > 40) return '项目名称不要超过 40 个字';
    return '';
  }

  function openNewProjectDialog(opts) {
    var options = opts || {};
    var existing = Array.isArray(options.existing) ? options.existing : [];

    var body = el('div', 'sf-body');
    body.appendChild(
      el(
        'p',
        'sf-hint',
        '填写项目名称后，下一步会让你选择父目录；应用会在父目录下建同名文件夹，并按当前标准目录树补齐资料目录。父目录已有同名文件夹时直接复用，只补缺失的目录。'
      )
    );

    var input = el('input', 'fd-input');
    input.type = 'text';
    input.maxLength = 40;
    input.value = options.initialName || '';
    input.placeholder = '例如：A1234 前保险杠';
    var err = errNode();

    body.appendChild(fieldRow('项目名称', input, err));

    var customerInput = el('input', 'fd-input proj-customer-input');
    customerInput.type = 'text';
    customerInput.maxLength = 20;
    customerInput.spellcheck = false;
    customerInput.value = options.initialCustomer || '';
    customerInput.placeholder = '例如：北汽（可留空，归入未分组）';
    body.appendChild(fieldRow('主机厂', customerInput, null));

    var dupHint = el('p', 'sf-hint');
    dupHint.hidden = true;
    body.appendChild(dupHint);

    function refreshDup() {
      var v = sanitizeProjectName(input.value);
      var dup = v && existing.indexOf(v) !== -1;
      dupHint.hidden = !dup;
      dupHint.textContent = dup ? '提示：已存在同名项目，新建后会成为另一个项目（目录若同名则复用）。' : '';
    }
    input.addEventListener('input', function () {
      showErr(err, '');
      refreshDup();
    });
    refreshDup();

    function submit() {
      var message = projectNameError(input.value);
      if (message) {
        showErr(err, message);
        input.focus();
        return;
      }
      var name = sanitizeProjectName(input.value);
      var customer = customerInput.value.trim().slice(0, 20);
      dialog.close();
      if (typeof options.onSubmit === 'function') options.onSubmit(name, customer);
    }

    function onKey(e) {
      if (e.key === 'Enter') submit();
    }
    input.addEventListener('keydown', onKey);
    customerInput.addEventListener('keydown', onKey);

    var dialog = O.ui.openDialog({
      title: '新建项目',
      body: body,
      width: 480,
      footer: [
        { label: '取消', onClick: function () {} },
        { label: '下一步：选择父目录', primary: true, onClick: submit },
      ],
    });

    var buttons = dialog.footer.querySelectorAll('button');
    if (buttons[0]) buttons[0].onclick = dialog.close;

    input.focus();
    input.select();
  }

  // ---------------- 标签 ----------------

  /**
   * @param {{mode?:'create'|'edit', section:string, initial?:object, onSubmit:Function}} opts
   */
  function openTagDialog(opts) {
    var options = opts || {};
    var isEdit = options.mode === 'edit';
    var initial = options.initial || {};
    var section = options.section || initial.section || '';
    // 所属版块名要按「当前项目的版块表」解析；版块可能已被删除，解析不到时给安全占位
    var secList =
      root.WBSections && typeof root.WBSections.sections === 'function'
        ? root.WBSections.sections()
        : M.listSections(root.Workbench && root.Workbench.storage && root.Workbench.storage.activeProject ? root.Workbench.storage.activeProject() : null);
    var secInfo = M.sectionById(section, secList);

    var body = el('div', 'sf-body');
    body.appendChild(
      el(
        'p',
        'sf-hint',
        isEdit
          ? '修改只改变标签指向，不搬动磁盘上已有的历史 md。'
          : '三项都必填。索引名称只允许英文、数字、下划线、短横线。'
      )
    );

    body.appendChild(row('所属版块', el('div', 'proj-static', secInfo ? secInfo.name : '未归属版块（原版块已移除）')));

    var nameInput = el('input', 'fd-input');
    nameInput.type = 'text';
    nameInput.maxLength = 40;
    nameInput.value = initial.name || '';
    nameInput.placeholder = '例如：前保险杠 2D 图';
    var nameErr = errNode();
    body.appendChild(fieldRow('标签名称', nameInput, nameErr));

    var indexInput = el('input', 'fd-input');
    indexInput.type = 'text';
    indexInput.maxLength = 60;
    indexInput.spellcheck = false;
    indexInput.value = initial.index || '';
    indexInput.placeholder = '例如：front_bumper_2d';
    var indexErr = errNode();
    body.appendChild(fieldRow('索引名称', indexInput, indexErr));

    var pathInput = el('input', 'fd-input');
    pathInput.type = 'text';
    pathInput.spellcheck = false;
    pathInput.value = initial.path || '';
    pathInput.placeholder = '例如：D:\\项目\\A1234\\2_WIP\\01_2D';
    pathInput.style.userSelect = 'text';

    var pickBtn = el('button', 'btn btn-sm', '选择目录…');
    pickBtn.type = 'button';
    var pathRow = el('div', 'proj-path-row');
    pathRow.appendChild(pathInput);
    pathRow.appendChild(pickBtn);

    var pathErr = errNode();
    body.appendChild(fieldRow('目标路径', pathRow, pathErr));

    var preview = el('p', 'sf-hint');
    body.appendChild(preview);

    function refreshPreview() {
      var index = indexInput.value.trim();
      var path = pathInput.value.trim();
      if (!index || !path) {
        preview.textContent = '';
        return;
      }
      preview.textContent = '将创建/复用索引文件：' + M.joinPath(path, M.mdFileName(index));
    }

    // 索引名当场校验：输入中文或空格立即提示
    indexInput.addEventListener('input', function () {
      var v = indexInput.value.trim();
      if (!v) showErr(indexErr, '');
      else if (!M.INDEX_NAME_RE.test(v)) showErr(indexErr, '只能使用英文、数字、下划线、短横线');
      else showErr(indexErr, '');
      refreshPreview();
    });
    nameInput.addEventListener('input', function () {
      showErr(nameErr, '');
    });
    pathInput.addEventListener('input', function () {
      showErr(pathErr, '');
      refreshPreview();
    });
    refreshPreview();

    pickBtn.addEventListener('click', function () {
      var bridge = window.wbProject;
      if (!bridge) {
        showErr(pathErr, '文件接口未就绪');
        return;
      }
      Promise.resolve(bridge.pickDirectory()).then(
        function (dir) {
          if (!dir) return;
          pathInput.value = dir;
          showErr(pathErr, '');
          refreshPreview();
        },
        function (e) {
          showErr(pathErr, '选择目录失败：' + ((e && e.message) || '未知错误'));
        }
      );
    });

    function submit() {
      var check = M.validateTagInput({ name: nameInput.value, index: indexInput.value, path: pathInput.value });
      showErr(nameErr, check.errors.name);
      showErr(indexErr, check.errors.index);
      showErr(pathErr, check.errors.path);
      if (!check.ok) {
        if (check.errors.name) nameInput.focus();
        else if (check.errors.index) indexInput.focus();
        else pathInput.focus();
        return;
      }
      dialog.close();
      if (typeof options.onSubmit === 'function') {
        options.onSubmit({ name: check.value.name, index: check.value.index, path: check.value.path, section: section });
      }
    }

    nameInput.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') submit();
    });
    indexInput.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') submit();
    });
    pathInput.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') submit();
    });

    var dialog = O.ui.openDialog({
      title: isEdit ? '修改标签' : '添加标签',
      body: body,
      width: 560,
      footer: [
        { label: '取消', onClick: function () {} },
        { label: isEdit ? '保存' : '创建标签', primary: true, onClick: submit },
      ],
    });

    var buttons = dialog.footer.querySelectorAll('button');
    if (buttons[0]) buttons[0].onclick = dialog.close;

    nameInput.focus();
    nameInput.select();
  }

  // ---------------- 通用确认 / 提示 ----------------

  /** @returns {Promise<boolean>} */
  function confirm(opts) {
    var options = opts || {};
    return new Promise(function (resolve) {
      var settled = false;
      function done(value) {
        if (settled) return;
        settled = true;
        resolve(value);
      }

      var body = el('div', 'sf-body');
      if (options.message) body.appendChild(el('p', 'sf-hint proj-confirm-msg', options.message));
      if (options.detail) {
        var pre = el('pre', 'proj-detail');
        pre.textContent = options.detail;
        body.appendChild(pre);
      }

      var dialog = O.ui.openDialog({
        title: options.title || '请确认',
        body: body,
        width: 460,
        onClose: function () {
          done(false);
        },
        footer: [
          {
            label: options.cancelLabel || '取消',
            onClick: function () {
              done(false);
              dialog.close();
            },
          },
          {
            label: options.confirmLabel || '确定',
            primary: !options.danger,
            danger: !!options.danger,
            onClick: function () {
              done(true);
              dialog.close();
            },
          },
        ],
      });
    });
  }

  function message(opts) {
    var options = opts || {};
    var body = el('div', 'sf-body');
    if (options.text) body.appendChild(el('p', 'sf-hint', options.text));
    if (options.detail) {
      var pre = el('pre', 'proj-detail');
      pre.textContent = options.detail;
      body.appendChild(pre);
    }
    var dialog = O.ui.openDialog({
      title: options.title || '提示',
      body: body,
      width: 480,
      footer: [
        {
          label: '我知道了',
          primary: true,
          onClick: function () {
            dialog.close();
          },
        },
      ],
    });
    return dialog;
  }

  /** 项目信息弹窗：主机厂 + 手动状态（进行中 / 已完成 / 已归档） */
  function openProjectInfoDialog(opts) {
    var o = opts || {};
    var project = o.project || {};
    var NM = root.WBHomeProjectNavModel;
    var labels = NM ? NM.STATUS_LABEL : { doing: '进行中', done: '已完成', archived: '已归档' };
    var body = el('div', 'sf-body');
    body.appendChild(
      el('p', 'sf-hint', '修改主机厂与项目状态；状态手动选择，决定首页左侧导航栏的「进行中 / 已完成 / 已归档」筛选。')
    );
    var customerInput = el('input', 'fd-input proj-info-customer');
    customerInput.type = 'text';
    customerInput.maxLength = 20;
    customerInput.spellcheck = false;
    customerInput.value = typeof project.customer === 'string' ? project.customer : '';
    customerInput.placeholder = '例如：北汽（可留空，归入未分组）';
    customerInput.setAttribute('list', 'proj-customer-list');
    var dl = el('datalist');
    dl.id = 'proj-customer-list';
    (Array.isArray(o.customers) ? o.customers : []).forEach(function (c) {
      var opt = el('option');
      opt.value = c;
      dl.appendChild(opt);
    });
    body.appendChild(fieldRow('主机厂', customerInput, null));
    body.appendChild(dl);
    var select = el('select', 'lc-select proj-info-status');
    ['doing', 'done', 'archived'].forEach(function (k) {
      var opt = el('option', null, labels[k] || k);
      opt.value = k;
      select.appendChild(opt);
    });
    select.value = project.status === 'done' || project.status === 'archived' ? project.status : 'doing';
    body.appendChild(fieldRow('项目状态', select, null));
    var dialog = O.ui.openDialog({
      title: '项目信息',
      body: body,
      width: 460,
      footer: [
        { label: '取消', onClick: function () {} },
        {
          label: '保存',
          primary: true,
          onClick: function () {
            var val = { customer: customerInput.value.trim().slice(0, 20), status: select.value };
            dialog.close();
            if (typeof o.onSubmit === 'function') o.onSubmit(val);
          },
        },
      ],
    });
    var buttons = dialog.footer.querySelectorAll('button');
    if (buttons[0]) buttons[0].onclick = dialog.close;
    customerInput.focus();
    customerInput.select();
    return dialog;
  }

  root.WBProjectDialogs = {
    sanitizeProjectName: sanitizeProjectName,
    projectNameError: projectNameError,
    openNewProjectDialog: openNewProjectDialog,
    openProjectInfoDialog: openProjectInfoDialog,
    openTagDialog: openTagDialog,
    confirm: confirm,
    message: message,
  };
})(window);
