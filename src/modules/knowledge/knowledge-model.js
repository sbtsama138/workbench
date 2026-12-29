/**
 * 知识库 · 纯逻辑（UMD，Node 可 require，渲染层挂 window.WBKnowledgeModel）
 * ---------------------------------------------------------------
 * 只管数据怎么清洗，不碰 DOM、不读写文件：
 *   - 项目参考关系 project.refs = [{ id, kind, ... , createdAt }]
 *       kind=project  : 工作台内的另一个项目 { targetId, part, note }
 *       kind=external : 外部项目 { name, customer, path, part, note }
 *       kind=standard : 标准件库里的标准件 { category, name, note }
 *   - 知识库偏好（主进程单独存 knowledge-prefs.json）：
 *       vaultPath / autoSync / lastSyncAt / projectFolders / standardPartsPath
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
  var MAX_NAME = 60;
  var MAX_CUSTOMER = 20;
  var MAX_PATH = 1024;
  var STATUS_LABEL = { doing: '进行中', done: '已完成' };
  var REF_KINDS = ['project', 'external', 'standard'];
  var REF_KIND_LABEL = { project: '工作台项目', external: '外部参考', standard: '标准件' };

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

  /** 单条参考关系清洗：缺必要字段丢弃；自引用（仅项目类）丢弃；字段截断 */
  function cleanRef(raw, projectId) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    var id = str(raw.id, 80);
    if (!id) return null;
    var kind = raw.kind === 'external' || raw.kind === 'standard' ? raw.kind : 'project';
    var createdAt = Number(raw.createdAt);
    createdAt = isFinite(createdAt) && createdAt > 0 ? Math.round(createdAt) : 0;
    var part = str(raw.part, MAX_PART);
    var note = str(raw.note, MAX_NOTE);
    if (kind === 'project') {
      var targetId = str(raw.targetId, 80);
      if (!targetId) return null;
      if (projectId && targetId === projectId) return null;
      return { id: id, kind: 'project', targetId: targetId, part: part, note: note, createdAt: createdAt };
    }
    if (kind === 'external') {
      var name = str(raw.name, MAX_NAME);
      var path = str(raw.path, MAX_PATH);
      if (!name || !path) return null;
      var ext = {
        id: id,
        kind: 'external',
        name: name,
        customer: str(raw.customer, MAX_CUSTOMER),
        path: path,
        part: part,
        note: note,
        createdAt: createdAt,
      };
      var extRefId = str(raw.refId, 40);
      if (extRefId) ext.refId = extRefId;
      return ext;
    }
    var category = str(raw.category, MAX_NAME);
    var partName = str(raw.name, MAX_NAME);
    if (!category || !partName) return null;
    var std = { id: id, kind: 'standard', category: category, name: partName, note: note, createdAt: createdAt };
    var stdRefId = str(raw.refId, 40);
    if (stdRefId) std.refId = stdRefId;
    return std;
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
    if (JSON.stringify(norm) === JSON.stringify(project.refs)) return false;
    project.refs = norm;
    return true;
  }

  /** 新建参考关系（id 由调用方传入，如 storage.uid('ref')） */
  function makeRef(input, id, now) {
    var src = input && typeof input === 'object' ? input : {};
    return cleanRef(
      {
        id: id || src.id,
        kind: src.kind,
        targetId: src.targetId,
        name: src.name,
        customer: src.customer,
        path: src.path,
        category: src.category,
        part: src.part,
        note: src.note,
        refId: src.refId,
        createdAt: now || src.createdAt || Date.now(),
      },
      ''
    );
  }

  /** 参考数组（已清洗） */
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
    var myNotes = {};
    if (src.myNotes && typeof src.myNotes === 'object' && !Array.isArray(src.myNotes)) {
      Object.keys(src.myNotes).forEach(function (id) {
        var v = str(src.myNotes[id], 240);
        if (str(id, 80) && v) myNotes[str(id, 80)] = v;
      });
    }
    var digests = {};
    if (src.digests && typeof src.digests === 'object' && !Array.isArray(src.digests)) {
      Object.keys(src.digests).forEach(function (rel) {
        var v = str(src.digests[rel], 80);
        if (v) digests[str(rel, 240)] = v;
      });
    }
    var last = Number(src.lastSyncAt);
    return {
      vaultPath: str(src.vaultPath, 1024),
      standardPartsPath: str(src.standardPartsPath, 1024),
      autoSync: src.autoSync !== false,
      lastSyncAt: isFinite(last) && last > 0 ? Math.round(last) : 0,
      layout: Number(src.layout) === 2 ? 2 : 0,
      projectFolders: folders,
      myNotes: myNotes,
      digests: digests,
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
    MAX_NAME: MAX_NAME,
    MAX_CUSTOMER: MAX_CUSTOMER,
    MAX_PATH: MAX_PATH,
    STATUS_LABEL: STATUS_LABEL,
    REF_KINDS: REF_KINDS,
    REF_KIND_LABEL: REF_KIND_LABEL,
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
