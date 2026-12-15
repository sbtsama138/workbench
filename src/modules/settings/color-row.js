/**
 * 设置页 · 导航栏颜色行（从 settings/module.js 拆出）
 * 返回 { el, get, set, swatch }；输入时回调 onInput(hex) 让模块做实时预览。
 */
(function (root) {
  'use strict';

  var S = root.WBSettingsModel;

  function el(tag, cls, text) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function create(opts) {
    var o = opts || {};
    var row = el('div', 'set-color');
    var head = el('div', 'set-color-head');
    head.appendChild(el('span', 'set-color-label', o.label || ''));
    var swatch = el('i', 'set-swatch');
    head.appendChild(swatch);
    row.appendChild(head);
    var box = el('div', 'set-channels');
    var inputs = {};
    [
      ['r', 'R'],
      ['g', 'G'],
      ['b', 'B'],
    ].forEach(function (pair) {
      var cell = el('label', 'set-channel');
      cell.appendChild(el('span', 'set-channel-name', pair[1]));
      var input = el('input', 'set-input is-num');
      input.type = 'number';
      input.min = '0';
      input.max = '255';
      input.step = '1';
      input.value = '0';
      cell.appendChild(input);
      box.appendChild(cell);
      inputs[pair[0]] = input;
    });
    row.appendChild(box);

    function get() {
      return S.rgbToHex(inputs.r.value, inputs.g.value, inputs.b.value);
    }

    function set(hex) {
      var c = S.hexToRgb(hex);
      inputs.r.value = String(c.r);
      inputs.g.value = String(c.g);
      inputs.b.value = String(c.b);
      swatch.style.background = hex;
    }

    set(o.value);
    row.addEventListener('input', function () {
      var hex = get();
      swatch.style.background = hex;
      if (typeof o.onInput === 'function') o.onInput(hex);
    });

    return { el: row, get: get, set: set, swatch: swatch };
  }

  root.WBSettingsColorRow = { create: create };
})(window);
