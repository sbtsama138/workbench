/**
 * 工作流卡片 · 阶段名称字号自适应
 * ---------------------------------------------------------------
 * 需求：名称区至少占卡片 40% 的区域，字号随名字长度自适应，
 *       左右撑满（保留内边距），最多两行。
 *
 * 为什么独立成文件而不改 canvas.js：canvas.js 已顶行数基线（1015，只降不升）。
 * 这里用 MutationObserver 监听画布节点的增删，节点被重建（canvas.js 每次同步都会重建）
 * 后自动补算字号，与 canvas.js 零耦合。
 *
 * 与其他文件的契约（改任一处都要同步）：
 *   - appearance.css 的 .mm-title line-height = RATIO
 *   - appearance.css 的 .mm-title min-height = BAND（40%）
 */
(function (root) {
  'use strict';
  var H = (root.WBHome = root.WBHome || {});

  var MIN_PX = 12;
  var MAX_PX = 30;
  var RATIO = 1.28;
  var BAND = 0.4;
  var SWEEP_DELAY = 60;
  var STACK = '"Microsoft YaHei UI","Microsoft YaHei","PingFang SC","Noto Sans SC",system-ui,sans-serif';

  var measure = null;
  var timer = 0;
  var observer = null;

  function widthOf(text, size) {
    if (!measure) measure = document.createElement('canvas').getContext('2d');
    measure.font = '700 ' + size + 'px ' + STACK;
    return measure.measureText(text).width;
  }

  /** 单张卡片：从可用高度的上限往下试，取第一个「≤2 行且不超出名称区」的字号 */
  function fitNode(node) {
    if (!node || node.nodeType !== 1) return;
    var title = node.querySelector('.mm-title');
    var inner = node.querySelector('.cv-inner');
    if (!title || !inner) return;

    var cs = root.getComputedStyle(inner);
    var padX = (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0);
    var padY = (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0);
    var availW = inner.clientWidth - padX - 2;
    var bandH = (inner.clientHeight - padY) * BAND;
    var name = (title.textContent || '').trim();

    if (!name || availW < 24 || bandH < 16) {
      title.style.fontSize = '';
      return;
    }

    var ceiling = Math.min(MAX_PX, Math.floor(bandH / RATIO));
    var picked = MIN_PX;
    for (var size = ceiling; size >= MIN_PX; size--) {
      var lines = Math.max(1, Math.ceil(widthOf(name, size) / availW));
      if (lines <= 2 && lines * RATIO * size <= bandH + 0.5) {
        picked = size;
        break;
      }
    }
    title.style.fontSize = picked + 'px';
  }

  function sweep() {
    var nodes = document.querySelectorAll('.cv-node');
    for (var i = 0; i < nodes.length; i++) {
      fitNode(nodes[i]);
      // 固定标签的角标交给 fixed-stages.js：它按阶段名判定，判定规则只写一份
      if (H.fixedStages) H.fixedStages.markNode(nodes[i]);
    }
  }

  function schedule() {
    if (timer) return;
    timer = setTimeout(function () {
      timer = 0;
      sweep();
    }, SWEEP_DELAY);
  }

  function start() {
    if (observer || !document.body) return;
    observer = new MutationObserver(schedule);
    observer.observe(document.body, { childList: true, subtree: true });
    root.addEventListener('resize', schedule);
    schedule();
  }

  function stop() {
    if (observer) observer.disconnect();
    observer = null;
    if (timer) clearTimeout(timer);
    timer = 0;
    root.removeEventListener('resize', schedule);
  }

  H.cardFit = { fitNode: fitNode, sweep: sweep, start: start, stop: stop };

  start();
})(window);
