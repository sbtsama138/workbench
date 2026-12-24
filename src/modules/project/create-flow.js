/**
 * 项目管理 · 新建项目流程
 * ---------------------------------------------------------------
 * 从右下角 / 顶部下拉的「新建项目」进来的四步：
 *   1. 填名称（WBProjectDialogs.openNewProjectDialog）
 *   2. 选父目录（wbProject.pickDirectory）
 *   3. 确认项目目录（新建 / 复用 + 项目索引里有多少版块标签）
 *   4. 按当前标准目录树建树 + 落地项目（索引里有版块标签就一并导入）
 *
 * 边界：
 *   - 写只走 Workbench.storage.update()；文件只走 window.wbProject 现有通道
 *     （pathInfo / readProjectIndex / createTree / templateDirs），本模块不新增 IPC
 *   - 导入分支不调 WBProjectIndexSync.sync()：索引本身已是磁盘真相，
 *     回写会被 mergeIndex 把旧节点再留一份，还会抹掉索引里「索引名为中文」这类条目
 *   - 预设分支只在「目录里没有可用索引导入条目」且预设配置了版块时生效：
 *     先建树、按预设展开并 ensureIndex 补齐 md（失败标签跳过），再保存项目并显式 sync()
 *   - 无导入且空预设（或预设清洗后无版块）时保存显式 sections: []，不写任何版块、不调 sync
 *     （主进程写索引对空结果直接跳过，不会创建 .work 目录或空文件）
 *   - 不碰 DOM：弹窗一律走 WBOverlay / WBProjectDialogs
 *
 * 对外：window.WBProjectCreateFlow = { init(deps), start(), treeErrorText(res) }
 */
(function (root) {
  'use strict';
  var M = root.WBProjectModel;
  var D = root.WBProjectDialogs;
  var II = root.WBProjectIndexImport;
  var LM = root.WBLifecycleModel;

  var deps = {};

  function init(d) {
    deps = d || {};
  }

  function bridge() {
    return window.wbProject || null;
  }

  function storage() {
    return root.Workbench && root.Workbench.storage;
  }

  /** createTree 错误码 → 用户能看懂的一句话（错误码不直接甩给用户） */
  var TREE_ERROR_TEXT = {
    'invalid-path': '目录路径无效',
    'template-missing': '标准目录树不可用（assets/project-template.json）',
    'not-a-directory': '同名位置已存在，但不是文件夹',
    'path-blocked': '要建的标准目录被同名文件占着',
    'no-permission': '没有权限写入该目录',
    busy: '目录被其它程序占用',
  };

  function treeErrorText(res) {
    var code = res && res.error ? String(res.error) : '';
    return TREE_ERROR_TEXT[code] || '未知错误（' + (code || '无错误码') + '）';
  }

  // ---------------- 步骤 1：名称 ----------------

  function start() {
    var b = bridge();
    if (!b) {
      D.message({ title: '文件接口未就绪', text: '未能调用系统文件操作，请重启应用后再试。' });
      return;
    }
    askName(b, '', '');
  }

  function askName(b, initialName, initialCustomer) {
    var existing =
      typeof deps.allProjects === 'function'
        ? deps.allProjects().map(function (p) {
            return p.name;
          })
        : [];
    D.openNewProjectDialog({
      existing: existing,
      initialName: initialName,
      initialCustomer: initialCustomer || '',
      onSubmit: function (name, customer) {
        // 用 Promise.resolve().then 包一层：bridge 同步抛错也走失败回调，不在异步链里静默 rejected
        Promise.resolve()
          .then(function () {
            return b.pickDirectory();
          })
          .then(
            function (parent) {
              // 选目录时点取消 = 放弃新建（与改造前一致，不回到名称步骤硬留用户）
              if (!parent) return;
              askConfirm(b, name, parent, customer);
            },
            function (err) {
              D.message({ title: '选择目录失败', text: (err && err.message) || '未知错误' });
            }
          );
      },
    });
  }

  // ---------------- 步骤 2：确认项目目录 ----------------

  function askConfirm(b, name, parent, customer) {
    var safeName = D.sanitizeProjectName(name);
    var nameErr = D.projectNameError(name);
    if (nameErr || !safeName) {
      D.message({ title: '项目名称不可用', text: nameErr || '请重新填写项目名称。' });
      askName(b, name, customer);
      return;
    }
    var dirPath = M.joinPath(parent, safeName);

    Promise.all([
      Promise.resolve()
        .then(function () {
          return b.pathInfo(dirPath);
        })
        .then(null, function () {
          return { exists: false, isDirectory: false };
        }),
      // 索引读不出来只当「没有」：不能让一次解析失败挡住新建
      Promise.resolve()
        .then(function () {
          return b.readProjectIndex(dirPath);
        })
        .then(null, function () {
          return { ok: false, exists: false, sections: [] };
        }),
      hasConfiguredPreset(b),
    ]).then(function (res) {
      var info = res[0] || {};
      var idx = res[1] || {};
      var hasPreset = res[2] === true;
      if (info.exists && !info.isDirectory) {
        D.message({
          title: '目标位置被占用',
          text: '这个路径上已有一个同名文件，不能建项目目录。请换个项目名称或父目录。',
          detail: dirPath,
        });
        askName(b, name, customer);
        return;
      }
      var plan = II.planImport(idx);

      D.confirm({
        title: '确认项目目录',
        message: '项目名称：' + safeName + '\n目标目录：' + dirPath,
        detail: dirSummary(info) + '\n' + indexSummary(idx, plan, hasPreset),
        confirmLabel: '创建项目',
        cancelLabel: '返回上一步',
      }).then(function (ok) {
        if (!ok) {
          askName(b, name, customer); // 返回上一步：名称与主机厂预填，不丢输入
          return;
        }
        create(b, safeName, dirPath, plan, customer);
      });
    });
  }

  function dirSummary(info) {
    return info && info.exists
      ? '目录已存在 → 复用（只补缺失的标准目录，已有内容不动）'
      : '目录不存在 → 新建（按当前标准目录树建资料目录）';
  }

  /**
   * 预设里是否配置了版块：与建树后真正展开前的清洗同口径（拿当前生效树的目录清洗后仍有版块才算数），
   * 免得弹窗说有预设、实际清洗后却没有版块。读取 / 目录 / 清洗任一失败一律按「没有预设」处理，不阻断新建。
   * @returns {Promise<boolean>}
   */
  function hasConfiguredPreset(b) {
    var raw = rawPreset();
    if (!raw.sections.length) return Promise.resolve(false);
    return Promise.resolve()
      .then(function () {
        return typeof b.templateDirs === 'function' ? b.templateDirs() : null;
      })
      .then(null, function () {
        return null;
      })
      .then(function (res) {
        var dirs = res && res.ok && Array.isArray(res.dirs) ? res.dirs : undefined;
        var NP = root.WBNewProjectPresetModel;
        return !!(NP && NP.normalizePreset(raw, dirs).sections.length);
      })
      .then(null, function () {
        return false;
      });
  }

  function indexSummary(idx, plan, hasPreset) {
    if (!idx || !idx.exists) {
      return hasPreset
        ? '项目索引：未发现（创建后按新建项目预设生成版块）'
        : '项目索引：未发现（创建后不创建版块，可在项目中添加）';
    }
    if (!plan || !plan.ok || !plan.sectionCount) {
      return hasPreset
        ? '项目索引：已发现，但没有可用条目（按新建项目预设处理）'
        : '项目索引：已发现，但没有可用条目（创建后不创建版块，可在项目中添加）';
    }
    var notes = [];
    if (plan.skippedSections) notes.push(plan.skippedSections + ' 个版块重名被跳过');
    if (plan.skippedTags) notes.push(plan.skippedTags + ' 个标签不合格被跳过');
    if (plan.truncatedNames) notes.push(plan.truncatedNames + ' 个版块名超 ' + M.SECTION_NAME_MAX + ' 字已截断');
    return (
      '项目索引：已发现，' +
      plan.sectionCount +
      ' 个版块 / ' +
      plan.tagCount +
      ' 个标签（一并导入）' +
      (notes.length ? '\n· ' + notes.join('\n· ') : '')
    );
  }

  // ---------------- 步骤 3：建树 + 落库 ----------------

  function create(b, name, dirPath, plan, customer) {
    // 用 Promise.resolve().then 包一层：createTree 同步抛错也走下面的失败回调，不静默 rejected
    Promise.resolve()
      .then(function () {
        return b.createTree(dirPath);
      })
      .then(
        function (res) {
          if (!res || !res.ok) {
            D.message({
              title: '目录创建失败',
              text: '创建标准资料目录时出错，项目未保存。',
              detail: treeErrorText(res) + '\n' + dirPath,
            });
            return;
          }
          var imported = plan && plan.ok && plan.sectionCount ? plan : null;
          if (imported) {
            save(res, name, dirPath, imported, null, customer);
            return;
          }
          applyPresetOrSave(b, res, name, dirPath, customer);
        },
        function (err) {
          D.message({ title: '目录创建失败', text: (err && err.message) || '未知错误', detail: dirPath });
        }
      );
  }

  /** 导入计划 → 台账里带 id 的 sections / subsections / tags（id 都现取；子版块按索引里的名称归属） */
  function buildImport(st, plan, now) {
    var sections = [];
    var tags = [];
    var subsections = [];
    plan.sections.forEach(function (sec) {
      var sid = st.uid('sec');
      sections.push({ id: sid, name: sec.name, dateFolder: !!sec.dateFolder });
      var subIds = {};
      (sec.subsections || []).forEach(function (name) {
        var subId = st.uid('ss');
        subIds[name] = subId;
        subsections.push({ id: subId, section: sid, name: name });
      });
      sec.tags.forEach(function (t) {
        var tag = { id: st.uid('tag'), section: sid, name: t.name, index: t.index, path: t.path, createdAt: now };
        if (t.subsection && subIds[t.subsection]) tag.subsection = subIds[t.subsection];
        tags.push(tag);
      });
    });
    return { sections: sections, tags: tags, subsections: subsections };
  }

  /** 当前生效标准目录树 id：优先共用 home/lifecycle-config.js 口径，其次按 standardTrees.activeId 兜底 */
  function activeTreeIdOf(standardTrees) {
    if (root.WBLifecycleConfig) return root.WBLifecycleConfig.activeTreeId(standardTrees);
    return standardTrees && typeof standardTrees === 'object' && typeof standardTrees.activeId === 'string' ? standardTrees.activeId : '';
  }

  /** 读取 settings 里的预设原文（清洗与展开交给 preset-model） */
  function rawPreset() {
    var st = storage();
    var data = st && typeof st.get === 'function' ? st.get() : null;
    var p = data && data.settings ? data.settings.newProjectPreset : null;
    return p && Array.isArray(p.sections) ? p : { sections: [] };
  }

  /**
   * 当前目录没有可用可导入索引条目时：有预设版块就按预设建好标签 md 再落库；
   * 预设为空 / 清洗后没有版块时保存 0 版块（sections: []）且不写索引。
   */
  function applyPresetOrSave(b, tree, name, dirPath, customer) {
    var raw = rawPreset();
    if (!raw.sections.length) {
      save(tree, name, dirPath, null, null, customer);
      return;
    }
    // 读模板目录 → 清洗展开 → 逐个补 md → 落库整条链统一兜底：
    // bridge 同步抛错 / 任一环节异常都给「项目保存失败」提示，不留未处理的 rejection
    Promise.resolve()
      .then(function () {
        return typeof b.templateDirs === 'function' ? b.templateDirs() : null;
      })
      // 模板目录拿不到只按相对路径基本校验清洗，不让一次读取失败阻断新建
      .then(null, function () {
        return null;
      })
      .then(function (res) {
        var dirs = res && res.ok && Array.isArray(res.dirs) ? res.dirs : undefined;
        var NP = root.WBNewProjectPresetModel;
        var preset = NP ? NP.normalizePreset(raw, dirs) : { sections: [] };
        if (!preset.sections.length) {
          return save(tree, name, dirPath, null, null, customer);
        }
        var st = storage();
        if (!st) {
          D.message({ title: '项目保存失败', text: '数据层未就绪，请重启应用后再试。' });
          return;
        }
        var expanded = NP.expandPreset(preset, {
          projectRoot: dirPath,
          uid: function (prefix) {
            return st.uid(prefix);
          },
          now: Date.now(),
          dirs: dirs,
        });

        // 逐个补齐 <path>\<index>.md：失败（含同步抛错 / Promise 拒绝）跳过并记录名字，项目台账只收成功的标签
        var kept = [];
        var skipped = [];
        var chain = Promise.resolve();
        expanded.tags.forEach(function (tag) {
          chain = chain.then(function () {
            return Promise.resolve()
              .then(function () {
                return b.ensureIndex(tag.path, tag.index, tag.name);
              })
              .then(
                function (res) {
                  if (res && res.ok) kept.push(tag);
                  else skipped.push(tag.name);
                },
                function () {
                  skipped.push(tag.name);
                }
              );
          });
        });
        return chain.then(function () {
          return save(tree, name, dirPath, null, {
            sections: expanded.sections,
            tags: kept,
            skippedNames: skipped,
          }, customer);
        });
      })
      .then(null, function (err) {
        D.message({
          title: '项目保存失败',
          text: '按新建项目预设生成版块标签时出错，项目未保存（标准目录树已建好，未做改动）。',
          detail: ((err && err.message) || '未知错误') + '\n' + dirPath,
        });
      });
  }

  /**
   * 落库并提示结果。同步抛错 / Promise 拒绝 / 返回 !ok 一律归为「项目保存失败」提示并 resolve(false)，
   * 返回的 Promise 永不拒绝，调用方不必再套 catch。
   */
  function save(tree, name, dirPath, plan, preset, customer) {
    var st = storage();
    if (!st) {
      D.message({ title: '项目保存失败', text: '数据层未就绪，请重启应用后再试。' });
      return Promise.resolve(false);
    }

    function failed(text) {
      D.message({ title: '项目保存失败', text: text || '未知错误', detail: dirPath });
      return false;
    }

    return Promise.resolve()
      .then(function () {
        var id = st.uid('p');
        var now = Date.now();

        return Promise.resolve(
          st.update(
            function (draft) {
              var proj = {
                id: id,
                name: name,
                customer: typeof customer === 'string' ? customer.trim().slice(0, 20) : '',
                status: 'doing',
                createdAt: now,
                fields: [],
                stages: [],
                links: [],
                rootPath: dirPath,
                tags: [],
                sections: [],
                subsections: [],
                orphanIndexes: [],
                // 新项目从全局 16949 检查表复制独立副本（只复制已激活项；path 取当前生效树的 paths[activeId]）
                lifecycle: LM ? LM.buildLifecycle((draft.settings || {}).template16949, undefined, activeTreeIdOf((draft.settings || {}).standardTrees)) : undefined,
              };
              if (plan) {
                var imported = buildImport(st, plan, now);
                proj.sections = imported.sections;
                proj.tags = imported.tags;
                proj.subsections = imported.subsections;
              } else if (preset) {
                proj.sections = preset.sections;
                proj.tags = preset.tags;
              }
              draft.projects.push(proj);
              draft.activeProjectId = id;
            },
            { source: 'project:create' }
          )
        ).then(function (r) {
          if (!r || !r.ok) return failed(r && r.error);
          if (typeof deps.onCreated === 'function') deps.onCreated(id);
          // 索引导入不回写索引（见文件头注释）；预设分支显式回写，0 版块不调 sync
          if (!plan && preset && preset.sections.length && root.WBProjectIndexSync) root.WBProjectIndexSync.sync();

          var existed = Array.isArray(tree.existed) ? tree.existed.length : 0;
          var created = Array.isArray(tree.created) ? tree.created.length : 0;
          var text =
            '目录树就绪：新建 ' + created + ' 个' + (existed ? '，复用已存在的 ' + existed + ' 个' : '') + '。';
          if (plan) {
            text +=
              '\n已按项目索引导入 ' + plan.sectionCount + ' 个版块、' + plan.tagCount + ' 个标签' +
              (plan.skippedTags ? '（跳过 ' + plan.skippedTags + ' 个不合格标签）' : '') +
              '。';
          } else if (preset) {
            text +=
              '\n已按新建项目预设创建 ' + preset.sections.length + ' 个版块、' + preset.tags.length + ' 个标签。';
            if (preset.skippedNames.length) {
              text += '\n以下 ' + preset.skippedNames.length + ' 个标签索引创建失败，已跳过：' + preset.skippedNames.join('、');
            }
          }
          D.message({ title: '项目已创建', text: text, detail: dirPath });
          return true;
        });
      })
      .then(null, function (err) {
        return failed((err && err.message) || '未知错误');
      });
  }

  root.WBProjectCreateFlow = { init: init, start: start, treeErrorText: treeErrorText };
})(window);
