/**
 * 项目管理 · 版块与标签卡片
 * ---------------------------------------------------------------
 * 只负责「画」和「转发交互」，不碰 storage、不碰 wbProject。
 * 版块顺序例外：交给 project/sections.js 读（它也负责拖拽写回），这里只管照单渲染。
 * 交互出口（由 module.js 提供）：
 *   onAddTag(sectionId)
 *   onOpenTag(tag, cardEl)        左键点击卡片
 *   onTagMenu(tag, cardEl)        右键菜单
 *   onInvalidTag(tag, cardEl)     路径失效卡片的点击
 *   onDropFiles(tag, files, cardEl)
 */
(function (root) {
  'use strict';
  var O = root.WBOverlay;
  var M = root.WBProjectModel;

  function el(tag, cls, text) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function create(api) {
    var rootEl = el('div', 'proj-board');
    var handlers = api || {};

    function call(name) {
      var fn = handlers[name];
      if (typeof fn !== 'function') return;
      var args = Array.prototype.slice.call(arguments, 1);
      fn.apply(null, args);
    }

    function buildCard(tag, isInvalid) {
      var card = el('article', 'proj-card' + (isInvalid ? ' is-invalid' : ''));
      card.dataset.tag = tag.id || '';
      card.title = tag.path || '';

      var top = el('div', 'proj-card-top');
      top.appendChild(el('span', 'proj-card-name', tag.name || '未命名标签'));
      if (isInvalid) top.appendChild(el('span', 'proj-card-badge', '路径失效'));
      card.appendChild(top);
      card.appendChild(el('div', 'proj-card-index', M.mdFileName(tag.index)));
      card.appendChild(el('div', 'proj-card-path', M.lastSegment(tag.path) || tag.path || '—'));
      if (isInvalid) card.appendChild(el('div', 'proj-card-path-full', tag.path || ''));

      O.pressClick(card, function () {
        if (isInvalid) call('onInvalidTag', tag, card);
        else call('onOpenTag', tag, card);
      });

      card.addEventListener('contextmenu', function (e) {
        e.preventDefault();
        e.stopPropagation();
        call('onTagMenu', tag, card);
      });

      card.addEventListener('dragover', function (e) {
        e.preventDefault();
        e.stopPropagation();
        if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
        card.classList.add('is-drop');
      });
      card.addEventListener('dragleave', function (e) {
        if (!card.contains(e.relatedTarget)) card.classList.remove('is-drop');
      });
      card.addEventListener('drop', function (e) {
        e.preventDefault();
        e.stopPropagation();
        card.classList.remove('is-drop');
        O.suppressNextClick(card, 500);
        var files = e.dataTransfer && e.dataTransfer.files;
        if (!files || !files.length) return;
        call('onDropFiles', tag, files, card);
      });

      return card;
    }

    /** @param {object|null} project @param {{hidden?:string[], invalid?:Object}} opts */
    function render(project, opts) {
      var options = opts || {};
      var hidden = Array.isArray(options.hidden) ? options.hidden : [];
      var invalid = options.invalid || {};

      rootEl.innerHTML = '';
      if (!project) return;

      var tags = project.tags || [];
      // 版块表与顺序都由 sections.js 读（它负责拖拽写回），取不到就回退 model 的
      // 内置声明顺序与内置三版块，解析口径只在 model 里定义一次
      var list =
        root.WBSections && typeof root.WBSections.sections === 'function'
          ? root.WBSections.sections()
          : M.listSections(null);
      var order =
        root.WBSections && typeof root.WBSections.order === 'function'
          ? root.WBSections.order()
          : M.normalizeSectionOrder(null, list);
      order.forEach(function (id) {
        var sec = M.sectionById(id, list);
        if (!sec || hidden.indexOf(sec.id) !== -1) return;

        var mine = tags.filter(function (t) {
          return (t.section || 'parts') === sec.id;
        });

        var section = el('section', 'proj-sec');
        section.dataset.section = sec.id;

        var head = el('header', 'proj-sec-head');
        head.appendChild(el('h2', 'proj-sec-title', sec.name));
        head.appendChild(el('span', 'proj-sec-count', mine.length ? mine.length + ' 个标签' : ''));
        section.appendChild(head);

        if (mine.length) {
          var cards = el('div', 'proj-cards');
          mine.forEach(function (tag) {
            cards.appendChild(buildCard(tag, !!invalid[tag.id]));
          });
          section.appendChild(cards);

          var addInline = el('button', 'proj-add is-inline', '+ 添加标签');
          addInline.type = 'button';
          O.pressClick(addInline, function () {
            call('onAddTag', sec.id);
          });
          section.appendChild(addInline);
        } else {
          var addEmpty = el('button', 'proj-add is-empty', '+ 添加标签');
          addEmpty.type = 'button';
          O.pressClick(addEmpty, function () {
            call('onAddTag', sec.id);
          });
          section.appendChild(addEmpty);
        }

        rootEl.appendChild(section);
      });

      if (root.WBSections && typeof root.WBSections.attach === 'function') root.WBSections.attach(rootEl);
    }

    function destroy() {
      rootEl.innerHTML = '';
      if (rootEl.parentNode) rootEl.parentNode.removeChild(rootEl);
    }

    return { el: rootEl, render: render, destroy: destroy };
  }

  root.WBProjectBoard = { create: create };
})(window);
