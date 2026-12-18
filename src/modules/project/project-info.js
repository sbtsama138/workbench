/**
 * 项目管理 · 项目信息入口（主机厂 + 手动状态）
 * ---------------------------------------------------------------
 * 弹窗在 project/dialogs.js（openProjectInfoDialog）；这里负责取当前项目、
 * 收集现有主机厂做输入建议、保存时只走 storage.update（不直接写盘）。
 * 入口挂在顶部项目下拉的「项目信息…」；首页左侧导航栏随 store:changed 自动刷新。
 */
(function (root) {
  'use strict';
  var WB = root.Workbench;
  var D = root.WBProjectDialogs;
  var NM = root.WBHomeProjectNavModel;

  function open() {
    if (!WB || !WB.storage || !D) return;
    var data = WB.storage.get() || {};
    var list = Array.isArray(data.projects) ? data.projects : [];
    var project = null;
    for (var i = 0; i < list.length; i++) {
      if (list[i] && list[i].id === data.activeProjectId) {
        project = list[i];
        break;
      }
    }
    if (!project) {
      D.message({ title: '请先新建项目' });
      return;
    }
    var customers = [];
    list.forEach(function (p) {
      var c = NM ? NM.cleanCustomer(p && p.customer) : String((p && p.customer) || '').trim();
      if (c && customers.indexOf(c) === -1) customers.push(c);
    });
    D.openProjectInfoDialog({
      project: project,
      customers: customers,
      onSubmit: function (val) {
        WB.storage
          .update(
            function (draft) {
              var target = null;
              (draft.projects || []).forEach(function (p) {
                if (p && p.id === project.id) target = p;
              });
              if (!target) throw new Error('项目不存在');
              target.customer = NM ? NM.cleanCustomer(val && val.customer) : String((val && val.customer) || '').trim();
              target.status = NM ? NM.normalizeStatus(val && val.status) : val && val.status === 'done' ? 'done' : val && val.status === 'archived' ? 'archived' : 'doing';
            },
            { source: 'project:info' }
          )
          .then(
            function (res) {
              if (res && !res.ok) D.message({ title: '保存失败', text: res.error || '未知错误' });
            },
            function (err) {
              D.message({ title: '保存失败', text: (err && err.message) || '未知错误' });
            }
          );
      },
    });
  }

  root.WBProjectInfo = { open: open };
})(window);
