/**
 * 项目管理模块（project）
 * ---------------------------------------------------------------
 * 以「项目 → 标签 → 目标目录」绑定零件 / 环境件 / 交付物资料，
 * 拖文件进标签即移动到目标目录，并在 markdown 索引里追加一条一级标题。
 *
 * 边界：
 *   - 数据只走 storage.update()（唯一写入口）
 *   - 文件操作只走 preload 暴露的 window.wbProject（主进程实现）
 *   - 顶部项目标签与右下按钮区挂在 document.body，unmount 必须摘掉
 *   - 所有事件回调经 ctx.safe 包裹，异常止于本模块
 */
(function () {
  'use strict';

  var WB = window.Workbench;
  var bus = WB.bus;
  var storage = WB.storage;

  var O = window.WBOverlay;
  var M = window.WBProjectModel;
  var Board = window.WBProjectBoard;
  var Bar = window.WBProjectBar;
  var D = window.WBProjectDialogs;
  var Dock = window.WBProjectDock;
  var Hist = window.WBProjectHistory;
  var Cleanup = window.WBProjectCleanup;
  var Drop = window.WBDrop;
  var IndexSync = window.WBProjectIndexSync;

  var ctx = null;
  var root = null;
  var dom = {};
  var boardHandle = null;
  var barHandle = null;
  var dockHandle = null;

  var invalid = {}; // tagId -> true 表示路径失效
  var validateToken = 0;
  var lastProjectId = null;

  // 拖放实现全在 drop.js（见 project/drop.js）：这里只把项目读写 / 刷新 / 提示 /
  // 二次确认 / 文件桥注入过去，本模块不再直接持有拖放逻辑
  // （下面引用的都是函数声明，提升后此刻已可用）
  Drop.init({
    getProject: project,
    updateProject: mutateProject,
    render: render,
    message: D.message,
    confirm: D.confirm,
    getBridge: bridge,
  });

  // ---------------- 数据 ----------------

  function rawProject() {
    return storage.activeProject();
  }

  function project() {
    var p = rawProject();
    return p ? M.normalizeProject(p) : null;
  }

  function allProjects() {
    var data = storage.get();
    if (!data || !Array.isArray(data.projects)) return [];
    return data.projects.map(function (p) {
      return { id: p.id, name: p.name };
    });
  }

  /** 只剩悬浮按钮顺序（全局）：版块顺序 / 显隐已经改成每项目独立，见 project/sections.js */
  function settings() {
    var data = storage.get();
    var s = (data && data.settings && data.settings.project) || {};
    return {
      dockOrder: Array.isArray(s.dockOrder) ? s.dockOrder.slice() : [],
    };
  }

  function mutateProject(fn, meta) {
    return storage
      .update(function (draft) {
        var p =
          draft.projects.find(function (x) {
            return x.id === draft.activeProjectId;
          }) || draft.projects[0];
        if (!p) throw new Error('当前项目不存在');
        if (!Array.isArray(p.tags)) p.tags = [];
        if (!Array.isArray(p.orphanIndexes)) p.orphanIndexes = [];
        if (typeof p.rootPath !== 'string') p.rootPath = '';
        fn(p, draft);
      }, meta || {})
      .then(function (r) {
        // 写盘成功才同步项目索引：台账没落地时先写索引会两处错位
        if (r && r.ok && IndexSync) IndexSync.sync();
        return r;
      });
  }

  function saveSettings(patch, meta) {
    return storage.update(function (draft) {
      if (!draft.settings) draft.settings = {};
      if (!draft.settings.project) draft.settings.project = { dockOrder: [], hiddenSections: [] };
      if (patch.dockOrder) draft.settings.project.dockOrder = patch.dockOrder.slice();
    }, meta || { source: 'project:settings' });
  }

  /** 删掉台账里「目录 + 索引名」都相同的那条：删了又建同一个标签时不能把自己登记成残留。
   *  路径比较统一走 model.pathKey（`D:\A\1_2D` 与 `d:/a/1_2d/` 视为同一目录）。 */
  function dropOrphan(proj, path, index) {
    if (!Array.isArray(proj.orphanIndexes)) return;
    if (!M.pathKey(path)) return;
    var key = M.orphanKey({ path: path, index: index });
    proj.orphanIndexes = proj.orphanIndexes.filter(function (o) {
      if (!o) return true;
      return M.orphanKey(o) !== key;
    });
  }

  // ---------------- 文件层 ----------------

  function bridge() {
    return window.wbProject || null;
  }

  function needBridge() {
    var b = bridge();
    if (!b) {
      D.message({ title: '文件接口未就绪', text: '未能调用系统文件操作，请重启应用后再试。' });
      return null;
    }
    return b;
  }

  function openTagDir(tag) {
    var b = needBridge();
    if (!b || !tag) return;
    if (!tag.path) {
      D.message({ title: '标签缺少目标路径', text: '请先在「修改」里补充目标路径。' });
      return;
    }
    Promise.resolve(b.openPath(tag.path)).then(
      function (res) {
        if (!res || !res.ok) {
          D.message({ title: '无法打开目录', text: (res && res.error) || '未知错误', detail: tag.path });
        }
      },
      function (err) {
        D.message({ title: '无法打开目录', text: (err && err.message) || '未知错误', detail: tag.path });
      }
    );
  }

  // ---------------- 渲染 ----------------

  function buildShell() {
    root.innerHTML = [
      '<div class="proj-page">',
      '  <div class="proj-empty" hidden>',
      '    <div class="proj-empty-card">',
      '      <h2>还没有项目</h2>',
      '      <p>点上方项目标签新建项目，应用会在你选的父目录下生成标准资料目录树。</p>',
      '      <button class="btn btn-primary" type="button" data-act="new-project">新建项目</button>',
      '    </div>',
      '  </div>',
      '  <div class="proj-board-host"></div>',
      '</div>',
    ].join('');

    dom.empty = root.querySelector('.proj-empty');
    dom.boardHost = root.querySelector('.proj-board-host');

    var emptyBtn = root.querySelector('[data-act="new-project"]');
    if (emptyBtn) {
      O.pressClick(
        emptyBtn,
        ctx.safe(function () {
          newProject();
        }, 'project:empty-new')
      );
    }

    boardHandle = Board.create({
      onAddTag: ctx.safe(function (sectionId) {
        openAddTag(sectionId);
      }, 'project:add-tag'),
      onOpenTag: ctx.safe(function (tag) {
        openTagDir(tag);
      }, 'project:open-tag'),
      onTagMenu: ctx.safe(function (tag, anchor) {
        openTagMenu(tag, anchor);
      }, 'project:tag-menu'),
      onInvalidTag: ctx.safe(function (tag, anchor) {
        openInvalidMenu(tag, anchor);
      }, 'project:invalid-tag'),
      onDropFiles: ctx.safe(function (tag, files) {
        Drop.dropFiles(tag, files);
      }, 'project:drop'),
    });
    dom.boardHost.appendChild(boardHandle.el);
  }

  function mountOverlays() {
    barHandle = Bar.create({
      getProjects: allProjects,
      getActiveId: function () {
        var p = project();
        return p ? p.id : '';
      },
      onSwitchProject: ctx.safe(switchProject, 'project:switch'),
      onNewProject: ctx.safe(function () {
        newProject();
      }, 'project:new'),
      onFixRoot: ctx.safe(reselectRoot, 'project:fix-root'),
    });

    dockHandle = Dock.create({
      onAction: ctx.safe(handleDockAction, 'project:dock-action'),
      onReorder: ctx.safe(function (ids) {
        saveSettings({ dockOrder: ids });
      }, 'project:dock-order'),
    });
  }

  function render() {
    var p = project();
    var st = settings();

    if (barHandle) barHandle.render({ project: p });
    if (dockHandle) dockHandle.render({ project: p, order: st.dockOrder });
    if (dom.empty) dom.empty.hidden = !!p;
    if (dom.boardHost) dom.boardHost.hidden = !p;
    if (boardHandle) boardHandle.render(p, { hidden: window.WBSections.hidden(), invalid: invalid });
  }

  // ---------------- 路径校验 ----------------

  function validatePaths() {
    var p = project();
    var b = bridge();
    if (!p || !p.tags.length || !b) {
      invalid = {};
      render();
      return;
    }
    var token = ++validateToken;
    var tags = p.tags.slice();
    Promise.all(
      tags.map(function (t) {
        // 只看「存在」不够：路径被换成同名文件时目录已不可用，同样算失效
        return Promise.resolve(b.pathInfo(t.path)).then(
          function (info) {
            return { id: t.id, bad: !info || !info.exists || !info.isDirectory };
          },
          function () {
            return { id: t.id, bad: true };
          }
        );
      })
    ).then(
      function (list) {
        if (token !== validateToken) return;
        var next = {};
        list.forEach(function (item) {
          if (item.bad) next[item.id] = true;
        });
        invalid = next;
        render();
      },
      function () {
        /* 校验失败不改现状，卡片按上次结果展示 */
      }
    );
  }

  // ---------------- 项目 ----------------

  function switchProject(id) {
    storage
      .update(
        function (draft) {
          if (
            !draft.projects.some(function (p) {
              return p.id === id;
            })
          )
            return;
          draft.activeProjectId = id;
        },
        { source: 'project:switch' }
      )
      .then(function (res) {
        if (!res.ok) D.message({ title: '切换项目失败', text: res.error || '未知错误' });
      });
  }

  function newProject() {
    var b = needBridge();
    if (!b) return;

    D.openNewProjectDialog({
      existing: allProjects().map(function (p) {
        return p.name;
      }),
      onSubmit: function (name) {
        Promise.resolve(b.pickDirectory()).then(
          function (parent) {
            if (!parent) return;
            createProjectUnder(b, name, parent);
          },
          function (err) {
            D.message({ title: '选择目录失败', text: (err && err.message) || '未知错误' });
          }
        );
      },
    });
  }

  function createProjectUnder(b, name, parent) {
    // 兜底再清洗一次：建目录与显示都用清洗后的名字，绝不把 `..\..\x` 拼进父目录之外
    var safeName = D.sanitizeProjectName(name);
    var nameErr = D.projectNameError(name);
    if (nameErr || !parent) {
      D.message({ title: '项目名称不可用', text: nameErr || '请重新填写项目名称与父目录。' });
      return;
    }
    name = safeName;
    var dirPath = M.joinPath(parent, name);
    Promise.resolve(b.createTree(dirPath)).then(
      function (res) {
        if (!res || !res.ok) {
          D.message({
            title: '目录创建失败',
            text: '创建标准资料目录时出错，项目未保存。',
            detail: treeErrorText(res) + '\n' + dirPath,
          });
          return;
        }
        var id = storage.uid('p');
        storage
          .update(
            function (draft) {
              draft.projects.push({
                id: id,
                name: name,
                createdAt: Date.now(),
                fields: [],
                stages: [],
                links: [],
                rootPath: dirPath,
                tags: [],
                orphanIndexes: [],
              });
              draft.activeProjectId = id;
            },
            { source: 'project:create' }
          )
          .then(function (r) {
            if (!r.ok) {
              D.message({ title: '项目保存失败', text: r.error || '未知错误' });
              return;
            }
            invalid = {};
            lastProjectId = id;
            render();
            validatePaths();
            IndexSync.sync(); // 新项目立刻有 .work/项目索引.md（内置三版块、无标签）
            var existed = Array.isArray(res.existed) ? res.existed.length : 0;
            var created = Array.isArray(res.created) ? res.created.length : 0;
            D.message({
              title: '项目已创建',
              text:
                '目录树就绪：新建 ' +
                created +
                ' 个' +
                (existed ? '，复用已存在的 ' + existed + ' 个' : '') +
                '。',
              detail: dirPath,
            });
          });
      },
      function (err) {
        D.message({ title: '目录创建失败', text: (err && err.message) || '未知错误', detail: dirPath });
      }
    );
  }

  function reselectRoot() {
    var b = needBridge();
    if (!b) return;
    var p = project();
    if (!p) {
      D.message({ title: '请先新建项目' });
      return;
    }
    Promise.resolve(b.pickDirectory()).then(
      function (dir) {
        if (!dir) return;
        Promise.resolve(b.createTree(dir)).then(
          function (res) {
            if (!res || !res.ok) {
              D.message({
                title: '目录创建失败',
                text: '按模板补齐目录时出错，项目目录未更改。',
                detail: treeErrorText(res) + '\n' + dir,
              });
              return;
            }
            mutateProject(
              function (proj) {
                proj.rootPath = dir;
              },
              { source: 'project:root' }
            ).then(function (r) {
              if (!r.ok) {
                D.message({ title: '保存失败', text: r.error || '未知错误' });
                return;
              }
              render();
              validatePaths();
            });
          },
          function (err) {
            D.message({ title: '目录创建失败', text: (err && err.message) || '未知错误', detail: dir });
          }
        );
      },
      function (err) {
        D.message({ title: '选择目录失败', text: (err && err.message) || '未知错误' });
      }
    );
  }

  function openRoot() {
    var b = needBridge();
    if (!b) return;
    var p = project();
    if (!p || !p.rootPath) {
      D.message({ title: '尚未设置项目目录', text: '请先在设置里重新指定项目目录。' });
      return;
    }
    Promise.resolve(b.openPath(p.rootPath)).then(
      function (res) {
        if (!res || !res.ok) {
          D.message({ title: '无法打开目录', text: (res && res.error) || '未知错误', detail: p.rootPath });
        }
      },
      function (err) {
        D.message({ title: '无法打开目录', text: (err && err.message) || '未知错误', detail: p.rootPath });
      }
    );
  }

  // ---------------- 标签 ----------------

  function openAddTag(sectionId) {
    var p = project();
    if (!p) {
      D.message({ title: '请先新建项目' });
      return;
    }
    if (!p.rootPath) {
      D.message({ title: '尚未设置项目目录', text: '先为项目指定资料目录，才能创建标签。' });
      return;
    }
    D.openTagDialog({
      mode: 'create',
      section: sectionId,
      onSubmit: ctx.safe(function (values) {
        createTag(sectionId, values);
      }, 'project:tag-create'),
    });
  }

  function createTag(sectionId, values) {
    var b = needBridge();
    if (!b) return;
    Promise.resolve(b.ensureIndex(values.path, values.index, values.name)).then(
      function (res) {
        if (!res || !res.ok) {
          if (res && res.error === 'dir-missing') {
            D.message({ title: '目标路径不存在', text: '目录不存在，请先创建或改选其它路径。', detail: values.path });
          } else {
            D.message({
              title: '索引文件创建失败',
              text: '标签未保存。',
              detail: ((res && res.error) || '未知错误') + '\n' + values.path,
            });
          }
          return;
        }
        var tag = {
          id: storage.uid('tag'),
          section: sectionId,
          name: values.name,
          index: values.index,
          path: values.path,
          createdAt: Date.now(),
        };
        mutateProject(
          function (proj) {
            proj.tags.push(tag);
            // 删过同名标签又重建：把台账里同目录同索引的残留记录清掉，避免清理时误删正在用的 md
            dropOrphan(proj, tag.path, tag.index);
          },
          { source: 'project:tag-add' }
        ).then(function (r) {
          if (!r.ok) {
            D.message({ title: '标签保存失败', text: r.error || '未知错误' });
            return;
          }
          invalid[tag.id] = false;
          render();
          validatePaths();
        });
      },
      function (err) {
        D.message({ title: '索引文件创建失败', text: (err && err.message) || '未知错误', detail: values.path });
      }
    );
  }

  function saveTagEdit(tag, values) {
    var b = needBridge();
    if (!b) return;

    function apply() {
      mutateProject(
        function (proj) {
          var t = proj.tags.find(function (x) {
            return x.id === tag.id;
          });
          if (!t) return;
          t.name = values.name;
          t.index = values.index;
          t.path = values.path;
          // 改到「曾经删掉后留下的索引」上同理：这不是残留，从台账里摘掉
          dropOrphan(proj, values.path, values.index);
        },
        { source: 'project:tag-edit' }
      ).then(function (r) {
        if (!r.ok) {
          D.message({ title: '保存失败', text: r.error || '未知错误' });
          return;
        }
        invalid[tag.id] = false;
        render();
        validatePaths();
      });
    }

    // 无论路径 / 索引名改没改都要走 ensureIndex：改名时首行要跟着换（旧格式带时间戳的
    // 首行与用户手写首行都不动；第 4 个参数是编辑前的旧名，首行等于它才改写）
    Promise.resolve(b.ensureIndex(values.path, values.index, values.name, tag.name)).then(
      function (res) {
        if (!res || !res.ok) {
          if (res && res.error === 'dir-missing') {
            D.message({ title: '目标路径不存在', text: '目录不存在，标签未修改。', detail: values.path });
          } else {
            D.message({
              title: '索引文件创建失败',
              text: '标签未修改。',
              detail: ((res && res.error) || '未知错误') + '\n' + values.path,
            });
          }
          return;
        }
        apply();
      },
      function (err) {
        D.message({ title: '索引文件创建失败', text: (err && err.message) || '未知错误', detail: values.path });
      }
    );
  }

  function deleteTag(tag) {
    var ok = window.confirm(
      '删除标签「' +
        (tag.name || '未命名') +
        '」？\n\n只删除标签记录，磁盘上的 ' +
        M.mdFileName(tag.index) +
        ' 和已归档的文件都会保留；残留的索引会记进「清理失效索引」台账。'
    );
    if (!ok) return;
    mutateProject(
      function (proj) {
        proj.tags = proj.tags.filter(function (t) {
          return t.id !== tag.id;
        });
        var record = { path: tag.path, index: tag.index, removedAt: Date.now() };
        // 与 dropOrphan 同一套口径（model.orphanKey），避免同一索引在台账里堆重复项
        var key = M.orphanKey(record);
        var same = proj.orphanIndexes.find(function (o) {
          return o && M.orphanKey(o) === key;
        });
        if (same) same.removedAt = record.removedAt;
        else proj.orphanIndexes.push(record);
      },
      { source: 'project:tag-delete' }
    ).then(function (r) {
      if (!r.ok) D.message({ title: '删除失败', text: r.error || '未知错误' });
    });
  }

  function repointTag(tag) {
    var b = needBridge();
    if (!b) return;
    Promise.resolve(b.pickDirectory()).then(
      function (dir) {
        if (!dir) return;
        Promise.resolve(b.ensureIndex(dir, tag.index, tag.name, tag.name)).then(
          function (res) {
            if (!res || !res.ok) {
              D.message({
                title: res && res.error === 'dir-missing' ? '目标路径不存在' : '索引文件创建失败',
                text: res && res.error === 'dir-missing' ? '目录不存在，路径未修改。' : '路径未修改。',
                detail: ((res && res.error) || '未知错误') + '\n' + dir,
              });
              return;
            }
            mutateProject(
              function (proj) {
                var t = proj.tags.find(function (x) {
                  return x.id === tag.id;
                });
                if (t) t.path = dir;
                // 重新指定到台账里记过的目录：该索引已被标签重新使用，不再算残留
                if (t) dropOrphan(proj, dir, tag.index);
              },
              { source: 'project:tag-repoint' }
            ).then(function (r) {
              if (!r.ok) {
                D.message({ title: '保存失败', text: r.error || '未知错误' });
                return;
              }
              render();
              validatePaths();
            });
          },
          function (err) {
            D.message({ title: '索引文件创建失败', text: (err && err.message) || '未知错误', detail: dir });
          }
        );
      },
      function (err) {
        D.message({ title: '选择目录失败', text: (err && err.message) || '未知错误' });
      }
    );
  }

  function openTagMenu(tag, anchor) {
    O.ui.dropdown(anchor, [
      {
        label: '修改',
        onClick: ctx.safe(function () {
          D.openTagDialog({
            mode: 'edit',
            section: tag.section || 'parts',
            initial: tag,
            onSubmit: ctx.safe(function (values) {
              saveTagEdit(tag, values);
            }, 'project:tag-edit'),
          });
        }, 'project:tag-edit-open'),
      },
      {
        label: '删除',
        danger: true,
        onClick: ctx.safe(function () {
          deleteTag(tag);
        }, 'project:tag-delete'),
      },
      {
        label: '查看历史',
        onClick: ctx.safe(function () {
          openHistory(tag);
        }, 'project:tag-history'),
      },
      {
        label: '在资源管理器中打开',
        onClick: ctx.safe(function () {
          openTagDir(tag);
        }, 'project:tag-open'),
      },
    ]);
  }

  function openInvalidMenu(tag, anchor) {
    O.ui.dropdown(anchor, [
      {
        label: '重新指定路径',
        onClick: ctx.safe(function () {
          repointTag(tag);
        }, 'project:tag-repoint'),
      },
      {
        label: '删除该标签',
        danger: true,
        onClick: ctx.safe(function () {
          deleteTag(tag);
        }, 'project:tag-delete'),
      },
    ]);
  }

  function openHistory(tag) {
    Hist.open({ tag: tag });
  }

  // ---------------- 设置 / 清理 ----------------

  var DOCK_ACTIONS = {
    'add-section': function () {
      window.WBSectionAdmin.add();
    },
    'remove-section': function () {
      window.WBSectionAdmin.remove();
    },
    'open-root': openRoot,
    settings: openSettingsPanel,
  };
  /** 分发：加一个按钮只在这里加一个键（函数声明已提升，直接引用即可） */
  function handleDockAction(id) {
    if (typeof DOCK_ACTIONS[id] === 'function') DOCK_ACTIONS[id]();
  }

  function openSettingsPanel() {
    var p = project();
    if (!p) {
      D.message({ title: '请先新建项目' });
      return;
    }
    Dock.openSettings({
      project: p,
      hidden: window.WBSections.hidden(),
      onOpenRoot: function () {
        openRoot();
      },
      onReselect: function () {
        reselectRoot();
      },
      onToggleSection: function (sectionId, visible) {
        toggleSection(sectionId, visible);
      },
      onRenameSection: function (sectionId) {
        window.WBSectionAdmin.rename(sectionId);
      },
      onCleanup: function () {
        openCleanup();
      },
    });
  }

  /** 显隐落盘交给 project/sections.js（每项目独立，写 project.hiddenSections） */
  function toggleSection(sectionId, visible) {
    window.WBSections.toggleHidden(sectionId, visible).then(function (r) {
      if (!r.ok) D.message({ title: '设置保存失败', text: r.error || '未知错误' });
    });
  }

  /** 台账项判等：与 dropOrphan 同一口径（model.orphanKey），不再单独比 removedAt */
  function sameOrphan(a, b) {
    return !!a && !!b && M.orphanKey(a) === M.orphanKey(b);
  }

  function openCleanup() {
    var p = project();
    if (!p) return;
    Cleanup.open({
      orphans: p.orphanIndexes,
      onRemoved: function (removed) {
        mutateProject(
          function (proj) {
            proj.orphanIndexes = proj.orphanIndexes.filter(function (o) {
              return !removed.some(function (r) {
                return sameOrphan(r, o);
              });
            });
          },
          { source: 'project:cleanup' }
        );
      },
    });
  }

  // ---------------- 事件 ----------------

  function bindBus() {
    bus.on(
      'store:changed',
      ctx.safe(function () {
        var p = project();
        var pid = p ? p.id : '';
        if (pid !== lastProjectId) {
          lastProjectId = pid;
          invalid = {};
          render();
          validatePaths();
          return;
        }
        render();
      }, 'project:store-changed'),
      { owner: ctx.id }
    );

    bus.on(
      'kernel:module:entered',
      ctx.safe(function (m) {
        if (!m || m.id !== ctx.id) return;
        var p = project();
        lastProjectId = p ? p.id : '';
        render();
        validatePaths();
      }, 'project:entered'),
      { owner: ctx.id }
    );
  }

  WB.register({
    id: 'project',
    title: '项目管理',
    order: 20,

    mount: function (moduleCtx) {
      ctx = moduleCtx;
      root = ctx.container;
      root.classList.add('mod-project');

      O.ui.closeTransient();
      invalid = {};
      var p = project();
      lastProjectId = p ? p.id : '';

      buildShell();
      mountOverlays();
      Drop.mount();
      bindBus();
      render();
      validatePaths();
      ctx.log('项目管理已挂载');
    },

    unmount: function () {
      validateToken++;
      Drop.unmount();
      if (barHandle) {
        barHandle.destroy();
        barHandle = null;
      }
      if (dockHandle) {
        dockHandle.destroy();
        dockHandle = null;
      }
      if (boardHandle) {
        boardHandle.destroy();
        boardHandle = null;
      }
      O.ui.closeTransient();
      if (root) {
        root.classList.remove('mod-project');
        root.innerHTML = '';
      }
      dom = {};
      lastProjectId = null;
      invalid = {};
    },
  });
})();
