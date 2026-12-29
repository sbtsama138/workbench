'use strict';

/**
 * 托盘悬浮球纯逻辑（无 Electron 依赖，Node 可直接 require）
 * ---------------------------------------------------------------
 * 球锚点夹取、默认位置（屏幕右侧中部）、悬停展开 bounds、tray-prefs.json 读写与待办快照规范化。
 */

const fs = require('node:fs');
const path = require('node:path');

const BALL_SIZE = 64;
const PANEL_W = 260;
const PANEL_H = 300;
const PANEL_GAP = 8;
const EXPANDED_W = BALL_SIZE + PANEL_GAP + PANEL_W;
const EDGE_MARGIN = 16;
const MAX_TODO_TEXT = 200;
const MAX_TODOS = 1000;

function isNum(v) {
  return typeof v === 'number' && isFinite(v);
}
function clampNum(v, min, max) {
  if (!isNum(v) || max < min) return min;
  return Math.min(max, Math.max(min, v));
}
/** 接受 Display 或 rect，统一成 { x, y, width, height }（缺省兜底 1280×720） */
function normalizeWorkArea(wa) {
  const r = wa && wa.workArea ? wa.workArea : wa;
  if (!r || !isNum(r.x) || !isNum(r.y) || !isNum(r.width) || !isNum(r.height)) {
    return { x: 0, y: 0, width: 1280, height: 720 };
  }
  return {
    x: Math.round(r.x),
    y: Math.round(r.y),
    width: Math.max(BALL_SIZE, Math.round(r.width)),
    height: Math.max(BALL_SIZE, Math.round(r.height)),
  };
}
/** 完整球窗夹进工作区（不把球拖出屏幕外） */
function clampBallPos(pos, workArea) {
  const a = normalizeWorkArea(workArea);
  const x = pos && isNum(pos.x) ? Math.round(pos.x) : a.x + a.width - BALL_SIZE - EDGE_MARGIN;
  const y = pos && isNum(pos.y) ? Math.round(pos.y) : a.y + Math.floor((a.height - BALL_SIZE) / 2);
  return {
    x: clampNum(x, a.x, a.x + a.width - BALL_SIZE),
    y: clampNum(y, a.y, a.y + a.height - BALL_SIZE),
  };
}
/** 默认：屏幕右侧中部，距右边缘留 EDGE_MARGIN */
function defaultBallPos(workArea) {
  const a = normalizeWorkArea(workArea);
  return clampBallPos(
    { x: a.x + a.width - BALL_SIZE - EDGE_MARGIN, y: a.y + Math.floor((a.height - BALL_SIZE) / 2) },
    a
  );
}
/**
 * 展开后的窗口 bounds 与球槽方位：
 *  - 球在屏幕右半 -> 面板向左展开（球在右），dirH='left'；
 *  - 球在下半屏 -> 面板向上展开（球在下），dirV='bottom'。
 * 正常屏幕尺寸下球在屏幕上的坐标保持不变。
 */
function expandedLayout(pos, workArea) {
  const a = normalizeWorkArea(workArea);
  const p = clampBallPos(pos, a);
  const cx = p.x + BALL_SIZE / 2;
  const cy = p.y + BALL_SIZE / 2;
  const dirH = cx > a.x + a.width / 2 ? 'left' : 'right';
  const dirV = cy > a.y + a.height / 2 ? 'bottom' : 'top';
  let ex = dirH === 'left' ? p.x - (PANEL_W + PANEL_GAP) : p.x;
  let ey = dirV === 'bottom' ? p.y - (PANEL_H - BALL_SIZE) : p.y;
  const maxX = Math.max(a.x, a.x + a.width - EXPANDED_W);
  const maxY = Math.max(a.y, a.y + a.height - PANEL_H);
  ex = clampNum(ex, a.x, maxX);
  ey = clampNum(ey, a.y, maxY);
  return { x: Math.round(ex), y: Math.round(ey), width: EXPANDED_W, height: PANEL_H, dirH: dirH, dirV: dirV };
}

/**
 * 独立待办面板窗 bounds（260×300）：球窗保持 64×64 不缩放；
 * 面板在球的侧面（dirH=left -> 面板在球左侧，dirH=right -> 右侧）、
 * 竖向与球顶/底对齐（dirV=top -> 面板顶=球顶，dirV=bottom -> 面板底=球底）。
 */
function panelLayout(pos, workArea) {
  const a = normalizeWorkArea(workArea);
  const exp = expandedLayout(pos, a);
  const x = exp.dirH === 'left' ? exp.x : exp.x + BALL_SIZE + PANEL_GAP;
  return { x: Math.round(x), y: exp.y, width: PANEL_W, height: PANEL_H, dirH: exp.dirH, dirV: exp.dirV };
}

/** 面板窗离屏位置：所有屏幕最左边界再往左，用于先在屏幕外完成系统显示动画 */
function offscreenPanelPos(pos, workArea, displays) {
  const a = normalizeWorkArea(workArea);
  let minX = a.x;
  (displays || []).forEach(function (d) { if (d && d.bounds && isNum(d.bounds.x)) minX = Math.min(minX, d.bounds.x); });
  return { x: Math.round(minX - PANEL_W - 64), y: Math.round(a.y) };
}

function loadPrefs(file) {
  if (!file) return null;
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (raw && isNum(raw.x) && isNum(raw.y)) return { x: Math.round(raw.x), y: Math.round(raw.y) };
  } catch (_) {
    /* 缺失/损坏按默认位置处理 */
  }
  return null;
}
function savePrefs(file, pos) {
  if (!file || !pos) return false;
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ x: Math.round(pos.x), y: Math.round(pos.y) }), 'utf8');
    return true;
  } catch (_) {
    return false;
  }
}
function sanitizeTodoText(v) {
  const s = String(v === undefined || v === null ? '' : v).trim();
  return s.length > MAX_TODO_TEXT ? s.slice(0, MAX_TODO_TEXT) : s;
}
function normalizeTodos(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (let i = 0; i < list.length && out.length < MAX_TODOS; i++) {
    const t = list[i];
    if (!t || typeof t !== 'object') continue;
    const text = sanitizeTodoText(t.text);
    if (!text) continue;
    out.push({
      id: t.id === undefined || t.id === null ? '' : String(t.id),
      text: text,
      done: t.done === true,
    });
  }
  return out;
}

module.exports = {
  BALL_SIZE: BALL_SIZE,
  PANEL_W: PANEL_W,
  PANEL_H: PANEL_H,
  PANEL_GAP: PANEL_GAP,
  EXPANDED_W: EXPANDED_W,
  EDGE_MARGIN: EDGE_MARGIN,
  MAX_TODO_TEXT: MAX_TODO_TEXT,
  clampNum: clampNum,
  normalizeWorkArea: normalizeWorkArea,
  clampBallPos: clampBallPos,
  defaultBallPos: defaultBallPos,
  expandedLayout: expandedLayout,
  panelLayout: panelLayout,
  offscreenPanelPos: offscreenPanelPos,
  loadPrefs: loadPrefs,
  savePrefs: savePrefs,
  sanitizeTodoText: sanitizeTodoText,
  normalizeTodos: normalizeTodos,
};
