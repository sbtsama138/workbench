/**
 * 日历 · 参会人截图识别界面（渲染层：框选 → 识别 → 勾选确认）
 * ---------------------------------------------------------------
 * 流程：wbCalendar.ocrCapture()（主进程隐藏工作台、截当前屏幕）→ 本弹窗显示整屏截图并拖拽框选成员列表 →
 *       wbCalendar.ocrRecognize({token, rect}) 裁剪放大后本地 OCR → WBCalendarAttendeeParse 清洗 →
 *       勾选/改写后回传姓名数组。只回传确认后的姓名，写入由会议弹窗合并进「参会人」。
 * 对外：window.WBCalendarAttendeeOcr = { pick(opts) }；pick 返回 Promise<{names} | {error} | null>。
 */
(function (root) {
  'use strict';
  var el = root.WBOverlay.el;
  var O = root.WBOverlay;
  var P = root.WBCalendarAttendeeParse;

  function api() { return root.wbCalendar || null; }
  function errText(res, fallback) { return (res && res.error) || fallback || '识别失败'; }

  /**
   * @param {{existingText?:string, history?:string[]}} [opts]
   * @returns {Promise<{names:string[]}|{error:string}|null>}
   */
  function pick(opts) {
    var o = opts || {};
    var existing = P ? P.splitNames(o.existingText || '') : [];
    var history = Array.isArray(o.history) ? o.history : [];
    var a = api();
    if (!a || typeof a.ocrCapture !== 'function' || typeof a.ocrRecognize !== 'function') {
      return Promise.resolve({ error: '当前环境不支持截图识别' });
    }
    return Promise.resolve(a.ocrCapture()).then(function (cap) {
      if (!cap || !cap.ok) return { error: errText(cap, '截屏失败') };
      return cropFlow(cap, existing, history);
    }, function (e) {
      return { error: '截屏失败：' + ((e && e.message) || '未知错误') };
    });
  }

  /** 第一步：展示整屏截图并拖拽框选成员列表 */
  function cropFlow(cap, existing, history) {
    return new Promise(function (resolve) {
      var settled = false;
      var curCap = cap;
      var sel = null;
      var dragStart = null;
      var busy = false;

      var wrap = el('div', 'att-ocr');
      wrap.appendChild(el('p', 'att-ocr-hint', '在截图上拖拽框选会议成员列表区域：只框「会议中 / 全部」列表，避开「未入会 / 建议参会」。框完点「识别选中区域」。'));
      var canvas = el('div', 'att-ocr-canvas');
      var img = el('img', 'att-ocr-shot');
      img.draggable = false;
      img.alt = '';
      img.src = cap.dataUrl;
      var box = el('div', 'att-ocr-sel');
      box.hidden = true;
      canvas.appendChild(img);
      canvas.appendChild(box);
      var status = el('div', 'att-ocr-status');
      wrap.appendChild(canvas);
      wrap.appendChild(status);

      var dlg = null;
      var btnRecap = null;
      var btnGo = null;
      function finish(val) {
        if (settled) return;
        settled = true;
        try { if (dlg) dlg.close(); } catch (_) {}
        resolve(val);
      }
      function setStatus(text, isErr) {
        status.textContent = text || '';
        status.classList.toggle('is-err', !!isErr);
      }
      function renderBox() {
        if (!sel) { box.hidden = true; return; }
        box.hidden = false;
        box.style.left = sel.x + 'px';
        box.style.top = sel.y + 'px';
        box.style.width = sel.w + 'px';
        box.style.height = sel.h + 'px';
      }
      function pointIn(e) {
        var r = img.getBoundingClientRect();
        if (!r.width || !r.height) return null;
        return { x: e.clientX - r.left, y: e.clientY - r.top, w: r.width, h: r.height };
      }
      canvas.addEventListener('pointerdown', function (e) {
        if (busy || (e.button !== undefined && e.button !== 0)) return;
        var p = pointIn(e);
        if (!p) return;
        dragStart = { x: Math.max(0, Math.min(p.w, p.x)), y: Math.max(0, Math.min(p.h, p.y)), w: p.w, h: p.h };
        sel = null;
        renderBox();
        setStatus('');
        if (btnGo) btnGo.disabled = true;
        try { canvas.setPointerCapture(e.pointerId); } catch (_) {}
        e.preventDefault();
      });
      canvas.addEventListener('pointermove', function (e) {
        if (busy || !dragStart) return;
        var p = pointIn(e);
        if (!p) return;
        var cx = Math.max(0, Math.min(dragStart.w, p.x));
        var cy = Math.max(0, Math.min(dragStart.h, p.y));
        sel = { x: Math.min(dragStart.x, cx), y: Math.min(dragStart.y, cy), w: Math.abs(cx - dragStart.x), h: Math.abs(cy - dragStart.y) };
        renderBox();
      });
      function endDrag() {
        if (!dragStart) return;
        dragStart = null;
        if (!sel || sel.w < 6 || sel.h < 6) {
          sel = null;
          renderBox();
          if (btnGo) btnGo.disabled = true;
          return;
        }
        if (btnGo) btnGo.disabled = false;
        setStatus('已框选 ' + Math.round(sel.w) + ' × ' + Math.round(sel.h) + ' 像素，点「识别选中区域」开始识别。');
      }
      canvas.addEventListener('pointerup', endDrag);
      canvas.addEventListener('pointercancel', endDrag);

      function doCaptureAgain() {
        if (busy) return;
        busy = true;
        btnRecap.disabled = true;
        btnGo.disabled = true;
        setStatus('正在截图…（工作台会短暂隐藏，屏幕显示会议窗口）');
        Promise.resolve(api().ocrCapture()).then(function (res) {
          busy = false;
          if (settled) return;
          btnRecap.disabled = false;
          if (!res || !res.ok) { setStatus(errText(res, '截屏失败'), true); return; }
          curCap = res;
          sel = null;
          renderBox();
          img.src = res.dataUrl;
          setStatus('已重新截图，请重新框选成员列表。');
        }, function (e) {
          busy = false;
          if (settled) return;
          btnRecap.disabled = false;
          setStatus('截屏失败：' + ((e && e.message) || '未知错误'), true);
        });
      }
      function doRecognize() {
        if (busy || !sel) return;
        var nw = img.naturalWidth || curCap.width || 1;
        var nh = img.naturalHeight || curCap.height || 1;
        var rect = img.getBoundingClientRect();
        var sx = rect.width ? nw / rect.width : 1;
        var sy = rect.height ? nh / rect.height : 1;
        var payload = {
          token: curCap.token,
          rect: {
            x: Math.round(sel.x * sx),
            y: Math.round(sel.y * sy),
            width: Math.max(1, Math.round(sel.w * sx)),
            height: Math.max(1, Math.round(sel.h * sy)),
          },
        };
        busy = true;
        btnRecap.disabled = true;
        btnGo.disabled = true;
        setStatus('正在识别文字…');
        Promise.resolve(api().ocrRecognize(payload)).then(function (res) {
          busy = false;
          if (settled) return;
          if (!res || !res.ok) {
            btnRecap.disabled = false;
            btnGo.disabled = false;
            setStatus(errText(res, '识别失败'), true);
            return;
          }
          settled = true;
          try { dlg.close(); } catch (_) {}
          var parsed = P.extract(res.lines || [], { existing: existing, history: history });
          resultFlow(parsed).then(function (r) { resolve(r); });
        }, function (e) {
          busy = false;
          if (settled) return;
          btnRecap.disabled = false;
          btnGo.disabled = false;
          setStatus('识别失败：' + ((e && e.message) || '未知错误'), true);
        });
      }

      dlg = O.ui.openDialog({
        title: '截图识别参会人',
        width: 880,
        body: wrap,
        onClose: function () { finish(null); },
        footer: [
          { label: '取消', onClick: function () { finish(null); } },
          { label: '重新截图', onClick: doCaptureAgain },
          { label: '识别选中区域', primary: true, onClick: doRecognize },
        ],
      });
      var btns = dlg.footer.querySelectorAll('button');
      btnRecap = btns[1];
      btnGo = btns[2];
      btnGo.disabled = true;
      setStatus('等待框选…');
    });
  }

  /** 第二步：勾选 / 改写识别出的姓名后确认 */
  function resultFlow(parsed) {
    return new Promise(function (resolve) {
      var settled = false;
      var candidates = parsed.candidates || [];
      var skipped = parsed.skipped || [];
      var rows = [];
      var dlg = null;
      var btnOk = null;

      var wrap = el('div', 'att-ocr-res');
      if (parsed.warning) wrap.appendChild(el('div', 'att-ocr-warn', parsed.warning));
      wrap.appendChild(el('p', 'att-ocr-hint', candidates.length
        ? '识别到 ' + candidates.length + ' 条候选；OCR 可能认错字，请逐条核对（可直接在框里改名），确认后才写入「参会人」。'
        : '没有识别出可用姓名。可取消后重新框选，或直接在「参会人」输入框手动填写。'));
      if (candidates.length) {
        var list = el('div', 'att-ocr-list');
        candidates.forEach(function (c) {
          var eff = c.suggested || c.name;
          var row = el('div', 'att-ocr-item' + (c.duplicate ? ' is-dup' : ''));
          var cb = el('input', 'att-ocr-cb');
          cb.type = 'checkbox';
          cb.checked = !c.duplicate;
          var inp = el('input', 'lc-input att-ocr-name');
          inp.type = 'text';
          inp.maxLength = 40;
          inp.value = eff;
          inp.spellcheck = false;
          var tagText = c.duplicate ? '已在名单' : c.suggested ? '历史匹配' : '待添加';
          var tag = el('span', 'att-ocr-tag', tagText);
          row.appendChild(cb);
          row.appendChild(inp);
          row.appendChild(tag);
          if (c.suggested) {
            tag.title = '按历史参会人匹配（' + c.suggestReason + '）：' + c.suggested + '；识别原文：' + c.name;
            var revert = el('button', 'att-ocr-revert', '原文');
            revert.type = 'button';
            revert.title = '在识别原文与历史建议名之间切换';
            revert.addEventListener('click', function () {
              inp.value = String(inp.value || '').trim() === c.suggested ? c.name : c.suggested;
              sync();
            });
            row.appendChild(revert);
          } else if (c.name !== c.raw) {
            inp.title = '识别原文：' + c.name;
          }
          list.appendChild(row);
          rows.push({ cb: cb, input: inp, tag: tag, suggest: c.suggested || '', rawName: c.name, dup: !!c.duplicate, revert: c.suggested ? revert : null });
          cb.addEventListener('change', function () {
            row.classList.toggle('is-off', !cb.checked);
            sync();
          });
          inp.addEventListener('input', function () { sync(); });
        });
        wrap.appendChild(list);
      }
      if (skipped.length) {
        var det = el('details', 'att-ocr-skipped');
        det.appendChild(el('summary', null, '未纳入的行（' + skipped.length + '）'));
        var lines = el('div', 'att-ocr-skipped-list');
        skipped.forEach(function (s) {
          lines.appendChild(el('div', 'att-ocr-skipped-line', '· ' + String(s.raw || '').trim() + '（' + s.reason + '）'));
        });
        det.appendChild(lines);
        wrap.appendChild(det);
      }

      function chosen() {
        var out = [];
        rows.forEach(function (r) {
          if (!r.cb.checked) return;
          var v = String(r.input.value || '').trim();
          if (v) out.push(v);
        });
        return out;
      }
      function sync() {
        if (!btnOk) return;
        rows.forEach(function (r) {
          if (!r.suggest) return;
          var atSuggested = String(r.input.value || '').trim() === r.suggest;
          if (!r.dup) r.tag.textContent = atSuggested ? '历史匹配' : '待添加';
          if (r.revert) r.revert.textContent = atSuggested ? '原文' : '建议';
        });
        var n = chosen().length;
        btnOk.textContent = '确认添加（' + n + '）';
        btnOk.disabled = n === 0;
      }
      function finish(val) {
        if (settled) return;
        settled = true;
        try { if (dlg) dlg.close(); } catch (_) {}
        resolve(val);
      }

      var footer = [];
      if (candidates.length) {
        footer.push({ label: '全选', onClick: function () {
          rows.forEach(function (r) { r.cb.checked = true; r.cb.dispatchEvent(new Event('change', { bubbles: true })); });
        } });
        footer.push({ label: '全不选', onClick: function () {
          rows.forEach(function (r) { r.cb.checked = false; r.cb.dispatchEvent(new Event('change', { bubbles: true })); });
        } });
      }
      footer.push({ label: '取消', onClick: function () { finish(null); } });
      footer.push({ label: '确认添加', primary: true, onClick: function () {
        var names = chosen();
        if (names.length) finish({ names: names });
      } });

      dlg = O.ui.openDialog({
        title: '确认参会人',
        width: 520,
        body: wrap,
        onClose: function () { finish(null); },
        footer: footer,
      });
      var btns = dlg.footer.querySelectorAll('button');
      btnOk = btns[btns.length - 1];
      sync();
    });
  }

  root.WBCalendarAttendeeOcr = { pick: pick };
})(window);
