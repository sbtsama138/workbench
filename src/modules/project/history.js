/**
 * 项目管理 · 查看历史
 * ---------------------------------------------------------------
 * 现读（不缓存）标签对应的 md，解析一级标题，按日期聚合：
 *   2026-12-09（3 条）  → 点开显示「时间 + 文件名」
 * 空文件 → 暂无记录；读不到 → 无法读取索引文件 + 路径 + 重建入口。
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

  function open(opts) {
    var options = opts || {};
    var tag = options.tag || {};
    var mdPath = M.joinPath(tag.path, M.mdFileName(tag.index));

    var body = el('div', 'proj-hist');
    body.appendChild(el('p', 'sf-hint', '索引文件：' + mdPath));

    var listBox = el('div', 'proj-hist-list');
    body.appendChild(listBox);

    var dialog = O.ui.openDialog({
      title: '查看历史 · ' + (tag.name || tag.index || ''),
      body: body,
      width: 540,
      footer: [
        {
          label: '关闭',
          onClick: function () {
            dialog.close();
          },
        },
      ],
    });

    function load() {
      listBox.innerHTML = '';
      listBox.appendChild(el('div', 'proj-hist-empty', '正在读取…'));

      var bridge = window.wbProject;
      if (!bridge) {
        renderError('文件接口未就绪');
        return;
      }

      Promise.resolve(bridge.readHistory(tag.path, tag.index)).then(
        function (res) {
          if (!res || !res.ok) {
            renderError((res && res.error) || '');
            return;
          }
          var entries = Array.isArray(res.entries) ? res.entries : [];
          if (!entries.length) {
            listBox.innerHTML = '';
            listBox.appendChild(el('div', 'proj-hist-empty', '暂无记录'));
            return;
          }
          renderGroups(M.groupByDate(entries));
        },
        function (err) {
          renderError((err && err.message) || '');
        }
      );
    }

    function renderGroups(groups) {
      listBox.innerHTML = '';
      groups.forEach(function (g) {
        var item = el('div', 'proj-hist-group');
        var head = el('button', 'proj-hist-date');
        head.type = 'button';
        var label = g.date ? g.date + '（' + g.count + ' 条）' : '未标注日期（' + g.count + ' 条）';
        head.appendChild(el('span', 'proj-hist-date-text', label));
        head.appendChild(el('span', 'proj-hist-caret', '▸'));

        var detail = el('div', 'proj-hist-detail');
        detail.hidden = true;
        g.items.forEach(function (entry) {
          var row = el('div', 'proj-hist-row');
          row.appendChild(el('span', 'proj-hist-time', entry.time || '—'));
          row.appendChild(el('span', 'proj-hist-file', entry.title || ''));
          detail.appendChild(row);
        });

        O.pressClick(head, function () {
          detail.hidden = !detail.hidden;
          item.classList.toggle('is-open', !detail.hidden);
        });

        item.appendChild(head);
        item.appendChild(detail);
        listBox.appendChild(item);
      });
    }

    function renderError(reason) {
      listBox.innerHTML = '';
      var box = el('div', 'proj-hist-err');
      box.appendChild(el('div', 'proj-hist-err-title', '无法读取索引文件'));
      box.appendChild(el('div', 'proj-hist-path', mdPath));
      if (reason) box.appendChild(el('div', 'proj-hist-reason', String(reason)));

      var retry = el('button', 'btn btn-sm', '重新创建空的索引文件');
      retry.type = 'button';
      retry.addEventListener('click', function () {
        var bridge = window.wbProject;
        if (!bridge) return;
        Promise.resolve(bridge.ensureIndex(tag.path, tag.index)).then(
          function (res) {
            if (res && res.ok) {
              load();
              return;
            }
            var msg = el('div', 'proj-hist-reason', '创建失败：' + ((res && res.error) || '未知错误'));
            box.appendChild(msg);
          },
          function (err) {
            box.appendChild(el('div', 'proj-hist-reason', '创建失败：' + ((err && err.message) || '未知错误')));
          }
        );
      });
      box.appendChild(retry);
      listBox.appendChild(box);
    }

    load();
    return dialog;
  }

  root.WBProjectHistory = { open: open };
})(window);
