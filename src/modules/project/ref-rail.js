/**
 * 项目管理 · 项目参考窄轨 + 抽屉（挂 body，模块卸载时 destroy）
 * ---------------------------------------------------------------
 * 右侧窄轨固定在右下工具栏正上方（16px 间距，右缘对齐）；悬停约 150ms 向左滑出抽屉。
 * 抽屉底边与窄轨底边平齐、最高到大标题条下方，列表内部滚动，不遮挡工具栏也不挤压版块。
 * 数据读写走 WBProjectRefDialogs（openRefDialog / saveRef / removeRef + storage.update），三类项目参考同一入口。
 */
(function (root) {
  'use strict';
  var el = root.WBOverlay.el;
  var esc = root.WBOverlay.esc;
  var O = root.WBOverlay;
  var RM = root.WBProjectRefModel;

  function storage() {
    return root.Workbench && root.Workbench.storage;
  }
  function dialogs() {
    return root.WBProjectRefDialogs;
  }
  function findProject(list, id) {
    return RM ? RM.findProject(list, id) : null;
  }
  function message(title, text) {
    if (O && O.ui) O.ui.message({ title: title, text: text || '' });
  }

  function create(opts) {
    var options = opts || {};
    var OPEN_DELAY = 150;
    var CLOSE_DELAY = 200;

    var railEl = el('div', 'proj-ref-rail');
    var railBtn = el('button', 'proj-ref-rail-btn');
    railBtn.type = 'button';
    railBtn.title = '项目参考（悬停查看）';
    railBtn.setAttribute('aria-label', '项目参考');
    railBtn.innerHTML =
      '<span class="proj-ref-stat"><span class="proj-ref-k">参考</span><span class="proj-ref-v" data-ref-count="out">0</span></span>' +
      '<span class="proj-ref-rule"></span>' +
      '<span class="proj-ref-stat"><span class="proj-ref-k">被参考</span><span class="proj-ref-v" data-ref-count="in">0</span></span>';
    railEl.appendChild(railBtn);

    var drawer = el('div', 'proj-ref-drawer');
    drawer.hidden = true;
    drawer.innerHTML =
      '<div class="proj-ref-head"><span class="proj-ref-title">项目参考</span>' +
        '<button class="proj-ref-close" type="button" data-ref-act="close" title="关闭" aria-label="关闭项目参考">×</button></div>' +
      '<div class="proj-ref-body">' +
        '<div class="proj-ref-search-wrap" hidden><input class="proj-ref-search" type="search" placeholder="搜索项目 / 外部参考 / 标准件 / 说明" spellcheck="false" aria-label="搜索项目参考"></div>' +
        '<div class="proj-ref-sec-head"><span class="proj-ref-sec-title">参考了</span><span class="proj-ref-sec-count" data-ref-count="out-title">0</span></div>' +
        '<div class="proj-ref-list" data-ref-list="out"></div>' +
        '<button class="proj-ref-add" type="button" data-ref-act="add">＋ 添加项目参考</button>' +
        '<div class="proj-ref-sec-head is-in"><span class="proj-ref-sec-title">被参考</span><span class="proj-ref-sec-count" data-ref-count="in-title">0</span></div>' +
        '<div class="proj-ref-list" data-ref-list="in"></div>' +
      '</div>';

    var refs = {
      outCount: railBtn.querySelector('[data-ref-count="out"]'),
      inCount: railBtn.querySelector('[data-ref-count="in"]'),
      outTitle: drawer.querySelector('[data-ref-count="out-title"]'),
      inTitle: drawer.querySelector('[data-ref-count="in-title"]'),
      outList: drawer.querySelector('[data-ref-list="out"]'),
      inList: drawer.querySelector('[data-ref-list="in"]'),
      searchWrap: drawer.querySelector('.proj-ref-search-wrap'),
      search: drawer.querySelector('.proj-ref-search'),
    };

    var dockEl = options.dockEl || null;
    var dockObs = null;
    var openTimer = null;
    var closeTimer = null;
    var pinned = false;
    var query = '';
    var renderedPid = null;

    function snapshot() {
      var st = storage();
      var data = (st && st.get && st.get()) || {};
      var project = st && st.activeProject ? st.activeProject() : null;
      var snap = RM.snapshot(data, project ? project.id : '');
      snap.standards = Array.isArray(data.standardParts) ? data.standardParts : [];
      return snap;
    }

    function renderLists(snap) {
      var s = snap || snapshot();
      var out = s.outgoing;
      var inc = s.incoming;
      var useSearch = out.length > 8;
      refs.searchWrap.hidden = !useSearch;
      if (!useSearch && query) {
        query = '';
        refs.search.value = '';
      }
      var q = query.toLowerCase();
      function hit(ref) {
        if (!q) return true;
        return RM.searchText(ref, s.list).toLowerCase().indexOf(q) !== -1;
      }
      refs.outCount.textContent = String(out.length);
      refs.inCount.textContent = String(inc.length);
      refs.outTitle.textContent = '（' + out.length + '）';
      refs.inTitle.textContent = '（' + inc.length + '）';

      var outRows = [];
      out.forEach(function (r) {
        if (!r || !hit(r)) return;
        outRows.push(RM.rowHtml(r, s.list, s.standards));
      });
      refs.outList.innerHTML = outRows.length
        ? outRows.join('')
        : '<div class="proj-ref-empty">' + (out.length ? '没有匹配的项目参考' : '还没有项目参考：点下面「添加项目参考」，可以选工作台项目、外部参考或标准件') + '</div>';
      var inRows = [];
      inc.forEach(function (it) {
        if (!it || !it.from) return;
        if (!hit(it.ref)) return;
        inRows.push(
          '<div class="proj-ref-row is-in">' +
            '<button class="proj-ref-row-main" type="button" data-ref-act="jump" data-ref-target="' + esc(it.from.id) + '" title="跳到该项目">' +
              '<span class="proj-ref-row-name">' + esc(it.from.name || '未命名项目') + '</span>' +
              RM.detailHtml(it.ref.part, it.ref.note) +
            '</button>' +
          '</div>'
        );
      });
      refs.inList.innerHTML = inRows.length
        ? inRows.join('')
        : '<div class="proj-ref-empty">' + (inc.length ? '没有匹配的项目参考' : '暂无项目参考本项目') + '</div>';
      markMissingStandards();
    }

    /** 标准件关联：检查标准件文件夹是否还在（不阻塞渲染） */
    function markMissingStandards() {
      var b = root.WBKnowledgeBridge;
      var cfg = b && typeof b.getState === 'function' ? (b.getState().config || {}) : {};
      var rootPath = cfg.standardPartsPath || '';
      var api = root.wbProject;
      if (!rootPath || !api || typeof api.pathInfo !== 'function') return;
      var sep = rootPath.indexOf('/') !== -1 && rootPath.indexOf('\\') === -1 ? '/' : '\\';
      var rows = drawer.querySelectorAll('[data-ref-kind="standard"]');
      Array.prototype.forEach.call(rows, function (row) {
        var cat = row.getAttribute('data-std-category') || '';
        var name = row.getAttribute('data-std-name') || '';
        if (!cat || !name) return;
        var base = rootPath.replace(/[\\/]+$/, '');
        var full = base + sep + cat + sep + name;
        Promise.resolve(api.pathInfo(full)).then(
          function (info) {
            if (info && info.exists === false) {
              row.classList.add('is-missing');
              var tip = row.querySelector('.proj-ref-std-state');
              if (tip) tip.hidden = false;
            }
          },
          function () {}
        );
      });
    }

    function position() {
      if (!dockEl) dockEl = document.querySelector('.proj-dock');
      if (!dockEl || !dockEl.getBoundingClientRect) return;
      var rect = dockEl.getBoundingClientRect();
      if (!(rect.width > 0)) return;
      var vw = window.innerWidth;
      var vh = window.innerHeight;
      var side = vh < 520;
      railEl.classList.toggle('is-side', side);
      if (side) {
        railEl.style.right = vw - rect.left + 16 + 'px';
        railEl.style.bottom = Math.max(8, vh - rect.bottom) + 'px';
      } else {
        railEl.style.right = Math.max(8, vw - rect.right) + 'px';
        railEl.style.bottom = Math.max(8, vh - rect.top + 16) + 'px';
      }
      if (!drawer.hidden) {
        var rr = railEl.getBoundingClientRect();
        drawer.style.right = vw - rr.left + 'px';
        drawer.style.bottom = Math.max(8, vh - rr.bottom) + 'px';
        drawer.style.maxHeight = Math.max(180, rr.bottom - 160) + 'px';
      }
    }

    function clearTimers() {
      if (openTimer) {
        clearTimeout(openTimer);
        openTimer = null;
      }
      if (closeTimer) {
        clearTimeout(closeTimer);
        closeTimer = null;
      }
    }
    function openDrawer() {
      clearTimers();
      drawer.hidden = false;
      railEl.classList.add('is-open');
      renderLists();
      position();
    }
    function closeDrawer() {
      clearTimers();
      pinned = false;
      drawer.hidden = true;
      railEl.classList.remove('is-open');
    }
    function scheduleOpen() {
      if (!drawer.hidden) return;
      if (closeTimer) {
        clearTimeout(closeTimer);
        closeTimer = null;
      }
      if (openTimer) return;
      openTimer = setTimeout(function () {
        openTimer = null;
        openDrawer();
      }, OPEN_DELAY);
    }
    function scheduleClose() {
      if (pinned) return;
      if (openTimer) {
        clearTimeout(openTimer);
        openTimer = null;
      }
      if (closeTimer) clearTimeout(closeTimer);
      closeTimer = setTimeout(function () {
        closeTimer = null;
        if (!pinned) {
          drawer.hidden = true;
          railEl.classList.remove('is-open');
        }
      }, CLOSE_DELAY);
    }

    function onRailEnter() {
      if (drawer.hidden) scheduleOpen();
      else if (closeTimer) {
        clearTimeout(closeTimer);
        closeTimer = null;
      }
    }
    function onRailLeave() {
      scheduleClose();
    }
    function onDrawerEnter() {
      if (closeTimer) {
        clearTimeout(closeTimer);
        closeTimer = null;
      }
    }
    function onDrawerLeave() {
      scheduleClose();
    }
    function onRailClick() {
      if (drawer.hidden) {
        pinned = true;
        openDrawer();
      } else {
        pinned = !pinned;
      }
    }
    function onDocDown(e) {
      if (drawer.hidden) return;
      if (railEl.contains(e.target) || drawer.contains(e.target)) return;
      closeDrawer();
    }
    function onKey(e) {
      if (e.key === 'Escape' && !drawer.hidden) closeDrawer();
    }
    function onSearch() {
      query = refs.search.value.trim();
      renderLists();
    }

    function findOutgoing(refId) {
      var hit = null;
      snapshot().outgoing.forEach(function (r) {
        if (r && r.id === refId) hit = r;
      });
      return hit;
    }

    function openEditor(editingId) {
      var D = dialogs();
      var s = snapshot();
      if (!D || !s.project) return;
      var ref = editingId ? findOutgoing(editingId) : null;
      if (editingId && !ref) return;
      D.openRefDialog({
        projects: s.list,
        sourceProjectId: s.project.id,
        editingId: editingId || '',
        allowExternal: true,
        initial: ref || null,
        onSubmit: function (val) {
          D.saveRef(val, editingId || '', s.project.id).then(function (res) {
            if (!res || !res.ok) message('保存失败', (res && res.error) || '未知错误');
            render();
          });
        },
      });
    }

    function confirmDelete(refId) {
      var D = dialogs();
      var s = snapshot();
      if (!D || !s.project) return;
      var ref = findOutgoing(refId);
      if (!ref) return;
      var kind = ref.kind || 'project';
      var name =
        kind === 'external'
          ? ref.name || '外部参考'
          : kind === 'standard'
            ? (ref.category || '') + ' / ' + (ref.name || '')
            : (function () {
                var target = findProject(s.list, ref.targetId);
                return target ? target.name || '未命名项目' : '已删除项目';
              })();
      O.ui
        .confirm({
          title: '删除项目参考',
          message: '确定删除「' + name + '」这条项目参考吗？记忆宫殿里的链接会随下次同步更新（标准件文件本身不会被删除）。',
          confirmLabel: '删除',
          danger: true,
        })
        .then(function (yes) {
          if (!yes) return;
          D.removeRef(s.project.id, refId).then(function (res) {
            if (!res || !res.ok) message('删除失败', (res && res.error) || '未知错误');
            render();
          });
        });
    }

    function openExternalFolder(refId) {
      var ref = findOutgoing(refId);
      if (!ref || ref.kind !== 'external') return;
      var api = root.wbProject;
      if (!api || typeof api.openPath !== 'function') {
        message('无法打开文件夹', '当前环境不支持打开文件夹');
        return;
      }
      Promise.resolve(api.openPath(ref.path)).then(
        function (res) {
          if (!res || !res.ok) message('无法打开文件夹', '文件夹不存在或已被移动：' + ref.path);
        },
        function (err) {
          message('无法打开文件夹', (err && err.message) || '未知错误');
        }
      );
    }

    function onDrawerClick(e) {
      var btn = e.target && e.target.closest ? e.target.closest('[data-ref-act]') : null;
      if (!btn || !drawer.contains(btn)) return;
      var act = btn.dataset.refAct;
      if (act === 'close') closeDrawer();
      else if (act === 'add') openEditor('');
      else if (act === 'edit') openEditor(btn.dataset.refId || '');
      else if (act === 'del') confirmDelete(btn.dataset.refId || '');
      else if (act === 'open-folder') openExternalFolder(btn.dataset.refId || '');
      else if (act === 'jump') {
        var targetId = btn.dataset.refTarget || '';
        if (!targetId) return;
        var s = snapshot();
        if (!s.project || targetId === s.project.id) return;
        closeDrawer();
        if (typeof options.onSwitchProject === 'function') options.onSwitchProject(targetId);
      }
    }

    function render() {
      var s = snapshot();
      if (!s.project) {
        railEl.hidden = true;
        closeDrawer();
        renderedPid = null;
        return;
      }
      railEl.hidden = false;
      if (renderedPid && renderedPid !== s.project.id) {
        query = '';
        refs.search.value = '';
        closeDrawer();
      }
      renderedPid = s.project.id;
      renderLists(s);
      position();
    }

    railEl.addEventListener('mouseenter', onRailEnter);
    railEl.addEventListener('mouseleave', onRailLeave);
    railBtn.addEventListener('click', onRailClick);
    drawer.addEventListener('mouseenter', onDrawerEnter);
    drawer.addEventListener('mouseleave', onDrawerLeave);
    drawer.addEventListener('click', onDrawerClick);
    refs.search.addEventListener('input', onSearch);
    document.addEventListener('mousedown', onDocDown, true);
    document.addEventListener('keydown', onKey, true);
    window.addEventListener('resize', position);
    if (dockEl && typeof ResizeObserver === 'function') {
      dockObs = new ResizeObserver(position);
      dockObs.observe(dockEl);
    }

    document.body.appendChild(railEl);
    document.body.appendChild(drawer);
    position();

    function destroy() {
      clearTimers();
      railEl.removeEventListener('mouseenter', onRailEnter);
      railEl.removeEventListener('mouseleave', onRailLeave);
      railBtn.removeEventListener('click', onRailClick);
      drawer.removeEventListener('mouseenter', onDrawerEnter);
      drawer.removeEventListener('mouseleave', onDrawerLeave);
      drawer.removeEventListener('click', onDrawerClick);
      refs.search.removeEventListener('input', onSearch);
      document.removeEventListener('mousedown', onDocDown, true);
      document.removeEventListener('keydown', onKey, true);
      window.removeEventListener('resize', position);
      if (dockObs) {
        dockObs.disconnect();
        dockObs = null;
      }
      if (railEl.parentNode) railEl.parentNode.removeChild(railEl);
      if (drawer.parentNode) drawer.parentNode.removeChild(drawer);
    }

    return { el: railEl, drawerEl: drawer, render: render, position: position, destroy: destroy };
  }

  root.WBProjectRefRail = { create: create };
})(window);
