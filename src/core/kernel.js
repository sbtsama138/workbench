/**
 * 主体框架（Kernel）
 * ---------------------------------------------------------------
 * 职责：
 *  1. 按 manifest 加载模块脚本，任何一个模块加载失败都不阻断其他模块。
 *  2. 管理模块生命周期（mount / unmount），提供受限上下文 ctx。
 *  3. 崩溃隔离：模块内任何异常只在它自己的容器内呈现错误面板，
 *     并通过重新加载自愈；外壳、总线和其他模块继续运行。
 *  4. 统一调度：模块只通过 bus 通信，kernel 负责导航、状态与广播。
 */
(function (root) {
  'use strict';

  const WB = (root.Workbench = root.Workbench || {});
  const bus = WB.bus;
  const reg = new Map(); // id -> record
  const order = [];
  let viewEl = null;
  let navEl = null;
  let titleEl = null;
  let activeId = null;
  let navBuilt = false;
  let booted = false;
  let navOverride = null; // 左侧导航运行时排序（拖拽/右键后先改这里，落盘失败再回滚）

  // ---------------- 模块注册 ----------------

  /**
   * 模块定义：
   * { id, title, order?, mount(ctx), unmount?(ctx) }
   */
  function register(def) {
    if (!def || typeof def.id !== 'string' || typeof def.mount !== 'function') {
      console.error('[kernel] 非法模块定义', def);
      return false;
    }
    if (reg.has(def.id)) {
      console.warn('[kernel] 模块重复注册，已忽略: ' + def.id);
      return false;
    }
    const rec = {
      id: def.id,
      def,
      el: null,
      mounted: false,
      crashed: false,
      error: null,
      loaded: true,
    };
    reg.set(def.id, rec);
    order.push(def.id);
    if (navBuilt) buildNav();
    bus.emit('kernel:module:registered', { id: def.id, title: def.title });
    return true;
  }

  function makeCtx(rec) {
    const id = rec.id;
    return {
      id,
      title: rec.def.title,
      container: rec.el,
      bus,
      storage: WB.storage,
      kernel,
      uid: WB.storage.uid,
      /** 包装事件回调：抛错即视为该模块运行异常，就地隔离。 */
      safe(fn, label) {
        if (typeof fn !== 'function') throw new TypeError('safe() 需要函数');
        return function () {
          let out;
          try {
            out = fn.apply(this, arguments);
          } catch (err) {
            crash(rec, err, label || 'runtime');
            return undefined;
          }
          if (out && typeof out.then === 'function') {
            return out.catch((err) => {
              crash(rec, err, (label || 'runtime') + ':async');
            });
          }
          return out;
        };
      },
      log() {
        console.log.apply(console, ['[' + id + ']'].concat(Array.from(arguments)));
      },
    };
  }

  // ---------------- 生命周期 ----------------

  function ensureHost(rec) {
    if (!rec.el) {
      rec.el = document.createElement('div');
      rec.el.className = 'module-host';
      rec.el.dataset.module = rec.id;
      viewEl.appendChild(rec.el);
    }
    return rec.el;
  }

  function mount(rec) {
    ensureHost(rec);
    rec.el.innerHTML = '';
    rec.el.classList.remove('is-crashed');
    try {
      rec.def.mount(makeCtx(rec));
      rec.mounted = true;
      rec.crashed = false;
      rec.error = null;
      bus.emit('kernel:module:mounted', { id: rec.id });
    } catch (err) {
      crash(rec, err, 'mount');
      return;
    }
    updateNav();
  }

  function unmount(id) {
    const rec = reg.get(id);
    if (!rec) return;
    if (rec.mounted && typeof rec.def.unmount === 'function') {
      try {
        rec.def.unmount(makeCtx(rec));
      } catch (err) {
        console.warn('[kernel] 模块卸载异常: ' + id, err);
      }
    }
    bus.clearOwner(id);
    rec.mounted = false;
    if (rec.el) rec.el.innerHTML = '';
  }

  function crash(rec, err, phase) {
    if (!rec || !rec.el) return;
    rec.crashed = true;
    rec.mounted = false;
    rec.error = {
      message: (err && err.message) || String(err),
      stack: err && err.stack ? String(err.stack) : '',
      phase,
      at: Date.now(),
    };
    try {
      bus.clearOwner(rec.id);
    } catch (_) {}

    rec.el.innerHTML = '';
    rec.el.classList.add('is-crashed');
    rec.el.appendChild(renderCrashPanel(rec));
    updateNav();

    console.error('[kernel] 模块崩溃 ' + rec.id + ' @' + phase, err);
    try {
      bus.emit('kernel:module:crashed', { id: rec.id, error: rec.error });
    } catch (_) {}
    // 故意不上抛：崩溃止于模块边界
  }

  function renderCrashPanel(rec) {
    const box = document.createElement('div');
    box.className = 'crash-panel';

    const icon = document.createElement('div');
    icon.className = 'crash-icon';
    icon.textContent = '!';

    const h = document.createElement('h2');
    h.textContent = '该模块已停止运行';

    const p = document.createElement('p');
    p.className = 'crash-desc';
    p.textContent =
      '「' + (rec.def.title || rec.id) + '」在 ' + (rec.error.phase || '运行') + ' 阶段发生异常：' + rec.error.message;

    const hint = document.createElement('p');
    hint.className = 'crash-hint';
    hint.textContent = '异常已被隔离，其他模块与框架不受影响，可正常切换。';

    const actions = document.createElement('div');
    actions.className = 'crash-actions';

    const reloadBtn = document.createElement('button');
    reloadBtn.className = 'btn btn-primary';
    reloadBtn.textContent = '重新加载模块';
    reloadBtn.addEventListener(
      'click',
      function () {
        rec.crashed = false;
        rec.error = null;
        mount(rec);
      },
      false
    );

    actions.appendChild(reloadBtn);

    if (rec.error.stack) {
      const det = document.createElement('details');
      det.className = 'crash-details';
      const sum = document.createElement('summary');
      sum.textContent = '查看错误详情';
      const pre = document.createElement('pre');
      pre.textContent = rec.error.stack;
      det.appendChild(sum);
      det.appendChild(pre);
      actions.appendChild(det);
    }

    box.appendChild(icon);
    box.appendChild(h);
    box.appendChild(p);
    box.appendChild(hint);
    box.appendChild(actions);
    return box;
  }

  // ---------------- 导航 ----------------

  /** 左侧导航显示顺序：settings.navOrder 经 nav-order 过滤/补齐；模块加载与启动顺序不变 */
  function navIds() {
    const base = order.filter((id) => reg.has(id));
    const NO = root.WBNavOrder;
    if (!NO || typeof NO.arrange !== 'function') return base;
    let saved = navOverride;
    if (!Array.isArray(saved)) {
      const data = WB.storage && typeof WB.storage.get === 'function' ? WB.storage.get() : null;
      saved = data && data.settings ? data.settings.navOrder : null;
    }
    return NO.arrange(base, saved);
  }

  function buildNav() {
    if (!navEl) return;
    navEl.innerHTML = '';
    navIds().forEach((id) => {
      const rec = reg.get(id);
      if (!rec) return;
      const btn = document.createElement('button');
      btn.className = 'nav-item';
      btn.dataset.id = id;
      btn.type = 'button';

      const dot = document.createElement('span');
      dot.className = 'nav-dot';

      const label = document.createElement('span');
      label.className = 'nav-label';
      label.textContent = rec.def.title || id;

      btn.appendChild(dot);
      btn.appendChild(label);
      btn.addEventListener('click', () => open(id), false);
      navEl.appendChild(btn);
    });
    navBuilt = true;
    updateNav();
  }

  function updateNav() {
    if (!navEl) return;
    Array.from(navEl.children).forEach((btn) => {
      const rec = reg.get(btn.dataset.id);
      if (!rec) return;
      const active = btn.dataset.id === activeId;
      btn.classList.toggle('is-active', active);
      const dot = btn.firstChild;
      dot.className =
        'nav-dot ' + (rec.crashed ? 'is-crashed' : rec.mounted || active ? 'is-ok' : 'is-idle');
      btn.title = rec.crashed ? '模块已停止运行：' + rec.error.message : '';
    });
  }

  function openNow(id) {
    const rec = reg.get(id);
    if (!rec) return false;
    const isSwitch = !!activeId && activeId !== id;
    if (isSwitch) unmount(activeId);

    activeId = id;
    titleEl.textContent = rec.def.title || id;
    document.title = (rec.def.title || '工作台') + ' · 工作台';

    ensureHost(rec);
    Array.from(viewEl.children).forEach((node) => {
      node.hidden = node !== rec.el;
    });

    if (!rec.mounted) mount(rec);
    updateNav();
    // 切换模块（非首次进入）时内容逐块轻微浮现；速度/减弱动态由 WBMotion 统一控制
    if (isSwitch && root.WBMotion && typeof root.WBMotion.reveal === 'function') {
      try {
        root.WBMotion.reveal(rec.el);
      } catch (_) {}
    }
    bus.emit('kernel:module:entered', { id });
    return true;
  }

  let navPending = false;
  /** 切换模块：同模块 / 无守卫直走 openNow；guardLeave 返回 false/Promise 时等待确认再跳转，防重入 */
  function open(id) {
    const rec = reg.get(id);
    if (!rec) return false;
    if (!activeId || activeId === id) return openNow(id);
    if (navPending) return false;
    const cur = reg.get(activeId);
    const guard = cur && cur.def && typeof cur.def.guardLeave === 'function' ? cur.def.guardLeave : null;
    if (!guard) return openNow(id);
    let out;
    try {
      out = guard(makeCtx(cur), { from: activeId, to: id });
    } catch (err) {
      console.warn('[kernel] guardLeave 异常: ' + activeId, err);
      out = true;
    }
    if (out === true) return openNow(id);
    if (out && typeof out.then === 'function') {
      navPending = true;
      const from = activeId;
      out.then(
        (ok) => {
          navPending = false;
          if (ok === true && activeId === from) openNow(id);
        },
        () => {
          navPending = false;
        }
      );
      return false;
    }
    return false;
  }

  // ---------------- 启动 ----------------

  function injectScript(src) {
    return new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = src;
      s.async = false;
      s.onload = () => resolve();
      s.onerror = () => reject(new Error('模块脚本加载失败: ' + src));
      document.head.appendChild(s);
    });
  }

  async function boot(manifest) {
    if (booted) return;
    booted = true;

    navEl = document.getElementById('nav');
    viewEl = document.getElementById('view');
    titleEl = document.getElementById('view-title');

    bus.setErrorSink(function (err, info) {
      console.error('[bus] 订阅者异常 @' + info.topic + ' owner=' + info.owner, err);
    });

    // 模块脚本逐条注入：单条失败不影响后续
    // 清单条目有两种写法：
    //   'home'             → 加载 modules/home/module.js（模块入口）
    //   'home/model.js'    → 加载指定脚本（模块内部拆分的辅助文件）
    //   'home/module.js'   → 同样视为模块入口
    const list = (manifest && manifest.modules) || [];
    for (const entry of list) {
      if (typeof entry !== 'string' || !entry) continue;
      const parts = entry.split('/');
      const isEntry = parts.length === 1 || parts[parts.length - 1] === 'module.js';
      const id = parts[0];
      const src = 'modules/' + (parts.length === 1 ? entry + '/module.js' : entry);
      try {
        await injectScript(src);
        if (isEntry && !reg.has(id)) console.warn('[kernel] 模块脚本未调用 register: ' + id);
      } catch (err) {
        console.error('[kernel] ' + err.message);
        bus.emit('kernel:module:load-failed', { id, error: err.message });
        // 注册一个占位记录，导航里能看到但不可用（仅模块入口失败时）
        if (isEntry && !reg.has(id)) {
          const rec = {
            id,
            def: {
              id,
              title: id + '（加载失败）',
              mount(ctx) {
                const p = document.createElement('div');
                p.className = 'crash-panel';
                const icon = document.createElement('div');
                icon.className = 'crash-icon';
                icon.textContent = '!';
                const h = document.createElement('h2');
                h.textContent = '模块加载失败';
                const desc = document.createElement('p');
                desc.className = 'crash-desc';
                desc.textContent = err.message;
                const hint = document.createElement('p');
                hint.className = 'crash-hint';
                hint.textContent = '其他模块不受影响。';
                p.appendChild(icon);
                p.appendChild(h);
                p.appendChild(desc);
                p.appendChild(hint);
                ctx.container.appendChild(p);
              },
            },
            el: null,
            mounted: false,
            crashed: true,
            error: { message: err.message, phase: 'load', at: Date.now(), stack: '' },
            loaded: false,
          };
          reg.set(id, rec);
          order.push(id);
        }
      }
    }

    // 数据先就绪，再挂模块，模块启动时拿到的就是完整快照
    try {
      await WB.storage.init();
    } catch (err) {
      console.error('[kernel] 数据初始化失败', err);
    }

    buildNav();
    const first = order.find((id) => {
      const r = reg.get(id);
      return r && r.loaded;
    });
    if (first) open(first);

    bus.emit('kernel:ready', { modules: order.slice() });
  }

  // 全局兜底：任何漏网的异常只记录，不卸载模块、不中断外壳
  root.addEventListener(
    'error',
    function (evt) {
      const msg = (evt && evt.message) || '未知错误';
      if (msg.indexOf('Script error') === -1) console.error('[kernel] 未捕获异常', evt.error || msg);
    },
    false
  );
  root.addEventListener(
    'unhandledrejection',
    function (evt) {
      console.error('[kernel] 未处理的 Promise 拒绝', evt && evt.reason);
    },
    false
  );

  /** 重新渲染左侧导航（保持当前激活项） */
  function refreshNav() {
    if (!navBuilt) return;
    buildNav();
  }

  /** 运行时设定导航顺序（先改界面，落盘失败由调用方传回旧顺序回滚） */
  function setNavOrder(ids) {
    navOverride = Array.isArray(ids) ? ids.slice() : null;
    refreshNav();
  }

  const kernel = {
    register,
    open,
    boot,
    refreshNav,
    setNavOrder,
    defaultOrder: () => order.slice(),
    modules: () => order.slice(),
    health() {
      const out = {};
      order.forEach((id) => {
        const r = reg.get(id);
        if (r) out[id] = { mounted: r.mounted, crashed: r.crashed, error: r.error };
      });
      return out;
    },
    active: () => activeId,
  };

  WB.kernel = kernel;
  WB.register = register;
})(window);
