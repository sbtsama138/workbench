/**
 * 设置页 · 「新建项目预设」区块与树选择弹窗
 * ---------------------------------------------------------------
 * 只负责草稿交互：版块增删改排序 / 按日期归档开关 / 标签增删改；
 * 不读写 storage，不改 appearance；保存与回滚由 settings/module.js 统一处理。
 * 弹窗一律走 WBOverlay.ui.openDialog，按钮点击走 WBOverlay.pressClick。
 * 对外：window.WBNewProjectPresetUI = { create(opts) }
 */
(function (root) {
  'use strict';

  var O = root.WBOverlay;
  var NP = root.WBNewProjectPresetModel;

  function el(tag, cls, text) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function press(node, fn) {
    if (node.tagName === 'BUTTON') node.type = 'button';
    O.pressClick(node, fn);
    return node;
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

  function fieldRow(labelText, control, errorNode) {
    var wrap = el('div', 'sf-row');
    wrap.appendChild(el('label', 'sf-label', labelText));
    var box = el('div', 'sf-control');
    box.appendChild(control);
    if (errorNode) box.appendChild(errorNode);
    wrap.appendChild(box);
    return wrap;
  }

  function closeCancel(dialog) {
    var btns = dialog.footer.querySelectorAll('button');
    if (btns[0]) btns[0].onclick = dialog.close;
  }

  function create(opts) {
    var options = opts || {};
    var draft = { sections: [] };
    var dirs = [];
    var dirsReady = false;
    var activeTreeName = '';

    var rootEl = el('section', 'set-sec np-sec');
    var head = el('div', 'np-head');
    head.appendChild(el('h3', 'set-sec-title', '新建项目预设'));
    var addSecBtn = press(el('button', 'btn btn-sm np-add-section', '添加版块'), function () {
      openSectionDialog(-1);
    });
    head.appendChild(addSecBtn);
    rootEl.appendChild(head);
    rootEl.appendChild(
      el('p', 'set-hint', '新建项目时按这里的版块与标签自动建好项目结构；未配置时新建项目不创建版块。')
    );
    var emptyEl = el('div', 'np-empty', '未配置时新建项目不创建版块。');
    rootEl.appendChild(emptyEl);
    var warnEl = el('div', 'np-path-warn');
    warnEl.hidden = true;
    rootEl.appendChild(warnEl);
    var listEl = el('div', 'np-list');
    rootEl.appendChild(listEl);
    var countEl = el('p', 'set-hint np-count', '');
    rootEl.appendChild(countEl);

    function notify() {
      if (typeof options.onChange === 'function') options.onChange();
    }

    function totalTags() {
      return NP.countTags(draft);
    }

    function canPickPath() {
      return dirsReady && dirs.length > 0;
    }

    function hasPath(path) {
      if (!dirsReady) return false;
      var key = NP.pathKey(path);
      return dirs.some(function (d) {
        return NP.pathKey(d) === key;
      });
    }

    function missingTagList() {
      var out = [];
      draft.sections.forEach(function (sec, si) {
        sec.tags.forEach(function (tag, ti) {
          if (!hasPath(tag.path)) {
            out.push({
              sectionIndex: si,
              tagIndex: ti,
              sectionName: sec.name,
              tagName: tag.name,
              path: tag.path,
            });
          }
        });
      });
      return out;
    }

    function renderMissing(missing) {
      warnEl.innerHTML = '';
      warnEl.hidden = missing.length === 0;
      if (!missing.length) return;
      warnEl.appendChild(
        el(
          'strong',
          'np-path-warn-title',
          '有 ' +
            missing.length +
            ' 个标签的路径不在当前生效目录树' +
            (activeTreeName ? '「' + activeTreeName + '」' : '') +
            '中，保存前请改路径或删除标签，或切换/编辑目录树：'
        )
      );
      missing.forEach(function (m) {
        warnEl.appendChild(el('div', 'np-missing-row', m.sectionName + ' / ' + m.tagName + '（' + m.path + '）'));
      });
    }

    function render() {
      listEl.innerHTML = '';
      emptyEl.hidden = draft.sections.length > 0;
      addSecBtn.disabled = draft.sections.length >= NP.SECTION_MAX;
      var missing = missingTagList();
      renderMissing(missing);
      var countText = '版块 ' + draft.sections.length + '/' + NP.SECTION_MAX + ' · 标签 ' + totalTags() + '/' + NP.TAG_MAX;
      if (!dirsReady) countText += ' · 正在读取标准目录树…';
      else if (!dirs.length) countText += ' · 标准目录树为空或读取失败';
      else if (missing.length) countText += ' · 缺少路径的标签 ' + missing.length + ' 个';
      countEl.textContent = countText;

      draft.sections.forEach(function (sec, i) {
        var card = el('div', 'np-card');
        card.dataset.index = String(i);
        card.dataset.name = sec.name;

        var cardHead = el('div', 'np-card-head');
        cardHead.appendChild(el('span', 'np-sec-name', sec.name));
        if (sec.dateFolder) cardHead.appendChild(el('span', 'np-badge', '按日期归档'));
        var dateLabel = el('label', 'np-check');
        var cb = el('input', 'np-date-toggle');
        cb.type = 'checkbox';
        cb.checked = !!sec.dateFolder;
        cb.addEventListener('change', function () {
          sec.dateFolder = cb.checked;
          notify();
          render();
        });
        dateLabel.appendChild(cb);
        dateLabel.appendChild(el('span', '', '按日期归档'));
        cardHead.appendChild(dateLabel);

        var actions = el('div', 'np-card-actions');
        var upBtn = press(el('button', 'np-mini np-up-section', '上移'), function () {
          if (i <= 0) return;
          var prev = draft.sections[i - 1];
          draft.sections[i - 1] = sec;
          draft.sections[i] = prev;
          notify();
          render();
        });
        upBtn.disabled = i === 0;
        var downBtn = press(el('button', 'np-mini np-down-section', '下移'), function () {
          if (i >= draft.sections.length - 1) return;
          var next = draft.sections[i + 1];
          draft.sections[i + 1] = sec;
          draft.sections[i] = next;
          notify();
          render();
        });
        downBtn.disabled = i === draft.sections.length - 1;
        var renameBtn = press(el('button', 'np-mini np-rename-section', '改名'), function () {
          openSectionDialog(i);
        });
        var delBtn = press(el('button', 'np-mini is-danger np-del-section', '删除'), function () {
          draft.sections.splice(i, 1);
          notify();
          render();
        });
        actions.appendChild(upBtn);
        actions.appendChild(downBtn);
        actions.appendChild(renameBtn);
        actions.appendChild(delBtn);
        cardHead.appendChild(actions);
        card.appendChild(cardHead);

        var tagsEl = el('div', 'np-tags');
        if (!sec.tags.length) tagsEl.appendChild(el('div', 'np-tag-empty', '暂无标签（保存后该项目版块下不建标签）'));

        sec.tags.forEach(function (tag, j) {
          var missingPath = !hasPath(tag.path);
          var row = el('div', 'np-tag-row' + (missingPath ? ' is-missing' : ''));
          row.dataset.tag = tag.name;
          var info = el('div', 'np-tag-info');
          info.appendChild(el('span', 'np-tag-name', tag.name));
          info.appendChild(el('code', 'np-tag-index', tag.index));
          info.appendChild(el('span', 'np-tag-path', tag.path));
          if (missingPath) info.appendChild(el('span', 'np-badge is-missing', '当前树缺少此路径'));
          row.appendChild(info);
          var tagActions = el('div', 'np-tag-actions');
          tagActions.appendChild(
            press(el('button', 'np-mini np-edit-tag', '编辑'), function () {
              openTagDialog(i, j);
            })
          );
          tagActions.appendChild(
            press(el('button', 'np-mini is-danger np-del-tag', '删除'), function () {
              draft.sections[i].tags.splice(j, 1);
              notify();
              render();
            })
          );
          row.appendChild(tagActions);
          tagsEl.appendChild(row);
        });

        var addTagBtn = press(el('button', 'btn btn-sm np-add-tag', '添加标签'), function () {
          openTagDialog(i, -1);
        });
        addTagBtn.disabled = !canPickPath() || totalTags() >= NP.TAG_MAX;
        tagsEl.appendChild(addTagBtn);
        card.appendChild(tagsEl);
        listEl.appendChild(card);
      });
    }

    // ---------------- 版块弹窗 ----------------

    function openSectionDialog(index) {
      var isEdit = index >= 0;
      var body = el('div', 'sf-body');
      body.appendChild(
        el('p', 'sf-hint', '版块名称最多 ' + NP.SECTION_NAME_MAX + ' 个字，不能与预设内其它版块重名。')
      );
      var input = el('input', 'fd-input np-section-input');
      input.type = 'text';
      input.maxLength = NP.SECTION_NAME_MAX;
      input.value = isEdit ? draft.sections[index].name : '';
      input.placeholder = '例如：前期资料';
      var err = errNode();
      body.appendChild(fieldRow('版块名称', input, err));

      function submit() {
        if (!isEdit && draft.sections.length >= NP.SECTION_MAX) {
          showErr(err, '最多只能配置 ' + NP.SECTION_MAX + ' 个版块');
          return;
        }
        var check = NP.validateSection(draft, { name: input.value }, isEdit ? index : -1);
        if (!check.ok) {
          showErr(err, check.errors.name);
          input.focus();
          return;
        }
        if (isEdit) draft.sections[index].name = check.value.name;
        else draft.sections.push({ name: check.value.name, dateFolder: false, tags: [] });
        dialog.close();
        notify();
        render();
      }

      input.addEventListener('input', function () {
        showErr(err, '');
      });
      input.addEventListener('keydown', function (e) {
        if (e.key === 'Enter') submit();
      });

      var dialog = O.ui.openDialog({
        title: isEdit ? '重命名版块' : '添加版块',
        body: body,
        width: 440,
        footer: [
          { label: '取消', onClick: function () {} },
          { label: isEdit ? '保存' : '添加', primary: true, onClick: submit },
        ],
      });
      closeCancel(dialog);
      input.focus();
      input.select();
    }

    // ---------------- 标签弹窗（树选择路径） ----------------

    function buildTree(selectedPath, onPick) {
      var box = el('div', 'np-tree');
      var items = [];
      if (!dirs.length) {
        box.appendChild(el('div', 'np-tree-empty', '标准目录树模板为空或读取失败，无法选择路径。'));
        return box;
      }
      dirs.forEach(function (rel) {
        var parts = rel.split('/');
        var item = el('button', 'np-tree-item', parts[parts.length - 1]);
        item.type = 'button';
        item.dataset.path = rel;
        item.title = rel;
        item.style.paddingLeft = 8 + (parts.length - 1) * 16 + 'px';
        if (selectedPath && NP.pathKey(rel) === NP.pathKey(selectedPath)) item.classList.add('is-active');
        press(item, function () {
          selectedPath = rel;
          items.forEach(function (n) {
            n.classList.toggle('is-active', n.dataset.path === rel);
          });
          onPick(rel);
        });
        items.push(item);
        box.appendChild(item);
      });
      return box;
    }

    function openTagDialog(secIndex, tagIndex) {
      var isEdit = tagIndex >= 0;
      var section = draft.sections[secIndex];
      var initial = isEdit ? section.tags[tagIndex] : { name: '', index: '', path: '' };
      var pickedPath = initial.path || '';

      var body = el('div', 'sf-body');
      body.appendChild(el('p', 'sf-hint', '所属版块：' + section.name + '。标签名最多 40 字；索引名只允许英文、数字、下划线、短横线；路径从标准目录树模板点选。'));

      var nameInput = el('input', 'fd-input np-tag-name-input');
      nameInput.type = 'text';
      nameInput.maxLength = 40;
      nameInput.value = initial.name || '';
      nameInput.placeholder = '例如：前保险杠 2D 图';
      var nameErr = errNode();
      body.appendChild(fieldRow('标签名称', nameInput, nameErr));

      var indexInput = el('input', 'fd-input np-tag-index-input');
      indexInput.type = 'text';
      indexInput.maxLength = 60;
      indexInput.spellcheck = false;
      indexInput.value = initial.index || '';
      indexInput.placeholder = '例如：front_bumper_2d';
      var indexErr = errNode();
      body.appendChild(fieldRow('索引名称', indexInput, indexErr));

      var pathBox = el('div', 'np-path-box');
      var picked = el('div', 'np-picked' + (pickedPath ? '' : ' is-empty'), pickedPath || '尚未选择目录');
      pathBox.appendChild(picked);
      var pathErr = errNode();
      var preview = el('p', 'sf-hint np-preview', '');

      function setPicked(rel) {
        pickedPath = rel;
        picked.textContent = rel || '尚未选择目录';
        picked.classList.toggle('is-empty', !rel);
        showErr(pathErr, '');
        refreshPreview();
      }

      function refreshPreview() {
        var idx = indexInput.value.trim();
        if (!pickedPath || !idx) {
          preview.textContent = '';
          return;
        }
        preview.textContent = '将创建/复用索引文件（新项目根目录下）：' + pickedPath + '/' + idx + '.md';
      }

      var tree = buildTree(pickedPath, function (rel) {
        setPicked(rel);
      });
      pathBox.appendChild(tree);
      pathBox.appendChild(pathErr);
      pathBox.appendChild(preview);
      body.appendChild(fieldRow('目标路径（标准目录树）', pathBox, null));

      nameInput.addEventListener('input', function () {
        showErr(nameErr, '');
      });
      indexInput.addEventListener('input', function () {
        showErr(indexErr, '');
        refreshPreview();
      });
      refreshPreview();

      function submit() {
        if (!isEdit && totalTags() >= NP.TAG_MAX) {
          showErr(indexErr, '标签总数已达上限 ' + NP.TAG_MAX + ' 个');
          return;
        }
        var check = NP.validateTag(
          draft,
          { name: nameInput.value, index: indexInput.value, path: pickedPath },
          { dirs: dirs, except: isEdit ? { section: secIndex, tag: tagIndex } : null }
        );
        showErr(nameErr, check.errors.name);
        showErr(indexErr, check.errors.index);
        showErr(pathErr, check.errors.path);
        if (!check.ok) {
          if (check.errors.name) nameInput.focus();
          else if (check.errors.index) indexInput.focus();
          return;
        }
        var value = { name: check.value.name, index: check.value.index, path: check.value.path };
        if (isEdit) draft.sections[secIndex].tags[tagIndex] = value;
        else draft.sections[secIndex].tags.push(value);
        dialog.close();
        notify();
        render();
      }

      [nameInput, indexInput].forEach(function (input) {
        input.addEventListener('keydown', function (e) {
          if (e.key === 'Enter') submit();
        });
      });

      var dialog = O.ui.openDialog({
        title: isEdit ? '编辑标签（预设）' : '添加标签（预设）',
        body: body,
        width: 580,
        footer: [
          { label: '取消', onClick: function () {} },
          { label: isEdit ? '保存' : '添加', primary: true, onClick: submit },
        ],
      });
      closeCancel(dialog);
      nameInput.focus();
      nameInput.select();
    }

    // ---------------- 对外句柄 ----------------

    function setPreset(next) {
      // 禁止静默丢标签：只做结构清洗（相对路径/重名/重复），不按目录树过滤；
      // 路径不在当前生效树里的标签保留在草稿里，由 missingTags 标红并在保存时拦截。
      draft = NP.normalizePreset(next);
      render();
    }

    function setDirs(nextDirs, treeName) {
      dirs = Array.isArray(nextDirs) ? nextDirs.slice() : [];
      activeTreeName = typeof treeName === 'string' ? treeName : '';
      dirsReady = true;
      // 同样不重新按 dirs 过滤：切树/改树后只重绘缺失提示
      render();
    }

    /** 当前生效树的目录重命名后，预设标签里指向该目录（含子目录）的路径自动跟随 */
    function renameDirPath(oldRel, newRel) {
      var CFG = root.WBLifecycleConfig;
      if (!CFG || !oldRel || !newRel) return false;
      var changed = false;
      draft.sections.forEach(function (sec) {
        sec.tags.forEach(function (tag) {
          var next = CFG.remapRelPath(tag.path, oldRel, newRel);
          if (next && next !== tag.path) {
            tag.path = next;
            changed = true;
          }
        });
      });
      if (changed) render();
      return changed;
    }

    function getPreset() {
      return NP.clonePreset(draft);
    }

    render();

    return {
      el: rootEl,
      set: setPreset,
      setDirs: setDirs,
      get: getPreset,
      renameDirPath: renameDirPath,
      countTags: totalTags,
      missingTags: missingTagList,
    };
  }

  root.WBNewProjectPresetUI = { create: create };
})(window);
