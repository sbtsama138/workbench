'use strict';

/**
 * 项目扩展字段（迁移补默认用，纯数据清洗）：
 *   customer —— 主机厂，字符串（去首尾空白；空串表示未分组）
 *   status   —— 旧版手动状态字段（已停用，仅兼容旧数据；界面状态按甘特图日期与交付物自动计算）
 *   refs     —— 项目参考关系（知识库用，见 knowledge-model.js；含工作台项目/外部参考/标准件三类，缺省补 []，非法项丢弃）
 * 不进 validateShape：只做静默补齐，永不让整份数据被判损坏。
 */
const { normalizeRefs } = require('../src/modules/knowledge/knowledge-model');
const PROJECT_STATUSES = ['doing', 'done'];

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
  ['sectionArchive', 'archiveLog', 'mdArchive'].forEach((k) => {
    if (Array.isArray(project[k])) return;
    if (Object.prototype.hasOwnProperty.call(project, k)) changed = true;
    project[k] = [];
  });
  const refs = normalizeRefs(project.refs, typeof project.id === 'string' ? project.id : '');
  if (JSON.stringify(refs) !== JSON.stringify(project.refs)) {
    project.refs = refs;
    changed = true;
  }
  return changed;
}

module.exports = { PROJECT_STATUSES, ensureProjectMeta };
