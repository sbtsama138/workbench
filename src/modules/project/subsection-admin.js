/**
 * 项目管理 · 子版块增删改（纯展示分组：不建目录，但会随项目索引同步）
 * ---------------------------------------------------------------
 * add(sectionId) / rename(subId) / remove(subId) / assign(tagId, subId | '')
 * 写盘只走 storage.update()；成功后同步项目索引，store:changed 让版块页重绘。
 * 删除子版块只删分组：组内标签清掉 subsection 回到主版块，标签、索引、磁盘文件都不动。
 * 对外：window.WBProjectSubsectionAdmin = { add, rename, remove, assign }
 */
(function (root) {
  'use strict';
  var O = root.WBOverlay;
  var SM = root.WBProjectSubsections;

  function el(tag, cls, text) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    return node;
  }
  function findActive(draft) {
    if (!draft || !Array.isArray(draft.projects)) return null;
    return (
      draft.projects.find(function (p) { return p.id === draft.activeProjectId; }) ||
      draft.projects[0] ||
      null
    );
  }
  function activeRaw() {
    var st = root.Workbench && root.Workbench.storage;
    if (!st) return null;
    return st.activeProject && st.activeProject();
  }
  function update(source, fn) {
    var st = root.Workbench && root.Workbench.storage;
    if (!st || typeof st.update !== 'function') return Promise.resolve({ ok: false });
    return st.update(function (draft) {
      var p = findActive(draft);
      if (!p) throw new Error('当前项目不存在');
      if (!Array.isArray(p.subsections)) p.subsections = [];
      fn(p);
    }, { source: source }).then(function (r) {
      if (r && !r.ok) {
        O.ui.message({ title: '保存失败', text: (r && r.error) || '未知错误' });
      } else if (r && r.ok && root.WBProjectIndexSync) {
        root.WBProjectIndexSync.sync();
      }
      return r;
    });
  }

  /** 新增 / 改名共用弹窗 */
  function openNameDialog(opts) {
    var o = opts || {};
    var project = activeRaw();
    if (!project) {
      O.ui.message({ title: '请先新建项目' });
      return;
    }
    var input = el('input', 'lc-input');
    input.type = 'text';
    input.maxLength = SM.NAME_MAX;
    input.value = o.initial || '';
    input.placeholder = '例如：前保 / 车门';
    input.style.userSelect = 'text';
    var err = el('div', 'lc-form-err');
    err.hidden = true;
    var body = el('div', 'lc-form');
    body.appendChild(el('p', 'lc-form-hint', o.hint || '子版块只用于版块内归类展示，不新建文件夹，但会写入项目索引以便重建。'));
    body.appendChild(input);
    body.appendChild(err);

    function submit() {
      var cur = activeRaw() || project;
      var check = SM.validateName(input.value, cur, o.section, o.exceptId);
      if (!check.ok) {
        err.textContent = check.error;
        err.hidden = false;
        input.focus();
        return;
      }
      if (typeof o.onSubmit === 'function') o.onSubmit(check.value);
      dlg.close();
    }
    input.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') {
        e.preventDefault();
        submit();
      }
    });
    var dlg = O.ui.openDialog({
      title: o.title || '添加子版块',
      body: body,
      width: 420,
      footer: [
        { label: '取消', onClick: function () { dlg.close(); } },
        { label: o.okLabel || '添加', primary: true, onClick: submit },
      ],
    });
    input.focus();
    input.select();
  }

  function add(sectionId) {
    if (!sectionId) return;
    openNameDialog({
      title: '添加子版块',
      section: sectionId,
      okLabel: '添加',
      onSubmit: function (name) {
        update('project:subsection-add', function (p) {
          var id = root.Workbench.storage.uid('ss');
          if (!Array.isArray(p.subsections)) p.subsections = [];
          p.subsections.push({ id: id, section: sectionId, name: name });
        });
      },
    });
  }

  function rename(subId) {
    var project = activeRaw();
    var sub = project ? SM.find(project, subId) : null;
    if (!sub) return;
    openNameDialog({
      title: '重命名子版块',
      hint: '只修改展示名称，组内标签与文件不受影响。',
      section: sub.section,
      exceptId: sub.id,
      initial: sub.name,
      okLabel: '保存',
      onSubmit: function (name) {
        update('project:subsection-rename', function (p) {
          // 注意：SM.find 返回规范化副本，写回要改原数组里的对象
          var hit = (Array.isArray(p.subsections) ? p.subsections : []).filter(function (s) { return s && s.id === subId; })[0];
          if (hit) hit.name = name;
        });
      },
    });
  }

  function remove(subId) {
    var project = activeRaw();
    var sub = project ? SM.find(project, subId) : null;
    if (!sub) return;
    O.ui.confirm({
      title: '删除子版块',
      message: '删除子版块「' + sub.name + '」？组内标签会回到主版块，标签与磁盘文件都不会删除。',
      confirmLabel: '删除',
      danger: true,
    }).then(function (ok) {
      if (!ok) return;
      update('project:subsection-remove', function (p) {
        p.subsections = (Array.isArray(p.subsections) ? p.subsections : []).filter(function (s) {
          return s && s.id !== subId;
        });
        (Array.isArray(p.tags) ? p.tags : []).forEach(function (t) {
          if (t && t.subsection === subId) delete t.subsection;
        });
      });
    });
  }

  /** 标签归入子版块（subId 传空 = 回到主版块）；只改标签展示分组 */
  function assign(tagId, subId) {
    update('project:tag-subsection', function (p) {
      var tag = (Array.isArray(p.tags) ? p.tags : []).filter(function (t) { return t && t.id === tagId; })[0];
      if (!tag) return;
      var sub = subId ? SM.find(p, subId) : null;
      if (sub && sub.section === tag.section) tag.subsection = sub.id;
      else delete tag.subsection;
    });
  }

  root.WBProjectSubsectionAdmin = { add: add, rename: rename, remove: remove, assign: assign };
})(window);
