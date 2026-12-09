/**
 * 字段类型注册表
 * ---------------------------------------------------------------
 * 参考飞书多维表格的常用字段类型（本期 12 种）。
 * 每种类型提供：卡片上的展示文案 + 编辑控件。
 * 本期不做：公式、关联、查找引用、附件、自动编号、地理位置、创建人/时间、按钮。
 */
(function (root) {
  'use strict';
  var H = (root.WBHome = root.WBHome || {});

  var TYPES = [
    { type: 'text', label: '文本' },
    { type: 'number', label: '数字' },
    { type: 'currency', label: '货币' },
    { type: 'percent', label: '百分比' },
    { type: 'date', label: '日期' },
    { type: 'single', label: '单选', hasOptions: true },
    { type: 'multi', label: '多选', hasOptions: true },
    { type: 'checkbox', label: '复选框' },
    { type: 'progress', label: '进度' },
    { type: 'rating', label: '评分' },
    { type: 'link', label: '链接' },
    { type: 'member', label: '人员' },
  ];

  function typeDef(type) {
    for (var i = 0; i < TYPES.length; i++) if (TYPES[i].type === type) return TYPES[i];
    return TYPES[0];
  }

  function hasOptions(type) {
    return !!typeDef(type).hasOptions;
  }

  function num(v) {
    var n = Number(v);
    return isFinite(n) ? n : null;
  }

  function fmtNum(n) {
    try {
      return n.toLocaleString('zh-CN');
    } catch (_) {
      return String(n);
    }
  }

  function formatValue(field, value) {
    var type = field && field.type ? field.type : 'text';
    if (value === undefined || value === null || value === '') {
      return type === 'checkbox' ? '否' : '';
    }
    switch (type) {
      case 'number': {
        var n = num(value);
        return n === null ? '' : fmtNum(n);
      }
      case 'currency': {
        var c = num(value);
        return c === null ? '' : '¥' + fmtNum(c);
      }
      case 'percent': {
        var p = num(value);
        return p === null ? '' : p + '%';
      }
      case 'checkbox':
        return value === true || value === 'true' ? '是' : '否';
      case 'multi':
        return Array.isArray(value) ? value.join('、') : String(value);
      case 'progress': {
        var g = num(value);
        return g === null ? '' : Math.round(g) + '%';
      }
      case 'rating': {
        var r = Math.round(num(value) || 0);
        r = Math.max(0, Math.min(5, r));
        return '★★★★★'.slice(0, r) + '☆☆☆☆☆'.slice(0, 5 - r);
      }
      default:
        return String(value);
    }
  }

  /** 字段类型变更时尽量把旧值转成新类型，转不动就清空。 */
  function coerce(type, value) {
    if (value === undefined || value === null) return '';
    switch (type) {
      case 'number':
      case 'currency':
      case 'percent':
      case 'progress':
      case 'rating': {
        var n = num(value);
        return n === null ? '' : n;
      }
      case 'checkbox':
        return value === true || value === 'true' || value === '是' || value === '1';
      case 'multi':
        if (Array.isArray(value)) return value.map(String);
        return value === '' ? [] : String(value).split(/[、,，]/).filter(Boolean);
      case 'date':
        return /^\d{4}-\d{2}-\d{2}$/.test(String(value)) ? String(value) : '';
      default:
        return Array.isArray(value) ? value.join('、') : String(value);
    }
  }

  function label(text) {
    var span = document.createElement('span');
    span.className = 'fd-label';
    span.textContent = text;
    return span;
  }

  /**
   * 生成编辑控件。
   * @returns {{el: HTMLElement, get: () => any}}
   */
  function createEditor(field, initial, onChange) {
    var type = field.type || 'text';
    var value = initial;
    var el = document.createElement('div');
    el.className = 'fd-editor';

    function emit() {
      if (typeof onChange === 'function') onChange(value);
    }

    if (type === 'single') {
      var select = document.createElement('select');
      select.className = 'fd-input';
      var empty = document.createElement('option');
      empty.value = '';
      empty.textContent = '—';
      select.appendChild(empty);
      (field.options || []).forEach(function (opt) {
        var o = document.createElement('option');
        o.value = opt;
        o.textContent = opt;
        select.appendChild(o);
      });
      select.value = value == null ? '' : String(value);
      select.addEventListener('change', function () {
        value = select.value;
        emit();
      });
      el.appendChild(select);
    } else if (type === 'multi') {
      var chips = document.createElement('div');
      chips.className = 'fd-chips';
      var selected = Array.isArray(value) ? value.slice() : [];
      (field.options || []).forEach(function (opt) {
        var chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'fd-chip' + (selected.indexOf(opt) >= 0 ? ' is-on' : '');
        chip.textContent = opt;
        chip.addEventListener('click', function () {
          var i = selected.indexOf(opt);
          if (i >= 0) selected.splice(i, 1);
          else selected.push(opt);
          chip.classList.toggle('is-on', selected.indexOf(opt) >= 0);
          value = selected.slice();
          emit();
        });
        chips.appendChild(chip);
      });
      if (!(field.options || []).length) chips.appendChild(label('该字段还没有选项'));
      el.appendChild(chips);
    } else if (type === 'checkbox') {
      var boxLabel = document.createElement('label');
      boxLabel.className = 'fd-check';
      var box = document.createElement('input');
      box.type = 'checkbox';
      box.checked = value === true || value === 'true';
      var boxText = document.createElement('span');
      boxText.textContent = box.checked ? '是' : '否';
      box.addEventListener('change', function () {
        value = box.checked;
        boxText.textContent = box.checked ? '是' : '否';
        emit();
      });
      boxLabel.appendChild(box);
      boxLabel.appendChild(boxText);
      el.appendChild(boxLabel);
    } else if (type === 'rating') {
      var stars = document.createElement('div');
      stars.className = 'fd-stars';
      var current = Math.round(num(value) || 0);
      for (var i = 1; i <= 5; i++) {
        (function (score) {
          var star = document.createElement('button');
          star.type = 'button';
          star.className = 'fd-star' + (score <= current ? ' is-on' : '');
          star.textContent = '★';
          star.title = score + ' 分';
          star.addEventListener('click', function () {
            current = current === score ? 0 : score;
            value = current;
            Array.prototype.forEach.call(stars.children, function (node, idx) {
              node.classList.toggle('is-on', idx + 1 <= current);
            });
            emit();
          });
          stars.appendChild(star);
        })(i);
      }
      el.appendChild(stars);
    } else if (type === 'progress') {
      var range = document.createElement('input');
      range.type = 'range';
      range.min = '0';
      range.max = '100';
      range.step = '5';
      range.className = 'fd-range';
      range.value = String(Math.max(0, Math.min(100, num(value) || 0)));
      var out = document.createElement('span');
      out.className = 'fd-range-val';
      out.textContent = range.value + '%';
      range.addEventListener('input', function () {
        value = Number(range.value);
        out.textContent = range.value + '%';
        emit();
      });
      el.appendChild(range);
      el.appendChild(out);
    } else {
      var input = document.createElement('input');
      input.className = 'fd-input';
      input.type = type === 'date' ? 'date' : type === 'link' ? 'url' : type === 'number' ? 'number' : 'text';
      if (type === 'currency') {
        input.type = 'number';
        input.step = '0.01';
      }
      if (type === 'percent') {
        input.type = 'number';
        input.min = '0';
        input.max = '100';
      }
      if (type === 'link') input.placeholder = 'https://';
      if (type === 'member') input.placeholder = '姓名';
      if (value !== undefined && value !== null) input.value = String(value);
      input.addEventListener('input', function () {
        if (type === 'number' || type === 'currency' || type === 'percent') {
          value = input.value === '' ? '' : Number(input.value);
        } else {
          value = input.value;
        }
        emit();
      });
      el.appendChild(input);
    }

    return {
      el: el,
      get: function () {
        return value;
      },
    };
  }

  H.fields = {
    TYPES: TYPES,
    typeDef: typeDef,
    hasOptions: hasOptions,
    formatValue: formatValue,
    coerce: coerce,
    createEditor: createEditor,
  };
})(window);
