/**
 * 设置页 · 恢复默认（确认弹窗 + 向主进程取默认目录树种子）
 * ---------------------------------------------------------------
 * 渲染层拿不到 assets 里的模板 dirs，恢复默认时通过 wbProject.defaultTreeSeed()
 * 取 Default 种子树；确认后只交给设置页模块重置草稿，点保存才落盘。
 */
(function (root) {
  'use strict';

  function create(opts) {
    var o = opts || {};

    function loadDefaultTrees() {
      var bridge = window.wbProject;
      var job =
        bridge && typeof bridge.defaultTreeSeed === 'function'
          ? Promise.resolve(bridge.defaultTreeSeed())
          : Promise.reject(new Error('文件接口未就绪'));
      return job.then(function (res) {
        var seed = res && res.ok && res.seed ? res.seed : null;
        if (!seed || !Array.isArray(seed.dirs) || !seed.dirs.length) throw new Error('默认目录树不可用');
        var TM = root.WBTreeModel;
        var st = TM ? TM.defaultState(seed) : null;
        if (!st || !st.trees.length) throw new Error('默认目录树不可用');
        return st;
      });
    }

    function run() {
      loadDefaultTrees().then(
        function (st) {
          if (typeof o.onDefaults === 'function') o.onDefaults(st);
        },
        function (err) {
          if (typeof o.onError === 'function') o.onError((err && err.message) || '未知错误');
        }
      );
    }

    function open() {
      var O = root.WBOverlay;
      var body = document.createElement('div');
      body.className = 'sf-body';
      var p = document.createElement('p');
      p.className = 'sf-hint';
      p.textContent =
        '将把工作台名称、外观（恢复 A 晨雾蓝灰 · 浅色）、新建项目预设恢复为默认值，并清空所有自定义目录树（只保留默认的 Default 目录树）。这些改动在点「保存」后才生效。';
      body.appendChild(p);
      var dialog = O.ui.openDialog({
        title: '恢复默认设置',
        body: body,
        width: 460,
        footer: [
          { label: '取消', onClick: function () { dialog.close(); } },
          { label: '恢复默认', danger: true, onClick: function () { dialog.close(); run(); } },
        ],
      });
    }

    return { open: open };
  }

  root.WBDefaultReset = { create: create };
})(window);
