/**
 * 首页 · 空状态
 * ---------------------------------------------------------------
 * 项目被全部删光时（工作台允许 0 个项目），首页没有可画的数据：
 * 面板必须整体隐藏，不能留着上一个项目的旧画面，改成一张「还没有项目」的卡片。
 *
 * 单独成文件是因为 home/module.js 已在行数基线上（只许降），
 * 这里只暴露 toggle(host, project) 供 renderAll 调一次。
 */
(function (root) {
  'use strict';
  var H = (root.WBHome = root.WBHome || {});
  var card = null;

  function build() {
    var wrap = document.createElement('div');
    wrap.className = 'proj-empty mod-home-empty';
    wrap.innerHTML = [
      '<div class="proj-empty-card">',
      '  <h2>还没有项目</h2>',
      '  <p>首页的工作流属于某个项目。到「项目管理」新建一个，或在顶部项目标签里切换。</p>',
      '</div>',
    ].join('');
    return wrap;
  }

  /** @param {Element} host 模块容器 @param {object|null} project 当前项目 */
  function toggle(host, project) {
    if (!host) return;
    var empty = !project;
    host.classList.toggle('is-empty-project', empty);
    if (!empty) {
      if (card) card.hidden = true;
      return;
    }
    // 卸载时容器被清空，卡片引用会失效：检查是否还在文档里再复用
    if (!card || !card.isConnected) {
      card = build();
      host.appendChild(card);
    }
    card.hidden = false;
  }

  H.emptyState = { toggle: toggle };
})(window);
