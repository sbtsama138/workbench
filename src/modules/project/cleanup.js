/**
 * 项目管理 · 清理失效索引
 * ---------------------------------------------------------------
 * 只处理 project.orphanIndexes 台账里登记的项目（A3=①），
 * 不扫描目录里的其它 md；点「移到回收站」才真正执行（A4=a）。
 * 清理成功的项由 module.js 从台账移除，本弹窗当场刷新条数。
 *
 * 本文件只负责界面：勾选状态、按钮禁用、列表重绘、结果区输出。
 * 「哪些该清、清完剩什么、文案怎么写」全部交给 model.summarize 算。
 */
(function (root) {
  'use strict';
  var el = root.WBOverlay.el;
  var O = root.WBOverlay;
  var M = root.WBProjectModel;


  /** 勾选键与结算键同源：路径口径只在 model.pathKey 一处 */
  function itemKey(o) {
    return M.orphanKey(o);
  }

  /**
   * @param {{orphans:Array, onRemoved?:Function}} opts
   */
  function open(opts) {
    var options = opts || {};
    var orphans = (Array.isArray(options.orphans) ? options.orphans : []).slice();
    var selected = {};
    orphans.forEach(function (o) {
      selected[itemKey(o)] = true;
    });

    var body = el('div', 'sf-body proj-clean');
    body.appendChild(
      el(
        'p',
        'sf-hint',
        '清理「删除标签时留下的失效索引记录」：先按记录尝试把旧索引文件移到系统回收站（文件本来就不在也算清理成功），目录里的其它文件不会被动。'
      )
    );

    var listBox = el('div', 'proj-clean-list');
    body.appendChild(listBox);

    var status = el('div', 'proj-clean-status');
    body.appendChild(status);

    function renderList() {
      listBox.innerHTML = '';
      if (!orphans.length) {
        listBox.appendChild(el('div', 'proj-clean-empty', '没有需要清理的残留索引'));
        return;
      }
      orphans.forEach(function (o) {
        var key = itemKey(o);
        var row = el('label', 'proj-clean-row');
        var box = el('input');
        box.type = 'checkbox';
        box.checked = !!selected[key];
        box.addEventListener('change', function () {
          selected[key] = box.checked;
        });

        var info = el('div', 'proj-clean-info');
        info.appendChild(el('div', 'proj-clean-index', M.mdFileName(o.index)));
        info.appendChild(el('div', 'proj-clean-path', o.path || ''));
        info.appendChild(el('div', 'proj-clean-time', '删除于 ' + (M.formatDateTime(o.removedAt) || '—')));

        row.appendChild(box);
        row.appendChild(info);
        listBox.appendChild(row);
      });
    }

    var dialog = O.ui.openDialog({
      title: '清理失效索引',
      body: body,
      width: 560,
      footer: [
        {
          label: '取消',
          onClick: function () {
            dialog.close();
          },
        },
        {
          label: '移到回收站',
          danger: true,
          onClick: function () {
            run(this);
          },
        },
      ],
    });

    function setStatus(text, kind) {
      status.textContent = text || '';
      status.dataset.kind = kind || '';
    }

    function run(btn) {
      var targets = orphans.filter(function (o) {
        return !!selected[itemKey(o)];
      });
      if (!targets.length) {
        setStatus('请先勾选要清理的索引文件', 'warn');
        return;
      }
      var bridge = window.wbProject;
      if (!bridge) {
        setStatus('文件接口未就绪，无法清理', 'error');
        return;
      }

      btn.disabled = true;
      setStatus('正在清理…', 'busy');

      var selectedKeys = targets.map(itemKey);
      var outcomes = [];

      function step(i) {
        if (i >= targets.length) {
          finish();
          return;
        }
        var o = targets[i];
        var key = itemKey(o);
        // 不再自己拼绝对路径：只给目录 + 索引名，主进程校验归属后动手
        Promise.resolve(bridge.trashIndex(o.path, o.index)).then(
          function (res) {
            outcomes.push({ key: key, ok: !!(res && res.ok), missing: !!(res && res.missing), error: (res && res.error) || '' });
            step(i + 1);
          },
          function (err) {
            outcomes.push({ key: key, ok: false, missing: false, error: (err && err.message) || '' });
            step(i + 1);
          }
        );
      }

      function finish() {
        btn.disabled = false;
        var summary = M.summarize(orphans, selectedKeys, outcomes);
        var removed = orphans.filter(function (o) {
          return summary.remaining.indexOf(o) === -1;
        });
        orphans = summary.remaining;
        removed.forEach(function (o) {
          delete selected[itemKey(o)];
        });
        renderList();

        if (removed.length && typeof options.onRemoved === 'function') {
          try {
            options.onRemoved(removed);
          } catch (e) {
            console.error('[project] 台账更新失败', e);
          }
        }

        setStatus(summary.statusText, summary.failed.length ? 'error' : 'ok');
        if (!summary.failed.length) return;

        var detail = el('div', 'proj-clean-fail');
        summary.failed.forEach(function (f) {
          detail.appendChild(
            el('div', 'proj-clean-fail-row', M.joinPath(f.orphan.path, M.mdFileName(f.orphan.index)) + ' · ' + f.errorText)
          );
        });
        listBox.appendChild(detail);
      }

      step(0);
    }

    renderList();
    if (!orphans.length) setStatus('', '');
    return dialog;
  }

  root.WBProjectCleanup = { open: open };
})(window);
