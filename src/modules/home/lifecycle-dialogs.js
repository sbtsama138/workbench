/**
 * 首页 · 阶段甘特图页面弹窗（编辑交付物 / 类别 / 阶段 / 日期标记 pin）
 * ---------------------------------------------------------------
 * 弹窗一律走 WBOverlay.ui.openDialog（挂 body，模块卸载时 closeTransient 收口）。
 * 只收集表单并回调，不直接读写 storage；写盘由 home/module.js 统一 mutate。
 * 交付物弹窗：名称 / 所属类别 / 起止日期（独立于阶段）/ 描述，校验 itemRangeError。
 * 阶段弹窗：名称 / 起止日期 / 颜色（颜色选择器 + #rrggbb 文本输入），校验 stageRangeError 与颜色格式。
 * 标记弹窗：日期可改期（下拉选日期；目标日期已有标记时由上层 validateDate 拦下）+ 名称；编辑时展示完成情况与改期记录。
 * 交付物 / 标记详情：完成情况（按时完成 / 超期 N 天完成）+ 改期记录列表；改期确认三选（记录 / 不记录 / 取消）。
 * 对外：window.WBLifecycleDialogs = { openItem, openGroup, openStage, openPin, confirmReschedule }
 */
(function (root) {
  'use strict';

  var O = root.WBOverlay;
  var LM = root.WBLifecycleModel;
  var REC = root.WBLifecycleRecord;

  function el(tag, cls, text) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function field(labelText, control) {
    var row = el('div', 'lc-field');
    row.appendChild(el('span', 'lc-field-label', labelText));
    row.appendChild(control);
    return row;
  }

  function input(value, maxLen) {
    var node = el('input', 'lc-input');
    node.type = 'text';
    node.maxLength = maxLen;
    node.spellcheck = false;
    node.value = value || '';
    return node;
  }

  function dateInput(value, cls) {
    var node = el('input', 'lc-input lc-date' + (cls ? ' ' + cls : ''));
    node.type = 'date';
    node.value = value || '';
    node.spellcheck = false;
    return node;
  }

  var MAX_NAME = (LM && LM.MAX_NAME) || 40;

  /**
   * 弹窗内删除二次确认：把底部按钮临时换成「取消 / 确认删除」并把提问显示在提示区。
   * 不用 window.confirm：Electron 在 Windows 上原生确认框关闭后窗口会失去键盘焦点，
   * 之后弹出的输入框无法键入（直到窗口被切出再切回）；页面内确认不触碰原生对话框。
   * buildFooter：正常状态底部按钮工厂；restoreFocus：取消确认后恢复焦点的输入框。
   */
  function armConfirm(dlg, err, message, onConfirm, buildFooter, restoreFocus) {
    function setFooter(buttons) {
      dlg.footer.innerHTML = '';
      return buttons.map(function (opt) {
        return dlg.addButton(opt);
      });
    }
    err.textContent = message;
    err.hidden = false;
    var nodes = setFooter([
      {
        label: '取消',
        onClick: function () {
          err.hidden = true;
          err.textContent = '';
          setFooter(buildFooter());
          if (restoreFocus && typeof restoreFocus.focus === 'function') restoreFocus.focus();
        },
      },
      {
        label: '确认删除',
        danger: true,
        onClick: function () {
          dlg.close();
          if (typeof onConfirm === 'function') onConfirm();
        },
      },
    ]);
    if (nodes[0] && typeof nodes[0].focus === 'function') nodes[0].focus();
  }


  /** 改期确认三选：resolve 'record' | 'skip' | 'cancel'（关窗/Esc 视为 cancel） */
  function confirmReschedule(opts) {
    var o = opts || {};
    var from = o.kind === 'item'
      ? (o.fromStart === o.fromEnd ? o.fromStart : o.fromStart + ' ~ ' + o.fromEnd)
      : o.from;
    var to = o.kind === 'item'
      ? (o.toStart === o.toEnd ? o.toStart : o.toStart + ' ~ ' + o.toEnd)
      : o.to;
    var what = o.kind === 'item' ? '交付物' : '标记';
    return new Promise(function (resolve) {
      var settled = false;
      function done(v) { if (settled) return; settled = true; resolve(v); }
      var body = el('div', 'lc-form');
      body.appendChild(el('p', 'lc-form-hint', what + '计划日期从 ' + from + ' 改为 ' + to + '。是否记录此次改期？记录后会在详情里显示改期记录。'));
      var dlg = O.ui.openDialog({
        title: '记录此次改期？',
        body: body,
        width: 420,
        onClose: function () { done('cancel'); },
        footer: [
          { label: '记录', primary: true, onClick: function () { done('record'); dlg.close(); } },
          { label: '不记录', onClick: function () { done('skip'); dlg.close(); } },
          { label: '取消', onClick: function () { done('cancel'); dlg.close(); } },
        ],
      });
    });
  }

  function openItem(opts) {
    var o = opts || {};
    var item = o.item || null;
    var groups = Array.isArray(o.groups) ? o.groups : [];
    var fallback = o.defaultRange || { start: LM.todayStr(), end: LM.addDays(LM.todayStr(), 13) };
    var nameInput = input(item ? item.name : '', MAX_NAME);
    nameInput.placeholder = '例如：DFM';

    var select = el('select', 'lc-select');
    groups.forEach(function (g) {
      var opt = el('option', null, g.code + '  ' + g.name);
      opt.value = g.id;
      select.appendChild(opt);
    });
    select.value = (item && item.groupId) || o.defaultGroupId || (groups[0] && groups[0].id) || '';

    var startInput = dateInput(item ? item.start : fallback.start, 'lc-date-start');
    var endInput = dateInput(item ? item.end : fallback.end, 'lc-date-end');

    var descInput = el('textarea', 'lc-textarea');
    descInput.maxLength = (LM && LM.MAX_DESC) || 400;
    descInput.rows = 3;
    descInput.spellcheck = false;
    descInput.placeholder = '交付物描述（可选）';
    descInput.value = item ? item.desc || '' : '';
    nameInput.style.userSelect = 'text';
    descInput.style.userSelect = 'text';

    var err = el('div', 'lc-form-err');
    err.hidden = true;

    var body = el('div', 'lc-form');
    body.appendChild(field('名称', nameInput));
    body.appendChild(field('所属类别', select));
    body.appendChild(field('开始日期', startInput));
    body.appendChild(field('结束日期', endInput));
    body.appendChild(field('描述', descInput));
    if (item) {
      var hist = root.WBLifecycleHistoryUI ? root.WBLifecycleHistoryUI.historyBlock(item, 'item', item.end, o.today) : null;
      if (hist) body.appendChild(hist);
    }
    body.appendChild(err);
    body.appendChild(
      el('p', 'lc-form-hint', '交付物在时间轴上显示为一条连续进度条，起止日期独立于阶段；之后调整阶段日期不会联动交付物。')
    );

    function footerButtons() {
      var footer = [];
      if (item) {
        footer.push({
          label: '删除',
          danger: true,
          onClick: function () {
            armConfirm(
              dlg,
              err,
              '确定删除交付物「' + item.name + '」吗？',
              function () {
                if (typeof o.onDelete === 'function') o.onDelete();
              },
              footerButtons,
              nameInput
            );
          },
        });
      }
      footer.push({ label: '取消', onClick: function () { dlg.close(); } });
      footer.push({
        label: item ? '保存' : '添加',
        primary: true,
        onClick: function () {
          var name = nameInput.value.trim();
          if (!name) {
            err.textContent = '请填写名称';
            err.hidden = false;
            nameInput.focus();
            return;
          }
          var start = startInput.value.trim();
          var end = endInput.value.trim();
          var rangeErr = LM.itemRangeError(start, end);
          if (rangeErr) {
            err.textContent = rangeErr;
            err.hidden = false;
            startInput.focus();
            return;
          }
          var data = { name: name, groupId: select.value, desc: descInput.value.trim(), start: start, end: end };
          dlg.close();
          if (typeof o.onSave === 'function') o.onSave(data);
        },
      });
      return footer;
    }

    var dlg = O.ui.openDialog({ title: item ? '编辑交付物' : '添加交付物', body: body, width: 460, footer: footerButtons() });
    nameInput.focus();
    nameInput.select();
  }

  function openGroup(opts) {
    var o = opts || {};
    var group = o.group || null;
    var codeInput = input(group ? group.code : o.defaultCode || '', 3);
    codeInput.placeholder = 'A';
    var nameInput = input(group ? group.name : '', 20);
    nameInput.placeholder = '例如：客户技术要求';
    nameInput.style.userSelect = 'text';

    var err = el('div', 'lc-form-err');
    err.hidden = true;
    var body = el('div', 'lc-form');
    body.appendChild(field('代号', codeInput));
    body.appendChild(field('类别名称', nameInput));
    body.appendChild(err);

    function footerButtons() {
      var footer = [];
      if (group) {
        footer.push({
          label: '删除',
          danger: true,
          onClick: function () {
            armConfirm(
              dlg,
              err,
              '确定删除类别「' + group.name + '」吗？该类别下的交付物会一并删除。',
              function () {
                if (typeof o.onDelete === 'function') o.onDelete();
              },
              footerButtons,
              nameInput
            );
          },
        });
      }
      footer.push({ label: '取消', onClick: function () { dlg.close(); } });
      footer.push({
        label: group ? '保存' : '添加',
        primary: true,
        onClick: function () {
          var name = nameInput.value.trim();
          if (!name) {
            err.textContent = '请填写类别名称';
            err.hidden = false;
            nameInput.focus();
            return;
          }
          var data = { code: codeInput.value.trim() || '?', name: name };
          dlg.close();
          if (typeof o.onSave === 'function') o.onSave(data);
        },
      });
      return footer;
    }

    var dlg = O.ui.openDialog({ title: group ? '编辑类别' : '添加类别', body: body, width: 420, footer: footerButtons() });
    nameInput.focus();
    nameInput.select();
  }

  function openStage(opts) {
    var o = opts || {};
    var stage = o.stage || null;
    var fallback = o.defaultRange || { start: LM.todayStr(), end: LM.addDays(LM.todayStr(), 13) };
    var initColor = LM.normalizeColor(stage && stage.color, o.defaultColor || LM.defaultStageColor(0));
    var nameInput = input(stage ? stage.name : '新阶段', 16);
    nameInput.placeholder = '阶段名称';
    nameInput.style.userSelect = 'text';
    var startInput = dateInput(stage ? stage.start : fallback.start, 'lc-date-start');
    var endInput = dateInput(stage ? stage.end : fallback.end, 'lc-date-end');

    var pick = el('input', 'lc-color-pick');
    pick.type = 'color';
    pick.value = initColor;
    pick.spellcheck = false;
    pick.title = '选择阶段颜色';
    var colorText = input(initColor, 7);
    colorText.className = 'lc-input lc-color-text';
    colorText.placeholder = '#3b82f6';
    colorText.style.userSelect = 'text';
    pick.addEventListener('input', function () {
      colorText.value = pick.value;
    });
    colorText.addEventListener('input', function () {
      var v = colorText.value.trim();
      if (LM.isHexColor(v)) pick.value = v.toLowerCase();
    });
    var colorRow = el('div', 'lc-color-field');
    colorRow.appendChild(pick);
    colorRow.appendChild(colorText);

    var err = el('div', 'lc-form-err');
    err.hidden = true;
    var body = el('div', 'lc-form');
    body.appendChild(field('阶段名称', nameInput));
    body.appendChild(field('开始日期', startInput));
    body.appendChild(field('结束日期', endInput));
    body.appendChild(field('阶段颜色', colorRow));
    body.appendChild(err);
    if (!stage) {
      body.appendChild(
        el('p', 'lc-form-hint', '阶段首尾相连：新阶段会接在最后阶段结束次日之后，时长按填写的起止区间计算；颜色默认取色板下一色。超出 2100 年或超跨度时会被拦下；新阶段不会改变交付物的起止日期与状态。')
      );
    } else {
      body.appendChild(
        el('p', 'lc-form-hint', '阶段按开始日期首尾相连：改结束日期会顺延或贴齐后续阶段，改开始日期会同步前移 / 贴齐前序阶段（其余阶段保持各自时长，超界会被拦下）；修改阶段日期不会联动交付物日期。')
      );
    }

    function footerButtons() {
      var footer = [];
      if (stage) {
        footer.push({
          label: '删除阶段',
          danger: true,
          onClick: function () {
            if (o.canDelete === false) {
              err.textContent = '至少保留一个阶段';
              err.hidden = false;
              return;
            }
            armConfirm(
              dlg,
              err,
              '确定删除阶段「' + stage.name + '」吗？删除阶段不会改变交付物的起止日期与状态。',
              function () {
                if (typeof o.onDelete === 'function') o.onDelete();
              },
              footerButtons,
              nameInput
            );
          },
        });
      }
      footer.push({ label: '取消', onClick: function () { dlg.close(); } });
      footer.push({
        label: stage ? '保存' : '添加',
        primary: true,
        onClick: function () {
          var name = nameInput.value.trim();
          if (!name) {
            err.textContent = '请填写阶段名称';
            err.hidden = false;
            nameInput.focus();
            return;
          }
          var start = startInput.value.trim();
          var end = endInput.value.trim();
          var rangeErr = LM.stageRangeError(start, end);
          if (rangeErr) {
            err.textContent = rangeErr;
            err.hidden = false;
            startInput.focus();
            return;
          }
          var colorRaw = colorText.value.trim();
          if (!LM.isHexColor(colorRaw)) {
            err.textContent = '颜色须为 #rrggbb 格式（如 #3b82f6）';
            err.hidden = false;
            colorText.focus();
            return;
          }
          if (typeof o.validate === 'function') {
            var chainErr = o.validate({ name: name, start: start, end: end, color: LM.normalizeColor(colorRaw, initColor) });
            if (chainErr) {
              err.textContent = chainErr;
              err.hidden = false;
              startInput.focus();
              return;
            }
          }
          dlg.close();
          if (typeof o.onSave === 'function') o.onSave({ name: name, start: start, end: end, color: LM.normalizeColor(colorRaw, initColor) });
        },
      });
      return footer;
    }

    var dlg = O.ui.openDialog({ title: stage ? '编辑阶段' : '添加阶段', body: body, width: 420, footer: footerButtons() });
    nameInput.focus();
    nameInput.select();
  }

  function openPin(opts) {
    var o = opts || {};
    var isEdit = o.mode === 'edit' && !!o.pin;
    var date = o.date || (o.pin && o.pin.date) || '';
    var dateField = dateInput(date, 'lc-pin-date');
    dateField.title = '选择新的计划日期';
    var nameInput = input(isEdit ? o.pin.name : '', MAX_NAME);
    nameInput.className = 'lc-input lc-pin-name';
    nameInput.placeholder = '例如：样件评审';
    nameInput.style.userSelect = 'text';

    var err = el('div', 'lc-form-err');
    err.hidden = true;
    var body = el('div', 'lc-form');
    body.appendChild(field('日期（可改期）', dateField));
    body.appendChild(field('标记名称', nameInput));
    if (isEdit) {
      var hist = root.WBLifecycleHistoryUI ? root.WBLifecycleHistoryUI.historyBlock(o.pin, 'pin', o.pin.date, o.today) : null;
      if (hist) body.appendChild(hist);
    } else {
      body.appendChild(err);
    }
    if (isEdit) body.appendChild(err);
    body.appendChild(
      el('p', 'lc-form-hint', isEdit
        ? '每个日期只有一个标记：改日期后原图钉移到新日期并重新计算完成/超期；在时间轴图钉上右键可切换 已完成 / 未完成 / 删除。'
        : '标记显示在日期行下方的图钉轨上；今日晚于标记日期且未完成时会进入右侧超期报警。')
    );

    function footerButtons() {
      var footer = [];
      if (isEdit) {
        footer.push({
          label: '删除',
          danger: true,
          onClick: function () {
            armConfirm(
              dlg,
              err,
              '确定删除标记「' + o.pin.name + '」吗？',
              function () {
                if (typeof o.onDelete === 'function') o.onDelete();
              },
              footerButtons,
              nameInput
            );
          },
        });
      }
      footer.push({ label: '取消', onClick: function () { dlg.close(); } });
      footer.push({
        label: isEdit ? '保存' : '添加',
        primary: true,
        onClick: function () {
          var name = nameInput.value.trim();
          if (!name) {
            err.textContent = '请填写标记名称';
            err.hidden = false;
            nameInput.focus();
            return;
          }
          var nextDate = dateField.value.trim();
          if (!LM.isValidDate(nextDate)) {
            err.textContent = '日期须为 1970–2100 年间的 YYYY-MM-DD';
            err.hidden = false;
            dateField.focus();
            return;
          }
          if (nextDate !== date && typeof o.validateDate === 'function') {
            var dateErr = o.validateDate(nextDate);
            if (dateErr) {
              err.textContent = dateErr;
              err.hidden = false;
              dateField.focus();
              return;
            }
          }
          dlg.close();
          if (typeof o.onSave === 'function') o.onSave({ name: name.slice(0, MAX_NAME), date: nextDate });
        },
      });
      return footer;
    }

    var dlg = O.ui.openDialog({ title: isEdit ? '编辑标记' : '添加标记', body: body, width: 420, footer: footerButtons() });
    nameInput.focus();
    nameInput.select();
  }

  root.WBLifecycleDialogs = { openItem: openItem, openGroup: openGroup, openStage: openStage, openPin: openPin, confirmReschedule: confirmReschedule };
})(window);
