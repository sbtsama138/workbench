/**
 * 日历 · 会议新增 / 编辑弹窗（只收集表单并回调，不直接读写 storage）
 * ---------------------------------------------------------------
 * 字段：标题（必填 ≤60）/ 类型（视频会议 / 线下会议）/ 开始、结束时间（本地 YYYY-MM-DD HH:mm）/
 *       地点或会议链接 / 参会人（可点「截图识别」从会议成员面板截图识别后勾选追加；识别结果按历史参会人给出建议名）/ 关联项目 / 会议纪要（长文本 ≤20000）。
 * 编辑时：展示纪要状态；底部提供 删除 / 导出 Markdown / 复制纪要 / 取消 / 保存。
 * 对外：window.WBCalendarMeetingDialog = { open(opts) }
 */
(function (root) {
  'use strict';
  var el = root.WBOverlay.el;
  var O = root.WBOverlay;
  var M = root.WBCalendarModel;

  function field(labelText, control) {
    var row = el('div', 'lc-field');
    row.appendChild(el('span', 'lc-field-label', labelText));
    row.appendChild(control);
    return row;
  }
  function textInput(value, maxLen, placeholder) {
    var node = el('input', 'lc-input');
    node.type = 'text';
    node.maxLength = maxLen;
    node.value = value || '';
    node.placeholder = placeholder || '';
    node.spellcheck = false;
    node.style.userSelect = 'text';
    return node;
  }
  function toLocalInput(value) {
    var s = String(value || '');
    return M.isValidDateTime(s) ? s.replace(' ', 'T') : '';
  }
  function fromLocalInput(value) {
    var s = String(value || '').trim();
    if (s.length === 16 && s.charAt(10) === 'T') s = s.slice(0, 10) + ' ' + s.slice(11);
    return s;
  }
  function addMinutes(dt, mins) {
    var m = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})$/.exec(dt || '');
    if (!m) return dt;
    var d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]) + mins);
    return M.localDateTime(d);
  }

  function open(opts) {
    var o = opts || {};
    var old = o.meeting || null;
    var isEdit = !!old;
    var start = old ? old.start : (o.defaultStart || ((o.defaultDate || M.localDate(new Date())) + ' 09:00'));
    var end = old ? old.end : addMinutes(start, 60);

    var titleInput = textInput(old ? old.title : '', 60, '例如：项目周会 / 客户评审');
    var typeSel = el('select', 'lc-select');
    [['offline', '线下会议'], ['video', '视频会议']].forEach(function (pair) {
      var op = el('option', null, pair[1]);
      op.value = pair[0];
      typeSel.appendChild(op);
    });
    typeSel.value = old ? (old.type === 'video' ? 'video' : 'offline') : (o.defaultType === 'video' ? 'video' : 'offline');
    var startInput = el('input', 'lc-input');
    startInput.type = 'datetime-local';
    startInput.step = '60';
    startInput.value = toLocalInput(start);
    var endInput = el('input', 'lc-input');
    endInput.type = 'datetime-local';
    endInput.step = '60';
    endInput.value = toLocalInput(end);
    var placeInput = textInput(old ? old.place : (o.defaultPlace || ''), 200, '会议室 / 地点，或视频会议链接');
    var attendeeHistory = Array.isArray(o.attendeeHistory) ? o.attendeeHistory : [];
    var attInput = textInput(old ? old.attendees : '', 200, '例如：张三、李四');
    var ocrBtn = el('button', 'btn btn-sm att-ocr-btn', '截图识别');
    ocrBtn.type = 'button';
    ocrBtn.title = '隐藏工作台后截屏，框选会议成员列表，本地识别姓名后勾选追加';
    var attRow = el('div', 'att-row');
    attRow.appendChild(attInput);
    attRow.appendChild(ocrBtn);
    var projSel = el('select', 'lc-select');
    var noneOpt = el('option', null, '不关联项目');
    noneOpt.value = '';
    projSel.appendChild(noneOpt);
    (o.projects || []).forEach(function (p) {
      var op = el('option', null, p.name || '未命名项目');
      op.value = p.id;
      projSel.appendChild(op);
    });
    projSel.value = old && old.projectId ? old.projectId : '';
    if (projSel.value !== (old && old.projectId ? old.projectId : '')) projSel.value = '';
    var notesInput = el('textarea', 'lc-textarea cal-notes');
    notesInput.maxLength = M.MAX_NOTES;
    notesInput.rows = 8;
    notesInput.spellcheck = false;
    notesInput.placeholder = '记录会议结论、待办与下一步；留空保存后会议会标为「待写纪要」。';
    notesInput.value = old ? old.notes || '' : '';

    var err = el('div', 'lc-form-err');
    err.hidden = true;
    var body = el('div', 'lc-form cal-form');
    body.appendChild(field('会议标题', titleInput));
    body.appendChild(field('会议类型', typeSel));
    body.appendChild(field('开始时间', startInput));
    body.appendChild(field('结束时间', endInput));
    body.appendChild(field('地点 / 链接', placeInput));
    body.appendChild(field('参会人', attRow));
    body.appendChild(field('关联项目', projSel));
    body.appendChild(field('会议纪要', notesInput));
    body.appendChild(err);
    body.appendChild(el('p', 'lc-form-hint', '会议会自动出现在日历与台账列表；纪要正文可被搜索。保存后可在编辑弹窗导出 Markdown 或复制纪要。'));

    function showErr(text) {
      err.textContent = text || '';
      err.hidden = !text;
    }
    function collect() {
      var title = titleInput.value.trim();
      if (!title) return { error: '请填写会议标题', focus: titleInput };
      var st = fromLocalInput(startInput.value);
      var en = fromLocalInput(endInput.value);
      if (!M.isValidDateTime(st)) return { error: '开始时间须为有效的日期与时间', focus: startInput };
      if (!M.isValidDateTime(en)) return { error: '结束时间须为有效的日期与时间', focus: endInput };
      if (en < st) return { error: '结束时间不能早于开始时间', focus: endInput };
      var notes = notesInput.value;
      var trimmed = notes.trim();
      var notesAt = old ? old.notesAt || '' : '';
      if (!trimmed) notesAt = '';
      else if (!notesAt || !old || (old.notes || '') !== notes) notesAt = root.WBLifecycleRecord ? root.WBLifecycleRecord.nowIso() : new Date().toISOString();
      return {
        value: {
          id: old ? old.id : '',
          title: title.slice(0, M.MAX_TITLE),
          type: typeSel.value === 'video' ? 'video' : 'offline',
          start: st,
          end: en,
          place: placeInput.value.trim().slice(0, M.MAX_TEXT),
          attendees: attInput.value.trim().slice(0, M.MAX_TEXT),
          projectId: projSel.value || '',
          notes: notes.slice(0, M.MAX_NOTES),
          notesAt: notesAt,
          createdAt: old ? old.createdAt || '' : '',
        },
        focus: null,
      };
    }
    var ocrBusy = false;
    function runOcr() {
      if (ocrBusy) return;
      var OCR = root.WBCalendarAttendeeOcr;
      if (!OCR || typeof OCR.pick !== 'function') { showErr('当前版本不支持截图识别'); return; }
      ocrBusy = true;
      ocrBtn.disabled = true;
      showErr('');
      Promise.resolve(OCR.pick({ existingText: attInput.value, history: attendeeHistory })).then(function (res) {
        ocrBusy = false;
        ocrBtn.disabled = false;
        if (!res) return;
        if (res.error) { showErr(res.error); return; }
        if (!res.names || !res.names.length) return;
        var P = root.WBCalendarAttendeeParse;
        attInput.value = P ? P.mergeNames(attInput.value, res.names) : attInput.value;
        attInput.focus();
      }, function (e) {
        ocrBusy = false;
        ocrBtn.disabled = false;
        showErr('截图识别失败：' + ((e && e.message) || '未知错误'));
      });
    }
    ocrBtn.addEventListener('click', runOcr);
    function exportOne() {
      var got = collect();
      if (got.error) return showErr(got.error);
      var api = root.wbCalendar;
      if (!api || typeof api.exportMeeting !== 'function') return showErr('当前环境不支持导出文件');
      Promise.resolve(api.exportMeeting({
        text: M.meetingMarkdown(got.value, o.projectName || ''),
        fileName: M.exportFileName(got.value),
      })).then(function (res) {
        if (!res) return;
        if (res.ok && !res.canceled) O.ui.message({ title: '已导出', text: '会议纪要已导出到：\n' + res.path });
        else if (res.ok === false) showErr(res.error || '导出失败');
      }, function (e) { showErr('导出失败：' + ((e && e.message) || '未知错误')); });
    }
    function copyNotes() {
      var got = collect();
      if (got.error) return showErr(got.error);
      var text = String(got.value.notes || '').trim() || M.meetingMarkdown(got.value, o.projectName || '');
      function fallback() {
        try {
          var ta = el('textarea');
          ta.value = text;
          ta.style.position = 'fixed';
          ta.style.opacity = '0';
          document.body.appendChild(ta);
          ta.select();
          var ok = document.execCommand('copy');
          document.body.removeChild(ta);
          if (!ok) throw new Error('copy failed');
        } catch (_) { showErr('复制失败，请手动选中纪要文字复制'); return; }
        O.ui.message({ title: '已复制', text: '会议纪要已复制到剪贴板。' });
      }
      if (root.navigator && root.navigator.clipboard && typeof root.navigator.clipboard.writeText === 'function') {
        root.navigator.clipboard.writeText(text).then(function () {
          O.ui.message({ title: '已复制', text: '会议纪要已复制到剪贴板。' });
        }, fallback);
      } else fallback();
    }
    function footerButtons() {
      var footer = [];
      if (isEdit) {
        footer.push({
          label: '删除', danger: true, onClick: function () {
            O.ui.confirm({
              title: '删除会议',
              message: '确定删除会议「' + old.title + '」吗？删除后日历中对应记录也会消失。',
              confirmLabel: '删除', danger: true,
            }).then(function (ok) {
              if (!ok) return;
              dlg.close();
              if (typeof o.onDelete === 'function') o.onDelete(old.id);
            });
          },
        });
        footer.push({ label: '导出', onClick: exportOne });
        if (old.notes && old.notes.trim()) footer.push({ label: '复制纪要', onClick: copyNotes });
      }
      footer.push({ label: '取消', onClick: function () { dlg.close(); } });
      footer.push({
        label: isEdit ? '保存' : '添加', primary: true, onClick: function () {
          var got = collect();
          if (got.error) {
            showErr(got.error);
            if (got.focus) got.focus.focus();
            return;
          }
          showErr('');
          dlg.close();
          if (typeof o.onSave === 'function') o.onSave(got.value);
        },
      });
      return footer;
    }

    var dlg = O.ui.openDialog({
      title: isEdit ? '编辑会议' : '添加会议',
      body: body,
      width: 620,
      footer: footerButtons(),
    });
    titleInput.focus();
    titleInput.select();
    return dlg;
  }

  root.WBCalendarMeetingDialog = { open: open };
})(window);
