/**
 * 设置页 · 动效速度选择（关闭 / 舒缓 0.75× / 标准 1× / 轻快 1.35×）
 * ---------------------------------------------------------------
 * 返回 { el, get, set }；点选即回调 onInput(level) 让设置页做实时预览。
 * 不直接写盘：保存与回滚由 settings/module.js 统一处理，生效在 core/motion.js。
 */
(function (root) {
  'use strict';
  var el = root.WBOverlay.el;

  function create(opts) {
    var o = opts || {};
    var S0 = root.WBSettingsModel;
    var cur = S0 ? S0.DEFAULT_MOTION : 'normal';

    var wrap = el('div', 'set-appearance set-motion');
    wrap.appendChild(el('div', 'set-appear-label', '动效速度'));
    var seg = el('div', 'set-modes');
    seg.setAttribute('role', 'group');
    seg.setAttribute('aria-label', '动效速度');
    var btns = {};
    var levels = S0 ? S0.MOTION_LEVELS : [];
    levels.forEach(function (lv) {
      var btn = el('button', 'set-mode-btn', lv.name);
      btn.type = 'button';
      btn.dataset.motion = lv.id;
      btn.setAttribute('aria-pressed', 'false');
      btn.addEventListener('click', function () {
        if (cur === lv.id) return;
        cur = lv.id;
        render();
        if (typeof o.onInput === 'function') o.onInput(get());
      });
      btns[lv.id] = btn;
      seg.appendChild(btn);
    });
    wrap.appendChild(seg);
    wrap.appendChild(
      el(
        'p',
        'set-appear-hint',
        '控制弹窗展开与缩回、切换模块时的内容浮现，以及菜单和悬停过渡的快慢：数字越大越快，「关闭」后立即完成。点选立即预览，点「保存」后记住；系统开启「减少动态效果」时会自动改为柔和淡入淡出。'
      )
    );

    function render() {
      Object.keys(btns).forEach(function (id) {
        var on = id === cur;
        btns[id].classList.toggle('is-on', on);
        btns[id].setAttribute('aria-pressed', on ? 'true' : 'false');
      });
    }

    function get() {
      return cur;
    }

    function set(value) {
      cur = S0 ? S0.normalizeMotion(value) : 'normal';
      render();
    }

    set(o.value);
    return { el: wrap, get: get, set: set };
  }

  root.WBSettingsMotionUI = { create: create };
})(window);
