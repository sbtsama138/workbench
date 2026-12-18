/**
 * 首页 · 左侧项目导航栏（视图 + 交互）
 * ---------------------------------------------------------------
 * 放在甘特图左侧：主机厂分组（无图标）、搜索、全部/进行中/已完成/已归档 筛选、项目卡片；
 * 点击项目切换当前项目（由 opts.onSwitch 落盘），当前项目高亮、所在组默认展开。
 * 主机厂管理：标题右侧「+」弹窗添加（必填/≤20/非未分组/不区分大小写查重）；
 *   有名分组右侧悬停出现移除按钮（未分组不可删；组内有项目时禁止移除并提示先改项目主机厂）。
 * 不含「新建项目」入口。DOM 由 home/module.js 传入的 host 承载；
 * host 在甘特重渲染时保持不变，所以搜索输入焦点与滚动位置不丢。
 * 对外：window.WBHomeProjectNav = { create(opts) }，opts: onSwitch, onAddCustomer, onRemoveCustomer
 */
(function (root) {
  'use strict';
  var M = root.WBHomeProjectNavModel;
  var O = root.WBOverlay;

  function esc(v) {
    return String(v === undefined || v === null ? '' : v).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function chevron(open) {
    return '<img class="pn-group-chev' + (open ? ' is-open' : '') + '" src="../assets/icons/chevron-down.png" alt="" draggable="false">';
  }
  function el(tag, cls, text) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function create(opts) {
    var options = opts || {};
    var host = null;
    var refs = null;
    var state = { groups: [], counts: { all: 0, doing: 0, done: 0, archived: 0 }, customerCount: 0, totalProjects: 0 };
    var query = '';
    var filter = 'all';
    var expanded = {};
    var lastActiveId = null;

    function activeGroupName() {
      var list = state.groups || [];
      for (var i = 0; i < list.length; i++) {
        for (var j = 0; j < list[i].projects.length; j++) {
          if (list[i].projects[j].id === state.activeId) return list[i].name;
        }
      }
      return '';
    }
    function isOpen(name, count) {
      if (query || filter !== 'all') return true;
      if (Object.prototype.hasOwnProperty.call(expanded, name)) return !!expanded[name];
      return name === activeGroupName() || count === 0;
    }
    function fullGroup(name) {
      var list = state.groups || [];
      for (var i = 0; i < list.length; i++) {
        if (list[i].name === name) return list[i];
      }
      return null;
    }
    function cardHtml(p) {
      var meta = [];
      if (p.stageName) meta.push('<b>' + esc(p.stageName) + '</b>');
      if (p.remainText) meta.push('<span class="' + (p.over ? 'pn-card-over' : '') + '">' + esc(p.remainText) + '</span>');
      var meta2 = '交付物 ' + p.doneCount + '/' + p.itemCount;
      return (
        '<button class="pn-card' + (p.id === state.activeId ? ' is-active' : '') + '" type="button" data-pnav="project" data-id="' + esc(p.id) + '" title="' + esc(p.name) + '">' +
          '<span class="pn-card-top"><span class="pn-card-name">' + esc(p.name) + '</span>' +
            '<span class="pn-badge is-' + esc(p.status) + '">' + esc(p.statusLabel) + '</span></span>' +
          '<span class="pn-card-meta">' + (meta.join(' · ') || '—') + '</span>' +
          '<span class="pn-card-meta">' + esc(meta2) + '</span>' +
        '</button>'
      );
    }
    function renderList() {
      if (!refs) return;
      var prevTop = refs.list.scrollTop;
      var groups = M.filterGroups(state, query, filter);
      var out = [];
      if (!groups.length) {
        out.push('<div class="pn-empty">' + (query || filter !== 'all' ? '没有匹配的项目' : '暂无项目') + '</div>');
      }
      groups.forEach(function (g) {
        var open = isOpen(g.name, g.count);
        out.push('<div class="pn-branch" data-group-name="' + esc(g.name) + '">');
        out.push('<div class="pn-branch-head">');
        out.push(
          '<button class="pn-group" type="button" data-pnav="group" data-name="' + esc(g.name) + '" title="' + (open ? '折叠' : '展开') + '">' +
            chevron(open) + '<span class="pn-group-name">' + esc(g.name) + '</span>' +
            '<span class="pn-group-count">' + g.count + '</span></button>'
        );
        if (g.name !== M.UNGROUPED) {
          out.push(
            '<button class="pn-remove" type="button" data-pnav="customer-remove" data-name="' + esc(g.name) + '" title="移除主机厂" aria-label="移除主机厂 ' + esc(g.name) + '">' +
              '<img class="pn-remove-ico" src="../assets/icons/trash.png" alt="" draggable="false"></button>'
          );
        }
        out.push('</div>');
        if (open) {
          out.push('<div class="pn-items">');
          if (!g.projects.length) out.push('<div class="pn-empty">暂无项目</div>');
          g.projects.forEach(function (p) {
            out.push(cardHtml(p));
          });
          out.push('</div>');
        }
        out.push('</div>');
      });
      refs.list.innerHTML = out.join('');
      refs.list.scrollTop = prevTop;
    }
    function renderFilters() {
      if (!refs) return;
      var defs = [
        ['all', '全部', state.counts.all],
        ['doing', '进行中', state.counts.doing],
        ['done', '已完成', state.counts.done],
        ['archived', '已归档', state.counts.archived],
      ];
      refs.filters.innerHTML = defs
        .map(function (d) {
          return (
            '<button class="pn-chip' + (filter === d[0] ? ' is-active' : '') + '" type="button" data-pnav="filter" data-val="' + d[0] + '">' +
              esc(d[1]) + '<span class="pn-chip-count">' + d[2] + '</span></button>'
          );
        })
        .join('');
    }
    function renderAll() {
      if (!refs) return;
      refs.count.textContent = state.customerCount + ' 家';
      renderFilters();
      renderList();
    }

    /** 添加主机厂弹窗：校验失败留在弹窗并显示错误，保存成功关闭（新组由 store:changed 刷新，空组默认展开显示暂无项目） */
    function openAddCustomer() {
      if (!O || !O.ui || typeof O.ui.openDialog !== 'function') return;
      var body = el('div', 'lc-form');
      var field = el('div', 'lc-field');
      field.appendChild(el('span', 'lc-field-label', '主机厂名称'));
      var input = el('input', 'lc-input pn-customer-input');
      input.type = 'text';
      input.maxLength = M.CUSTOMER_MAX;
      input.placeholder = '例如：北汽';
      input.spellcheck = false;
      field.appendChild(input);
      body.appendChild(field);
      var err = el('div', 'lc-form-err');
      err.hidden = true;
      body.appendChild(err);
      var busy = false;
      var dlg = null;
      function fail(msg) {
        err.textContent = msg;
        err.hidden = false;
        input.focus();
      }
      function submit() {
        if (busy) return;
        var name = input.value.trim();
        if (!name) {
          fail('请输入主机厂名称');
          return;
        }
        busy = true;
        var out = typeof options.onAddCustomer === 'function' ? options.onAddCustomer(name) : null;
        if (out && typeof out.then === 'function') {
          out.then(
            function (res) {
              busy = false;
              if (!res || res.ok === false) {
                fail((res && res.error) || '添加失败');
                return;
              }
              dlg.close();
            },
            function () {
              busy = false;
              fail('添加失败，请稍后重试');
            }
          );
        } else {
          busy = false;
          if (!out || out.ok === false) {
            fail((out && out.error) || '添加失败');
            return;
          }
          dlg.close();
        }
      }
      dlg = O.ui.openDialog({
        title: '添加主机厂',
        width: 400,
        body: body,
        footer: [
          { label: '取消', onClick: function () { dlg.close(); } },
          { label: '添加', primary: true, onClick: submit },
        ],
      });
      input.addEventListener('keydown', function (e) {
        if (e.key === 'Enter') {
          e.preventDefault();
          submit();
        }
      });
      input.focus();
    }

    /** 移除主机厂：有项目时禁止并提示；空组直接移除 */
    function removeCustomer(name) {
      var g = fullGroup(name);
      if (!g) return;
      if (g.count > 0) {
        if (!O || !O.ui || typeof O.ui.openDialog !== 'function') return;
        var body = el('div', 'lc-form');
        body.appendChild(
          el('p', 'lc-form-hint', '主机厂「' + name + '」下还有 ' + g.count + ' 个项目，不能移除。请先到「项目管理」顶部下拉的「项目信息…」把相关项目的主机厂改为其他名称，再回来移除。')
        );
        var dlg = null;
        dlg = O.ui.openDialog({
          title: '无法移除主机厂',
          width: 420,
          body: body,
          footer: [{ label: '知道了', primary: true, onClick: function () { dlg.close(); } }],
        });
        return;
      }
      if (typeof options.onRemoveCustomer === 'function') options.onRemoveCustomer(name);
    }

    function onClick(e) {
      var btn = e.target && e.target.closest ? e.target.closest('[data-pnav]') : null;
      if (!btn || !host || !host.contains(btn)) return;
      var act = btn.dataset.pnav;
      if (act === 'filter') {
        filter = btn.dataset.val || 'all';
        renderFilters();
        renderList();
      } else if (act === 'group') {
        var name = btn.dataset.name || '';
        if (query || filter !== 'all') return;
        var fg = fullGroup(name);
        expanded[name] = !isOpen(name, fg ? fg.count : 0);
        renderList();
      } else if (act === 'project') {
        var id = btn.dataset.id || '';
        if (!id || id === state.activeId) return;
        var g = btn.closest('.pn-branch');
        var gname = g && g.querySelector('.pn-group') ? g.querySelector('.pn-group').dataset.name : '';
        if (gname) expanded[gname] = true;
        if (typeof options.onSwitch === 'function') options.onSwitch(id);
      } else if (act === 'customer-add') {
        openAddCustomer();
      } else if (act === 'customer-remove') {
        removeCustomer(btn.dataset.name || '');
      }
    }
    function build() {
      host.innerHTML = '';
      host.className = 'lc-nav';
      host.innerHTML =
        '<div class="pn-head"><span class="pn-title">主机厂</span><span class="pn-count"></span>' +
          '<button class="pn-add" type="button" data-pnav="customer-add" title="添加主机厂" aria-label="添加主机厂">' +
            '<img class="pn-add-ico" src="../assets/icons/plus.png" alt="" draggable="false"></button></div>' +
        '<input class="pn-search" type="search" placeholder="搜索主机厂 / 项目" spellcheck="false" aria-label="搜索主机厂或项目">' +
        '<div class="pn-filters" role="group" aria-label="项目状态筛选"></div>' +
        '<div class="pn-list"></div>';
      refs = {
        count: host.querySelector('.pn-count'),
        search: host.querySelector('.pn-search'),
        filters: host.querySelector('.pn-filters'),
        list: host.querySelector('.pn-list'),
      };
      refs.search.value = query;
      refs.search.addEventListener('input', function () {
        query = refs.search.value.trim();
        renderList();
      });
      host.addEventListener('click', onClick);
    }

    /** 挂到新的宿主节点（宿主未变时不重建，保留输入焦点与滚动） */
    function mount(node) {
      if (!node || node === host) return;
      host = node;
      refs = null;
      build();
      if (state.totalProjects !== undefined) renderAll();
    }
    function update(nextState) {
      state = nextState || state;
      var gname = activeGroupName();
      if (state.activeId !== lastActiveId) {
        lastActiveId = state.activeId || '';
        if (gname) expanded[gname] = true;
      }
      renderAll();
    }
    function destroy() {
      if (host) host.removeEventListener('click', onClick);
      host = null;
      refs = null;
    }

    return { mount: mount, update: update, destroy: destroy };
  }

  root.WBHomeProjectNav = { create: create };
})(window);
