/**
 * 知识库 · 标准件库弹窗（新建大类 / 整理散落文件 / 关联到项目 / 打开文件夹）
 * ---------------------------------------------------------------
 * 只负责弹窗交互；真正的文件读取与移动在主进程，关联写入走 WBProjectRefDialogs。
 */
(function (root) {
  'use strict';
  var O = root.WBOverlay;
  var KM = root.WBKnowledgeModel;

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  }
  function errorText(res, fallback) {
    return (res && res.error) || fallback || '操作失败';
  }
  function msg(title, text) {
    if (O && O.ui) O.ui.message({ title: title, text: text || '' });
  }

  function create(deps) {
    var D = deps || {};
    var bridge = D.bridge;
    var storage = D.storage;
    var rerender = typeof D.rerender === 'function' ? D.rerender : function () {};
    var onChanged = typeof D.onChanged === 'function' ? D.onChanged : function () {};

    function data() {
      var d = storage && storage.get ? storage.get() : null;
      return d || {};
    }
    function rootPath() {
      return (bridge && bridge.getState && bridge.getState().config && bridge.getState().config.standardPartsPath) || '';
    }
    // ---------------- 弹窗 ----------------
    function textDialog(opts) {
      var o = opts || {};
      var body = el('div', 'sf-body');
      if (o.hint) body.appendChild(el('p', 'sf-hint', o.hint));
      var row = el('div', 'sf-row');
      row.appendChild(el('label', 'sf-label', o.label || ''));
      var box = el('div', 'sf-control');
      var input = el('input', 'fd-input');
      input.type = 'text';
      if (o.maxLength) input.maxLength = o.maxLength;
      if (o.placeholder) input.placeholder = o.placeholder;
      input.value = o.value || '';
      input.setAttribute('data-field', o.field || 'value');
      box.appendChild(input);
      if (o.extra) box.appendChild(o.extra);
      var err = el('div', 'proj-field-err');
      err.hidden = true;
      box.appendChild(err);
      row.appendChild(box);
      body.appendChild(row);
      var busy = false;
      function submit() {
        if (busy) return;
        var val = input.value.trim();
        err.hidden = true;
        busy = true;
        Promise.resolve(o.onSubmit(val, function (msgText) {
          busy = false;
          if (msgText) {
            err.textContent = msgText;
            err.hidden = false;
            input.focus();
          } else {
            dialog.close();
          }
        })).catch(function () {
          busy = false;
          err.textContent = '操作失败';
          err.hidden = false;
        });
      }
      var dialog = O.ui.openDialog({
        title: o.title || '',
        body: body,
        width: 500,
        footer: [
          { label: '取消', onClick: function () {} },
          { label: o.submitLabel || '确定', primary: true, onClick: submit },
        ],
      });
      var buttons = dialog.footer.querySelectorAll('button');
      if (buttons[0]) buttons[0].onclick = dialog.close;
      setTimeout(function () {
        try {
          input.focus();
          input.select();
        } catch (_) {}
      }, 30);
      return dialog;
    }

    function chooseCategory() {
      if (!rootPath()) return;
      textDialog({
        title: '新建大类',
        hint: '大类就是标准件库根目录下的一个文件夹，例如：卡扣类、螺钉类。',
        label: '大类名称',
        field: 'category-name',
        placeholder: '例如：卡扣类',
        maxLength: 60,
        submitLabel: '新建',
        onSubmit: function (val, done) {
          if (!val) return done('请填写大类名称');
          return bridge.createStandardCategory(val).then(function (res) {
            if (!res || !res.ok) return done(errorText(res, '新建大类失败'));
            done('');
            onChanged();
          });
        },
      });
    }

    function organizeDialog(issue, scan) {
      if (!issue || !scan) return;
      var cats = (scan.categories || []).map(function (c) { return c.name; });
      var body = el('div', 'sf-body');
      body.appendChild(
        el('p', 'sf-hint', '把这一组散落文件整理进一个标准件文件夹。同名不同格式的文件算同一个标准件；不会覆盖同名文件夹或文件。')
      );
      var filesRow = el('div', 'sf-row kn-std-filelist-row');
      filesRow.appendChild(el('label', 'sf-label', '要移动的文件'));
      filesRow.appendChild(el('div', 'sf-control kn-std-filelist', issue.files.join('、')));
      body.appendChild(filesRow);

      var catRow = el('div', 'sf-row');
      catRow.appendChild(el('label', 'sf-label', '放到哪个大类'));
      var catBox = el('div', 'sf-control');
      var catSel = el('select', 'lc-select');
      catSel.setAttribute('data-field', 'category');
      cats.forEach(function (c) {
        var opt = el('option', null, c);
        opt.value = c;
        catSel.appendChild(opt);
      });
      if (issue.category && cats.indexOf(issue.category) !== -1) catSel.value = issue.category;
      catBox.appendChild(catSel);
      var newCatInput = el('input', 'fd-input');
      newCatInput.type = 'text';
      newCatInput.maxLength = 60;
      newCatInput.placeholder = '或新建大类名称（填了就新建，不用先手动建）';
      newCatInput.setAttribute('data-field', 'new-category');
      catBox.appendChild(newCatInput);
      var catErr = el('div', 'proj-field-err');
      catErr.hidden = true;
      catBox.appendChild(catErr);
      catRow.appendChild(catBox);
      body.appendChild(catRow);

      var nameRow = el('div', 'sf-row');
      nameRow.appendChild(el('label', 'sf-label', '标准件文件夹名称'));
      var nameBox = el('div', 'sf-control');
      var nameInput = el('input', 'fd-input');
      nameInput.type = 'text';
      nameInput.maxLength = 60;
      nameInput.value = issue.name || '';
      nameInput.setAttribute('data-field', 'part-name');
      nameBox.appendChild(nameInput);
      var nameErr = el('div', 'proj-field-err');
      nameErr.hidden = true;
      nameBox.appendChild(nameErr);
      nameRow.appendChild(nameBox);
      body.appendChild(nameRow);

      var busy = false;
      function submit() {
        if (busy) return;
        catErr.hidden = true;
        nameErr.hidden = true;
        var newCat = newCatInput.value.trim();
        var targetCat = newCat || catSel.value;
        var partName = nameInput.value.trim();
        if (!targetCat) {
          catErr.textContent = '请选择或填写目标大类';
          catErr.hidden = false;
          return;
        }
        if (!partName) {
          nameErr.textContent = '请填写标准件文件夹名称';
          nameErr.hidden = false;
          return;
        }
        busy = true;
        var prep = newCat && cats.indexOf(newCat) === -1 ? bridge.createStandardCategory(newCat) : Promise.resolve({ ok: true });
        Promise.resolve(prep)
          .then(function (res) {
            if (!res || !res.ok) {
              if (newCat && cats.indexOf(newCat) !== -1) return { ok: true };
              throw new Error(errorText(res, '新建大类失败'));
            }
            return bridge.organizeStandardFiles({
              source: issue.source,
              sourceCategory: issue.sourceCategory,
              category: targetCat,
              name: partName,
              files: issue.files,
            });
          })
          .then(function (res) {
            busy = false;
            if (!res || !res.ok) {
              var text = errorText(res, '整理失败');
              nameErr.textContent = text;
              nameErr.hidden = false;
              return;
            }
            dialog.close();
            onChanged();
          })
          .catch(function (err) {
            busy = false;
            var text = (err && err.message) || '整理失败';
            catErr.textContent = text;
            catErr.hidden = false;
          });
      }
      var dialog = O.ui.openDialog({
        title: '整理成标准件',
        body: body,
        width: 540,
        footer: [
          { label: '取消', onClick: function () {} },
          { label: '整理', primary: true, onClick: submit },
        ],
      });
      var buttons = dialog.footer.querySelectorAll('button');
      if (buttons[0]) buttons[0].onclick = dialog.close;
    }

    function associateDialog(cat, name) {
      var list = (Array.isArray(data().projects) ? data().projects : []).filter(function (p) {
        return p && p.id;
      });
      if (!list.length) {
        msg('还没有项目', '请先到「项目管理」新建项目，再回来关联标准件。');
        return;
      }
      var body = el('div', 'sf-body');
      body.appendChild(el('p', 'sf-hint', '选一个项目，把这个标准件记到它的参考里；同步后 Obsidian 里会生成项目与标准件的双链。'));
      var pRow = el('div', 'sf-row');
      pRow.appendChild(el('label', 'sf-label', '关联到项目'));
      var pBox = el('div', 'sf-control');
      var sel = el('select', 'lc-select');
      sel.setAttribute('data-field', 'project');
      list.forEach(function (p) {
        var opt = el('option', null, (p.name || '未命名项目') + (p.customer ? '（' + p.customer + '）' : ''));
        opt.value = p.id;
        sel.appendChild(opt);
      });
      var activeId = data().activeProjectId || '';
      if (activeId && list.some(function (p) { return p.id === activeId; })) sel.value = activeId;
      pBox.appendChild(sel);
      var pErr = el('div', 'proj-field-err');
      pErr.hidden = true;
      pBox.appendChild(pErr);
      pRow.appendChild(pBox);
      body.appendChild(pRow);
      var nRow = el('div', 'sf-row');
      nRow.appendChild(el('label', 'sf-label', '说明（可选）'));
      var nBox = el('div', 'sf-control');
      var noteInput = el('input', 'fd-input');
      noteInput.type = 'text';
      noteInput.maxLength = KM ? KM.MAX_NOTE : 200;
      noteInput.placeholder = '例如：用在前保支架固定处（可留空）';
      noteInput.setAttribute('data-field', 'note');
      nBox.appendChild(noteInput);
      nRow.appendChild(nBox);
      body.appendChild(nRow);
      var busy = false;
      function submit() {
        if (busy) return;
        pErr.hidden = true;
        var pid = sel.value;
        if (!pid) {
          pErr.textContent = '请选择项目';
          pErr.hidden = false;
          return;
        }
        busy = true;
        Promise.resolve(root.WBProjectRefDialogs.addStandardRef(pid, cat, name, noteInput.value.trim()))
          .then(function (res) {
            busy = false;
            if (!res || !res.ok) {
              pErr.textContent = errorText(res, '关联失败');
              pErr.hidden = false;
              return;
            }
            dialog.close();
            onChanged();
          })
          .catch(function (err) {
            busy = false;
            pErr.textContent = (err && err.message) || '关联失败';
            pErr.hidden = false;
          });
      }
      var dialog = O.ui.openDialog({
        title: '关联到项目',
        body: body,
        width: 500,
        footer: [
          { label: '取消', onClick: function () {} },
          { label: '关联', primary: true, onClick: submit },
        ],
      });
      var buttons = dialog.footer.querySelectorAll('button');
      if (buttons[0]) buttons[0].onclick = dialog.close;
    }

    function openDir(path) {
      if (!path) return;
      var api = root.wbProject;
      if (!api || typeof api.openPath !== 'function') {
        msg('无法打开文件夹', '当前环境不支持打开文件夹');
        return;
      }
      Promise.resolve(api.openPath(path)).then(
        function (res) {
          if (!res || !res.ok) msg('无法打开文件夹', '文件夹不存在或已被移动：' + path);
        },
        function (err) {
          msg('无法打开文件夹', (err && err.message) || '未知错误');
        }
      );
    }


    return {
      chooseCategory: chooseCategory,
      organize: organizeDialog,
      associate: associateDialog,
      openDir: openDir,
    };
  }

  root.WBKnowledgeStandardDialogs = { create: create };
})(window);
