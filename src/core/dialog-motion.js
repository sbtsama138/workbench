/**
 * 弹窗进出场动效（core，配合 overlay.js）
 * ---------------------------------------------------------------
 * iOS 式衔接：弹窗从触发控件的大小和位置等比放大到弹窗大小，关闭时缩回原控件再消失。
 * 速度由 WBMotion 统一控制（关闭 = 瞬间完成；系统减弱动态 = 仅 150ms 淡入淡出）。
 * 退场用加速曲线、时长约为进场的 75%；动画用 WAAPI，随时可被新弹窗或模块卸载收尾。
 */
(function (root) {
  'use strict';
  var doc = root.document;
  if (!doc) return;

  var EASE_OUT = 'cubic-bezier(.22,1,.36,1)';
  var EASE_IN = 'cubic-bezier(.4,0,.7,.2)';
  var lastPointer = { el: null, at: 0 };

  doc.addEventListener(
    'pointerdown',
    function (e) {
      lastPointer.el = e.target;
      lastPointer.at = Date.now();
    },
    true
  );

  /** 弹窗的触发控件：显式传入 > 最近一次按下的元素（1.5s 内）> 当前焦点元素 */
  function pickOrigin(opts) {
    if (opts && opts.origin && opts.origin.isConnected) return opts.origin;
    var node = lastPointer.el;
    if (node && node.isConnected && Date.now() - lastPointer.at < 1500) return node;
    var ae = doc.activeElement;
    if (ae && ae.isConnected && ae !== doc.body && ae.tagName !== 'HTML') return ae;
    return null;
  }

  /** 量触发控件的矩形与圆角；不可见时返回 null */
  function measure(el) {
    if (!el) return null;
    try {
      var r = el.getBoundingClientRect();
      if (!(r.width > 0 && r.height > 0)) return null;
      var cs = root.getComputedStyle ? root.getComputedStyle(el) : null;
      var rad = cs ? parseFloat(cs.borderRadius) : NaN;
      return {
        el: el,
        left: r.left,
        top: r.top,
        width: r.width,
        height: r.height,
        radius: rad >= 0 ? Math.min(rad, 18) : 14,
      };
    } catch (_) {
      return null;
    }
  }

  function motion() {
    return root.WBMotion || null;
  }
  function mode() {
    var m = motion();
    return m && typeof m.mode === 'function' ? m.mode() : 'full';
  }
  function ms(base) {
    var m = motion();
    return m && typeof m.ms === 'function' ? m.ms(base) : base;
  }

  /**
   * @param {{overlay:Element,mask:Element,dialog:Element,head:Element,body:Element,foot:Element,originEl?:Element,originRect?:Object}} o
   */
  function create(o) {
    var enterAnims = [];
    var origin = o.originRect || measure(o.originEl);

    /** 相对弹窗自身左上角的起点：触发控件中心为原点，缩放比取宽/高比例较大者并夹在 0.16–0.92 */
    function geo() {
      if (!origin) return null;
      var dr = o.dialog.getBoundingClientRect();
      if (!dr.width || !dr.height) return null;
      var ox = origin.left + origin.width / 2 - dr.left;
      var oy = origin.top + origin.height / 2 - dr.top;
      var s0 = Math.max(origin.width / dr.width, origin.height / dr.height);
      s0 = Math.min(0.92, Math.max(0.16, s0));
      return { ox: ox, oy: oy, s0: s0, rad: origin.radius };
    }

    function playEnter() {
      var m = mode();
      if (m === 'off') return;
      try {
        if (m === 'fade') {
          // 系统减弱动态：只保留 150ms 淡入，不做缩放位移
          enterAnims.push(o.dialog.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 150, easing: 'ease-out', fill: 'both' }));
          enterAnims.push(o.mask.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 150, easing: 'ease-out', fill: 'both' }));
          return;
        }
        var g = geo();
        var s0 = g ? g.s0 : 0.94;
        var rad0 = g ? g.rad : 14;
        o.dialog.style.transformOrigin = g ? g.ox + 'px ' + g.oy + 'px' : '50% 50%';
        enterAnims.push(o.mask.animate([{ opacity: 0 }, { opacity: 1 }], { duration: ms(180), easing: 'ease-out', fill: 'both' }));
        enterAnims.push(
          o.dialog.animate(
            [
              { transform: 'scale(' + s0 + ')', opacity: g ? 0.55 : 0, borderRadius: rad0 + 'px' },
              { transform: 'scale(1)', opacity: 1, borderRadius: '14px' },
            ],
            { duration: ms(280), easing: EASE_OUT, fill: 'both' }
          )
        );
        [
          [o.head, 30, 180, 'translateY(-3px)'],
          [o.body, 50, 200, 'translateY(6px)'],
          [o.foot, 70, 200, 'translateY(4px)'],
        ].forEach(function (x) {
          enterAnims.push(
            x[0].animate(
              [{ opacity: 0, transform: x[3] }, { opacity: 1, transform: 'none' }],
              { duration: ms(x[2]), delay: ms(x[1]), easing: EASE_OUT, fill: 'both' }
            )
          );
        });
      } catch (_) {}
    }

    function cancelEnter() {
      enterAnims.forEach(function (a) {
        try {
          a.cancel();
        } catch (_) {}
      });
      enterAnims = [];
    }

    /**
     * 退场：缩回触发控件（若控件已不存在则居中轻缩淡出）。
     * @returns {boolean} true=动画中（结束或兜底时调用 onDone）；false=无需动画（关闭档/失败），调用方立即收尾
     */
    function playLeave(onDone) {
      var m = mode();
      if (m === 'off') return false;
      cancelEnter();
      try {
        if (m === 'fade') {
          o.mask.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 150, easing: 'ease-in', fill: 'forwards' });
          var fa = o.dialog.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 150, easing: 'ease-in', fill: 'forwards' });
          fa.onfinish = onDone;
          fa.oncancel = onDone;
          setTimeout(onDone, 150 + 120);
          return true;
        }
        // 按触发控件当前实际位置重算终点（期间页面滚动/布局变化也能对准）
        var live = origin && origin.el && origin.el.isConnected ? measure(origin.el) : null;
        if (live) origin = live;
        var g = geo();
        var outMs = ms(190);
        o.mask.animate([{ opacity: 1 }, { opacity: 0 }], { duration: ms(150), easing: 'ease-in', fill: 'forwards' });
        var dOut;
        if (!g) {
          dOut = o.dialog.animate(
            [{ opacity: 1, transform: 'scale(1)' }, { opacity: 0, transform: 'scale(.96)' }],
            { duration: outMs, easing: EASE_IN, fill: 'forwards' }
          );
        } else {
          o.dialog.style.transformOrigin = g.ox + 'px ' + g.oy + 'px';
          [o.head, o.body, o.foot].forEach(function (node) {
            try {
              node.animate([{ opacity: 1 }, { opacity: 0 }], { duration: ms(90), easing: 'ease-in', fill: 'forwards' });
            } catch (_) {}
          });
          dOut = o.dialog.animate(
            [
              { transform: 'scale(1)', opacity: 1, borderRadius: '14px' },
              { transform: 'scale(' + g.s0 + ')', opacity: 0.35, borderRadius: g.rad + 'px' },
            ],
            { duration: outMs, easing: EASE_IN, fill: 'forwards' }
          );
        }
        dOut.onfinish = onDone;
        dOut.oncancel = onDone;
        setTimeout(onDone, outMs + 120);
        return true;
      } catch (_) {
        return false;
      }
    }

    return { playEnter: playEnter, playLeave: playLeave, cancelEnter: cancelEnter };
  }

  root.WBDialogMotion = { pickOrigin: pickOrigin, measure: measure, create: create };
})(window);
