/**
 * 应用内原生控件外观接管（柔雾风格，核心层，随页面自动生效）
 * ---------------------------------------------------------------
 * 不改业务写法：原生 select / input[type=date|datetime-local|color|search] 仍留在 DOM 中
 * 承担 value、input、change 与校验；这里只接管「看起来和展开后的那一层」：
 *   - select：隐藏系统弹出列表，展开自绘菜单（Popover API，弹窗里也能盖在最上层）
 *   - date / datetime-local：隐藏系统日历图标与面板，展开自绘月历（日期时间带时分步进）
 *   - color：阶段颜色改为应用内色板
 *   - search：隐藏系统清除按钮，自绘 × 并支持点击清空
 * 复选框与滚动条纯 CSS（见 controls.css）；提示气泡见 core/tooltip.js。
 * 新增节点由 MutationObserver 自动接管，业务模块无需调用。
 * 对外：window.WBControls = { enhance, closePop, buildCalendar }
 */
(function (root) {
  'use strict';
  var doc = root.document;
  var CHECK = '<svg class="ic" width="13" height="13" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4.5 10.5l3.5 3.5 7.5-8"/></svg>';
  var PREV = '<svg width="13" height="13" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5l-5 5 5 5"/></svg>';
  var NEXT = '<svg width="13" height="13" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M8 5l5 5-5 5"/></svg>';
  var STAGE_COLORS = ['#90A8B9', '#A6B4A3', '#C6A67C', '#8FA8B9', '#C58787', '#84A791', '#917E9E', '#7F95A8', '#D6B26A', '#B9837E', '#6E9C86', '#7D8AC4', '#B98FB0', '#6FA3B3', '#9C9A8B', '#5F7183'];
  var cur = null; // 当前唯一打开的浮层 { el, anchor, onClose, onKey, matchW }

  function esc(v) {
    return String(v === undefined || v === null ? '' : v).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function todayStr() {
    var d = new Date();
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }
  function parseYmd(s) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || ''));
    if (!m) return null;
    var y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
    if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
    return { y: y, m: mo, d: d };
  }
  function fire(el, type) {
    try { el.dispatchEvent(new Event(type, { bubbles: true })); } catch (_) {}
  }

  // ---------------- 顶层浮层管理 ----------------
  function onOutside(e) {
    if (!cur) return;
    if (cur.el.contains(e.target)) return;
    if (cur.anchor && cur.anchor.contains && cur.anchor.contains(e.target)) return;
    closePop();
  }
  function onPopKey(e) {
    if (!cur) return;
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closePop(true); return; }
    if (cur.onKey) cur.onKey(e);
  }
  function onViewport() { closePop(); }
  function onScroll(e) {
    if (!cur) return;
    if (e.target === cur.el || (cur.el.contains && cur.el.contains(e.target))) return;
    closePop();
  }
  function place(st) {
    var r = st.anchor.getBoundingClientRect();
    if (st.matchW) st.el.style.minWidth = Math.round(r.width) + 'px';
    var w = st.el.offsetWidth, h = st.el.offsetHeight;
    var left = r.left, gap = 8, vw = root.innerWidth || doc.documentElement.clientWidth, vh = root.innerHeight || doc.documentElement.clientHeight;
    if (left + w > vw - 8) left = Math.max(8, vw - w - 8);
    var top = r.bottom + gap;
    if (top + h > vh - 8) {
      top = r.top - h - gap;
      if (top < 8) top = Math.max(8, vh - h - 8);
    }
    st.el.style.left = Math.round(left) + 'px';
    st.el.style.top = Math.round(top) + 'px';
  }
  function openPop(el, anchor, opts) {
    closePop();
    opts = opts || {};
    el.setAttribute('popover', 'manual');
    doc.body.appendChild(el);
    try { el.showPopover(); } catch (_) { el.style.zIndex = '4000'; }
    cur = { el: el, anchor: anchor, onClose: opts.onClose || null, onKey: opts.onKey || null, matchW: !!opts.matchWidth };
    place(cur);
    var sel = el.querySelector('.wb-pop-item.is-sel');
    if (sel && sel.scrollIntoView) { try { sel.scrollIntoView({ block: 'nearest' }); } catch (_) {} }
    doc.addEventListener('mousedown', onOutside, true);
    doc.addEventListener('keydown', onPopKey, true);
    root.addEventListener('resize', onViewport);
    doc.addEventListener('scroll', onScroll, true);
  }
  function closePop(refocus) {
    if (!cur) return;
    var st = cur;
    cur = null;
    doc.removeEventListener('mousedown', onOutside, true);
    doc.removeEventListener('keydown', onPopKey, true);
    root.removeEventListener('resize', onViewport);
    doc.removeEventListener('scroll', onScroll, true);
    try { if (typeof st.el.hidePopover === 'function') st.el.hidePopover(); } catch (_) {}
    if (st.el.parentNode) st.el.parentNode.removeChild(st.el);
    if (refocus && st.anchor && typeof st.anchor.focus === 'function') { try { st.anchor.focus(); } catch (_) {} }
    if (st.onClose) { try { st.onClose(); } catch (_) {} }
  }

  // ---------------- 下拉选择 ----------------
  function openSelect(sel) {
    if (cur && cur.anchor === sel) { closePop(true); return; }
    var opts = [];
    for (var i = 0; i < sel.options.length; i++) {
      var o = sel.options[i];
      opts.push({ label: o.textContent, disabled: !!o.disabled });
    }
    if (!opts.length) return;
    var el = doc.createElement('div');
    el.className = 'wb-pop wb-sel-pop';
    el.innerHTML = '<div class="wb-sel-list" role="listbox">' + opts.map(function (o, idx) {
      return '<button type="button" class="wb-pop-item' + (idx === sel.selectedIndex ? ' is-sel' : '') + '" role="option" aria-selected="' + (idx === sel.selectedIndex) + '" data-i="' + idx + '"' + (o.disabled ? ' disabled' : '') + '>' +
        '<span class="wb-pop-mark">' + CHECK + '</span><span class="wb-pop-label">' + esc(o.label) + '</span></button>';
    }).join('') + '</div>';
    var active = sel.selectedIndex >= 0 ? sel.selectedIndex : 0;
    var items = [];
    function paint() {
      items.forEach(function (b, idx) { b.classList.toggle('is-active', idx === active); });
      var b = items[active];
      if (b && b.scrollIntoView) { try { b.scrollIntoView({ block: 'nearest' }); } catch (_) {} }
    }
    function move(step) {
      for (var k = 0; k < items.length; k++) {
        active = (active + step + items.length) % items.length;
        if (!items[active].disabled) break;
      }
      paint();
    }
    function choose(idx) {
      if (idx < 0 || idx >= opts.length || opts[idx].disabled) return;
      if (sel.selectedIndex !== idx) { sel.selectedIndex = idx; fire(sel, 'input'); fire(sel, 'change'); }
      closePop(true);
    }
    el.addEventListener('click', function (e) {
      var b = e.target.closest ? e.target.closest('.wb-pop-item') : null;
      if (!b || b.disabled) return;
      choose(Number(b.getAttribute('data-i')));
    });
    function open() {
      sel.focus();
      openPop(el, sel, {
        matchWidth: true,
        onKey: function (e) {
          if (e.key === 'ArrowDown') { e.preventDefault(); move(1); }
          else if (e.key === 'ArrowUp') { e.preventDefault(); move(-1); }
          else if (e.key === 'Home') { e.preventDefault(); active = 0; paint(); }
          else if (e.key === 'End') { e.preventDefault(); active = items.length - 1; paint(); }
          else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); choose(active); }
          else if (e.key === 'Tab') { closePop(); }
          else if (e.key.length === 1) {
            var ch = e.key.toLowerCase();
            for (var k = 1; k <= items.length; k++) {
              var idx = (active + k) % items.length;
              if (!items[idx].disabled && opts[idx].label.trim().toLowerCase().charAt(0) === ch) { active = idx; paint(); break; }
            }
          }
        },
      });
      items = Array.prototype.slice.call(el.querySelectorAll('.wb-pop-item'));
      paint();
    }
    open();
  }
  function enhanceSelect(sel) {
    if (sel.dataset.wbCtl) return;
    sel.dataset.wbCtl = 'select';
    sel.classList.add('wb-select');
    sel.addEventListener('mousedown', function (e) {
      if (e.button !== 0 || sel.disabled) return;
      e.preventDefault();
      e.stopPropagation();
      openSelect(sel);
    });
    sel.addEventListener('keydown', function (e) {
      if (sel.disabled) return;
      if (e.key === ' ' || e.key === 'Enter' || e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        openSelect(sel);
      }
    });
  }

  // ---------------- 月历（可复用组件） ----------------
  function buildCalendar(cfg) {
    cfg = cfg || {};
    var state = { y: cfg.y, m: cfg.m, sel: cfg.sel || '', time: cfg.time || '09:00', withTime: !!cfg.withTime };
    var wrap = doc.createElement('div');
    wrap.className = 'wb-cal';
    var WKS = ['一', '二', '三', '四', '五', '六', '日'];
    function ymd(y, m, d) { return y + '-' + pad2(m) + '-' + pad2(d); }
    function shiftTime(part, dir) {
      var p = state.time.split(':');
      var hh = Number(p[0]) || 0, mm = Number(p[1]) || 0;
      if (part === 'h') hh = (hh + dir + 24) % 24;
      else mm = (mm + dir * 5 + 60) % 60;
      state.time = pad2(hh) + ':' + pad2(mm);
      if (cfg.onTime) cfg.onTime(state.time);
    }
    function render() {
      var first = new Date(state.y, state.m - 1, 1);
      var startDow = (first.getDay() + 6) % 7;
      var dim = new Date(state.y, state.m, 0).getDate();
      var prevY = state.m === 1 ? state.y - 1 : state.y, prevM = state.m === 1 ? 12 : state.m - 1;
      var nextY = state.m === 12 ? state.y + 1 : state.y, nextM = state.m === 12 ? 1 : state.m + 1;
      var prevDim = new Date(prevY, prevM, 0).getDate();
      var nextDim = new Date(nextY, nextM, 0).getDate();
      var today = todayStr();
      var cells = [];
      var total = 42;
      for (var k = 0; k < total; k++) {
        var idx = k - startDow;
        var cy, cm, cd, out = false;
        if (idx < 0) { cy = prevY; cm = prevM; cd = prevDim + idx + 1; out = true; }
        else if (idx >= dim) { cy = nextY; cm = nextM; cd = idx - dim + 1; out = true; }
        else { cy = state.y; cm = state.m; cd = idx + 1; }
        var ds = ymd(cy, cm, cd);
        var cls = 'wb-cal-day' + (out ? ' is-out' : '') + (ds === today ? ' is-today' : '') + (ds === state.sel ? ' is-sel' : '');
        cells.push('<button type="button" class="' + cls + '" data-ymd="' + ds + '" data-out="' + (out ? '1' : '0') + '">' + cd + '</button>');
      }
      var tp = state.time.split(':');
      var timeHtml = state.withTime
        ? '<div class="wb-cal-time"><span class="wb-cal-tl">时间</span>' +
          '<button type="button" class="wb-cal-step" data-t="h" data-d="-1" aria-label="小时减">−</button><span class="wb-cal-tv">' + pad2(Number(tp[0]) || 0) + '</span><button type="button" class="wb-cal-step" data-t="h" data-d="1" aria-label="小时加">+</button>' +
          '<span>:</span>' +
          '<button type="button" class="wb-cal-step" data-t="m" data-d="-1" aria-label="分钟减">−</button><span class="wb-cal-tv">' + pad2(Number(tp[1]) || 0) + '</span><button type="button" class="wb-cal-step" data-t="m" data-d="1" aria-label="分钟加">+</button></div>'
        : '';
      var footHtml = state.withTime
        ? '<div class="wb-cal-foot"><span>' + esc(state.sel || '请选择日期') + ' ' + esc(state.time) + '</span><span class="wb-cal-actions"><button type="button" class="wb-cal-link" data-today="1">回到今天</button><button type="button" class="wb-cal-ok" data-ok="1">确定</button></span></div>'
        : '<div class="wb-cal-foot"><span>键盘输入 YYYY-MM-DD 照常生效</span><span class="wb-cal-actions"><button type="button" class="wb-cal-link" data-today="1">回到今天</button></span></div>';
      wrap.innerHTML =
        '<div class="wb-cal-head"><span class="wb-cal-title">' + state.y + '年' + state.m + '月</span><span class="wb-cal-nav"><button type="button" class="wb-cal-navbtn" data-nav="-1" aria-label="上个月">' + PREV + '</button><button type="button" class="wb-cal-navbtn" data-nav="1" aria-label="下个月">' + NEXT + '</button></span></div>' +
        '<div class="wb-cal-grid">' + WKS.map(function (w) { return '<div class="wb-cal-wk">' + w + '</div>'; }).join('') + cells.join('') + '</div>' + timeHtml + footHtml;
    }
    wrap.addEventListener('click', function (e) {
      var t = e.target;
      var nav = t.closest ? t.closest('[data-nav]') : null;
      if (nav) {
        state.m += Number(nav.getAttribute('data-nav'));
        if (state.m < 1) { state.m = 12; state.y--; } else if (state.m > 12) { state.m = 1; state.y++; }
        render();
        return;
      }
      var step = t.closest ? t.closest('.wb-cal-step') : null;
      if (step) { shiftTime(step.getAttribute('data-t'), Number(step.getAttribute('data-d'))); render(); return; }
      var todayBtn = t.closest ? t.closest('[data-today]') : null;
      if (todayBtn) {
        var td = parseYmd(todayStr());
        state.y = td.y; state.m = td.m; state.sel = todayStr();
        render();
        if (cfg.onPick) cfg.onPick(state.sel, state.time);
        return;
      }
      if (t.closest && t.closest('[data-ok]')) { if (cfg.onConfirm) cfg.onConfirm(); return; }
      var day = t.closest ? t.closest('.wb-cal-day') : null;
      if (!day) return;
      var ds = day.getAttribute('data-ymd');
      var p = parseYmd(ds);
      state.sel = ds;
      if (day.getAttribute('data-out') === '1' && p) { state.y = p.y; state.m = p.m; }
      if (state.withTime) render();
      if (cfg.onPick) cfg.onPick(ds, state.time);
    });
    render();
    return {
      el: wrap,
      getDate: function () { return state.sel; },
      getTime: function () { return state.time; },
      goMonth: function (y, m) { state.y = y; state.m = m; render(); },
      refresh: render,
    };
  }

  // ---------------- 日期 / 日期时间 ----------------
  function splitLocal(raw) {
    var s = String(raw || '');
    var m = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}):(\d{2})/.exec(s);
    if (m) return { date: m[1], time: m[2] + ':' + m[3] };
    return { date: parseYmd(s) ? s : '', time: '' };
  }
  function openPicker(inp, withTime) {
    if (cur && cur.anchor === inp) { closePop(true); return; }
    var raw = inp.value || '';
    var datePart, timePart;
    if (withTime) { var sp = splitLocal(raw); datePart = sp.date; timePart = sp.time || '09:00'; }
    else { datePart = parseYmd(raw) ? raw : ''; timePart = '09:00'; }
    var base = parseYmd(datePart) || parseYmd(todayStr());
    var pop = doc.createElement('div');
    pop.className = 'wb-pop wb-cal-pop';
    var cal = null;
    function commit(ymd, hhmm) {
      inp.value = withTime ? ymd + 'T' + hhmm : ymd;
      fire(inp, 'input');
      fire(inp, 'change');
    }
    cal = buildCalendar({
      y: base.y, m: base.m, sel: datePart, withTime: withTime, time: timePart,
      onPick: function (ymd) {
        if (withTime) commit(ymd, cal.getTime());
        else { commit(ymd, ''); closePop(true); }
      },
      onTime: function (hhmm) { commit(cal.getDate() || todayStr(), hhmm); },
      onConfirm: function () {
        var ymd = cal.getDate() || todayStr();
        commit(ymd, cal.getTime());
        closePop(true);
      },
    });
    pop.appendChild(cal.el);
    inp.focus();
    openPop(pop, inp, {});
  }
  function enhancePicker(inp, withTime) {
    if (inp.dataset.wbCtl) return;
    inp.dataset.wbCtl = withTime ? 'datetime' : 'date';
    inp.classList.add('wb-date');
    inp.addEventListener('mousedown', function (e) {
      if (e.button !== 0 || inp.disabled || inp.readOnly) return;
      openPicker(inp, withTime);
    });
    inp.addEventListener('keydown', function (e) {
      if (e.key === 'ArrowDown' && (e.altKey || e.ctrlKey)) { e.preventDefault(); openPicker(inp, withTime); }
    });
  }

  // ---------------- 颜色（阶段色板） ----------------
  function openPalette(inp) {
    if (cur && cur.anchor === inp) { closePop(true); return; }
    var curVal = String(inp.value || '').toLowerCase();
    var el = doc.createElement('div');
    el.className = 'wb-pop wb-pal-pop';
    var sw = STAGE_COLORS.map(function (c) {
      var lc = c.toLowerCase();
      return '<button type="button" class="wb-pal-sw' + (lc === curVal ? ' is-sel' : '') + '" data-c="' + lc + '" style="background:' + c + '" aria-label="' + c + '"></button>';
    }).join('');
    el.innerHTML = '<div class="wb-pal-grid">' + sw + '</div>' +
      '<div class="wb-pal-row"><span class="wb-pal-chip" style="background:' + (curVal || STAGE_COLORS[0]) + '"></span><span class="wb-pal-hex">' + esc(curVal || STAGE_COLORS[0]) + '</span></div>';
    el.addEventListener('click', function (e) {
      var b = e.target.closest ? e.target.closest('.wb-pal-sw') : null;
      if (!b) return;
      inp.value = b.getAttribute('data-c');
      fire(inp, 'input');
      fire(inp, 'change');
      closePop(true);
    });
    inp.focus();
    openPop(el, inp, {});
  }
  function enhanceColor(inp) {
    if (inp.dataset.wbCtl) return;
    inp.dataset.wbCtl = 'color';
    inp.classList.add('wb-color');
    inp.addEventListener('mousedown', function (e) {
      if (e.button !== 0 || inp.disabled) return;
      e.preventDefault();
      e.stopPropagation();
      openPalette(inp);
    });
    inp.addEventListener('click', function (e) { e.preventDefault(); e.stopPropagation(); });
    inp.addEventListener('keydown', function (e) {
      if (e.key === ' ' || e.key === 'Enter' || e.key === 'ArrowDown') { e.preventDefault(); openPalette(inp); }
    });
  }

  // ---------------- 搜索框：自绘清除 ----------------
  function enhanceSearch(inp) {
    if (inp.dataset.wbCtl) return;
    inp.dataset.wbCtl = 'search';
    inp.classList.add('wb-search');
    function sync() { inp.classList.toggle('wb-has-val', !!inp.value); }
    inp.addEventListener('input', sync);
    inp.addEventListener('focus', sync);
    inp.addEventListener('keyup', sync);
    inp.addEventListener('mousedown', function (e) {
      if (e.button !== 0 || !inp.value) return;
      var r = inp.getBoundingClientRect();
      if (e.clientX >= r.right - 26) {
        e.preventDefault();
        inp.value = '';
        sync();
        fire(inp, 'input');
        inp.focus();
      }
    });
    sync();
  }

  // ---------------- 自动接管 ----------------
  function enhanceOne(el) {
    if (!el || el.nodeType !== 1) return;
    var tag = el.tagName;
    if (tag === 'SELECT') enhanceSelect(el);
    else if (tag === 'INPUT') {
      var t = (el.getAttribute('type') || '').toLowerCase();
      if (t === 'date') enhancePicker(el, false);
      else if (t === 'datetime-local') enhancePicker(el, true);
      else if (t === 'color') enhanceColor(el);
      else if (t === 'search') enhanceSearch(el);
    }
  }
  function enhance(scope) {
    var base = scope && scope.querySelectorAll ? scope : doc;
    if (base.nodeType === 1) enhanceOne(base);
    var list = base.querySelectorAll ? base.querySelectorAll('select, input[type="date"], input[type="datetime-local"], input[type="color"], input[type="search"]') : [];
    for (var i = 0; i < list.length; i++) enhanceOne(list[i]);
  }
  function init() {
    enhance(doc);
    if (typeof MutationObserver !== 'function') return;
    var obs = new MutationObserver(function (muts) {
      for (var i = 0; i < muts.length; i++) {
        var added = muts[i].addedNodes;
        for (var j = 0; j < added.length; j++) {
          var n = added[j];
          if (n.nodeType === 1) enhance(n);
        }
      }
    });
    if (doc.body) obs.observe(doc.body, { childList: true, subtree: true });
  }
  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', init);
  else init();

  root.WBControls = { enhance: enhance, closePop: closePop, buildCalendar: buildCalendar };
})(window);
