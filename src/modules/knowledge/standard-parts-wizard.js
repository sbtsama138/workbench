/**
 * 资料库 · 标准件收录与规范整理向导
 * ---------------------------------------------------------------
 * 两个向导共用一套思路：先出清单（原文件名 → 收录后的规范名），你确认后才动文件。
 *   - openIntake：从任意位置选文件/文件夹 → 工作台体检、识别变体、改名预览 → 收录进标准件库
 *   - openFix：已有标准件按规范改名/重排变体/移出不合规文件
 * 文件真正读写都在主进程（lib/standard-part-ops.js）；这里只做表单、校验与预览。
 */
(function (root) {
  'use strict';
  var el = root.WBOverlay.el;
  var esc = root.WBOverlay.esc;
  var O = root.WBOverlay;
  var View = root.WBStandardPartsView;

  function msg(title, text) {
    if (O && O.ui) O.ui.message({ title: title, text: text || '' });
  }
  function errText(res, fallback) {
    return (res && res.error) || fallback || '操作失败';
  }
  function valueOf(body, field) {
    var n = body.querySelector('[data-wz-field="' + field + '"]');
    return n ? String(n.value || '') : '';
  }
  function regOf(part, data) {
    var list = data && Array.isArray(data.standardParts) ? data.standardParts : [];
    var hit = null;
    (function () {
      for (var i = 0; i < list.length; i++) {
        var it = list[i];
        if (!it) continue;
        if (part.code && it.code === part.code) { hit = it; return; }
        if (String(it.category).toLowerCase() === String(part.category).toLowerCase() && String(it.name).toLowerCase() === String(part.name).toLowerCase()) { hit = it; return; }
      }
    })();
    return hit;
  }
  function fileTag(f) {
    return f.rel || f.name || '';
  }

  // ====================== 收录 ======================
  function openIntake(opts) {
    var o = opts || {};
    var bridge = o.bridge;
    var categories = Array.isArray(o.categories) ? o.categories.slice() : [];
    var initialCat = o.category && categories.indexOf(o.category) !== -1 ? o.category : categories.indexOf(o.category) !== -1 ? o.category : '';
    var state = {
      insp: null,
      loading: false,
      busy: false,
      name: o.name || '',
      alias: o.alias || '',
      category: initialCat || (categories.length ? categories[0] : '__new__'),
      newCategory: o.category && categories.indexOf(o.category) === -1 ? o.category : '',
      groupVars: {},
      roles: {},
      error: '',
    };
    var Spec = root.WBStandardPartSpec;
    var body = el('div', 'sf-body std-wiz');
    var footer = [
      { label: '取消', onClick: function () {} },
      { label: o.submitLabel || '收录', primary: true, onClick: function () { submit(); } },
    ];
    var dialog = O.ui.openDialog({
      title: o.title || '收录标准件',
      body: body,
      width: 640,
      footer: footer,
    });
    var buttons = dialog.footer.querySelectorAll('button');
    var cancelBtn = buttons[0];
    var submitBtn = buttons[1] || null;
    if (cancelBtn) cancelBtn.onclick = dialog.close;

    function splitCat() {
      return state.category === '__new__' ? String(state.newCategory || '').trim() : String(state.category || '').trim();
    }
    function variantMode() {
      return !!(state.insp && state.insp.variantMode);
    }
    function plan() {
      var errors = [];
      var lines = [];
      var name = Spec.normPartName(state.name);
      var ne = Spec.partNameError(name);
      var ae = Spec.aliasError(state.alias);
      var cat = splitCat();
      var ce = Spec.categoryNameError(cat);
      if (!state.insp) errors.push('请先选择要收录的文件或文件夹');
      if (ce) errors.push('大类：' + ce);
      if (ne) errors.push(ne);
      if (ae) errors.push(ae);
      if (!state.insp) return { errors: errors, lines: lines, name: name };
      var vm = variantMode();
      var counters = Object.create(null);
      var seen = Object.create(null);
      var has3d = false;
      state.insp.files.forEach(function (f) {
        if (f.kind === 'main') {
          var v = vm ? Spec.normVariant(state.groupVars[f.groupKey] || '') : '';
          var ve = vm ? Spec.variantError(v) : '';
          if (ve) errors.push('变体（' + f.name + '）：' + ve);
          if (f.medKind === 'main3d') has3d = true;
          var target = name && !ve ? Spec.targetMainName(name, v, f.fileExt || f.ext) : (name ? name + (v ? '_' + v : '') + '.' + (f.fileExt || f.ext) : '…');
          if (name && !ve) {
            var low = target.toLowerCase();
            if (seen[low]) errors.push('整理后文件名重复：' + target);
            seen[low] = true;
          }
          lines.push({ old: fileTag(f), target: target, kind: 'main', invalid: !!ve });
        } else {
          var role = state.roles[f.id] || '';
          var badRole = Spec.ATTACH_KINDS.indexOf(role) === -1 || Spec.ATTACH_EXT[role].indexOf(f.ext) === -1;
          if (badRole) errors.push('资料「' + f.name + '」用途不合法');
          if (!badRole) {
            var ck = role + '|' + f.ext;
            counters[ck] = (counters[ck] || 0) + 1;
          }
          var t2 = name && !badRole ? Spec.targetAttachName(name, role, counters[role + '|' + f.ext] || 1, f.fileExt || f.ext) : (name ? name + '-' + (role || '用途') + '.' + (f.fileExt || f.ext) : '…');
          if (name && !badRole) {
            var l2 = t2.toLowerCase();
            if (seen[l2]) errors.push('整理后文件名重复：' + t2);
            seen[l2] = true;
          }
          lines.push({ old: fileTag(f), target: t2, kind: 'attach', role: role, invalid: badRole });
        }
      });
      if (!has3d) errors.push('至少要有 1 份三维主数据（CATPart、stp、step、3dxml 之一）');
      return { errors: errors, lines: lines, name: name };
    }

    function renderSource() {
      var box = body.querySelector('[data-wz-source]');
      if (!box) return;
      if (state.loading) {
        box.innerHTML = '<div class="kn-muted std-wiz-loading">正在读取并检查文件，请稍等…</div>';
        return;
      }
      if (!state.insp) {
        box.innerHTML =
          '<div class="std-wiz-pick">' +
            '<p class="kn-muted">从电脑任意位置选文件或文件夹；工作台会检查文件类型、自动推荐标准件名，并列出每个文件收录后的名字。</p>' +
            '<div class="std-wiz-pick-acts"><button class="btn btn-primary" type="button" data-wz-act="pick-files">选择文件…</button>' +
            '<button class="btn" type="button" data-wz-act="pick-folder">选择文件夹…</button></div>' +
          '</div>';
        return;
      }
      box.innerHTML =
        '<div class="std-wiz-source"><span>已选择 ' + state.insp.files.length + ' 个可收录文件' +
          (state.insp.skipped && state.insp.skipped.length ? '，另有 ' + state.insp.skipped.length + ' 个文件不收录' : '') +
        '</span><span><button class="btn btn-sm" type="button" data-wz-act="pick-files">重选文件</button> ' +
        '<button class="btn btn-sm" type="button" data-wz-act="pick-folder">重选文件夹</button></span></div>';
    }

    function renderForm() {
      var box = body.querySelector('[data-wz-form]');
      if (!state.insp) { box.innerHTML = ''; return; }
      var optsHtml = categories.map(function (c) {
        return '<option value="' + esc(c) + '"' + (state.category === c ? ' selected' : '') + '>' + esc(c) + '</option>';
      }).join('');
      optsHtml += '<option value="__new__"' + (state.category === '__new__' ? ' selected' : '') + '>＋ 新建大类…</option>';
      var newCatInput =
        state.category === '__new__'
          ? '<input class="fd-input" type="text" data-wz-field="newCategory" maxlength="20" placeholder="新大类名称，例如：卡扣类" value="' + esc(state.newCategory) + '">'
          : '';
      var variants = '';
      if (variantMode()) {
        variants =
          '<div class="std-wiz-section"><div class="std-wiz-sec-title">变体代号（材料 / 状态）</div>' +
          '<p class="kn-muted">同一个标准件有多种材料或状态时用变体区分，不拆分文件夹。变体代号只能用字母、数字、_、+，字母开头。</p>' +
          state.insp.groups.map(function (g) {
            var names = state.insp.files.filter(function (f) { return f.kind === 'main' && f.groupKey === g.key; }).map(function (f) { return f.name; }).join('、');
            return '<div class="std-wiz-varrow"><span class="std-wiz-varfiles" title="' + esc(names) + '">' + esc(names) + '</span>' +
              '<input class="fd-input std-wiz-varinput" type="text" data-wz-group="' + esc(g.key) + '" maxlength="20" placeholder="例如 ABS / PC+ABS / DOGHOUSE" value="' + esc(state.groupVars[g.key] || '') + '"></div>';
          }).join('') +
          '</div>';
      }
      var skipped = state.insp.skipped && state.insp.skipped.length
        ? '<div class="std-wiz-section std-wiz-skip"><div class="std-wiz-sec-title">这些文件不收录</div>' +
          state.insp.skipped.map(function (s) { return '<div class="std-wiz-skip-row"><span>' + esc(s.rel || s.name) + '</span><span class="kn-muted">' + esc(s.reason) + '</span></div>'; }).join('') +
          '</div>'
        : '';
      box.innerHTML =
        '<div class="std-wiz-section">' +
          '<div class="sf-row"><label class="sf-label">放到哪个大类</label><div class="sf-control"><select class="lc-select" data-wz-field="category">' + optsHtml + '</select>' + newCatInput + '</div></div>' +
          '<div class="sf-row"><label class="sf-label">标准件名</label><div class="sf-control"><input class="fd-input" type="text" data-wz-field="name" maxlength="40" placeholder="CATIA 可用名，例如 SNAP_01" value="' + esc(state.name) + '"><span class="kn-muted std-wiz-tip">只用英文字母、数字、_、-、+，字母开头；不能有中文和空格。</span></div></div>' +
          '<div class="sf-row"><label class="sf-label">说明名（可选）</label><div class="sf-control"><input class="fd-input" type="text" data-wz-field="alias" maxlength="40" placeholder="例如：龙门卡扣类（只在工作台显示）" value="' + esc(state.alias) + '"></div></div>' +
        '</div>' + variants + skipped;
      renderPreview();
    }

    function renderPreview() {
      var box = body.querySelector('[data-wz-preview]');
      var errBox = body.querySelector('[data-wz-err]');
      if (!box) return;
      if (!state.insp) { box.innerHTML = ''; if (errBox) errBox.hidden = true; if (submitBtn) submitBtn.disabled = true; return; }
      var p = plan();
      var rows = p.lines.map(function (l) {
        var tags = View.kindBadge(l.kind === 'main' ? 'main' : l.kind === 'attach' ? (l.role || '说明') : 'trash');
        var oldHtml = l.kind === 'attach'
          ? esc(l.old) + ' <select class="lc-select std-wiz-role" data-wz-role="' + esc(l.old) + '" aria-label="资料用途">' +
            Spec.ATTACH_KINDS.filter(function (k) { return Spec.ATTACH_EXT[k].indexOf(Spec.extOf(l.old)) !== -1; }).map(function (k) {
              return '<option value="' + k + '"' + (l.role === k ? ' selected' : '') + '>' + k + '</option>';
            }).join('') + '</select>'
          : esc(l.old);
        return '<div class="std-wiz-row' + (l.invalid ? ' is-bad' : '') + '"><span class="std-wiz-old">' + oldHtml + '</span><span class="std-wiz-arrow">→</span><span class="std-wiz-new">' + tags + ' ' + esc(l.target) + '</span></div>';
      }).join('');
      box.innerHTML =
        '<div class="std-wiz-section"><div class="std-wiz-sec-title">收录后长这样（确认后才会写文件）</div>' +
        '<div class="std-wiz-rows">' + (rows || '<div class="kn-muted">没有可收录的文件</div>') + '</div></div>';
      if (errBox) {
        var errs = p.errors;
        errBox.hidden = !errs.length;
        errBox.textContent = errs.length ? errs[0] : '';
      }
      if (submitBtn) submitBtn.disabled = state.busy || p.errors.length > 0;
    }

    function renderAll() {
      if (!body.querySelector('[data-wz-source]')) {
        body.innerHTML = '<div data-wz-source></div><div data-wz-form></div><div data-wz-preview></div><div class="proj-field-err" data-wz-err hidden></div>';
      }
      renderSource();
      renderForm();
      if (!state.insp) renderPreview();
    }

    function inspect(paths) {
      state.loading = true;
      state.error = '';
      renderAll();
      Promise.resolve(bridge.inspectStandardSource(paths)).then(
        function (res) {
          state.loading = false;
          if (!res || !res.ok) {
            state.insp = null;
            renderAll();
            msg('无法收录', errText(res, '读取来源失败'));
            return;
          }
          state.paths = paths;
          state.insp = res;
          if (!state.name) state.name = res.suggestedName || '';
          res.files.forEach(function (f) {
            if (f.kind === 'main' && state.groupVars[f.groupKey] === undefined) state.groupVars[f.groupKey] = '';
            if (f.kind === 'attach' && !state.roles[f.id]) state.roles[f.id] = f.suggestedRole || '';
          });
          res.groups.forEach(function (g) {
            if (state.groupVars[g.key] === undefined || state.groupVars[g.key] === '') state.groupVars[g.key] = g.variant || '';
          });
          renderAll();
        },
        function (err) {
          state.loading = false;
          state.insp = null;
          renderAll();
          msg('无法收录', (err && err.message) || '读取来源失败');
        }
      );
    }

    function pick(mode) {
      Promise.resolve(bridge.pickStandardSource(mode)).then(
        function (res) {
          if (!res || !res.ok) {
            if (res && !res.canceled) msg('无法选择', errText(res, '选择失败'));
            return;
          }
          inspect(res.paths || []);
        },
        function (err) {
          msg('无法选择', (err && err.message) || '选择失败');
        }
      );
    }

    function buildPayload() {
      var p = plan();
      var cat = splitCat();
      return {
        cat: cat,
        name: p.name,
        alias: String(state.alias || '').trim(),
        files: state.insp.files.map(function (f) {
          if (f.kind === 'main') return { path: f.path, kind: 'main', variant: variantMode() ? Spec.normVariant(state.groupVars[f.groupKey] || '') : '' };
          return { path: f.path, kind: 'attach', role: state.roles[f.id] || '' };
        }),
      };
    }
    function finish(res, mode) {
      dialog.close();
      if (!res || !res.ok) {
        if (res && res.conflict) return handleConflict(mode);
        msg('收录失败', errText(res, '收录失败'));
        return;
      }
      var aliasLabel = res.alias ? '（' + res.alias + '）' : '';
      var text = mode === 'supplement' && !res.files.length
        ? '这些文件都已经存在，没有新增文件。'
        : '已收录 ' + res.name + aliasLabel + '，共 ' + res.files.length + ' 个文件。' + (res.warning ? '\n' + res.warning : '');
      msg(mode === 'supplement' ? '补充完成' : '已收录', text);
      if (typeof o.onDone === 'function') o.onDone(res);
    }
    function run(payload, mode) {
      state.busy = true;
      renderPreview();
      var bodyPayload = { category: payload.cat, name: payload.name, alias: payload.alias, files: payload.files };
      if (mode) bodyPayload.conflictMode = mode;
      return Promise.resolve(bridge.intakeStandardPart(bodyPayload)).then(
        function (res) { state.busy = false; return res || { ok: false, error: '收录失败' }; },
        function (err) { state.busy = false; return { ok: false, error: (err && err.message) || '收录失败' }; }
      );
    }
    function handleConflict(payload) {
      O.ui
        .confirm({
          title: '已存在同名标准件',
          message: '同大类里已经有「' + payload.name + '」。只补充缺少的文件（不覆盖已有文件）吗？',
          confirmLabel: '补充文件',
        })
        .then(function (yes) {
          if (yes) return run(payload, 'supplement').then(function (r) { finish(r, 'supplement'); });
          return O.ui
            .confirm({
              title: '要替换现有标准件吗？',
              message: '会把旧文件夹里的文件移到系统回收站，再放入这次的文件；编号保持不变。',
              confirmLabel: '替换',
              danger: true,
            })
            .then(function (ok2) {
              if (!ok2) return;
              return run(payload, 'replace').then(function (r) { finish(r, 'replace'); });
            });
        });
    }
    function submit() {
      if (state.busy || !state.insp) return;
      var p = plan();
      if (p.errors.length) {
        var errBox = body.querySelector('[data-wz-err]');
        if (errBox) { errBox.textContent = p.errors[0]; errBox.hidden = false; }
        return;
      }
      var payload = buildPayload();
      state.busy = true;
      renderPreview();
      run(payload, o.conflictMode || '').then(function (res) {
        if (res && res.conflict) {
          dialog.close();
          handleConflict(payload);
          return;
        }
        finish(res, o.conflictMode || 'new');
      });
    }

    body.addEventListener('click', function (e) {
      var n = e.target && e.target.closest ? e.target.closest('[data-wz-act]') : null;
      if (!n) return;
      var act = n.getAttribute('data-wz-act');
      if (act === 'pick-files') pick('files');
      else if (act === 'pick-folder') pick('folder');
    });
    body.addEventListener('input', function (e) {
      var t = e.target;
      if (!t || !t.getAttribute) return;
      var f = t.getAttribute('data-wz-field');
      if (f === 'name') { state.name = t.value; renderPreview(); }
      else if (f === 'alias') { state.alias = t.value; renderPreview(); }
      else if (f === 'newCategory') { state.newCategory = t.value; renderPreview(); }
      var g = t.getAttribute('data-wz-group');
      if (g !== null) { state.groupVars[g] = t.value; renderPreview(); }
    });
    body.addEventListener('change', function (e) {
      var t = e.target;
      if (!t || !t.getAttribute) return;
      var f = t.getAttribute('data-wz-field');
      if (f === 'category') {
        state.category = t.value;
        renderForm();
      }
      var roleFor = t.getAttribute('data-wz-role');
      if (roleFor) {
        var fObj = state.insp && state.insp.files.filter(function (x) { return (x.rel || x.name) === roleFor && x.kind === 'attach'; })[0];
        if (fObj) state.roles[fObj.id] = t.value;
        renderPreview();
      }
    });

    renderAll();
    if (o.initialPaths && o.initialPaths.length) inspect(o.initialPaths);
    else if (o.initialPaths === null) pick('files');
    return dialog;
  }
  root.WBStandardPartsWizard = { openIntake: openIntake };
})(window);
