/**
 * 知识库 · 参考关系弹窗
 * ---------------------------------------------------------------
 * openRefDialog：选择「哪个项目参考了哪个项目」+ 可选零件/结构 + 说明（新增/编辑共用）；
 *   项目管理页参考抽屉与知识库页面共用这一套编辑弹窗，保存后由知识库自动同步。
 * openRefsForProject：知识库页「参考项目…」入口，查看/新增/编辑/删除指定项目的参考关系；
 *   写入只走 WB.storage.update()，知识库笔记由 knowledge-bridge 自动同步。
 */
(function (root) {
  'use strict';
  var O = root.WBOverlay;
  var WB = root.Workbench;
  var KM = root.WBKnowledgeModel;

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  }
  function fieldRow(label, control, errNode) {
    var wrap = el('div', 'sf-row');
    wrap.appendChild(el('label', 'sf-label', label));
    var box = el('div', 'sf-control');
    box.appendChild(control);
    if (errNode) box.appendChild(errNode);
    wrap.appendChild(box);
    return wrap;
  }
  function projectLabel(p) {
    var c = p && p.customer ? String(p.customer).trim() : '';
    return (p.name || '未命名项目') + (c ? '（' + c + '）' : '');
  }
  function findProject(list, id) {
    for (var i = 0; i < list.length; i++) if (list[i] && list[i].id === id) return list[i];
    return null;
  }

  /** 新增/编辑参考关系 */
  function openRefDialog(opts) {
    var o = opts || {};
    var projects = Array.isArray(o.projects) ? o.projects : [];
    var initial = o.initial || {};
    var editingId = o.editingId || '';
    var body = el('div', 'sf-body');
    body.appendChild(el('p', 'sf-hint', '记录「这个项目参考了哪个项目」，可填写被参考的零件/结构名称和补充说明；同步后在 Obsidian 里会形成双向链接。'));

    var sourceSel = null;
    var sourceVal = o.sourceProjectId || initial.sourceId || '';
    if (!sourceVal && projects.length) sourceVal = projects[0].id;
    if (!o.sourceProjectId) {
      sourceSel = el('select', 'lc-select');
      projects.forEach(function (p) {
        var opt = el('option', null, projectLabel(p));
        opt.value = p.id;
        sourceSel.appendChild(opt);
      });
      sourceSel.value = sourceVal;
      body.appendChild(fieldRow('参考方（本项目）', sourceSel, null));
    } else {
      var srcP = findProject(projects, sourceVal);
      body.appendChild(fieldRow('参考方（本项目）', el('div', 'kn-static', srcP ? projectLabel(srcP) : '—'), null));
    }

    var targetSel = el('select', 'lc-select');
    var targetErr = el('div', 'proj-field-err');
    targetErr.hidden = true;
    body.appendChild(fieldRow('参考了哪个项目', targetSel, targetErr));

    var partInput = el('input', 'fd-input');
    partInput.type = 'text';
    partInput.maxLength = KM.MAX_PART;
    partInput.placeholder = '例如：前保险杠卡扣结构（可留空）';
    partInput.value = initial.part || '';
    body.appendChild(fieldRow('零件 / 结构（可选）', partInput, null));

    var noteInput = el('input', 'fd-input');
    noteInput.type = 'text';
    noteInput.maxLength = KM.MAX_NOTE;
    noteInput.placeholder = '例如：沿用了其卡扣布置，仅调整安装点（可留空）';
    noteInput.value = initial.note || '';
    body.appendChild(fieldRow('说明（可选）', noteInput, null));

    function fillTargets(preserve) {
      targetSel.innerHTML = '';
      var src = sourceSel ? sourceSel.value : sourceVal;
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
    if (sourceSel) {
      sourceSel.addEventListener('change', function () {
        fillTargets('');
      });
    }

    function submit() {
      var src = sourceSel ? sourceSel.value : sourceVal;
      var tgt = targetSel.value;
      targetErr.hidden = true;
      if (!src) {
        targetErr.textContent = '请选择参考方项目';
        targetErr.hidden = false;
        return;
      }
      if (!tgt || tgt === src) {
        targetErr.textContent = '请选择另一个项目作为参考对象';
        targetErr.hidden = false;
        return;
      }
      var val = { sourceId: src, targetId: tgt, part: partInput.value.trim().slice(0, KM.MAX_PART), note: noteInput.value.trim().slice(0, KM.MAX_NOTE) };
      submitted = true;
      dialog.close();
      if (typeof o.onSubmit === 'function') o.onSubmit(val);
    }
    var submitted = false;
    var dialog = O.ui.openDialog({
      title: editingId ? '编辑参考关系' : '添加参考关系',
      body: body,
      width: 520,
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
    if (sourceSel) sourceSel.focus();
    else targetSel.focus();
    return dialog;
  }

  /** 保存一条参考关系（新增或编辑）；成功后返回 Promise<{ok,error}> */
  function saveRef(val, editingId, sourceId) {
    var storage = WB && WB.storage;
    if (!storage) return Promise.resolve({ ok: false, error: '数据尚未就绪' });
    return storage
      .update(
        function (draft) {
          var list = Array.isArray(draft.projects) ? draft.projects : [];
          var src = findProject(list, sourceId);
          if (!src) throw new Error('参考方项目不存在');
          if (!findProject(list, val.targetId)) throw new Error('参考的项目不存在');
          if (val.targetId === sourceId) throw new Error('不能参考项目自己');
          if (!Array.isArray(src.refs)) src.refs = [];
          if (editingId) {
            var hit = null;
            src.refs.forEach(function (r) {
              if (r && r.id === editingId) hit = r;
            });
            if (!hit) throw new Error('要修改的参考关系不存在');
            hit.targetId = val.targetId;
            hit.part = val.part;
            hit.note = val.note;
          } else {
            var ref = KM.makeRef(val, storage.uid('ref'), Date.now());
            if (!ref) throw new Error('参考关系内容不完整');
            src.refs.push(ref);
          }
          src.refs = KM.normalizeRefs(src.refs, src.id);
        },
        { source: 'knowledge:ref-save' }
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
        { source: 'knowledge:ref-remove' }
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

  /** 项目级参考管理弹窗（知识库页「参考项目…」入口；项目管理页参考抽屉复用上面的编辑弹窗） */
  function openRefsForProject(projectId) {
    var storage = WB && WB.storage;
    if (!storage || !storage.get()) return;
    var currentDialog = null;
    function show() {
      var data = storage.get() || {};
      var projects = Array.isArray(data.projects) ? data.projects : [];
      var project = findProject(projects, projectId);
      if (!project) {
        O.ui.message({ title: '项目不存在', text: '当前项目可能已被删除。' });
        return;
      }
      var refs = KM.refsOf(project);
      var incoming = [];
      projects.forEach(function (p) {
        if (!p || p.id === project.id) return;
        KM.refsOf(p).forEach(function (r) {
          if (r.targetId === project.id) incoming.push({ from: p, ref: r });
        });
      });
      var body = el('div', 'sf-body');
      body.appendChild(el('p', 'sf-hint', '「' + (project.name || '未命名项目') + '」参考了哪些项目，以及被哪些项目参考。保存后自动同步到 Obsidian。'));
      var sec = el('div', 'kn-ref-manage');
      sec.appendChild(el('div', 'kn-ref-title', '参考了（' + refs.length + '）'));
      if (!refs.length) sec.appendChild(el('div', 'kn-empty', '还没有参考其他项目'));
      refs.forEach(function (r) {
        var row = el('div', 'kn-ref-row');
        var info = el('div', 'kn-ref-info');
        var target = findProject(projects, r.targetId);
        info.appendChild(el('div', 'kn-ref-main', target ? projectLabel(target) : '已删除项目（' + r.targetId + '）'));
        if (r.part) info.appendChild(el('div', 'kn-ref-sub', '零件 / 结构：' + r.part));
        if (r.note) info.appendChild(el('div', 'kn-ref-sub', '说明：' + r.note));
        var acts = el('div', 'kn-ref-acts');
        var editBtn = el('button', 'np-mini', '编辑');
        editBtn.type = 'button';
        editBtn.addEventListener('click', function () {
          if (currentDialog) currentDialog.close();
          openRefDialog({
            projects: projects,
            sourceProjectId: project.id,
            editingId: r.id,
            initial: { targetId: r.targetId, part: r.part, note: r.note },
            onCancel: show,
            onSubmit: function (val) {
              saveRef(val, r.id, project.id).then(function (res) {
                if (!res.ok) O.ui.message({ title: '保存失败', text: res.error || '未知错误' });
                show();
              });
            },
          });
        });
        var delBtn = el('button', 'np-mini is-danger', '删除');
        delBtn.type = 'button';
        delBtn.addEventListener('click', function () {
          O.ui.confirm({ title: '删除参考关系', message: '确定删除这条参考关系吗？Obsidian 里的链接会随下次同步更新。', confirmLabel: '删除', danger: true }).then(function (yes) {
            if (!yes) return;
            removeRef(project.id, r.id).then(function (res) {
              if (!res.ok) O.ui.message({ title: '删除失败', text: res.error || '未知错误' });
              if (currentDialog) currentDialog.close();
              show();
            });
          });
        });
        acts.appendChild(editBtn);
        acts.appendChild(delBtn);
        row.appendChild(info);
        row.appendChild(acts);
        sec.appendChild(row);
      });
      sec.appendChild(el('div', 'kn-ref-title', '被以下项目参考（' + incoming.length + '）'));
      if (!incoming.length) sec.appendChild(el('div', 'kn-empty', '暂无'));
      incoming.forEach(function (it) {
        var row = el('div', 'kn-ref-row kn-ref-row-static');
        var info = el('div', 'kn-ref-info');
        info.appendChild(el('div', 'kn-ref-main', projectLabel(it.from)));
        if (it.ref.part) info.appendChild(el('div', 'kn-ref-sub', '零件 / 结构：' + it.ref.part));
        if (it.ref.note) info.appendChild(el('div', 'kn-ref-sub', '说明：' + it.ref.note));
        row.appendChild(info);
        sec.appendChild(row);
      });
      body.appendChild(sec);
      var dialog = O.ui.openDialog({
        title: '参考项目',
        body: body,
        width: 560,
        footer: [
          { label: '关闭', onClick: function () {} },
          {
            label: '添加参考项目',
            primary: true,
            onClick: function () {
              if (currentDialog) currentDialog.close();
              openRefDialog({
                projects: projects,
                sourceProjectId: project.id,
                onCancel: show,
                onSubmit: function (val) {
                  saveRef(val, '', project.id).then(function (res) {
                    if (!res.ok) O.ui.message({ title: '保存失败', text: res.error || '未知错误' });
                    show();
                  });
                },
              });
            },
          },
        ],
      });
      currentDialog = dialog;
      var buttons = dialog.footer.querySelectorAll('button');
      if (buttons[0]) buttons[0].onclick = dialog.close;
    }
    show();
  }

  root.WBKnowledgeDialogs = {
    openRefDialog: openRefDialog,
    openRefsForProject: openRefsForProject,
    saveRef: saveRef,
    removeRef: removeRef,
  };
})(window);
