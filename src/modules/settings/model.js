/**
 * 设置模块 · 纯逻辑层
 * ---------------------------------------------------------------
 * 不依赖 DOM，可直接在 Node 下 require 做自检：
 *   const S = require('./src/modules/settings/model');
 * 同时挂到 window.WBSettingsModel 供渲染层使用。
 *
 * 配色范围只覆盖「左侧导航栏」这一块：背景色 + 文字色两项。
 * 其余（悬停、选中、次级文字）都由这两项算出来，不开放单独调——
 * 少一个输入就少一种调花的机会。
 */
(function (root) {
  'use strict';

  /** 默认外观 = 改造前的观感，老用户打开不变样 */
  var DEFAULT_APPEARANCE = {
    sidebarBg: '#141b27',
    sidebarFg: '#cdd5e0',
  };

  var DEFAULT_NAME = '工作台';
  var NAME_MAX = 20;
  var HEX_RE = /^#[0-9a-fA-F]{6}$/;

  /** 文字与背景的最低可读对比度（WCAG AA 普通正文） */
  var MIN_CONTRAST = 4.5;

  function clampChannel(v) {
    var n = Number(v);
    if (!isFinite(n)) return 0;
    return Math.min(255, Math.max(0, Math.round(n)));
  }

  function hexToRgb(hex) {
    var m = /^#?([0-9a-fA-F]{6})$/.exec(String(hex || ''));
    if (!m) return { r: 0, g: 0, b: 0 };
    var n = parseInt(m[1], 16);
    return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
  }

  function rgbToHex(r, g, b) {
    function h(v) {
      var s = clampChannel(v).toString(16);
      return s.length === 1 ? '0' + s : s;
    }
    return '#' + h(r) + h(g) + h(b);
  }

  /** 非法颜色回退到给定默认值，保证写进 CSS 变量的永远是合法值 */
  function normalizeHex(value, fallback) {
    var v = String(value === undefined || value === null ? '' : value).trim();
    if (!HEX_RE.test(v)) return fallback;
    return v.toLowerCase();
  }

  /** 只认这两个键；旧版本存过的 brand/bg/panel/text 一律丢掉 */
  function normalizeAppearance(src) {
    var s = src && typeof src === 'object' ? src : {};
    return {
      sidebarBg: normalizeHex(s.sidebarBg, DEFAULT_APPEARANCE.sidebarBg),
      sidebarFg: normalizeHex(s.sidebarFg, DEFAULT_APPEARANCE.sidebarFg),
    };
  }

  /**
   * 工作台名称：去首尾空白、去掉换行/制表等控制字符、限 20 字。
   * 空值返回默认名，不返回错误——名称缺失不该拦住任何操作。
   */
  function normalizeName(raw) {
    var s = String(raw === undefined || raw === null ? '' : raw)
      .replace(/[\u0000-\u001f\u007f]/g, '')
      .trim();
    if (!s) return DEFAULT_NAME;
    return Array.from(s).slice(0, NAME_MAX).join('');
  }

  function nameTooLong(raw) {
    var s = String(raw === undefined || raw === null ? '' : raw).replace(/[\u0000-\u001f\u007f]/g, '').trim();
    return Array.from(s).length > NAME_MAX;
  }

  function channel(v) {
    var s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  }

  function luminance(hex) {
    var c = hexToRgb(hex);
    return 0.2126 * channel(c.r) + 0.7152 * channel(c.g) + 0.0722 * channel(c.b);
  }

  /** 亮度对比度（1–21）。文字与背景低于 4.5 就该提示用户 */
  function contrastRatio(a, b) {
    var la = luminance(a);
    var lb = luminance(b);
    var hi = Math.max(la, lb);
    var lo = Math.min(la, lb);
    return (hi + 0.05) / (lo + 0.05);
  }

  function isReadable(fg, bg) {
    return contrastRatio(fg, bg) >= MIN_CONTRAST;
  }

  /** 按比例把 a 混向 b（ratio=0 全 a，1 全 b），用于推导次级文字色 */
  function blend(a, b, ratio) {
    var ca = hexToRgb(a);
    var cb = hexToRgb(b);
    var t = Math.min(1, Math.max(0, Number(ratio) || 0));
    return rgbToHex(ca.r + (cb.r - ca.r) * t, ca.g + (cb.g - ca.g) * t, ca.b + (cb.b - ca.b) * t);
  }

  function darken(hex, ratio) {
    return blend(hex, '#000000', ratio);
  }

  /** 深底配白字，浅底配深字 */
  function contrastOn(hex) {
    return luminance(hex) > 0.55 ? '#1b2433' : '#ffffff';
  }

  /**
   * 侧栏整套变量：只由「背景 / 文字」两项推出来。
   *   fg2      次级文字（分组标题、未选中项、页脚说明）= 文字色向背景混 35%
   *   hover    悬停底色：深色侧栏加白 6%，浅色侧栏加黑 6%（否则白底上加白看不见）
   *   activeFg 选中项文字：跟着背景明暗走，浅色底上不能再用白字
   */
  function deriveSidebar(appearance) {
    var a = normalizeAppearance(appearance);
    return {
      bg: a.sidebarBg,
      fg: a.sidebarFg,
      fg2: blend(a.sidebarFg, a.sidebarBg, 0.35),
      hover: luminance(a.sidebarBg) > 0.5 ? 'rgba(0, 0, 0, 0.06)' : 'rgba(255, 255, 255, 0.06)',
      activeFg: contrastOn(a.sidebarBg),
    };
  }

  var API = {
    DEFAULT_APPEARANCE: DEFAULT_APPEARANCE,
    DEFAULT_NAME: DEFAULT_NAME,
    NAME_MAX: NAME_MAX,
    MIN_CONTRAST: MIN_CONTRAST,
    clampChannel: clampChannel,
    hexToRgb: hexToRgb,
    rgbToHex: rgbToHex,
    normalizeHex: normalizeHex,
    normalizeAppearance: normalizeAppearance,
    normalizeName: normalizeName,
    nameTooLong: nameTooLong,
    contrastRatio: contrastRatio,
    isReadable: isReadable,
    blend: blend,
    darken: darken,
    contrastOn: contrastOn,
    deriveSidebar: deriveSidebar,
  };

  if (root) root.WBSettingsModel = API;
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
})(typeof window !== 'undefined' ? window : null);
