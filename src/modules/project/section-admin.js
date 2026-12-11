/**
 * 项目管理 · 版块的增删改
 * ---------------------------------------------------------------
 * 从右下角按钮区（project/dock.js）进来的三个入口，全部自包含：
 *   add()             添加版块（填名称 + 是否按日期分类存放文件，不建任何磁盘目录）
 *   remove()          移除版块（勾选 → 二次确认 → 连标签记录一起删，磁盘文件保留）
 *   rename(sectionId) 改名（设置面板每行的「改名」）
 *
 * 边界：
 *   - 版块是纯数据：只在 project.sections 里增删改，不碰 project-fs
 *   - 写只走 Workbench.storage.update()；写成功后靠 store:changed 重渲染
 *   - 项目缺 sections 字段时，一律以 model 的内置三版块为底再追加，写盘即完整列表
 *
 * 对外：window.WBSectionAdmin = { add, remove, rename }
 */
(function (root) {
  'use strict';
  var O = root.WBOverlay;
  var M = root.WBProjectModel;
  var D = root.WBProjectDialogs;

  function el(tag, cls, text) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function fieldRow(labelText, control, errorNode) {
    var box = el('div', 'sf-control');
    box.appendChild(control);
    if (errorNode) box.appendChild(errorNode);
    var wrap = el('div', 'sf-row');
    wrap.appendChild(el('label', 'sf-label', labelText));
    wrap.appendChild(box);
    return wrap;
  }

  function errNode() {
    var node = el('div', 'proj-field-err');
    node.hidden = true;
    return node;
  }

  function showErr(node, text) {
    node.textContent = text || '';
    node.hidden = !text;
  }

  function storage() {
    return root.Workbench && root.Workbench.storage;
  }

  function findActive(draft) {
    if (!draft || !Array.isArray(draft.projects)) return null;
    return (
      draft.projects.find(function (p) {
        return p.id === draft.activeProjectId;
      }) ||
      draft.projects[0] ||
      null
    );
  }

  function currentProject() {
    var st = storage();
    return st && typeof st.activeProject === 'function' ? st.activeProject() : null;
  }

  function namesOf(list) {
    return list.map(function (s) {
      return s.name;
    });
  }

  function tagsIn(project, sectionId) {
    var tags = Array.isArray(project.tags) ? project.tags : [];
    return tags.filter(function (t) {
      return (t && (t.section || 'parts')) === sectionId;
    });
  }

  /**
   * 版块结构变化后同步 `.work/项目索引.md`（project-index-sync.js）。
   * opts 只有改名的 dropNames：不传的话索引里会同时留下旧名与新名两个节点。
   */
  function syncIndex(opts) {
    var S = root.WBProjectIndexSync;
    if (S && typeof S.sync === 'function') S.sync(opts);
  }

  /** 统一写路径：当前项目没了就抛错（storage.update 只认抛错，不认返回值） */
  function updateProject(source, fn, opts) {
    var st = storage();
    if (!st || typeof st.update !== 'function') return Promise.resolve({ ok: false });
    return st
      .update(function (draft) {
        var p = findActive(draft);
        if (!p) throw new Error('当前项目不存在');
        fn(p);
      }, { source: source })
      .then(function (r) {
        // 写盘成功才写索引：台账没落地时先写索引会两处错位
        if (r && r.ok) syncIndex(opts);
        return r;
      });
  }

  function reportFailure(r, title) {
    if (r && r.ok) return;
    D.message({ title: title, text: (r && r.error) || '未知错误' });
  }

  function checkProject() {
    if (currentProject()) return true;
    D.message({ title: '请先新建项目' });
    return false;
  }

  // ---------------- 添加版块 ----------------

  /**
   * 索引里的同名版块节点（仅在它不属于当前项目时算「可恢复」：
   * 已属于当前项目的同名版块在表单校验阶段就被顶回来了）。
   */
  function indexNodeOf(res, name, currentNames) {
    if (currentNames.indexOf(name) !== -1) return null;
    if (!res || !res.ok || !Array.isArray(res.sections)) return null;
    for (var i = 0; i < res.sections.length; i++) {
      var s = res.sections[i];
      if (s && s.name === name) {
        return { name: s.name, dateFolder: !!s.dateFolder, tags: Array.isArray(s.tags) ? s.tags : [] };
      }
    }
    return null;
  }

  /**
   * 索引节点标签逐条体检：`index` 合法（与表单同一正则）、`path` / `name` 非空、
   * 不与现有标签撞同一个 `path + index`。返回 { list, skipped }。
   */
  function usableTags(nodeTags, existing) {
    var keys = {};
    (Array.isArray(existing) ? existing : []).forEach(function (t) {
      if (t) keys[M.pathKey(t.path) + '|' + String(t.index)] = true;
    });
    var list = [];
    var skipped = 0; // 被过滤的条数，用来在确认框里说实话
    (Array.isArray(nodeTags) ? nodeTags : []).forEach(function (t) {
      var name = t && typeof t.name === 'string' ? t.name.trim() : '';
      var index = t && typeof t.index === 'string' ? t.index.trim() : '';
      var tagPath = t && typeof t.path === 'string' ? t.path.trim() : '';
      var key = M.pathKey(tagPath) + '|' + index;
      if (!name || !tagPath || !index || !M.INDEX_NAME_RE.test(index) || keys[key]) {
        skipped++;
        return;
      }
      keys[key] = true; // 节点内自己重复的也只剩第一条
      list.push({ name: name, index: index, path: tagPath });
    });
    return { list: list, skipped: skipped };
  }

  /** 按索引节点重建版块与标签。不调 ensureIndex：路径可能已失效，别在那儿造文件 */
  function restoreSection(node) {
    var st = storage();
    var sid = st.uid('sec');
    var now = Date.now();
    return updateProject('project:section-restore', function (p) {
      if (!Array.isArray(p.tags)) p.tags = [];
      // 手改坏的索引会带进非法索引名 / 撞车条目：写盘前按当前台账再过滤一次
      var plan = usableTags(node.tags, p.tags);
      p.sections = M.listSections(p).concat([{ id: sid, name: node.name, dateFolder: !!node.dateFolder }]);
      var used = Object.create(null);
      plan.list.forEach(function (t) {
        p.tags.push({ id: st.uid('tag'), section: sid, name: t.name, index: t.index, path: t.path, createdAt: now });
        used[M.orphanKey({ path: t.path, index: t.index })] = true;
      });
      // 这些 md 又用上了：同目录同索引的台账项必须摘掉（口径同 module.js 的 dropOrphan），
      // 否则「清理失效索引」默认全选，一确认就把刚恢复、正在用的 md 送进回收站
      if (Array.isArray(p.orphanIndexes)) {
        p.orphanIndexes = p.orphanIndexes.filter(function (o) {
          return !o || !used[M.orphanKey(o)];
        });
      }
    });
  }

  function add() {
    if (!checkProject()) return;
    var list = M.listSections(currentProject());
    var names = namesOf(list);

    var body = el('div', 'sf-body');
    body.appendChild(el('p', 'sf-hint', '版块只影响项目管理里的分组，不会在项目目录里创建任何文件夹。'));

    var nameInput = el('input', 'fd-input');
    nameInput.type = 'text';
    nameInput.maxLength = M.SECTION_NAME_MAX;
    nameInput.placeholder = '例如：竞品资料';
    var err = errNode();
    body.appendChild(fieldRow('版块名称', nameInput, err));

    var check = el('label', 'sf-check');
    var box = el('input');
    box.type = 'checkbox';
    box.dataset.field = 'date-folder';
    box.checked = false; // 默认不勾：只有确实要按天归档的版块才勾
    check.appendChild(box);
    check.appendChild(el('span', null, '按日期分类存放文件'));
    body.appendChild(check);
    body.appendChild(
      el(
        'p',
        'sf-hint',
        '勾选后，拖进这个版块下标签的文件会落到「标签路径\\YYYYMMDD\\」；不勾则直接放在标签路径，与零件管理一致。'
      )
    );

    nameInput.addEventListener('input', function () {
      showErr(err, '');
    });

    function create(name, dateFolder) {
      var id = storage().uid('sec');
      updateProject('project:section-add', function (p) {
        p.sections = M.listSections(p).concat([{ id: id, name: name, dateFolder: dateFolder }]);
      }).then(function (r) {
        reportFailure(r, '版块保存失败');
      });
    }

    function restore(node) {
      var plan = usableTags(node.tags, currentProject().tags);
      D.confirm({
        title: '按项目索引恢复版块',
        message:
          '项目索引里已有「' + node.name + '」（' + node.tags.length + ' 个标签）。\n' +
          '恢复会按索引重建该版块与标签，路径失效的标签会标红。' +
          (plan.skipped ? '\n' + plan.skipped + ' 个条目格式不合法，已跳过。' : ''),
        confirmLabel: '恢复',
      }).then(function (ok) {
        if (!ok) return; // 取消就什么都不做：不回退成新建
        restoreSection(node).then(function (r) {
          reportFailure(r, '恢复版块失败');
        });
      });
    }

    function submit() {
      var input = M.validateSectionInput({ name: nameInput.value }, names);
      if (!input.ok) {
        showErr(err, input.errors.name);
        nameInput.focus();
        return;
      }
      dialog.close();
      var name = input.value.name;
      var dateFolder = !!box.checked;
      // 先读项目索引：移除过的版块在索引里留了节点，同名再建时应恢复它而不是新建空版块
      var S = root.WBProjectIndexSync;
      Promise.resolve(S && typeof S.read === 'function' ? S.read() : null).then(
        function (res) {
          var node = indexNodeOf(res, name, names);
          if (node) restore(node);
          else create(name, dateFolder);
        },
        function () {
          // 索引读不出来按新建处理，不要用错误提示打断用户
          create(name, dateFolder);
        }
      );
    }

    nameInput.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') submit();
    });

    var dialog = O.ui.openDialog({
      title: '添加版块',
      body: body,
      width: 480,
      footer: [
        { label: '取消', onClick: function () {} },
        { label: '添加版块', primary: true, onClick: submit },
      ],
    });

    var buttons = dialog.footer.querySelectorAll('button');
    if (buttons[0]) buttons[0].onclick = dialog.close;

    nameInput.focus();
  }

  // ---------------- 移除版块 ----------------

  function remove() {
    if (!checkProject()) return;
    var p = currentProject();
    var list = M.listSections(p);

    var body = el('div', 'sf-body');
    body.appendChild(
      el(
        'p',
        'sf-hint',
        '勾选要移除的版块。这些版块下的标签记录会一起删除，磁盘上的文件与索引 md 一律保留（索引会记进「清理失效索引」）。'
      )
    );

    var picks = el('div', 'proj-sec-picker');
    var boxes = [];
    list.forEach(function (sec) {
      var label = el('label', 'sf-check');
      var box = el('input');
      box.type = 'checkbox';
      box.dataset.section = sec.id;
      boxes.push(box);
      label.appendChild(box);
      label.appendChild(el('span', null, sec.name + '（' + tagsIn(p, sec.id).length + ' 个标签）'));
      picks.appendChild(label);
    });
    body.appendChild(picks);

    var err = errNode();
    body.appendChild(err);

    function submit() {
      var ids = boxes
        .filter(function (b) {
          return b.checked;
        })
        .map(function (b) {
          return b.dataset.section;
        });
      var allowed = M.canRemoveSections(list, ids);
      if (!allowed.ok) {
        showErr(err, allowed.reason);
        return;
      }
      var names = list
        .filter(function (s) {
          return ids.indexOf(s.id) !== -1;
        })
        .map(function (s) {
          return s.name;
        });
      var tagCount = 0;
      ids.forEach(function (id) {
        tagCount += tagsIn(p, id).length;
      });
      dialog.close();
      D.confirm({
        title: '确认移除版块',
        message:
          '将移除 ' +
          ids.length +
          ' 个版块：' +
          names.join('、') +
          '。\n' +
          (tagCount ? '它们下面的 ' + tagCount + ' 个标签会一起删除。' : '这些版块下没有标签。') +
          '\n磁盘文件和索引 md 都会保留，仅标签记录消失。此操作不可撤销。',
        confirmLabel: '确认移除',
        danger: true,
      }).then(function (ok) {
        if (ok) doRemove(ids);
      });
    }

    var dialog = O.ui.openDialog({
      title: '移除版块',
      body: body,
      width: 480,
      footer: [
        { label: '取消', onClick: function () {} },
        { label: '下一步：确认移除', primary: true, onClick: submit },
      ],
    });

    var buttons = dialog.footer.querySelectorAll('button');
    if (buttons[0]) buttons[0].onclick = dialog.close;
  }

  function doRemove(ids) {
    updateProject('project:section-remove', function (p) {
      var now = Date.now();
      if (!Array.isArray(p.tags)) p.tags = [];
      if (!Array.isArray(p.orphanIndexes)) p.orphanIndexes = [];

      var kept = [];
      p.tags.forEach(function (t) {
        var sid = t && (t.section || 'parts');
        if (ids.indexOf(sid) === -1) {
          kept.push(t);
          return;
        }
        // 与 deleteTag 同一套口径（model.orphanKey）：同一索引在台账里只留一条
        var record = { path: t.path, index: t.index, removedAt: now };
        var key = M.orphanKey(record);
        var same = p.orphanIndexes.find(function (o) {
          return o && M.orphanKey(o) === key;
        });
        if (same) same.removedAt = now;
        else p.orphanIndexes.push(record);
      });
      p.tags = kept;

      var remain = M.listSections(p).filter(function (s) {
        return ids.indexOf(s.id) === -1;
      });
      // 兜底：哪怕界面放行了，写盘前也不能把版块删空
      if (!remain.length) throw new Error('至少要保留一个版块');
      p.sections = remain;
      // 顺序 / 显隐里顺手摘掉已删 id，数据别留悬空引用
      ['sectionOrder', 'hiddenSections'].forEach(function (field) {
        if (Array.isArray(p[field]))
          p[field] = p[field].filter(function (id) {
            return ids.indexOf(id) === -1;
          });
      });
    }).then(function (r) {
      reportFailure(r, '移除版块失败');
    });
  }

  // ---------------- 改名 ----------------

  function rename(sectionId) {
    if (!checkProject()) return;
    var list = M.listSections(currentProject());
    var sec = M.sectionById(sectionId, list);
    if (!sec || sec.id !== sectionId) {
      D.message({ title: '版块不存在', text: '该版块可能已被移除，请刷新后再试。' });
      return;
    }
    var others = namesOf(
      list.filter(function (s) {
        return s.id !== sectionId;
      })
    );

    var body = el('div', 'sf-body');
    var nameInput = el('input', 'fd-input');
    nameInput.type = 'text';
    nameInput.maxLength = M.SECTION_NAME_MAX;
    nameInput.value = sec.name;
    var err = errNode();
    body.appendChild(fieldRow('版块名称', nameInput, err));
    body.appendChild(el('p', 'sf-hint', '改名只影响显示，标签归属与磁盘目录都不变。'));

    nameInput.addEventListener('input', function () {
      showErr(err, '');
    });

    function submit() {
      var input = M.validateSectionInput({ name: nameInput.value }, others);
      if (!input.ok) {
        showErr(err, input.errors.name);
        nameInput.focus();
        return;
      }
      dialog.close();
      updateProject(
        'project:section-rename',
        function (p) {
          p.sections = M.listSections(p).map(function (s) {
            return s.id === sectionId ? { id: s.id, name: input.value.name, dateFolder: !!s.dateFolder } : s;
          });
        },
        // 旧名节点必须一起清掉，否则索引里会并排留下新旧两个同名来源的节点
        { dropNames: [sec.name] }
      ).then(function (r) {
        reportFailure(r, '改名失败');
      });
    }

    nameInput.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') submit();
    });

    var dialog = O.ui.openDialog({
      title: '版块改名',
      body: body,
      width: 460,
      footer: [
        { label: '取消', onClick: function () {} },
        { label: '保存', primary: true, onClick: submit },
      ],
    });

    var buttons = dialog.footer.querySelectorAll('button');
    if (buttons[0]) buttons[0].onclick = dialog.close;

    nameInput.focus();
    nameInput.select();
  }

  root.WBSectionAdmin = { add: add, remove: remove, rename: rename };
})(window);
