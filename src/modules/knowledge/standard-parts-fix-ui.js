/**
 * 资料库 · 标准件「按规范整理」向导（已有标准件改名 / 换大类 / 重排变体 / 移出不合规文件）
 * ---------------------------------------------------------------
 * 与收录向导共用同一套校验规则（WBStandardPartSpec），先出改名预览，确认后才调用主进程整理。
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

  // ====================== 规范整理（已有标准件） ======================
  function openFix(opts) {
    var o = opts || {};
    var Spec = root.WBStandardPartSpec;
    var bridge = o.bridge;
    var scan = o.scan || { categories: [] };
    var part = o.part || { name: '', category: '', files: [] };
    var categories = (scan.categories || []).map(function (c) { return c.name; });
    var storageData = (o.storage && o.storage.get && o.storage.get()) || {};
    var reg = regOf(part, storageData);
    var rawFiles = (part.files || []).map(function (f) { return f.name; });
    var mainNames = rawFiles.filter(function (n) { return !!Spec.mainExt(Spec.extOf(n)); });
    var sug = Spec.suggestFromMainFiles(mainNames);
    var suggested = sug.name || (part.name && !Spec.partNameError(part.name) && part.name === Spec.normPartName(part.name) ? part.name : '') || Spec.suggestName(part.name) || '';
    var state = {
      category: part.category || (categories[0] || '__new__'),
      newCategory: '',
      name: suggested,
      alias: (reg && reg.alias) || '',
      groupVars: {},
      roles: {},
      rows: [],
      busy: false,
    };
    var groupByFile = Object.create(null);
    sug.groups.forEach(function (g) {
      state.groupVars[g.key] = g.variant || '';
      g.files.forEach(function (fn) { groupByFile[fn] = g.key; });
    });
    var allowedAttach = {
      pdf: ['说明', '图纸', '检验'], docx: ['说明', '检验'], xlsx: ['说明', '检验'], txt: ['说明'], md: ['说明'],
      png: ['图片'], jpg: ['图片'], jpeg: ['图片'],
    };
    rawFiles.forEach(function (fn) {
      var ext = Spec.extOf(fn);
      if (Spec.mainExt(ext)) {
        state.rows.push({ name: fn, ext: ext, fileExt: fn.split('.').pop(), kind: 'main', groupKey: groupByFile[fn] || '' });
      } else if (allowedAttach[ext]) {
        var def = Spec.suggestAttachKind(fn);
        if (allowedAttach[ext].indexOf(def) === -1) def = allowedAttach[ext][0];
        state.roles[fn] = def;
        state.rows.push({ name: fn, ext: ext, fileExt: fn.split('.').pop(), kind: 'attach' });
      } else {
        state.rows.push({ name: fn, ext: ext, fileExt: fn.split('.').pop(), kind: 'trash' });
      }
    });
    var variantMode = sug.variantMode;
    var body = el('div', 'sf-body std-wiz');
    var dialog = O.ui.openDialog({
      title: '按规范整理标准件',
      body: body,
      width: 680,
      footer: [
        { label: '取消', onClick: function () {} },
        { label: '整理', primary: true, onClick: function () { submit(); } },
      ],
    });
    var buttons = dialog.footer.querySelectorAll('button');
    var submitBtn = buttons[1] || null;
    if (buttons[0]) buttons[0].onclick = dialog.close;

    function splitCat() {
      return state.category === '__new__' ? String(state.newCategory || '').trim() : String(state.category || '').trim();
    }
    function plan() {
      var errors = [];
      var lines = [];
      var name = Spec.normPartName(state.name);
      var ce = Spec.categoryNameError(splitCat());
      var ne = Spec.partNameError(name);
      var ae = Spec.aliasError(state.alias);
      if (ce) errors.push('大类：' + ce);
      if (ne) errors.push(ne);
      if (ae) errors.push(ae);
      var counters = Object.create(null);
      var seen = Object.create(null);
      var has3d = false;
      state.rows.forEach(function (r) {
        if (r.kind === 'trash') {
          lines.push({ old: r.name, target: '移到回收站', kind: 'trash', trash: true, invalid: false });
          return;
        }
        if (r.kind === 'main') {
          var v = variantMode ? Spec.normVariant(state.groupVars[r.groupKey] || '') : '';
          var ve = variantMode ? Spec.variantError(v) : '';
          if (ve) errors.push('变体（' + r.name + '）：' + ve);
          if (Spec.mainExt(r.ext) === 'main3d') has3d = true;
          var target = name && !ve ? Spec.targetMainName(name, v, r.fileExt) : (name ? name + (v ? '_' + v : '') + '.' + r.fileExt : '…');
          if (name && !ve) {
            var low = target.toLowerCase();
            if (seen[low]) errors.push('整理后文件名重复：' + target);
            seen[low] = true;
          }
          lines.push({ old: r.name, target: target, kind: 'main', invalid: !!ve });
        } else {
          var role = state.roles[r.name] || '';
          var badRole = Spec.ATTACH_KINDS.indexOf(role) === -1 || Spec.ATTACH_EXT[role].indexOf(r.ext) === -1;
          if (badRole) errors.push('资料「' + r.name + '」用途不合法');
          if (!badRole) {
            var ck = role + '|' + r.ext;
            counters[ck] = (counters[ck] || 0) + 1;
          }
          var t2 = name && !badRole ? Spec.targetAttachName(name, role, counters[role + '|' + r.ext] || 1, r.fileExt) : (name ? name + '-' + (role || '用途') + '.' + r.fileExt : '…');
          if (name && !badRole) {
            var l2 = t2.toLowerCase();
            if (seen[l2]) errors.push('整理后文件名重复：' + t2);
            seen[l2] = true;
          }
          lines.push({ old: r.name, target: t2, kind: 'attach', role: role, invalid: badRole });
        }
      });
      if (!has3d) errors.push('至少要有 1 份三维主数据（CATPart、stp、step、3dxml 之一）');
      return { errors: errors, lines: lines, name: name };
    }
    function render() {
      var optsHtml = categories.map(function (c) {
        return '<option value="' + esc(c) + '"' + (state.category === c ? ' selected' : '') + '>' + esc(c) + '</option>';
      }).join('');
      optsHtml += '<option value="__new__"' + (state.category === '__new__' ? ' selected' : '') + '>＋ 新建大类…</option>';
      var newCat = state.category === '__new__'
        ? '<input class="fd-input" type="text" data-wz-field="newCategory" maxlength="20" placeholder="新大类名称" value="' + esc(state.newCategory) + '">'
        : '';
      var variants = '';
      if (variantMode) {
        variants = '<div class="std-wiz-section"><div class="std-wiz-sec-title">变体代号（材料 / 状态）</div>' +
          '<p class="kn-muted">同一个标准件的不同材料/状态不拆分文件夹，每个主数据都要有变体代号（字母开头，只能用字母、数字、_、+）。</p>' +
          sug.groups.map(function (g) {
            return '<div class="std-wiz-varrow"><span class="std-wiz-varfiles" title="' + esc(g.files.join('、')) + '">' + esc(g.files.join('、')) + '</span>' +
              '<input class="fd-input std-wiz-varinput" type="text" data-wz-group="' + esc(g.key) + '" maxlength="20" placeholder="例如 ABS / PC+ABS / DOGHOUSE" value="' + esc(state.groupVars[g.key] || '') + '"></div>';
          }).join('') + '</div>';
      }
      var p = plan();
      var rowsHtml = p.lines.map(function (l) {
        var oldHtml = l.kind === 'attach'
          ? esc(l.old) + ' <select class="lc-select std-wiz-role" data-wz-role="' + esc(l.old) + '" aria-label="资料用途">' +
            allowedAttach[Spec.extOf(l.old)].map(function (k) {
              return '<option value="' + k + '"' + (l.role === k ? ' selected' : '') + '>' + k + '</option>';
            }).join('') + '</select>'
          : esc(l.old);
        var tag = View.kindBadge(l.kind === 'main' ? 'main' : l.kind === 'attach' ? (l.role || '说明') : 'trash');
        return '<div class="std-wiz-row' + (l.invalid || l.trash ? ' is-bad' : '') + '"><span class="std-wiz-old">' + oldHtml + '</span><span class="std-wiz-arrow">→</span><span class="std-wiz-new">' + tag + ' ' + esc(l.target) + '</span></div>';
      }).join('');
      var problemList = (part.issues || []).map(function (x) { return '<li>' + esc(x.message || '') + '</li>'; }).join('');
      var problemsHtml = problemList ? '<div class="std-wiz-section std-wiz-problems"><div class="std-wiz-sec-title">需要处理的问题</div><ul class="std-wiz-problem-list">' + problemList + '</ul></div>' : '';
      body.innerHTML =
        '<p class="sf-hint">把「' + esc(part.category + ' / ' + part.name) + '」按规范整理：文件和文件夹名都会改，编号不变；项目参考和记忆宫殿链接会自动跟着更新。原来的旧文件夹会移到系统回收站。</p>' +
        problemsHtml +
        '<div class="std-wiz-section">' +
          '<div class="sf-row"><label class="sf-label">放到哪个大类</label><div class="sf-control"><select class="lc-select" data-wz-field="category">' + optsHtml + '</select>' + newCat + '</div></div>' +
          '<div class="sf-row"><label class="sf-label">标准件名</label><div class="sf-control"><input class="fd-input" type="text" data-wz-field="name" maxlength="40" placeholder="CATIA 可用名，例如 SNAP_01" value="' + esc(state.name) + '"><span class="kn-muted std-wiz-tip">只用英文字母、数字、_、-、+，字母开头；不能有中文和空格。</span></div></div>' +
          '<div class="sf-row"><label class="sf-label">说明名（可选）</label><div class="sf-control"><input class="fd-input" type="text" data-wz-field="alias" maxlength="40" placeholder="例如：龙门卡扣类（只在工作台显示）" value="' + esc(state.alias) + '"></div></div>' +
        '</div>' + variants +
        '<div class="std-wiz-section"><div class="std-wiz-sec-title">整理后长这样（确认后才会改文件）</div><div class="std-wiz-rows">' + rowsHtml + '</div></div>' +
        '<div class="proj-field-err" data-wz-err' + (p.errors.length ? '' : ' hidden') + '>' + esc(p.errors[0] || '') + '</div>';
      if (submitBtn) submitBtn.disabled = state.busy || p.errors.length > 0;
    }
    function submit() {
      if (state.busy) return;
      var p = plan();
      if (p.errors.length) { render(); return; }
      var files = state.rows.map(function (r) {
        if (r.kind === 'trash') return { name: r.name, kind: 'trash' };
        if (r.kind === 'main') return { name: r.name, kind: 'main', variant: variantMode ? Spec.normVariant(state.groupVars[r.groupKey] || '') : '' };
        return { name: r.name, kind: 'attach', role: state.roles[r.name] || '' };
      });
      var payload = {
        category: part.category,
        part: part.name,
        newCategory: splitCat(),
        newName: p.name,
        files: files,
      };
      state.busy = true;
      render();
      Promise.resolve(bridge.fixStandardPart(payload)).then(
        function (res) {
          state.busy = false;
          if (!res || !res.ok) {
            render();
            var e = body.querySelector('[data-wz-err]');
            if (e) { e.textContent = errText(res, '整理失败'); e.hidden = false; }
            return;
          }
          dialog.close();
          msg('已按规范整理', '已整理为 ' + res.name + '，共 ' + res.files.length + ' 个文件。' + (res.warning ? '\n' + res.warning : ''));
          if (typeof o.onDone === 'function') o.onDone(Object.assign({ alias: String(state.alias || '').trim() }, res));
        },
        function (err) {
          state.busy = false;
          render();
          var e2 = body.querySelector('[data-wz-err]');
          if (e2) { e2.textContent = (err && err.message) || '整理失败'; e2.hidden = false; }
        }
      );
    }
    body.addEventListener('input', function (e) {
      var t = e.target;
      if (!t || !t.getAttribute) return;
      var f = t.getAttribute('data-wz-field');
      if (f === 'name') state.name = t.value;
      else if (f === 'alias') state.alias = t.value;
      else if (f === 'newCategory') state.newCategory = t.value;
      var g = t.getAttribute('data-wz-group');
      if (g !== null) state.groupVars[g] = t.value;
      var p = plan();
      var errBox = body.querySelector('[data-wz-err]');
      if (errBox) { errBox.hidden = !p.errors.length; errBox.textContent = p.errors[0] || ''; }
      if (submitBtn) submitBtn.disabled = state.busy || p.errors.length > 0;
      // 只更新预览行，避免重绘输入框丢焦点
      var rowsBox = body.querySelector('.std-wiz-rows');
      if (rowsBox) {
        rowsBox.innerHTML = p.lines.map(function (l) {
          var oldHtml = l.kind === 'attach'
            ? esc(l.old) + ' <select class="lc-select std-wiz-role" data-wz-role="' + esc(l.old) + '" aria-label="资料用途">' +
              allowedAttach[Spec.extOf(l.old)].map(function (k) {
                return '<option value="' + k + '"' + (l.role === k ? ' selected' : '') + '>' + k + '</option>';
              }).join('') + '</select>'
            : esc(l.old);
          var tag = View.kindBadge(l.kind === 'main' ? 'main' : l.kind === 'attach' ? (l.role || '说明') : 'trash');
          return '<div class="std-wiz-row' + (l.invalid || l.trash ? ' is-bad' : '') + '"><span class="std-wiz-old">' + oldHtml + '</span><span class="std-wiz-arrow">→</span><span class="std-wiz-new">' + tag + ' ' + esc(l.target) + '</span></div>';
        }).join('');
      }
    });
    body.addEventListener('change', function (e) {
      var t = e.target;
      if (!t || !t.getAttribute) return;
      var f = t.getAttribute('data-wz-field');
      if (f === 'category') { state.category = t.value; render(); return; }
      var roleFor = t.getAttribute('data-wz-role');
      if (roleFor) {
        state.roles[roleFor] = t.value;
        render();
      }
    });
    render();
    return dialog;
  }

  root.WBStandardPartsWizard = root.WBStandardPartsWizard || {};
  root.WBStandardPartsWizard.openFix = openFix;
})(window);
