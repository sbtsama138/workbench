/**
 * 项目文件与版本 · 面板（项目页右下角「文件与版本」/ 知识库页搜索共用）
 * ---------------------------------------------------------------
 * 一个弹窗 = 搜索筛选 + 文件列表 + 文件详情（版本 / 文件关联 / 被其它文件关联 / 关系图）。
 * 操作零多余步骤：点「升版」存当前文件成一版（可写一句备注）；旧版点「取回」；文件关联 4 类点选。
 * 不直接碰磁盘：全部经 window.wbAssets（main 进程档案库）；渲染片段在 assets-views.js。
 */
(function (root) {
  'use strict';
  var el = root.WBOverlay.el;
  var esc = root.WBOverlay.esc;
  var O = root.WBOverlay;
  var API = root.WBAssetsApi;
  var V = root.WBAssetsViews;

  function currentData() {
    return (root.Workbench && root.Workbench.storage && root.Workbench.storage.get()) || {};
  }
  function open(opts) {
    var options = opts || {};
    var api = root.wbAssets;
    if (!api) {
      O.ui.message({ title: '文件档案库未就绪', text: '当前环境缺少桌面宿主通道（wbAssets），请重启工作台后再试。' });
      return;
    }
    var projects = API.collectProjects(currentData());
    var view = {
      q: String(options.query || ''),
      projectId: String(options.projectId || ''),
      only: options.only === 'dirty' || options.only === 'lag' ? options.only : 'all',
      selectedId: String(options.assetId || ''),
      mode: 'detail',
      addOpen: false,
      notes: {},
    };
    var state = { assets: {}, refs: [] };
    var scanning = false;

    var body = el('div', 'assets-panel');
    var projOpts = '<option value="">全部项目</option>' +
      projects.map(function (p) {
        return '<option value="' + esc(p.id) + '"' + (p.id === view.projectId ? ' selected' : '') + '>' + esc(p.name || '未命名项目') + '</option>';
      }).join('');
    body.innerHTML =
      '<div class="assets-top">' +
        '<div class="assets-search">' +
          '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><circle cx="7" cy="7" r="4.5"/><path d="M10.5 10.5L14 14"/></svg>' +
          '<input class="assets-q" type="search" placeholder="搜文件名、路径、备注、Word/Excel/PPT 正文…" aria-label="搜索项目文件" value="' + esc(view.q) + '">' +
        '</div>' +
        '<select class="assets-proj" aria-label="按项目筛选">' + projOpts + '</select>' +
        '<div class="assets-filters" role="group" aria-label="文件筛选">' +
          '<button type="button" data-only="all">全部</button>' +
          '<button type="button" data-only="dirty">待升版</button>' +
          '<button type="button" data-only="lag">待复核</button>' +
        '</div>' +
        '<button type="button" class="assets-rescan" data-act="rescan" title="重新扫描项目目录">刷新</button>' +
        '<button type="button" class="assets-rescan" data-act="cleanup-deleted" title="清理已删除项目的档案" hidden>清理已删项目档案</button>' +
      '</div>' +
      '<div class="assets-status" aria-live="polite"></div>' +
      '<div class="assets-split">' +
        '<div class="assets-left"><div class="assets-sum"></div><div class="assets-list"></div></div>' +
        '<div class="assets-right"><div class="assets-detail"></div></div>' +
      '</div>';

    var refs = {
      status: body.querySelector('.assets-status'),
      summary: body.querySelector('.assets-sum'),
      list: body.querySelector('.assets-list'),
      detail: body.querySelector('.assets-detail'),
    };
    var dialog = O.ui.openDialog({
      title: '文件与版本',
      body: body,
      width: 960,
      footer: [{ label: '关闭', onClick: function () { dialog.close(); } }],
    });

    // ---------------- 渲染 ----------------

    function setStatus(text, kind) {
      refs.status.textContent = text || '';
      refs.status.className = 'assets-status' + (text ? ' is-on' + (kind === 'warn' ? ' is-warn' : kind === 'ok' ? ' is-ok' : '') : '');
    }
    function renderChips() {
      var btns = body.querySelectorAll('.assets-filters [data-only]');
      Array.prototype.forEach.call(btns, function (b) {
        b.classList.toggle('is-active', b.getAttribute('data-only') === view.only);
      });
    }
    function renderSummary() {
      var sm = API.summarize(state);
      refs.summary.textContent = sm.total ? '共 ' + sm.total + ' 个文件 · 待升版 ' + sm.dirty + ' · 待复核 ' + sm.lagEdges + ' 处' : '还没有文件';
      var btn = body.querySelector('[data-act="cleanup-deleted"]');
      if (btn) {
        var gone = Object.keys(state.assets || {}).filter(function (k) { return state.assets[k] && state.assets[k].projectDeleted; }).length;
        btn.hidden = !gone;
        btn.textContent = '清理已删项目档案（' + gone + ' 个文件）';
      }
    }
    function filteredRows() {
      var q = view.q.trim().toLowerCase();
      var lagMap = API.lagByAsset(state);
      var rows = Object.keys(state.assets).map(function (k) { return state.assets[k]; }).filter(function (a) {
        if (view.projectId && a.projectId !== view.projectId) return false;
        if (view.only === 'dirty' && !a.dirty) return false;
        if (view.only === 'lag' && !lagMap[a.id]) return false;
        if (q && API.haystack(a, projects).indexOf(q) === -1) return false;
        return true;
      });
      rows.sort(function (a, b) {
        if (a.projectId !== b.projectId) return a.projectId < b.projectId ? -1 : 1;
        var ra = (a.relPath || a.name || '').toLowerCase();
        var rb = (b.relPath || b.name || '').toLowerCase();
        return ra < rb ? -1 : ra > rb ? 1 : 0;
      });
      return rows;
    }
    function hasConfiguredDir() {
      return projects.some(function (p) { return p.rootPath || (p.tagDirs && p.tagDirs.length); });
    }
    function renderList() {
      var rows = filteredRows();
      var lagMap = API.lagByAsset(state);
      if (!view.selectedId || !state.assets[view.selectedId]) {
        view.selectedId = rows.length ? rows[0].id : '';
      } else if (rows.length && !rows.some(function (r) { return r.id === view.selectedId; })) {
        view.selectedId = rows[0].id;
      }
      renderSummary();
      if (scanning && !Object.keys(state.assets).length) {
        refs.list.innerHTML = '<div class="assets-empty">正在扫描项目文件并建档…</div>';
        return;
      }
      if (!rows.length) {
        view.selectedId = '';
        var msg = !projects.length
          ? '还没有项目。先到项目管理页新建项目并绑定目录。'
          : !hasConfiguredDir()
          ? '还没有项目绑定目录：请先在项目管理页为项目设置根目录或标签目录。'
          : view.q || view.only !== 'all' || view.projectId
          ? '没有匹配的文件。'
          : '项目目录里还没有可建档的文件。';
        refs.list.innerHTML = '<div class="assets-empty">' + esc(msg) + '</div>';
        return;
      }
      refs.list.innerHTML = rows.map(function (a) {
        return (
          '<button type="button" class="assets-row' + (a.id === view.selectedId ? ' is-sel' : '') + '" data-act="select" data-id="' + esc(a.id) + '">' +
            '<span class="assets-row-main">' +
              '<span class="assets-row-name">' + esc(a.name) + '<span class="assets-v">v' + a.current + '</span></span>' +
              '<span class="assets-row-sub">' + esc(API.projectLabel(projects, a.projectId)) + ' · ' + esc(a.relPath || '') + '</span>' +
            '</span>' +
            '<span class="assets-row-flags">' + V.flagsHtml(a, lagMap) + '</span>' +
          '</button>'
        );
      }).join('');
    }
    function renderDetail() {
      var a = state.assets[view.selectedId];
      if (!a) {
        refs.detail.innerHTML = '<div class="assets-empty">选一个文件，查看它的版本与文件关联。</div>';
        return;
      }
      if (view.mode === 'graph' && root.WBAssetsGraph) {
        refs.detail.innerHTML =
          '<div class="assets-graph-head"><button type="button" class="assets-link" data-act="back">← 返回详情</button><span class="assets-graph-title">' + esc(a.name) + '</span></div>' +
          root.WBAssetsGraph.render(state, a.id, projects);
        return;
      }
      refs.detail.innerHTML = V.detailHtml(state, a, view, projects);
    }
    function renderAll() {
      renderChips();
      renderList();
      renderDetail();
    }

    // ---------------- 操作 ----------------

    function notify() {
      if (typeof options.onChange !== 'function') return;
      try {
        options.onChange(state);
      } catch (_) {}
    }
    function applyResult(res, okText) {
      if (!res) {
        setStatus('没有响应，请重试', 'warn');
        return false;
      }
      if (res.data) {
        state = res.data;
        notify();
      }
      if (!res.ok) {
        setStatus(res.error || '操作失败', 'warn');
        renderAll();
        return false;
      }
      if (root.Workbench && root.Workbench.bus) {
        try { root.Workbench.bus.emit('assets:changed', { source: 'assets' }); } catch (_) {}
      }
      setStatus(okText || '', okText ? 'ok' : 'info');
      renderAll();
      return true;
    }
    function refreshScan() {
      if (scanning) return;
      scanning = true;
      setStatus('正在扫描项目文件并建档' + (Object.keys(state.assets).length ? '…' : '（首次会把副本存入档案库）…'), 'info');
      renderList();
      Promise.resolve(api.scan(projects)).then(
        function (res) {
          scanning = false;
          if (res && res.ok && res.data) {
            state = res.data;
            notify();
            if (root.Workbench && root.Workbench.bus) {
              try { root.Workbench.bus.emit('assets:changed', { source: 'assets' }); } catch (_) {}
            }
            var sm = API.summarize(state);
            setStatus(sm.total ? '' : '还没有文件：请确认项目已绑定目录，且目录里有文件。', sm.total ? 'info' : 'warn');
          } else {
            setStatus((res && res.error) || '扫描失败', 'warn');
          }
          renderAll();
        },
        function (err) {
          scanning = false;
          setStatus((err && err.message) || '扫描失败', 'warn');
          renderAll();
        }
      );
    }
    function doBump() {
      var a = state.assets[view.selectedId];
      if (!a) return;
      var note = (view.notes[a.id] || '').trim();
      Promise.resolve(api.bump(a.id, note)).then(function (res) {
        if (res && res.ok) {
          delete view.notes[a.id];
          applyResult(res, '已升版为 v' + (res.version || ''));
        } else {
          applyResult(res, '');
        }
      });
    }
    function doRestore(v) {
      var a = state.assets[view.selectedId];
      if (!a) return;
      O.ui.confirm({
        title: '取回旧版',
        message: '把 v' + v + ' 的内容写回原文件？',
        detail: '当前文件内容若还没存进档案库，会先自动保存成一版，再把 v' + v + ' 写回；所有历史版本都会保留。',
        confirmLabel: '取回',
      }).then(function (ok) {
        if (!ok) return;
        Promise.resolve(api.restore(a.id, v)).then(function (res) {
          if (res && res.ok) {
            applyResult(res, res.unchanged ? '文件已经是 v' + v + ' 的内容' : '已取回 v' + v + (res.autoSaved ? '；取回前的改动已存为 v' + res.autoSaved : ''));
          } else {
            applyResult(res, '');
          }
        });
      });
    }
    function doAddRef() {
      var form = body.querySelector('[data-addform]');
      var a = state.assets[view.selectedId];
      if (!form || !a) return;
      var type = form.querySelector('[data-add="type"]').value;
      var input = { from: a.id, type: type, note: form.querySelector('[data-add="note"]').value };
      if (type === 'deliver') {
        input.targetLabel = form.querySelector('[data-add="label"]').value;
      } else {
        input.to = form.querySelector('[data-add="to"]').value;
        input.mode = form.querySelector('[data-add="mode"]').value;
      }
      Promise.resolve(api.addRef(input)).then(function (res) {
        if (res && res.ok) {
          view.addOpen = false;
          applyResult(res, '已添加文件关联');
        } else {
          applyResult(res, '');
        }
      });
    }
    function doRemoveRef(refId) {
      O.ui.confirm({ title: '删除文件关联', message: '删除这条文件关联？', detail: '只删除文件关联记录，不影响文件与历史版本。', confirmLabel: '删除', danger: true }).then(function (ok) {
        if (!ok) return;
        Promise.resolve(api.removeRef(refId)).then(function (res) {
          applyResult(res, res && res.ok ? '已删除文件关联' : '');
        });
      });
    }

    // ---------------- 事件 ----------------

    body.addEventListener('click', function (e) {
      var t = e.target && e.target.closest ? e.target.closest('[data-act],[data-only]') : null;
      if (!t || !body.contains(t)) return;
      var only = t.getAttribute('data-only');
      if (only) {
        view.only = only;
        renderAll();
        return;
      }
      var act = t.getAttribute('data-act');
      if (act === 'select') {
        view.selectedId = t.getAttribute('data-id') || '';
        view.mode = 'detail';
        view.addOpen = false;
        renderList();
        renderDetail();
        return;
      }
      if (act === 'rescan') return refreshScan();
      if (act === 'cleanup-deleted') {
        O.ui.confirm({ title: '清理已删项目档案', message: '删掉已删除项目的文件版本记录与只被它们用到的副本？磁盘上的原文件不受影响。', confirmLabel: '清理', danger: true }).then(function (ok) {
          if (!ok) return;
          Promise.resolve(api.cleanupDeleted()).then(function (res) {
            if (res && res.ok) { state = res.data || state; notify(); renderAll(); setStatus('已清理 ' + (res.removed || 0) + ' 个文件档案', 'ok'); }
            else setStatus((res && res.error) || '清理失败', 'warn');
          });
        });
        return;
      }
      if (act === 'bump') return doBump();
      if (act === 'reveal') {
        Promise.resolve(api.reveal(view.selectedId)).then(function (res) {
          if (res && !res.ok) setStatus(res.error || '无法打开位置', 'warn');
        });
        return;
      }
      if (act === 'restore') return doRestore(Number(t.getAttribute('data-v')));
      if (act === 'graph') {
        view.mode = 'graph';
        renderDetail();
        return;
      }
      if (act === 'back') {
        view.mode = 'detail';
        renderDetail();
        return;
      }
      if (act === 'add-open') {
        view.addOpen = true;
        renderDetail();
        return;
      }
      if (act === 'add-cancel') {
        view.addOpen = false;
        renderDetail();
        return;
      }
      if (act === 'add-submit') return doAddRef();
      if (act === 'del-ref') return doRemoveRef(t.getAttribute('data-ref'));
      if (act === 'catchup') {
        Promise.resolve(api.catchUpRef(t.getAttribute('data-ref'))).then(function (res) {
          applyResult(res, res && res.ok ? '已改到最新版' : '');
        });
      }
    });
    body.addEventListener('input', function (e) {
      var t = e.target;
      if (!t) return;
      if (t.classList.contains('assets-q')) {
        view.q = t.value;
        renderList();
        renderDetail();
      } else if (t.classList.contains('assets-note') && view.selectedId) {
        view.notes[view.selectedId] = t.value;
      }
    });
    body.addEventListener('change', function (e) {
      var t = e.target;
      if (!t) return;
      if (t.classList.contains('assets-proj')) {
        view.projectId = t.value;
        renderAll();
      } else if (t.getAttribute && t.getAttribute('data-add') === 'type') {
        var form = t.closest('[data-addform]');
        if (!form) return;
        var isDeliver = t.value === 'deliver';
        form.querySelector('[data-target="asset"]').hidden = isDeliver;
        form.querySelector('[data-target="deliver"]').hidden = !isDeliver;
        form.querySelector('[data-add="mode"]').hidden = isDeliver;
      }
    });

    renderAll();
    refreshScan();
  }

  root.WBAssetsUI = { open: open };
})(window);
