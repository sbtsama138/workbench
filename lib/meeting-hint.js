'use strict';

/**
 * 会议提示分发（主进程）
 * ---------------------------------------------------------------
 * 主窗口聚焦时：只把 start 事件交给渲染层页内确认框（由 src/core/meeting-watch.js 处理）。
 * 主窗口未聚焦（最小化 / 隐藏到托盘 / 被会议窗口遮挡）时：弹托盘气泡提示（tray.displayBalloon），
 * 点击气泡 → 恢复并聚焦主窗口 → 通知渲染层打开「添加会议」并预填（wb-meeting-watch:record）。
 * 不落盘、不自动记录；气泡未点击则什么都不发生。依赖全部可注入，纯 Node 可测。
 */

function pad2(n) { return String(n).padStart(2, '0'); }
function fmtTime(ms) {
  const d = new Date(Number(ms) || 0);
  return pad2(d.getHours()) + ':' + pad2(d.getMinutes());
}

/**
 * @param {Object} deps { getWindow, showMain, showBalloon, onError? }
 *   getWindow(): BrowserWindow|null；showMain(): void；showBalloon({title,content,onClick}): boolean
 */
function createMeetingHint(deps) {
  const d = deps || {};
  const getWindow = typeof d.getWindow === 'function' ? d.getWindow : function () { return null; };
  const showMain = typeof d.showMain === 'function' ? d.showMain : function () {};
  const showBalloon = typeof d.showBalloon === 'function' ? d.showBalloon : function () { return false; };

  /** 通知渲染层打开「添加会议」并预填；窗口重建/加载中时等 did-finish-load 后再发 */
  function sendRecord(win, payload) {
    if (!win || win.isDestroyed()) return;
    const wc = win.webContents;
    const send = function () {
      const cur = getWindow();
      if (!cur || cur.isDestroyed()) return;
      try { cur.webContents.send('wb-meeting-watch:record', payload); } catch (_) {}
    };
    if (wc && typeof wc.isLoading === 'function' && wc.isLoading()) {
      wc.once('did-finish-load', function () { setTimeout(send, 80); });
    } else {
      send();
    }
  }

  /**
   * 主进程收到 start 事件时调用。
   * @returns {boolean} true=已用托盘气泡提示（渲染层不要再弹页内确认框）；false=交给页内确认框
   */
  function onEvent(evt) {
    if (!evt || evt.type !== 'start') return false;
    const win = getWindow();
    if (!win || win.isDestroyed() || win.isFocused()) return false;
    const label = evt.label || '会议';
    const payload = { startTs: evt.startTs, platform: evt.platform || '', label: label };
    const shown = showBalloon({
      title: '检测到会议',
      content: label + ' 正在进行（约 ' + fmtTime(evt.startTs) + ' 开始），点击记录会议',
      onClick: function () {
        showMain();
        sendRecord(getWindow(), payload);
      },
    });
    return !!shown;
  }

  return { onEvent: onEvent, sendRecord: function (payload) { sendRecord(getWindow(), payload); } };
}

module.exports = { createMeetingHint: createMeetingHint, fmtTime: fmtTime };
