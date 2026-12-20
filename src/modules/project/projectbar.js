/**
 * 项目管理 · 顶部项目标签
 * ---------------------------------------------------------------
 * 固定在视口：挂 document.body（.module-host 的入场动画带 transform，
 * 放容器里 position:fixed 会错位）。模块卸载时必须 destroy() 摘掉。
 *
 * 点击弹下拉：项目列表（当前项打勾）+「＋ 新建项目…」。
 * 项目未绑定目录时旁边出现「未设置目录」标记，点击直接进选目录流程。
 */
(function (root) {
  'use strict';
  var O = root.WBOverlay;

  function el(tag, cls, text) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function create(opts) {
    var options = opts || {};
    var wrap = el('div', 'proj-bar');

    var btn = el('button', 'proj-bar-btn');
    btn.type = 'button';
    var iconBox = el('span', 'proj-bar-icon');
    var iconImg = el('img', 'proj-bar-icon-img');
    iconImg.src = '../assets/icons/dashboard.png';
    iconImg.alt = '';
    iconImg.draggable = false;
    iconBox.appendChild(iconImg);
    var nameEl = el('span', 'proj-bar-name', '未选择项目');
    var caret = el('span', 'proj-bar-caret');
    var caretImg = el('img', 'proj-bar-caret-img');
    caretImg.src = '../assets/icons/chevron-down.png';
    caretImg.alt = '';
    caretImg.draggable = false;
    caret.appendChild(caretImg);
    btn.appendChild(iconBox);
    btn.appendChild(nameEl);
    btn.appendChild(caret);

    var warn = el('button', 'proj-bar-warn', '未设置目录');
    warn.type = 'button';
    warn.hidden = true;
    warn.title = '该项目还没有绑定资料目录，点击选择';

    wrap.appendChild(btn);
    wrap.appendChild(warn);

    var menuHandle = null;

    function closeMenu() {
      if (menuHandle) {
        menuHandle.close();
        menuHandle = null;
      }
    }

    function openMenu() {
      var projects = typeof options.getProjects === 'function' ? options.getProjects() : [];
      var activeId = typeof options.getActiveId === 'function' ? options.getActiveId() : '';

      var items = projects.map(function (p) {
        var current = p.id === activeId;
        return {
          label: (current ? '✓ ' : '　') + (p.name || '未命名项目'),
          onClick: function () {
            if (current) return;
            if (typeof options.onSwitchProject === 'function') options.onSwitchProject(p.id);
          },
        };
      });
      items.push({
        label: '＋ 新建项目…',
        onClick: function () {
          if (typeof options.onNewProject === 'function') options.onNewProject();
        },
      });
      // 项目信息 / 删除入口只对「有当前项目」时出现：没有项目就没什么可改可删的
      if (activeId) {
        items.push({
          label: '项目信息…',
          onClick: function () {
            if (root.WBProjectInfo && typeof root.WBProjectInfo.open === 'function') root.WBProjectInfo.open();
          },
        });
        items.push({
          label: '参考项目…',
          onClick: function () {
            if (root.WBKnowledgeDialogs && typeof root.WBKnowledgeDialogs.openRefsForProject === 'function') {
              root.WBKnowledgeDialogs.openRefsForProject(activeId);
            }
          },
        });
        items.push({
          label: '删除当前项目…',
          danger: true,
          onClick: function () {
            var remove = options.onDeleteProject || (root.WBProjectRemove && root.WBProjectRemove.run);
            if (typeof remove === 'function') remove();
          },
        });
      }

      menuHandle = O.ui.dropdown(btn, items);
    }

    O.pressClick(btn, openMenu);
    O.pressClick(warn, function () {
      if (typeof options.onFixRoot === 'function') options.onFixRoot();
    });

    document.body.appendChild(wrap);

    // 标题条水平中心对齐下方项目内容区真实中心（含侧栏、居中限宽与滚动条变化）
    var viewEl = null;
    var resizeObs = null;
    function centerBar() {
      if (!wrap.parentNode) return;
      var target = document.querySelector('.mod-project') || document.querySelector('#view');
      if (!target) return;
      var r = target.getBoundingClientRect();
      if (!(r.width > 0)) return;
      wrap.style.left = r.left + r.width / 2 + 'px';
    }
    function onViewResize() {
      centerBar();
    }
    function bindCenterWatch() {
      window.addEventListener('resize', onViewResize);
      viewEl = document.querySelector('#view');
      if (viewEl && typeof ResizeObserver === 'function') {
        resizeObs = new ResizeObserver(centerBar);
        resizeObs.observe(viewEl);
        var mod = viewEl.querySelector('.mod-project');
        if (mod) resizeObs.observe(mod);
      }
    }
    bindCenterWatch();
    centerBar();

    /** @param {{project:object|null}} state */
    function render(state) {
      var project = (state && state.project) || null;
      nameEl.textContent = project ? project.name || '未命名项目' : '未选择项目';
      // 名字放大后更容易被 max-width 截断，悬停要看得到全名
      nameEl.title = project ? project.name || '未命名项目' : '尚未选择项目';
      var unbound = !!(project && !project.rootPath);
      warn.hidden = !unbound;
      if (project && project.rootPath) btn.title = project.rootPath;
      else btn.title = '点击切换项目或新建项目';
      centerBar();
      if (typeof requestAnimationFrame === 'function') requestAnimationFrame(centerBar);
    }

    function destroy() {
      closeMenu();
      window.removeEventListener('resize', onViewResize);
      if (resizeObs) {
        resizeObs.disconnect();
        resizeObs = null;
      }
      if (wrap.parentNode) wrap.parentNode.removeChild(wrap);
    }

    return { el: wrap, render: render, destroy: destroy, closeMenu: closeMenu };
  }

  root.WBProjectBar = { create: create };
})(window);
