/**
 * 项目管理 · 查看历史（归档记录）
 * ---------------------------------------------------------------
 * 归档记录现在存在工作台数据库 project.archiveLog 里（拖文件归档时记一条；
 * 升级时从旧标签目录 md 收编进来）。不再读磁盘 md，也不再提供「重建空的索引文件」。
 *   - 按日期聚合：2026-12-09（3 条） → 点开显示「时间 + 文件名」
 *   - 数据库里没有记录 → 暂无记录
 */
(function (root) {
  'use strict';
  var el = root.WBOverlay.el;
  var O = root.WBOverlay;
  var M = root.WBProjectModel;

  function storage() {
    return root.Workbench && root.Workbench.storage;
  }
  function currentProject() {
    var st = storage();
    return st && typeof st.activeProject === 'function' ? st.activeProject() : null;
  }
  function entriesOfTag(project, tag) {
    var list = project && Array.isArray(project.archiveLog) ? project.archiveLog : [];
    var wantKey = M.pathKey(tag.path) + '|' + String(tag.index || '');
    return list.filter(function (e) {
      if (!e || typeof e !== 'object') return false;
      if (e.tagId && tag.id && e.tagId === tag.id) return true;
      if (e.tagId) return false;
      return M.pathKey(e.path) + '|' + String(e.index || '') === wantKey;
    });
  }

  function open(opts) {
    var options = opts || {};
    var tag = options.tag || {};
    var mdPath = M.joinPath(tag.path, M.mdFileName(tag.index));

    var body = el('div', 'proj-hist');
    body.appendChild(el('p', 'sf-hint', '归档记录保存在工作台数据库里；标签目录：' + (tag.path || '—')));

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

    function load() {
      listBox.innerHTML = '';
      var project = currentProject();
      if (!project) {
        listBox.appendChild(el('div', 'proj-hist-empty', '暂无记录'));
        return;
      }
      var list = entriesOfTag(project, tag).map(function (e) {
        return {
          date: e.date || '',
          time: e.time || '',
          title: e.fileName || '',
          at: e.at || '',
          extra: e.extra || '',
        };
      });
      if (!list.length) {
        listBox.appendChild(el('div', 'proj-hist-empty', '暂无记录'));
        return;
      }
      list.sort(function (a, b) {
        return String(b.at || '').localeCompare(String(a.at || ''));
      });
      renderGroups(M.groupByDate(list));
    }

    load();
    return dialog;
  }

  root.WBProjectHistory = { open: open };
})(window);
