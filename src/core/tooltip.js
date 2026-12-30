/**
 * 全程序悬停提示（core）：接管所有 title 属性，改用主题化气泡
 * ---------------------------------------------------------------
 * 鼠标移入 / 键盘聚焦带 title 的元素后约 0.4 秒显示自绘气泡；原 title 在显示前移到
 * data-wb-tip 并移除，避免系统再弹一个原生小方框；隐藏时还原。
 * 动态新增/重绘的节点不用注册，事件委托在 document 上统一处理。
 * 对外：window.WBTooltip = { hide, attach }
 */
(function (root) {
  'use strict';
  var doc = root.document;
  var DELAY = 380;
  var GAP = 8;
  var tipEl = null;
  var owner = null; // 当前显示中的触发元素
  var timer = 0;
  var pending = null;

  function tipHost() {
    var dlg = doc.querySelector('dialog[open]');
    return dlg || doc.body;
  }
  function ensureTip() {
    if (!tipEl) {
      tipEl = doc.createElement('div');
      tipEl.className = 'wb-tip';
      tipEl.setAttribute('role', 'tooltip');
    }
    var host = tipHost();
    if (tipEl.parentNode !== host) host.appendChild(tipEl);
    return tipEl;
  }
  function restoreEl(el) {
    if (!el) return;
    try {
      var t = el.getAttribute('data-wb-tip');
      if (t !== null) {
        el.removeAttribute('data-wb-tip');
        if (!el.hasAttribute('title')) el.setAttribute('title', t);
      }
    } catch (_) {}
  }
  function hide() {
    if (timer) { clearTimeout(timer); timer = 0; }
    var o = owner, p = pending;
    owner = null;
    pending = null;
    if (tipEl) tipEl.classList.remove('is-in');
    restoreEl(o);
    if (p && p !== o) restoreEl(p);
  }
  function placeAndShow(el) {
    if (!el || !el.isConnected) { hide(); return; }
    var r = el.getBoundingClientRect();
    if (!r.width && !r.height) { hide(); return; }
    var tip = ensureTip();
    tip.textContent = el.getAttribute('data-wb-tip') || '';
    tip.classList.remove('is-in');
    tip.style.left = '0px';
    tip.style.top = '0px';
    var tw = tip.offsetWidth, th = tip.offsetHeight;
    var vw = root.innerWidth || doc.documentElement.clientWidth;
    var vh = root.innerHeight || doc.documentElement.clientHeight;
    var left = Math.max(GAP, Math.min(vw - tw - GAP, r.left + r.width / 2 - tw / 2));
    var top = r.top - th - GAP;
    if (top < GAP) top = Math.min(vh - th - GAP, r.bottom + GAP);
    if (top < GAP) top = GAP;
    tip.style.left = Math.round(left) + 'px';
    tip.style.top = Math.round(top) + 'px';
    owner = el;
    // 下一帧再加 is-in，让过渡生效
    if (typeof root.requestAnimationFrame === 'function') root.requestAnimationFrame(function () { if (owner === el) tip.classList.add('is-in'); });
    else tip.classList.add('is-in');
  }
  function schedule(el) {
    if (!el || owner === el) return;
    if (pending === el) return;
    hide();
    var title = el.getAttribute('title');
    if (!title || !String(title).trim()) return;
    // 立刻从 title 移走，防止系统气泡抢先弹出
    el.setAttribute('data-wb-tip', title);
    el.removeAttribute('title');
    pending = el;
    timer = setTimeout(function () {
      timer = 0;
      if (pending !== el) return;
      pending = null;
      placeAndShow(el);
    }, DELAY);
  }
  function onOver(e) {
    var t = e.target;
    if (!t || t.nodeType !== 1 || (tipEl && tipEl.contains(t))) return;
    var el = t.closest ? t.closest('[title]') : null;
    if (!el) return;
    schedule(el);
  }
  function onOut(e) {
    if (!owner && !pending) return;
    var el = (owner || pending);
    if (!el) return;
    if (e.relatedTarget && el.contains && el.contains(e.relatedTarget)) return;
    hide();
  }
  function onFocusIn(e) {
    var t = e.target;
    if (!t || t.nodeType !== 1) return;
    var el = t.closest ? t.closest('[title]') : null;
    if (el) schedule(el);
  }
  function onFocusOut(e) {
    if (!owner && !pending) return;
    if (e.relatedTarget && (owner || pending).contains && (owner || pending).contains(e.relatedTarget)) return;
    hide();
  }
  function onKey(e) {
    if (e.key === 'Escape') hide();
  }
  function attach() {
    doc.addEventListener('mouseover', onOver, true);
    doc.addEventListener('mouseout', onOut, true);
    doc.addEventListener('focusin', onFocusIn, true);
    doc.addEventListener('focusout', onFocusOut, true);
    doc.addEventListener('keydown', onKey, true);
    doc.addEventListener('scroll', hide, true);
    doc.addEventListener('wheel', hide, true);
    doc.addEventListener('mousedown', hide, true);
    root.addEventListener('blur', hide);
  }
  attach();
  root.WBTooltip = { hide: hide, attach: attach };
})(window);
