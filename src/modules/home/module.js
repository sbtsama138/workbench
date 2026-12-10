/**
 * 首页模块：可调布局 + 思维导图工作流 + 超期报警
 * ---------------------------------------------------------------
 * 本模块只通过 ctx.bus 与其他模块通信，只通过 ctx.storage 读写数据。
 * 所有事件回调经 ctx.safe 包裹：一旦抛错，框架只停掉本模块。
 *
 * 对外消息：
 *   发布 project:changed  { projectId, name, total, done, currentStage, stages }
 *   订阅 store:changed    任何数据落盘后重绘
 *
 * 扩展约定：首页要加新元素，在 panels.js 的 LIST 里追加一项即可，
 * 布局编辑模式会自动把它变成可拖拽缩放的色块。
 */
(function () {
  'use strict';

  var WB = window.Workbench;
  var bus = WB.bus;
  var storage = WB.storage;
  var H = window.WBHome;

  var ctx = null;
  var root = null;
  var dom = {};
  var editingLayout = false;
  var dragState = null;
  // 面板实例：{ projectId, update(project, api), destroy() }
  // 面板一旦创建就复用 DOM，数据变化只调 update —— 否则每次保存都会重建整个面板，
  // 画布的缩放/选中/拖拽状态会被自己的保存动作清空。
  var instances = {};

  function el(tag, cls, text) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  // ---------------- 数据辅助 ----------------

  function activeProject() {
    return storage.activeProject();
  }

  function mutateProject(fn, meta) {
    return storage.update(function (draft) {
      var project = draft.projects.find(function (p) {
        return p.id === draft.activeProjectId;
      });
      if (!project) throw new Error('当前项目不存在');
      fn(project, draft);
    }, meta || {});
  }

  function mutateData(fn, meta) {
    return storage.update(function (draft) {
      fn(draft);
    }, meta || {});
  }

  function themeColors() {
    var data = storage.get();
    var mm = data && data.settings && data.settings.mindmap;
    return {
      currentColor: (mm && mm.currentColor) || '#2563eb',
      normalColor: (mm && mm.normalColor) || '#eef2f7',
    };
  }

  function reportProgress(project) {
    var total = project.stages.length;
    var done = project.stages.filter(function (s) {
      return s.status === 'done';
    }).length;
    var current = project.stages.find(function (s) {
      return s.isCurrent;
    });
    bus.emit('project:changed', {
      projectId: project.id,
      name: project.name,
      total: total,
      done: done,
      progress: total ? done / total : 0,
      currentStage: current ? current.name : null,
      stages: project.stages.map(function (s) {
        return { id: s.id, name: s.name, status: s.status, deadline: s.deadline };
      }),
    });
  }

  // ---------------- 骨架 ----------------

  function buildSkeleton() {
    root.innerHTML = [
      '<div class="home-page">',
      '  <header class="home-top">',
      '    <div class="home-title">',
      '      <span class="label">当前项目</span>',
      '      <input class="project-name" id="project-name" maxlength="40" spellcheck="false" />',
      '    </div>',
      '    <div class="home-actions">',
      '      <span class="home-hint" id="edit-hint" hidden>拖动色块右下角调整大小</span>',
      '      <button class="btn" id="btn-edit" type="button">编辑布局</button>',
      '    </div>',
      '  </header>',
      '  <div class="wb-grid" id="grid"></div>',
      '</div>',
    ].join('');

    dom = {
      name: root.querySelector('#project-name'),
      editBtn: root.querySelector('#btn-edit'),
      editHint: root.querySelector('#edit-hint'),
      grid: root.querySelector('#grid'),
      home: root.querySelector('.home-page'),
      panels: {},
    };

    H.panels.LIST.forEach(function (def) {
      var section = el('section', 'panel wb-panel');
      section.dataset.panel = def.id;

      var content = el('div', 'wb-panel-content');
      section.appendChild(content);

      var block = el('div', 'layout-block');
      block.appendChild(el('span', 'lb-name', def.title));
      block.appendChild(el('span', 'lb-size', ''));
      var handle = el('i', 'lb-handle');
      handle.title = '拖动调整大小';
      block.appendChild(handle);
      section.appendChild(block);

      dom.grid.appendChild(section);
      dom.panels[def.id] = section;

      handle.addEventListener(
        'mousedown',
        ctx.safe(function (e) {
          e.preventDefault();
          e.stopPropagation();
          startResize(def, section, e);
        }, 'home:layout-drag')
      );
    });
  }

  // ---------------- 布局 ----------------

  function panelConfig(project, id) {
    var def = H.panels.get(id);
    var data = storage.get();
    var saved = data && data.layout && data.layout.home && data.layout.home.panels && data.layout.home.panels[id];
    var span = saved ? H.model.clamp(saved.span, def.minSpan, 12) : 12;
    var height = saved ? H.model.clamp(saved.height, 180, 1600) : def.defaultHeight;
    return { span: span, height: height };
  }

  function applySize(section, cfg) {
    section.style.gridColumn = 'span ' + cfg.span;
    section.style.height = cfg.height + 'px';
    section.dataset.span = String(cfg.span);
    section.dataset.height = String(cfg.height);
    var label = section.querySelector('.lb-size');
    if (label) label.textContent = cfg.span + ' 列 · ' + cfg.height + 'px';
  }

  function startResize(def, section, downEvent) {
    dragState = {
      def: def,
      section: section,
      startX: downEvent.clientX,
      startY: downEvent.clientY,
      startW: section.offsetWidth,
      startH: section.offsetHeight,
    };
    document.body.style.cursor = 'nwse-resize';
    document.addEventListener('mousemove', onResizeMove, true);
    document.addEventListener('mouseup', onResizeEnd, true);
  }

  function onResizeMove(e) {
    if (!dragState) return;
    var gridW = dom.grid.clientWidth;
    var gap = 14;
    var colW = (gridW - gap * 11) / 12;
    if (colW <= 0) return;
    var w = dragState.startW + (e.clientX - dragState.startX);
    var h = dragState.startH + (e.clientY - dragState.startY);
    var span = H.model.clamp(Math.round((w + gap) / (colW + gap)), dragState.def.minSpan, 12);
    var height = H.model.clamp(Math.round(h / 8) * 8, 180, 1600);
    applySize(dragState.section, { span: span, height: height });
  }

  function onResizeEnd() {
    document.removeEventListener('mousemove', onResizeMove, true);
    document.removeEventListener('mouseup', onResizeEnd, true);
    document.body.style.cursor = '';
    dragState = null;
  }

  function saveLayout() {
    var panels = {};
    H.panels.LIST.forEach(function (def) {
      var section = dom.panels[def.id];
      if (!section) return;
      var span = parseInt(section.dataset.span, 10);
      var height = parseInt(section.dataset.height, 10);
      panels[def.id] = {
        span: isFinite(span) ? H.model.clamp(span, def.minSpan, 12) : 12,
        height: isFinite(height) ? H.model.clamp(height, 180, 1600) : def.defaultHeight,
      };
    });
    var data = storage.get();
    var current = data && data.layout && data.layout.home && data.layout.home.panels;
    if (current && JSON.stringify(current) === JSON.stringify(panels)) return;
    mutateData(function (draft) {
      if (!draft.layout) draft.layout = { home: { panels: {} } };
      if (!draft.layout.home) draft.layout.home = { panels: {} };
      draft.layout.home.panels = panels;
    }, { source: 'home:layout' });
  }

  function toggleLayoutEdit() {
    if (editingLayout) {
      editingLayout = false;
      dom.home.classList.remove('is-editing');
      saveLayout();
    } else {
      editingLayout = true;
      dom.home.classList.add('is-editing');
    }
    dom.editBtn.textContent = editingLayout ? '完成' : '编辑布局';
    dom.editHint.hidden = !editingLayout;
    renderPanels(activeProject());
  }

  // ---------------- 渲染 ----------------
  function renderHeader(project) {
    if (document.activeElement !== dom.name) dom.name.value = project.name;
    dom.editBtn.textContent = editingLayout ? '完成' : '编辑布局';
    dom.editHint.hidden = !editingLayout;
  }

  function api() {
    return {
      get colors() {
        return themeColors();
      },
      onEditStage: openStageDialog,
      onAddStage: addStage,
      onAddStageAt: addStageAt,
      onOpenColors: openSettingsMenu,
      // 画布用：拿到当前活动项目的最新引用（画布自己的 state.project 是旧快照）
      latestProject: activeProject,
      // 画布坐标/连线落盘：写入带 skipPanels，画布自己已是最新，不必重建。
      // 失败提示由画布统一处理（带回滚与节流），这里只把结果原样返回。
      saveCanvas: function (patch) {
        return mutateProject(function (p) {
          if (patch && Array.isArray(patch.stages)) {
            patch.stages.forEach(function (g) {
              var target = p.stages.find(function (s) {
                return s.id === g.id;
              });
              if (!target) return;
              target.x = g.x;
              target.y = g.y;
              target.w = g.w;
              target.h = g.h;
            });
          }
          if (patch && Array.isArray(patch.links)) {
            p.links = patch.links.map(function (l) {
              return { id: l.id, from: l.from, to: l.to, label: l.label || '' };
            });
          }
        }, { source: 'home:canvas', skipPanels: ['mindmap'] });
      },
    };
  }

  function destroyInstance(id) {
    var inst = instances[id];
    if (!inst) return;
    try {
      inst.destroy();
    } catch (_) {}
    delete instances[id];
  }

  function destroyAllInstances() {
    Object.keys(instances).forEach(destroyInstance);
  }

  /**
   * 渲染面板。
   * opts.skip：本次不更新的面板 id（写入方自己保证画面已是最新，跳过可避免
   * 「保存 → 重绘 → 打断交互」的回环，例如画布拖动结束写坐标）。
   */
  function renderPanels(project, opts) {
    if (!project) return;
    var skip = (opts && opts.skip) || [];

    H.panels.LIST.forEach(function (def) {
      var section = dom.panels[def.id];
      if (!section) return;
      applySize(section, panelConfig(project, def.id));
      if (editingLayout) return;

      var inst = instances[def.id];
      if (inst && inst.projectId === project.id) {
        if (skip.indexOf(def.id) !== -1) return;
        try {
          inst.update(project, api());
        } catch (e) {
          console.error('[home] 面板更新失败 ' + def.id + ': ' + e.message);
        }
        return;
      }

      if (inst) destroyInstance(def.id);
      var content = section.querySelector('.wb-panel-content');
      content.innerHTML = '';
      var created = def.render(content, project, api());
      instances[def.id] = {
        projectId: project.id,
        update: created && typeof created.update === 'function' ? created.update : function () {},
        destroy: created && typeof created.destroy === 'function' ? created.destroy : function () {},
      };
    });
  }

  function renderAll(project, opts) {
    H.emptyState.toggle(root, project); // 项目全删光时切空态，不留上一个项目的旧画面
    if (!project) return;
    renderHeader(project);
    renderPanels(project, opts);
    reportProgress(project);
  }

  // ---------------- 设置与配色 ----------------

  function openSettingsMenu(anchor) {
    H.ui.dropdown(anchor, [{ label: '更改标签颜色', onClick: openColorsDialog }]);
  }

  function colorRow(title, hex) {
    var rgb = H.model.hexToRgb(hex);
    var row = el('div', 'color-row');
    var swatch = el('div', 'color-swatch');
    swatch.style.background = hex;

    var inputs = {};
    var box = el('div', 'color-inputs');
    [
      ['r', 'R'],
      ['g', 'G'],
      ['b', 'B'],
    ].forEach(function (pair) {
      var item = el('label', 'color-item');
      item.appendChild(el('span', 'color-key', pair[1]));
      var input = el('input', 'fd-input color-num');
      input.type = 'number';
      input.min = '0';
      input.max = '255';
      input.step = '1';
      input.value = String(rgb[pair[0]]);
      input.addEventListener('input', update);
      item.appendChild(input);
      box.appendChild(item);
      inputs[pair[0]] = input;
    });

    function current() {
      return H.model.rgbToHex(inputs.r.value, inputs.g.value, inputs.b.value);
    }

    function update() {
      swatch.style.background = current();
    }

    var head = el('div', 'color-row-head');
    head.appendChild(el('span', 'color-title', title));
    head.appendChild(swatch);
    row.appendChild(head);
    row.appendChild(box);

    return {
      el: row,
      get: current,
      set: function (value) {
        var c = H.model.hexToRgb(value);
        inputs.r.value = String(c.r);
        inputs.g.value = String(c.g);
        inputs.b.value = String(c.b);
        swatch.style.background = value;
      },
    };
  }

  function openColorsDialog() {
    var colors = themeColors();
    var body = el('div', 'color-form');
    body.appendChild(el('p', 'sf-hint', '分别设置「当前阶段」与「非当前阶段」标签的底色，填 RGB 三个 0–255 的整数。'));

    var currentRow = colorRow('当前阶段', colors.currentColor);
    var normalRow = colorRow('非当前阶段', colors.normalColor);
    body.appendChild(currentRow.el);
    body.appendChild(normalRow.el);

    var preview = el('div', 'color-preview');
    preview.appendChild(el('span', 'color-preview-tag is-current', '当前阶段'));
    preview.appendChild(el('span', 'color-preview-tag is-normal', '非当前阶段'));
    body.appendChild(preview);

    function paintPreview() {
      var tags = preview.children;
      tags[0].style.background = currentRow.get();
      tags[0].style.color = H.model.contrastOn(currentRow.get());
      tags[1].style.background = normalRow.get();
      tags[1].style.color = H.model.contrastOn(normalRow.get());
    }
    paintPreview();
    body.addEventListener('input', paintPreview);

    var dialog = H.ui.openDialog({
      title: '更改标签颜色',
      body: body,
      width: 460,
      footer: [
        {
          label: '恢复默认',
          onClick: function () {
            currentRow.set('#2563eb');
            normalRow.set('#eef2f7');
            paintPreview();
          },
        },
        { label: '取消', onClick: function () {} },
        {
          label: '保存',
          primary: true,
          onClick: function () {
            var next = { currentColor: currentRow.get(), normalColor: normalRow.get() };
            dialog.close();
            mutateData(function (draft) {
              if (!draft.settings) draft.settings = {};
              draft.settings.mindmap = next;
            }, { source: 'home:colors' }).then(function (res) {
              if (!res.ok) window.alert('保存失败：' + (res.error || '未知错误'));
            });
          },
        },
      ],
    });

    var cancelBtn = dialog.footer.querySelectorAll('button')[1];
    if (cancelBtn) cancelBtn.onclick = dialog.close;
  }

  // ---------------- 阶段对话框 ----------------

  function sfRow(labelText, control) {
    var row = el('div', 'sf-row');
    row.appendChild(el('label', 'sf-label', labelText));
    var box = el('div', 'sf-control');
    box.appendChild(control);
    row.appendChild(box);
    return row;
  }

  function openStageDialog(stageId) {
    var project = activeProject();
    if (!project) return;
    var stage = project.stages.find(function (s) {
      return s.id === stageId;
    });
    if (!stage) return;

    var local = {
      name: stage.name,
      status: stage.status,
      deadline: stage.deadline || '',
      isCurrent: !!stage.isCurrent,
      fields: project.fields.map(function (f) {
        return { id: f.id, name: f.name, type: f.type, options: (f.options || []).slice() };
      }),
      values: Object.assign({}, stage.values),
      move: 0,
    };

    var body = el('div', 'sf-body');

    // 基础信息
    var nameInput = el('input', 'fd-input');
    nameInput.type = 'text';
    nameInput.maxLength = 40;
    nameInput.value = local.name;
    nameInput.addEventListener('input', function () {
      local.name = nameInput.value;
    });
    body.appendChild(sfRow('阶段名称', nameInput));

    var doneLabel = el('label', 'sf-check');
    var doneBox = el('input');
    doneBox.type = 'checkbox';
    doneBox.checked = local.status === 'done';
    doneLabel.appendChild(doneBox);
    doneLabel.appendChild(el('span', null, '已完成'));
    doneBox.addEventListener('change', function () {
      local.status = doneBox.checked ? 'done' : 'pending';
    });
    body.appendChild(sfRow('完成状态', doneLabel));

    var dateInput = el('input', 'fd-input');
    dateInput.type = 'date';
    dateInput.value = local.deadline;
    dateInput.addEventListener('change', function () {
      local.deadline = dateInput.value;
    });
    body.appendChild(sfRow('截止日期', dateInput));

    var curLabel = el('label', 'sf-check');
    curLabel.title = '全项目只能有一个当前阶段；要更换请勾选另一个阶段';
    var curBox = el('input');
    curBox.type = 'checkbox';
    curBox.checked = local.isCurrent;
    curLabel.appendChild(curBox);
    curLabel.appendChild(el('span', null, '设为当前阶段（全项目唯一）'));
    curBox.addEventListener('change', function () {
      // 当前阶段的勾选不允许直接取消，只能改勾到其他阶段
      if (!curBox.checked && stage.isCurrent) {
        curBox.checked = true;
        return;
      }
      local.isCurrent = curBox.checked;
    });
    body.appendChild(sfRow('当前阶段', curLabel));

    // 自定义字段
    var section = el('div', 'sf-section');
    var sectionHead = el('div', 'sf-section-head');
    sectionHead.appendChild(el('span', 'sf-section-title', '自定义字段'));
    var addFieldBtn = el('button', 'btn btn-sm', '＋ 添加字段');
    addFieldBtn.type = 'button';
    sectionHead.appendChild(addFieldBtn);
    section.appendChild(sectionHead);

    var fieldsBox = el('div', 'sf-fields');
    section.appendChild(fieldsBox);
    body.appendChild(section);

    var index = project.stages.indexOf(stage);
    var moveHint = el('span', 'sf-move-hint', '');

    function editorFor(field) {
      return H.fields.createEditor(field, local.values[field.id], function (v) {
        local.values[field.id] = v;
      }).el;
    }

    function buildFieldRow(field) {
      var row = el('div', 'sf-field');
      row.dataset.fid = field.id;

      var top = el('div', 'sf-field-top');
      var fname = el('input', 'fd-input sf-fname');
      fname.type = 'text';
      fname.value = field.name;
      fname.maxLength = 20;
      fname.addEventListener('input', function () {
        field.name = fname.value;
      });

      var ftype = el('select', 'fd-input sf-ftype');
      H.fields.TYPES.forEach(function (t) {
        var opt = el('option', null, t.label);
        opt.value = t.type;
        ftype.appendChild(opt);
      });
      ftype.value = field.type;
      ftype.addEventListener('change', function () {
        field.type = ftype.value;
        if (!H.fields.hasOptions(field.type)) field.options = [];
        local.values[field.id] = H.fields.coerce(field.type, local.values[field.id]);
        renderFields();
      });

      var del = el('button', 'btn btn-sm is-danger', '删除');
      del.type = 'button';
      del.addEventListener('click', function () {
        var ok = window.confirm('删除字段「' + (field.name || '未命名') + '」会同时清除所有阶段的该字段值，确定吗？');
        if (!ok) return;
        local.fields = local.fields.filter(function (f) {
          return f.id !== field.id;
        });
        delete local.values[field.id];
        renderFields();
      });

      top.appendChild(fname);
      top.appendChild(ftype);
      top.appendChild(del);
      row.appendChild(top);

      if (H.fields.hasOptions(field.type)) {
        var optRow = el('div', 'sf-field-opt');
        optRow.appendChild(el('span', 'sf-field-opt-label', '选项'));
        var optInput = el('input', 'fd-input');
        optInput.type = 'text';
        optInput.placeholder = '用逗号分隔，如：高,中,低';
        optInput.value = (field.options || []).join(',');
        optInput.addEventListener('input', function () {
          field.options = optInput.value
            .split(/[,，、]/)
            .map(function (s) {
              return s.trim();
            })
            .filter(Boolean);
          var holder = row.querySelector('.sf-field-editor');
          if (holder) {
            holder.innerHTML = '';
            holder.appendChild(editorFor(field));
          }
        });
        optRow.appendChild(optInput);
        row.appendChild(optRow);
      }

      var holder = el('div', 'sf-field-editor');
      holder.appendChild(editorFor(field));
      row.appendChild(holder);
      return row;
    }

    function renderFields() {
      fieldsBox.innerHTML = '';
      if (!local.fields.length) {
        fieldsBox.appendChild(el('div', 'sf-empty', '还没有自定义字段。添加后会显示在每个阶段节点上。'));
        return;
      }
      local.fields.forEach(function (field) {
        fieldsBox.appendChild(buildFieldRow(field));
      });
    }

    addFieldBtn.addEventListener('click', function () {
      var id = 'f_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
      local.fields.push({ id: id, name: '新字段', type: 'text', options: [] });
      local.values[id] = '';
      renderFields();
      var last = fieldsBox.querySelector('.sf-field:last-child .sf-fname');
      if (last) {
        last.focus();
        last.select();
      }
    });

    renderFields();

    function updateMoveHint() {
      moveHint.textContent = local.move
        ? '保存后' + (local.move < 0 ? '上移 ' + -local.move : '下移 ' + local.move) + ' 位'
        : '';
    }

    function saveStage() {
      var fields = local.fields.map(function (f) {
        var name = (f.name || '').trim() || '未命名字段';
        var out = { id: f.id, name: name, type: f.type };
        if (H.fields.hasOptions(f.type)) {
          out.options = (f.options || [])
            .map(function (s) {
              return String(s).trim();
            })
            .filter(Boolean);
        }
        return out;
      });
      var ids = {};
      fields.forEach(function (f) {
        ids[f.id] = true;
      });
      var name = (local.name || '').trim() || '未命名阶段';
      var deadline = /^\d{4}-\d{2}-\d{2}$/.test(local.deadline) ? local.deadline : '';
      var status = local.status === 'done' ? 'done' : 'pending';
      var isCurrent = !!local.isCurrent;
      var move = local.move;
      var values = {};
      Object.keys(local.values).forEach(function (k) {
        if (ids[k]) values[k] = local.values[k];
      });

      dialog.close();
      mutateProject(function (p) {
        p.fields = fields;
        var target = p.stages.find(function (s) {
          return s.id === stageId;
        });
        if (!target) return;
        target.name = name;
        target.status = status;
        target.deadline = deadline;
        target.values = values;
        if (isCurrent) {
          p.stages.forEach(function (s) {
            s.isCurrent = s.id === stageId;
          });
        } else {
          target.isCurrent = false;
        }
        // 删除字段后清理其他阶段里的残留值
        p.stages.forEach(function (s) {
          if (s.id === stageId || !s.values) return;
          Object.keys(s.values).forEach(function (k) {
            if (!ids[k]) delete s.values[k];
          });
        });
        // 排序
        if (move) {
          var from = p.stages.findIndex(function (s) {
            return s.id === stageId;
          });
          var to = H.model.clamp(from + move, 0, p.stages.length - 1);
          if (to !== from) {
            // 画布坐标是绝对值，只改数组顺序界面上看不出任何变化。
            // 这里把「旧顺序下各位置占的矩形」按新顺序重新分配：卡片换位、
            // 矩形集合不变，用户手动排布出的整体形状也不会被打散。
            var rects = p.stages.map(function (s) {
              return H.canvasModel.complete(s) ? { x: s.x, y: s.y, w: s.w, h: s.h } : null;
            });
            var moved = p.stages.splice(from, 1)[0];
            p.stages.splice(to, 0, moved);
            p.stages.forEach(function (s, i) {
              var r = rects[i];
              if (!r) return;
              s.x = r.x;
              s.y = r.y;
              s.w = r.w;
              s.h = r.h;
            });
          }
        }
      }, { source: 'home:stage-save' }).then(function (res) {
        if (!res.ok) window.alert('保存失败：' + (res.error || '未知错误'));
      });
    }

    var dialog = H.ui.openDialog({
      title: '编辑阶段',
      body: body,
      width: 620,
      footer: [
        {
          label: '删除阶段',
          danger: true,
          onClick: function () {
            var ok = window.confirm('确定删除阶段「' + (stage.name || '未命名') + '」吗？删除后不可恢复。');
            if (!ok) return;
            dialog.close();
            mutateProject(function (p) {
              var wasCurrent = false;
              p.stages = p.stages.filter(function (s) {
                if (s.id === stageId) {
                  wasCurrent = s.isCurrent;
                  return false;
                }
                return true;
              });
              // 删除节点后，指向它的连线一并清理（避免悬空线）
              if (Array.isArray(p.links)) {
                p.links = p.links.filter(function (l) {
                  return l.from !== stageId && l.to !== stageId;
                });
              }
              if (wasCurrent) {
                var next = p.stages.find(function (s) {
                  return s.status !== 'done';
                });
                p.stages.forEach(function (s) {
                  s.isCurrent = next ? s.id === next.id : false;
                });
              }
            }, { source: 'home:delete' }).then(function (res) {
              if (!res.ok) window.alert('删除失败：' + (res.error || '未知错误'));
            });
          },
        },
        {
          label: '上移',
          onClick: function () {
            if (index + local.move <= 0) return;
            local.move -= 1;
            updateMoveHint();
          },
        },
        {
          label: '下移',
          onClick: function () {
            if (index + local.move >= project.stages.length - 1) return;
            local.move += 1;
            updateMoveHint();
          },
        },
        { label: '取消', onClick: function () {} },
        { label: '保存', primary: true, onClick: saveStage },
      ],
    });

    var buttons = dialog.footer.querySelectorAll('button');
    if (buttons[3]) buttons[3].onclick = dialog.close;
    dialog.footer.appendChild(moveHint);

    nameInput.focus();
    nameInput.select();
  }

  // ---------------- 阶段增删 ----------------

  function addStage() {
    var project = activeProject();
    var slot = H.canvasModel.nextSlot(project ? project.stages : []);
    // onAddStageAt 接收「落点中心」，末位槽位换算成中心再传
    addStageAt(slot.x + slot.w / 2, slot.y + slot.h / 2);
  }

  /** 在画布指定世界坐标新建阶段（右键空白 / 面板按钮共用）。 */
  function addStageAt(x, y) {
    var id = storage.uid('s');
    var g = H.canvasModel.clampGeom({
      x: Number(x) || H.canvasModel.ORIGIN_X,
      y: Number(y) || H.canvasModel.ORIGIN_Y,
      w: H.canvasModel.DEFAULT_W,
      h: H.canvasModel.DEFAULT_H,
    });
    mutateProject(function (p) {
      p.stages.push({
        id: id,
        name: '新阶段',
        status: 'pending',
        deadline: '',
        isCurrent: false,
        values: {},
        x: Math.round(g.x - g.w / 2),
        y: Math.round(g.y - g.h / 2),
        w: g.w,
        h: g.h,
      });
    }, { source: 'home:add' }).then(function (res) {
      if (!res.ok) {
        window.alert('添加失败：' + (res.error || '未知错误'));
        return;
      }
      openStageDialog(id);
    });
  }

  // ---------------- 事件绑定 ----------------

  function bind() {
    dom.editBtn.addEventListener(
      'click',
      ctx.safe(function () {
        toggleLayoutEdit();
      }, 'home:toggle-layout')
    );

    dom.name.addEventListener(
      'keydown',
      ctx.safe(function (e) {
        if (e.key === 'Enter') dom.name.blur();
        if (e.key === 'Escape') {
          dom.name.value = (activeProject() || {}).name || '';
          dom.name.blur();
        }
      }, 'home:name-key')
    );

    dom.name.addEventListener(
      'change',
      ctx.safe(function () {
        var value = dom.name.value.trim();
        var project = activeProject();
        if (!project) return;
        if (!value) {
          dom.name.value = project.name;
          return;
        }
        if (value === project.name) return;
        mutateProject(function (p) {
          p.name = value;
        }, { source: 'home:rename-project' });
      }, 'home:name-change')
    );

    // 节点右键 / 双击由画布自己处理（canvas.js 里委托），这里不再重复绑定

    bus.on(
      'store:changed',
      ctx.safe(function (e) {
        var meta = (e && e.meta) || {};
        renderAll(activeProject(), { skip: meta.skipPanels || [] });
      }, 'home:store-changed'),
      { owner: ctx.id }
    );

    bus.on(
      'kernel:module:entered',
      ctx.safe(function (m) {
        if (m && m.id === ctx.id) renderAll(activeProject());
      }, 'home:entered'),
      { owner: ctx.id }
    );
  }

  // ---------------- 模块定义 ----------------

  WB.register({
    id: 'home',
    title: '首页',
    order: 10,

    mount: function (moduleCtx) {
      ctx = moduleCtx;
      root = ctx.container;
      root.classList.add('mod-home');

      H.ui.closeTransient();
      buildSkeleton();
      bind();
      renderAll(activeProject());
      ctx.log('首页已挂载');
    },

    unmount: function () {
      H.ui.closeTransient();
      if (editingLayout) {
        editingLayout = false;
        saveLayout();
      }
      onResizeEnd();
      destroyAllInstances();
      if (root) {
        root.classList.remove('mod-home', 'is-editing');
        root.innerHTML = '';
      }
    },
  });
})();
