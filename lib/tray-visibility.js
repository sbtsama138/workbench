'use strict';

/**
 * 主进程 · 悬浮球显隐判定（纯函数，供 main.js 与 tray-check.js 共用）
 * ---------------------------------------------------------------
 * 2026-12-30 实测 Electron 在 Windows 最小化后的状态上报：
 *   isVisible()=false、isMinimized()=true、isFocused() 仍为 true，且不发 blur 只发 minimize。
 * 旧逻辑把最小化塞进失焦路径（!isVisible || isFocused 就提前 return），导致最小化永远不显示悬浮球。
 */

/** 主窗口状态 → 是否应收起悬浮球：真正可见且未最小化才算回到前台（隐藏/最小化态迟到的 focus/show 不误收起） */
function shouldHideBall(state) {
  const s = state || {};
  if (s.destroyed) return false;
  if (s.visible === false) return false;
  if (s.minimized === true) return false;
  return true;
}

/**
 * 主窗口状态 → 失焦/最小化后是否应显示悬浮球：
 *  - 最小化：直接显示（不看 visible/focused 的上报值）
 *  - 已隐藏（关闭到托盘）：不走失焦路径（关闭处理器单独 showBall）
 *  - 仍聚焦：短促失焦前不显示
 */
function shouldShowBall(state) {
  const s = state || {};
  if (s.destroyed) return false;
  if (s.minimized === true) return true;
  if (s.visible === false) return false;
  if (s.focused === true) return false;
  return true;
}

module.exports = { shouldHideBall: shouldHideBall, shouldShowBall: shouldShowBall };
