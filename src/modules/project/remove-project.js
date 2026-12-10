/**
 * 项目管理 · 删除当前项目
 * ---------------------------------------------------------------
 * 只删工作台数据（projects 里那一项及其标签/字段/索引记录），
 * **不碰磁盘**：不调用 wbProject 的任何文件接口，rootPath 下的目录与索引 md 原样保留。
 *
 * 为什么单独一个文件：project/module.js 已在行数基线上（只许降），
 * 删除流程放进来只会把基线抬高，所以由 projectbar 直接调 run()，
 * 删除后的界面刷新交给 storage 的 store:changed 广播（两个模块都订阅了）。
 *
 * 两道闸：
 *   1. 确认框默认焦点在「取消」，且必须原样敲出项目名，删除键才可点；
 *   2. 写盘失败时如实报错，不谎报成功（storage.update 只认抛错，不认返回值）。
 */
(function (root) {
  'use strict';

  function el(tag, cls, text) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function deps() {
    return {
      storage: root.Workbench && root.Workbench.storage,
      overlay: root.WBOverlay,
      dialogs: root.WBProjectDialogs,
      model: root.WBProjectModel,
    };
  }

  function run() {
    var d = deps();
    if (!d.storage || !d.overlay || !d.dialogs || !d.model) {
      console.error('[project] 删除项目所需依赖未加载');
      return;
    }

    var project = d.storage.activeProject();
    if (!project) {
      d.dialogs.message({ title: '没有可删除的项目', text: '当前没有选中任何项目。' });
      return;
    }

    var name = project.name || '未命名项目';
    var id = project.id;
    var rootPath = project.rootPath || '';

    var body = el('div', 'sf-body');
    body.appendChild(el('p', 'del-lead', '删除后无法撤销。工作台里关于「' + name + '」的全部数据都会消失。'));
    var list = el('ul', 'del-list');
    ['阶段、字段以及它们的内容', '标签绑定、三块版块的排序偏好', '失效索引记录'].forEach(function (t) {
      list.appendChild(el('li', '', t));
    });
    body.appendChild(list);
    body.appendChild(
      el(
        'p',
        'del-safe',
        rootPath
          ? '磁盘上的东西不会被动：' + rootPath + ' 以及里面的文件和索引 md 都原样保留，只是这个工作台不再管理它们。'
          : '这个项目还没有绑定目录，磁盘上没有需要处理的东西。'
      )
    );

    var input = el('input', 'del-input');
    input.type = 'text';
    input.spellcheck = false;
    input.placeholder = name;
    input.setAttribute('aria-label', '输入项目名以确认删除');
    var field = el('div', 'del-field');
    field.appendChild(el('label', 'del-field-label', '请输入项目名「' + name + '」确认'));
    field.appendChild(input);
    body.appendChild(field);

    var dialog = d.overlay.ui.openDialog({
      title: '删除项目',
      body: body,
      width: 520,
      footer: [
        {
          label: '取消',
          onClick: function () {
            dialog.close();
          },
        },
        { label: '删除', danger: true, onClick: submit },
      ],
    });

    var delBtn = dialog.footer.querySelector('.btn.is-danger');
    var busy = false;
    function typed() {
      return String(input.value || '').trim() === String(name).trim();
    }
    function sync() {
      if (delBtn) delBtn.disabled = busy || !typed();
    }
    sync();
    input.addEventListener('input', sync);
    setTimeout(function () {
      input.focus();
    }, 0);

    function submit() {
      if (busy || !typed()) return;
      busy = true;
      sync();
      d.storage
        .update(
          function (draft) {
            d.model.removeProject(draft, id);
          },
          { source: 'project:delete' }
        )
        .then(
          function (res) {
            dialog.close();
            if (!res || !res.ok) {
              d.dialogs.message({
                title: '删除失败',
                text: '工作台数据没有变化，可以再试一次。',
                detail: (res && res.error) || '未知错误',
              });
              return;
            }
            d.dialogs.message({
              title: '项目已删除',
              text: '「' + name + '」在工作台里的数据已清空。',
              detail: rootPath ? '磁盘目录未改动：\n' + rootPath : '该项目没有绑定目录。',
            });
          },
          function (err) {
            dialog.close();
            d.dialogs.message({ title: '删除失败', text: '工作台数据没有变化。', detail: (err && err.message) || '未知错误' });
          }
        );
    }
  }

  if (root) root.WBProjectRemove = { run: run };
})(window);
