/**
 * 项目管理 · 项目参考弹窗与写盘（项目参考的唯一编辑入口）
 * ---------------------------------------------------------------
 * 三类参考都在这里新增/修改：
 *   - 工作台项目：选另一个项目 + 可选零件/结构 + 说明
 *   - 外部参考：选择文件夹 + 填主机厂和项目名 + 可选零件/结构 + 说明
 *   - 标准件：首选标准件库里已有的（大类 + 名称），库未配置/为空时可手工填；编辑时只改说明
 * 写入只走 WB.storage.update()，记忆宫殿笔记由 knowledge-bridge 自动同步。
 */
(function (root) {
  'use strict';
  var el = root.WBOverlay.el;
  var O = root.WBOverlay;
  var fieldRow = O.form.fieldRow;
  var WB = root.Workbench;
  var KM = root.WBKnowledgeModel;

  function projectLabel(p) {
    var c = p && p.customer ? String(p.customer).trim() : '';
    return (p.name || '未命名项目') + (c ? '（' + c + '）' : '');
  }
  function findProject(list, id) {
    for (var i = 0; i < list.length; i++) if (list[i] && list[i].id === id) return list[i];
    return null;
  }
  function inputEl(cls, maxLen, placeholder) {
    var input = el('input', cls || 'fd-input');
    input.type = 'text';
    if (maxLen) input.maxLength = maxLen;
    if (placeholder) input.placeholder = placeholder;
    return input;
  }

  /** 新增/编辑项目参考（工作台项目 / 外部参考 / 标准件）；编辑标准件时仅改说明 */
  function openRefDialog(opts) {
    var o = opts || {};
    var projects = Array.isArray(o.projects) ? o.projects : [];
    var initial = o.initial || {};
    var editingId = o.editingId || '';
    var fixedKind = editingId ? initial.kind || 'project' : '';
    var initialKind = o.kind || initial.kind || 'project';
    if (initialKind === 'standard') initialKind = 'standard';
    var body = el('div', 'sf-body');
    var hint = el('p', 'sf-hint', '记录这个项目参考了什么；同步后在 Obsidian 里会形成双向链接。');
    body.appendChild(hint);

    var sourceVal = o.sourceProjectId || initial.sourceId || '';
    if (!sourceVal && projects.length) sourceVal = projects[0].id;
    var srcP = findProject(projects, sourceVal);
    body.appendChild(fieldRow('参考方（本项目）', el('div', 'kn-static', srcP ? projectLabel(srcP) : '—'), null));

    // 类型选择（新增时可选工作台项目 / 外部参考 / 标准件；编辑时类型固定）
    var kindSel = null;
    var kindVal = fixedKind || initialKind || 'project';
    if (!fixedKind && o.allowExternal !== false) {
      kindSel = el('select', 'lc-select');
      kindSel.setAttribute('data-field', 'kind');
      [
        { v: 'project', t: '工作台内的项目' },
        { v: 'external', t: '外部参考（本机其他文件夹里的项目）' },
        { v: 'standard', t: '标准件（标准件库里已有的）' },
      ].forEach(function (it) {
        var opt = el('option', null, it.t);
        opt.value = it.v;
        kindSel.appendChild(opt);
      });
      kindSel.value = kindVal;
      body.appendChild(fieldRow('参考类型', kindSel, null));
    } else if (kindVal === 'external') {
      body.appendChild(fieldRow('参考类型', el('div', 'kn-static', '外部参考'), null));
    } else if (kindVal === 'standard') {
      body.appendChild(fieldRow('参考类型', el('div', 'kn-static', '标准件'), null));
    }

    // ---------- 工作台项目 ----------
    var projectBlock = el('div', 'ref-fields');
    var targetSel = el('select', 'lc-select');
    targetSel.setAttribute('data-field', 'target');
    var targetErr = el('div', 'proj-field-err');
    targetErr.hidden = true;
    projectBlock.appendChild(fieldRow('参考了哪个项目', targetSel, targetErr));
    var partInput = inputEl('fd-input', KM.MAX_PART, '例如：前保险杠卡扣结构（可留空）');
    partInput.setAttribute('data-field', 'part');
    partInput.value = initial.part || '';
    var partRow = fieldRow('零件 / 结构（可选）', partInput, null);
    projectBlock.appendChild(partRow);
    body.appendChild(projectBlock);

    // ---------- 外部参考 ----------
    var externalBlock = el('div', 'ref-fields');
    var pathInput = inputEl('fd-input ref-path-input', 0, '尚未选择文件夹');
    pathInput.setAttribute('data-field', 'path');
    pathInput.readOnly = true;
    pathInput.value = initial.path || '';
    var pathRow = el('div', 'ref-path-row');
    pathRow.appendChild(pathInput);
    var pickBtn = el('button', 'btn btn-sm', '选择文件夹…');
    pickBtn.type = 'button';
    pathRow.appendChild(pickBtn);
    var pathErr = el('div', 'proj-field-err');
    pathErr.hidden = true;
    var pathField = fieldRow('参考所在文件夹', pathRow, pathErr);
    externalBlock.appendChild(pathField);
    var custInput = inputEl('fd-input', KM.MAX_CUSTOMER, '例如：北汽（可留空）');
    custInput.setAttribute('data-field', 'customer');
    custInput.value = initial.customer || '';
    var custRow = fieldRow('主机厂', custInput, null);
    externalBlock.appendChild(custRow);
    var extNameInput = inputEl('fd-input', KM.MAX_NAME, '例如：某外部项目名称');
    extNameInput.setAttribute('data-field', 'name');
    extNameInput.value = initial.name || '';
    var extNameErr = el('div', 'proj-field-err');
    extNameErr.hidden = true;
    var extNameRow = fieldRow('项目名', extNameInput, extNameErr);
    externalBlock.appendChild(extNameRow);
    var extPartInput = inputEl('fd-input', KM.MAX_PART, '例如：前保险杠卡扣结构（可留空）');
    extPartInput.setAttribute('data-field', 'ext-part');
    extPartInput.value = initial.part || '';
    var extPartRow = fieldRow('零件 / 结构（可选）', extPartInput, null);
    externalBlock.appendChild(extPartRow);
    body.appendChild(externalBlock);

    // ---------- 标准件：新增从标准件库选或手工填；编辑只改说明 ----------
    var standardBlock = el('div', 'ref-fields');
    var stdErr = el('div', 'proj-field-err');
    stdErr.hidden = true;
    var stdPicker = null;
    var submitBtn = null;
    if (fixedKind === 'standard') {
      standardBlock.appendChild(fieldRow('所属大类', el('div', 'kn-static', initial.category || '—'), null));
      var stData = root.Workbench && root.Workbench.storage && root.Workbench.storage.get ? root.Workbench.storage.get() : {};
      var stEntry = root.WBRefRegistry && root.WBRefRegistry.standardOf ? root.WBRefRegistry.standardOf(stData, initial) : null;
      var stAlias = stEntry && stEntry.alias ? '（' + stEntry.alias + '）' : '';
      standardBlock.appendChild(fieldRow('标准件', el('div', 'kn-static', (initial.name || '—') + stAlias), null));
    } else {
      stdPicker = root.WBProjectRefStandardPicker
        ? root.WBProjectRefStandardPicker.create({
            projects: projects,
            onStateChange: function (st) {
              applyStdPickerState(st);
            },
          })
        : null;
      if (stdPicker) standardBlock.appendChild(stdPicker.el);
      else stdErr.textContent = '标准件选择区未就绪，请重启工作台后再试';
      standardBlock.appendChild(stdErr);
    }

    var noteInput = inputEl('fd-input', KM.MAX_NOTE, '例如：沿用了其卡扣布置，仅调整安装点（可留空）');
    noteInput.setAttribute('data-field', 'note');
    noteInput.value = initial.note || '';
    var noteRow = fieldRow('说明（可选）', noteInput, null);
    body.appendChild(standardBlock);
    body.appendChild(noteRow);

    function currentKind() {
      if (fixedKind) return fixedKind;
      return kindSel ? kindSel.value : kindVal;
    }
    function standardPickerHint(st) {
      var tail = '同步后在 Obsidian 里会形成双向链接。';
      if (!st) return '正在读取标准件库，请稍等…';
      if (st.mode === 'loading') return st.message || '正在读取标准件库，请稍等…';
      if (st.mode === 'manual') return (st.message || '请填写标准件的大类名称和标准件名称。') + tail;
      return '从标准件库里选一个标准件记到本项目的项目参考里，列表里没有可以点「手动填写」。' + tail;
    }
    function applyStdPickerState(st) {
      if (fixedKind || currentKind() !== 'standard') return;
      var cur = st || (stdPicker && stdPicker.state ? stdPicker.state() : null);
      if (cur) hint.textContent = standardPickerHint(cur);
      if (submitBtn) submitBtn.disabled = !!(cur && cur.loading);
    }
    function applyKind() {
      var k = currentKind();
      projectBlock.hidden = k !== 'project';
      externalBlock.hidden = k !== 'external';
      standardBlock.hidden = k !== 'standard';
      partRow.hidden = k === 'standard';
      noteRow.hidden = false;
      if (k === 'project') targetErr.hidden = true;
      if (k === 'external') pathErr.hidden = true;
      if (k === 'standard') {
        stdErr.hidden = true;
        if (stdPicker) stdPicker.start();
      }
      if (k === 'standard' && !fixedKind && stdPicker) {
        applyStdPickerState(stdPicker.state());
        return;
      }
      if (submitBtn) submitBtn.disabled = false;
      hint.textContent =
        k === 'external'
          ? '外部参考会记下文件夹、主机厂和项目名；同步到 Obsidian 时归到「外部参考」分类，多个项目引用同一外部参考只建一篇笔记。'
          : k === 'standard'
            ? fixedKind === 'standard'
              ? '这里可以修改这条标准件项目参考的说明；要换标准件，请删除后重新添加。'
              : '标准件选择区未就绪，请重启工作台后再试。'
            : '记录这个项目参考了哪个工作台项目；同步后在 Obsidian 里会形成双向链接。';
    }
    function fillTargets(preserve) {
      targetSel.innerHTML = '';
      var src = sourceVal;
      var any = false;
      projects.forEach(function (p) {
        if (!p || p.id === src) return;
        var opt = el('option', null, projectLabel(p));
        opt.value = p.id;
        targetSel.appendChild(opt);
        any = true;
      });
      if (!any) {
        var empty = el('option', null, '没有其他项目可参考');
        empty.value = '';
        targetSel.appendChild(empty);
      }
      if (preserve && findProject(projects, preserve) && preserve !== src) targetSel.value = preserve;
      else if (preserve && preserve === src && targetSel.options.length) targetSel.selectedIndex = 0;
    }
    fillTargets(initial.targetId || o.targetId || '');
    if (kindSel) {
      kindSel.addEventListener('change', function () {
        kindVal = kindSel.value;
        applyKind();
      });
    }
    pickBtn.addEventListener('click', function () {
      var api = root.wbProject;
      if (!api || typeof api.pickDirectory !== 'function') {
        pathErr.textContent = '当前环境不支持选择文件夹';
        pathErr.hidden = false;
        return;
      }
      Promise.resolve(api.pickDirectory()).then(
        function (picked) {
          if (typeof picked === 'string' && picked) {
            pathInput.value = picked;
            pathErr.hidden = true;
          }
        },
        function () {
          pathErr.textContent = '无法选择文件夹';
          pathErr.hidden = false;
        }
      );
    });
    applyKind();

    function submit() {
      var k = currentKind();
      targetErr.hidden = true;
      pathErr.hidden = true;
      extNameErr.hidden = true;
      if (!sourceVal) {
        targetErr.textContent = '请选择参考方项目';
        targetErr.hidden = false;
        return;
      }
      var val = { kind: k, sourceId: sourceVal, note: noteInput.value.trim().slice(0, KM.MAX_NOTE) };
      stdErr.hidden = true;
      if (k === 'project') {
        var tgt = targetSel.value;
        if (!tgt || tgt === sourceVal) {
          targetErr.textContent = '请选择另一个项目作为参考对象';
          targetErr.hidden = false;
          return;
        }
        val.targetId = tgt;
        val.part = partInput.value.trim().slice(0, KM.MAX_PART);
      } else if (k === 'external') {
        var p = pathInput.value.trim();
        var n = extNameInput.value.trim().slice(0, KM.MAX_NAME);
        if (!p) {
          pathErr.textContent = '请选择外部参考所在的文件夹';
          pathErr.hidden = false;
          return;
        }
        if (!n) {
          extNameErr.textContent = '请填写外部项目名称';
          extNameErr.hidden = false;
          return;
        }
        val.path = p.slice(0, KM.MAX_PATH);
        val.name = n;
        val.customer = custInput.value.trim().slice(0, KM.MAX_CUSTOMER);
        val.part = extPartInput.value.trim().slice(0, KM.MAX_PART);
      } else if (fixedKind === 'standard') {
        val.category = initial.category || '';
        val.name = initial.name || '';
      } else {
        if (stdPicker && stdPicker.isLoading && stdPicker.isLoading()) {
          stdErr.textContent = '正在读取标准件库，请稍等…';
          stdErr.hidden = false;
          return;
        }
        var sr = stdPicker ? stdPicker.read() : { error: '标准件选择区未就绪，请重启工作台后再试' };
        if (sr.error) {
          stdErr.textContent = sr.error;
          stdErr.hidden = false;
          return;
        }
        val.category = sr.category;
        val.name = sr.name;
      }
      submitted = true;
      dialog.close();
      if (typeof o.onSubmit === 'function') o.onSubmit(val);
    }
    var submitted = false;
    var dialog = O.ui.openDialog({
      title: editingId ? '编辑项目参考' : '添加项目参考',
      body: body,
      width: 540,
      onClose: function () {
        if (!submitted && typeof o.onCancel === 'function') o.onCancel();
      },
      footer: [
        { label: '取消', onClick: function () {} },
        { label: editingId ? '保存' : '添加', primary: true, onClick: submit },
      ],
    });
    var buttons = dialog.footer.querySelectorAll('button');
    if (buttons[0]) buttons[0].onclick = dialog.close;
    submitBtn = buttons[1] || null;
    if (stdPicker) applyStdPickerState(stdPicker.state());
    if (kindSel) kindSel.focus();
    else if (targetSel && !projectBlock.hidden) targetSel.focus();
    else extNameInput.focus();
    return dialog;
  }

  function saveRef(val, editingId, sourceId) {
    var storage = WB && WB.storage;
    if (!storage) return Promise.resolve({ ok: false, error: '数据尚未就绪' });
    var kind = val && val.kind === 'external' ? 'external' : val && val.kind === 'standard' ? 'standard' : 'project';
    return storage
      .update(
        function (draft) {
          var list = Array.isArray(draft.projects) ? draft.projects : [];
          var src = findProject(list, sourceId);
          if (!src) throw new Error('这个项目不存在，可能已被删除');
          if (!Array.isArray(src.refs)) src.refs = [];
          if (kind === 'project') {
            if (!findProject(list, val.targetId)) throw new Error('参考的项目不存在');
            if (val.targetId === sourceId) throw new Error('不能参考项目自己');
          } else if (kind === 'external') {
            if (!val.name || !val.path) throw new Error('外部参考的项目名和文件夹不能为空');
          } else if (!val.category || !val.name) {
            throw new Error('请填写标准件的大类名称和名称');
          }
          if (editingId) {
            var hit = null;
            src.refs.forEach(function (r) {
              if (r && r.id === editingId) hit = r;
            });
            if (!hit) throw new Error('要修改的项目参考不存在');
            if (kind === 'standard') {
              hit.note = val.note || '';
            } else if (kind === 'external') {
              hit.name = val.name;
              hit.customer = val.customer || '';
              hit.path = val.path;
              hit.part = val.part || '';
              hit.note = val.note || '';
            } else {
              hit.targetId = val.targetId;
              hit.part = val.part || '';
              hit.note = val.note || '';
            }
          } else {
            if (kind === 'standard') {
              var dup = src.refs.some(function (r) {
                return r && r.kind === 'standard' && r.category === val.category && r.name === val.name;
              });
              if (dup) throw new Error('这个项目已经添加过这个标准件参考，换一个或改一下说明吧');
            }
            var ref = KM.makeRef(
              {
                kind: kind,
                targetId: val.targetId,
                name: val.name,
                customer: val.customer,
                path: val.path,
                category: val.category,
                part: val.part,
                note: val.note,
              },
              storage.uid('ref'),
              Date.now()
            );
            if (!ref) throw new Error('项目参考内容不完整，请检查后重试');
            src.refs.push(ref);
          }
          src.refs = KM.normalizeRefs(src.refs, src.id);
        },
        { source: 'project:ref-save' }
      )
      .then(
        function (res) {
          return res && res.ok ? { ok: true } : { ok: false, error: (res && res.error) || '保存失败' };
        },
        function (err) {
          return { ok: false, error: (err && err.message) || '保存失败' };
        }
      );
  }

  function removeRef(sourceId, refId) {
    var storage = WB && WB.storage;
    if (!storage) return Promise.resolve({ ok: false, error: '数据尚未就绪' });
    return storage
      .update(
        function (draft) {
          var src = findProject(draft.projects || [], sourceId);
          if (!src || !Array.isArray(src.refs)) return;
          src.refs = KM.normalizeRefs(
            src.refs.filter(function (r) {
              return !(r && r.id === refId);
            }),
            src.id
          );
        },
        { source: 'project:ref-remove' }
      )
      .then(
        function (res) {
          return res && res.ok ? { ok: true } : { ok: false, error: (res && res.error) || '删除失败' };
        },
        function (err) {
          return { ok: false, error: (err && err.message) || '删除失败' };
        }
      );
  }

  /** 给项目快速建一条标准件参考（保留接口；界面上统一走「项目参考」弹窗） */
  function addStandardRef(projectId, category, name, note) {
    return saveRef({ kind: 'standard', category: category, name: name, note: note || '' }, '', projectId);
  }

  root.WBProjectRefDialogs = {
    openRefDialog: openRefDialog,
    saveRef: saveRef,
    removeRef: removeRef,
    addStandardRef: addStandardRef,
  };
})(window);
