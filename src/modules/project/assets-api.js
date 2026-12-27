/**
 * 项目文件与版本 · 渲染层共用小工具（项目页 / 知识库页 / 文件面板）
 * ---------------------------------------------------------------
 * 只做展示与筛选辅助，不碰磁盘；数据来自 window.wbAssets（main 进程档案库）。
 */
(function (root) {
  'use strict';

  /** 工作台数据 → 主进程 scan 需要的项目目录清单（只含已配置的根目录与标签目录） */
  function collectProjects(data) {
    var list = data && Array.isArray(data.projects) ? data.projects : [];
    var out = [];
    list.forEach(function (p) {
      if (!p || !p.id) return;
      var dirs = [];
      (p.tags || []).forEach(function (t) {
        var d = t && typeof t.path === 'string' ? t.path.trim() : '';
        if (d && dirs.indexOf(d) === -1) dirs.push(d);
      });
      out.push({
        id: String(p.id),
        name: p.name || '',
        customer: (p.customer || '').trim(),
        rootPath: typeof p.rootPath === 'string' ? p.rootPath.trim() : '',
        tagDirs: dirs,
      });
    });
    return out;
  }

  function projectOf(projects, id) {
    for (var i = 0; i < (projects || []).length; i++) {
      if (projects[i].id === id) return projects[i];
    }
    return null;
  }
  function projectLabel(projects, id) {
    var p = projectOf(projects, id);
    return p && p.name ? p.name : '项目已删除';
  }

  /** 每个「被钉在旧版」的资产 → 最大落后版数 */
  function lagByAsset(state) {
    var out = {};
    var refs = (state && Array.isArray(state.refs) && state.refs) || [];
    var assets = (state && state.assets) || {};
    refs.forEach(function (r) {
      if (!r || r.type === 'deliver' || r.mode === 'latest' || !r.to) return;
      var t = assets[r.to];
      if (!t) return;
      var lag = Math.max(0, (t.current || 1) - (r.toVersion || 0));
      if (lag && (!out[r.to] || out[r.to] < lag)) out[r.to] = lag;
    });
    return out;
  }

  /** 顶栏/知识库小卡摘要：共 N 个文件 · 待升版 a · 待复核 b 处 */
  function summarize(state) {
    var assets = Object.keys((state && state.assets) || {}).map(function (k) {
      return state.assets[k];
    });
    var lag = lagByAsset(state);
    var dirty = 0;
    var missing = 0;
    assets.forEach(function (a) {
      if (a.dirty) dirty++;
      if (a.missing) missing++;
    });
    var lagEdges = 0;
    ((state && state.refs) || []).forEach(function (r) {
      if (!r || r.type === 'deliver' || r.mode === 'latest' || !r.to) return;
      var t = state.assets[r.to];
      if (t && t.current > (r.toVersion || 0)) lagEdges++;
    });
    return {
      total: assets.length,
      dirty: dirty,
      missing: missing,
      lagEdges: lagEdges,
      lagAssets: Object.keys(lag).length,
      lagByAsset: lag,
    };
  }

  function fmtSize(n) {
    var v = Number(n) || 0;
    if (v < 1024) return v + ' B';
    if (v < 1024 * 1024) return (v / 1024).toFixed(1) + ' KB';
    if (v < 1024 * 1024 * 1024) return (v / 1024 / 1024).toFixed(1) + ' MB';
    return (v / 1024 / 1024 / 1024).toFixed(2) + ' GB';
  }

  function pad2(n) {
    return (n < 10 ? '0' : '') + n;
  }

  function fmtTime(ts, withTime) {
    var n = Number(ts);
    if (!n) return '';
    var d = new Date(n);
    if (isNaN(d.getTime())) return '';
    var s = d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
    if (withTime !== false) s += ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes());
    return s;
  }

  function fmtDay(ts) {
    var s = fmtTime(ts, false);
    return s ? s.slice(5) : '';
  }

  /** 搜索用拼接串：文件名、相对路径、各版备注、正文摘录、项目/主机厂名 */
  function haystack(asset, projects) {
    var p = projectOf(projects, asset.projectId);
    var parts = [asset.name || '', asset.relPath || '', asset.path || '', asset.text || ''];
    if (p) parts.push(p.name || '', p.customer || '');
    (asset.versions || []).forEach(function (v) {
      if (v.note) parts.push(v.note);
    });
    return parts.join('\n').toLowerCase();
  }

  root.WBAssetsApi = {
    DELIVER_PRESETS: ['常源', '蒂源', '景田'],
    collectProjects: collectProjects,
    projectOf: projectOf,
    projectLabel: projectLabel,
    lagByAsset: lagByAsset,
    summarize: summarize,
    fmtSize: fmtSize,
    fmtTime: fmtTime,
    fmtDay: fmtDay,
    haystack: haystack,
  };
})(window);
