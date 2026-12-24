/**
 * 主窗口渲染层 · 托盘悬浮球数据桥接
 * ---------------------------------------------------------------
 * 独立于首页模块生命周期：停在项目管理/设置页或首页卸载后，悬浮球快捷新增仍可用。
 *  - 订阅 store:ready / store:changed，把规范化后的待办快照推给主进程转发悬浮球；
 *  - 接收主进程转来的新增请求，走唯一写入口 storage.update() + todos-model，回传成功或失败。
 * 权限只来自 preload 暴露的 wbTray；无该桥接（如冒烟脚本）时静默跳过。
 */
(function (root) {
  'use strict';

  var WB = (root.Workbench = root.Workbench || {});
  var api = root.wbTray;
  if (!api) return;

  var MAX_TEXT = 200;

  function cleanText(v) {
    var s = String(v === undefined || v === null ? '' : v).trim();
    return s.length > MAX_TEXT ? s.slice(0, MAX_TEXT) : s;
  }

  function snapshot(data) {
    var raw = data && Array.isArray(data.todos) ? data.todos : [];
    var Todos = root.WBLifecycleTodos;
    if (Todos && typeof Todos.normalizeTodos === 'function') raw = Todos.normalizeTodos(raw);
    return raw.map(function (t) {
      return { id: t.id, text: t.text, done: t.done === true };
    });
  }

  function pushTodos() {
    if (!WB.storage || typeof api.pushTodos !== 'function') return;
    try {
      api.pushTodos(snapshot(WB.storage.get()));
    } catch (_) {}
  }

  function respond(reqId, res) {
    if (!reqId) return;
    try {
      api.respondAdd({ reqId: reqId, ok: !!(res && res.ok), error: (res && res.error) || '' });
    } catch (_) {}
  }

  if (typeof api.onAddRequest === 'function') {
    api.onAddRequest(function (payload) {
      var reqId = payload && payload.reqId;
      if (!reqId) return;
      var text = cleanText(payload && payload.text);
      if (!text) {
        respond(reqId, { ok: false, error: '请输入待办内容' });
        return;
      }
      var Todos = root.WBLifecycleTodos;
      var storage = WB.storage;
      if (!Todos || !storage || !storage.get()) {
        respond(reqId, { ok: false, error: '待办数据尚未就绪' });
        return;
      }
      storage
        .update(
          function (draft) {
            draft.todos = Todos.addTodo(Todos.normalizeTodos(draft.todos), text, storage.uid('td'), new Date().toISOString());
          },
          { source: 'tray:todo-add' }
        )
        .then(
          function (res) {
            respond(reqId, { ok: !!(res && res.ok), error: (res && res.error) || '保存失败' });
          },
          function (err) {
            respond(reqId, { ok: false, error: (err && err.message) || '保存失败' });
          }
        );
    });
  }

  if (WB.bus && typeof WB.bus.on === 'function') {
    WB.bus.on('store:ready', pushTodos);
    WB.bus.on('store:changed', pushTodos);
  }
  pushTodos();
})(window);
