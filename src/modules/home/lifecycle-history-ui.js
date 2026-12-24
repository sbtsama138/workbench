/**
 * 首页 · 交付物 / 标记详情块（完成情况 + 改期记录；纯 DOM，不读写 storage）
 * 只给 lifecycle-dialogs.js 的编辑弹窗用：historyBlock(item, kind, plannedDate, today) → Node
 */
(function (root) {
  'use strict';
  var LM = root.WBLifecycleModel;
  var REC = root.WBLifecycleRecord;

  function el(tag, cls, text) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function historyBlock(item, kind, plannedDate, today) {
    if (!REC || !item) return null;
    var done = item.status === 'done' || item.done === true;
    var info = REC.completionOf(plannedDate, done, item.doneAt, today || LM.todayStr());
    var box = el('div', 'lc-hist');
    box.appendChild(el('div', 'lc-hist-title', '完成情况'));
    var line = el('div', 'lc-hist-line');
    line.appendChild(el('span', 'lc-hist-plan', '计划 ' + (plannedDate || '—')));
    var text = info.label;
    if (done) {
      var when = REC.formatDateTime(item.doneAt);
      if (when) text = when + ' · ' + info.label;
    }
    var tone = info.state === 'done' ? (info.onTime === false ? 'late' : 'ok') : info.state;
    line.appendChild(el('span', 'lc-hist-result is-' + tone, text));
    box.appendChild(line);
    var list = REC.normalizeReschedules(item.reschedules, kind);
    box.appendChild(el('div', 'lc-hist-title', '改期记录（' + list.length + '）'));
    if (!list.length) {
      box.appendChild(el('div', 'lc-hist-empty', '暂无改期记录'));
    } else {
      var ul = el('div', 'lc-hist-list');
      list.slice().reverse().forEach(function (r) {
        ul.appendChild(el('div', 'lc-hist-item', REC.describeRecord(r, kind)));
      });
      box.appendChild(ul);
    }
    return box;
  }

  root.WBLifecycleHistoryUI = { historyBlock: historyBlock };
})(window);
