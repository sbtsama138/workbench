'use strict';

/**
 * 新建项目预设 · 主进程默认值
 * ---------------------------------------------------------------
 * 只负责 settings.newProjectPreset 的结构兜底：旧数据缺字段或类型不对时
 * 补成 { sections: [] } 并告诉 migrate 需要落盘。
 * 为什么单独拆出来：store.js 已到行数基线，校验与展开留在渲染层
 * preset-model.js，这里只保留最小默认值逻辑，避免两份口径漂移。
 */
function ensurePreset(settings) {
  const cur = settings && settings.newProjectPreset;
  if (!cur || typeof cur !== 'object' || Array.isArray(cur) || !Array.isArray(cur.sections)) {
    settings.newProjectPreset = { sections: [] };
    return true;
  }
  return false;
}

module.exports = { ensurePreset };
