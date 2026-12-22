/**
 * 知识库 · 标准件库界面与操作
 * ---------------------------------------------------------------
 * 负责知识库页「标准件库」卡片：选文件夹、扫描结果、合规提醒、工作台内整理、
 * 搜索过滤与「关联到项目」快速建双链。
 * 只读/整理都走 knowledge-bridge → 主进程（lib/standard-parts.js）；关联写入走
 * WBProjectRefDialogs.addStandardRef（内部仍是 storage.update）。
 */
(function (root) {
  'use strict';
  var O = root.WBOverlay;
  var KM = root.WBKnowledgeModel;

  function esc(v) {
    return String(v === undefined || v === null ? '' : v).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  }
  function keyOf(cat, name) {
    return String(cat || '').toLowerCase() + '|' + String(name || '').toLowerCase();
  }
  function sepOf(p) {
    return String(p || '').indexOf('/') !== -1 && String(p || '').indexOf('\\') === -1 ? '/' : '\\';
  }
  function partPath(rootPath, cat, name) {
    return String(rootPath || '').replace(/[\\/]+$/, '') + sepOf(rootPath) + cat + sepOf(rootPath) + name;
  }
  function msg(title, text) {
    if (O && O.ui) O.ui.message({ title: title, text: text || '' });
  }
  function errorText(res, fallback) {
    return (res && res.error) || fallback || '操作失败';
  }

  function create(deps) {
    var D = deps || {};
    var bridge = D.bridge;
    var storage = D.storage;
    var rerender = typeof D.rerender === 'function' ? D.rerender : function () {};
    var scan = null;
    var scannedPath = '';
    var loading = false;
    var error = '';

    function cfg() {
      var b = bridge || root.WBKnowledgeBridge;
      return (b && typeof b.getState === 'function' && b.getState().config) || {};
    }
    function rootPath() {
      return cfg().standardPartsPath || '';
    }
    function data() {
      var d = storage && storage.get ? storage.get() : null;
      return d || {};
    }
    function render() {
      rerender();
    }
    function scheduleRender() {
      setTimeout(render, 0);
    }

    function refresh() {
      var p = rootPath();
      scannedPath = p;
      error = '';
      if (!p) {
        scan = null;
        loading = false;
        scheduleRender();
        return Promise.resolve({ ok: false, empty: true });
      }
      loading = true;
      scheduleRender();
      return Promise.resolve(bridge.scanStandardParts()).then(
        function (res) {
          loading = false;
          if (res && res.ok) {
            scan = res;
            error = '';
          } else {
            scan = null;
            error = errorText(res, '扫描标准件库失败');
          }
          scheduleRender();
          return res || { ok: false };
        },
        function (err) {
          loading = false;
          scan = null;
          error = (err && err.message) || '扫描标准件库失败';
          scheduleRender();
          return { ok: false, error: error };
        }
      );
    }

    function reset() {
      scan = null;
      scannedPath = '';
      loading = false;
      error = '';
    }

    function ensureLoaded() {
      var p = rootPath();
      if (p && !loading && scannedPath !== p) refresh();
      if (!p && scan) reset();
    }

    function linkMap() {
      var map = Object.create(null);
      var list = Array.isArray(data().projects) ? data().projects : [];
      list.forEach(function (p) {
        if (!p || !p.id) return;
        (KM ? KM.refsOf(p) : []).forEach(function (r) {
          if (!r || r.kind !== 'standard') return;
          var k = keyOf(r.category, r.name);
          if (!map[k]) map[k] = [];
          map[k].push({ projectId: p.id, projectName: p.name || '未命名项目', note: r.note || '' });
        });
      });
      return map;
    }

    function linkedNamesHtml(links) {
      if (!links || !links.length) return '';
      var names = links.map(function (x) {
        return x.projectName;
      });
      return '<div class="kn-std-linked"><span class="kn-std-linked-label">已关联：</span>' + esc(names.join('、')) + '</div>';
    }

    function partHtml(part, catName, links) {
      var files = part.files || [];
      var fileText = files.length
        ? files.length + ' 个文件：' + files.map(function (f) { return f.name; }).join('、')
        : '还没有文件';
      var extText = [];
      files.forEach(function (f) {
        if (f.ext && extText.indexOf(f.ext.toUpperCase()) === -1) extText.push(f.ext.toUpperCase());
      });
      var search = [catName, part.name, files.map(function (f) { return f.name; }).join(' '), (links || []).map(function (x) { return x.projectName; }).join(' ')].join(' ').toLowerCase();
      return (
        '<div class="kn-std-part' + (part.empty ? ' is-empty' : '') + '" data-std-search="' + esc(search) + '">' +
          '<div class="kn-std-part-main">' +
            '<div class="kn-std-part-name">' + esc(part.name) +
              (extText.length ? ' <span class="kn-std-ext">' + esc(extText.join(' / ')) + '</span>' : '') +
            '</div>' +
            '<div class="kn-std-part-sub" title="' + esc(files.map(function (f) { return f.name; }).join('\n')) + '">' + esc(fileText) + '</div>' +
            linkedNamesHtml(links) +
          '</div>' +
          '<div class="kn-std-part-acts">' +
            '<button class="btn btn-sm" type="button" data-std-act="link" data-cat="' + esc(catName) + '" data-name="' + esc(part.name) + '">关联到项目</button>' +
            '<button class="btn btn-sm" type="button" data-std-act="open-part-folder" data-cat="' + esc(catName) + '" data-name="' + esc(part.name) + '">打开所在文件夹</button>' +
          '</div>' +
        '</div>'
      );
    }

    function issueHtml(issue, idx) {
      var text = '';
      if (issue.type === 'root-files') {
        text = '库根目录直接放着文件：' + issue.files.join('、') + '；同名不同格式会归成一个标准件。';
      } else if (issue.type === 'flat-files') {
        text = '大类「' + issue.sourceCategory + '」下面散落着文件：' + issue.files.join('、') + '。';
      } else if (issue.type === 'nested-dir') {
        text = '标准件「' + issue.category + ' / ' + issue.name + '」里面有子文件夹：' + (issue.subDirs || []).join('、') + '。';
      }
      var action =
        issue.type === 'nested-dir'
          ? '<button class="btn btn-sm" type="button" data-std-act="flatten" data-issue="' + idx + '">把文件移到本层</button>'
          : '<button class="btn btn-sm btn-primary" type="button" data-std-act="organize" data-issue="' + idx + '">整理成标准件…</button>';
      return (
        '<div class="kn-std-issue" data-issue-type="' + esc(issue.type) + '">' +
          '<div class="kn-std-issue-text">' + esc(text) + '</div>' +
          action +
        '</div>'
      );
    }

    function missingLinksHtml(linksByKey) {
      if (!scan) return '';
      var valid = Object.create(null);
      (scan.categories || []).forEach(function (c) {
        (c.parts || []).forEach(function (p) {
          valid[keyOf(c.name, p.name)] = true;
        });
      });
      var missing = [];
      Object.keys(linksByKey).forEach(function (k) {
        if (valid[k]) return;
        linksByKey[k].forEach(function (l) {
          missing.push(l.projectName + ' → ' + k.split('|')[0] + ' / ' + k.split('|')[1]);
        });
      });
      if (!missing.length) return '';
      return (
        '<div class="kn-warn is-error">以下项目关联的标准件在库里找不到了（可能被改名或移动）：' +
          esc(missing.join('；')) + '。可到项目管理页右侧「参考」抽屉移除或从上面重新关联。</div>'
      );
    }

    function renderHtml() {
      var p = rootPath();
      var head =
        '<div class="kn-card-head kn-std-head">' +
          '<div><h3 class="kn-card-title">标准件库</h3>' +
          '<div class="kn-muted">按「大类 / 标准件文件夹」两层存放；一个标准件一个文件夹，里面放同名 CATPart、CATDrawing、PDF 等。</div></div>' +
          '<div class="kn-std-head-acts">' +
            (p ? '<button class="btn btn-sm" type="button" data-std-act="open-root">打开文件夹</button>' : '') +
            (p ? '<button class="btn btn-sm" type="button" data-std-act="refresh">刷新</button>' : '') +
            (p ? '<button class="btn btn-sm" type="button" data-std-act="create-category">新建大类</button>' : '') +
            '<button class="btn btn-sm' + (p ? '' : ' btn-primary') + '" type="button" data-std-act="choose-dir">' + (p ? '更换文件夹' : '选择标准件文件夹') + '</button>' +
          '</div>' +
        '</div>';

      if (!p) {
        return (
          '<section class="kn-card kn-std">' + head +
            '<div class="kn-std-setup">先选择本机存放标准件的文件夹。选好后在工作台里新建大类、整理不合规的文件，并把标准件关联到项目，Obsidian 会自动生成双向链接。</div>' +
          '</section>'
        );
      }

      var body = '<div class="kn-status-line"><span class="kn-label">标准件文件夹</span><code class="kn-path">' + esc(p) + '</code></div>';
      if (error) body += '<div class="kn-warn is-error">' + esc(error) + '</div>';
      if (loading && !scan) {
        body += '<div class="kn-empty">正在读取标准件库…</div>';
        return '<section class="kn-card kn-std">' + head + body + '</section>';
      }
      if (!scan) {
        body += '<div class="kn-empty">还没有读取到标准件库内容，点右上角「刷新」重试。</div>';
        return '<section class="kn-card kn-std">' + head + body + '</section>';
      }
      (scan.warnings || []).forEach(function (w) {
        body += '<div class="kn-warn">' + esc(w) + '</div>';
      });
      var linksByKey = linkMap();
      body += missingLinksHtml(linksByKey);

      var issues = scan.issues || [];
      if (issues.length) {
        body +=
          '<div class="kn-std-issues">' +
            '<div class="kn-std-issues-title">有 ' + issues.length + ' 处存放不合规，在工作台里整理一下就行（不会删除或覆盖文件）</div>' +
            issues.map(issueHtml).join('') +
          '</div>';
      }

      var cats = scan.categories || [];
      body +=
        '<div class="kn-std-summary">' +
          '<span class="kn-muted">共 ' + scan.totalCategories + ' 个大类 · ' + scan.totalParts + ' 个标准件 · ' + scan.totalFiles + ' 个文件</span>' +
          (scan.totalParts > 6 ? '<input class="kn-std-search" type="search" placeholder="搜索大类 / 标准件 / 已关联项目" spellcheck="false" aria-label="搜索标准件">' : '') +
        '</div>';

      if (!cats.length) {
        body += '<div class="kn-empty">还没有大类。点右上角「新建大类」创建第一个大类，再把文件放进去。</div>';
      } else {
        var catHtml = cats
          .map(function (c) {
            var partsHtml = c.parts.length
              ? c.parts
                  .map(function (part) {
                    return partHtml(part, c.name, linksByKey[keyOf(c.name, part.name)]);
                  })
                  .join('')
              : '<div class="kn-empty">暂无标准件。点「新建大类」后，可在文件夹里建立标准件文件夹，再回来刷新。</div>';
            return (
              '<div class="kn-std-cat">' +
                '<div class="kn-std-cat-head"><span class="kn-std-cat-name">' + esc(c.name) + '</span>' +
                '<span class="kn-muted">' + c.parts.length + ' 个标准件</span></div>' +
                '<div class="kn-std-parts">' + partsHtml + '</div>' +
              '</div>'
            );
          })
          .join('');
        body += '<div class="kn-std-cats">' + catHtml + '</div>';
      }
      return '<section class="kn-card kn-std">' + head + body + '</section>';
    }

    var dialogs = root.WBKnowledgeStandardDialogs
      ? root.WBKnowledgeStandardDialogs.create({
          bridge: bridge,
          storage: storage,
          rerender: rerender,
          onChanged: function () {
            refresh();
          },
        })
      : null;
    function openDir(path) {
      if (dialogs) dialogs.openDir(path);
    }

    function handleClick(e) {
      var node = e.target && e.target.closest ? e.target.closest('[data-std-act]') : null;
      if (!node) return false;
      var act = node.getAttribute('data-std-act');
      if (act === 'choose-dir') {
        bridge.pickStandardDir().then(function (res) {
          if (!res || !res.ok) {
            if (res && !res.canceled) msg('无法选择文件夹', errorText(res, '选择失败'));
            return;
          }
          bridge.saveStandardDir(res.path).then(function (saved) {
            if (!saved || !saved.ok) {
              msg('保存失败', errorText(saved, '无法保存标准件库文件夹'));
              return;
            }
            reset();
            refresh();
          });
        });
      } else if (act === 'open-root') {
        openDir(rootPath());
      } else if (act === 'refresh') {
        refresh();
      } else if (act === 'create-category') {
        if (dialogs) dialogs.chooseCategory();
      } else if (act === 'organize') {
        var idx = Number(node.getAttribute('data-issue'));
        if (dialogs) dialogs.organize(scan && scan.issues ? scan.issues[idx] : null, scan);
      } else if (act === 'flatten') {
        var idx2 = Number(node.getAttribute('data-issue'));
        var issue = scan && scan.issues ? scan.issues[idx2] : null;
        if (!issue) return true;
        O.ui
          .confirm({
            title: '整理标准件文件夹',
            message: '把「' + issue.category + ' / ' + issue.name + '」里面子文件夹的文件移到标准件文件夹本层（不覆盖同名文件），可以吗？',
            confirmLabel: '移到本层',
          })
          .then(function (yes) {
            if (!yes) return;
            bridge.flattenStandardPart({ category: issue.category, part: issue.name }).then(function (res) {
              if (!res || !res.ok) msg('整理失败', errorText(res, '整理失败'));
              refresh();
            });
          });
      } else if (act === 'link') {
        if (dialogs) dialogs.associate(node.getAttribute('data-cat') || '', node.getAttribute('data-name') || '');
      } else if (act === 'open-part-folder') {
        openDir(partPath(rootPath(), node.getAttribute('data-cat') || '', node.getAttribute('data-name') || ''));
      } else {
        return false;
      }
      return true;
    }

    function handleInput(e) {
      var node = e.target;
      if (!node || !node.classList || !node.classList.contains('kn-std-search')) return;
      var q = String(node.value || '').trim().toLowerCase();
      var card = node.closest('.kn-std');
      if (!card) return;
      var parts = card.querySelectorAll('.kn-std-part');
      Array.prototype.forEach.call(parts, function (row) {
        var hit = !q || (row.getAttribute('data-std-search') || '').indexOf(q) !== -1;
        row.hidden = !hit;
      });
      var cats = card.querySelectorAll('.kn-std-cat');
      Array.prototype.forEach.call(cats, function (cat) {
        var any = Array.prototype.some.call(cat.querySelectorAll('.kn-std-part'), function (row) {
          return !row.hidden;
        });
        cat.hidden = !!q && !any;
      });
    }

    return {
      renderHtml: renderHtml,
      refresh: refresh,
      ensureLoaded: ensureLoaded,
      reset: reset,
      handleClick: handleClick,
      handleInput: handleInput,
    };
  }

  root.WBKnowledgeStandardUI = { create: create };
})(window);
