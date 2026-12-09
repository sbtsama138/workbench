/**
 * 数据层（Storage）
 * ---------------------------------------------------------------
 * 渲染进程唯一的数据入口。所有写入串行排队，写盘成功后广播 `store:changed`。
 * 模块不得自己保存数据，只能通过 update(mutator) 修改。
 */
(function (root) {
  'use strict';

  const WB = (root.Workbench = root.Workbench || {});
  const bus = WB.bus;

  const state = {
    data: null,
    ready: false,
    saving: false,
    lastSavedAt: null,
    lastError: null,
    recovered: false,
  };

  let queue = Promise.resolve(); // 写操作串行化，杜绝竞态
  let uidSeq = 0;

  function uid(prefix) {
    uidSeq++;
    return (
      (prefix || 'id') +
      '_' +
      Date.now().toString(36) +
      uidSeq.toString(36) +
      Math.random().toString(36).slice(2, 6)
    );
  }

  function clone(v) {
    return typeof structuredClone === 'function'
      ? structuredClone(v)
      : JSON.parse(JSON.stringify(v));
  }

  const storage = {
    async init() {
      const res = await root.wbHost.load();
      if (!res || !res.ok) throw new Error('读取本地数据失败');
      state.data = res.data;
      state.ready = true;
      state.recovered = !!res.recovered;
      state.lastSavedAt = res.data.savedAt || null;
      bus.emit('store:ready', snapshot());
      if (res.recovered) {
        bus.emit('store:recovered', { created: !!res.created });
      }
      return snapshot();
    },

    get() {
      return state.data;
    },

    status() {
      return {
        ready: state.ready,
        saving: state.saving,
        lastSavedAt: state.lastSavedAt,
        lastError: state.lastError,
        recovered: state.recovered,
      };
    },

    activeProject() {
      if (!state.data) return null;
      return state.data.projects.find((p) => p.id === state.data.activeProjectId) || state.data.projects[0] || null;
    },

    /**
     * 唯一写入口。
     * @param {(draft:any)=>void} mutator 在数据副本上直接修改
     * @returns {Promise<{ok:boolean, error?:string}>}
     */
    update(mutator, meta) {
      const task = async () => {
        if (!state.data) return { ok: false, error: '数据尚未加载' };
        const draft = clone(state.data);
        try {
          mutator(draft);
        } catch (e) {
          state.lastError = '修改数据失败: ' + e.message;
          bus.emit('store:error', { message: state.lastError });
          return { ok: false, error: state.lastError };
        }
        state.saving = true;
        bus.emit('store:saving', { on: true });
        let res;
        try {
          res = await root.wbHost.save(draft);
        } catch (e) {
          res = { ok: false, error: e.message };
        }
        state.saving = false;
        bus.emit('store:saving', { on: false });
        if (!res || !res.ok) {
          state.lastError = (res && res.error) || '保存失败';
          bus.emit('store:error', { message: state.lastError });
          return { ok: false, error: state.lastError };
        }
        state.data = draft;
        state.lastSavedAt = res.savedAt;
        state.lastError = null;
        bus.emit('store:changed', snapshot(meta || {}));
        return { ok: true };
      };
      const run = queue.then(task, task);
      queue = run.catch(() => {});
      return run;
    },

    uid,
  };

  function snapshot(meta) {
    return {
      data: state.data,
      project: storage.activeProject(),
      saving: state.saving,
      savedAt: state.lastSavedAt,
      meta: meta || {},
    };
  }

  WB.storage = storage;
})(window);
