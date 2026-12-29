/**
 * 项目管理 · 版块编辑 / 新建确认 / 旧索引恢复
 * ---------------------------------------------------------------
 * 严格规范：版块下已有实际文件后，只允许改名称，「按日期分类」结构锁定。
 *   程序自动生成的标签索引 md（各标签目录下的 <索引名>.md）不算实际文件。
 *   edit(sectionId)              按文件检查结果开放/锁定结构修改
 *   confirmCreate({name,dateFolder})  新建版块前的醒目二次确认，返回 Promise<boolean>
 *   restoreSection(node)         按项目索引旧节点恢复版块、子版块与标签
 * 对外：window.WBSectionEdit = { edit, confirmCreate, restoreSection }
 */
(function (root) {
  'use strict';
  var el = root.WBOverlay.el;
  var O = root.WBOverlay;
  var showErr = O.form.showErr;
  var M = root.WBProjectModel;
  var D = root.WBProjectDialogs;
  var II = root.WBProjectIndexImport;

  function storage() {
    return root.Workbench && root.Workbench.storage;
  }
  function bridge() {
    return root.wbProject || null;
  }
  function findActive(draft) {
    if (!draft || !Array.isArray(draft.projects)) return null;
    return draft.projects.find(function (p) { return p.id === draft.activeProjectId; }) || draft.projects[0] || null;
  }
  function currentProject() {
    var st = storage();
    return st && typeof st.activeProject === 'function' ? st.activeProject() : null;
  }
  function updateProject(source, fn) {
    var st = storage();
    if (!st || typeof st.update !== 'function') return Promise.resolve({ ok: false });
    return st.update(function (draft) {
      var p = findActive(draft);
      if (!p) throw new Error('当前项目不存在');
      if (!Array.isArray(p.tags)) p.tags = [];
      fn(p);
    }, { source: source });
  }

  // ---------------- 文件检查 ----------------

  function normPath(v) {
    return String(v === undefined || v === null ? '' : v).trim().replace(/\\/g, '/').replace(/\/+$/, '');
  }
  /** 目标目录相对项目根目录的路径；不在项目根目录内返回 null，等于根返回 '' */
  function relUnderRoot(rootPath, dirPath) {
    var root = normPath(rootPath);
    var target = normPath(dirPath);
    if (!root || !target) return null;
    var rl = root.toLowerCase();
    var tl = target.toLowerCase();
    if (tl === rl) return '';
    if (tl.indexOf(rl + '/') !== 0) return null;
    return target.slice(root.length + 1);
  }
  /**
   * 一次文件检查所需的桥参数：该版块所有标签目录（去重）+ 全项目标签索引 md 忽略表。
   * 根目录缺失 / 标签路径在项目目录外 / 标签路径等于项目根 → reason 非空（按锁定保守处理）。
   */
  function planFileCheck(project, sectionId) {
    var rootPath = project && typeof project.rootPath === 'string' ? project.rootPath : '';
    var tags = project && Array.isArray(project.tags) ? project.tags : [];
    var ignoreFiles = [];
    var seenIgnore = Object.create(null);
    tags.forEach(function (t) {
      if (!t || !t.index) return;
      var rel = relUnderRoot(rootPath, t.path);
      if (!rel) return;
      var file = rel + '/' + M.mdFileName(t.index);
      var key = file.toLowerCase();
      if (seenIgnore[key]) return;
      seenIgnore[key] = true;
      ignoreFiles.push(file);
    });
    var relDirs = [];
    var seenDir = Object.create(null);
    var reason = '';
    var mine = tags.filter(function (t) { return t && t.section === sectionId; });
    if (mine.length && !rootPath) reason = '项目尚未设置项目目录';
    if (!reason) {
      for (var i = 0; i < mine.length; i++) {
        var rel = relUnderRoot(rootPath, mine[i].path);
        if (!rel) {
          reason = '有标签路径不在项目目录内，无法确认是否已有文件';
          break;
        }
        var k = rel.toLowerCase();
        if (seenDir[k]) continue;
        seenDir[k] = true;
        relDirs.push(rel);
      }
    }
    return { rootPath: rootPath, relDirs: relDirs, ignoreFiles: ignoreFiles, reason: reason };
  }
  /** 检查版块下是否有实际文件（递归日期子目录）：empty/missing 视为无文件；files/error/异常一律锁定 */
  function checkSectionFiles(project, sectionId) {
    var plan = planFileCheck(project, sectionId);
    if (plan.reason) return Promise.resolve({ locked: true, reason: plan.reason, checked: false });
    if (!plan.relDirs.length) return Promise.resolve({ locked: false, reason: '', checked: true });
    var b = bridge();
    if (!b || typeof b.dirsHaveFiles !== 'function') {
      return Promise.resolve({ locked: true, reason: '当前无法检查版块下的文件', checked: false });
    }
    return Promise.resolve()
      .then(function () { return b.dirsHaveFiles(plan.rootPath, plan.relDirs, { ignoreFiles: plan.ignoreFiles }); })
      .then(function (list) {
        if (!Array.isArray(list) || list.length !== plan.relDirs.length) {
          return { locked: true, reason: '无法确认版块下是否已有文件', checked: false };
        }
        if (list.indexOf('files') !== -1) return { locked: true, reason: '该版块下已有实际文件', checked: true };
        if (list.indexOf('error') !== -1) return { locked: true, reason: '无法确认版块下是否已有文件', checked: false };
        return { locked: false, reason: '', checked: true };
      }, function () {
        return { locked: true, reason: '无法确认版块下是否已有文件', checked: false };
      });
  }

  // ---------------- 编辑版块 ----------------

  function edit(sectionId) {
    var project = currentProject();
    var list = project ? M.listSections(project) : [];
    var sec = M.sectionById(sectionId, list);
    if (!sec || sec.id !== sectionId) {
      D.message({ title: '版块不存在', text: '该版块可能已被移除，请刷新后再试。' });
      return;
    }
    var others = list.filter(function (s) { return s.id !== sectionId; }).map(function (s) { return s.name; });
    var tags = Array.isArray(project.tags) ? project.tags : [];
    var hasTags = tags.some(function (t) { return t && t.section === sectionId; });

    var body = el('div', 'sf-body');
    body.appendChild(el('p', 'sf-hint', '名称始终可以修改；「按日期分类」只在版块下没有实际文件时开放，已归档文件不会自动移动。'));

    var nameInput = el('input', 'fd-input');
    nameInput.type = 'text';
    nameInput.maxLength = M.SECTION_NAME_MAX;
    nameInput.value = sec.name;
    var nameErr = el('div', 'proj-field-err');
    nameErr.hidden = true;
    var nameWrap = el('div', 'sf-row');
    nameWrap.appendChild(el('label', 'sf-label', '版块名称'));
    var nameBox = el('div', 'sf-control');
    nameBox.appendChild(nameInput);
    nameBox.appendChild(nameErr);
    nameWrap.appendChild(nameBox);
    body.appendChild(nameWrap);

    var checkRow = el('label', 'sf-check');
    var box = el('input');
    box.type = 'checkbox';
    box.checked = !!sec.dateFolder;
    box.disabled = true; // 检查完成前不允许改动结构
    checkRow.appendChild(box);
    checkRow.appendChild(el('span', null, '按日期分类存放文件'));
    body.appendChild(checkRow);
    var status = el('p', 'sf-hint proj-lock-note', hasTags ? '正在检查版块下是否有实际文件…' : '');
    body.appendChild(status);

    var closed = false;
    var locked = true;
    var checkToken = 0;
    function paint(result) {
      locked = !!result.locked;
      box.disabled = locked;
      if (locked) box.checked = !!sec.dateFolder;
      status.classList.toggle('is-locked', locked);
      if (locked) status.textContent = result.reason + '：结构已锁定，只允许修改名称。';
      else status.textContent = '未发现实际文件，可修改「按日期分类」；保存后只影响之后拖入文件的存放位置。';
    }
    if (hasTags) {
      var tok = ++checkToken;
      checkSectionFiles(project, sectionId).then(function (res) {
        if (closed || tok !== checkToken) return;
        paint(res);
      });
    } else {
      paint({ locked: false, reason: '' });
    }

    nameInput.addEventListener('input', function () { showErr(nameErr, ''); });

    function save(name, dateFolder) {
      dialog.close();
      updateProject('project:section-edit', function (p) {
        p.sections = M.listSections(p).map(function (s) {
          return s.id === sectionId ? { id: s.id, name: name, dateFolder: dateFolder } : s;
        });
      }).then(function (r) {
        if (!r || !r.ok) D.message({ title: '保存失败', text: (r && r.error) || '未知错误' });
      });
    }

    var busy = false;
    function submit() {
      if (busy) return;
      var input = M.validateSectionInput({ name: nameInput.value }, others);
      if (!input.ok) {
        showErr(nameErr, input.errors.name);
        nameInput.focus();
        return;
      }
      var nextName = input.value.name;
      var nextDateFolder = box.checked;
      var nameChanged = nextName !== sec.name;
      var structChanged = nextDateFolder !== !!sec.dateFolder;
      if (!nameChanged && !structChanged) {
        dialog.close();
        return;
      }
      if (!structChanged) {
        save(nextName, nextDateFolder);
        return;
      }
      // 改了「按日期分类」：保存前再复核一次文件状态，期间出现文件则拒绝结构修改
      busy = true;
      checkSectionFiles(currentProject() || project, sectionId).then(function (res) {
        busy = false;
        if (closed) return;
        paint(res);
        if (res.locked) {
          showErr(nameErr, '版块下已有实际文件，结构已锁定；可只修改名称后保存。');
          return;
        }
        save(nextName, nextDateFolder);
      });
    }

    nameInput.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') {
        e.preventDefault();
        submit();
      }
    });
    var dialog = O.ui.openDialog({
      title: '编辑版块',
      body: body,
      width: 480,
      onClose: function () { closed = true; },
      footer: [
        { label: '取消', onClick: function () { dialog.close(); } },
        { label: '保存', primary: true, onClick: submit },
      ],
    });
    nameInput.focus();
    nameInput.select();
  }

  // ---------------- 新建版块醒目确认 ----------------

  function confirmCreate(chosen) {
    var info = chosen || {};
    return new Promise(function (resolve) {
      var settled = false;
      function done(v) {
        if (settled) return;
        settled = true;
        resolve(v);
      }
      var body = el('div', 'sf-body');
      var banner = el('div', 'proj-warn-banner');
      banner.appendChild(el('strong', null, '请确认版块结构，创建后不可随意更改'));
      banner.appendChild(el('p', null, '创建后，一旦版块下存入实际文件，将只能修改名称，不能再改「按日期分类」。手误请先返回修改。'));
      body.appendChild(banner);
      var kv = el('div', 'proj-warn-kv');
      var row1 = el('div');
      row1.appendChild(el('span', 'proj-warn-k', '版块名称'));
      row1.appendChild(el('span', 'proj-warn-v', info.name || ''));
      kv.appendChild(row1);
      var row2 = el('div');
      row2.appendChild(el('span', 'proj-warn-k', '按日期分类'));
      row2.appendChild(el('span', 'proj-warn-v', info.dateFolder ? '是（文件存到 标签路径\\YYYYMMDD）' : '否（文件直接放在标签路径）'));
      kv.appendChild(row2);
      body.appendChild(kv);
      var dlg = O.ui.openDialog({
        title: '确认创建版块',
        body: body,
        width: 480,
        onClose: function () { done(false); },
        footer: [
          { label: '返回修改', onClick: function () { done(false); dlg.close(); } },
          { label: '确认创建', primary: true, onClick: function () { done(true); dlg.close(); } },
        ],
      });
    });
  }

  // ---------------- 旧索引恢复 ----------------

  /** 按索引节点重建版块、子版块与标签。不调 ensureIndex：路径可能已失效，别在那儿造文件 */
  function restoreSection(node) {
    var st = storage();
    var sid = st.uid('sec');
    var now = Date.now();
    var name = II.cleanSectionName(node.name);
    return updateProject('project:section-restore', function (p) {
      var list = M.listSections(p);
      var clash = list.some(function (s) { return II.cleanSectionName(s.name) === name; });
      if (!name || clash) throw new Error('「' + name + '」已存在同名版块，请返回上一步换个名字');
      var plan = II.usableTags(node.tags, p.tags);
      var resolved = II.resolveSubsections(node.subsections, plan.list);
      p.sections = list.concat([{ id: sid, name: name, dateFolder: !!node.dateFolder }]);
      var subs = Array.isArray(p.subsections) ? p.subsections : [];
      var subIds = {};
      resolved.subsections.forEach(function (subName) {
        var subId = st.uid('ss');
        subIds[subName] = subId;
        subs.push({ id: subId, section: sid, name: subName });
      });
      p.subsections = subs;
      var used = Object.create(null);
      resolved.tags.forEach(function (t) {
        var tag = { id: st.uid('tag'), section: sid, name: t.name, index: t.index, path: t.path, createdAt: now };
        if (t.subsection && subIds[t.subsection]) tag.subsection = subIds[t.subsection];
        p.tags.push(tag);
        used[M.orphanKey({ path: t.path, index: t.index })] = true;
      });
      if (Array.isArray(p.orphanIndexes)) {
        p.orphanIndexes = p.orphanIndexes.filter(function (o) {
          return !o || !used[M.orphanKey(o)];
        });
      }
      // 从留档里恢复后，该版块的旧留档节点不再保留
      if (Array.isArray(p.sectionArchive)) {
        p.sectionArchive = p.sectionArchive.filter(function (x) {
          return !x || x.name !== name;
        });
      }
    });
  }

  root.WBSectionEdit = { edit: edit, confirmCreate: confirmCreate, restoreSection: restoreSection };
})(window);
