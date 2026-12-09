/**
 * 工作流自由画布
 * ---------------------------------------------------------------
 * 自研，不依赖第三方库。世界坐标由数据里的 x/y/w/h 决定，
 * 视图（缩放 / 平移）只存在本实例内，不落盘。
 *
 * 交互：
 *   - 拖节点移动；Shift 点击加选；空白拖动框选
 *   - 节点右下角手柄改大小；四边圆点拖出连线
 *   - 点击连线选中，端点可拖动改接，Delete 删除，空白右键新建阶段
 *   - 滚轮缩放（含 Ctrl/⌘ 触控板捏合），Shift+滚轮横向平移，空格 / 中键拖动平移
 *   - 拖动与改大小按 22px 网格吸附，背景点阵随缩放/平移与网格重合
 *
 * 落盘约定：
 *   拖动过程只改 DOM；mouseup 一次性写坐标，写入带 skipPanels，
 *   避免「保存 → 重绘 → 打断交互」回环。
 *
 * 对外：H.canvas.render(host, project, { colors, api }) → { update, destroy, fit }
 */
(function (root) {
  'use strict';
  var H = (root.WBHome = root.WBHome || {});
  var NS = 'http://www.w3.org/2000/svg';

  var MIN_SCALE = 0.3;
  var MAX_SCALE = 2.2;
  var DRAG_THRESHOLD = 3;
  var FIT_PAD = 36;

  function el(tag, cls, text) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function svgEl(tag, attrs) {
    var node = document.createElementNS(NS, tag);
    Object.keys(attrs || {}).forEach(function (k) {
      node.setAttribute(k, attrs[k]);
    });
    return node;
  }

  function num(v) {
    var n = parseFloat(v);
    return isFinite(n) ? n : 0;
  }

  function statusChip(stage) {
    var done = stage.status === 'done';
    return el('span', 'mm-status ' + (done ? 'is-done' : 'is-pending'), done ? '已完成' : '未完成');
  }

  function deadlineLine(stage, overdue) {
    var line = el('div', 'mm-line');
    line.appendChild(el('span', 'mm-k', '截止'));
    var value = el('span', 'mm-v' + (overdue ? ' is-late' : ''), stage.deadline || '未设置');
    line.appendChild(value);
    if (overdue) {
      line.appendChild(el('span', 'mm-late-tag', '逾期 ' + H.model.daysOverdue(stage) + ' 天'));
    }
    return line;
  }

  function fieldLine(field, value) {
    var line = el('div', 'mm-line');
    line.appendChild(el('span', 'mm-k', field.name));
    if (field.type === 'progress') {
      var n = Math.max(0, Math.min(100, Number(value) || 0));
      var bar = el('i', 'mm-bar');
      var fill = el('b');
      fill.style.width = n + '%';
      bar.appendChild(fill);
      line.appendChild(bar);
      line.appendChild(el('span', 'mm-v mm-v-num', Math.round(n) + '%'));
    } else {
      var text = H.fields.formatValue(field, value);
      line.appendChild(el('span', 'mm-v', text || '—'));
    }
    return line;
  }

  H.canvas = {
    render: function (host, project, opts) {
      var M = H.canvasModel;
      opts = opts || {};

      var state = {
        project: project,
        api: opts.api || {},
        colors: opts.colors || { currentColor: '#2563eb', normalColor: '#eef2f7' },
        scale: 1,
        offsetX: 0,
        offsetY: 0,
        selected: {},
        selectedLink: null,
        // 连线乐观预览：落盘是异步的，保存期间先按这份 links 画，成功/失败后清掉
        pendingLinks: null,
        // 失败提示节流：上一次保存成功后的第一次失败才弹窗
        saveAlerted: false,
        drag: null,
        nodeEls: {},
        spaceDown: false,
        destroyed: false,
      };

      // ---------------- DOM ----------------
      host.innerHTML = '';
      host.classList.add('cv-host');
      host.tabIndex = 0;

      var viewport = el('div', 'cv-viewport');
      var world = el('div', 'cv-world');
      var svg = svgEl('svg', { class: 'cv-links' });
      var nodesBox = el('div', 'cv-nodes');

      // 箭头随线色变化（context-stroke），选中时不用单独改箭头颜色
      var defs = svgEl('defs');
      var marker = svgEl('marker', {
        id: 'cv-arrow',
        viewBox: '0 0 10 10',
        refX: '9',
        refY: '5',
        markerWidth: '6',
        markerHeight: '6',
        orient: 'auto-start-reverse',
      });
      marker.appendChild(svgEl('path', { d: 'M 0 0 L 10 5 L 0 10 z', fill: 'context-stroke' }));
      defs.appendChild(marker);
      svg.appendChild(defs);
      world.appendChild(svg);
      world.appendChild(nodesBox);
      viewport.appendChild(world);
      host.appendChild(viewport);

      var marquee = el('div', 'cv-marquee');
      marquee.hidden = true;
      host.appendChild(marquee);

      var draftPath = svgEl('path', { class: 'cv-link is-draft' });
      svg.appendChild(draftPath);
      draftPath.style.display = 'none';

      // ---------------- 视图 ----------------
      /** 正模：offset 为负时也要得到 [0, m) 内的相位；非有限值不参与运算。 */
      function posMod(v, m) {
        if (!isFinite(v) || !isFinite(m) || !m) return 0;
        var r = v % m;
        return r < 0 ? r + m : r;
      }

      function applyView() {
        world.style.transform =
          'translate(' + state.offsetX + 'px,' + state.offsetY + 'px) scale(' + state.scale + ')';
        // 端口命中区按屏幕尺寸反算世界尺寸，需要把缩放暴露给 CSS
        host.style.setProperty('--cv-scale', String(state.scale));
        // 点阵背景跟随缩放/平移：radial-gradient 的圆心在 tile 中心，
        // 所以相位要减去 cell/2，可见圆点才落回 ORIGIN + 22k 的网格点上
        var cell = M.GRID * state.scale;
        var px = posMod(state.offsetX + M.ORIGIN_X * state.scale - cell / 2, cell);
        var py = posMod(state.offsetY + M.ORIGIN_Y * state.scale - cell / 2, cell);
        viewport.style.backgroundSize = cell + 'px ' + cell + 'px';
        viewport.style.backgroundPosition = px + 'px ' + py + 'px';
      }

      function viewRect() {
        return viewport.getBoundingClientRect();
      }

      function toWorld(clientX, clientY) {
        var r = viewRect();
        return {
          x: (clientX - r.left - state.offsetX) / state.scale,
          y: (clientY - r.top - state.offsetY) / state.scale,
        };
      }

      function rects() {
        var out = [];
        Object.keys(state.nodeEls).forEach(function (id) {
          out.push(readGeom(id));
        });
        return out;
      }

      function fit() {
        var rs = rects();
        var vw = viewport.clientWidth;
        var vh = viewport.clientHeight;
        if (!rs.length) {
          state.scale = 1;
          state.offsetX = 0;
          state.offsetY = 0;
          applyView();
          return;
        }
        var b = M.bounds(rs, FIT_PAD);
        if (!b.w || !b.h || !vw || !vh) return;
        var scale = Math.min(vw / b.w, vh / b.h, 1);
        scale = Math.max(MIN_SCALE, Math.min(MAX_SCALE, scale));
        state.scale = scale;
        state.offsetX = (vw - b.w * scale) / 2 - b.x * scale;
        state.offsetY = (vh - b.h * scale) / 2 - b.y * scale;
        applyView();
      }

      function zoomAt(clientX, clientY, factor) {
        var s0 = state.scale;
        var s1 = Math.max(MIN_SCALE, Math.min(MAX_SCALE, s0 * factor));
        if (Math.abs(s1 - s0) < 0.0001) return;
        var r = viewRect();
        var px = clientX - r.left;
        var py = clientY - r.top;
        state.offsetX = px - (px - state.offsetX) * (s1 / s0);
        state.offsetY = py - (py - state.offsetY) * (s1 / s0);
        state.scale = s1;
        applyView();
      }

      // ---------------- 节点 ----------------
      function applyGeom(id, g) {
        var n = state.nodeEls[id];
        if (!n || !g) return;
        n.style.left = g.x + 'px';
        n.style.top = g.y + 'px';
        n.style.width = g.w + 'px';
        n.style.height = g.h + 'px';
      }

      function readGeom(id) {
        var n = state.nodeEls[id];
        if (!n) return { x: 0, y: 0, w: 0, h: 0 };
        return {
          x: num(n.style.left),
          y: num(n.style.top),
          w: num(n.style.width) || n.offsetWidth,
          h: num(n.style.height) || n.offsetHeight,
        };
      }

      function buildNode(stage, index) {
        var current = !!stage.isCurrent;
        var overdue = H.model.isOverdue(stage);
        var bg = current ? state.colors.currentColor : state.colors.normalColor;
        var node = el(
          'div',
          'cv-node mm-stage' + (current ? ' is-current' : '') + (overdue ? ' is-overdue' : '')
        );
        node.dataset.id = stage.id;
        node.style.background = bg;
        node.style.color = H.model.contrastOn(bg);
        node.title = '右键编辑阶段 · 拖动四边圆点连到其他阶段';

        var inner = el('div', 'cv-inner');
        var head = el('div', 'mm-head');
        head.appendChild(el('span', 'mm-idx', String(index + 1).padStart(2, '0')));
        if (current) head.appendChild(el('span', 'mm-flag', '当前阶段'));
        head.appendChild(statusChip(stage));
        inner.appendChild(head);

        inner.appendChild(el('div', 'mm-title', stage.name || '未命名阶段'));
        inner.appendChild(deadlineLine(stage, overdue));

        var shown = 0;
        (state.project.fields || []).forEach(function (field) {
          var value = stage.values ? stage.values[field.id] : undefined;
          var text = H.fields.formatValue(field, value);
          if (!text || text === '否') return;
          inner.appendChild(fieldLine(field, value));
          shown++;
        });
        if (!shown) {
          inner.appendChild(
            el('div', 'mm-hint', (state.project.fields || []).length ? '字段未填写' : '右键添加字段')
          );
        }
        node.appendChild(inner);

        var rz = el('i', 'cv-resize');
        rz.title = '拖动调整大小';
        node.appendChild(rz);

        ['t', 'r', 'b', 'l'].forEach(function (side) {
          var port = el('i', 'cv-port cv-port-' + side);
          port.dataset.side = side;
          port.title = '拖到另一个阶段建立连线';
          node.appendChild(port);
        });

        if (state.selected[stage.id]) node.classList.add('is-selected');
        return node;
      }

      /** 数据坐标即真相；数据缺几何时按索引兜底，保证一定能画出来。 */
      function geomOf(stage, index) {
        if (M.complete(stage)) {
          return M.clampGeom({ x: stage.x, y: stage.y, w: stage.w, h: stage.h });
        }
        return {
          x: M.ORIGIN_X + index * (M.DEFAULT_W + M.GAP),
          y: M.ORIGIN_Y,
          w: M.DEFAULT_W,
          h: M.DEFAULT_H,
        };
      }

      function syncNodes() {
        var stages = (state.project && state.project.stages) || [];
        var alive = {};
        stages.forEach(function (stage, i) {
          alive[stage.id] = true;
          var node = state.nodeEls[stage.id];
          if (!node) {
            node = buildNode(stage, i);
            nodesBox.appendChild(node);
          } else {
            var fresh = buildNode(stage, i);
            nodesBox.replaceChild(fresh, node);
            node = fresh;
          }
          state.nodeEls[stage.id] = node;
          applyGeom(stage.id, geomOf(stage, i));
        });
        Object.keys(state.nodeEls).forEach(function (id) {
          if (alive[id]) return;
          var n = state.nodeEls[id];
          if (n && n.parentNode) n.parentNode.removeChild(n);
          delete state.nodeEls[id];
          delete state.selected[id];
        });
      }

      // ---------------- 连线 ----------------
      /**
       * 最新项目。
       * ---------------------------------------------------------------
       * 画布落盘走 saveCanvas，写入带 skipPanels: ['mindmap']，所以保存后
       * 画布不会重绘，state.project 仍是「上一次重绘时」的快照。
       * 拉线/删线时若拿这份快照的 links 整表写回，会冲掉别处（对话框、
       * 其他面板）刚改的内容。因此一律先问数据层要当前项目。
       */
      function latestProject() {
        if (state.api.latestProject) {
          try {
            var p = state.api.latestProject();
            if (p) return p;
          } catch (_) {
            /* 取不到就退回快照 */
          }
        }
        return state.project;
      }

      function linkList() {
        if (state.pendingLinks) return state.pendingLinks;
        var p = latestProject();
        return p && Array.isArray(p.links) ? p.links : [];
      }

      function paintLinks() {
        // 保留 defs 与 draftPath
        Array.prototype.slice.call(svg.querySelectorAll('.cv-link:not(.is-draft), .cv-end')).forEach(function (n) {
          n.parentNode.removeChild(n);
        });

        linkList().forEach(function (link) {
          var a = readGeom(link.from);
          var b = readGeom(link.to);
          if (!a.w || !b.w) return;
          var d = M.linkPath(a, b);
          var hit = svgEl('path', { d: d, class: 'cv-link-hit' });
          hit.dataset.id = link.id;
          var line = svgEl('path', { d: d, class: 'cv-link' + (state.selectedLink === link.id ? ' is-selected' : '') });
          line.dataset.id = link.id;
          svg.appendChild(hit);
          svg.appendChild(line);
        });

        if (state.selectedLink && linkList().some(function (l) { return l.id === state.selectedLink; })) {
          var link = linkList().filter(function (l) { return l.id === state.selectedLink; })[0];
          var a = readGeom(link.from);
          var b = readGeom(link.to);
          if (a.w && b.w) {
            var p = M.pickSides(a, b);
            var from = svgEl('circle', { cx: p.x1, cy: p.y1, r: 6, class: 'cv-end' });
            from.dataset.id = link.id;
            from.dataset.end = 'from';
            var to = svgEl('circle', { cx: p.x2, cy: p.y2, r: 6, class: 'cv-end' });
            to.dataset.id = link.id;
            to.dataset.end = 'to';
            svg.appendChild(from);
            svg.appendChild(to);
          }
        }
      }

      /**
       * 落盘。成功/失败都在这里收口：
       *   - 成功：state.project 换成最新项目对象（只换引用，不重绘、不重置视图/选中），
       *           把本次写入涉及的节点几何对齐到磁盘，并复位失败提示节流
       *   - 失败：只把本次 patch 涉及的节点几何恢复到已落盘数据，清掉临时 draft 与选中态，
       *           只在「上一次成功后的第一次失败」弹一次提示
       * 两个回调都带上本次 patch：重叠保存时（A 还在途就拖了 B）不能按整份数据回滚，
       * 否则会把属于另一笔保存的节点也拖回旧位置，而那一笔成功后只换引用不回写几何。
       */
      function persistCanvas(patch) {
        if (!state.api.saveCanvas) return;
        var pending;
        try {
          pending = state.api.saveCanvas(patch);
        } catch (e) {
          onSaveFailed(e && e.message, patch);
          return;
        }
        if (!pending || typeof pending.then !== 'function') return;
        pending.then(
          function (res) {
            if (res && res.ok) onSaveSucceeded(patch);
            else onSaveFailed(res && res.error, patch);
          },
          function (e) {
            onSaveFailed(e && e.message, patch);
          }
        );
      }

      /** patch 涉及的 stage id；patch 没带 stages 时返回 null，表示「全量」。 */
      function patchStageIds(patch) {
        if (!patch || !Array.isArray(patch.stages)) return null;
        var ids = [];
        patch.stages.forEach(function (g) {
          if (g && g.id) ids.push(g.id);
        });
        return ids;
      }

      function onSaveSucceeded(patch) {
        state.saveAlerted = false;
        var hadPendingLinks = !!state.pendingLinks;
        state.pendingLinks = null;
        var latest = latestProject();
        if (latest) state.project = latest;
        // 磁盘已是新坐标，画面不能停在旧位置；正在拖动时跳过，别把卡片拽回去
        if (!state.drag) alignGeomWithData(latest, patch);
        if (hadPendingLinks) paintLinks();
      }

      function restoreGeomFromData(patch) {
        var ids = patchStageIds(patch);
        var stages = (state.project && state.project.stages) || [];
        stages.forEach(function (stage) {
          if (!M.complete(stage)) return;
          if (ids && ids.indexOf(stage.id) === -1) return;
          applyGeom(stage.id, M.clampGeom({ x: stage.x, y: stage.y, w: stage.w, h: stage.h }));
        });
      }

      /**
       * 按已落盘数据校正画面几何。
       * 只校正本次 patch 涉及的节点：其他节点可能属于仍在途的另一笔保存，
       * 拿旧引用整片校正会把它们拽回旧位置。
       */
      function alignGeomWithData(project, patch) {
        var ids = patchStageIds(patch);
        if (!project || !ids || !ids.length) return;
        var changed = false;
        (project.stages || []).forEach(function (stage) {
          if (!M.complete(stage)) return;
          if (ids.indexOf(stage.id) === -1) return;
          applyGeom(stage.id, M.clampGeom({ x: stage.x, y: stage.y, w: stage.w, h: stage.h }));
          changed = true;
        });
        if (changed) paintLinks();
      }

      function onSaveFailed(error, patch) {
        restoreGeomFromData(patch);
        state.pendingLinks = null;
        state.selectedLink = null;
        clearSelection();
        paintLinks();
        if (!state.saveAlerted) {
          state.saveAlerted = true;
          window.alert('保存画布失败：' + (error || '未知错误'));
        }
      }

      function saveLinks(next) {
        state.pendingLinks = next;
        paintLinks();
        persistCanvas({ links: next });
      }

      // ---------------- 选择 ----------------
      function clearSelection() {
        state.selected = {};
        Object.keys(state.nodeEls).forEach(function (id) {
          state.nodeEls[id].classList.remove('is-selected');
        });
      }

      function selectNode(id, additive) {
        if (!additive) clearSelection();
        state.selected[id] = true;
        if (state.nodeEls[id]) state.nodeEls[id].classList.add('is-selected');
      }

      function selectLink(id) {
        clearSelection();
        state.selectedLink = state.selectedLink === id ? null : id;
        paintLinks();
      }

      function selectedIds() {
        return Object.keys(state.selected);
      }

      // ---------------- 拖拽 ----------------
      function endDrag() {
        document.removeEventListener('mousemove', onMove, true);
        document.removeEventListener('mouseup', onUp, true);
        state.drag = null;
        draftPath.style.display = 'none';
        marquee.hidden = true;
        document.body.style.cursor = '';
      }

      function onMove(e) {
        var drag = state.drag;
        if (!drag) return;

        if (drag.mode === 'pan') {
          state.offsetX = drag.ox + (e.clientX - drag.sx);
          state.offsetY = drag.oy + (e.clientY - drag.sy);
          applyView();
          return;
        }

        if (drag.mode === 'node') {
          var dx = (e.clientX - drag.sx) / state.scale;
          var dy = (e.clientY - drag.sy) / state.scale;
          if (!drag.moved && Math.abs(e.clientX - drag.sx) + Math.abs(e.clientY - drag.sy) < DRAG_THRESHOLD) {
            return;
          }
          drag.moved = true;
          // 以被按下的节点为吸附基准：先吸附它，再把「吸附后 - 原始」的差值加到所有选中节点
          var lead = drag.leadItem;
          var shiftX = M.snapToGrid(lead.x + dx) - lead.x;
          var shiftY = M.snapToGrid(lead.y + dy) - lead.y;
          drag.items.forEach(function (it) {
            var n = state.nodeEls[it.id];
            if (!n) return;
            n.style.left = Math.round(it.x + shiftX) + 'px';
            n.style.top = Math.round(it.y + shiftY) + 'px';
          });
          paintLinks();
          return;
        }

        if (drag.mode === 'resize') {
          var gx = (e.clientX - drag.sx) / state.scale;
          var gy = (e.clientY - drag.sy) / state.scale;
          // 右/下边先吸到网格再反算宽高；clamp 生效时以 clamp 结果为准，不再回弹
          var g = M.clampGeom({
            x: drag.x,
            y: drag.y,
            w: M.snapToGrid(drag.x + drag.w + gx) - drag.x,
            h: M.snapToGrid(drag.y + drag.h + gy) - drag.y,
          });
          var n = state.nodeEls[drag.id];
          if (n) {
            n.style.width = g.w + 'px';
            n.style.height = g.h + 'px';
          }
          paintLinks();
          return;
        }

        if (drag.mode === 'marquee') {
          var left = Math.min(drag.sx, e.clientX);
          var top = Math.min(drag.sy, e.clientY);
          var w = Math.abs(e.clientX - drag.sx);
          var h = Math.abs(e.clientY - drag.sy);
          var r = viewRect();
          marquee.hidden = false;
          marquee.style.left = left - r.left + 'px';
          marquee.style.top = top - r.top + 'px';
          marquee.style.width = w + 'px';
          marquee.style.height = h + 'px';
          drag.rect = { left: left, top: top, w: w, h: h };
          return;
        }

        if (drag.mode === 'link' || drag.mode === 'linkend') {
          var p = toWorld(e.clientX, e.clientY);
          var x1 = drag.x1;
          var y1 = drag.y1;
          if (drag.mode === 'linkend') {
            var endLink = linkList().filter(function (l) { return l.id === drag.id; })[0];
            if (!endLink) return;
            var fixed = readGeom(drag.end === 'from' ? endLink.to : endLink.from);
            var moving = readGeom(drag.end === 'from' ? endLink.from : endLink.to);
            void moving;
            if (drag.end === 'from') {
              x1 = p.x;
              y1 = p.y;
              draftPath.setAttribute('d', 'M ' + x1 + ' ' + y1 + ' L ' + (fixed.x + fixed.w / 2) + ' ' + (fixed.y + fixed.h / 2));
            } else {
              draftPath.setAttribute('d', 'M ' + (fixed.x + fixed.w / 2) + ' ' + (fixed.y + fixed.h / 2) + ' L ' + p.x + ' ' + p.y);
            }
            draftPath.style.display = '';
            return;
          }
          var ox = drag.ox;
          var oy = drag.oy;
          var off = Math.max(40, Math.min(160, Math.abs(p.x - x1) + Math.abs(p.y - y1)) * 0.4);
          draftPath.setAttribute(
            'd',
            'M ' + x1 + ' ' + y1 + ' C ' + (x1 + ox * off) + ' ' + (y1 + oy * off) + ', ' + (p.x - ox * off * 0.4) + ' ' + (p.y - oy * off * 0.4) + ', ' + p.x + ' ' + p.y
          );
          draftPath.style.display = '';
        }
      }

      function onUp(e) {
        var drag = state.drag;
        if (!drag) {
          endDrag();
          return;
        }

        if (drag.mode === 'node' && drag.moved) {
          var patch = drag.items.map(function (it) {
            var g = readGeom(it.id);
            // mouseup 收口再校一次：吸附 + clampGeom，保证落盘值始终落在网格上且在边界内
            var s = M.snapGeom({ x: g.x, y: g.y, w: g.w, h: g.h });
            return { id: it.id, x: s.x, y: s.y, w: s.w, h: s.h };
          });
          persistCanvas({ stages: patch });
        }

        if (drag.mode === 'resize') {
          var g = readGeom(drag.id);
          persistCanvas({ stages: [{ id: drag.id, x: g.x, y: g.y, w: g.w, h: g.h }] });
        }

        if (drag.mode === 'marquee' && drag.rect && drag.rect.w > 4 && drag.rect.h > 4) {
          var r = viewRect();
          var worldRect = {
            x: (drag.rect.left - r.left - state.offsetX) / state.scale,
            y: (drag.rect.top - r.top - state.offsetY) / state.scale,
            w: drag.rect.w / state.scale,
            h: drag.rect.h / state.scale,
          };
          clearSelection();
          Object.keys(state.nodeEls).forEach(function (id) {
            if (M.rectsOverlap(worldRect, readGeom(id))) selectNode(id, true);
          });
        }

        if (drag.mode === 'link') {
          var target = document.elementFromPoint(e.clientX, e.clientY);
          var node = target && target.closest ? target.closest('.cv-node') : null;
          if (node && node.dataset.id && node.dataset.id !== drag.from) {
            addLink(drag.from, node.dataset.id);
          }
        }

        if (drag.mode === 'linkend') {
          var target2 = document.elementFromPoint(e.clientX, e.clientY);
          var node2 = target2 && target2.closest ? target2.closest('.cv-node') : null;
          if (node2 && node2.dataset.id) retarget(drag.id, drag.end, node2.dataset.id);
        }

        endDrag();
      }

      function addLink(from, to) {
        if (from === to) return;
        var list = linkList();
        if (
          list.some(function (l) {
            return l.from === from && l.to === to;
          })
        ) {
          return;
        }
        var next = list.concat([
          { id: 'l_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), from: from, to: to, label: '' },
        ]);
        saveLinks(next);
      }

      function retarget(linkId, end, stageId) {
        var list = linkList();
        var link = list.filter(function (l) { return l.id === linkId; })[0];
        if (!link) return;
        var from = end === 'from' ? stageId : link.from;
        var to = end === 'to' ? stageId : link.to;
        if (from === to) return;
        if (list.some(function (l) { return l.id !== linkId && l.from === from && l.to === to; })) return;
        saveLinks(
          list.map(function (l) {
            return l.id === linkId ? { id: l.id, from: from, to: to, label: l.label || '' } : l;
          })
        );
      }

      function deleteSelectedLink() {
        if (!state.selectedLink) return;
        var id = state.selectedLink;
        state.selectedLink = null;
        saveLinks(
          linkList().filter(function (l) {
            return l.id !== id;
          })
        );
      }

      // ---------------- 指针事件 ----------------
      function startPan(e) {
        state.drag = { mode: 'pan', sx: e.clientX, sy: e.clientY, ox: state.offsetX, oy: state.offsetY };
        document.body.style.cursor = 'grabbing';
        bindMove();
      }

      function startNodeDrag(e, nodeEl) {
        var id = nodeEl.dataset.id;
        if (!state.selected[id] || e.shiftKey) selectNode(id, e.shiftKey);
        else selectNode(id, false);
        state.selectedLink = null;
        paintLinks();
        var items = selectedIds().map(function (sid) {
          var g = readGeom(sid);
          return { id: sid, x: g.x, y: g.y };
        });
        var leadItem = items.filter(function (it) {
          return it.id === id;
        })[0];
        state.drag = {
          mode: 'node',
          sx: e.clientX,
          sy: e.clientY,
          items: items,
          leadItem: leadItem,
          moved: false,
        };
        bindMove();
      }

      function startResize(e, nodeEl) {
        e.stopPropagation();
        var id = nodeEl.dataset.id;
        selectNode(id, false);
        var g = readGeom(id);
        state.drag = { mode: 'resize', id: id, sx: e.clientX, sy: e.clientY, x: g.x, y: g.y, w: g.w, h: g.h };
        document.body.style.cursor = 'nwse-resize';
        bindMove();
      }

      function anchorWithDir(g, side) {
        if (side === 't') return { x: g.x + g.w / 2, y: g.y, ox: 0, oy: -1 };
        if (side === 'b') return { x: g.x + g.w / 2, y: g.y + g.h, ox: 0, oy: 1 };
        if (side === 'l') return { x: g.x, y: g.y + g.h / 2, ox: -1, oy: 0 };
        return { x: g.x + g.w, y: g.y + g.h / 2, ox: 1, oy: 0 };
      }

      function startLink(e, portEl) {
        e.stopPropagation();
        var node = portEl.closest('.cv-node');
        if (!node) return;
        var g = readGeom(node.dataset.id);
        var a = anchorWithDir(g, portEl.dataset.side);
        state.drag = { mode: 'link', from: node.dataset.id, x1: a.x, y1: a.y, ox: a.ox, oy: a.oy };
        document.body.style.cursor = 'crosshair';
        bindMove();
      }

      function startLinkEnd(e, endEl) {
        e.stopPropagation();
        state.drag = { mode: 'linkend', id: endEl.dataset.id, end: endEl.dataset.end };
        document.body.style.cursor = 'crosshair';
        bindMove();
      }

      function startMarquee(e) {
        var r = viewRect();
        state.drag = { mode: 'marquee', sx: e.clientX, sy: e.clientY, rect: null, origin: r };
        marquee.hidden = true;
        marquee.style.left = e.clientX - r.left + 'px';
        marquee.style.top = e.clientY - r.top + 'px';
        marquee.style.width = '0px';
        marquee.style.height = '0px';
        bindMove();
      }

      function bindMove() {
        document.addEventListener('mousemove', onMove, true);
        document.addEventListener('mouseup', onUp, true);
      }

      function onDown(e) {
        if (state.destroyed) return;
        var t = e.target;

        // 键盘响应（Delete 删线、Escape 取消、空格平移）都挂在 host 上，
        // 而点击 SVG 连线/端点时浏览器不会把焦点交给宿主 div，事件到不了监听器。
        // 因此按下鼠标一律把焦点收进画布；画布内没有输入控件，不会抢走打字焦点。
        if (host.focus) host.focus({ preventScroll: true });

        if (e.button === 1 || (e.button === 0 && state.spaceDown)) {
          e.preventDefault();
          startPan(e);
          return;
        }
        if (e.button !== 0) return;

        var port = t.closest ? t.closest('.cv-port') : null;
        if (port) return startLink(e, port);

        var endEl = t.closest ? t.closest('.cv-end') : null;
        if (endEl) return startLinkEnd(e, endEl);

        var rz = t.closest ? t.closest('.cv-resize') : null;
        if (rz) return startResize(e, rz.closest('.cv-node'));

        var node = t.closest ? t.closest('.cv-node') : null;
        if (node) return startNodeDrag(e, node);

        var hit = t.closest ? t.closest('.cv-link-hit') : null;
        if (hit) {
          e.preventDefault();
          selectLink(hit.dataset.id);
          return;
        }

        // 空白
        clearSelection();
        if (state.selectedLink) {
          state.selectedLink = null;
          paintLinks();
        }
        startMarquee(e);
      }

      /** 单次滚轮归一成像素位移，并截断到 ±240，避免触控板抖动或一次滚太远。 */
      function wheelDeltaPx(e) {
        var d = num(e.deltaY);
        if (e.deltaMode === 1) d *= 16; // 行
        else if (e.deltaMode === 2) d *= viewport.clientHeight || 0; // 页
        return Math.max(-240, Math.min(240, d));
      }

      function onWheel(e) {
        e.preventDefault();
        // Shift+滚轮横向平移（保留原行为）
        if (e.shiftKey) {
          state.offsetX -= e.deltaY;
          applyView();
          return;
        }
        // 纯横向滚轮（触控板横扫）不再缩放，改为横向平移
        if (!e.deltaY && e.deltaX) {
          state.offsetX -= e.deltaX;
          applyView();
          return;
        }
        // 其余滚轮一律缩放：向上放大、向下缩小；触控板捏合上报为 ctrl+wheel，走同一条分支
        var d = wheelDeltaPx(e);
        if (!d) return;
        var factor = Math.max(0.8, Math.min(1.25, Math.exp(-d * 0.0015)));
        zoomAt(e.clientX, e.clientY, factor);
      }

      function onContextMenu(e) {
        var node = e.target.closest ? e.target.closest('.cv-node') : null;
        e.preventDefault();
        if (node && node.dataset.id) {
          if (state.api.onEditStage) state.api.onEditStage(node.dataset.id);
          return;
        }
        var worldPoint = toWorld(e.clientX, e.clientY);
        var items = [
          {
            label: '在此新建阶段',
            onClick: function () {
              if (state.api.onAddStageAt) state.api.onAddStageAt(worldPoint.x, worldPoint.y);
            },
          },
          { label: '适应窗口', onClick: fit },
        ];
        if (state.selectedLink) {
          items.push({ label: '删除选中连线', danger: true, onClick: deleteSelectedLink });
        }
        dropdownAt(e.clientX, e.clientY, items);
      }

      function dropdownAt(x, y, items) {
        var anchor = el('i', 'cv-menu-anchor');
        anchor.style.cssText = 'position:fixed;width:1px;height:1px;left:' + x + 'px;top:' + y + 'px;';
        document.body.appendChild(anchor);
        function cleanup() {
          if (anchor.parentNode) anchor.parentNode.removeChild(anchor);
        }
        H.ui.dropdown(
          anchor,
          items.map(function (it) {
            return {
              label: it.label,
              danger: it.danger,
              onClick: function () {
                cleanup();
                if (it.onClick) it.onClick();
              },
            };
          })
        );
        // 菜单因为点击别处关闭时也要清掉锚点
        setTimeout(function () {
          function once() {
            document.removeEventListener('mousedown', once, true);
            cleanup();
          }
          document.addEventListener('mousedown', once, true);
        }, 0);
      }

      function onDblClick(e) {
        var node = e.target.closest ? e.target.closest('.cv-node') : null;
        if (node && node.dataset.id && state.api.onEditStage) state.api.onEditStage(node.dataset.id);
      }

      function onKeyDown(e) {
        if (e.key === ' ') {
          var tag = (e.target && e.target.tagName) || '';
          if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
          // 空格用于平移，拦掉浏览器默认的空格滚动行为
          e.preventDefault();
          if (!e.repeat) {
            state.spaceDown = true;
            host.style.cursor = 'grab';
          }
          return;
        }
        if (e.key === 'Delete' || e.key === 'Backspace') {
          if (state.selectedLink) {
            e.preventDefault();
            deleteSelectedLink();
          }
          return;
        }
        if (e.key === 'Escape') {
          endDrag();
          state.selectedLink = null;
          paintLinks();
        }
      }

      function onKeyUp(e) {
        if (e.key === ' ') {
          state.spaceDown = false;
          host.style.cursor = '';
        }
      }

      // ---------------- 对外 ----------------
      function update(project, api) {
        if (project) state.project = project;
        if (api) {
          state.api = api;
          if (api.colors) state.colors = api.colors;
        }
        // 外部推来的是最新数据，未完成的乐观预览作废
        state.pendingLinks = null;
        syncNodes();
        paintLinks();
      }

      // 初始渲染
      syncNodes();
      paintLinks();
      applyView();

      host.addEventListener('mousedown', onDown);
      host.addEventListener('dblclick', onDblClick);
      host.addEventListener('wheel', onWheel, { passive: false });
      host.addEventListener('contextmenu', onContextMenu);
      host.addEventListener('keydown', onKeyDown);
      host.addEventListener('keyup', onKeyUp);

      // 等布局完成再 fit（否则 clientWidth 为 0）
      if (typeof requestAnimationFrame === 'function') requestAnimationFrame(fit);
      else fit();

      return {
        update: update,
        fit: fit,
        destroy: function () {
          state.destroyed = true;
          endDrag();
          host.removeEventListener('mousedown', onDown);
          host.removeEventListener('dblclick', onDblClick);
          host.removeEventListener('wheel', onWheel);
          host.removeEventListener('contextmenu', onContextMenu);
          host.removeEventListener('keydown', onKeyDown);
          host.removeEventListener('keyup', onKeyUp);
          host.classList.remove('cv-host');
          host.innerHTML = '';
          state.nodeEls = {};
        },
      };
    },
  };
})(window);
