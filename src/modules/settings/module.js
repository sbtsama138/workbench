/**
 * 设置模块（settings）
 * ---------------------------------------------------------------
 * 全局外观：工作台名称 + 外观（四套莫兰迪配色方案 + 浅色 / 深色 / 跟随系统）
 * + 标准目录树（可视化编辑 / 上传 / 恢复默认）+ 新建项目预设（版块 / 标签 / 按日期归档）
 * + 16949 检查表 + 配置文件导出 / 导入。
 *   - 全部改动只改设置页草稿，保存时统一校验后一次 storage.update 写 5 键落盘
 *   - 「放弃修改」按已落盘的数据回滚；「恢复默认」重置名称/配色/空预设/单棵 Default 树
 *   - 离开到其它模块时按设置页 hasUnsaved() 弹三按钮确认（settings/leave-guard.js）
 * 边界：写数据只走 ctx.storage.update()；配色生效在 settings/theme.js；
 *   预设交互在 settings/preset-ui.js；目录树在 settings/tree-ui.js；配置在 settings/settings-file-ui.js；
 *   16949 检查表在 settings/template16949-*.js；关联目录纯逻辑在 home/lifecycle-config.js。
 */
(function () {
  'use strict';
  var el = window.WBOverlay.el;

  var WB = window.Workbench;
  var T = window.WBTheme;
  var S = window.WBSettingsModel;
  var O = window.WBOverlay;
  var NP = window.WBNewProjectPresetModel;
  var PU = window.WBNewProjectPresetUI;
  var TM = window.WBTreeModel;
  var TU = window.WBTreeUI;
  var SF = window.WBSettingsFile;
  var FUI = window.WBSettingsFileUI;
  var AU = window.WBSettingsAppearanceUI;
  var MU = window.WBSettingsMotionUI;
  var MOT = window.WBMotion;
  var DR = window.WBDefaultReset;
  var T16949 = window.WBSettingsTemplate16949UI;
  var LM = window.WBLifecycleModel;
  var CFG = window.WBLifecycleConfig;
  var LG = window.WBSettingsLeaveGuard;

  var ctx = null;
  var root = null;
  var dom = {};
  var loadToken = 0;


  // ---------------- 数据 ----------------
  function savedTrees() {
    var data = ctx.storage.get() || {};
    var s = data.settings || {};
    return TM ? TM.normalizeState(s.standardTrees) : { trees: [], activeId: '' };
  }
  function saved() {
    var cur = T.readFrom(ctx.storage.get());
    cur.trees = savedTrees();
    cur.template16949 = LM.normalizeTemplate16949((ctx.storage.get().settings || {}).template16949);
    cur.motion = S.normalizeMotion((ctx.storage.get().settings || {}).motion);
    if (CFG) cur.template16949 = CFG.cleanTemplatePaths(cur.template16949, cur.trees);
    return cur;
  }
  function draftTemplate16949() {
    return dom.template16949UI ? dom.template16949UI.get() : LM.normalizeTemplate16949((ctx.storage.get().settings || {}).template16949);
  }
  function draftAppearance() {
    if (dom.appearanceUI) return dom.appearanceUI.get();
    return saved().appearance;
  }
  function draftMotion() {
    return dom.motionUI ? dom.motionUI.get() : saved().motion;
  }
  function draftPreset() {
    return dom.presetUI ? dom.presetUI.get() : { sections: [] };
  }
  function draftTrees() {
    return dom.treeUI ? dom.treeUI.get() : savedTrees();
  }
  function activeDraftTree() {
    return TM ? TM.activeTree(draftTrees()) : null;
  }
  function draftDirs() {
    var t = activeDraftTree();
    return t ? t.dirs.slice() : [];
  }
  function draftTreeName() {
    var t = activeDraftTree();
    return t ? t.name : '';
  }
  function syncPresetDirs() {
    if (!dom.presetUI) return;
    dom.presetUI.setDirs(draftDirs(), draftTreeName());
  }
  function syncTemplatePaths() {
    if (dom.template16949UI && dom.template16949UI.syncPaths) dom.template16949UI.syncPaths();
  }
  /** 目录重命名 / 删除联动：检查项各树路径跟随或清理；生效树重命名时预设标签路径一起跟随 */
  function applyTreeChange(change, treeState) {
    if (!change) return;
    if (dom.template16949UI && dom.template16949UI.applyTreeChange) dom.template16949UI.applyTreeChange(change);
    if (change.type === 'rename-dir' && dom.presetUI && dom.presetUI.renameDirPath) {
      var active = TM ? TM.activeTree(treeState || draftTrees()) : null;
      if (active && active.id === change.treeId) dom.presetUI.renameDirPath(change.oldPath, change.newPath);
    }
  }
  function hideSaveError() {
    if (dom.saveErr) {
      dom.saveErr.textContent = '';
      dom.saveErr.hidden = true;
    }
  }
  function failSave(message) {
    setStatus('保存失败');
    if (dom.saveErr) {
      dom.saveErr.textContent = message || '保存失败';
      dom.saveErr.hidden = false;
    }
  }
  function missingText(missing) {
    if (SF) return SF.formatMissingTags(missing);
    return missing.map(function (m) { return m.section + ' / ' + m.name + '（' + m.path + '）'; }).join('；');
  }
  /**
   * 保存名称 / 配色 / 新建项目预设 / 标准目录树 / 16949 检查表：一次 storage.update 写五个设置键。
   * @returns {Promise<{ok:boolean,error?:string}>}
   */
  function save(next) {
    hideSaveError();
    if (!dom || !dom.name) return Promise.resolve({ ok: false, error: '设置页已关闭' });
    var n = next || {};
    var appearance = n.appearance || draftAppearance();
    var name = n.name !== undefined ? n.name : S.normalizeName(dom.name.value);
    var preset = n.preset || draftPreset();
    var treesRaw = n.trees || draftTrees();
    if (TM) {
      var tv = TM.validateState(treesRaw);
      if (!tv.ok) {
        var treeMsg = '保存失败：' + tv.error;
        failSave(treeMsg);
        return Promise.resolve({ ok: false, error: treeMsg });
      }
    }
    var trees = TM ? TM.cleanState(treesRaw) : treesRaw;
    var active = TM ? TM.activeTree(trees) : null;
    var dirs = active ? active.dirs.slice() : [];
    var missing = SF ? SF.missingPresetTags(preset, dirs) : dom.presetUI ? dom.presetUI.missingTags() : [];
    if (missing.length) {
      var missMsg =
        '保存失败：以下标签的路径不在当前生效目录树「' +
        ((active && active.name) || '') +
        '」中：' +
        missingText(missing) +
        '（请修改/删除这些标签，或切换/编辑目录树）';
      failSave(missMsg);
      return Promise.resolve({ ok: false, error: missMsg });
    }
    if (NP) {
      var check = NP.validatePreset(preset, dirs);
      if (!check.ok) {
        var presetMsg = '保存失败：' + ((check.errors[0] && check.errors[0].message) || '预设配置不合法');
        failSave(presetMsg);
        return Promise.resolve({ ok: false, error: presetMsg });
      }
      preset = NP.normalizePreset(preset, dirs);
    }
    var template = LM.normalizeTemplate16949(n.template16949 || n.template || draftTemplate16949());
    if (CFG) {
      template = CFG.cleanTemplatePaths(template, trees);
      var pathErrs = CFG.validateTemplatePaths(template, trees);
      if (pathErrs.length) {
        var pathMsg = '保存失败：' + CFG.formatPathErrors(pathErrs) + '（请重新选择关联目录，或停用对应检查项）';
        failSave(pathMsg);
        return Promise.resolve({ ok: false, error: pathMsg });
      }
    }
    var motion = S.normalizeMotion(n.motion || draftMotion());
    var payload = { appearance: appearance, name: name, preset: preset, trees: trees, template16949: template, motion: motion };
    return Promise.resolve()
      .then(function () {
        return ctx.storage.update(
          function (draft) {
            if (!draft.settings) draft.settings = {};
            draft.settings.appearance = payload.appearance;
            draft.settings.appName = payload.name;
            draft.settings.newProjectPreset = payload.preset;
            draft.settings.standardTrees = payload.trees;
            draft.settings.template16949 = payload.template16949;
            draft.settings.motion = payload.motion;
          },
          { source: 'settings:appearance' }
        );
      })
      .then(
        function (res) {
          if (res && res.ok) {
            setStatus('已保存');
            renderPreview(payload.appearance);
            syncPresetDirs();
            syncTemplatePaths();
            return { ok: true };
          }
          var msg = '保存失败：' + ((res && res.error) || '未知错误') + '（草稿已保留，可重试保存）';
          failSave(msg);
          return { ok: false, error: msg };
        },
        function (err) {
          var msg = '保存失败：' + ((err && err.message) || '未知错误') + '（草稿已保留，可重试保存）';
          failSave(msg);
          return { ok: false, error: msg };
        }
      );
  }

  function hasUnsaved() {
    if (!dom || !dom.name) return false;
    var cur = saved();
    if (S.normalizeName(dom.name.value) !== cur.name) return true;
    if (JSON.stringify(S.normalizeAppearance(draftAppearance())) !== JSON.stringify(S.normalizeAppearance(cur.appearance))) return true;
    if (draftMotion() !== cur.motion) return true;
    var p1 = NP ? NP.normalizePreset(draftPreset()) : draftPreset();
    var p2 = NP ? NP.normalizePreset(cur.preset) : cur.preset;
    if (JSON.stringify(p1) !== JSON.stringify(p2)) return true;
    var t1 = TM ? TM.cleanState(draftTrees()) : draftTrees();
    var t2 = TM ? TM.cleanState(cur.trees) : cur.trees;
    if (JSON.stringify(t1) !== JSON.stringify(t2)) return true;
    var tpl1 = CFG ? CFG.cleanTemplatePaths(draftTemplate16949(), draftTrees()) : draftTemplate16949();
    return JSON.stringify(tpl1) !== JSON.stringify(cur.template16949);
  }

  /** 导出用：只取已落盘的四个设置键（已规范化） */
  function getSavedSettings() {
    var data = ctx.storage.get() || {};
    var s = data.settings || {};
    var trees = TM ? TM.normalizeState(s.standardTrees) : { trees: [], activeId: '' };
    var active = TM ? TM.activeTree(trees) : null;
    var dirs = active ? active.dirs : [];
    var preset = NP ? NP.normalizePreset(s.newProjectPreset, trees.trees.length ? dirs : undefined) : { sections: [] };
    return {
      appName: S.normalizeName(s.appName),
      appearance: S.normalizeAppearance(s.appearance),
      motion: S.normalizeMotion(s.motion),
      standardTrees: TM ? TM.cleanState(trees) : trees,
      newProjectPreset: preset,
    };
  }

  function rollback() {
    var cur = saved();
    applyToForm(cur);
    T.apply(cur.appearance, cur.name);
    if (MOT) MOT.restore();
    renderPreview(cur.appearance);
    setStatus('');
    hideSaveError();
  }
  function setStatus(text) {
    if (dom.status) dom.status.textContent = text;
  }
  // ---------------- 预览 ----------------
  /** 点选即预览：主题写到 html 属性上，名称跟着输入框走 */
  function preview() {
    var appearance = draftAppearance();
    var name = dom.name ? dom.name.value : undefined;
    T.apply(appearance, name);
    if (MOT) MOT.preview(draftMotion());
    renderPreview(appearance);
  }
  function renderPreview() {
    if (dom.nameHint) {
      dom.nameHint.textContent = S.nameTooLong(dom.name.value) ? '超过 20 字，保存时会截断' : '最多 20 字';
      dom.nameHint.classList.toggle('is-warn', S.nameTooLong(dom.name.value));
    }
  }
  // ---------------- 骨架 ----------------
  function build() {
    root.innerHTML = '';
    root.classList.add('mod-settings');
    var page = el('div', 'set-page');
    page.appendChild(el('h2', 'set-title', '外观与名称'));
    page.appendChild(
      el('p', 'set-sub', '选一套配色方案和明暗模式，左侧导航栏与右侧工作区会一起变化；深色模式按所选方案配套。点选立即预览，改完点「保存」才会记住。')
    );
    // 名称
    var nameSec = el('section', 'set-sec');
    nameSec.appendChild(el('h3', 'set-sec-title', '工作台名称'));
    var nameRow = el('div', 'set-row');
    var nameInput = el('input', 'set-input');
    nameInput.type = 'text';
    nameInput.spellcheck = false;
    nameInput.maxLength = 24;
    nameInput.placeholder = S.DEFAULT_NAME;
    nameRow.appendChild(nameInput);
    dom.nameHint = el('span', 'set-hint', '最多 20 字');
    nameRow.appendChild(dom.nameHint);
    nameSec.appendChild(nameRow);
    nameSec.appendChild(el('p', 'set-hint', '显示在左上角与窗口标题上。'));
    page.appendChild(nameSec);
    // 外观：四套配色方案 + 明暗模式
    var apprSec = el('section', 'set-sec');
    apprSec.appendChild(el('h3', 'set-sec-title', '外观'));
    if (AU) {
      dom.appearanceUI = AU.create({
        value: S.DEFAULT_APPEARANCE,
        onInput: function () {
          setStatus('');
          hideSaveError();
          preview();
        },
      });
      apprSec.appendChild(dom.appearanceUI.el);
    }
    page.appendChild(apprSec);
    // 动效速度（点选立即预览，随保存落盘；生效在 core/motion.js）
    var motSec = el('section', 'set-sec');
    motSec.appendChild(el('h3', 'set-sec-title', '动效'));
    if (MU) {
      dom.motionUI = MU.create({
        value: S.DEFAULT_MOTION,
        onInput: function () {
          setStatus('');
          hideSaveError();
          preview();
        },
      });
      motSec.appendChild(dom.motionUI.el);
    }
    page.appendChild(motSec);
    // 新建项目预设（草稿交互全在 preset-ui.js，保存前不写盘）
    if (PU) {
      dom.presetUI = PU.create({
        onChange: function () {
          setStatus('');
          hideSaveError();
        },
      });
      page.appendChild(dom.presetUI.el);
    }
    // 全局 16949 检查表（首页生命周期清单的新项目来源）
    if (T16949) {
      dom.template16949UI = T16949.create({
        uid: ctx.uid,
        getTrees: draftTrees,
        onChange: function () {
          setStatus('');
          hideSaveError();
        },
      });
      page.appendChild(dom.template16949UI.el);
    }
    // 标准目录树（在预设设置下；改动只进草稿，切树/改树同步刷新预设区与关联目录失效标记）
    if (TU) {
      dom.treeUI = TU.create({
        uid: ctx.uid,
        onChange: function (state, change) {
          setStatus('');
          hideSaveError();
          applyTreeChange(change, state);
          syncPresetDirs();
          syncTemplatePaths();
        },
      });
      page.appendChild(dom.treeUI.el);
    }
    if (DR) {
      dom.reset = DR.create({
        onDefaults: function (st) {
          if (!dom || !dom.treeUI) return;
          applyToForm({ appearance: S.DEFAULT_APPEARANCE, name: S.DEFAULT_NAME, preset: { sections: [] }, trees: st, template16949: LM.defaultTemplate16949() });
          preview();
          setStatus('已恢复默认设置，点「保存」生效');
        },
        onError: function (message) {
          if (!dom || !dom.saveErr) return;
          dom.saveErr.textContent = '恢复默认失败：' + message;
          dom.saveErr.hidden = false;
          setStatus('恢复默认失败');
        },
      });
    }
    // 配置文件导出 / 导入
    if (FUI) {
      dom.fileUI = FUI.create({
        hasUnsaved: hasUnsaved,
        save: function () {
          return save({ appearance: draftAppearance(), name: S.normalizeName(dom.name.value), preset: draftPreset(), trees: draftTrees() });
        },
        getSavedSettings: getSavedSettings,
        update: function (fn, meta) { return ctx.storage.update(fn, meta); },
        onApplied: function () {
          refreshFromStore();
          setStatus('已套用设置文件');
        },
        uid: ctx.uid,
      });
      page.appendChild(dom.fileUI.el);
    }
    dom.saveErr = el('div', 'set-warn');
    dom.saveErr.hidden = true;
    page.appendChild(dom.saveErr);
    var foot = el('div', 'set-foot');
    dom.status = el('span', 'set-status', '');
    foot.appendChild(dom.status);
    var resetBtn = el('button', 'btn', '恢复默认');
    resetBtn.type = 'button';
    var discardBtn = el('button', 'btn', '放弃修改');
    discardBtn.type = 'button';
    var saveBtn = el('button', 'btn btn-primary', '保存');
    saveBtn.type = 'button';
    foot.appendChild(resetBtn);
    foot.appendChild(discardBtn);
    foot.appendChild(saveBtn);
    page.appendChild(foot);
    root.appendChild(page);
    dom = Object.assign(dom, { name: nameInput, page: page });
    nameInput.addEventListener('input', ctx.safe(function () { preview(); }, 'settings:name'));
    resetBtn.addEventListener('click', ctx.safe(function () { hideSaveError(); if (dom.reset) dom.reset.open(); }, 'settings:reset'));
    discardBtn.addEventListener('click', ctx.safe(function () { rollback(); }, 'settings:discard'));
    saveBtn.addEventListener('click', ctx.safe(function () {
      return save({ appearance: draftAppearance(), name: S.normalizeName(nameInput.value), preset: draftPreset(), trees: draftTrees() });
    }, 'settings:save'));
  }
  function applyToForm(next) {
    var a = S.normalizeAppearance(next.appearance);
    if (dom.appearanceUI) dom.appearanceUI.set(a);
    if (dom.motionUI) dom.motionUI.set(S.normalizeMotion(next.motion));
    if (dom.name) dom.name.value = next.name === undefined ? S.DEFAULT_NAME : next.name;
    if (dom.treeUI) dom.treeUI.set(next.trees !== undefined ? next.trees : savedTrees());
    if (dom.presetUI && NP) dom.presetUI.set(NP.normalizePreset(next.preset));
    if (dom.template16949UI) {
      var ntpl = next.template16949 !== undefined ? next.template16949 : draftTemplate16949();
      dom.template16949UI.set(CFG ? CFG.cleanTemplatePaths(LM.normalizeTemplate16949(ntpl), draftTrees()) : ntpl);
    }
    syncPresetDirs();
  }
  function refreshFromStore() {
    var cur = saved();
    applyToForm(cur);
    T.apply(cur.appearance, cur.name);
    if (MOT) MOT.restore();
    renderPreview(cur.appearance);
    hideSaveError();
  }
  function ensureTreesDraft() {
    if (!dom.treeUI || draftTrees().trees.length) return;
    var bridge = window.wbProject;
    if (!bridge || typeof bridge.defaultTreeSeed !== 'function') return;
    var token = loadToken;
    Promise.resolve(bridge.defaultTreeSeed()).then(
      function (res) {
        if (token !== loadToken || !dom.treeUI || draftTrees().trees.length) return;
        var seed = res && res.ok && res.seed ? res.seed : null;
        var st = seed && TM ? TM.defaultState(seed) : null;
        if (!st || !st.trees.length) return;
        dom.treeUI.set(st);
        syncPresetDirs();
        syncTemplatePaths();
      },
      function () {}
    );
  }
  WB.register({
    id: 'settings',
    title: '设置',
    order: 30,
    mount: function (moduleCtx) {
      ctx = moduleCtx;
      root = ctx.container;
      loadToken++;
      build();
      var cur = saved();
      applyToForm(cur);
      renderPreview(cur.appearance);
      ensureTreesDraft();
      ctx.log('设置已挂载');
    },
    guardLeave: function (_mctx, nav) {
      if (!LG) return true;
      return LG.guard(nav, {
        hasUnsaved: hasUnsaved,
        save: function () {
          return save({ appearance: draftAppearance(), name: S.normalizeName(dom.name.value), preset: draftPreset(), trees: draftTrees() });
        },
      });
    },
    unmount: function () {
      // 离开页面时把未保存的预览撤掉，回到已落盘的样子
      if (T && T.restore) T.restore();
      if (MOT && MOT.restore) MOT.restore();
      // 设置页里的弹窗挂在 body 上，必须随卸载收口
      if (O && O.ui) O.ui.closeTransient();
      if (dom.treeUI && dom.treeUI.destroy) dom.treeUI.destroy();
      if (dom.fileUI && dom.fileUI.destroy) dom.fileUI.destroy();
      loadToken++;
      if (root) {
        root.classList.remove('mod-settings');
        root.innerHTML = '';
      }
      dom = {};
    },
  });
})();
