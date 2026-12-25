/**
 * 设置页 · 「配置文件」区块（导出 / 从文件套用）
 * ---------------------------------------------------------------
 * 只做界面编排；格式解析、树合并、选择校验、覆写四键都在纯逻辑 WBFileModel 里。
 * 导出有未保存修改时先确认「保存后再导出？」并等待设置页保存成功，失败中止导出；
 * 导入任何一步取消都不改数据；确认后只调一次 storage.update 覆写四个设置键。
 * 弹窗统一走 WBOverlay.ui.openDialog，按钮点击走 WBOverlay.pressClick。
 * 对外：window.WBSettingsFileUI = { create(opts) }
 *   opts: { hasUnsaved(), save()→Promise<{ok,error}>, getSavedSettings(),
 *           update(fn,meta), onApplied(settings), uid(prefix) }
 */
(function (root) {
  'use strict';

  var O = root.WBOverlay;
  var SF = root.WBSettingsFile;
  var TM = root.WBTreeModel;

  function el(tag, cls, text) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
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

  function sourceText(c) {
    if (c.source === 'imported') return '导入（新增）';
    if (c.renamedFrom) return '现有（由 ' + c.renamedFrom + ' 改名）';
    if (c.matchedImport) return '现有（与导入结构相同）';
    return '现有';
  }

  function create(opts) {
    var options = opts || {};
    var destroyed = false;
    var busy = false;
    var message = { text: '', kind: '' };

    var rootEl = el('section', 'set-sec cfg-sec');
    var head = el('div', 'np-head');
    head.appendChild(el('h3', 'set-sec-title', '配置文件'));
    var actions = el('div', 'cfg-actions');
    var exportBtn = el('button', 'btn btn-sm cfg-export', '导出设置');
    exportBtn.type = 'button';
    var importBtn = el('button', 'btn btn-sm cfg-import', '从文件套用');
    importBtn.type = 'button';
    actions.appendChild(exportBtn);
    actions.appendChild(importBtn);
    head.appendChild(actions);
    rootEl.appendChild(head);
    rootEl.appendChild(
      el(
        'p',
        'set-hint',
        '把工作台名称、外观（配色方案与明暗模式）、标准目录树和新建项目预设导出为 JSON 文件，或从 JSON 文件套用。不包含项目数据、画布配色与首页布局。'
      )
    );
    var msgEl = el('div', 'cfg-msg');
    msgEl.hidden = true;
    rootEl.appendChild(msgEl);

    function setMsg(text, kind) {
      message = { text: text || '', kind: kind || '' };
      renderMsg();
    }

    function renderMsg() {
      msgEl.hidden = !message.text;
      msgEl.textContent = message.text || '';
      msgEl.dataset.kind = message.kind || '';
    }

    function setBusy(on) {
      busy = !!on;
      exportBtn.disabled = busy || destroyed;
      importBtn.disabled = busy || destroyed;
    }

    // ---------------- 导出 ----------------

    function startExport(fromSave) {
      if (destroyed) return;
      Promise.resolve()
        .then(function () {
          if (!fromSave || typeof options.save !== 'function') return { ok: true };
          return options.save();
        })
        .then(function (res) {
          if (destroyed) return null;
          if (fromSave && (!res || !res.ok)) {
            setMsg('保存失败，已中止导出：' + ((res && res.error) || '未知错误'), 'error');
            return null;
          }
          var snapshot;
          try {
            snapshot = options.getSavedSettings();
          } catch (e) {
            setMsg('导出失败：读取已保存设置失败', 'error');
            return null;
          }
          var text;
          try {
            text = SF.serializeSettings(snapshot);
          } catch (e) {
            setMsg('导出失败：' + ((e && e.message) || '序列化失败'), 'error');
            return null;
          }
          var bridge = window.wbSettings;
          if (!bridge || typeof bridge.exportFile !== 'function') {
            setMsg('导出失败：文件接口未就绪', 'error');
            return null;
          }
          setBusy(true);
          setMsg('正在导出…', 'info');
          return Promise.resolve(bridge.exportFile(text)).then(
            function (r) {
              if (destroyed) return;
              setBusy(false);
              if (r && r.ok) {
                setMsg('已导出设置：' + r.path, 'ok');
                return;
              }
              if (r && (r.canceled || (r.ok === false && r.canceled))) {
                setMsg('已取消导出', 'info');
                return;
              }
              setMsg('导出失败：' + ((r && r.error) || '未知错误'), 'error');
            },
            function (err) {
              if (destroyed) return;
              setBusy(false);
              setMsg('导出失败：' + ((err && err.message) || '接口异常'), 'error');
            }
          );
        })
        .catch(function (err) {
          if (destroyed) return;
          setBusy(false);
          setMsg('导出失败：' + ((err && err.message) || '未知错误'), 'error');
        });
    }

    function doExport() {
      if (busy || destroyed) return;
      var dirty = false;
      try {
        dirty = typeof options.hasUnsaved === 'function' && !!options.hasUnsaved();
      } catch (_) {
        dirty = false;
      }
      if (!dirty) {
        startExport(false);
        return;
      }
      var body = el('div', 'sf-body');
      body.appendChild(el('p', 'sf-hint', '当前有未保存的修改。保存后再导出？'));
      var dialog = O.ui.openDialog({
        title: '保存后再导出？',
        body: body,
        width: 420,
        footer: [
          {
            label: '取消',
            onClick: function () {
              dialog.close();
              setMsg('已取消导出', 'info');
            },
          },
          {
            label: '保存并导出',
            primary: true,
            onClick: function () {
              dialog.close();
              startExport(true);
            },
          },
        ],
      });
    }

    // ---------------- 导入 ----------------

    function doImport() {
      if (busy || destroyed) return;
      var bridge = window.wbSettings;
      if (!bridge || typeof bridge.importFile !== 'function') {
        setMsg('导入失败：文件接口未就绪', 'error');
        return;
      }
      setBusy(true);
      setMsg('正在读取设置文件…', 'info');
      Promise.resolve()
        .then(function () {
          return bridge.importFile();
        })
        .then(
          function (res) {
            if (destroyed) return;
            setBusy(false);
            if (!res || res.canceled || (res.ok === false && res.canceled)) {
              setMsg('已取消导入', 'info');
              return;
            }
            if (!res.ok) {
              setMsg('导入失败：' + ((res.error && res.error) || '读取设置文件失败'), 'error');
              return;
            }
            var parsed = SF.parseSettingsFile(res.text);
            if (!parsed.ok) {
              setMsg('导入失败：' + parsed.error, 'error');
              return;
            }
            var saved;
            try {
              saved = options.getSavedSettings();
            } catch (e) {
              setMsg('导入失败：读取当前设置失败', 'error');
              return;
            }
            var merge = SF.mergeImportedTrees(saved.standardTrees, parsed.settings.standardTrees, {
              uid: options.uid,
            });
            if (!merge.ok && !merge.needsSelection) {
              setMsg('导入失败：' + (merge.error || '目录树合并失败'), 'error');
              return;
            }
            if (merge.needsSelection) {
              openSelectionDialog(parsed.settings, merge);
              return;
            }
            var fin = SF.finalizeImport(parsed.settings, merge.trees, merge.activeId);
            if (!fin.ok) {
              setMsg('导入失败：' + fin.error, 'error');
              return;
            }
            openSummaryDialog(parsed.settings, fin.standardTrees, merge);
          },
          function (err) {
            if (destroyed) return;
            setBusy(false);
            setMsg('导入失败：' + ((err && err.message) || '接口异常'), 'error');
          }
        );
    }

    function openSelectionDialog(imported, merge) {
      var selected = Object.create(null);
      var activeId = merge.defaultActive || merge.importedActive || '';
      var body = el('div', 'sf-body');
      body.appendChild(
        el(
          'p',
          'sf-hint',
          '导入后共有 ' +
            merge.candidates.length +
            ' 棵候选目录树，最多保留 ' +
            TM.MAX_TREES +
            ' 棵。请恰好勾选 ' +
            TM.MAX_TREES +
            ' 棵，并单选其中 1 棵作为当前生效目录树；预设标签路径按所选生效树校验。'
        )
      );
      var listBox = el('div', 'cfg-pick-list');
      merge.candidates.forEach(function (c) {
        var row = el('div', 'cfg-pick-row');
        row.dataset.id = c.id;
        row.dataset.source = c.source;
        var check = el('input', 'cfg-pick-check');
        check.type = 'checkbox';
        check.dataset.id = c.id;
        check.checked = false;
        var info = el('div', 'cfg-pick-info');
        info.appendChild(el('div', 'cfg-pick-name', c.name));
        info.appendChild(el('div', 'cfg-pick-meta', c.dirs.length + ' 个目录 · 来源：' + sourceText(c)));
        var radioLabel = el('label', 'cfg-pick-radio');
        var radio = el('input', 'cfg-pick-active');
        radio.type = 'radio';
        radio.name = 'cfg-pick-active';
        radio.value = c.id;
        radio.dataset.id = c.id;
        radio.checked = c.id === activeId;
        radioLabel.appendChild(radio);
        radioLabel.appendChild(el('span', '', '设为生效'));
        check.addEventListener('change', function () {
          if (check.checked) selected[c.id] = true;
          else delete selected[c.id];
          showErr(errEl, '');
        });
        radio.addEventListener('change', function () {
          if (radio.checked) {
            activeId = c.id;
            showErr(errEl, '');
          }
        });
        row.appendChild(check);
        row.appendChild(info);
        row.appendChild(radioLabel);
        listBox.appendChild(row);
      });
      body.appendChild(listBox);
      var errEl = errNode();
      body.appendChild(errEl);
      body.appendChild(el('p', 'sf-hint', '确认后将覆盖当前设置并丢弃未保存的修改；取消则不改动任何数据。'));

      function submit() {
        var ids = Object.keys(selected);
        var v = SF.validateSelection(merge.candidates, ids, activeId);
        if (!v.ok) {
          showErr(errEl, v.error);
          return;
        }
        var fin = SF.finalizeImport(imported, v.trees, v.activeId);
        if (!fin.ok) {
          showErr(errEl, fin.error);
          return;
        }
        dialog.close();
        applyImported(imported, fin.standardTrees, merge);
      }

      var dialog = O.ui.openDialog({
        title: '保留 ' + TM.MAX_TREES + ' 棵目录树',
        body: body,
        width: 620,
        footer: [
          {
            label: '取消',
            onClick: function () {
              dialog.close();
              setMsg('已取消导入', 'info');
            },
          },
          { label: '保留并套用', primary: true, onClick: submit },
        ],
      });
    }

    function openSummaryDialog(imported, standardTrees, merge) {
      var s = SF.buildImportSummary(imported, standardTrees, merge);
      var body = el('div', 'sf-body');
      var SM = root.WBSettingsModel;
      var lines = [
        ['工作台名称', s.appName],
        ['外观', SM ? SM.appearanceLabel({ scheme: s.scheme, mode: s.mode }) : s.scheme + ' · ' + s.mode],
        ['生效目录树', s.activeTreeName + '（' + s.activeDirCount + ' 个目录）'],
        ['保留的目录树（' + s.treeNames.length + ' 棵）', s.treeNames.join('、')],
        ['新建项目预设', '版块 ' + s.sectionCount + ' 个 · 标签 ' + s.tagCount + ' 个'],
      ];
      if (s.renames.length) {
        lines.push([
          '目录树改名',
          s.renames
            .map(function (r) {
              return r.from + ' → ' + r.to;
            })
            .join('；'),
        ]);
      }
      if (s.added.length) {
        lines.push([
          '新增目录树',
          s.added
            .map(function (a) {
              return a.name;
            })
            .join('、'),
        ]);
      }
      lines.forEach(function (pair) {
        var row = el('div', 'cfg-sum-row');
        row.appendChild(el('span', 'cfg-sum-label', pair[0]));
        row.appendChild(el('span', 'cfg-sum-value', String(pair[1])));
        body.appendChild(row);
      });
      body.appendChild(el('p', 'sf-hint', '确认后将覆盖当前设置并丢弃未保存的修改；取消则不改动任何数据。'));
      var dialog = O.ui.openDialog({
        title: '确认套用设置',
        body: body,
        width: 520,
        footer: [
          {
            label: '取消',
            onClick: function () {
              dialog.close();
              setMsg('已取消导入', 'info');
            },
          },
          {
            label: '确认套用',
            primary: true,
            onClick: function () {
              dialog.close();
              applyImported(imported, standardTrees, merge);
            },
          },
        ],
      });
    }

    function applyImported(imported, standardTrees, merge) {
      if (destroyed) return;
      if (typeof options.update !== 'function') {
        setMsg('套用失败：数据接口未就绪', 'error');
        return;
      }
      var patch = {
        appName: imported.appName,
        appearance: imported.appearance,
        standardTrees: standardTrees,
        newProjectPreset: imported.newProjectPreset,
      };
      setBusy(true);
      setMsg('正在套用设置…', 'info');
      Promise.resolve()
        .then(function () {
          return options.update(
            function (draft) {
              SF.applySettingsToData(draft, patch);
            },
            { source: 'settings:import' }
          );
        })
        .then(
          function (res) {
            if (destroyed) return;
            setBusy(false);
            if (!res || !res.ok) {
              setMsg('套用失败：' + ((res && res.error) || '写入失败') + '（原设置未改动）', 'error');
              return;
            }
            if (typeof options.onApplied === 'function') {
              try {
                options.onApplied(patch);
              } catch (_) {
                /* 刷新界面失败不影响已落盘结果 */
              }
            }
            setMsg('已套用设置文件：' + imported.appName + '（' + standardTrees.trees.length + ' 棵目录树）', 'ok');
          },
          function (err) {
            if (destroyed) return;
            setBusy(false);
            setMsg('套用失败：' + ((err && err.message) || '写入异常') + '（原设置未改动）', 'error');
          }
        );
    }

    exportBtn.addEventListener('click', doExport);
    importBtn.addEventListener('click', doImport);

    function destroy() {
      destroyed = true;
    }

    renderMsg();
    return { el: rootEl, destroy: destroy };
  }

  root.WBSettingsFileUI = { create: create };
})(window);
