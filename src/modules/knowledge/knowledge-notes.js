/**
 * 记忆宫殿 · 笔记生成入口（兼容旧引用）
 * ---------------------------------------------------------------
 * 真正的布局与 Markdown 生成在 palace-notes.js；这里只做转发，
 * 让 lib/knowledge-vault.js 与检查脚本继续从 knowledge-notes.js 取用。
 */
(function (root) {
  'use strict';
  var req = typeof require === 'function' ? require : null;
  var P = root && root.WBKnowledgePalaceNotes ? root.WBKnowledgePalaceNotes : req ? req('./palace-notes.js') : null;
  if (!P) return;
  if (root) root.WBKnowledgeNotes = P;
  if (typeof module !== 'undefined' && module.exports) module.exports = P;
})(typeof window !== 'undefined' ? window : null);
