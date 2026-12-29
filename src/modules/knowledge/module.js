/**
 * 记忆宫殿模块（id 仍为 knowledge）
 * ---------------------------------------------------------------
 * 左侧导航「记忆宫殿」页：只留 Obsidian 的事——设置仓库文件夹、查看 Obsidian 与同步状态、
 * 立即同步、打开记忆宫殿/项目笔记。
 * 项目参考（工作台项目 / 外部参考 / 标准件）统一在项目页右侧「项目参考」里维护；
 * 标准件整理与外部参考汇总在左侧「资料库」。
 * 笔记生成与打开全部经 core/knowledge-bridge.js 转主进程，页面本身不直接碰文件。
 */
(function (root) {
  'use strict';
  var esc = root.WBOverlay.esc;
  var WB = root.Workbench;
  var O = root.WBOverlay;
  var KM = root.WBKnowledgeModel;
  var LM = root.WBLifecycleModel;
  var AL = root.WBLifecycleAlerts;

  var ctx = null;
  var rootEl = null;
  var bridge = null;
  var unsub = null;
  var clickHandler = null;
  var changeHandler = null;
  var keyHandler = null;
  var localError = '';
  var localHint = '';
  var renderTimer = null;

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
  function projectStatusLabel(p) {
    var d = data() || {};
    var lc = LM ? LM.normalizeLifecycle(p && p.lifecycle, d.settings && d.settings.template16949) : null;
    return KM.statusLabel(AL && lc ? AL.projectStatus(lc) : 'doing');
  }
  function setError(msg) {
    localError = msg || '';
  }
  function setHint(msg) {
    localHint = msg || '';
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
        '<div class="kn-setup-title">先设置记忆宫殿文件夹</div>' +
        '<p class="kn-setup-text">选择一个空文件夹或已有的 Obsidian 仓库。工作台会在里面的「记忆宫殿」文件夹自动生成主页、项目页、项目索引、待办、会议等只读页面，页面之间自动写好双链；要写心得请写在「我的笔记」文件夹，工作台不会覆盖、删除或搬动它。</p>' +
        '<div class="kn-setup-foot"><button class="btn btn-primary" type="button" data-act="choose-vault">选择记忆宫殿文件夹</button>' +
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
      '<div class="kn-status-line"><span class="kn-label">记忆宫殿位置</span><code class="kn-path">' + esc(cfg.vaultPath) + '</code></div>' +
      '<div class="kn-status-line kn-status-meta">' + badges + phase + '</div>' +
      (obs.found ? '' : '<div class="kn-warn">未检测到 Obsidian：笔记仍会生成到上面的文件夹；安装 Obsidian 后可手动用「打开文件夹作为仓库」打开它。</div>') +
      (obs.found && !registered
        ? '<div class="kn-warn">还没把这个文件夹登记到 Obsidian。请关闭 Obsidian 后点「重新登记仓库」，或在 Obsidian 里用「打开文件夹作为仓库」选择它一次。</div>'
        : '') +
      (result && result.ok
        ? '<div class="kn-sync-result">本次同步：写入 ' + (result.writtenCount || 0) + ' 篇 · 未变化 ' + (result.unchangedCount || 0) + ' 篇 · 清理 ' + (result.removedCount || 0) + ' 篇' +
          (result.restored && result.restored.length ? ' · 恢复被手改的自动页 ' + result.restored.length + ' 篇' : '') +
          (result.upgradeBackup ? '（升级前已备份旧笔记到：' + esc(result.upgradeBackup) + '）' : '') + '</div>'
        : '') +
      (result && result.restored && result.restored.length
        ? '<div class="kn-warn">这些自动页被手改过，已恢复为标准内容（以后要写心得请写在「我的笔记」）：' + esc(result.restored.slice(0, 4).join('、')) + (result.restored.length > 4 ? ' 等' : '') + '</div>'
        : '') +
      (result && result.protectedFiles && result.protectedFiles.length
        ? '<div class="kn-warn is-error"><div>这些自动页被改成了手写内容（自动标记被删或同名手写文件），工作台不再覆盖它们：</div>' +
          result.protectedFiles.map(function (rel) {
            return '<div class="kn-protected-row"><span class="kn-protected-rel">' + esc(rel) + '</span>' +
              '<button class="btn btn-sm" type="button" data-act="adopt-protected" data-rel="' + esc(rel) + '">转为我的笔记</button>' +
              '<button class="btn btn-sm" type="button" data-act="restore-protected" data-rel="' + esc(rel) + '">恢复自动生成</button></div>';
          }).join('') + '</div>'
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
    if (!list.length) return '<div class="kn-empty">还没有项目。先到「项目管理」新建项目，记忆宫殿会自动为它生成笔记。</div>';
    var incoming = Object.create(null);
    list.forEach(function (p) {
      if (!p) return;
      KM.refsOf(p).forEach(function (r) {
        if ((r.kind || 'project') === 'project') incoming[r.targetId] = (incoming[r.targetId] || 0) + 1;
      });
    });
    var cfg = (bridge && bridge.getState().config) || {};
    var hasVault = !!cfg.vaultPath;
    return list
      .filter(function (p) {
        return p && p.id;
      })
      .map(function (p) {
        var refs = KM.refsOf(p);
        var extN = refs.filter(function (r) { return r.kind === 'external'; }).length;
        var stdN = refs.filter(function (r) { return r.kind === 'standard'; }).length;
        var inN = incoming[p.id] || 0;
        var parts = ['项目参考 ' + refs.length + ' 条'];
        if (extN) parts.push('外部参考 ' + extN + ' 条');
        if (stdN) parts.push('标准件 ' + stdN + ' 个');
        parts.push('被参考 ' + inN + ' 条');
        return (
          '<div class="kn-proj">' +
          '<div class="kn-proj-main">' +
          '<div class="kn-proj-name">' + esc(p.name || '未命名项目') + ' <span class="kn-badge kn-badge-soft">' + esc(projectStatusLabel(p)) + '</span></div>' +
          '<div class="kn-proj-sub">' + esc((p.customer || '').trim() || '未分组') + ' · ' + esc(parts.join(' · ')) + '</div>' +
          '</div>' +
          '<div class="kn-proj-acts">' +
          '<button class="btn btn-sm" type="button" data-act="open-note" data-id="' + esc(p.id) + '"' + (hasVault ? '' : ' disabled') + '>项目页</button>' +
          '<button class="btn btn-sm" type="button" data-act="open-index" data-id="' + esc(p.id) + '"' + (hasVault ? '' : ' disabled') + '>项目索引</button>' +
          '<button class="btn btn-sm" type="button" data-act="open-my-note" data-id="' + esc(p.id) + '"' + (hasVault ? '' : ' disabled') + '>我的笔记</button>' +
          '</div></div>'
        );
      })
      .join('');
  }

  function render() {
    if (!rootEl) return;
    var st = bridge ? bridge.getState() : { config: null, obsidian: {}, phase: 'idle' };
    var cfg = st.config || {};
    rootEl.innerHTML =
      '<div class="kn-page">' +
      '<div class="kn-head">' +
      '<div class="kn-head-text"><h2 class="kn-title">记忆宫殿</h2>' +
      '<p class="kn-sub">把工作台里的项目整理成 Obsidian 记忆宫殿：「记忆宫殿」文件夹是只读自动区（主页、项目页、项目索引、待办、会议与参考双链）；「我的笔记」归你，工作台不覆盖不删除。项目参考在项目页右侧「项目参考」里统一维护，标准件和外部参考可到左侧「资料库」查看。</p></div>' +
      '<div class="kn-head-actions">' +
      '<button class="btn" type="button" data-act="sync"' + (cfg.vaultPath ? '' : ' disabled') + '>立即同步</button>' +
      '<button class="btn btn-primary" type="button" data-act="open-vault"' + (cfg.vaultPath ? '' : ' disabled') + '>打开记忆宫殿</button>' +
      '</div></div>' +
      '<section class="kn-card kn-status">' + statusHtml(st) + '</section>' +
      '<section class="kn-card kn-projects">' +
      '<div class="kn-card-head"><h3 class="kn-card-title">项目笔记</h3><span class="kn-muted">共 ' + (((data() || {}).projects || []).length) + ' 个</span></div>' +
      '<div class="kn-proj-list">' + projectRowsHtml() + '</div>' +
      '</section>' +
      '</div>';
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
          setError((r && r.error) || '保存记忆宫殿文件夹失败');
        } else {
          var reg = r.registered || {};
          if (reg.ok === false && reg.reason === 'running') setHint('记忆宫殿已设置。请在 Obsidian 里用「打开文件夹作为仓库」选择该文件夹一次（或关闭 Obsidian 后点「重新登记仓库」）。');
          else if (reg.ok === false && reg.reason !== 'empty') setHint('记忆宫殿已设置；暂未自动登记到 Obsidian，可在 Obsidian 里手动「打开文件夹作为仓库」一次。');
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
  function openProjectIndex(id) {
    if (!bridge) return;
    setError('');
    bridge.openProjectIndex(id).then(function (res) {
      if (!res || !res.ok) {
        setError((res && res.error) || '无法打开项目索引');
        render();
      }
    });
  }
  function projectById(id) {
    var list = ((data() || {}).projects) || [];
    for (var i = 0; i < list.length; i++) if (list[i] && list[i].id === id) return list[i];
    return null;
  }
  function openMyNote(id) {
    if (!bridge) return;
    setError('');
    var p = projectById(id);
    bridge.openMyNote(id, { name: (p && p.name) || '未命名项目' }).then(function (res) {
      if (!res || !res.ok) {
        setError((res && res.error) || '无法打开我的笔记');
        render();
      }
    });
  }
  function resolveProtected(rel, action) {
    if (!bridge) return;
    setError('');
    bridge.resolveProtected(rel, action).then(function (res) {
      if (!res || !res.ok) {
        setError((res && res.error) || '操作失败');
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
  function onClick(e) {
    var node = e.target && e.target.closest ? e.target.closest('[data-act]') : null;
    if (!node || node.tagName === 'INPUT') return;
    var act = node.getAttribute('data-act');
    if (act === 'choose-vault') chooseVault();
    else if (act === 'sync') syncNow();
    else if (act === 'open-vault') openVault();
    else if (act === 'register-vault') registerVault();
    else if (act === 'open-note') openProject(node.getAttribute('data-id'));
    else if (act === 'open-index') openProjectIndex(node.getAttribute('data-id'));
    else if (act === 'open-my-note') openMyNote(node.getAttribute('data-id'));
    else if (act === 'adopt-protected') resolveProtected(node.getAttribute('data-rel'), 'adopt');
    else if (act === 'restore-protected') resolveProtected(node.getAttribute('data-rel'), 'restore');
  }
  function onKey(e) {
    if (e.key !== 'Enter') return;
    var node = e.target && e.target.closest ? e.target.closest('[data-act]') : null;
    if (node && node.tagName !== 'BUTTON') onClick({ target: node });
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
    title: '记忆宫殿',
    order: 25,
    mount: function (moduleCtx) {
      ctx = moduleCtx;
      rootEl = ctx.container;
      rootEl.classList.add('mod-knowledge');
      bridge = root.WBKnowledgeBridge || null;
      localError = '';
      localHint = '';
      if (!bridge) {
        rootEl.innerHTML = '<div class="kn-page"><div class="kn-card"><div class="kn-empty">当前环境不支持记忆宫殿桥接（缺少桌面宿主通道）。</div></div></div>';
        return;
      }
      unsub = bridge.subscribe(function () {
        scheduleRender();
      });
      clickHandler = ctx.safe(onClick, 'knowledge:click');
      changeHandler = ctx.safe(onChange, 'knowledge:change');
      keyHandler = ctx.safe(onKey, 'knowledge:key');
      rootEl.addEventListener('click', clickHandler);
      rootEl.addEventListener('change', changeHandler);
      rootEl.addEventListener('keydown', keyHandler);
      if (ctx.bus && typeof ctx.bus.on === 'function') {
        ctx.bus.on('store:changed', ctx.safe(scheduleRender, 'knowledge:store'), { owner: ctx.id });
      }
      bridge.loadConfig();
      scheduleRender();
      ctx.log('记忆宫殿已挂载');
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
        if (keyHandler) rootEl.removeEventListener('keydown', keyHandler);
        rootEl.classList.remove('mod-knowledge');
        rootEl.innerHTML = '';
      }
      if (O && O.ui) O.ui.closeTransient();
      clickHandler = null;
      changeHandler = null;
      keyHandler = null;
      bridge = null;
      rootEl = null;
      ctx = null;
    },
  });
})(window);
