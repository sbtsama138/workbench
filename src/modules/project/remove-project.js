/**
 * 项目管理 · 删除当前项目（第三步：档案二选一 + 处理其他项目对它的参考）
 * ---------------------------------------------------------------
 * 只删工作台数据与文件档案记录，不碰磁盘上的项目文件夹：
 *   - 「保留档案」：文件版本记录标为已删除项目，之后可在「文件与版本」里单独清理；
 *   - 「一并移除」：删掉该项目的文件版本记录与只被它用到的副本（别的项目共用的副本保留）；
 *   - 其他项目指向它的「项目参考」：删除前选择一并移除，或保留为失效提示；
 *   - 确认框必须原样敲出项目名，且档案处理方式必须明确选一项（不设含糊默认）。
 */
(function (root) {
  'use strict';
  var el = root.WBOverlay.el;

  function deps() {
    return {
      storage: root.Workbench && root.Workbench.storage,
      overlay: root.WBOverlay,
      dialogs: root.WBProjectDialogs,
      model: root.WBProjectModel,
    };
  }
  function refsTo(data, id) {
    var out = [];
    (Array.isArray(data.projects) ? data.projects : []).forEach(function (p) {
      if (!p || p.id === id || !Array.isArray(p.refs)) return;
      var hit = p.refs.filter(function (r) { return r && (r.kind || 'project') === 'project' && r.targetId === id; });
      if (hit.length) out.push({ id: p.id, name: p.name || '未命名项目', count: hit.length });
    });
    return out;
  }
  function radioRow(name, value, title, desc) {
    var label = el('label', 'del-choice');
    var input = el('input');
    input.type = 'radio';
    input.name = name;
    input.value = value;
    label.appendChild(input);
    var text = el('span', 'del-choice-text');
    text.appendChild(el('b', null, title));
    text.appendChild(el('span', 'del-choice-desc', desc));
    label.appendChild(text);
    return { label: label, input: input };
  }

  function run() {
    var d = deps();
    if (!d.storage || !d.overlay || !d.dialogs || !d.model) {
      console.error('[project] 删除项目所需依赖未加载');
      return;
    }
    var data = d.storage.get ? d.storage.get() : null;
    var project = d.storage.activeProject();
    if (!project) {
      d.dialogs.message({ title: '没有可删除的项目', text: '当前没有选中任何项目。' });
      return;
    }
    var name = project.name || '未命名项目';
    var id = project.id;
    var rootPath = project.rootPath || '';
    var usedBy = refsTo(data || {}, id);

    var body = el('div', 'sf-body');
    body.appendChild(el('p', 'del-lead', '删除后工作台里关于「' + name + '」的数据无法恢复；磁盘上的项目文件夹与文件不会被动。'));

    var archiveTitle = el('div', 'del-field-label', '文件版本档案怎么处理（必选）');
    body.appendChild(archiveTitle);
    var keepRad = radioRow('del-archive', 'keep', '保留档案（之后可在资料库清理）', '文件版本记录保留并标为「已删除项目」，只被它用到的副本也先留着；稍后到「资料库 → 项目文件 → 全部文件与版本」里点「清理已删项目档案」再删。');
    var purgeRad = radioRow('del-archive', 'purge', '一并移除（删干净）', '删掉这个项目的文件版本记录，以及只被它用到的文件副本；别的项目共用的副本不删。');
    body.appendChild(keepRad.label);
    body.appendChild(purgeRad.label);

    var refChoice = '';
    if (usedBy.length) {
      body.appendChild(el('div', 'del-field-label', '其他项目里指向它的项目参考（必选）'));
      body.appendChild(el('p', 'del-safe', '有 ' + usedBy.length + ' 个项目参考了它：' + usedBy.map(function (u) { return u.name + '（' + u.count + ' 条）'; }).join('、') + '。'));
      var removeRad = radioRow('del-refs', 'remove', '一并移除这些参考', '删掉其他项目里指向它的参考条目，关系抽屉里不再出现失效条目。');
      var keepRefRad = radioRow('del-refs', 'keep', '保留为失效提示', '保留这些参考条目，关系抽屉与记忆宫殿里会显示「已删除项目」提醒你后续手动处理。');
      body.appendChild(removeRad.label);
      body.appendChild(keepRefRad.label);
    }

    var input = el('input', 'del-input');
    input.type = 'text';
    input.spellcheck = false;
    input.placeholder = name;
    input.setAttribute('aria-label', '输入项目名以确认删除');
    var field = el('div', 'del-field');
    field.appendChild(el('label', 'del-field-label', '请输入项目名「' + name + '」确认'));
    field.appendChild(input);
    body.appendChild(field);
    body.appendChild(
      el('p', 'del-safe', rootPath ? '磁盘目录原样保留：' + rootPath + '（里面的文件不会被删除）' : '这个项目还没有绑定目录，磁盘上没有需要处理的东西。')
    );

    var dialog = d.overlay.ui.openDialog({
      title: '删除项目',
      body: body,
      width: 580,
      footer: [
        { label: '取消', onClick: function () { dialog.close(); } },
        { label: '删除', danger: true, onClick: submit },
      ],
    });
    var delBtn = dialog.footer.querySelector('.btn.is-danger');
    var busy = false;
    var archiveMode = '';
    var refsMode = '';
    function typed() { return String(input.value || '').trim() === String(name).trim(); }
    function ready() {
      return !busy && typed() && !!archiveMode && (!usedBy.length || !!refsMode);
    }
    function sync() { if (delBtn) delBtn.disabled = !ready(); }
    function onRadio(e) {
      var t = e.target;
      if (!t || t.type !== 'radio') return;
      if (t.name === 'del-archive') archiveMode = t.value;
      if (t.name === 'del-refs') refsMode = t.value;
      sync();
    }
    body.addEventListener('change', onRadio);
    sync();
    input.addEventListener('input', sync);
    setTimeout(function () { input.focus(); }, 0);

    function finishMessage() {
      var detail = rootPath ? '磁盘目录未改动：\n' + rootPath : '该项目没有绑定目录。';
      detail += '\n文件版本档案：' + (archiveMode === 'keep' ? '已保留并标为「已删除项目」，可在「文件与版本」里清理' : '已一并移除（共用的副本保留）');
      if (usedBy.length) detail += '\n其他项目的参考：' + (refsMode === 'remove' ? '已一并移除' : '已保留为失效提示');
      d.dialogs.message({ title: '项目已删除', text: '「' + name + '」在工作台里的数据已清空。', detail: detail });
    }

    function submit() {
      if (!ready()) return;
      busy = true;
      sync();
      d.storage
        .update(
          function (draft) {
            d.model.removeProject(draft, id);
            if (usedBy.length && refsMode === 'remove') {
              (draft.projects || []).forEach(function (p) {
                if (!p || !Array.isArray(p.refs)) return;
                p.refs = p.refs.filter(function (r) { return !(r && (r.kind || 'project') === 'project' && r.targetId === id); });
              });
            }
          },
          { source: 'project:delete' }
        )
        .then(
          function (res) {
            dialog.close();
            if (!res || !res.ok) {
              d.dialogs.message({ title: '删除失败', text: '工作台数据没有变化，可以再试一次。', detail: (res && res.error) || '未知错误' });
              return;
            }
            var assets = root.wbAssets;
            var task = null;
            if (assets && typeof assets.markProjectDeleted === 'function' && archiveMode === 'keep') task = assets.markProjectDeleted(id);
            else if (assets && typeof assets.purgeProject === 'function' && archiveMode === 'purge') task = assets.purgeProject(id);
            Promise.resolve(task).then(
              function (ar) {
                if (ar && ar.ok === false) {
                  d.dialogs.message({ title: '项目已删除，但文件档案没处理成功', text: (ar && ar.error) || '可以稍后到「文件与版本」里再处理。' });
                } else {
                  finishMessage();
                }
              },
              function () { finishMessage(); }
            );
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
