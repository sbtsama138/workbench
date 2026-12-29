/**
 * 项目管理 · 项目参考弹窗里的「标准件」选择区
 * ---------------------------------------------------------------
 * 新增标准件项目参考时优先从已配置的标准件库里选（大类 + 名称，并提示被哪些项目用过）；
 * 未配置标准件库 / 库里还没有标准件 / 扫描失败时给出对应指引，并允许手工填写大类名称 + 标准件名称。
 * 读取标准件库期间只显示加载态并通知外层禁用提交，提交校验只校验当前可见的必填项。
 * 只产出要写入 ref 的 category / name，校验与落盘仍由 ref-dialogs.js 负责。
 */
(function (root) {
  'use strict';
  var el = root.WBOverlay.el;
  var esc = root.WBOverlay.esc;
  var fieldRow = root.WBOverlay.form.fieldRow;

  function keyOf(cat, name) {
    return String(cat || '').trim().toLowerCase() + '|' + String(name || '').trim().toLowerCase();
  }

  function create(opts) {
    var o = opts || {};
    var projects = Array.isArray(o.projects) ? o.projects : [];
    var onStateChange = typeof o.onStateChange === 'function' ? o.onStateChange : null;
    var block = el('div', 'ref-fields ref-std-picker');

    var parts = [];
    var started = false;
    var loading = false;
    var manualMode = false;
    var reason = '';
    var hint = '';
    var manualCategory = '';
    var manualName = '';

    var usages = Object.create(null);
    var KM = root.WBKnowledgeModel;
    projects.forEach(function (p) {
      if (!p || !p.id) return;
      var refs = KM && typeof KM.refsOf === 'function' ? KM.refsOf(p) : Array.isArray(p.refs) ? p.refs : [];
      refs.forEach(function (r) {
        if (!r || r.kind !== 'standard') return;
        var k = keyOf(r.category, r.name);
        if (!usages[k]) usages[k] = [];
        var pname = p.name || '未命名项目';
        if (usages[k].indexOf(pname) === -1) usages[k].push(pname);
      });
    });

    function regList() {
      var st = root.Workbench && root.Workbench.storage;
      var d = st && st.get ? st.get() : null;
      return d && Array.isArray(d.standardParts) ? d.standardParts : [];
    }
    function aliasOf(p) {
      var list = regList();
      for (var i = 0; i < list.length; i++) {
        var it = list[i];
        if (!it) continue;
        if (p.code && it.code === p.code) return it.alias || '';
        if (keyOf(it.category, it.name) === keyOf(p.category, p.name)) return it.alias || '';
      }
      return '';
    }
    function labelOf(p) {
      var al = p.alias || aliasOf(p);
      return p.category + ' / ' + p.name + (al ? '（' + al + '）' : '');
    }

    function stateInfo() {
      if (loading) return { loading: true, mode: 'loading', reason: 'loading', message: '正在读取标准件库…', parts: 0 };
      if (manualMode) return { loading: false, mode: 'manual', reason: reason || 'manual', message: hint, parts: parts.length };
      return { loading: false, mode: 'pick', reason: 'ready', message: '', parts: parts.length };
    }
    function notifyState() {
      if (!onStateChange) return;
      try {
        onStateChange(stateInfo());
      } catch (_) {}
    }

    function paint() {
      var html = '';
      if (loading) {
        html = '<p class="kn-muted ref-std-guide" data-std-loading="1">正在读取标准件库…</p>';
      } else if (manualMode) {
        if (!onStateChange && hint) html += '<p class="kn-muted ref-std-guide">' + esc(hint) + '</p>';
        html +=
          '<div class="sf-row"><label class="sf-label">大类名称</label><div class="sf-control">' +
            '<input class="fd-input" type="text" data-field="std-category" maxlength="60" placeholder="例如：卡扣类" value="' + esc(manualCategory) + '">' +
          '</div></div>' +
          '<div class="sf-row"><label class="sf-label">标准件名称</label><div class="sf-control">' +
            '<input class="fd-input" type="text" data-field="std-name" maxlength="60" placeholder="例如：门板卡扣" value="' + esc(manualName) + '">' +
          '</div></div>';
        if (parts.length) html += '<div class="lib-empty-act"><button class="btn btn-sm" type="button" data-std-manual-toggle="1">改从标准件库里选</button></div>';
      } else {
        var optsHtml = '<option value="">请选择大类 / 标准件…</option>';
        parts.forEach(function (p, i) {
          optsHtml += '<option value="' + i + '">' + esc(labelOf(p)) + '</option>';
        });
        var box =
          '<select class="lc-select" data-field="std-pick" aria-label="选择标准件">' + optsHtml + '</select>' +
          '<p class="kn-muted ref-std-usage" data-std-usage hidden></p>' +
          (parts.length ? '<div class="lib-empty-act"><button class="btn btn-sm" type="button" data-std-manual-toggle="1">列表里没有？手动填写</button></div>' : '');
        html += '<div class="sf-row"><label class="sf-label">选择标准件</label><div class="sf-control">' + box + '</div></div>';
      }
      block.innerHTML = html;
      notifyState();
    }

    function captureManual() {
      var c = block.querySelector('[data-field="std-category"]');
      var n = block.querySelector('[data-field="std-name"]');
      if (c) manualCategory = c.value;
      if (n) manualName = n.value;
    }

    function showUsage() {
      var sel = block.querySelector('[data-field="std-pick"]');
      var tip = block.querySelector('[data-std-usage]');
      if (!sel || !tip) return;
      if (sel.value === '') {
        tip.hidden = true;
        tip.textContent = '';
        return;
      }
      var sp = parts[Number(sel.value)];
      var names = sp ? usages[keyOf(sp.category, sp.name)] : null;
      tip.hidden = false;
      tip.textContent = names && names.length ? '被这些项目用过：' + names.join('、') : '还没有项目用过这个标准件。';
    }

    block.addEventListener('change', function (e) {
      var t = e.target;
      if (t && t.getAttribute && t.getAttribute('data-field') === 'std-pick') showUsage();
    });
    block.addEventListener('input', function (e) {
      var t = e.target;
      if (t && t.getAttribute && (t.getAttribute('data-field') === 'std-category' || t.getAttribute('data-field') === 'std-name')) captureManual();
    });
    block.addEventListener('click', function (e) {
      var btn = e.target && e.target.closest ? e.target.closest('[data-std-manual-toggle]') : null;
      if (!btn) return;
      captureManual();
      manualMode = !manualMode;
      if (manualMode) {
        reason = 'user';
        hint = '列表里没有合适的？直接填写大类名称和标准件名称也行；想回列表点下面的「改从标准件库里选」。';
      } else {
        reason = 'ready';
        hint = '';
      }
      paint();
    });

    function start() {
      if (started) return;
      started = true;
      var bridge = root.WBKnowledgeBridge || null;
      var cfg = bridge && typeof bridge.getState === 'function' ? bridge.getState().config || {} : {};
      if (!bridge || !cfg.standardPartsPath) {
        loading = false;
        manualMode = true;
        reason = 'no-config';
        hint = '还没有设置标准件库。可以先到左侧「资料库」页的「标准件」里选择文件夹；也可以直接在这里手动填写大类名称和标准件名称。';
        paint();
        return;
      }
      loading = true;
      reason = 'loading';
      paint();
      Promise.resolve(bridge.scanStandardParts()).then(
        function (res) {
          loading = false;
          parts = [];
          var blocked = 0;
          if (res && res.ok) {
            (res.categories || []).forEach(function (c) {
              (c.parts || []).forEach(function (p) {
                if (p.compliant === false || (Array.isArray(p.issues) && p.issues.length)) { blocked++; return; }
                parts.push({ category: c.name, name: p.name, code: p.code || '', alias: aliasOf({ category: c.name, name: p.name, code: p.code || '' }) });
              });
            });
          }
          if (parts.length) {
            manualMode = false;
            reason = 'ready';
            hint = '';
          } else {
            manualMode = true;
            if (res && res.ok) {
              reason = 'empty';
              hint = (blocked ? '标准件库里有 ' + blocked + ' 个标准件待整理，整理好之前选不到。请先到左侧「资料库」页的「标准件」里点「按规范整理」。' : '标准件库里还没有标准件。可以先到左侧「资料库」页的「标准件」里点「收录标准件」。') + '也可以直接在这里手动填写大类名称和标准件名称。';
            } else {
              reason = 'failed';
              hint =
                '读取标准件库失败' +
                (res && res.error ? '（' + res.error + '）' : '') +
                '。可以直接在这里手动填写大类名称和标准件名称；也可以到左侧「资料库」页的「标准件」里点「刷新」重试。';
            }
          }
          paint();
        },
        function (err) {
          loading = false;
          parts = [];
          manualMode = true;
          reason = 'failed';
          hint =
            '读取标准件库失败' +
            (err && err.message ? '（' + err.message + '）' : '') +
            '。可以直接在这里手动填写大类名称和标准件名称；也可以到左侧「资料库」页的「标准件」里点「刷新」重试。';
          paint();
        }
      );
    }

    function read() {
      if (loading) return { error: '正在读取标准件库，请稍等…' };
      if (manualMode) {
        captureManual();
        var c = String(manualCategory || '').trim().slice(0, 60);
        var n = String(manualName || '').trim().slice(0, 60);
        if (!c) return { error: '请填写标准件的大类名称' };
        if (!n) return { error: '请填写标准件的名称' };
        return { category: c, name: n };
      }
      var sel = block.querySelector('[data-field="std-pick"]');
      if (!sel) return { error: '标准件选择区还没准备好，请稍后再试' };
      if (!sel.value) return { error: '请选择要参考的标准件' };
      var sp = parts[Number(sel.value)];
      if (!sp) return { error: '请选择要参考的标准件' };
      return { category: sp.category, name: sp.name };
    }

    paint();
    return {
      el: block,
      start: start,
      read: read,
      state: stateInfo,
      isLoading: function () {
        return loading;
      },
    };
  }

  root.WBProjectRefStandardPicker = { create: create };
})(window);
