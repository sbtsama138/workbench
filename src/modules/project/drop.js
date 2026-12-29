/**
 * 项目管理 · 拖放归档
 * ---------------------------------------------------------------
 * 从 module.js 原样搬出来的拖放逻辑，行为与搬之前一致：
 *   - document 级拖放闸门（mount / unmount）
 *   - 卡片拖放入口（dropFiles，等价原来的 handleDrop）
 *   - 移动文件后的索引追加、失败报告、结果汇总与同名覆盖
 *
 * 边界：
 *   - 不碰 storage、不碰 module.js 的私有变量：项目读写 / 刷新 / 提示 / 确认 /
 *     文件桥全部由 module.js 在 init 时注入
 *   - 文件操作只走注入的 bridge（即 preload 暴露的 window.wbProject）
 *   - 卡片内事件仍由 board 自己处理并 stopPropagation，这里只做 document 兜底
 *
 * 对外：window.WBDrop
 *   init(deps)            deps = { getProject, updateProject, render, message, confirm, getBridge }
 *   mount()               挂 document 级 dragover/drop 兜底
 *   unmount()             摘掉兜底监听，并把拖放态清干净
 *   dropFiles(tag, files) 拖入文件的入口（board.onDropFiles → 这里）
 */
(function (root) {
  'use strict';

  var M = root.WBProjectModel;

  var deps = null;
  // 挂在 document 上的拖放闸门（见 mount / unmount），引用存起来便于精确摘除
  var docDragGuard = null;

  /**
   * @param {{getProject:Function, updateProject:Function, render:Function,
   *          message:Function, confirm:Function, getBridge:Function}} next
   */
  function init(next) {
    deps = next || {};
    return API;
  }

  function needBridge() {
    var b = deps.getBridge();
    if (!b) {
      deps.message({ title: '文件接口未就绪', text: '未能调用系统文件操作，请重启应用后再试。' });
      return null;
    }
    return b;
  }

  // ---------------- 拖放闸门 ----------------

  /**
   * 文件落在卡片以外的位置（侧栏、顶栏、空白处）时，Electron 会默认导航到 file:// 页面，
   * 整个界面被替换且只能重启。这里在 document 上兜底 preventDefault：
   *   - 卡片自己的 dragover 先执行并已 preventDefault，此时放行，让高亮与 dropEffect 生效
   *   - 其余位置一律拦下，drop 什么都不做
   */
  function mount() {
    if (docDragGuard) return;
    var guard = {
      over: function (e) {
        if (e.defaultPrevented) return;
        e.preventDefault();
        if (e.dataTransfer) e.dataTransfer.dropEffect = 'none';
      },
      drop: function (e) {
        e.preventDefault();
        if (e.dataTransfer) e.dataTransfer.dropEffect = 'none';
      },
    };
    document.addEventListener('dragover', guard.over);
    document.addEventListener('drop', guard.drop);
    docDragGuard = guard;
  }

  function unmount() {
    if (!docDragGuard) return;
    document.removeEventListener('dragover', docDragGuard.over);
    document.removeEventListener('drop', docDragGuard.drop);
    docDragGuard = null;
  }

  // ---------------- 拖文件 ----------------

  function dropFiles(tag, files) {
    var b = needBridge();
    if (!b || !tag) return;
    if (!tag.path) {
      deps.message({ title: '标签缺少目标路径', text: '请先在「修改」里补充目标路径。' });
      return;
    }

    var paths = [];
    var skippedLocal = [];
    for (var i = 0; i < files.length; i++) {
      var file = files[i];
      var path = '';
      try {
        path = b.getDroppedPath(file) || '';
      } catch (e) {
        path = '';
      }
      if (path) paths.push(path);
      else skippedLocal.push((file && file.name) || '未知文件');
    }

    if (!paths.length) {
      deps.message({
        title: '没有可移动的文件',
        text: '只支持从资源管理器拖入文件，文件夹或来源不明的内容会被忽略。',
        detail: skippedLocal.length ? skippedLocal.join('\n') : '',
      });
      return;
    }

    runMove(tag, paths, false);
  }

  /** 归档记录写进工作台数据库（不再往标签目录追加 md）：记下哪个文件、什么时间、归到哪 */
  function recordEntries(tag, paths, when) {
    var moved = (paths || []).filter(Boolean);
    if (!moved.length) return Promise.resolve({ okCount: 0, failed: [] });
    var at = M.formatStamp(when instanceof Date ? when : new Date());
    var date = at.slice(0, 10);
    var time = at.slice(11, 16);
    var records = moved.map(function (p) {
      return {
        tagId: tag.id || '',
        tagName: tag.name || '',
        path: tag.path || '',
        index: tag.index || '',
        fileName: M.lastSegment(p),
        date: date,
        time: time,
        at: at,
      };
    });
    function failed(err) {
      return { okCount: 0, failed: moved.map(function (p) { return { path: p, error: err || '保存失败' }; }) };
    }
    return Promise.resolve()
      .then(function () {
        return deps.updateProject(function (proj) {
          if (!Array.isArray(proj.archiveLog)) proj.archiveLog = [];
          proj.archiveLog = proj.archiveLog.concat(records);
          if (proj.archiveLog.length > 5000) proj.archiveLog = proj.archiveLog.slice(-5000);
        }, { source: 'project:archive-log' });
      })
      .then(
        function (r) {
          if (r && r.ok) return { okCount: records.length, failed: [] };
          return failed((r && r.error) || '保存失败');
        },
        function (err) {
          return failed((err && err.message) || '保存失败');
        }
      );
  }

  function reportIndexFailure(failed) {
    if (!failed || !failed.length) return;
    deps.message({
      title: '文件已移动，归档记录未写入',
      text: '以下 ' + failed.length + ' 个文件已经移动到位，但归档记录没写进工作台数据库，请稍后重试移动或查看历史确认。',
      detail: failed
        .map(function (f) {
          return f.path + '（' + f.error + '）';
        })
        .join('\n'),
    });
  }

  // 与 lib/project-fs.js 的 reasonOf() 对齐；渲染层只给中文短语，不甩 errno
  var REASON_TEXT = {
    exists: '同名未覆盖',
    'overwrite-failed': '旧文件未能移入回收站',
    'not-a-file': '拖入的是文件夹',
    'target-not-file': '目标同名项不是文件',
    'no-permission': '无权限',
    busy: '文件被占用',
    failed: '写入失败',
    'missing-source': '源文件不存在',
    'dir-missing': '目标目录不存在',
    'invalid-path': '路径无效',
  };

  function reasonText(reason) {
    var key = String(reason || '');
    return REASON_TEXT[key] || '未知原因';
  }

  function nameKey(p) {
    return M.lastSegment(p || '').toLowerCase();
  }

  /**
   * 汇总一次 moveFiles 的结果（口径已与主进程确认）：
   *   - moved      = 已搬到目标目录的新文件（源路径）
   *   - overwritten = 被移入回收站的旧文件（目标绝对路径），与新文件同名成对出现
   *   - 成功 = moved ∪ overwritten 按同名去重后、且不在半截名单里的文件数
   *   - 跳过 = skipped 中「同名旧文件没进过回收站」的项（不含半截项）
   *   - skipped 与 overwritten 同名的极端情况：旧文件已进回收站、新文件没放入，
   *     只算进「另有 N 个」，不能同时被算成功，也不能算普通跳过
   */
  function statsOf(movedList, overwrittenList, skippedList) {
    var placed = {};
    var trashed = {};

    (movedList || []).forEach(function (p) {
      var k = nameKey(p);
      if (k) placed[k] = true;
    });

    (overwrittenList || []).forEach(function (p) {
      var k = nameKey(p);
      if (k) trashed[k] = true;
    });

    var skip = [];
    var extreme = [];
    var extremeKeys = {};
    (skippedList || []).forEach(function (s) {
      var k = nameKey(s && s.path);
      // 同名旧文件进了回收站、新文件又没落位，才是「半截状态」；新文件已落位的不算
      if (k && trashed[k] && !placed[k]) {
        extreme.push(s);
        extremeKeys[k] = true;
      } else skip.push(s);
    });

    // 成功只数真正落位或干净覆盖的项：半截项即便出现在 overwritten 里也不算成功
    var seen = {};
    var success = 0;
    (movedList || [])
      .concat(overwrittenList || [])
      .forEach(function (p) {
        var k = nameKey(p);
        if (!k || seen[k] || extremeKeys[k]) return;
        seen[k] = true;
        success++;
      });

    var reasons = {};
    skip.forEach(function (s) {
      var r = reasonText(s.reason);
      reasons[r] = (reasons[r] || 0) + 1;
    });

    var text = '成功 ' + success + ' 个、跳过 ' + skip.length + ' 个';
    if (skip.length) {
      text +=
        '（' +
        Object.keys(reasons)
          .map(function (r) {
            return r + ' ' + reasons[r] + ' 个';
          })
          .join('，') +
        '）';
    }
    text += '。';
    if (extreme.length) {
      text +=
        '另有 ' + extreme.length + ' 个：旧版本已进回收站、新文件未放入，请手动补齐（同名：' +
        extreme
          .slice(0, 5)
          .map(function (s) {
            return M.lastSegment(s.path);
          })
          .join('、') +
        '）。';
    }

    return { success: success, skipped: skip, extreme: extreme, text: text };
  }

  /**
   * 每次移动的选项。「按日期分类存放」的版块先在标签路径下备好 20260908 这样的
   * 子目录再落文件（项目自定义版块勾了「按日期归档」才这样）；其余版块不传 dateFolder，
   * 行为与改造前一致。覆盖分两趟（先探测再真搬），两趟必须带同一个日期，
   * 否则文件会落到标签根目录。
   */
  function moveOptions(tag, overwrite, stamp) {
    var opts = { overwrite: !!overwrite };
    var list =
      root.WBSections && typeof root.WBSections.sections === 'function' ? root.WBSections.sections() : null;
    var folder = M.dateFolderForSection(tag && tag.section, list, stamp instanceof Date ? stamp : new Date());
    if (folder) opts.dateFolder = folder;
    return opts;
  }

  function runMove(tag, paths, overwrite) {
    var b = needBridge();
    if (!b) return;

    Promise.resolve(b.pathInfo(tag.path)).then(
      function (info) {
        if (!info || !info.exists || !info.isDirectory) {
          deps.message({
            title: '目标目录不存在',
            text: '目标路径已被删除、改名，或已变成同名文件，本次没有移动任何文件。',
            detail: tag.path,
          });
          return;
        }
        doMove(b, tag, paths, overwrite);
      },
      function () {
        deps.message({ title: '无法校验目标目录', text: '读取目标路径状态失败，本次没有移动任何文件。', detail: tag.path });
      }
    );
  }

  function doMove(b, tag, paths, overwrite) {
    // 一次拖放只取一次时间：跨零点时两趟覆盖也必须落到同一个日期目录
    var stamp = new Date();
    Promise.resolve(b.moveFiles(tag.path, paths, moveOptions(tag, overwrite, stamp))).then(
      function (res) {
        if (!res || !res.ok) {
          if (res && res.error === 'dir-conflict') {
            deps.message({
              title: '日期文件夹建不了',
              text: '标签路径下已有一个同名文件占着「' + M.dateFolderName(stamp) + '」这个名字，本次没有移动任何文件。',
              detail: '改名或删掉那个文件后重试。\n→ ' + tag.path,
            });
            return;
          }
          deps.message({
            title: '移动失败',
            text: '文件没有被移动。',
            detail: ((res && res.error) || '未知错误') + '\n→ ' + tag.path,
          });
          return;
        }

        var moved = Array.isArray(res.moved) ? res.moved.slice() : [];
        // overwritten 收的是「被回收的旧文件（目标绝对路径）」，与 moved 里的新文件同名，
        // 只用于汇总与提示；索引只按真正落位的新文件（moved）逐条追加，
        // 否则同一个文件会在 md 里出现两条一模一样的一级标题。
        var overwritten = Array.isArray(res.overwritten) ? res.overwritten.slice() : [];
        var split = M.resolveNameConflict(res.skipped || []);

        if (!overwrite && split.conflictCount) {
          // 先把已经移动成功的写进索引（文件已真实移动，不能丢记录）
          recordEntries(tag, moved, stamp).then(function (first) {
            var names = split.conflicts
              .slice(0, 5)
              .map(function (c) {
                return c.name;
              })
              .join('、');
            deps
              .confirm({
                title: '发现同名文件',
                message:
                  '目标目录里已有 ' +
                  split.conflictCount +
                  ' 个同名文件：' +
                  names +
                  (split.conflictCount > 5 ? ' 等' : '') +
                  '。\n覆盖会把旧文件移到系统回收站，再放入新文件；旧记录保留在工作台归档记录里。',
                confirmLabel: '覆盖并继续',
                cancelLabel: '跳过这些文件',
                danger: true,
              })
              .then(function (ok) {
                reportIndexFailure(first.failed);
                if (!ok) {
                  deps.render();
                  var cancelStats = statsOf(moved, overwritten, split.conflicts.concat(split.skipped));
                  deps.message({
                    title: '已跳过同名文件',
                    text: '同名文件未覆盖，仍在原处。' + cancelStats.text,
                  });
                  return;
                }
                overwriteConflicts(b, tag, split, first, { moved: moved, overwritten: overwritten }, stamp);
              });
          });
          return;
        }

        recordEntries(tag, moved, stamp).then(function (w) {
          deps.render();
          reportIndexFailure(w.failed);
          var stats = statsOf(moved, overwritten, split.skipped);
          deps.message({
            title: '归档完成',
            text: stats.text,
            detail: '→ ' + (res.targetDir || tag.path),
          });
        });
      },
      function (err) {
        deps.message({ title: '移动失败', text: (err && err.message) || '未知错误', detail: tag.path });
      }
    );
  }

  function overwriteConflicts(b, tag, split, first, done0, stamp) {
    var targets = split.conflicts.map(function (c) {
      return c.path;
    });
    Promise.resolve(b.moveFiles(tag.path, targets, moveOptions(tag, true, stamp))).then(
      function (res2) {
        if (!res2 || !res2.ok) {
          deps.message({
            title: '覆盖失败',
            text: '已移动的文件保留原样，同名文件未覆盖。',
            detail: ((res2 && res2.error) || '未知错误') + '\n' + targets.join('\n'),
          });
          deps.render();
          return;
        }
        var moved2 = Array.isArray(res2.moved) ? res2.moved.slice() : [];
        var overwritten2 = Array.isArray(res2.overwritten) ? res2.overwritten.slice() : [];
        var split2 = M.resolveNameConflict(res2.skipped || []);
        var before = done0 || { moved: [], overwritten: [] };

        recordEntries(tag, moved2, stamp).then(function (second) {
          deps.render();
          var failed = (first.failed || []).concat(second.failed || []);
          reportIndexFailure(failed);
          // 第二次真正搬移时又冒出来的同名（第一次探测没有）：必须并入「跳过」并点名，不能静默丢弃
          var late = split2.conflicts;
          var stats = statsOf(
            before.moved.concat(moved2),
            before.overwritten.concat(overwritten2),
            split2.skipped.concat(late, split.skipped)
          );
          var text = stats.text;
          if (late.length) {
            text +=
              '覆盖时又有 ' +
              late.length +
              ' 个同名文件出现，已跳过（未覆盖）：' +
              late
                .slice(0, 5)
                .map(function (c) {
                  return c.name;
                })
                .join('、') +
              (late.length > 5 ? ' 等' : '') +
              '。';
          }
          deps.message({
            title: '归档完成',
            text: text,
            detail: '→ ' + (res2.targetDir || tag.path),
          });
        });
      },
      function (err) {
        deps.message({ title: '覆盖失败', text: (err && err.message) || '未知错误', detail: tag.path });
        deps.render();
      }
    );
  }

  var API = {
    init: init,
    mount: mount,
    unmount: unmount,
    dropFiles: dropFiles,
  };

  root.WBDrop = API;
})(window);
