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
 *   - 项目允许 0 版块：项目缺 sections 字段时以空表为底，不移除任何内置版块
 *
 * 对外：window.WBSectionAdmin = { add, remove, rename }
 */
(function (root) {
  'use strict';
  var O = root.WBOverlay;
  var M = root.WBProjectModel;
  var D = root.WBProjectDialogs;
  // 索引导入的清洗与同名检测在 project/index-import.js：导入新项目与这里恢复旧版块同一套口径
  var II = root.WBProjectIndexImport;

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
      return (t && t.section) === sectionId;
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
   * 按索引节点重建版块与标签。不调 ensureIndex：路径可能已失效，别在那儿造文件
   */
  function restoreSection(node) {
    var st = storage();
    var sid = st.uid('sec');
    var now = Date.now();
    // 索引 md 允许更长的旧名（历史上没有 10 字限制）：写进台账前先截到上限
    var name = II.cleanSectionName(node.name);
    return updateProject('project:section-restore', function (p) {
      if (!Array.isArray(p.tags)) p.tags = [];
      var list = M.listSections(p);
      // 截断后可能撞上已有版块名：绝不能建出两个同名版块（索引里也会出现两条同名来源）
      var clash = list.some(function (s) {
        return II.cleanSectionName(s.name) === name;
      });
      if (!name || clash) throw new Error('「' + name + '」已存在同名版块，请返回上一步换个名字');
      // 手改坏的索引会带进非法索引名 / 撞车条目：写盘前按当前台账再过滤一次
      var plan = II.usableTags(node.tags, p.tags);
      p.sections = list.concat([{ id: sid, name: name, dateFolder: !!node.dateFolder }]);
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

  /**
   * 添加版块。initial 只由「返回上一步」用：保留已填名称与「按日期分类」勾选，
   * 让用户改个名字就能继续，不用从头再填一遍。
   */
  function add(initial) {
    if (!checkProject()) return;
    var keep = initial || {};
    var list = M.listSections(currentProject());
    var names = namesOf(list);

    var body = el('div', 'sf-body');
    body.appendChild(el('p', 'sf-hint', '版块只影响项目管理里的分组，不会在项目目录里创建任何文件夹。'));

    var nameInput = el('input', 'fd-input');
    nameInput.type = 'text';
    nameInput.maxLength = M.SECTION_NAME_MAX;
    nameInput.placeholder = '例如：竞品资料';
    nameInput.value = keep.name || '';
    var err = errNode();
    body.appendChild(fieldRow('版块名称', nameInput, err));

    var check = el('label', 'sf-check');
    var box = el('input');
    box.type = 'checkbox';
    box.dataset.field = 'date-folder';
    box.checked = !!keep.dateFolder; // 默认不勾：只有确实要按天归档的版块才勾
    check.appendChild(box);
    check.appendChild(el('span', null, '按日期分类存放文件'));
    body.appendChild(check);
    body.appendChild(
      el(
        'p',
        'sf-hint',
        '勾选后，拖进这个版块下标签的文件会落到「标签路径\\YYYYMMDD\\」；不勾则直接放在标签路径。'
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

    /**
     * 索引里已有同名版块（通常是移除过的版块留档）→ 警告框。
     * 只有两个出口：按索引里的旧数据重建，或回到上一步改名字；不提供「当新建空版块」，
     * 否则同名节点会一直在索引里躺着，下次再建还弹。
     */
    function warn(node, chosen) {
      var plan = II.usableTags(node.tags, currentProject().tags);
      var renamed =
        node.rawName && node.rawName !== node.name
          ? '\n索引里的旧名是「' + node.rawName + '」，超过 ' + M.SECTION_NAME_MAX + ' 字，将按「' + node.name + '」创建。'
          : '';
      D.confirm({
        title: '检测到曾经删除的同名版块',
        message:
          '项目索引里已有同名版块「' + node.name + '」（' + node.tags.length + ' 个标签）。' +
          renamed +
          '\n使用旧数据创建会按索引重建该版块与标签，路径失效的标签会标红。' +
          (plan.skipped ? '\n' + plan.skipped + ' 个条目格式不合法，将跳过。' : ''),
        confirmLabel: '使用旧数据创建',
        cancelLabel: '返回上一步',
      }).then(function (ok) {
        if (!ok) {
          add(chosen); // 返回上一步：重开表单并保留刚填的内容
          return;
        }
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
      var chosen = { name: input.value.name, dateFolder: !!box.checked };
      // 先读项目索引：移除过的版块在索引里留了节点，同名再建时先警告，不能悄悄当新空版块建
      var S = root.WBProjectIndexSync;
      Promise.resolve(S && typeof S.read === 'function' ? S.read() : null).then(
        function (res) {
          var node = II.findIndexNode(res, chosen.name, names);
          if (node) warn(node, chosen);
          else create(chosen.name, chosen.dateFolder);
        },
        function () {
          // 索引读不出来按新建处理，不要用错误提示打断用户
          create(chosen.name, chosen.dateFolder);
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
    if (keep.name) nameInput.select();
  }

  // ---------------- 移除版块 ----------------

  function remove() {
    if (!checkProject()) return;
    var p = currentProject();
    var list = M.listSections(p);
    if (!list.length) {
      D.message({ title: '移除版块', text: '当前项目还没有版块。' });
      return;
    }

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
        var sid = t && t.section;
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

      // 允许删到 0 版块：项目不再强制保留版块
      p.sections = M.listSections(p).filter(function (s) {
        return ids.indexOf(s.id) === -1;
      });
      if (Array.isArray(p.subsections)) p.subsections = p.subsections.filter(function (s) { return s && ids.indexOf(s.section) === -1; });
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
      // 名字没改就直接退出：老数据里可能有超过上限的旧名，不该因为「打开又保存」被挡
      if (nameInput.value.trim() === sec.name) {
        dialog.close();
        return;
      }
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
