/**
 * 项目文件与版本 · 详情渲染片段（纯字符串，无事件、无 IO）
 * ---------------------------------------------------------------
 * 供 assets-ui.js 调用：标识、版本记录、文件关联 / 被其它文件关联列表、添加文件关联表单、详情整块。
 * 所有文本都经 esc()；数据来自档案库 state 与 projects（collectProjects 结果）。
 */
(function (root) {
  'use strict';
  var esc = root.WBOverlay.esc;
  var API = root.WBAssetsApi;
  var TYPES = [
    ['based', '基于'],
    ['reference', '引用'],
    ['deliver', '交付给'],
    ['supersede', '替代'],
  ];
  var LABELS = { based: '基于', reference: '引用', deliver: '交付给', supersede: '替代' };

  function flagsHtml(a, lagMap) {
    var out = '';
    if (a.dirty) out += '<em class="assets-flag is-dirty">有改动</em>';
    if (lagMap[a.id]) out += '<em class="assets-flag is-lag">待复核</em>';
    if (a.missing) out += '<em class="assets-flag">文件不在</em>';
    return out;
  }

  function versionRowsHtml(a) {
    return a.versions.slice().sort(function (x, y) { return y.v - x.v; }).map(function (v) {
      var cur = v.v === a.current;
      return (
        '<div class="assets-ver' + (cur ? ' is-cur' : '') + '">' +
          '<div class="assets-ver-main">' +
            '<div class="assets-ver-line"><b>v' + v.v + '</b>' +
              (cur ? '<span class="assets-pill">当前</span>' : '') +
              '<span class="assets-ver-meta">' + esc(API.fmtTime(v.at)) + ' · ' + esc(API.fmtSize(v.size)) + '</span>' +
            '</div>' +
            (v.note ? '<div class="assets-ver-note">备注：' + esc(v.note) + '</div>' : '') +
          '</div>' +
          (cur ? '' : '<button type="button" class="btn btn-sm" data-act="restore" data-v="' + v.v + '">取回</button>') +
        '</div>'
      );
    }).join('');
  }

  function refMetaHtml(r) {
    if (r.type === 'deliver') return '交付于 ' + (API.fmtTime(r.createdAt) || '');
    if (r.mode === 'latest') return '跟最新版';
    return '钉在 v' + (r.toVersion || 0);
  }

  function outRefsHtml(state, a) {
    var list = state.refs.filter(function (r) { return r.from === a.id; });
    if (!list.length) return '<div class="assets-muted">还没有文件关联。</div>';
    return list.map(function (r) {
      var t = state.assets[r.to];
      var lag = 0;
      if (r.type !== 'deliver' && r.mode !== 'latest' && t) lag = Math.max(0, t.current - (r.toVersion || 0));
      var meta = refMetaHtml(r) + (r.type !== 'deliver' && t && r.mode !== 'latest' ? '（现在 v' + t.current + '）' : '');
      return (
        '<div class="assets-ref-row">' +
          '<div class="assets-ref-main">' +
            '<span class="assets-ref-lab">' + esc(LABELS[r.type]) + '</span>' +
            '<span class="assets-ref-to">' + (r.type === 'deliver' ? esc(r.targetLabel) : t ? esc(t.name) : '（文件已删除）') + '</span>' +
            '<span class="assets-ref-meta">' + esc(meta) + '</span>' +
            (r.note ? '<span class="assets-ref-note">' + esc(r.note) + '</span>' : '') +
          '</div>' +
          '<div class="assets-ref-acts">' +
            (lag > 0 ? '<span class="assets-flag is-lag">落后 ' + lag + ' 版</span><button type="button" class="btn btn-sm" data-act="catchup" data-ref="' + esc(r.id) + '">改到最新</button>' : '') +
            '<button type="button" class="assets-x" data-act="del-ref" data-ref="' + esc(r.id) + '" title="删除文件关联" aria-label="删除文件关联">×</button>' +
          '</div>' +
        '</div>'
      );
    }).join('');
  }

  function inRefsHtml(state, a) {
    var list = state.refs.filter(function (r) { return r.to === a.id && r.type !== 'deliver'; });
    if (!list.length) return '<div class="assets-muted">还没有其它文件关联它。</div>';
    return list.map(function (r) {
      var src = state.assets[r.from];
      var lag = Math.max(0, a.current - (r.toVersion || 0));
      return (
        '<div class="assets-ref-row">' +
          '<div class="assets-ref-main">' +
            '<span class="assets-ref-lab">' + esc(LABELS[r.type] || r.type) + '</span>' +
            '<button type="button" class="assets-link" data-act="select" data-id="' + esc(r.from) + '">' + esc(src ? src.name : '（文件已删除）') + '</button>' +
            '<span class="assets-ref-meta">v' + (r.fromVersion || 1) + ' · ' + (r.mode === 'latest' ? '跟最新版' : '钉在 v' + (r.toVersion || 0)) + '</span>' +
          '</div>' +
          '<div class="assets-ref-acts">' +
            (lag > 0 ? '<span class="assets-flag is-lag">已落后 ' + lag + ' 版</span><button type="button" class="btn btn-sm" data-act="catchup" data-ref="' + esc(r.id) + '">改到最新</button>' : '') +
          '</div>' +
        '</div>'
      );
    }).join('');
  }

  function addFormHtml(state, a, view, projects) {
    if (!view.addOpen) return '<button type="button" class="assets-add-btn" data-act="add-open">＋ 添加文件关联</button>';
    var others = Object.keys(state.assets).map(function (k) {
      return state.assets[k];
    }).filter(function (x) {
      return x.id !== a.id;
    }).sort(function (x, y) {
      if (x.projectId !== y.projectId) return x.projectId < y.projectId ? -1 : 1;
      return (x.relPath || x.name) < (y.relPath || y.name) ? -1 : 1;
    });
    if (!others.length) return '<div class="assets-muted">目录里还没有其它文件可添加文件关联。</div>';
    var targetOpts = '<option value="">选择目标文件…</option>' + others.map(function (x) {
      return '<option value="' + esc(x.id) + '">' + esc(API.projectLabel(projects, x.projectId) + ' · ' + (x.relPath || x.name)) + '（v' + x.current + '）</option>';
    }).join('');
    var presets = API.DELIVER_PRESETS.map(function (p) { return '<option value="' + esc(p) + '"></option>'; }).join('');
    return (
      '<div class="assets-addform" data-addform>' +
        '<div class="assets-addrow">' +
          '<select data-add="type" aria-label="文件关联类型">' + TYPES.map(function (t) { return '<option value="' + t[0] + '">' + t[1] + '</option>'; }).join('') + '</select>' +
          '<span class="assets-addtarget" data-target="asset"><select data-add="to" aria-label="文件关联目标文件">' + targetOpts + '</select></span>' +
          '<span class="assets-addtarget" data-target="deliver" hidden><input type="text" data-add="label" maxlength="40" placeholder="给谁：常源 / 蒂源 / 景田 / 客户…" list="assets-deliver-presets"><datalist id="assets-deliver-presets">' + presets + '</datalist></span>' +
          '<select data-add="mode" aria-label="版本跟随"><option value="pin">钉在当前版</option><option value="latest">跟最新版</option></select>' +
        '</div>' +
        '<div class="assets-addrow">' +
          '<input type="text" data-add="note" maxlength="120" placeholder="备注（可选）">' +
          '<button type="button" class="btn btn-sm btn-primary" data-act="add-submit">添加</button>' +
          '<button type="button" class="btn btn-sm" data-act="add-cancel">取消</button>' +
        '</div>' +
      '</div>'
    );
  }

  function detailHtml(state, a, view, projects) {
    var lagMap = API.lagByAsset(state);
    var outN = 0;
    var inN = 0;
    state.refs.forEach(function (r) {
      if (r.from === a.id) outN++;
      if (r.to === a.id && r.type !== 'deliver') inN++;
    });
    return (
      '<div class="assets-dhead">' +
        '<div class="assets-dtitle-wrap">' +
          '<div class="assets-dtitle">' + esc(a.name) + '</div>' +
          '<div class="assets-dsub">' + esc(API.projectLabel(projects, a.projectId)) + (a.relPath ? ' › ' + esc(a.relPath) : '') + '</div>' +
        '</div>' +
        '<div class="assets-dtags"><span class="assets-v is-big">v' + a.current + '</span>' + flagsHtml(a, lagMap) + '</div>' +
      '</div>' +
      (a.missing ? '<div class="assets-warn">原位置已经找不到这个文件；可在下面任一旧版点「取回」写回原路径。</div>' : '') +
      (a.dirty ? '<div class="assets-warn">磁盘上的文件已改动、还没升版；确认后可点「升版」存成新版本。</div>' : '') +
      '<div class="assets-dbar">' +
        '<input class="assets-note" type="text" maxlength="120" placeholder="升版备注（可选），例如：发常源前终版" aria-label="升版备注" value="' + esc(view.notes[a.id] || '') + '">' +
        '<button type="button" class="btn btn-sm btn-primary" data-act="bump">升版</button>' +
        '<button type="button" class="btn btn-sm" data-act="reveal">打开位置</button>' +
        '<button type="button" class="btn btn-sm" data-act="graph">关系图</button>' +
      '</div>' +
      '<div class="assets-sec">版本记录 <span class="assets-sec-count">' + a.versions.length + '</span></div>' +
      '<div class="assets-vers">' + versionRowsHtml(a) + '</div>' +
      '<div class="assets-sec">文件关联 <span class="assets-sec-count">' + outN + '</span></div>' +
      '<div class="assets-refs">' + outRefsHtml(state, a) + '</div>' +
      addFormHtml(state, a, view, projects) +
      '<div class="assets-sec">被其它文件关联 <span class="assets-sec-count">' + inN + '</span></div>' +
      '<div class="assets-refs">' + inRefsHtml(state, a) + '</div>'
    );
  }

  root.WBAssetsViews = {
    flagsHtml: flagsHtml,
    versionRowsHtml: versionRowsHtml,
    outRefsHtml: outRefsHtml,
    inRefsHtml: inRefsHtml,
    addFormHtml: addFormHtml,
    detailHtml: detailHtml,
  };
})(window);
