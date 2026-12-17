/**
 * 首页 · 交付物关联目录按钮与「目录是否已有文件」标识（渲染层交互）
 * ---------------------------------------------------------------
 * 只做 DOM 局部更新与缓存，不读写 storage、不改交付物状态与条颜色：
 *   - 每次首页渲染后 refresh(project, lc)：按 item.path 非空条目批量调用
 *     window.wbProject.dirsHaveFiles(rootPath, relPaths)（>200 个路径自动按 ≤200 分片汇总），
 *     结果只更新对应文件夹按钮的 data-status / title / 绿点，不整页重绘；
 *   - 缓存键 = projectId + rootPath + 路径集合；同 key 正在请求时复用挂起状态不重复发 IPC；
 *     切项目 / 路径集合变化 / 清空时递增 epoch 丢弃旧请求；
 *   - 窗口 focus 强制刷新（节流 ≥1s）；bridge 缺失或异常静默降级（不显示绿点、不报错）；
 *   - 项目未绑定根目录（rootPath 为空）时按钮置为终态（缺失 + 未绑定提示），不显示“正在检查”；
 *   - 点击文件夹按钮走 window.wbProject.openPath(绝对路径)，失败 / 目录缺失弹友好提示，
 *     不触发条目编辑、状态切换或拖拽。
 * 对外：window.WBHomeItemFiles = { attach(rootEl, opts) -> { refresh, clear, destroy }, buildAbsPath }
 */
(function (root) {
  'use strict';

  var FOCUS_THROTTLE_MS = 1000;
  var MAX_BATCH = 200;

  /** 根目录 + 相对目录 → 绝对路径（按根路径分隔符口径拼接） */
  function buildAbsPath(rootPath, rel) {
    var base = typeof rootPath === 'string' ? rootPath.trim().replace(/[\\/]+$/, '') : '';
    var p = typeof rel === 'string' ? rel.trim() : '';
    if (!base || !p) return '';
    var sep = base.indexOf('\\') !== -1 ? '\\' : '/';
    var segs = p.split(/[\\/]+/).filter(function (s) {
      return !!s;
    });
    return segs.length ? base + sep + segs.join(sep) : base;
  }

  function statusTitle(status, rel, abs) {
    var head = '打开目录';
    if (status === 'files') head = '目录已有文件：点击打开';
    else if (status === 'empty') head = '空目录：点击打开';
    else if (status === 'missing') head = '目录不存在：无法打开';
    else if (status === 'error') head = '目录检测失败：无法确认状态';
    else if (status === 'loading') head = '正在检查目录…';
    else if (status === 'unknown') head = '打开目录';
    return head + '\n相对路径：' + rel + '\n绝对路径：' + abs;
  }

  function openErrorText(code) {
    if (code === 'dir-missing') return '目录不存在（可能已被删除或移动）';
    if (code === 'invalid-path') return '目录路径无效';
    if (code === 'no-permission' || code === 'EACCES' || code === 'EPERM') return '没有权限访问该目录';
    return code ? String(code) : '未知错误';
  }

  function showErrorDialog(title, rel, abs, reason) {
    var O = root.WBOverlay;
    if (!O || !O.ui || typeof O.ui.openDialog !== 'function') return null;
    var body = document.createElement('div');
    body.className = 'sf-body t16949-open-err';
    var line1 = document.createElement('p');
    line1.className = 'sf-hint';
    line1.textContent = reason || '打开目录失败';
    var line2 = document.createElement('p');
    line2.className = 'sf-hint';
    line2.style.whiteSpace = 'pre-wrap';
    line2.textContent = '相对路径：' + (rel || '') + '\n绝对路径：' + (abs || '');
    body.appendChild(line1);
    body.appendChild(line2);
    var dlg = O.ui.openDialog({
      title: title || '无法打开目录',
      body: body,
      width: 480,
      footer: [
        {
          label: '知道了',
          primary: true,
          onClick: function () {
            dlg.close();
          },
        },
      ],
    });
    return dlg;
  }

  /** 分批请求（每批 ≤200），顺序汇总；任一批返回长度不符视为失败 */
  function requestAll(api, rootPath, rels) {
    var out = [];
    var idx = 0;
    function next() {
      if (idx >= rels.length) return Promise.resolve(out);
      var chunk = rels.slice(idx, idx + MAX_BATCH);
      idx += chunk.length;
      return Promise.resolve(api.dirsHaveFiles(rootPath, chunk)).then(function (list) {
        if (!Array.isArray(list) || list.length !== chunk.length) throw new Error('dirs-have-files-bad-result');
        for (var i = 0; i < list.length; i++) out.push(list[i]);
        return next();
      });
    }
    return next();
  }

  function attach(rootEl, opts) {
    var options = opts || {};
    var rootNode = rootEl;
    var disposed = false;
    var epoch = 0; // 项目 / 根目录 / 路径集合变化或清空时递增，旧请求丢弃
    var cache = null; // { key, statuses }
    var view = null; // 当前 projectId / rootPath / rels
    var pending = Object.create(null); // 进行中的请求 key -> true
    var lastFetchAt = 0;

    function bridge() {
      if (typeof options.getBridge === 'function') return options.getBridge();
      return root.wbProject || null;
    }

    function keyOf(projectId, rootPath, rels) {
      return String(projectId || '') + '\u0001' + String(rootPath || '') + '\u0001' + rels.slice().sort().join('\u0001');
    }
    function currentKey() {
      return view ? keyOf(view.projectId, view.rootPath, view.rels) : '';
    }

    function applyStatus(btn, status) {
      if (!btn || !view) return;
      var rel = btn.dataset.dirPath || '';
      var abs = buildAbsPath(view.rootPath, rel);
      var st = status || 'unknown';
      btn.dataset.status = st;
      btn.title = statusTitle(st, rel, abs);
      btn.setAttribute('title', btn.title);
      btn.setAttribute('aria-label', '打开目录 ' + rel);
      btn.setAttribute('aria-disabled', st === 'missing' || st === 'error' ? 'true' : 'false');
    }

    function applyMap(map) {
      if (!rootNode || !view) return;
      var btns = rootNode.querySelectorAll('.lc-dir-btn');
      for (var i = 0; i < btns.length; i++) {
        var rel = btns[i].dataset.dirPath || '';
        if (Object.prototype.hasOwnProperty.call(map, rel)) applyStatus(btns[i], map[rel]);
      }
    }

    function markUnknown() {
      if (!rootNode || !view) return;
      var btns = rootNode.querySelectorAll('.lc-dir-btn');
      for (var i = 0; i < btns.length; i++) applyStatus(btns[i], 'unknown');
    }

    /** rootPath 为空：按钮置终态（置灰 + 未绑定提示），不保留“正在检查”加载态 */
    function markNoRoot() {
      if (!rootNode) return;
      var btns = rootNode.querySelectorAll('.lc-dir-btn');
      for (var i = 0; i < btns.length; i++) {
        var btn = btns[i];
        var rel = btn.dataset.dirPath || '';
        btn.dataset.status = 'missing';
        btn.title = '未绑定项目根目录：无法打开\n相对路径：' + rel + '\n绝对路径：';
        btn.setAttribute('title', btn.title);
        btn.setAttribute('aria-label', '打开目录 ' + rel);
        btn.setAttribute('aria-disabled', 'true');
      }
    }

    function load(key, v, ep) {
      if (disposed || !view || !v.rootPath) return;
      if (pending[key]) return; // 同 key 已有请求（含首挂重复 render）：复用，不再发 IPC
      var api = bridge();
      if (!api || typeof api.dirsHaveFiles !== 'function') {
        // 接口缺失：静默降级（无绿点，不报错，不影响首页其余功能）
        markUnknown();
        return;
      }
      pending[key] = true;
      lastFetchAt = Date.now();
      var req;
      try {
        req = requestAll(api, v.rootPath, v.rels);
      } catch (_) {
        delete pending[key];
        markUnknown();
        return;
      }
      Promise.resolve(req).then(
        function (res) {
          if (ep !== epoch) return; // 旧批次：不碰新 pending / 缓存
          delete pending[key];
          if (disposed || !view || currentKey() !== key) return;
          if (!Array.isArray(res) || res.length !== v.rels.length) {
            cache = null;
            markUnknown();
            return;
          }
          var map = Object.create(null);
          v.rels.forEach(function (rel, i) {
            var s = res[i];
            map[rel] = s === 'files' || s === 'empty' || s === 'missing' || s === 'error' ? s : 'error';
          });
          cache = { key: key, statuses: map };
          applyMap(map);
        },
        function () {
          if (ep !== epoch) return;
          delete pending[key];
          if (disposed || !view || currentKey() !== key) return;
          cache = null;
          // IPC 异常同样静默降级，不打断首页
          markUnknown();
        }
      );
    }

    function resetRequests() {
      epoch++;
      pending = Object.create(null);
      cache = null;
    }

    function clearView() {
      resetRequests();
      view = null;
    }

    /** 首页每次渲染后调用：project/lc 为空表示空态或切走，清空请求与缓存 */
    function refresh(project, lc) {
      if (disposed || !rootNode) return;
      var items = lc && Array.isArray(lc.items) ? lc.items : [];
      var rootPath = project && typeof project.rootPath === 'string' ? project.rootPath.trim() : '';
      var projectId = project && project.id ? String(project.id) : '';
      var rels = [];
      var seen = Object.create(null);
      items.forEach(function (it) {
        var p = it && typeof it.path === 'string' ? it.path.trim() : '';
        if (!p || seen[p]) return;
        seen[p] = true;
        rels.push(p);
      });
      if (!project || !rels.length) {
        clearView();
        return;
      }
      if (!rootPath) {
        resetRequests();
        view = { projectId: projectId, rootPath: '', rels: rels };
        markNoRoot();
        return;
      }
      var key = keyOf(projectId, rootPath, rels);
      var prev = currentKey();
      if (prev !== key) resetRequests();
      view = { projectId: projectId, rootPath: rootPath, rels: rels };
      if (cache && cache.key === key) {
        applyMap(cache.statuses);
        return;
      }
      load(key, { projectId: projectId, rootPath: rootPath, rels: rels.slice() }, epoch);
    }

    function onFocus() {
      if (disposed || !view || !view.rootPath) return;
      if (Date.now() - lastFetchAt < FOCUS_THROTTLE_MS) return;
      load(currentKey(), { projectId: view.projectId, rootPath: view.rootPath, rels: view.rels.slice() }, epoch);
    }

    function onClick(e) {
      if (disposed || !rootNode || !view) return;
      var target = e && e.target;
      var btn = target && target.closest ? target.closest('.lc-dir-btn') : null;
      if (!btn || !rootNode.contains(btn)) return;
      var rel = btn.dataset.dirPath || '';
      if (!view.rootPath) {
        showErrorDialog('无法打开目录', rel, '', '未绑定项目根目录，无法打开目录');
        return;
      }
      var abs = buildAbsPath(view.rootPath, rel);
      var status = btn.dataset.status || '';
      if (status === 'missing') {
        showErrorDialog('无法打开目录', rel, abs, '目录不存在（可能已被删除或移动）');
        return;
      }
      if (status === 'error') {
        showErrorDialog('无法打开目录', rel, abs, '目录检测失败，无法确认目录状态');
        return;
      }
      var api = bridge();
      if (!api || typeof api.openPath !== 'function') {
        showErrorDialog('无法打开目录', rel, abs, '文件接口未就绪，无法打开目录');
        return;
      }
      var result;
      try {
        result = api.openPath(abs);
      } catch (err) {
        showErrorDialog('无法打开目录', rel, abs, (err && err.message) || '打开目录失败');
        return;
      }
      Promise.resolve(result).then(
        function (res) {
          if (res && res.ok) return;
          showErrorDialog('无法打开目录', rel, abs, openErrorText(res && res.error));
        },
        function (err) {
          showErrorDialog('无法打开目录', rel, abs, (err && err.message) || '打开目录失败');
        }
      );
    }

    rootNode.addEventListener('click', onClick);
    root.addEventListener('focus', onFocus);

    return {
      refresh: refresh,
      clear: clearView,
      destroy: function () {
        if (disposed) return;
        disposed = true;
        clearView();
        if (rootNode) rootNode.removeEventListener('click', onClick);
        root.removeEventListener('focus', onFocus);
        rootNode = null;
      },
    };
  }

  root.WBHomeItemFiles = { attach: attach, buildAbsPath: buildAbsPath, statusTitle: statusTitle };
})(window);
