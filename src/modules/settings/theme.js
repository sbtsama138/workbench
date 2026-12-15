/**
 * 设置模块 · 外观生效层
 * ---------------------------------------------------------------
 * 只做一件事：把「导航栏背景 / 导航栏文字」两项写成侧栏专用的 CSS 变量，
 * 并同步左上角名称。页面背景、面板、正文等其它区域一律不碰。
 *
 * 为什么不在模块 mount 里做：设置模块只有用户点开时才挂载，而外观要开机即生效。
 * 这里订阅 store:ready / store:changed，数据一就绪就刷一遍，与哪个模块在前台无关。
 *
 * 变量对应关系（styles.css 里都已写成 var(..., 原色) 的回退形式）：
 *   --sidebar-bg        侧栏背景
 *   --sidebar-fg        主文字、悬停文字
 *   --sidebar-fg-2      次级文字（分组标题、未选中项、页脚）
 *   --sidebar-hover     悬停底色
 *   --sidebar-active-fg 选中项文字
 */
(function (root) {
  'use strict';
  var WB = root.Workbench;
  var M = root.WBSettingsModel;
  var NP = root.WBNewProjectPresetModel;

  var NAME_SELECTOR = '.brand-text strong';
  var applied = false;

  function readFrom(data) {
    var s = data && data.settings ? data.settings : {};
    return {
      appearance: M.normalizeAppearance(s.appearance),
      name: M.normalizeName(s.appName),
      // 预设随 store 读取/回滚一起带上；这里只做结构清洗，模板路径校验由设置页做了目录树后补
      preset: NP ? NP.normalizePreset(s.newProjectPreset) : { sections: [] },
    };
  }

  function setVar(key, value) {
    root.document.documentElement.style.setProperty(key, value);
  }

  /** 只做「画」，不读写数据；name 传空则不改名（用于只改颜色的实时预览） */
  function apply(appearance, name) {
    var v = M.deriveSidebar(appearance);
    setVar('--sidebar-bg', v.bg);
    setVar('--sidebar-fg', v.fg);
    setVar('--sidebar-fg-2', v.fg2);
    setVar('--sidebar-hover', v.hover);
    setVar('--sidebar-active-fg', v.activeFg);

    if (name !== undefined && name !== null) {
      var label = M.normalizeName(name);
      var el = root.document.querySelector(NAME_SELECTOR);
      if (el) el.textContent = label;
      root.document.title = label;
    }
  }

  /** 用已落盘的数据重刷（保存失败 / 放弃编辑时回滚用） */
  function restore() {
    var st = WB && WB.storage;
    var data = st && st.get ? st.get() : null;
    var cur = readFrom(data);
    apply(cur.appearance, cur.name);
    return cur;
  }

  function onData() {
    restore();
    applied = true;
  }

  function start() {
    if (!WB || !WB.bus) return;
    WB.bus.on('store:ready', onData);
    WB.bus.on('store:changed', onData);
    if (!applied && WB.storage && WB.storage.get && WB.storage.get()) onData();
  }

  root.WBTheme = { apply: apply, restore: restore, readFrom: readFrom, start: start };

  start();
})(window);
