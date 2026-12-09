/**
 * 首页模块：当前项目进度 + 可编辑项目流程图
 * ---------------------------------------------------------------
 * 本模块只通过 ctx.bus 与其他模块通信，只通过 ctx.storage 读写数据。
 * 所有事件回调经 ctx.safe 包裹：一旦抛错，框架只停掉本模块，
 * 不会影响外壳和其他模块。
 *
 * 对外消息：
 *   发布 project:changed  { projectId, stages, progress }
 *   发布 project:stage:focus { stageId }
 *   订阅 store:changed   任何数据落盘后重绘
 */
(function () {
  'use strict';

  const WB = window.Workbench;
  const bus = WB.bus;
  const storage = WB.storage;

  const STATUS = {
    pending: { label: '未开始', cls: 'st-pending', next: 'active' },
    active: { label: '进行中', cls: 'st-active', next: 'done' },
    done: { label: '已完成', cls: 'st-done', next: 'pending' },
  };

  let ctx = null;
  let root = null;
  let dom = {};
  let editing = null;
  let resizeObserver = null;

  // ---------------- 数据辅助 ----------------

  function activeProject() {
    return storage.activeProject();
  }

  function mutate(fn, meta) {
    return storage.update(function (draft) {
      const project = draft.projects.find((p) => p.id === draft.activeProjectId);
      if (!project) throw new Error('当前项目不存在');
      fn(project);
    }, meta || {});
  }

  function reportProgress(project) {
    const total = project.stages.length;
    const done = project.stages.filter((s) => s.status === 'done').length;
    const current = project.stages.find((s) => s.status === 'active');
    bus.emit('project:changed', {
      projectId: project.id,
      name: project.name,
      total,
      done,
      progress: total ? done / total : 0,
      currentStage: current ? current.name : null,
      stages: project.stages.map((s) => ({ id: s.id, name: s.name, status: s.status })),
    });
  }

  // ---------------- 渲染 ----------------

  function buildSkeleton() {
    root.innerHTML = [
      '<div class="home">',
      '  <section class="panel project-panel">',
      '    <div class="project-head">',
      '      <div class="project-title">',
      '        <span class="label">当前项目</span>',
      '        <input class="project-name" id="project-name" maxlength="40" spellcheck="false" />',
      '      </div>',
      '      <div class="progress-summary">',
      '        <div class="pct" id="pct"><span id="pct-num">0</span><small>%</small></div>',
      '        <div class="summary-meta">',
      '          <div>已完成 <b id="done-count">0</b> / <b id="total-count">0</b> 个阶段</div>',
      '          <div id="current-stage">暂无进行中的阶段</div>',
      '        </div>',
      '      </div>',
      '    </div>',
      '    <div class="progress-track"><div class="progress-fill" id="progress-fill"></div></div>',
      '  </section>',
      '  <section class="panel flow-panel">',
      '    <header class="panel-head">',
      '      <h2>项目流程图</h2>',
      '      <div class="panel-tools">',
      '        <span class="hint">双击阶段名重命名 · 点击状态标签切换进度 · 悬停节点可排序或删除</span>',
      '        <button class="btn btn-primary" id="btn-add">＋ 添加阶段</button>',
      '      </div>',
      '    </header>',
      '    <div class="flow-wrap" id="flow-wrap"><div class="flow" id="flow"></div></div>',
      '  </section>',
      '</div>',
    ].join('');

    dom = {
      name: root.querySelector('#project-name'),
      pct: root.querySelector('#pct'),
      pctNum: root.querySelector('#pct-num'),
      done: root.querySelector('#done-count'),
      total: root.querySelector('#total-count'),
      current: root.querySelector('#current-stage'),
      fill: root.querySelector('#progress-fill'),
      flowWrap: root.querySelector('#flow-wrap'),
      flow: root.querySelector('#flow'),
      addBtn: root.querySelector('#btn-add'),
    };
  }

  function renderHeader(project) {
    if (document.activeElement !== dom.name) dom.name.value = project.name;

    const total = project.stages.length;
    const done = project.stages.filter((s) => s.status === 'done').length;
    const pct = total ? Math.round((done / total) * 100) : 0;

    dom.pctNum.textContent = String(pct);
    dom.pct.classList.toggle('is-complete', pct === 100 && total > 0);
    dom.done.textContent = String(done);
    dom.total.textContent = String(total);
    dom.fill.style.width = pct + '%';
    dom.fill.classList.toggle('is-complete', pct === 100 && total > 0);

    const cur = project.stages.find((s) => s.status === 'active');
    dom.current.textContent = cur ? '进行中：' + cur.name : total && done === total ? '全部阶段已完成' : '暂无进行中的阶段';

    dom.addBtn.textContent = total === 0 ? '＋ 添加第一个阶段' : '＋ 添加阶段';
  }

  function fixedNode(kind, label) {
    const el = document.createElement('div');
    el.className = 'node fixed node-' + kind;
    el.textContent = label;
    return el;
  }

  function connector(prevStatus) {
    const el = document.createElement('div');
    el.className = 'connector';
    if (prevStatus === 'done') el.classList.add('is-done');
    else if (prevStatus === 'active') el.classList.add('is-active');
    return el;
  }

  function stageNode(stage, index, total) {
    const meta = STATUS[stage.status] || STATUS.pending;
    const node = document.createElement('div');
    node.className = 'node stage s-' + stage.status;
    node.dataset.id = stage.id;

    const top = document.createElement('div');
    top.className = 'node-top';

    const idx = document.createElement('span');
    idx.className = 'node-idx';
    idx.textContent = String(index + 1).padStart(2, '0');

    const stateBtn = document.createElement('button');
    stateBtn.className = 'node-state ' + meta.cls;
    stateBtn.type = 'button';
    stateBtn.textContent = meta.label;
    stateBtn.title = '点击切换状态';

    top.appendChild(idx);
    top.appendChild(stateBtn);

    const title = document.createElement('div');
    title.className = 'node-title';
    title.textContent = stage.name;
    title.title = '双击重命名';

    const ops = document.createElement('div');
    ops.className = 'node-ops';

    const up = document.createElement('button');
    up.type = 'button';
    up.dataset.act = 'up';
    up.textContent = '↑';
    up.title = '前移';
    up.disabled = index === 0;

    const down = document.createElement('button');
    down.type = 'button';
    down.dataset.act = 'down';
    down.textContent = '↓';
    down.title = '后移';
    down.disabled = index === total - 1;

    const del = document.createElement('button');
    del.type = 'button';
    del.dataset.act = 'del';
    del.textContent = '×';
    del.title = '删除阶段';

    ops.appendChild(up);
    ops.appendChild(down);
    ops.appendChild(del);

    node.appendChild(top);
    node.appendChild(title);
    node.appendChild(ops);
    return node;
  }

  function renderFlow(project) {
    const wrap = dom.flowWrap;
    const keepScroll = wrap.scrollLeft;
    const count = project.stages.length;
    layoutFlow(count);

    const frag = document.createDocumentFragment();

    frag.appendChild(fixedNode('start', '项目开始'));

    let prev = '';
    project.stages.forEach((stage, i) => {
      frag.appendChild(connector(prev));
      frag.appendChild(stageNode(stage, i, count));
      prev = stage.status;
    });

    frag.appendChild(connector(prev));
    frag.appendChild(fixedNode('end', '项目结束'));

    dom.flow.innerHTML = '';
    dom.flow.appendChild(frag);
    wrap.scrollLeft = keepScroll;
  }

  /** 按容器宽度压缩节点，尽量一屏放下整个流程；放不下时横向滚动。 */
  function layoutFlow(count) {
    const wrap = dom.flowWrap;
    if (!wrap) return;
    const avail = wrap.clientWidth - 40;
    const fixedWidth = 2 * 104 + (count + 1) * 32;
    let width = count ? Math.floor((avail - fixedWidth) / count) : 196;
    if (!isFinite(width) || width < 128) width = 128;
    if (width > 196) width = 196;
    dom.flow.style.setProperty('--node-w', width + 'px');
  }
  function renderAll(project) {
    if (!project) return;
    renderHeader(project);
    renderFlow(project);
    reportProgress(project);
  }

  function scrollToEnd() {
    if (dom.flowWrap) dom.flowWrap.scrollLeft = dom.flowWrap.scrollWidth;
  }

  // ---------------- 编辑 ----------------

  function findStage(id) {
    const project = activeProject();
    if (!project) return null;
    return project.stages.find((s) => s.id === id) || null;
  }

  function nodeOf(id) {
    return Array.from(dom.flow.querySelectorAll('.node.stage')).find((n) => n.dataset.id === id) || null;
  }

  function beginEdit(stageId) {
    if (editing) cancelEdit();
    const node = nodeOf(stageId);
    if (!node) return;
    const title = node.querySelector('.node-title');
    if (!title) return;

    const input = document.createElement('input');
    input.className = 'node-input';
    input.value = title.textContent;
    input.maxLength = 30;
    input.spellcheck = false;
    title.replaceWith(input);
    editing = { stageId, input, original: input.value };

    input.focus();
    input.select();

    input.addEventListener(
      'keydown',
      ctx.safe(function (e) {
        if (e.key === 'Enter') {
          e.preventDefault();
          commitEdit();
        } else if (e.key === 'Escape') {
          e.preventDefault();
          cancelEdit();
        }
      }, 'home:edit-key')
    );

    input.addEventListener('blur', ctx.safe(commitEdit, 'home:edit-blur'));
  }

  function commitEdit() {
    if (!editing) return;
    const { stageId, input, original } = editing;
    editing = null;
    const value = input.value.trim();

    if (!value || value === original) {
      renderAll(activeProject());
      return;
    }

    mutate(function (project) {
      const stage = project.stages.find((s) => s.id === stageId);
      if (stage) stage.name = value;
    }, { source: 'home:rename-stage' }).then(function (res) {
      if (!res.ok) dom.current.textContent = '重命名未保存：' + (res.error || '未知错误');
    });
  }

  function cancelEdit() {
    if (!editing) return;
    editing = null;
    renderAll(activeProject());
  }

  function cycleStatus(stageId) {
    mutate(function (project) {
      const stage = project.stages.find((s) => s.id === stageId);
      if (!stage) return;
      stage.status = (STATUS[stage.status] || STATUS.pending).next;
    }, { source: 'home:status' });
  }

  function moveStage(stageId, dir) {
    mutate(function (project) {
      const i = project.stages.findIndex((s) => s.id === stageId);
      const j = i + dir;
      if (i < 0 || j < 0 || j >= project.stages.length) return;
      const moved = project.stages.splice(i, 1)[0];
      project.stages.splice(j, 0, moved);
    }, { source: 'home:move' });
  }

  function deleteStage(stageId) {
    const stage = findStage(stageId);
    if (!stage) return;
    const ok = window.confirm('确定删除阶段「' + stage.name + '」吗？\n删除后不可恢复。');
    if (!ok) return;
    mutate(function (project) {
      project.stages = project.stages.filter((s) => s.id !== stageId);
    }, { source: 'home:delete' });
  }

  function addStage() {
    const id = storage.uid('s');
    mutate(function (project) {
      project.stages.push({ id: id, name: '新阶段', status: 'pending' });
    }, { source: 'home:add' }).then(function (res) {
      if (!res.ok) return;
      scrollToEnd();
      beginEdit(id);
    });
  }

  // ---------------- 事件绑定 ----------------

  function bind() {
    dom.addBtn.addEventListener('click', ctx.safe(addStage, 'home:add'));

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
        const value = dom.name.value.trim();
        const project = activeProject();
        if (!project) return;
        if (!value) {
          dom.name.value = project.name;
          return;
        }
        if (value === project.name) return;
        mutate(function (p) {
          p.name = value;
        }, { source: 'home:rename-project' });
      }, 'home:name-change')
    );

    dom.flow.addEventListener(
      'click',
      ctx.safe(function (e) {
        const stateBtn = e.target.closest('.node-state');
        if (stateBtn) {
          const n = stateBtn.closest('.node.stage');
          if (n) cycleStatus(n.dataset.id);
          return;
        }
        const actBtn = e.target.closest('button[data-act]');
        if (actBtn) {
          const n = actBtn.closest('.node.stage');
          if (!n) return;
          const act = actBtn.dataset.act;
          if (act === 'up') moveStage(n.dataset.id, -1);
          else if (act === 'down') moveStage(n.dataset.id, 1);
          else if (act === 'del') deleteStage(n.dataset.id);
        }
      }, 'home:flow-click')
    );

    dom.flow.addEventListener(
      'dblclick',
      ctx.safe(function (e) {
        const title = e.target.closest('.node-title');
        if (!title) return;
        const n = title.closest('.node.stage');
        if (n) beginEdit(n.dataset.id);
      }, 'home:flow-dblclick')
    );

    // 数据落盘后重绘（包括其他模块对本模块数据的修改）
    bus.on(
      'store:changed',
      ctx.safe(function () {
        renderAll(activeProject());
      }, 'home:store-changed'),
      { owner: ctx.id }
    );

    // 切回本模块时重新校准视图（滚动位置可能因窗口尺寸变化）
    bus.on(
      'kernel:module:entered',
      ctx.safe(function (m) {
        if (m && m.id === ctx.id) renderAll(activeProject());
      }, 'home:entered'),
      { owner: ctx.id }
    );

    // 窗口尺寸变化时重新分配节点宽度
    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(
        ctx.safe(function () {
          const project = activeProject();
          layoutFlow(project ? project.stages.length : 0);
        }, 'home:resize')
      );
      resizeObserver.observe(dom.flowWrap);
    }
  }

  // ---------------- 模块定义 ----------------

  WB.register({
    id: 'home',
    title: '首页',
    order: 10,

    mount(moduleCtx) {
      ctx = moduleCtx;
      root = ctx.container;
      root.classList.add('mod-home');

      buildSkeleton();
      bind();
      renderAll(activeProject());
      ctx.log('首页已挂载');
    },

    unmount() {
      editing = null;
      if (resizeObserver) {
        resizeObserver.disconnect();
        resizeObserver = null;
      }
      if (root) {
        root.classList.remove('mod-home');
        root.innerHTML = '';
      }
    },
  });
})();
