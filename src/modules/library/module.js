/**
 * 资料库模块（library）
 * ---------------------------------------------------------------
 * 左侧导航「资料库」页：集中查看三类资料，只汇总与整理，不在这里新增参考：
 *   - 项目文件：文件档案摘要 + 跨项目搜索 / 打开「文件与版本」面板；
 *   - 标准件：承接原知识库页的标准件库卡片（选/换文件夹、刷新、新建大类、整理、搜索）；
 *     往项目里添加标准件统一去项目页右侧「项目参考」；
 *   - 外部参考：汇总所有项目 refs 里 kind=external 的记录，只支持打开文件夹、跳到项目维护。
 */
(function (root) {
  'use strict';
  var esc = root.WBOverlay.esc;
  var O = root.WBOverlay;
  var LM = root.WBLibraryModel;
  var StdUI = root.WBKnowledgeStandardUI;

  var TABS = [
    { id: 'files', label: '项目文件' },
    { id: 'standard', label: '标准件' },
    { id: 'external', label: '外部参考' },
  ];
  var ctx = null;
  var rootEl = null;
  var bridge = null;
  var std = null;
  var tab = 'files';
  var renderTimer = null;
  var clickHandler = null;
  var inputHandler = null;
  var changeHandler = null;
  var keyHandler = null;

  var assetSummary = '';
  var assetTotal = 0;
  var assetLag = 0;
  var assetError = '';
  var assetLoading = false;
  var assetQuery = '';
  var stdQuery = '';

  function data() {
    return ctx && ctx.storage && ctx.storage.get ? ctx.storage.get() || {} : {};
  }
  function msg(title, text) {
    if (O && O.ui) O.ui.message({ title: title, text: text || '' });
  }
  function scheduleRender() {
    if (renderTimer) return;
    renderTimer = setTimeout(function () {
      renderTimer = null;
      render();
    }, 0);
  }
  function applySummary(state) {
    var A = root.WBAssetsApi;
    if (!A) return;
    var sm = A.summarize(state);
    assetTotal = sm.total;
    assetLag = sm.lagEdges;
    assetSummary = '共 ' + sm.total + ' 个文件 · 待升版 ' + sm.dirty + ' · 待复核 ' + sm.lagEdges + ' 处';
  }
  function refreshAssetSummary() {
    if (assetLoading) return;
    var api = root.wbAssets;
    var A = root.WBAssetsApi;
    if (!api || !A) {
      assetError = '文件档案库未就绪';
      scheduleRender();
      return;
    }
    assetLoading = true;
    Promise.resolve(api.scan(A.collectProjects(data()))).then(
      function (res) {
        assetLoading = false;
        if (res && res.ok && res.data) {
          assetError = '';
          applySummary(res.data);
        } else {
          assetSummary = '';
          assetTotal = 0;
          assetLag = 0;
          assetError = '读取文件档案失败' + (res && res.error ? '：' + res.error : '');
        }
        scheduleRender();
      },
      function (err) {
        assetLoading = false;
        assetSummary = '';
        assetTotal = 0;
        assetLag = 0;
        assetError = '读取文件档案失败' + (err && err.message ? '：' + err.message : '');
        scheduleRender();
      }
    );
  }
  function openAssetsPanel(mode) {
    var UI = root.WBAssetsUI;
    if (!UI) {
      assetError = '文件与版本界面未就绪';
      scheduleRender();
      return;
    }
    var input = rootEl ? rootEl.querySelector('[data-lib-asset-q]') : null;
    var q = input ? input.value : '';
    UI.open({
      query: mode === 'search' ? q : '',
      only: mode === 'lag' ? 'lag' : 'all',
      onChange: function (state) {
        if (!rootEl) return;
        applySummary(state);
        scheduleRender();
      },
    });
  }

  function filesPanelHtml() {
    var summary = assetSummary || (assetLoading ? '正在读取文件档案…' : '');
    var html =
      '<div class="lib-panel" data-lib-panel="files">' +
        '<p class="lib-lead">汇总所有项目文件与版本；升版、取回和文件关联在「文件与版本」里。</p>' +
        '<section class="kn-card">' +
          '<div class="kn-card-head"><h3 class="kn-card-title">项目文件</h3><span class="kn-muted" data-lib-asset-summary>' + esc(summary) + '</span></div>' +
          '<div class="kn-assets-bar">' +
            '<input class="kn-assets-q" type="search" data-lib-asset-q placeholder="搜文件名、路径、备注、Word/Excel/PPT 正文…" aria-label="搜索项目文件" spellcheck="false" value="' + esc(assetQuery) + '">' +
            '<button class="btn btn-primary" type="button" data-lib-act="search-assets">搜索文件</button>' +
            '<button class="btn btn-tone-purple" type="button" data-lib-act="open-assets">全部文件与版本</button>' +
            '<button class="btn btn-tone-amber kn-assets-lag" type="button" data-lib-act="open-assets-lag"' + (assetLag > 0 ? '' : ' hidden') + '>只看待复核 ' + assetLag + '</button>' +
          '</div>';
    if (assetError) html += '<div class="kn-warn is-error">' + esc(assetError) + '</div>';
    if (!assetLoading && !assetError && assetTotal === 0) {
      html += '<div class="kn-empty">还没有项目文件。先到「项目管理」给项目设置文件夹并放入文件，再点「全部文件与版本」重新扫描；也可以直接用上面的搜索框找文件。</div>';
    } else if (assetLoading && !assetSummary) {
      html += '<div class="kn-empty">正在读取项目文件，请稍等…</div>';
    } else if (assetTotal > 0) {
      html += '<div class="kn-muted">待复核 ' + assetLag + ' 处：点「只看待复核」只看被其它文件关联、但关联方已经升过版的旧记录。</div>';
    }
    return html + '</section></div>';
  }

  function standardPanelHtml() {
    return (
      '<div class="lib-panel" data-lib-panel="standard">' +
        '<p class="lib-lead">整理标准件库并显示每个标准件被哪些项目使用；加参考请到项目页右侧「项目参考」。</p>' +
        pendingStdHtml() +
        (std ? std.renderHtml() : '<section class="kn-card"><div class="kn-empty">标准件功能区未就绪，请重启工作台后再试。</div></section>') +
      '</div>'
    );
  }

  function externalPanelHtml(groups) {
    var html =
      '<div class="lib-panel" data-lib-panel="external">' +
        '<p class="lib-lead">汇总各项目登记的外部参考；新增、修改、删除请到项目页右侧「项目参考」。</p>';
    if (!groups.length) {
      return (
        html +
        '<section class="kn-card"><div class="kn-empty">还没有外部参考，可在项目页右侧「项目参考」里添加。' +
          '<div class="lib-empty-act"><button class="btn btn-sm btn-tone-teal" type="button" data-lib-act="go-projects">去项目管理</button></div>' +
        '</div></section></div>'
      );
    }
    html +=
      '<section class="kn-card">' +
        '<div class="kn-card-head"><h3 class="kn-card-title">外部参考</h3><span class="kn-muted">共 ' + groups.length + ' 项</span></div>' +
        '<div class="lib-ext-list">';
    groups.forEach(function (g) {
      var uses = g.uses
        .map(function (u) {
          var extra = [];
          if (u.part) extra.push('零件：' + u.part);
          if (u.note) extra.push('备注：' + u.note);
          return (
            '<li class="lib-ext-use">' +
              '<span class="lib-ext-use-main"><b>' + esc(u.projectName) + '</b>' + (extra.length ? ' · ' + esc(extra.join(' · ')) : '') + '</span>' +
              '<button class="btn btn-sm btn-tone-teal" type="button" data-lib-act="goto-project" data-project-id="' + esc(u.projectId) + '">去这个项目维护</button>' +
            '</li>'
          );
        })
        .join('');
      html +=
        '<div class="lib-ext-card">' +
          '<div class="lib-ext-head">' +
            '<div class="lib-ext-title">' + esc(g.name || '未命名外部参考') +
              (g.customer ? ' <span class="lib-badge">主机厂：' + esc(g.customer) + '</span>' : '') +
            '</div>' +
            '<button class="btn btn-sm btn-tone-purple" type="button" data-lib-act="open-ext" data-path="' + esc(g.path) + '">打开文件夹</button>' +
          '</div>' +
          '<div class="lib-ext-path" title="' + esc(g.path) + '">' + esc(g.path) + '</div>' +
          '<div class="lib-ext-used">被这些项目引用（' + g.uses.length + '）：</div>' +
          '<ul class="lib-ext-uses">' + uses + '</ul>' +
        '</div>';
    });
    return html + '</div></section></div>';
  }

  function captureFocus() {
    var out = { which: '', start: null, end: null };
    var active = document.activeElement;
    if (!rootEl || !active || !rootEl.contains(active)) return out;
    if (active.matches && active.matches('[data-lib-asset-q]')) out.which = 'asset';
    else if (active.matches && active.matches('.kn-std-search')) out.which = 'std';
    if (out.which) {
      try {
        out.start = active.selectionStart;
        out.end = active.selectionEnd;
      } catch (_) {}
    }
    return out;
  }
  function restoreFocus(focus) {
    if (!rootEl || !focus || !focus.which) return;
    var target =
      focus.which === 'asset'
        ? rootEl.querySelector('[data-lib-asset-q]')
        : focus.which === 'std'
          ? rootEl.querySelector('.kn-std-search')
          : null;
    if (!target) return;
    try {
      target.focus();
      if (focus.start !== null && focus.end !== null && typeof target.setSelectionRange === 'function') {
        target.setSelectionRange(focus.start, focus.end);
      }
    } catch (_) {}
  }

  function render() {
    if (!rootEl) return;
    // 重绘前记下搜索框里的输入与焦点，重绘后原样恢复，不打断正在输入的用户
    var oldAssetQ = rootEl.querySelector('[data-lib-asset-q]');
    if (oldAssetQ) assetQuery = oldAssetQ.value || '';
    var oldStdQ = rootEl.querySelector('.kn-std-search');
    if (oldStdQ) stdQuery = oldStdQ.value || '';
    var focus = captureFocus();
    var groups = LM ? LM.externalGroups(data()) : [];
    var stdCount = std && typeof std.stats === 'function' ? std.stats() : null;
    var counts = {
      files: assetLoading && !assetSummary ? '…' : assetSummary ? String(assetTotal) : '',
      standard: stdCount ? String(stdCount.parts) : '',
      external: String(groups.length),
    };
    var tabsHtml = TABS.map(function (t) {
      var c = counts[t.id];
      return (
        '<button class="lib-tab' + (tab === t.id ? ' is-on' : '') + '" type="button" role="tab" aria-selected="' + (tab === t.id ? 'true' : 'false') + '" data-lib-tab="' + t.id + '">' +
          esc(t.label) + (c !== '' ? '<span class="lib-tab-count" data-lib-count="' + t.id + '">' + esc(c) + '</span>' : '') +
        '</button>'
      );
    }).join('');
    var body = tab === 'files' ? filesPanelHtml() : tab === 'standard' ? standardPanelHtml() : externalPanelHtml(groups);
    rootEl.innerHTML =
      '<div class="lib-page kn-page">' +
        '<div class="kn-head"><div class="kn-head-text"><h2 class="kn-title">资料库</h2>' +
          '<p class="kn-sub">项目文件、标准件和外部参考集中在这里查看；项目参考统一在项目页右侧维护。</p></div></div>' +
        '<div class="lib-tabs" role="tablist" aria-label="资料库分类">' + tabsHtml + '</div>' +
        body +
      '</div>';
    if (std) std.ensureLoaded();
    if (tab === 'standard' && stdQuery) {
      var newStdQ = rootEl.querySelector('.kn-std-search');
      if (newStdQ) {
        newStdQ.value = stdQuery;
        if (std) std.handleInput({ target: newStdQ });
      }
    }
    restoreFocus(focus);
  }

  // ---------------- 动作 ----------------
  /** 扫描完成 → 与登记核对（认回改名文件夹、补编号、标记找不到的旧参考），再让主进程补写隐藏编号 */
  function onStandardScan(scan) {
    var RR = root.WBRefRegistry;
    var st = ctx && ctx.storage;
    if (!RR || !st) return;
    var writes = [];
    return Promise.resolve(
      st.update(
        function (draft) {
          var res = RR.reconcileScan(draft, scan);
          writes = res.writes || [];
        },
        { source: 'library:standard-scan' }
      )
    ).then(function () {
      if (writes.length && bridge && typeof bridge.writeStandardIds === 'function') {
        Promise.resolve(bridge.writeStandardIds(writes)).then(function () {
          scheduleRender();
        }, function () {});
      }
    }, function () {});
  }
  function pendingStdHtml() {
    var RR = root.WBRefRegistry;
    var list = (RR && data().standardParts) || [];
    var pending = (Array.isArray(list) ? list : []).filter(function (it) { return it && it.pending; });
    if (!pending.length) return '';
    return (
      '<section class="kn-card lib-pending"><div class="kn-card-head"><h3 class="kn-card-title">待确认的旧参考（' + pending.length + '）</h3></div>' +
      '<p class="kn-hint">这些是从旧项目参考里登记过来的标准件，标准件库里没找到对应文件夹。确认还保留就点「确认保留」；不要了点「移除这些参考」。</p>' +
      pending.map(function (it) {
        return '<div class="lib-pending-row"><span>' + esc(it.category + ' / ' + it.name) + ' <span class="lib-badge">' + esc(it.code) + '</span></span>' +
          '<span><button class="btn btn-sm" type="button" data-lib-act="std-keep" data-id="' + esc(it.id) + '">确认保留</button>' +
          '<button class="btn btn-sm" type="button" data-lib-act="std-drop" data-id="' + esc(it.id) + '">移除这些参考</button></span></div>';
      }).join('') +
      '</section>'
    );
  }
  function resolvePendingStd(id, keep) {
    var st = ctx && ctx.storage;
    if (!st || !id) return;
    var doIt = function () {
      Promise.resolve(
        st.update(
          function (draft) {
            var list = Array.isArray(draft.standardParts) ? draft.standardParts : [];
            var target = list.find(function (x) { return x && x.id === id; });
            if (!target) return;
            if (keep) {
              target.pending = false;
              return;
            }
            draft.standardParts = list.filter(function (x) { return x !== target; });
            (draft.projects || []).forEach(function (p) {
              if (p && Array.isArray(p.refs)) p.refs = p.refs.filter(function (r) { return !(r && r.kind === 'standard' && r.refId === id); });
            });
          },
          { source: 'library:std-pending' }
        )
      ).then(scheduleRender, scheduleRender);
    };
    if (keep) { doIt(); return; }
    O.ui.confirm({ title: '移除这些参考', message: '会把所有项目里指向这个标准件的参考一起删掉，只动工作台记录，不动磁盘文件。', confirmLabel: '移除', danger: true }).then(function (ok) { if (ok) doIt(); });
  }
  function openExtFolder(path) {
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
  function gotoProject(id) {
    if (!id) return;
    var st = ctx && ctx.storage;
    var exists = (data().projects || []).some(function (p) {
      return p && p.id === id;
    });
    if (!st || !exists) {
      msg('项目不存在', '这个项目可能已被删除。');
      return;
    }
    Promise.resolve(
      st.update(
        function (draft) {
          if ((draft.projects || []).some(function (p) { return p && p.id === id; })) draft.activeProjectId = id;
        },
        { source: 'library:goto-project' }
      )
    ).then(
      function (res) {
        if (!res || !res.ok) {
          msg('切换项目失败', (res && res.error) || '未知错误');
          return;
        }
        if (root.Workbench && root.Workbench.kernel) root.Workbench.kernel.open('project');
      },
      function (err) {
        msg('切换项目失败', (err && err.message) || '未知错误');
      }
    );
  }

  function onClick(e) {
    var tabBtn = e.target && e.target.closest ? e.target.closest('[data-lib-tab]') : null;
    if (tabBtn && rootEl && rootEl.contains(tabBtn)) {
      var next = tabBtn.getAttribute('data-lib-tab');
      if (next !== tab && TABS.some(function (t) { return t.id === next; })) {
        tab = next;
        render();
      }
      return;
    }
    if (std && std.handleClick(e)) return;
    var node = e.target && e.target.closest ? e.target.closest('[data-lib-act]') : null;
    if (!node || !rootEl || !rootEl.contains(node)) return;
    var act = node.getAttribute('data-lib-act');
    if (act === 'search-assets') openAssetsPanel('search');
    else if (act === 'open-assets') openAssetsPanel('all');
    else if (act === 'open-assets-lag') openAssetsPanel('lag');
    else if (act === 'open-ext') openExtFolder(node.getAttribute('data-path') || '');
    else if (act === 'goto-project') gotoProject(node.getAttribute('data-project-id') || '');
    else if (act === 'go-projects') {
      if (root.Workbench && root.Workbench.kernel) root.Workbench.kernel.open('project');
    } else if (act === 'std-keep') resolvePendingStd(node.getAttribute('data-id') || '', true);
    else if (act === 'std-drop') resolvePendingStd(node.getAttribute('data-id') || '', false);
  }
  function onInput(e) {
    var t = e.target;
    if (t && t.matches && t.matches('[data-lib-asset-q]')) assetQuery = t.value || '';
    else if (t && t.classList && t.classList.contains('kn-std-search')) stdQuery = t.value || '';
    if (std) std.handleInput(e);
  }
  function onKey(e) {
    var t = e.target;
    if (e.key === 'Enter' && t && t.matches && t.matches('[data-lib-asset-q]')) {
      e.preventDefault();
      openAssetsPanel('search');
    }
  }

  root.Workbench.register({
    id: 'library',
    title: '资料库',
    order: 24,
    mount: function (moduleCtx) {
      ctx = moduleCtx;
      rootEl = ctx.container;
      rootEl.classList.add('mod-library');
      bridge = root.WBKnowledgeBridge || null;
      tab = 'files';
      assetSummary = '';
      assetTotal = 0;
      assetLag = 0;
      assetError = '';
      assetLoading = false;
      assetQuery = '';
      stdQuery = '';
      std = StdUI ? StdUI.create({ bridge: bridge, storage: ctx.storage, rerender: scheduleRender, onScan: onStandardScan }) : null;
      clickHandler = ctx.safe(onClick, 'library:click');
      changeHandler = ctx.safe(function () {}, 'library:change');
      inputHandler = ctx.safe(onInput, 'library:input');
      keyHandler = ctx.safe(onKey, 'library:key');
      rootEl.addEventListener('click', clickHandler);
      rootEl.addEventListener('change', changeHandler);
      rootEl.addEventListener('input', inputHandler);
      rootEl.addEventListener('keydown', keyHandler);
      if (ctx.bus && typeof ctx.bus.on === 'function') {
        ctx.bus.on('store:changed', ctx.safe(scheduleRender, 'library:store'), { owner: ctx.id });
      }
      // 先启动文件档案扫描（同步置为读取中），再做首帧渲染，避免扫描返回前误显示空状态
      refreshAssetSummary();
      render();
      ctx.log('资料库已挂载');
    },
    unmount: function () {
      if (renderTimer) {
        clearTimeout(renderTimer);
        renderTimer = null;
      }
      if (rootEl) {
        if (clickHandler) rootEl.removeEventListener('click', clickHandler);
        if (changeHandler) rootEl.removeEventListener('change', changeHandler);
        if (inputHandler) rootEl.removeEventListener('input', inputHandler);
        if (keyHandler) rootEl.removeEventListener('keydown', keyHandler);
        rootEl.classList.remove('mod-library');
        rootEl.innerHTML = '';
      }
      if (O && O.ui) O.ui.closeTransient();
      clickHandler = null;
      changeHandler = null;
      inputHandler = null;
      keyHandler = null;
      assetLoading = false;
      assetQuery = '';
      stdQuery = '';
      if (std) std.reset();
      std = null;
      bridge = null;
      rootEl = null;
      ctx = null;
    },
  });
})(window);
