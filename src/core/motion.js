/**
 * 动效控制（core）
 * ---------------------------------------------------------------
 * 把设置里的动效速度（settings.motion：off / slow / normal / fast）落到 <html data-motion>
 * 与 --motion-k 上；弹窗进出场（overlay.js）与模块切换浮现（kernel.js → reveal）统一读这里。
 * 速度用「速度倍数」：实际时长 = 基准时长 ÷ 速度；关闭为 0（瞬间完成）。
 * 系统开启「减少动态效果」时降级为仅 150ms 淡入淡出（mode() = 'fade'）。
 */
(function (root) {
  'use strict';
  var M = root.WBMotionModel;
  var WB = (root.Workbench = root.Workbench || {});
  var doc = root.document;
  if (!M || !doc) return;

  var current = 'normal';
  var savedSig = '';

  function prefersReduced() {
    try {
      return !!(root.matchMedia && root.matchMedia('(prefers-reduced-motion: reduce)').matches);
    } catch (_) {
      return false;
    }
  }

  function apply(level) {
    current = M.normalize(level);
    var html = doc.documentElement;
    html.setAttribute('data-motion', current);
    html.style.setProperty('--motion-k', String(M.speedOf(current) || 1));
  }

  function read(data) {
    var s = data && data.settings ? data.settings : {};
    return M.normalize(s.motion);
  }

  /** 设置页实时预览：立即生效但不改已保存基线，未保存离开时由 restore() 撤回 */
  function preview(level) {
    apply(level);
  }

  function restore() {
    var st = WB.storage;
    var data = st && typeof st.get === 'function' ? st.get() : null;
    var lv = read(data);
    savedSig = lv;
    apply(lv);
    return lv;
  }

  function onData() {
    var st = WB.storage;
    var data = st && typeof st.get === 'function' ? st.get() : null;
    var lv = read(data);
    if (lv === savedSig && current) return;
    savedSig = lv;
    apply(lv);
  }

  /** 'full' 完整动效 / 'fade' 仅淡入淡出（系统减少动态）/ 'off' 瞬间完成 */
  function mode() {
    if (prefersReduced()) return 'fade';
    return M.speedOf(current) ? 'full' : 'off';
  }

  /** 按当前速度换算时长（ms）；减弱动态固定 150ms 淡入淡出 */
  function ms(base) {
    if (prefersReduced()) return 150;
    return M.durationFor(base, current);
  }

  function stagger(base, index) {
    if (prefersReduced()) return 0;
    return M.staggerFor(base, index, current);
  }

  function visibleBlocks(host) {
    var kids = Array.prototype.slice.call(host.children || []).filter(function (n) {
      var tag = n.tagName;
      if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'LINK' || tag === 'DIALOG') return false;
      return n.getClientRects && n.getClientRects().length > 0;
    });
    // 模块常见结构：宿主里只有一个页面容器（如 .lc-shell / .set-page），对它的直接子块错峰
    if (kids.length === 1 && kids[0].children && kids[0].children.length > 1) {
      var inner = Array.prototype.slice.call(kids[0].children).filter(function (n) {
        return n.getClientRects && n.getClientRects().length > 0;
      });
      if (inner.length > 1) return inner;
    }
    return kids;
  }

  /** 模块切换内容浮现：各内容块淡入并上移 4px，按块错峰（最多 5 档） */
  function reveal(host) {
    if (!host) return;
    var m = mode();
    if (m === 'off') return;
    var blocks = visibleBlocks(host);
    if (!blocks.length) return;
    var fadeOnly = m === 'fade';
    var dur = ms(220);
    var ease = 'cubic-bezier(.22,1,.36,1)';
    blocks.forEach(function (node, i) {
      try {
        if (node.__wbRevealAnims) node.__wbRevealAnims.forEach(function (a) { try { a.cancel(); } catch (_) {} });
        var frames = fadeOnly
          ? [{ opacity: 0 }, { opacity: 1 }]
          : [{ opacity: 0, transform: 'translateY(4px)' }, { opacity: 1, transform: 'none' }];
        var anim = node.animate(frames, {
          duration: dur,
          delay: stagger(30, i),
          easing: ease,
          fill: 'both',
        });
        node.__wbRevealAnims = [anim];
      } catch (_) {}
    });
  }

  if (WB.bus && typeof WB.bus.on === 'function') {
    WB.bus.on('store:ready', onData);
    WB.bus.on('store:changed', onData);
  }
  var st = WB.storage;
  if (st && typeof st.get === 'function' && st.get()) onData();
  else apply('normal');

  root.WBMotion = {
    apply: preview,
    preview: preview,
    restore: restore,
    read: read,
    mode: mode,
    ms: ms,
    stagger: stagger,
    reveal: reveal,
    prefersReduced: prefersReduced,
    current: function () { return current; },
  };
})(window);
