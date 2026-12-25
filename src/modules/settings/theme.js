/**
 * 设置模块 · 外观生效层
 * ---------------------------------------------------------------
 * 把「配色方案 scheme + 明暗模式 mode」写到 <html> 上：
 *   data-scheme="a|b|c|d"  data-theme="light|dark"
 * 颜色全部由 theme-light.css / theme-dark.css 的变量提供，这里不拼任何颜色。
 *
 * 职责：
 *  1. 开机 / 数据变化时按已落盘外观刷新（只在落盘外观真变了时才重刷，
 *     避免拖左栏排序等写盘触发 store:changed 时把设置页未保存的预览打回原样）。
 *  2. 「跟随系统」用 matchMedia('(prefers-color-scheme: dark)') 实时切换。
 *  3. 记到 localStorage 供 index.html 头部内联脚本在首帧先铺主题，深色启动不闪白。
 *  4. 通知主进程同步窗口外壳（右上角按钮区颜色、启动底色）。
 */
(function (root) {
  'use strict';
  var WB = root.Workbench;
  var M = root.WBSettingsModel;
  var NP = root.WBNewProjectPresetModel;

  var NAME_SELECTOR = '.brand-text strong';
  var STORE_KEY = 'wb-theme';
  var HEX_RE = /^#[0-9a-fA-F]{6}$/;
  var applied = false;
  var savedSig = '';
  var current = null; // 当前已应用（可能是未保存预览）的 { scheme, mode }
  var mql = null;

  function readFrom(data) {
    var s = data && data.settings ? data.settings : {};
    return {
      appearance: M.normalizeAppearance(s.appearance),
      name: M.normalizeName(s.appName),
      // 预设随 store 读取/回滚一起带上；这里只做结构清洗，模板路径校验由设置页做了目录树后补
      preset: NP ? NP.normalizePreset(s.newProjectPreset) : { sections: [] },
    };
  }

  function systemDark() {
    try {
      return !!(mql ? mql.matches : root.matchMedia && root.matchMedia('(prefers-color-scheme: dark)').matches);
    } catch (_) {
      return false;
    }
  }

  function setAttrs(scheme, theme) {
    var html = root.document.documentElement;
    html.setAttribute('data-scheme', scheme);
    html.setAttribute('data-theme', theme);
  }

  function remember(a) {
    try {
      root.localStorage.setItem(STORE_KEY, JSON.stringify({ scheme: a.scheme, mode: a.mode }));
    } catch (_) {
      /* 隐私模式下忽略，只影响首帧预铺 */
    }
  }

  /** 把当前主题的三个颜色告知主进程：窗口底色 / 窗口按钮区底色 / 按钮符号色 */
  function paintHost() {
    var host = root.wbHost;
    if (!host || typeof host.setTheme !== 'function') return;
    var cs;
    try {
      cs = root.getComputedStyle(root.document.documentElement);
    } catch (_) {
      return;
    }
    var bg = (cs.getPropertyValue('--bg') || '').trim();
    var overlay = (cs.getPropertyValue('--topbar-bg') || '').trim();
    var symbol = (cs.getPropertyValue('--text-2') || '').trim();
    if (!HEX_RE.test(bg) || !HEX_RE.test(overlay) || !HEX_RE.test(symbol)) return;
    try {
      host.setTheme({ bg: bg, overlay: overlay, symbol: symbol });
    } catch (_) {
      /* 宿主未注册主题通道（如测试窗口）时静默跳过 */
    }
  }

  /** 只做「画」，不读写数据；name 传空则不改名（用于实时预览） */
  function apply(appearance, name) {
    var a = M.normalizeAppearance(appearance);
    var theme = M.resolveTheme(a.mode, systemDark());
    current = { scheme: a.scheme, mode: a.mode };
    setAttrs(a.scheme, theme);
    remember(a);
    paintHost();

    if (name !== undefined && name !== null) {
      var label = M.normalizeName(name);
      var el = root.document.querySelector(NAME_SELECTOR);
      if (el) el.textContent = label;
      root.document.title = label;
    }
  }

  /** 用已落盘的数据重刷（保存失败 / 放弃编辑 / 离开设置页时回滚用） */
  function restore() {
    var st = WB && WB.storage;
    var data = st && st.get ? st.get() : null;
    var cur = readFrom(data);
    savedSig = JSON.stringify(cur.appearance);
    apply(cur.appearance, cur.name);
    return cur;
  }

  function onData() {
    var st = WB && WB.storage;
    var data = st && st.get ? st.get() : null;
    var cur = readFrom(data);
    var sig = JSON.stringify(cur.appearance);
    if (sig === savedSig && current) return; // 只改了别的数据：不动当前预览
    savedSig = sig;
    apply(cur.appearance, cur.name);
    applied = true;
  }

  function onSystemChange() {
    if (!current || current.mode !== 'system') return;
    var theme = M.resolveTheme('system', systemDark());
    setAttrs(current.scheme, theme);
    paintHost();
  }

  function start() {
    if (!WB || !WB.bus) return;
    try {
      mql = root.matchMedia ? root.matchMedia('(prefers-color-scheme: dark)') : null;
      if (mql && typeof mql.addEventListener === 'function') mql.addEventListener('change', onSystemChange);
      else if (mql && typeof mql.addListener === 'function') mql.addListener(onSystemChange);
    } catch (_) {
      mql = null;
    }
    WB.bus.on('store:ready', onData);
    WB.bus.on('store:changed', onData);
    if (!applied && WB.storage && WB.storage.get && WB.storage.get()) onData();
  }

  root.WBTheme = { apply: apply, restore: restore, readFrom: readFrom, start: start, systemDark: systemDark };

  start();
})(window);
