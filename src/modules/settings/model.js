/**
 * 设置模块 · 纯逻辑层
 * ---------------------------------------------------------------
 * 不依赖 DOM，可直接在 Node 下 require 做自检：
 *   const S = require('./src/modules/settings/model');
 * 同时挂到 window.WBSettingsModel 供渲染层使用。
 *
 * 外观 = 四套莫兰迪配色方案（a/b/c/d）+ 明暗模式（light/dark/system）。
 * 旧的 RGB 自定义配色字段（sidebarBg/sidebarFg）不再生效，读到旧对象时回落 A 浅色。
 */
(function (root) {
  'use strict';

  var DEFAULT_APPEARANCE = { scheme: 'a', mode: 'light' };
  var SCHEME_IDS = ['a', 'b', 'c', 'd'];
  var MODE_IDS = ['light', 'dark', 'system'];

  /** 方案名与卡片预览色（预览色只给设置页色卡用，与主题变量同源） */
  var SCHEMES = [
    { id: 'a', name: '晨雾蓝灰', hint: '默认 · 最轻盈', canvas: '#E9EFF2', rail: '#DDE6EC', accent: '#5B8199', ink: '#2E3D49' },
    { id: 'b', name: '暖砂陶土', hint: '暖纸 · 耐看', canvas: '#EFE8DE', rail: '#4B433C', accent: '#A8745A', ink: '#F3ECE2' },
    { id: 'c', name: '鼠尾草', hint: '灰绿 · 护眼', canvas: '#E6ECE4', rail: '#3F4C45', accent: '#6D8C79', ink: '#ECF1EB' },
    { id: 'd', name: '藕荷', hint: '淡紫 · 灵动', canvas: '#ECE8F0', rail: '#E7E1EC', accent: '#847196', ink: '#3F3749' },
  ];
  var MODES = [
    { id: 'light', name: '浅色' },
    { id: 'dark', name: '深色' },
    { id: 'system', name: '跟随系统' },
  ];
  var SCHEME_NAMES = { a: '晨雾蓝灰', b: '暖砂陶土', c: '鼠尾草', d: '藕荷' };
  var DARK_NAMES = { a: '夜雾蓝灰', b: '夜砂陶土', c: '夜鼠尾草', d: '夜藕荷' };
  var MODE_NAMES = { light: '浅色', dark: '深色', system: '跟随系统' };

  // 动效速度：off=关闭（瞬间完成）/ slow=舒缓 0.75× / normal=标准 1× / fast=轻快 1.35×
  var DEFAULT_MOTION = 'normal';
  var MOTION_IDS = ['off', 'slow', 'normal', 'fast'];
  var MOTION_LEVELS = [
    { id: 'off', name: '关闭', speed: 0 },
    { id: 'slow', name: '舒缓 0.75×', speed: 0.75 },
    { id: 'normal', name: '标准 1×', speed: 1 },
    { id: 'fast', name: '轻快 1.35×', speed: 1.35 },
  ];
  var MOTION_NAMES = { off: '关闭', slow: '舒缓 0.75×', normal: '标准 1×', fast: '轻快 1.35×' };

  var DEFAULT_NAME = '工作台';
  var NAME_MAX = 20;

  function normalizeScheme(v) {
    var s = String(v === undefined || v === null ? '' : v).trim().toLowerCase();
    return SCHEME_IDS.indexOf(s) !== -1 ? s : DEFAULT_APPEARANCE.scheme;
  }

  function normalizeMode(v) {
    var m = String(v === undefined || v === null ? '' : v).trim().toLowerCase();
    return MODE_IDS.indexOf(m) !== -1 ? m : DEFAULT_APPEARANCE.mode;
  }

  /** 只认 scheme + mode 两个键；旧结构（sidebarBg/sidebarFg 等）自动回落 A 浅色 */
  function normalizeAppearance(src) {
    var s = src && typeof src === 'object' ? src : {};
    return { scheme: normalizeScheme(s.scheme), mode: normalizeMode(s.mode) };
  }

  /** 由 mode 与系统当前深浅得出实际生效的明暗（light | dark） */
  function resolveTheme(mode, systemDark) {
    var m = normalizeMode(mode);
    if (m === 'dark') return 'dark';
    if (m === 'light') return 'light';
    return systemDark ? 'dark' : 'light';
  }

  function normalizeMotion(v) {
    var s = String(v === undefined || v === null ? '' : v).trim().toLowerCase();
    return MOTION_IDS.indexOf(s) !== -1 ? s : DEFAULT_MOTION;
  }

  function motionLabel(v) {
    return MOTION_NAMES[normalizeMotion(v)];
  }

  /** 方案显示名：深色下用「夜…」名，浅色用原名 */
  function schemeDisplayName(scheme, theme) {
    var id = normalizeScheme(scheme);
    return theme === 'dark' ? DARK_NAMES[id] : SCHEME_NAMES[id];
  }

  /** 导出摘要 / 导入确认里的外观文字，如「晨雾蓝灰 · 浅色」「藕荷 · 跟随系统」 */
  function appearanceLabel(appearance) {
    var a = normalizeAppearance(appearance);
    if (a.mode === 'dark') return DARK_NAMES[a.scheme] + ' · 深色';
    return SCHEME_NAMES[a.scheme] + ' · ' + MODE_NAMES[a.mode];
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

  var API = {
    DEFAULT_APPEARANCE: DEFAULT_APPEARANCE,
    SCHEME_IDS: SCHEME_IDS,
    MODE_IDS: MODE_IDS,
    SCHEMES: SCHEMES,
    MODES: MODES,
    SCHEME_NAMES: SCHEME_NAMES,
    DARK_NAMES: DARK_NAMES,
    MODE_NAMES: MODE_NAMES,
    DEFAULT_MOTION: DEFAULT_MOTION,
    MOTION_IDS: MOTION_IDS,
    MOTION_LEVELS: MOTION_LEVELS,
    MOTION_NAMES: MOTION_NAMES,
    DEFAULT_NAME: DEFAULT_NAME,
    NAME_MAX: NAME_MAX,
    normalizeScheme: normalizeScheme,
    normalizeMode: normalizeMode,
    normalizeAppearance: normalizeAppearance,
    normalizeMotion: normalizeMotion,
    motionLabel: motionLabel,
    resolveTheme: resolveTheme,
    schemeDisplayName: schemeDisplayName,
    appearanceLabel: appearanceLabel,
    normalizeName: normalizeName,
    nameTooLong: nameTooLong,
  };

  if (root) root.WBSettingsModel = API;
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
})(typeof window !== 'undefined' ? window : null);
