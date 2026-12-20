'use strict';

/**
 * 项目扩展字段（迁移补默认用，纯数据清洗）：
 *   customer —— 主机厂，字符串（去首尾空白；空串表示未分组）
 *   status   —— 手动状态 doing（进行中）| done（已完成）| archived（已归档），缺省/非法回退 doing
 *   refs     —— 项目间参考关系（知识库用，见 knowledge-model.js；缺省补 []，非法项丢弃）
 * 不进 validateShape：只做静默补齐，永不让整份数据被判损坏。
 */
const { normalizeRefs } = require('../src/modules/knowledge/knowledge-model');
const PROJECT_STATUSES = ['doing', 'done', 'archived'];

function ensureProjectMeta(project) {
  let changed = false;
  if (typeof project.customer !== 'string') {
    project.customer = '';
    changed = true;
  } else if (project.customer !== project.customer.trim()) {
    project.customer = project.customer.trim();
    changed = true;
  }
  if (PROJECT_STATUSES.indexOf(project.status) === -1) {
    project.status = 'doing';
    changed = true;
  }
  const refs = normalizeRefs(project.refs, typeof project.id === 'string' ? project.id : '');
  if (JSON.stringify(refs) !== JSON.stringify(project.refs)) {
    project.refs = refs;
    changed = true;
  }
  return changed;
}

module.exports = { PROJECT_STATUSES, ensureProjectMeta };
