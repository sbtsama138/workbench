/**
 * 设置页 · 外观选择组件（四套配色方案 + 浅色 / 深色 / 跟随系统）
 * ---------------------------------------------------------------
 * 返回 { el, get, set }；点选即回调 onInput({scheme, mode}) 让设置页做实时预览。
 * 不直接写盘：保存与回滚由 settings/module.js 统一处理。
 */
(function (root) {
  'use strict';

  function el(tag, cls, text) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function create(opts) {
    var o = opts || {};
    var S0 = root.WBSettingsModel;
    var cur = { scheme: 'a', mode: 'light' };

    var wrap = el('div', 'set-appearance');
    wrap.appendChild(el('div', 'set-appear-label', '配色方案'));
    var grid = el('div', 'set-schemes');
    var cards = {};

    (S0.SCHEMES || []).forEach(function (sc) {
      var btn = el('button', 'set-scheme-card');
      btn.type = 'button';
      btn.dataset.scheme = sc.id;
      btn.setAttribute('aria-pressed', 'false');

      var bars = el('span', 'set-scheme-bars');
      bars.setAttribute('aria-hidden', 'true');
      [
        ['canvas', sc.canvas],
        ['rail', sc.rail],
        ['accent', sc.accent],
      ].forEach(function (pair) {
        var seg = el('span', '');
        seg.style.background = pair[1];
        bars.appendChild(seg);
      });
      btn.appendChild(bars);
      btn.appendChild(el('span', 'set-scheme-name', sc.name));
      if (o.variant === 'compact') {
        btn.appendChild(el('span', 'set-scheme-badge', sc.id.toUpperCase()));
      } else {
        btn.appendChild(el('span', 'set-scheme-badge', sc.hint || sc.id.toUpperCase()));
      }
      btn.addEventListener('click', function () {
        if (cur.scheme === sc.id) return;
        cur.scheme = sc.id;
        render();
        if (typeof o.onInput === 'function') o.onInput(get());
      });
      cards[sc.id] = btn;
      grid.appendChild(btn);
    });
    wrap.appendChild(grid);

    wrap.appendChild(el('div', 'set-appear-label', '明暗模式'));
    var segWrap = el('div', 'set-modes');
    segWrap.setAttribute('role', 'group');
    segWrap.setAttribute('aria-label', '明暗模式');
    var modes = {};
    (S0.MODES || []).forEach(function (m) {
      var btn = el('button', 'set-mode-btn', m.name);
      btn.type = 'button';
      btn.dataset.mode = m.id;
      btn.setAttribute('aria-pressed', 'false');
      btn.addEventListener('click', function () {
        if (cur.mode === m.id) return;
        cur.mode = m.id;
        render();
        if (typeof o.onInput === 'function') o.onInput(get());
      });
      modes[m.id] = btn;
      segWrap.appendChild(btn);
    });
    wrap.appendChild(segWrap);
    wrap.appendChild(
      el('p', 'set-appear-hint', '四套方案各有对应的深色模式。点选立即预览，改完点「保存」才会记住；旧的导航栏 RGB 自定义配色已取消。')
    );

    function render() {
      Object.keys(cards).forEach(function (id) {
        var on = id === cur.scheme;
        cards[id].classList.toggle('is-on', on);
        cards[id].setAttribute('aria-pressed', on ? 'true' : 'false');
      });
      Object.keys(modes).forEach(function (id) {
        var on = id === cur.mode;
        modes[id].classList.toggle('is-on', on);
        modes[id].setAttribute('aria-pressed', on ? 'true' : 'false');
      });
    }

    function get() {
      return { scheme: cur.scheme, mode: cur.mode };
    }

    function set(value) {
      var a = S0.normalizeAppearance(value);
      cur = { scheme: a.scheme, mode: a.mode };
      render();
    }

    set(o.value);
    return { el: wrap, get: get, set: set };
  }

  root.WBSettingsAppearanceUI = { create: create };
})(window);
