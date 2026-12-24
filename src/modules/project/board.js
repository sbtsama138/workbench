/**
 * 项目管理 · 版块与标签卡片
 * ---------------------------------------------------------------
 * 只负责「画」和「转发交互」，不碰 storage、不碰 wbProject。
 * 版块顺序例外：交给 project/sections.js 读（它也负责拖拽写回），这里只管照单渲染。
 * 交互出口（由 module.js 提供）：
 *   onAddTag(sectionId)
 *   onAddSection()                0 版块空态里的「添加版块」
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

    /** 0 版块（或全部隐藏）时的空态：复用页面级 .proj-empty / .proj-empty-card 样式 */
    function buildEmpty(hasSections) {
      var wrap = el('div', 'proj-empty');
      var card = el('div', 'proj-empty-card');
      if (hasSections) {
        card.appendChild(el('h2', null, '没有可见的版块'));
        card.appendChild(el('p', null, '所有版块都已隐藏，可在右下角「设置」里重新显示。'));
      } else {
        card.appendChild(el('h2', null, '还没有版块'));
        card.appendChild(el('p', null, '添加版块后，就可以在版块下建标签、归档项目资料。'));
        var btn = el('button', 'btn btn-primary', '添加版块');
        btn.type = 'button';
        O.pressClick(btn, function () {
          call('onAddSection');
        });
        card.appendChild(btn);
      }
      wrap.appendChild(card);
      return wrap;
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
      // 项目版块表与项目级顺序；0 版块时列表为空，下面走空态
      var list =
        root.WBSections && typeof root.WBSections.sections === 'function'
          ? root.WBSections.sections()
          : M.listSections(project);
      var order =
        root.WBSections && typeof root.WBSections.order === 'function'
          ? root.WBSections.order()
          : M.sectionOrderOf(project);
      var shown = 0;
      order.forEach(function (id) {
        var sec = M.sectionById(id, list);
        if (!sec || hidden.indexOf(sec.id) !== -1) return;
        shown++;

        var mine = tags.filter(function (t) {
          return t && t.section === sec.id;
        });

        var section = el('section', 'proj-sec');
        section.dataset.section = sec.id;

        var head = el('header', 'proj-sec-head');
        head.appendChild(el('h2', 'proj-sec-title', sec.name));
        head.appendChild(el('span', 'proj-sec-count', mine.length ? mine.length + ' 个标签' : ''));
        var secTools = el('span', 'proj-sec-tools');
        var editBtn = el('button', 'proj-sec-edit', '编辑');
        editBtn.type = 'button';
        editBtn.title = '编辑版块（版块下已有实际文件时只允许改名）';
        O.pressClick(editBtn, function () {
          call('onEditSection', sec.id);
        });
        secTools.appendChild(editBtn);
        var subAdd = el('button', 'proj-sub-add', '+ 子版块');
        subAdd.type = 'button';
        subAdd.title = '在此版块内添加子版块（不建文件夹，会写入项目索引以便重建）';
        O.pressClick(subAdd, function () {
          call('onAddSubsection', sec.id);
        });
        secTools.appendChild(subAdd);
        head.appendChild(secTools);
        section.appendChild(head);

        var SM = root.WBProjectSubsections;
        var subs = SM ? SM.ofSection(project, sec.id) : [];

        function appendAddTag(parent, subId) {
          var btn = el('button', 'proj-add is-inline', '+ 添加标签');
          btn.type = 'button';
          O.pressClick(btn, function () {
            call('onAddTag', sec.id, subId || '');
          });
          parent.appendChild(btn);
        }

        if (!subs.length) {
          if (mine.length) {
            var cards = el('div', 'proj-cards');
            mine.forEach(function (tag) {
              cards.appendChild(buildCard(tag, !!invalid[tag.id]));
            });
            section.appendChild(cards);
            appendAddTag(section, '');
          } else {
            var addEmpty = el('button', 'proj-add is-empty', '+ 添加标签');
            addEmpty.type = 'button';
            O.pressClick(addEmpty, function () {
              call('onAddTag', sec.id, '');
            });
            section.appendChild(addEmpty);
          }
        } else {
          var subIds = {};
          subs.forEach(function (sub) { subIds[sub.id] = sub; });
          var mainTags = [];
          var buckets = {};
          subs.forEach(function (sub) { buckets[sub.id] = []; });
          mine.forEach(function (tag) {
            var sid = SM.subOfTag(project, tag);
            if (sid && subIds[sid]) buckets[sid].push(tag);
            else mainTags.push(tag);
          });
          if (mainTags.length) {
            var mainCards = el('div', 'proj-cards proj-cards-main');
            mainTags.forEach(function (tag) {
              mainCards.appendChild(buildCard(tag, !!invalid[tag.id]));
            });
            section.appendChild(mainCards);
          }
          var subsWrap = el('div', 'proj-subs');
          subs.forEach(function (sub) {
            var box = el('div', 'proj-sub');
            box.dataset.subsection = sub.id;
            var n = buckets[sub.id].length;
            // 列宽随标签数量变化：少则窄、多则宽（最多按 4 张卡片宽，再多在列内折行），总宽不够自动换到第二行
            var cols = Math.max(1, Math.min(n || 1, 4));
            box.style.width = Math.max(280, cols * 212 + (cols - 1) * 12 + 26) + 'px';
            var sh = el('header', 'proj-sub-head');
            sh.appendChild(el('h3', 'proj-sub-title', sub.name));
            sh.appendChild(el('span', 'proj-sub-count', n ? n + ' 个标签' : '暂无标签'));
            var tools = el('span', 'proj-sub-tools');
            function tool(label, title, fn) {
              var b = el('button', 'proj-sub-tool', label);
              b.type = 'button';
              b.title = title;
              O.pressClick(b, fn);
              return b;
            }
            tools.appendChild(tool('+ 标签', '在此子版块下添加标签', function () {
              call('onAddTag', sec.id, sub.id);
            }));
            tools.appendChild(tool('改名', '重命名子版块', function () {
              call('onEditSubsection', sub.id);
            }));
            tools.appendChild(tool('删除', '删除子版块（标签回到主版块）', function () {
              call('onDeleteSubsection', sub.id);
            }));
            sh.appendChild(tools);
            box.appendChild(sh);
            if (buckets[sub.id].length) {
              var scards = el('div', 'proj-cards');
              buckets[sub.id].forEach(function (tag) {
                scards.appendChild(buildCard(tag, !!invalid[tag.id]));
              });
              box.appendChild(scards);
            }
            subsWrap.appendChild(box);
          });
          section.appendChild(subsWrap);
          appendAddTag(section, '');
        }

        rootEl.appendChild(section);
      });

      if (!shown) rootEl.appendChild(buildEmpty(list.length > 0));
      if (shown && root.WBSections && typeof root.WBSections.attach === 'function') root.WBSections.attach(rootEl);
    }

    function destroy() {
      rootEl.innerHTML = '';
      if (rootEl.parentNode) rootEl.parentNode.removeChild(rootEl);
    }

    return { el: rootEl, render: render, destroy: destroy };
  }

  root.WBProjectBoard = { create: create };
})(window);
