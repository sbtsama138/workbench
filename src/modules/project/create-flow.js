/**
 * 项目管理 · 新建项目流程
 * ---------------------------------------------------------------
 * 从右下角 / 顶部下拉的「新建项目」进来的四步：
 *   1. 填名称（WBProjectDialogs.openNewProjectDialog）
 *   2. 选父目录（wbProject.pickDirectory）
 *   3. 确认项目目录（新建 / 复用 + 项目索引里有多少版块标签）
 *   4. 按模板建树 + 落地项目（索引里有版块标签就一并导入）
 *
 * 边界：
 *   - 写只走 Workbench.storage.update()；文件只走 window.wbProject 现有通道
 *     （pathInfo / readProjectIndex / createTree），本模块不新增 IPC
 *   - 导入分支不调 WBProjectIndexSync.sync()：索引本身已是磁盘真相，
 *     回写会被 mergeIndex 把旧节点再留一份，还会抹掉索引里「索引名为中文」这类条目
 *   - 不碰 DOM：弹窗一律走 WBOverlay / WBProjectDialogs
 *
 * 对外：window.WBProjectCreateFlow = { init(deps), start(), treeErrorText(res) }
 */
(function (root) {
  'use strict';
  var M = root.WBProjectModel;
  var D = root.WBProjectDialogs;
  var II = root.WBProjectIndexImport;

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
    'template-missing': '找不到项目模板（assets/project-template.json）',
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
    askName(b, '');
  }

  function askName(b, initialName) {
    var existing =
      typeof deps.allProjects === 'function'
        ? deps.allProjects().map(function (p) {
            return p.name;
          })
        : [];
    D.openNewProjectDialog({
      existing: existing,
      initialName: initialName,
      onSubmit: function (name) {
        Promise.resolve(b.pickDirectory()).then(
          function (parent) {
            // 选目录时点取消 = 放弃新建（与改造前一致，不回到名称步骤硬留用户）
            if (!parent) return;
            askConfirm(b, name, parent);
          },
          function (err) {
            D.message({ title: '选择目录失败', text: (err && err.message) || '未知错误' });
          }
        );
      },
    });
  }

  // ---------------- 步骤 2：确认项目目录 ----------------

  function askConfirm(b, name, parent) {
    var safeName = D.sanitizeProjectName(name);
    var nameErr = D.projectNameError(name);
    if (nameErr || !safeName) {
      D.message({ title: '项目名称不可用', text: nameErr || '请重新填写项目名称。' });
      askName(b, name);
      return;
    }
    var dirPath = M.joinPath(parent, safeName);

    Promise.all([
      Promise.resolve(b.pathInfo(dirPath)).then(null, function () {
        return { exists: false, isDirectory: false };
      }),
      // 索引读不出来只当「没有」：不能让一次解析失败挡住新建
      Promise.resolve(b.readProjectIndex(dirPath)).then(null, function () {
        return { ok: false, exists: false, sections: [] };
      }),
    ]).then(function (res) {
      var info = res[0] || {};
      var idx = res[1] || {};
      if (info.exists && !info.isDirectory) {
        D.message({
          title: '目标位置被占用',
          text: '这个路径上已有一个同名文件，不能建项目目录。请换个项目名称或父目录。',
          detail: dirPath,
        });
        askName(b, name);
        return;
      }
      var plan = II.planImport(idx);

      D.confirm({
        title: '确认项目目录',
        message: '项目名称：' + safeName + '\n目标目录：' + dirPath,
        detail: dirSummary(info) + '\n' + indexSummary(idx, plan),
        confirmLabel: '创建项目',
        cancelLabel: '返回上一步',
      }).then(function (ok) {
        if (!ok) {
          askName(b, name); // 返回上一步：名称预填，不丢输入
          return;
        }
        create(b, safeName, dirPath, plan);
      });
    });
  }

  function dirSummary(info) {
    return info && info.exists
      ? '目录已存在 → 复用（只补缺失的标准目录，已有内容不动）'
      : '目录不存在 → 新建（按模板建标准资料目录）';
  }

  function indexSummary(idx, plan) {
    if (!idx || !idx.exists) return '项目索引：未发现（创建后生成内置三版块）';
    if (!plan || !plan.ok || !plan.sectionCount) {
      return '项目索引：已发现，但没有可用条目（按内置三版块处理）';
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

  function create(b, name, dirPath, plan) {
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
        var imported = plan && plan.ok && plan.sectionCount ? plan : null;
        save(res, name, dirPath, imported);
      },
      function (err) {
        D.message({ title: '目录创建失败', text: (err && err.message) || '未知错误', detail: dirPath });
      }
    );
  }

  /** 导入计划 → 台账里带 id 的 sections / tags（版块与标签的 id 都现取） */
  function buildImport(st, plan, now) {
    var sections = [];
    var tags = [];
    plan.sections.forEach(function (sec) {
      var sid = st.uid('sec');
      sections.push({ id: sid, name: sec.name, dateFolder: !!sec.dateFolder });
      sec.tags.forEach(function (t) {
        tags.push({ id: st.uid('tag'), section: sid, name: t.name, index: t.index, path: t.path, createdAt: now });
      });
    });
    return { sections: sections, tags: tags };
  }

  function save(tree, name, dirPath, plan) {
    var st = storage();
    if (!st) {
      D.message({ title: '项目保存失败', text: '数据层未就绪，请重启应用后再试。' });
      return;
    }
    var id = st.uid('p');
    var now = Date.now();

    st.update(
      function (draft) {
        var proj = {
          id: id,
          name: name,
          createdAt: now,
          fields: [],
          stages: [],
          links: [],
          rootPath: dirPath,
          tags: [],
          orphanIndexes: [],
        };
        if (plan) {
          var imported = buildImport(st, plan, now);
          proj.sections = imported.sections;
          proj.tags = imported.tags;
        }
        draft.projects.push(proj);
        draft.activeProjectId = id;
      },
      { source: 'project:create' }
    ).then(function (r) {
      if (!r || !r.ok) {
        D.message({ title: '项目保存失败', text: (r && r.error) || '未知错误' });
        return;
      }
      if (typeof deps.onCreated === 'function') deps.onCreated(id);
      // 有导入就不回写索引（见文件头注释）；没有导入才补出内置三版块那三个节点
      if (!plan && root.WBProjectIndexSync) root.WBProjectIndexSync.sync();

      var existed = Array.isArray(tree.existed) ? tree.existed.length : 0;
      var created = Array.isArray(tree.created) ? tree.created.length : 0;
      var text =
        '目录树就绪：新建 ' + created + ' 个' + (existed ? '，复用已存在的 ' + existed + ' 个' : '') + '。';
      if (plan) {
        text +=
          '\n已按项目索引导入 ' + plan.sectionCount + ' 个版块、' + plan.tagCount + ' 个标签' +
          (plan.skippedTags ? '（跳过 ' + plan.skippedTags + ' 个不合格标签）' : '') +
          '。';
      }
      D.message({ title: '项目已创建', text: text, detail: dirPath });
    });
  }

  root.WBProjectCreateFlow = { init: init, start: start, treeErrorText: treeErrorText };
})(window);
