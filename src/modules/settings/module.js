/**
 * 设置模块（settings）
 * ---------------------------------------------------------------
 * 全局外观：工作台名称 + 左侧导航栏配色（背景 / 文字两项，RGB 输入）。
 *   - 只改导航栏这一块，页面背景、面板、正文等其它区域不开放调整
 *   - 输入即预览（只改 CSS 变量，不落盘），点「保存」才写数据
 *   - 「放弃修改」按已落盘的数据回滚
 *   - 正文色与背景的对比度低于 4.5 时给提示，但不阻止保存（用户自己的选择）
 *
 * 边界：
 *   - 写数据只走 ctx.storage.update()
 *   - 配色生效在 settings/theme.js（它订阅 store 事件，开机即生效，与本模块是否打开无关）
 *   - 本模块不碰文件、不碰项目数据
 */
(function () {
  'use strict';

  var WB = window.Workbench;
  var S = window.WBSettingsModel;
  var T = window.WBTheme;

  var ctx = null;
  var root = null;
  var dom = {};
  var rows = {};

  function el(tag, cls, text) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  // ---------------- 数据 ----------------

  function saved() {
    var data = ctx.storage.get();
    return T.readFrom(data);
  }

  function draftAppearance() {
    var out = {};
    Object.keys(rows).forEach(function (key) {
      out[key] = rows[key].get();
    });
    return out;
  }

  /** 保存外观：两项颜色 + 名称，写进 settings.appearance / settings.appName */
  function save(next) {
    ctx.storage
      .update(function (draft) {
        if (!draft.settings) draft.settings = {};
        draft.settings.appearance = next.appearance;
        draft.settings.appName = next.name;
      }, { source: 'settings:appearance' })
      .then(function (res) {
        if (res && res.ok) {
          setStatus('已保存');
          return;
        }
        setStatus('');
        window.alert('保存失败：' + ((res && res.error) || '未知错误'));
        rollback();
      });
  }

  function rollback() {
    var cur = saved();
    applyToForm(cur);
    renderPreview(cur.appearance);
    setStatus('');
  }

  function setStatus(text) {
    if (dom.status) dom.status.textContent = text;
  }

  // ---------------- 颜色行 ----------------

  function colorRow(key, label, value) {
    var row = el('div', 'set-color');
    var head = el('div', 'set-color-head');
    head.appendChild(el('span', 'set-color-label', label));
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

    set(value);
    row.addEventListener('input', function () {
      var hex = get();
      swatch.style.background = hex;
      preview();
    });

    rows[key] = { el: row, get: get, set: set, swatch: swatch };
    return row;
  }

  // ---------------- 预览与提示 ----------------

  /** 输入即预览：只改 CSS 变量，名称跟着输入框走 */
  function preview() {
    var appearance = draftAppearance();
    var name = dom.name ? dom.name.value : undefined;
    T.apply(appearance, name);
    renderPreview(appearance);
  }

  function renderPreview(appearance) {
    var problems = [];
    var ratio = S.contrastRatio(appearance.sidebarFg, appearance.sidebarBg);
    if (!S.isReadable(appearance.sidebarFg, appearance.sidebarBg)) {
      problems.push('导航栏文字与背景的对比度只有 ' + ratio.toFixed(1) + '，建议 ≥4.5，字会看不清');
    }
    dom.warn.hidden = problems.length === 0;
    dom.warn.textContent = problems.join('；');
    if (dom.nameHint) {
      dom.nameHint.textContent = S.nameTooLong(dom.name.value) ? '超过 20 字，保存时会截断' : '最多 20 字';
      dom.nameHint.classList.toggle('is-warn', S.nameTooLong(dom.name.value));
    }
  }

  // ---------------- 骨架 ----------------

  function build() {
    root.innerHTML = '';
    root.classList.add('mod-settings');

    var page = el('div', 'set-page');
    page.appendChild(el('h2', 'set-title', '外观与名称'));
    page.appendChild(
      el('p', 'set-sub', '只调整左侧导航栏的配色（背景、文字），右侧工作区的背景、卡片与正文不受影响。悬停与选中状态会自动跟着算。改完点「保存」才会记住。')
    );

    // 名称
    var nameSec = el('section', 'set-sec');
    nameSec.appendChild(el('h3', 'set-sec-title', '工作台名称'));
    var nameRow = el('div', 'set-row');
    var nameInput = el('input', 'set-input');
    nameInput.type = 'text';
    nameInput.spellcheck = false;
    nameInput.maxLength = 24;
    nameInput.placeholder = S.DEFAULT_NAME;
    nameRow.appendChild(nameInput);
    dom.nameHint = el('span', 'set-hint', '最多 20 字');
    nameRow.appendChild(dom.nameHint);
    nameSec.appendChild(nameRow);
    nameSec.appendChild(el('p', 'set-hint', '显示在左上角与窗口标题上。'));
    page.appendChild(nameSec);

    // 配色
    var colorSec = el('section', 'set-sec');
    colorSec.appendChild(el('h3', 'set-sec-title', '左侧导航栏配色'));
    colorSec.appendChild(colorRow('sidebarBg', '导航栏背景', S.DEFAULT_APPEARANCE.sidebarBg));
    colorSec.appendChild(colorRow('sidebarFg', '导航栏文字', S.DEFAULT_APPEARANCE.sidebarFg));
    page.appendChild(colorSec);

    dom.warn = el('div', 'set-warn');
    dom.warn.hidden = true;
    page.appendChild(dom.warn);

    var foot = el('div', 'set-foot');
    dom.status = el('span', 'set-status', '');
    foot.appendChild(dom.status);

    var resetBtn = el('button', 'btn', '恢复默认');
    resetBtn.type = 'button';
    var discardBtn = el('button', 'btn', '放弃修改');
    discardBtn.type = 'button';
    var saveBtn = el('button', 'btn btn-primary', '保存');
    saveBtn.type = 'button';
    foot.appendChild(resetBtn);
    foot.appendChild(discardBtn);
    foot.appendChild(saveBtn);
    page.appendChild(foot);

    root.appendChild(page);
    dom = Object.assign(dom, { name: nameInput, page: page });

    nameInput.addEventListener(
      'input',
      ctx.safe(function () {
        preview();
      }, 'settings:name')
    );

    resetBtn.addEventListener(
      'click',
      ctx.safe(function () {
        applyToForm({ appearance: S.DEFAULT_APPEARANCE, name: S.DEFAULT_NAME });
        preview();
        setStatus('已恢复到默认外观，点「保存」生效');
      }, 'settings:reset')
    );

    discardBtn.addEventListener(
      'click',
      ctx.safe(function () {
        rollback();
      }, 'settings:discard')
    );

    saveBtn.addEventListener(
      'click',
      ctx.safe(function () {
        save({ appearance: draftAppearance(), name: S.normalizeName(nameInput.value) });
      }, 'settings:save')
    );
  }

  function applyToForm(next) {
    var a = S.normalizeAppearance(next.appearance);
    Object.keys(rows).forEach(function (key) {
      rows[key].set(a[key]);
    });
    if (dom.name) dom.name.value = next.name === undefined ? S.DEFAULT_NAME : next.name;
  }

  WB.register({
    id: 'settings',
    title: '设置',
    order: 30,

    mount: function (moduleCtx) {
      ctx = moduleCtx;
      root = ctx.container;
      build();
      var cur = saved();
      applyToForm(cur);
      renderPreview(cur.appearance);
      ctx.log('设置已挂载');
    },

    unmount: function () {
      // 离开页面时把未保存的预览撤掉，回到已落盘的样子
      if (T && T.restore) T.restore();
      if (root) {
        root.classList.remove('mod-settings');
        root.innerHTML = '';
      }
      rows = {};
      dom = {};
    },
  });
})();
