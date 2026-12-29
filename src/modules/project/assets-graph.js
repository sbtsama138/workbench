/**
 * 项目文件关系图（SVG 一屏）
 * ---------------------------------------------------------------
 * 以当前文件为中心，把「它的文件关联 / 被谁文件关联」画成一圈节点：
 *   - 实线卡片 = 项目文件（可点，切到那个文件详情的「查看关系图」仍可返回）
 *   - 虚线/浅色卡片 = 「交付给 某厂」的交付节点（不可点）
 * 只负责纯展示字符串；交互由 assets-ui.js 的事件委托处理（读 data-id）。
 */
(function (root) {
  'use strict';
  var esc = root.WBOverlay.esc;
  var API = root.WBAssetsApi;

  function cut(s, n) {
    s = String(s || '');
    return s.length > n ? s.slice(0, n - 1) + '…' : s;
  }

  function nodeSvg(cx, cy, name, sub, opts) {
    var o = opts || {};
    var w = o.w || 152;
    var h = 46;
    var x = cx - w / 2;
    var y = cy - h / 2;
    var cls = 'assets-g-node' + (o.leaf ? ' is-leaf' : '') + (o.focus ? ' is-focus' : '');
    var attr = o.focus || o.leaf ? '' : ' data-act="select" data-id="' + esc(o.id) + '"';
    return (
      '<g class="' + cls + '"' + attr + '>' +
      '<rect x="' + x.toFixed(1) + '" y="' + y.toFixed(1) + '" width="' + w + '" height="' + h + '" rx="10" />' +
      '<text class="assets-g-name" x="' + cx.toFixed(1) + '" y="' + (cy - 7).toFixed(1) + '" text-anchor="middle">' + esc(cut(name, 14)) + '</text>' +
      '<text class="assets-g-sub" x="' + cx.toFixed(1) + '" y="' + (cy + 11).toFixed(1) + '" text-anchor="middle">' + esc(cut(sub, 18)) + '</text>' +
      '</g>'
    );
  }

  /**
   * @param {object} state 档案库状态
   * @param {string} focusId 当前文件
   * @param {object[]} projects collectProjects 结果
   * @returns {string} HTML（无关联时是说明 div，有则 svg）
   */
  function render(state, focusId, projects) {
    var assets = (state && state.assets) || {};
    var focus = assets[focusId];
    if (!focus) return '';
    var lagMap = API.lagByAsset(state);
    var boxes = {}; // key -> {name, sub, labels:[], leaf, id}
    function addBox(key, info) {
      if (!boxes[key]) boxes[key] = { key: key, name: info.name || '', sub: info.sub || '', labels: [], leaf: !!info.leaf, id: info.id || '' };
      if (info.label && boxes[key].labels.indexOf(info.label) === -1) boxes[key].labels.push(info.label);
    }
    function subFor(a) {
      var s = 'v' + (a.current || 1);
      if (a.dirty) s += ' · 有改动';
      if (lagMap[a.id]) s += ' · 落后 ' + lagMap[a.id] + ' 版';
      if (a.missing) s += ' · 文件不在';
      return s;
    }

    (state.refs || []).forEach(function (r) {
      if (!r) return;
      if (r.from === focusId) {
        if (r.type === 'deliver') {
          addBox('d:' + r.id, { name: '交付给 ' + r.targetLabel, sub: API.fmtDay(r.createdAt) || '交付', leaf: true, label: '交付给' });
        } else {
          var t = assets[r.to];
          if (!t) return;
          var lag = r.mode === 'pin' ? Math.max(0, t.current - (r.toVersion || 0)) : 0;
          var lb = ({ based: '基于', reference: '引用', supersede: '替代' }[r.type] || r.type) +
            (r.mode === 'pin' ? ' @v' + r.toVersion : ' · 跟最新') + (lag ? ' · 落后' + lag + '版' : '');
          addBox(t.id, { id: t.id, name: t.name, sub: subFor(t), label: lb });
        }
      } else if (r.to === focusId && r.type !== 'deliver') {
        var src = assets[r.from];
        if (!src) return;
        var lb2 = '被' + ({ based: '基于', reference: '引用', supersede: '替代' }[r.type] || r.type) +
          (r.mode === 'latest' ? ' · 跟最新' : ' @v' + (r.fromVersion || 1));
        addBox(src.id, { id: src.id, name: src.name, sub: subFor(src), label: lb2 });
      }
    });

    var list = Object.keys(boxes).map(function (k) {
      return boxes[k];
    });
    if (!list.length) {
      return '<div class="assets-g-empty">这个文件还没有文件关联。<br>回到详情点「＋ 添加文件关联」，可以从「基于 / 引用 / 交付给 / 替代」里选一种。</div>';
    }
    var hidden = 0;
    if (list.length > 6) {
      hidden = list.length - 6;
      list = list.slice(0, 6);
    }

    var W = 680;
    var H = 340;
    var cx = 340;
    var cy = 170;
    var n = list.length;
    var parts = [];
    parts.push('<svg class="assets-g-svg" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="文件关联图">');
    parts.push(
      '<defs><marker id="assets-arrowhead" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">' +
        '<path d="M2 1L8 5L2 9" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></marker></defs>'
    );

    var pos = [];
    for (var i = 0; i < n; i++) {
      var ang = -Math.PI / 2 + (i * 2 * Math.PI) / n;
      pos.push({ x: cx + Math.cos(ang) * 196, y: cy + Math.sin(ang) * 112 });
    }
    // 先画线，再画卡片，标签最后
    for (var j = 0; j < n; j++) {
      var b = list[j];
      var px = pos[j].x;
      var py = pos[j].y;
      parts.push(
        '<line class="assets-g-edge" x1="' + cx + '" y1="' + cy + '" x2="' + px.toFixed(1) + '" y2="' + py.toFixed(1) + '" marker-end="url(#assets-arrowhead)" />'
      );
      var mx = cx + (px - cx) * 0.52;
      var my = cy + (py - cy) * 0.52;
      parts.push(
        '<text class="assets-g-label" x="' + mx.toFixed(1) + '" y="' + (my - 4).toFixed(1) + '" text-anchor="middle">' + esc(cut(b.labels[0], 14)) + '</text>'
      );
    }
    parts.push(nodeSvg(cx, cy, focus.name, 'v' + focus.current + ' · 当前' + (focus.dirty ? ' · 有改动' : ''), { focus: true, id: focus.id, w: 168 }));
    for (var k = 0; k < n; k++) {
      var nb = list[k];
      parts.push(nodeSvg(pos[k].x, pos[k].y, nb.name, nb.sub, { leaf: nb.leaf, id: nb.id, w: 158 }));
    }
    parts.push('</svg>');
    parts.push(
      '<p class="assets-g-note">点任一文件卡片可切到它的详情；连线文字是关系与钉住的版本。' +
        (hidden ? ' 另有 ' + hidden + ' 个文件关联未画出。' : '') +
        '</p>'
    );
    return parts.join('');
  }

  root.WBAssetsGraph = { render: render };
})(window);
