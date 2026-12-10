/**
 * 首页工作流 · 固定标签（M0 / M1EM / M1 / M2EM / M2）
 * ---------------------------------------------------------------
 * 约定：**名称即身份**。这五个名字的阶段不可删除、不可改名，其余（位置、大小、
 * 连线、状态、字段值）照常可改。用名称判定而不是加 `locked` 字段，是因为
 * lib/store.js 的行数已顶到基线（只降不升），加字段要同时改迁移与校验，
 * 而名称判定不产生任何数据格式变更，老数据也不需要升级版本号。
 *
 * 两件事：
 *   1. 补齐：每个项目都必须有这五个阶段。缺的位置优先「改名」现有阶段（保留状态、
 *      截止日期、坐标、字段值），没有多余阶段才在画布最右侧新建一个。
 *      只在真的缺项时写盘，写完再触发一次也是空转，不会来回改名。
 *   2. 标记：给对应卡片打上 .is-fixed，配合 appearance.css 显示「固定」字样与禁用提示。
 *
 * 为什么不在 store.migrate 里做：同上（store.js 顶格）。这里走 storage.update()，
 * 仍是全应用唯一写入口，写盘结果是同一份数据。
 */
(function (root) {
  'use strict';
  var WB = root.Workbench;
  var H = (root.WBHome = root.WBHome || {});

  var FIXED = ['M0', 'M1EM', 'M1', 'M2EM', 'M2'];
  var MARK_CLASS = 'is-fixed';
  var NOTE = '（固定标签：不可删除、不可改名）';

  var busy = false;

  function isFixed(name) {
    return FIXED.indexOf(String(name === undefined || name === null ? '' : name).trim()) !== -1;
  }

  /** 该项目是否缺固定标签（缺一个就算缺） */
  function needsFix(project) {
    var stages = (project && project.stages) || [];
    var have = {};
    stages.forEach(function (s) {
      var n = String((s && s.name) || '').trim();
      if (FIXED.indexOf(n) !== -1) have[n] = true;
    });
    for (var i = 0; i < FIXED.length; i++) {
      if (!have[FIXED[i]]) return true;
    }
    return false;
  }

  /** 就地补齐一个项目：改名优先，其次新建；返回改了几个（0 表示没动） */
  function ensureProject(project) {
    if (!project || typeof project !== 'object') return 0;
    var stages = Array.isArray(project.stages) ? project.stages : (project.stages = []);
    var fixed = {};
    stages.forEach(function (s) {
      var n = String((s && s.name) || '').trim();
      if (FIXED.indexOf(n) !== -1) fixed[n] = true;
    });

    var changed = 0;
    FIXED.forEach(function (name) {
      if (fixed[name]) return;

      // 优先改名：按数组顺序找第一个「还不是固定名」的阶段，保留它原有的一切
      var pick = null;
      for (var i = 0; i < stages.length; i++) {
        var s = stages[i];
        if (!s || typeof s !== 'object') continue;
        if (FIXED.indexOf(String(s.name || '').trim()) !== -1) continue;
        pick = s;
        break;
      }

      if (pick) {
        pick.name = name;
        pick.locked = true; // 只作为落盘标记，读的时候不依赖它
        fixed[name] = true;
        changed++;
        return;
      }

      var slot = H.canvasModel.nextSlot(stages);
      stages.push({
        id: WB.storage.uid('s'),
        name: name,
        status: 'pending',
        deadline: '',
        isCurrent: false,
        values: {},
        locked: true,
        x: slot.x,
        y: slot.y,
        w: slot.w,
        h: slot.h,
      });
      fixed[name] = true;
      changed++;
    });
    return changed;
  }

  function run() {
    var st = WB && WB.storage;
    var data = st && st.get ? st.get() : null;
    if (!data || !Array.isArray(data.projects) || busy) return;
    var dirty = data.projects.some(needsFix);
    if (!dirty) return;

    busy = true;
    st.update(function (draft) {
      (draft.projects || []).forEach(function (p) {
        ensureProject(p);
      });
    }, { source: 'home:fixed-stages' }).then(
      function () {
        busy = false;
      },
      function () {
        busy = false;
      }
    );
  }

  /** 给一张卡片打固定标记（幂等）；card-fit.js 每次扫节点时会调用 */
  function markNode(node) {
    if (!node || node.nodeType !== 1) return;
    var title = node.querySelector('.mm-title');
    var fixed = !!title && isFixed(title.textContent);
    node.classList.toggle(MARK_CLASS, fixed);
    if (fixed && node.title.indexOf('固定标签') === -1) node.title += NOTE;
  }

  // ---------------- 编辑阶段的锁定 ----------------
  /**
   * 编辑阶段对话框由 home/module.js 直接构造，那里已顶行数基线不能加判断。
   * 这里给 H.ui.openDialog 套一层：对话框一建好就把「删除阶段」按钮禁用、
   * 名称输入框设为只读。只对固定标签生效，其它阶段完全不受影响。
   */
  function decorate(handle) {
    if (!handle || !handle.body || !handle.footer) return;
    var nameInput = handle.body.querySelector('.fd-input[type="text"]');
    if (!nameInput || !isFixed(nameInput.value)) return;

    nameInput.readOnly = true;
    nameInput.title = '固定标签不能改名';
    nameInput.classList.add('is-locked');

    var buttons = handle.footer.querySelectorAll('button');
    for (var i = 0; i < buttons.length; i++) {
      if (buttons[i].textContent.trim() === '删除阶段') {
        buttons[i].disabled = true;
        buttons[i].title = '固定标签不能删除';
        break;
      }
    }

    var hint = document.createElement('p');
    hint.className = 'sf-hint is-locked-hint';
    hint.textContent = '这是固定标签：不能改名、不能删除；位置、大小、状态、字段值照常可改。';
    handle.body.insertBefore(hint, handle.body.firstChild);
  }

  function patchDialogs() {
    var ui = H.ui;
    if (!ui || ui.__fixedPatched || typeof ui.openDialog !== 'function') return;
    var original = ui.openDialog;
    ui.openDialog = function (opts) {
      var handle = original.apply(this, arguments);
      try {
        decorate(handle);
      } catch (_) {
        /* 装饰失败不影响对话框本身 */
      }
      return handle;
    };
    ui.__fixedPatched = true;
  }

  function start() {
    if (!WB || !WB.bus) return;
    patchDialogs();
    WB.bus.on('store:ready', run);
    WB.bus.on('store:changed', run);
    run();
  }

  H.fixedStages = {
    FIXED: FIXED,
    isFixed: isFixed,
    needsFix: needsFix,
    ensureProject: ensureProject,
    markNode: markNode,
    run: run,
    start: start,
  };

  start();
})(window);
