/**
 * 知识库 · 纯逻辑（UMD，Node 可 require，渲染层挂 window.WBKnowledgeModel）
 * ---------------------------------------------------------------
 * 只管数据怎么清洗，不碰 DOM、不读写文件：
 *   - 项目参考关系 project.refs = [{ id, targetId, part, note, createdAt }]（目标项目 + 可选零件/结构 + 说明）
 *   - 知识库偏好（主进程单独存 knowledge-prefs.json）：vaultPath / autoSync / lastSyncAt / projectFolders
 * 项目 refs 由 lib/project-meta.js 在 store.migrate 中静默补齐，不进 validateShape、不改数据版本。
 */
(function (root, factory) {
  'use strict';
  var api = factory();
  if (root) root.WBKnowledgeModel = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : null, function () {
  'use strict';

  var MAX_PART = 40;
  var MAX_NOTE = 200;
  var STATUS_LABEL = { doing: '进行中', done: '已完成' };

  function str(v, max) {
    var s = v === undefined || v === null ? '' : String(v).trim();
    return max && s.length > max ? s.slice(0, max) : s;
  }
  function own(obj, key) {
    return !!obj && Object.prototype.hasOwnProperty.call(obj, key);
  }
  /** 兼容旧调用（界面状态由生命周期自动判定，见 lifecycle-model.projectStatus） */
  function normalizeStatus(v) {
    return v === 'done' ? 'done' : 'doing';
  }

  /** 单条参考关系清洗：缺 id / targetId 丢弃；自引用丢弃；字段截断 */
  function cleanRef(raw, projectId) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    var id = str(raw.id, 80);
    var targetId = str(raw.targetId, 80);
    if (!id || !targetId) return null;
    if (projectId && targetId === projectId) return null;
    var createdAt = Number(raw.createdAt);
    return {
      id: id,
      targetId: targetId,
      part: str(raw.part, MAX_PART),
      note: str(raw.note, MAX_NOTE),
      createdAt: isFinite(createdAt) && createdAt > 0 ? Math.round(createdAt) : 0,
    };
  }

  /** 规范化参考数组：丢弃非法项/自引用/重复 id，保持顺序 */
  function normalizeRefs(raw, projectId) {
    var seen = Object.create(null);
    var out = [];
    (Array.isArray(raw) ? raw : []).forEach(function (item) {
      var ref = cleanRef(item, projectId);
      if (!ref || seen[ref.id]) return;
      seen[ref.id] = true;
      out.push(ref);
    });
    return out;
  }

  /** migrate 用：project.refs 缺失/不合法时静默补默认；返回是否改动 */
  function ensureProjectRefs(project) {
    if (!project || typeof project !== 'object') return false;
    var norm = normalizeRefs(project.refs, str(project.id, 80));
    var cur = project.refs;
    var same = Array.isArray(cur) && cur.length === norm.length;
    for (var i = 0; same && i < norm.length; i++) {
      var a = cur[i];
      var b = norm[i];
      same =
        !!a && a.id === b.id && a.targetId === b.targetId && a.part === b.part && a.note === b.note &&
        Number(a.createdAt) === b.createdAt;
    }
    if (same) return false;
    project.refs = norm;
    return true;
  }

  /** 新建参考关系（id 由调用方传入，如 storage.uid('ref')） */
  function makeRef(input, id, now) {
    var src = input && typeof input === 'object' ? input : {};
    var ref = cleanRef(
      {
        id: id || src.id,
        targetId: src.targetId,
        part: src.part,
        note: src.note,
        createdAt: now || src.createdAt || Date.now(),
      },
      ''
    );
    return ref;
  }

  /** 参考是否指向存在的项目（供清理/显示用） */
  function refsOf(project) {
    return normalizeRefs(project && project.refs, str(project && project.id, 80));
  }

  /** 知识库偏好规范化（路径仅 trim，是否合法由主进程校验） */
  function normalizeConfig(raw) {
    var src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    var folders = {};
    if (src.projectFolders && typeof src.projectFolders === 'object' && !Array.isArray(src.projectFolders)) {
      Object.keys(src.projectFolders).forEach(function (id) {
        var v = str(src.projectFolders[id], 160);
        if (str(id, 80) && v) folders[str(id, 80)] = v;
      });
    }
    var last = Number(src.lastSyncAt);
    return {
      vaultPath: str(src.vaultPath, 1024),
      autoSync: src.autoSync !== false,
      lastSyncAt: isFinite(last) && last > 0 ? Math.round(last) : 0,
      projectFolders: folders,
    };
  }

  /** 项目状态中文名 */
  function statusLabel(v) {
    return STATUS_LABEL[normalizeStatus(v)];
  }

  /** 目标项目在列表里查名字（已删除返回空串） */
  function projectNameOf(list, id) {
    var arr = Array.isArray(list) ? list : [];
    for (var i = 0; i < arr.length; i++) {
      if (arr[i] && arr[i].id === id) return str(arr[i].name) || '未命名项目';
    }
    return '';
  }

  return {
    MAX_PART: MAX_PART,
    MAX_NOTE: MAX_NOTE,
    STATUS_LABEL: STATUS_LABEL,
    str: str,
    own: own,
    normalizeStatus: normalizeStatus,
    statusLabel: statusLabel,
    cleanRef: cleanRef,
    normalizeRefs: normalizeRefs,
    ensureProjectRefs: ensureProjectRefs,
    makeRef: makeRef,
    refsOf: refsOf,
    normalizeConfig: normalizeConfig,
    projectNameOf: projectNameOf,
  };
});
