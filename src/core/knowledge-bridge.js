/**
 * 主窗口渲染层 · 知识库自动同步与 Obsidian 回跳桥接
 * ---------------------------------------------------------------
 * 独立于知识库页面生命周期：停在首页/项目管理时改项目或参考关系，仍会自动刷新知识库笔记。
 *  - 订阅 store:ready / store:changed，防抖 800ms 调 wbKnowledge.sync(当前数据快照)；
 *  - 知识库页面通过 window.WBKnowledgeBridge 读取状态、保存配置、立即同步、打开笔记；
 *  - 承接主进程转来的 workbench://project/<id> 回跳：切当前项目并打开首页；
 *  - 无 wbKnowledge（如冒烟脚本 / 测试环境）时静默跳过，不抛未处理拒绝。
 */
(function (root) {
  'use strict';
  var WB = (root.Workbench = root.Workbench || {});
  var api = root.wbKnowledge;
  if (!api) return;

  var state = {
    config: null,
    obsidian: { found: false, exePath: '' },
    vaultExists: false,
    vaultRegistered: false,
    lastResult: null,
    phase: 'idle', // idle | syncing | done | error
    error: '',
    lastDigest: '',
  };
  /** 只把会影响笔记输出的数据算进指纹：改外观/导航顺序/工具栏顺序等不触发同步 */
  function relevantOf(data) {
    if (!data) return '';
    return JSON.stringify({
      projects: data.projects || [],
      customers: data.customers || [],
      todos: data.todos || [],
      meetings: data.meetings || [],
      standardParts: data.standardParts || [],
      externalRefs: data.externalRefs || [],
      template: data.settings && data.settings.template16949 ? data.settings.template16949 : null,
    });
  }
  function todayKey() {
    var d = new Date();
    var p2 = function (n) { return (n < 10 ? '0' : '') + n; };
    return d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate());
  }
  var listeners = [];
  var syncChain = Promise.resolve();
  var autoTimer = null;
  var configPromise = null;
  var targetAsked = false;
  var pendingTarget = null;

  function snapshotState() {
    return {
      config: state.config,
      obsidian: state.obsidian,
      vaultExists: state.vaultExists,
      vaultRegistered: state.vaultRegistered,
      lastResult: state.lastResult,
      phase: state.phase,
      error: state.error,
    };
  }
  function notify() {
    var snap = snapshotState();
    listeners.slice().forEach(function (fn) {
      try {
        fn(snap);
      } catch (_) {}
    });
  }
  function applyConfigRes(res) {
    if (!res || !res.ok) return null;
    state.config = res.config || null;
    state.obsidian = res.obsidian || state.obsidian;
    state.vaultExists = !!res.vaultExists;
    state.vaultRegistered = !!res.vaultRegistered;
    notify();
    return state.config;
  }
  function pickVault() {
    return Promise.resolve()
      .then(function () {
        return api.pickVault();
      })
      .catch(function (err) {
        return { ok: false, error: (err && err.message) || '无法选择文件夹' };
      });
  }
  function registerVault() {
    return Promise.resolve()
      .then(function () {
        return api.registerVault();
      })
      .then(
        function (res) {
          state.vaultRegistered = !!(res && res.vaultRegistered);
          notify();
          return res || { ok: false };
        },
        function (err) {
          return { ok: false, error: (err && err.message) || '登记失败' };
        }
      );
  }
  function loadConfig() {
    if (configPromise) return configPromise;
    configPromise = Promise.resolve()
      .then(function () {
        return api.getConfig();
      })
      .then(
        function (res) {
          configPromise = null;
          return applyConfigRes(res);
        },
        function () {
          configPromise = null;
          return null;
        }
      );
    return configPromise;
  }
  function saveConfig(patch) {
    return Promise.resolve()
      .then(function () {
        return api.setConfig(patch || {});
      })
      .then(
        function (res) {
          if (res && res.ok) {
            state.config = res.config || state.config;
            state.obsidian = res.obsidian || state.obsidian;
            state.vaultExists = !!res.config && !!res.config.vaultPath;
            if (typeof res.vaultRegistered === 'boolean') state.vaultRegistered = res.vaultRegistered;
            state.error = '';
            notify();
            if (state.config && state.config.vaultPath) scheduleSync(0);
          }
          return res || { ok: false, error: '保存失败' };
        },
        function (err) {
          return { ok: false, error: (err && err.message) || '保存失败' };
        }
      );
  }
  function syncNow() {
    var run = function () {
      var data = WB.storage && WB.storage.get ? WB.storage.get() : null;
      if (!data) return { ok: false, error: '数据尚未就绪' };
      var digest = relevantOf(data);
      state.phase = 'syncing';
      state.error = '';
      notify();
      return Promise.resolve()
        .then(function () {
          return api.sync(data);
        })
        .then(
          function (res) {
            if (res && res.myNotes && state.config) {
              state.config.myNotes = res.myNotes;
            }
            if (res && res.ok) {
              state.lastDigest = digest;
              state.lastDay = todayKey();
            }
            state.lastResult = res || null;
            if (res && res.vaultPath) state.vaultExists = true;
            state.phase = res && res.ok ? 'done' : 'error';
            state.error = res && res.error ? res.error : '';
            notify();
            return res || { ok: false, error: '同步失败' };
          },
          function (err) {
            state.phase = 'error';
            state.error = (err && err.message) || '同步失败';
            notify();
            return { ok: false, error: state.error };
          }
        );
    };
    var p = syncChain.then(run, run);
    syncChain = p.catch(function () {});
    return p;
  }
  function scheduleSync(delay) {
    clearTimeout(autoTimer);
    autoTimer = setTimeout(function () {
      autoTimer = null;
      if (!state.config) {
        loadConfig().then(function () {
          if (state.config && state.config.vaultPath && state.config.autoSync) syncNow();
        });
        return;
      }
      if (!state.config.vaultPath || !state.config.autoSync) return;
      syncNow();
    }, typeof delay === 'number' ? delay : 800);
  }
  function syncForOpen() {
    if (state.config && !state.config.vaultPath) return Promise.resolve({ ok: false, error: '请先设置记忆宫殿文件夹' });
    return syncNow();
  }
  function openNote(notePath) {
    if (!notePath) return Promise.resolve({ ok: false, error: '没有可打开的笔记' });
    return Promise.resolve()
      .then(function () {
        return api.openNote(notePath);
      })
      .catch(function (err) {
        return { ok: false, error: (err && err.message) || '打开失败' };
      });
  }
  function openProject(projectId) {
    return syncForOpen().then(function (res) {
      var path = res && res.projectNotes ? res.projectNotes[projectId] : '';
      if (!path) return { ok: false, error: (res && res.error) || '该项目还没有生成笔记' };
      return openNote(path);
    });
  }
  function openProjectIndex(projectId) {
    return syncForOpen().then(function (res) {
      var path = res && res.projectIndexNotes ? res.projectIndexNotes[projectId] : '';
      if (!path) return { ok: false, error: (res && res.error) || '该项目还没有生成项目索引' };
      return openNote(path);
    });
  }
  function openMyNote(projectId, project) {
    return Promise.resolve()
      .then(function () {
        return api.createMyNote(Object.assign({ id: projectId }, project || {}));
      })
      .then(function (res) {
        if (!res || !res.ok) return { ok: false, error: (res && res.error) || '无法创建我的笔记' };
        return syncNow().then(function () {
          return openNote(res.abs);
        });
      })
      .catch(function (err) {
        return { ok: false, error: (err && err.message) || '打开我的笔记失败' };
      });
  }
  function resolveProtected(rel, action) {
    return Promise.resolve()
      .then(function () {
        return api.resolveProtected(rel, action);
      })
      .then(function (res) {
        if (!res || !res.ok) return res || { ok: false, error: '操作失败' };
        return syncNow().then(function (s) {
          return Object.assign({}, res, { syncOk: !!(s && s.ok) });
        });
      })
      .catch(function (err) {
        return { ok: false, error: (err && err.message) || '操作失败' };
      });
  }
  function openVault() {
    return syncForOpen().then(function (res) {
      if (!res || !res.homeNote) return { ok: false, error: (res && res.error) || '还没有生成记忆宫殿主页' };
      return openNote(res.homeNote);
    });
  }
  // ---------------- 标准件库 ----------------
  function invoke(name, arg) {
    return Promise.resolve()
      .then(function () {
        if (!api || typeof api[name] !== 'function') return { ok: false, error: '当前环境不支持标准件库（缺少桌面通道）' };
        return api[name](arg);
      })
      .catch(function (err) {
        return { ok: false, error: (err && err.message) || '操作失败' };
      });
  }
  function saveStandardDir(dirPath) {
    return saveConfig({ standardPartsPath: dirPath || '' });
  }

  function subscribe(fn) {
    if (typeof fn !== 'function') return function () {};
    listeners.push(fn);
    return function () {
      var i = listeners.indexOf(fn);
      if (i >= 0) listeners.splice(i, 1);
    };
  }

  // ---------------- workbench://project/<id> 回跳 ----------------
  function applyOpenTarget(target) {
    if (!target || target.type !== 'project' || !target.projectId) return;
    var storage = WB.storage;
    if (!storage || !storage.get || !storage.get()) {
      pendingTarget = target;
      return;
    }
    var data = storage.get();
    var exists = (data.projects || []).some(function (p) {
      return p && p.id === target.projectId;
    });
    if (!exists) return;
    var finish = function () {
      if (WB.kernel && typeof WB.kernel.open === 'function') WB.kernel.open('home');
    };
    if (data.activeProjectId === target.projectId) {
      finish();
      return;
    }
    storage
      .update(
        function (draft) {
          var ok = (draft.projects || []).some(function (p) {
            return p && p.id === target.projectId;
          });
          if (ok) draft.activeProjectId = target.projectId;
        },
        { source: 'knowledge:open-target' }
      )
      .then(function (res) {
        if (res && res.ok) finish();
      }, function () {});
  }
  function askOpenTarget() {
    if (targetAsked || typeof api.getOpenTarget !== 'function') return;
    targetAsked = true;
    Promise.resolve()
      .then(function () {
        return api.getOpenTarget();
      })
      .then(
        function (target) {
          if (target) applyOpenTarget(target);
        },
        function () {}
      );
  }
  if (typeof api.onOpenTarget === 'function') {
    api.onOpenTarget(function (target) {
      if (WB.storage && WB.storage.get && WB.storage.get()) applyOpenTarget(target);
      else pendingTarget = target;
    });
  }

  if (WB.bus && typeof WB.bus.on === 'function') {
    WB.bus.on('store:ready', function () {
      loadConfig();
      if (pendingTarget) {
        var t = pendingTarget;
        pendingTarget = null;
        applyOpenTarget(t);
      }
      askOpenTarget();
      state.lastDay = todayKey();
      scheduleSync(300);
    });
    WB.bus.on('store:changed', function () {
      var data = WB.storage && WB.storage.get ? WB.storage.get() : null;
      if (data && state.lastDigest && relevantOf(data) === state.lastDigest) return;
      scheduleSync(800);
    });
    WB.bus.on('assets:changed', function () {
      scheduleSync(500);
    });
  }
  // 跨天：当前阶段 / 超期 / 进度会随日期变化，跨天后重算比对（内容没变不落盘）
  setInterval(function () {
    var t = todayKey();
    if (state.lastDay && t !== state.lastDay) {
      state.lastDay = t;
      state.lastDigest = '';
      scheduleSync(200);
    }
  }, 60000);
  loadConfig();

  var bridgeApi = {
    available: true,
    loadConfig: loadConfig,
    pickVault: pickVault,
    registerVault: registerVault,
    saveConfig: saveConfig,
    syncNow: syncNow,
    openProject: openProject,
    openProjectIndex: openProjectIndex,
    openMyNote: openMyNote,
    resolveProtected: resolveProtected,
    openVault: openVault,
    openNote: openNote,
    pickStandardDir: function () {
      return invoke('pickStandardDir');
    },
    saveStandardDir: saveStandardDir,
    scanStandardParts: function () {
      return invoke('scanStandardParts');
    },
    writeStandardIds: function (list) {
      return invoke('writeStandardIds', list);
    },
    createStandardCategory: function (name) {
      return invoke('createStandardCategory', name);
    },
    organizeStandardFiles: function (payload) {
      return invoke('organizeStandardFiles', payload);
    },
    flattenStandardPart: function (payload) {
      return invoke('flattenStandardPart', payload);
    },
    pickStandardSource: function (mode) {
      return invoke('pickStandardSource', mode || 'files');
    },
    inspectStandardSource: function (paths) {
      return invoke('inspectStandardSource', paths);
    },
    intakeStandardPart: function (payload) {
      return invoke('intakeStandardPart', payload);
    },
    fixStandardPart: function (payload) {
      return invoke('fixStandardPart', payload);
    },
    trashStandardPath: function (absPath) {
      return invoke('trashStandardPath', absPath);
    },
    subscribe: subscribe,
    getState: snapshotState,
  };
  WB.knowledgeBridge = bridgeApi;
  root.WBKnowledgeBridge = bridgeApi;
})(window);
