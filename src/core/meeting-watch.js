/**
 * 会议监测提示（渲染层）· 主进程见 lib/meeting-watch.js、lib/meeting-hint.js
 * ---------------------------------------------------------------
 * 主窗口聚焦时：收到主进程推送的 start 事件 → 页内确认框「检测到会议」→ 点「记录会议」才打开日历并预填
 * 「添加会议」弹窗（开始时间 = 检测到的开始时刻、类型 = 视频会议、地点/链接 = 平台名）；点「忽略」不做任何事。
 * 主窗口未聚焦（最小化/隐藏到托盘/被遮挡）：主进程改弹托盘气泡，事件带 viaBalloon（此处不再排队弹页内框）；
 * 点气泡后主进程发来 record 请求（api.onRecord）→ 直接走同一套记录流程。
 * 只读事件、不落盘；`wbMeetingWatch` 由 preload.js 暴露，非 Electron 环境自动跳过。
 */
(function () {
  'use strict';
  var O = window.WBOverlay;
  var api = window.wbMeetingWatch;
  if (!O || !O.ui || !api || typeof api.onEvent !== 'function') return;

  var LABELS = { feishu: '飞书会议', tencent: '腾讯会议' };
  var busy = false;

  function fmtTime(ms) {
    var d = new Date(Number(ms) || 0);
    function pad(n) { return String(n).padStart(2, '0'); }
    return pad(d.getHours()) + ':' + pad(d.getMinutes());
  }

  function record(detail) {
    var WB = window.Workbench || {};
    if (WB.kernel && typeof WB.kernel.open === 'function') WB.kernel.open('calendar');
    window.dispatchEvent(new CustomEvent('wb-meeting-watch:record', { detail: detail }));
  }

  if (typeof api.onRecord === 'function') {
    api.onRecord(function (payload) {
      if (!payload) return;
      var platform = payload.platform || '';
      record({
        startTs: Number(payload.startTs) || Date.now(),
        platform: platform,
        label: payload.label || LABELS[platform] || '会议',
      });
    });
  }

  api.onEvent(function (evt) {
    if (!evt || evt.type !== 'start' || busy) return;
    if (evt.viaBalloon) return;
    busy = true;
    var label = evt.label || LABELS[evt.platform] || '会议';
    var startTs = Number(evt.startTs) || Date.now();
    O.ui.confirm({
      title: '检测到会议',
      message: '检测到「' + label + '」正在进行（约 ' + fmtTime(startTs) + ' 开始）。要记录这场会议吗？',
      confirmLabel: '记录会议',
      cancelLabel: '忽略',
      width: 440,
    }).then(function (ok) {
      busy = false;
      if (!ok) return;
      record({ startTs: startTs, platform: evt.platform || '', label: label });
    }, function () {
      busy = false;
    });
  });
})();
