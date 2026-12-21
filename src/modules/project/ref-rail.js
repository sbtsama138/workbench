/**
 * 项目管理 · 参考项目窄轨 + 抽屉（挂 body，模块卸载时 destroy）
 * ---------------------------------------------------------------
 * 右侧窄轨固定在右下工具栏正上方（16px 间距，右缘对齐）；悬停约 150ms 向左滑出抽屉。
 * 抽屉底边与窄轨底边平齐、最高到大标题条下方，列表内部滚动，不遮挡工具栏也不挤压版块。
 * 数据读写复用知识库的参考关系逻辑（WBKnowledgeDialogs.openRefDialog / saveRef / removeRef + storage.update）。
 */
(function (root) {
  'use strict';
  var O = root.WBOverlay;

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  }
  function esc(v) {
    return String(v === undefined || v === null ? '' : v).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function storage() {
    return root.Workbench && root.Workbench.storage;
  }
  function km() {
    return root.WBKnowledgeModel;
  }
  function dialogs() {
    return root.WBKnowledgeDialogs;
  }
  function findProject(list, id) {
    for (var i = 0; i < list.length; i++) if (list[i] && list[i].id === id) return list[i];
    return null;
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
    railBtn.title = '参考项目（悬停查看）';
    railBtn.setAttribute('aria-label', '参考项目');
    railBtn.innerHTML =
      '<img class="proj-ref-ico" src="../assets/icons/dashboard.png" alt="" draggable="false">' +
      '<span class="proj-ref-stat"><span class="proj-ref-k">参考</span><span class="proj-ref-v" data-ref-count="out">0</span></span>' +
      '<span class="proj-ref-rule"></span>' +
      '<span class="proj-ref-stat"><span class="proj-ref-k">被参考</span><span class="proj-ref-v" data-ref-count="in">0</span></span>';
    railEl.appendChild(railBtn);

    var drawer = el('div', 'proj-ref-drawer');
    drawer.hidden = true;
    drawer.innerHTML =
      '<div class="proj-ref-head"><span class="proj-ref-title">参考项目</span>' +
        '<button class="proj-ref-close" type="button" data-ref-act="close" title="关闭" aria-label="关闭参考项目">×</button></div>' +
      '<div class="proj-ref-body">' +
        '<div class="proj-ref-search-wrap" hidden><input class="proj-ref-search" type="search" placeholder="搜索项目 / 零件 / 说明" spellcheck="false" aria-label="搜索参考项目"></div>' +
        '<div class="proj-ref-sec-head"><span class="proj-ref-sec-title">参考了</span><span class="proj-ref-sec-count" data-ref-count="out-title">0</span></div>' +
        '<div class="proj-ref-list" data-ref-list="out"></div>' +
        '<button class="proj-ref-add" type="button" data-ref-act="add">＋ 添加参考项目</button>' +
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
      var list = Array.isArray(data.projects) ? data.projects : [];
      var project = st && st.activeProject ? st.activeProject() : null;
      var K = km();
      var outgoing = project && K ? K.refsOf(project) : [];
      var incoming = [];
      if (project && K) {
        list.forEach(function (p) {
          if (!p || p.id === project.id) return;
          K.refsOf(p).forEach(function (r) {
            if (r.targetId === project.id) incoming.push({ from: p, ref: r });
          });
        });
      }
      return { project: project, list: list, outgoing: outgoing, incoming: incoming };
    }

    function rowMain(target, ref, missingText) {
      var part = ref && ref.part ? '<span class="proj-ref-row-sub">零件 / 结构：' + esc(ref.part) + '</span>' : '';
      var note = ref && ref.note ? '<span class="proj-ref-row-sub">说明：' + esc(ref.note) + '</span>' : '';
      return (
        '<button class="proj-ref-row-main" type="button" data-ref-act="jump" data-ref-target="' +
          esc(target ? target.id : '') + '"' + (target ? '' : ' disabled') +
          ' title="' + (target ? '跳到该项目' : '目标项目已删除') + '">' +
          '<span class="proj-ref-row-name">' + esc(target ? target.name || '未命名项目' : missingText) + '</span>' +
          part + note +
        '</button>'
      );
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
      function hit(target, ref) {
        if (!q) return true;
        var text = ((target && target.name) || '') + ' ' + (ref.part || '') + ' ' + (ref.note || '');
        return text.toLowerCase().indexOf(q) !== -1;
      }
      refs.outCount.textContent = String(out.length);
      refs.inCount.textContent = String(inc.length);
      refs.outTitle.textContent = '（' + out.length + '）';
      refs.inTitle.textContent = '（' + inc.length + '）';

      var outRows = [];
      out.forEach(function (r) {
        if (!r) return;
        var target = findProject(s.list, r.targetId);
        if (!hit(target, r)) return;
        outRows.push(
          '<div class="proj-ref-row">' + rowMain(target, r, '已删除项目') +
            '<div class="proj-ref-row-acts">' +
              '<button class="np-mini" type="button" data-ref-act="edit" data-ref-id="' + esc(r.id) + '" title="编辑参考关系">编辑</button>' +
              '<button class="np-mini is-danger" type="button" data-ref-act="del" data-ref-id="' + esc(r.id) + '" title="删除参考关系">删除</button>' +
            '</div>' +
          '</div>'
        );
      });
      refs.outList.innerHTML = outRows.length
        ? outRows.join('')
        : '<div class="proj-ref-empty">' + (out.length ? '没有匹配的参考项目' : '还没有参考其他项目') + '</div>';

      var inRows = [];
      inc.forEach(function (it) {
        if (!it || !it.from) return;
        if (!hit(it.from, it.ref)) return;
        inRows.push('<div class="proj-ref-row is-in">' + rowMain(it.from, it.ref, '已删除项目') + '</div>');
      });
      refs.inList.innerHTML = inRows.length
        ? inRows.join('')
        : '<div class="proj-ref-empty">' + (inc.length ? '没有匹配的参考项目' : '暂无项目参考本项目') + '</div>';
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

    function openEditor(editingId) {
      var D = dialogs();
      var s = snapshot();
      if (!D || !s.project) return;
      if (!editingId && s.list.length < 2) {
        message('无法添加参考项目', '至少需要两个项目才能建立参考关系。');
        return;
      }
      var ref = null;
      if (editingId) {
        s.outgoing.forEach(function (r) {
          if (r && r.id === editingId) ref = r;
        });
        if (!ref) return;
      }
      D.openRefDialog({
        projects: s.list,
        sourceProjectId: s.project.id,
        editingId: editingId || '',
        initial: ref ? { targetId: ref.targetId, part: ref.part, note: ref.note } : null,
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
      var ref = null;
      s.outgoing.forEach(function (r) {
        if (r && r.id === refId) ref = r;
      });
      if (!ref) return;
      var target = findProject(s.list, ref.targetId);
      var name = target ? target.name || '未命名项目' : '已删除项目';
      O.ui
        .confirm({
          title: '删除参考关系',
          message: '确定删除对「' + name + '」的这条参考关系吗？Obsidian 里的链接会随下次同步更新。',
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

    function onDrawerClick(e) {
      var btn = e.target && e.target.closest ? e.target.closest('[data-ref-act]') : null;
      if (!btn || !drawer.contains(btn)) return;
      var act = btn.dataset.refAct;
      if (act === 'close') closeDrawer();
      else if (act === 'add') openEditor('');
      else if (act === 'edit') openEditor(btn.dataset.refId || '');
      else if (act === 'del') confirmDelete(btn.dataset.refId || '');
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
