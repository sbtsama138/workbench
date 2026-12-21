/**
 * 知识库模块（knowledge）
 * ---------------------------------------------------------------
 * 左侧导航「知识库」页：设置知识库文件夹、查看 Obsidian 与同步状态、立即同步、
 * 打开知识库/项目笔记、查看与维护项目间参考关系。
 * 数据写入只走 storage.update()（参考关系）；笔记生成与打开全部经 core/knowledge-bridge.js
 * 转主进程（lib/knowledge-manager.js），页面本身不直接碰文件。
 */
(function (root) {
  'use strict';
  var WB = root.Workbench;
  var O = root.WBOverlay;
  var KM = root.WBKnowledgeModel;
  var LM = root.WBLifecycleModel;
  var AL = root.WBLifecycleAlerts;
  var D = root.WBKnowledgeDialogs;

  var ctx = null;
  var rootEl = null;
  var bridge = null;
  var unsub = null;
  var clickHandler = null;
  var changeHandler = null;
  var localError = '';
  var localHint = '';
  var renderTimer = null;

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  }
  function esc(v) {
    return String(v === undefined || v === null ? '' : v).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function pad2(n) {
    return (n < 10 ? '0' : '') + n;
  }
  function fmtTime(ts) {
    var n = Number(ts);
    if (!n) return '尚未同步';
    var d = new Date(n);
    if (isNaN(d.getTime())) return '尚未同步';
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) + ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes());
  }
  function data() {
    return ctx && ctx.storage && ctx.storage.get ? ctx.storage.get() : null;
  }
  function projectName(id) {
    var list = (data() && data().projects) || [];
    for (var i = 0; i < list.length; i++) if (list[i] && list[i].id === id) return list[i].name || '未命名项目';
    return '';
  }
  function projectStatusLabel(p) {
    var d = data() || {};
    var lc = LM ? LM.normalizeLifecycle(p && p.lifecycle, d.settings && d.settings.template16949) : null;
    return KM.statusLabel(AL && lc ? AL.projectStatus(lc) : 'doing');
  }
  function findRef(sourceId, refId) {
    var list = (data() && data().projects) || [];
    for (var i = 0; i < list.length; i++) {
      if (!list[i] || list[i].id !== sourceId) continue;
      var refs = KM.refsOf(list[i]);
      for (var j = 0; j < refs.length; j++) if (refs[j].id === refId) return { project: list[i], ref: refs[j] };
    }
    return null;
  }
  function setError(msg) {
    localError = msg || '';
  }
  function setHint(msg) {
    localHint = msg || '';
  }
  function showMessage(title, text) {
    if (O && O.ui) O.ui.message({ title: title, text: text || '' });
  }
  function scheduleRender() {
    if (renderTimer) return;
    renderTimer = setTimeout(function () {
      renderTimer = null;
      render();
    }, 0);
  }

  function statusHtml(st) {
    var cfg = st.config || {};
    var obs = st.obsidian || {};
    var html = '';
    if (localError) html += '<div class="kn-warn is-error">' + esc(localError) + '</div>';
    if (localHint) html += '<div class="kn-warn">' + esc(localHint) + '</div>';
    if (!cfg.vaultPath) {
      html +=
        '<div class="kn-setup">' +
        '<div class="kn-setup-title">先设置知识库文件夹</div>' +
        '<p class="kn-setup-text">选择一个空文件夹或已有的 Obsidian 仓库。工作台会在里面自动生成每个项目的总览、检查表、参考资料和经验总结模板；你在 Obsidian 里写的笔记不会被覆盖。</p>' +
        '<div class="kn-setup-foot"><button class="btn btn-primary" type="button" data-act="choose-vault">选择知识库文件夹</button>' +
        '<span class="kn-muted">Obsidian：' + (obs.found ? '已检测到' : '未检测到（不影响生成笔记）') + '</span></div>' +
        '</div>';
      return html;
    }
    var registered = !!st.vaultRegistered;
    var result = st.lastResult;
    var badges =
      '<span class="kn-badge ' + (obs.found ? 'is-ok' : 'is-warn') + '">' + (obs.found ? 'Obsidian 已检测到' : '未检测到 Obsidian') + '</span>' +
      '<span class="kn-badge ' + (registered ? 'is-ok' : 'is-warn') + '">' + (registered ? '仓库已登记' : '仓库待登记') + '</span>';
    var phase = st.phase === 'syncing' ? '<span class="kn-muted">正在同步…</span>' : '<span class="kn-muted">上次同步：' + esc(fmtTime(cfg.lastSyncAt)) + '</span>';
    html +=
      '<div class="kn-status-main">' +
      '<div class="kn-status-line"><span class="kn-label">知识库位置</span><code class="kn-path">' + esc(cfg.vaultPath) + '</code></div>' +
      '<div class="kn-status-line kn-status-meta">' + badges + phase + '</div>' +
      (obs.found ? '' : '<div class="kn-warn">未检测到 Obsidian：笔记仍会生成到上面的文件夹；安装 Obsidian 后可手动用「打开文件夹作为仓库」打开它。</div>') +
      (obs.found && !registered
        ? '<div class="kn-warn">还没把这个文件夹登记到 Obsidian。请关闭 Obsidian 后点「重新登记仓库」，或在 Obsidian 里用「打开文件夹作为仓库」选择它一次。</div>'
        : '') +
      (result && result.ok
        ? '<div class="kn-sync-result">本次同步：写入 ' + (result.writtenCount || 0) + ' 篇 · 未变化 ' + (result.unchangedCount || 0) + ' 篇 · 清理 ' + (result.removedCount || 0) + ' 篇' +
          (result.createdExperience ? ' · 新建经验总结模板 ' + result.createdExperience + ' 篇' : '') + '</div>'
        : '') +
      (result && result.skippedConflicts && result.skippedConflicts.length
        ? '<div class="kn-warn is-error">有 ' + result.skippedConflicts.length + ' 个同名手写文件未被覆盖：' + esc(result.skippedConflicts.slice(0, 3).join('、')) + (result.skippedConflicts.length > 3 ? ' 等' : '') + '</div>'
        : '') +
      (result && result.errors && result.errors.length
        ? '<div class="kn-warn is-error">同步有 ' + result.errors.length + ' 个错误：' + esc(result.errors[0].rel + ' ' + result.errors[0].error) + '</div>'
        : '') +
      '</div>' +
      '<div class="kn-status-actions">' +
      '<button class="btn btn-sm" type="button" data-act="choose-vault">更换文件夹</button>' +
      '<button class="btn btn-sm" type="button" data-act="register-vault">重新登记仓库</button>' +
      '<label class="kn-check"><input type="checkbox" data-act="toggle-auto" ' + (cfg.autoSync !== false ? 'checked' : '') + ' /> 变化后自动同步</label>' +
      '</div>';
    return html;
  }

  function projectRowsHtml() {
    var d = data() || {};
    var list = Array.isArray(d.projects) ? d.projects : [];
    if (!list.length) return '<div class="kn-empty">还没有项目。先到「项目管理」新建项目，知识库会自动为它生成笔记。</div>';
    var incoming = Object.create(null);
    list.forEach(function (p) {
      if (!p) return;
      KM.refsOf(p).forEach(function (r) {
        incoming[r.targetId] = (incoming[r.targetId] || 0) + 1;
      });
    });
    var cfg = (bridge && bridge.getState().config) || {};
    var hasVault = !!cfg.vaultPath;
    return list
      .filter(function (p) {
        return p && p.id;
      })
      .map(function (p) {
        var outN = KM.refsOf(p).length;
        var inN = incoming[p.id] || 0;
        return (
          '<div class="kn-proj">' +
          '<div class="kn-proj-main">' +
          '<div class="kn-proj-name">' + esc(p.name || '未命名项目') + ' <span class="kn-badge kn-badge-soft">' + esc(projectStatusLabel(p)) + '</span></div>' +
          '<div class="kn-proj-sub">' + esc((p.customer || '').trim() || '未分组') + ' · 参考 ' + outN + ' 条 · 被参考 ' + inN + ' 条</div>' +
          '</div>' +
          '<div class="kn-proj-acts">' +
          '<button class="btn btn-sm" type="button" data-act="open-note" data-id="' + esc(p.id) + '"' + (hasVault ? '' : ' disabled') + '>在 Obsidian 打开</button>' +
          '<button class="btn btn-sm" type="button" data-act="manage-ref" data-id="' + esc(p.id) + '">参考项目…</button>' +
          '</div></div>'
        );
      })
      .join('');
  }

  function refRowsHtml() {
    var d = data() || {};
    var list = Array.isArray(d.projects) ? d.projects : [];
    var byId = Object.create(null);
    list.forEach(function (p) {
      if (p && p.id) byId[p.id] = p;
    });
    var rows = [];
    list.forEach(function (p) {
      if (!p || !p.id) return;
      KM.refsOf(p).forEach(function (r) {
        var target = byId[r.targetId];
        var detail = [];
        if (r.part) detail.push('零件/结构：' + r.part);
        if (r.note) detail.push('说明：' + r.note);
        rows.push(
          '<div class="kn-ref-row">' +
            '<div class="kn-ref-info">' +
            '<div class="kn-ref-main">' + esc(p.name || '未命名项目') + ' <span class="kn-arrow">→</span> ' + (target ? esc(target.name || '未命名项目') : '<span class="kn-muted">已删除项目</span>') + '</div>' +
            (detail.length ? '<div class="kn-ref-sub">' + esc(detail.join('；')) + '</div>' : '') +
            '</div>' +
            '<div class="kn-ref-acts">' +
            '<button class="np-mini" type="button" data-act="edit-ref" data-source="' + esc(p.id) + '" data-ref="' + esc(r.id) + '">编辑</button>' +
            '<button class="np-mini is-danger" type="button" data-act="del-ref" data-source="' + esc(p.id) + '" data-ref="' + esc(r.id) + '">删除</button>' +
            '</div>' +
            '</div>'
        );
      });
    });
    return rows.length ? rows.join('') : '<div class="kn-empty">还没有参考关系。点右上角「添加参考」，或在项目管理页右侧「参考项目」窄轨里添加。</div>';
  }

  function render() {
    if (!rootEl) return;
    var st = bridge ? bridge.getState() : { config: null, obsidian: {}, phase: 'idle' };
    var cfg = st.config || {};
    var canAdd = ((data() || {}).projects || []).length > 1;
    rootEl.innerHTML =
      '<div class="kn-page">' +
      '<div class="kn-head">' +
      '<div class="kn-head-text"><h2 class="kn-title">知识库</h2>' +
      '<p class="kn-sub">把工作台里的项目整理成 Obsidian 知识库：项目资料留在原目录，笔记自动同步，参考关系形成双向链接。</p></div>' +
      '<div class="kn-head-actions">' +
      '<button class="btn" type="button" data-act="sync"' + (cfg.vaultPath ? '' : ' disabled') + '>立即同步</button>' +
      '<button class="btn btn-primary" type="button" data-act="open-vault"' + (cfg.vaultPath ? '' : ' disabled') + '>打开知识库</button>' +
      '</div></div>' +
      '<section class="kn-card kn-status">' + statusHtml(st) + '</section>' +
      '<div class="kn-grid">' +
      '<section class="kn-card kn-projects">' +
      '<div class="kn-card-head"><h3 class="kn-card-title">项目</h3><span class="kn-muted">共 ' + (((data() || {}).projects || []).length) + ' 个</span></div>' +
      '<div class="kn-proj-list">' + projectRowsHtml() + '</div>' +
      '</section>' +
      '<section class="kn-card kn-refs">' +
      '<div class="kn-card-head"><h3 class="kn-card-title">参考关系</h3>' +
      '<button class="btn btn-sm" type="button" data-act="add-ref"' + (canAdd ? '' : ' disabled') + '>添加参考</button></div>' +
      '<div class="kn-ref-list">' + refRowsHtml() + '</div>' +
      '</section>' +
      '</div></div>';
  }

  // ---------------- 动作 ----------------
  function chooseVault() {
    if (!bridge) return;
    setError('');
    setHint('');
    bridge.pickVault().then(function (res) {
      if (!res || !res.ok) {
        if (res && res.error) setError(res.error);
        render();
        return;
      }
      return bridge.saveConfig({ vaultPath: res.vaultPath }).then(function (r) {
        if (!r || !r.ok) {
          setError((r && r.error) || '保存知识库文件夹失败');
        } else {
          var reg = r.registered || {};
          if (reg.ok === false && reg.reason === 'running') setHint('知识库已设置。请在 Obsidian 里用「打开文件夹作为仓库」选择该文件夹一次（或关闭 Obsidian 后点「重新登记仓库」）。');
          else if (reg.ok === false && reg.reason !== 'empty') setHint('知识库已设置；暂未自动登记到 Obsidian，可在 Obsidian 里手动「打开文件夹作为仓库」一次。');
        }
        render();
      });
    });
  }
  function syncNow() {
    if (!bridge) return;
    setError('');
    bridge.syncNow().then(function (res) {
      if (res && !res.ok) setError(res.error || '同步失败');
      else setHint('');
      render();
    });
  }
  function openVault() {
    if (!bridge) return;
    setError('');
    bridge.openVault().then(function (res) {
      if (!res || !res.ok) {
        setError((res && res.error) || '无法打开 Obsidian');
      } else setHint('');
      render();
    });
  }
  function openProject(id) {
    if (!bridge) return;
    setError('');
    bridge.openProject(id).then(function (res) {
      if (!res || !res.ok) {
        setError((res && res.error) || '无法打开项目笔记');
        render();
      }
    });
  }
  function registerVault() {
    if (!bridge) return;
    setError('');
    setHint('');
    bridge.registerVault().then(function (res) {
      if (!res || !res.ok) {
        if (res && res.reason === 'running') setHint('Obsidian 正在运行，无法安全写入仓库登记。请关闭 Obsidian 后再点一次，或在 Obsidian 里手动「打开文件夹作为仓库」。');
        else if (res && (res.reason === 'no-config' || res.reason === 'bad-config')) setHint('没有找到 Obsidian 的仓库配置：请先在 Obsidian 里用「打开文件夹作为仓库」选择该文件夹一次。');
        else setHint('登记失败：' + ((res && (res.error || res.reason)) || '未知原因'));
      } else {
        setHint(res.existed ? '该文件夹已在 Obsidian 仓库列表里。' : '已登记到 Obsidian 仓库列表，现在可以直接打开。');
      }
      render();
    });
  }
  function addRef() {
    var list = ((data() || {}).projects || []).filter(function (p) { return p && p.id; });
    if (list.length < 2) return;
    D.openRefDialog({
      projects: list,
      onCancel: scheduleRender,
      onSubmit: function (val) {
        D.saveRef(val, '', val.sourceId).then(function (res) {
          if (!res.ok) showMessage('保存失败', res.error);
          scheduleRender();
        });
      },
    });
  }
  function editRef(sourceId, refId) {
    var hit = findRef(sourceId, refId);
    var list = ((data() || {}).projects || []).filter(function (p) { return p && p.id; });
    if (!hit) return;
    D.openRefDialog({
      projects: list,
      sourceProjectId: sourceId,
      editingId: refId,
      initial: { targetId: hit.ref.targetId, part: hit.ref.part, note: hit.ref.note },
      onCancel: scheduleRender,
      onSubmit: function (val) {
        D.saveRef(val, refId, sourceId).then(function (res) {
          if (!res.ok) showMessage('保存失败', res.error);
          scheduleRender();
        });
      },
    });
  }
  function delRef(sourceId, refId) {
    var srcName = projectName(sourceId);
    O.ui
      .confirm({
        title: '删除参考关系',
        message: '确定删除「' + (srcName || '该项目') + '」的这条参考关系吗？Obsidian 里的双向链接会随下次同步更新。',
        confirmLabel: '删除',
        danger: true,
      })
      .then(function (yes) {
        if (!yes) return;
        D.removeRef(sourceId, refId).then(function (res) {
          if (!res.ok) showMessage('删除失败', res.error);
          scheduleRender();
        });
      });
  }

  function onClick(e) {
    var node = e.target && e.target.closest ? e.target.closest('[data-act]') : null;
    if (!node || node.tagName === 'INPUT') return;
    var act = node.getAttribute('data-act');
    if (act === 'choose-vault') chooseVault();
    else if (act === 'sync') syncNow();
    else if (act === 'open-vault') openVault();
    else if (act === 'register-vault') registerVault();
    else if (act === 'open-note') openProject(node.getAttribute('data-id'));
    else if (act === 'manage-ref') D.openRefsForProject(node.getAttribute('data-id'));
    else if (act === 'add-ref') addRef();
    else if (act === 'edit-ref') editRef(node.getAttribute('data-source'), node.getAttribute('data-ref'));
    else if (act === 'del-ref') delRef(node.getAttribute('data-source'), node.getAttribute('data-ref'));
  }
  function onChange(e) {
    var node = e.target;
    if (!node || node.getAttribute('data-act') !== 'toggle-auto') return;
    if (!bridge) return;
    bridge.saveConfig({ autoSync: !!node.checked }).then(function (res) {
      if (!res || !res.ok) {
        setError((res && res.error) || '保存自动同步设置失败');
        render();
      }
    });
  }

  WB.register({
    id: 'knowledge',
    title: '知识库',
    order: 25,
    mount: function (moduleCtx) {
      ctx = moduleCtx;
      rootEl = ctx.container;
      rootEl.classList.add('mod-knowledge');
      bridge = root.WBKnowledgeBridge || null;
      localError = '';
      localHint = '';
      if (!bridge) {
        rootEl.innerHTML = '<div class="kn-page"><div class="kn-card"><div class="kn-empty">当前环境不支持知识库桥接（缺少桌面宿主通道）。</div></div></div>';
        return;
      }
      unsub = bridge.subscribe(function () {
        scheduleRender();
      });
      clickHandler = ctx.safe(onClick, 'knowledge:click');
      changeHandler = ctx.safe(onChange, 'knowledge:change');
      rootEl.addEventListener('click', clickHandler);
      rootEl.addEventListener('change', changeHandler);
      if (ctx.bus && typeof ctx.bus.on === 'function') {
        ctx.bus.on('store:changed', ctx.safe(scheduleRender, 'knowledge:store'), { owner: ctx.id });
      }
      bridge.loadConfig();
      scheduleRender();
      ctx.log('知识库已挂载');
    },
    unmount: function () {
      if (renderTimer) {
        clearTimeout(renderTimer);
        renderTimer = null;
      }
      if (unsub) {
        unsub();
        unsub = null;
      }
      if (rootEl) {
        if (clickHandler) rootEl.removeEventListener('click', clickHandler);
        if (changeHandler) rootEl.removeEventListener('change', changeHandler);
        rootEl.classList.remove('mod-knowledge');
        rootEl.innerHTML = '';
      }
      if (O && O.ui) O.ui.closeTransient();
      clickHandler = null;
      changeHandler = null;
      bridge = null;
      rootEl = null;
      ctx = null;
    },
  });
})(window);
