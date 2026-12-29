/**
 * 资料库 · 标准件界面（列表、待整理、收录/整理入口）
 * ---------------------------------------------------------------
 * 负责「资料库」页标准件栏：选/换文件夹、扫描结果、规范检查、搜索过滤，
 * 并按项目参考实时显示「被这些项目使用」。
 * 新标准件统一走「收录标准件」向导；已有标准件可「按规范整理」「补充文件」；
 * 项目关联仍只在项目页右侧「项目参考」里添加。
 */
(function (root) {
  'use strict';
  var esc = root.WBOverlay.esc;
  var O = root.WBOverlay;
  var KM = root.WBKnowledgeModel;
  var View = root.WBStandardPartsView;

  function keyOf(cat, name) {
    return String(cat || '').toLowerCase() + '|' + String(name || '').toLowerCase();
  }
  function sepOf(p) {
    return String(p || '').indexOf('/') !== -1 && String(p || '').indexOf('\\') === -1 ? '/' : '\\';
  }
  function partPath(rootPath, cat, name) {
    var sep = sepOf(rootPath);
    return String(rootPath || '').replace(/[\\/]+$/, '') + sep + cat + (cat ? sep + name : '');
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
    var pendingAlias = null;
    var Wizard = root.WBStandardPartsWizard;

    function cfg() {
      var b = bridge || root.WBKnowledgeBridge;
      return (b && typeof b.getState === 'function' && b.getState().config) || {};
    }
    function rootPath() { return cfg().standardPartsPath || ''; }
    function data() {
      var d = storage && storage.get ? storage.get() : null;
      return d || {};
    }
    function render() { rerender(); }
    function scheduleRender() { setTimeout(render, 0); }
    function regOf(cat, name, code) {
      var list = data().standardParts || [];
      for (var i = 0; i < list.length; i++) {
        var it = list[i];
        if (!it) continue;
        if (code && it.code === code) return it;
        if (keyOf(it.category, it.name) === keyOf(cat, name)) return it;
      }
      return null;
    }
    function aliasOf(part, cat) {
      var r = regOf(cat, part.name, part.code);
      return (r && r.alias) || '';
    }
    function applyPendingAlias() {
      var a = pendingAlias;
      pendingAlias = null;
      var RR = root.WBRefRegistry;
      if (!a || !a.alias || !RR || !storage) return Promise.resolve();
      return Promise.resolve(storage.update(function (draft) {
        RR.setStandardAlias(draft, a, a.alias);
      }, { source: 'library:std-alias' })).then(scheduleRender, function () {});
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
            var after = null;
            if (typeof D.onScan === 'function') {
              try { after = D.onScan(res); } catch (_) {}
            }
            Promise.resolve(after).then(function () {
              return applyPendingAlias();
            }, function () {});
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
    function reset() { scan = null; scannedPath = ''; loading = false; error = ''; }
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
      return '<div class="kn-std-linked"><span class="kn-std-linked-label">被这些项目使用：</span>' + esc(links.map(function (x) { return x.projectName; }).join('、')) + '</div>';
    }
    function partHtml(part, catName, links) {
      var files = part.files || [];
      var alias = aliasOf(part, catName);
      var variants = (part.variants || []).filter(function (v) { return v && v.code; });
      var search = [catName, part.name, alias, part.code || '', files.map(function (f) { return f.name; }).join(' '), (links || []).map(function (x) { return x.projectName; }).join(' ')].join(' ').toLowerCase();
      var bad = part.compliant === false;
      return (
        '<div class="kn-std-part' + (bad ? ' is-bad' : '') + (part.empty ? ' is-empty' : '') + '" data-std-search="' + esc(search) + '">' +
          '<div class="kn-std-part-main">' +
            '<div class="kn-std-part-name">' +
              '<span class="std-part-title">' + esc(part.name) + '</span>' +
              (alias ? '<span class="std-alias">（' + esc(alias) + '）</span>' : '') +
              (part.code ? '<span class="std-code">' + esc(part.code) + '</span>' : '') +
              (bad ? '<span class="kn-std-bad">待整理</span>' : '') +
            '</div>' +
            View.fileChips(files) +
            View.variantChips(variants) +
            linkedNamesHtml(links) +
          '</div>' +
          '<div class="kn-std-part-acts">' +
            '<button class="btn btn-sm ' + (bad ? 'btn-tone-amber is-solid' : 'btn-tone-amber') + '" type="button" data-std-act="fix-part" data-cat="' + esc(catName) + '" data-name="' + esc(part.name) + '">' + (bad ? '按规范整理…' : '更名 / 换大类…') + '</button>' +
            '<button class="btn btn-sm btn-tone-teal" type="button" data-std-act="add-files" data-cat="' + esc(catName) + '" data-name="' + esc(part.name) + '">补充文件…</button>' +
            '<button class="btn btn-sm btn-tone-purple" type="button" data-std-act="open-part-folder" data-cat="' + esc(catName) + '" data-name="' + esc(part.name) + '">打开</button>' +
          '</div>' +
        '</div>'
      );
    }
    function issueHtml(issue, idx) {
      if (issue._idx !== undefined) idx = issue._idx;
      var type = issue.type;
      var label = '';
      var chips = '';
      var action = '';
      if (type === 'root-files') {
        label = '标准件库根目录';
        chips = '<span class="std-issue-tag it-amber">散落文件 ' + (issue.files || []).length + '</span>';
      } else if (type === 'flat-files') {
        label = issue.sourceCategory || '';
        chips = '<span class="std-issue-tag it-amber">散落文件 ' + (issue.files || []).length + '</span>';
      } else if (type === 'bad-category') {
        label = '大类「' + (issue.category || '') + '」';
        chips = '<span class="std-issue-tag it-amber">大类名不合规</span>';
      } else if (type === 'nested-dir') {
        label = (issue.category ? issue.category + ' / ' : '') + issue.name;
        chips = '<span class="std-issue-tag it-teal">含子文件夹</span>';
      } else if (issue.partIssue && issue.name) {
        label = (issue.category ? issue.category + ' / ' : '') + issue.name;
        chips = View.issueChips(issue._types && issue._types.length ? issue._types : [type]);
      } else {
        label = issue.category || issue.name || '';
        chips = '<span class="std-issue-tag it-' + (type === 'bad-name' ? 'amber' : 'gray') + '">' + esc(View.issueLabel(type)) + '</span>';
      }
      if (type === 'root-files' || type === 'flat-files') {
        action = '<button class="btn btn-sm btn-tone-teal is-solid" type="button" data-std-act="intake-issue" data-issue="' + idx + '">收录为标准件…</button>';
      } else if (type === 'nested-dir') {
        action = '<button class="btn btn-sm btn-tone-amber" type="button" data-std-act="flatten" data-issue="' + idx + '">把文件移到本层</button>';
      } else if (issue.partIssue && type === 'empty-part') {
        action = '<button class="btn btn-sm btn-tone-amber" type="button" data-std-act="trash-empty" data-cat="' + esc(issue.category) + '" data-name="' + esc(issue.name) + '">移出空文件夹</button>';
      } else if (issue.partIssue && issue.name) {
        action = '<button class="btn btn-sm btn-tone-amber" type="button" data-std-act="fix-part" data-cat="' + esc(issue.category) + '" data-name="' + esc(issue.name) + '">查看并整理…</button>';
      }
      return (
        '<div class="kn-std-issue" data-issue-type="' + esc(type) + '">' +
          '<div class="kn-std-issue-main"><span class="kn-std-issue-name">' + esc(label) + '</span><span class="std-issue-tags">' + chips + '</span></div>' + action +
        '</div>'
      );
    }
    function missingLinksHtml(linksByKey) {
      if (!scan) return '';
      var valid = Object.create(null);
      (scan.categories || []).forEach(function (c) {
        (c.parts || []).forEach(function (p) { valid[keyOf(c.name, p.name)] = true; });
      });
      var missing = [];
      Object.keys(linksByKey).forEach(function (k) {
        if (valid[k]) return;
        linksByKey[k].forEach(function (l) {
          missing.push(l.projectName + ' → ' + k.split('|')[0] + ' / ' + k.split('|')[1]);
        });
      });
      if (!missing.length) return '';
      return '<div class="kn-warn is-error">以下项目参考的标准件在库里找不到了（可能被改名或移动）：' + esc(missing.join('；')) + '。可到项目页右侧「项目参考」里移除或重新选择。</div>';
    }
    function groupIssues(issues) {
      var out = [];
      var byPart = Object.create(null);
      (issues || []).forEach(function (it, idx) {
        if (it && it.partIssue && it.type !== 'nested-dir' && it.name) {
          var key = String(it.category).toLowerCase() + '|' + String(it.name).toLowerCase();
          if (byPart[key]) {
            byPart[key]._msgs.push(it.message || '');
            byPart[key]._types.push(it.type);
            byPart[key].message = byPart[key]._msgs.join('；');
            return;
          }
          var copy = Object.assign({}, it, { _idx: idx, _msgs: [it.message || ''], _types: [it.type] });
          byPart[key] = copy;
          out.push(copy);
        } else {
          out.push(Object.assign({}, it, { _idx: idx }));
        }
      });
      return out;
    }
    function renderHtml() {
      var p = rootPath();
      var head =
        '<div class="kn-card-head kn-std-head">' +
          '<div><div class="kn-std-title-row"><h3 class="kn-card-title">标准件</h3>' +
            '<button class="std-rules-link" type="button" data-std-act="show-rules">规范说明</button></div>' +
            '<div class="kn-muted">大类 / 标准件 两层；加参考请到项目页右侧「项目参考」。</div></div>' +
          '<div class="kn-std-head-acts">' +
            (p ? '<button class="btn btn-sm btn-primary" type="button" data-std-act="intake">收录标准件…</button>' : '') +
            (p ? '<button class="btn btn-sm btn-tone-purple" type="button" data-std-act="open-root">打开文件夹</button>' : '') +
            (p ? '<button class="btn btn-sm btn-tone-teal" type="button" data-std-act="refresh">刷新</button>' : '') +
            (p ? '<button class="btn btn-sm btn-tone-green" type="button" data-std-act="create-category">新建大类</button>' : '') +
            '<button class="btn btn-sm btn-tone-amber' + (p ? '' : ' is-solid') + '" type="button" data-std-act="choose-dir">' + (p ? '更换文件夹' : '选择标准件文件夹') + '</button>' +
          '</div>' +
        '</div>';
      if (!p) {
        return '<section class="kn-card kn-std">' + head +
          '<div class="kn-std-setup">先选择本机存放标准件的文件夹。选好后点「收录标准件」从任意位置收录文件；要把标准件加到某个项目，请到项目页右侧的「项目参考」里添加。</div>' +
        '</section>';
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
      (scan.warnings || []).forEach(function (w) { body += '<div class="kn-warn">' + esc(w) + '</div>'; });
      var linksByKey = linkMap();
      body += missingLinksHtml(linksByKey);
      var issues = scan.issues || [];
      var displayIssues = groupIssues(issues);
      if (displayIssues.length) {
        body +=
          '<div class="kn-std-issues">' +
            '<div class="kn-std-issues-head"><span class="kn-std-issues-title"><i class="std-issue-dot"></i>' + displayIssues.length + ' 项待整理</span>' +
            '<span class="kn-std-issues-hint">点右侧按钮查看原因并处理</span></div>' +
            displayIssues.map(issueHtml).join('') +
          '</div>';
      }
      var cats = scan.categories || [];
      var badCount = 0;
      cats.forEach(function (c) { (c.parts || []).forEach(function (pt) { if (pt.compliant === false) badCount++; }); });
      body +=
        '<div class="kn-std-summary">' +
          '<span class="kn-muted">共 ' + scan.totalCategories + ' 个大类 · ' + scan.totalParts + ' 个标准件 · ' + scan.totalFiles + ' 个文件' + (badCount ? ' · 待整理 ' + badCount : '') + '</span>' +
          (scan.totalParts > 6 ? '<input class="kn-std-search" type="search" placeholder="搜索大类 / 标准件 / 说明名 / 编号 / 项目" spellcheck="false" aria-label="搜索标准件" value="' + esc(lastQuery) + '">' : '') +
        '</div>';
      if (!cats.length) {
        body += '<div class="kn-empty">还没有大类。点右上角「收录标准件」会自动建大类并放好文件；也可以先点「新建大类」。</div>';
      } else {
        var catHtml = cats.map(function (c, ci) {
          var partsHtml = c.parts.length
            ? c.parts.map(function (part) { return partHtml(part, c.name, linksByKey[keyOf(c.name, part.name)]); }).join('')
            : '<div class="kn-empty">暂无标准件。点右上角「收录标准件」收录第一个标准件。</div>';
          return (
            '<div class="kn-std-cat tone-' + ((ci % 4) + 1) + '">' +
              '<div class="kn-std-cat-head"><span class="kn-std-cat-name">' + esc(c.name) + '</span>' +
              '<span class="std-cat-count">' + c.parts.length + ' 个标准件</span></div>' +
              '<div class="kn-std-parts">' + partsHtml + '</div>' +
            '</div>'
          );
        }).join('');
        body += '<div class="kn-std-cats">' + catHtml + '</div>';
      }
      return '<section class="kn-card kn-std">' + head + body + '</section>';
    }
    var lastQuery = '';

    function categories() {
      return ((scan && scan.categories) || []).map(function (c) { return c.name; });
    }
    function afterChange(res) {
      if (res && res.alias) pendingAlias = { code: res.code || '', category: res.category, name: res.name, alias: res.alias };
      refresh();
    }
    function openIntake(extra) {
      if (!Wizard) { msg('功能未就绪', '请重启工作台后再试。'); return; }
      if (!rootPath()) return;
      Wizard.openIntake(Object.assign({ bridge: bridge, categories: categories(), onDone: afterChange }, extra || {}));
    }
    function findPart(cat, name) {
      var cats = (scan && scan.categories) || [];
      for (var i = 0; i < cats.length; i++) {
        if (cats[i].name !== cat) continue;
        var ps = cats[i].parts || [];
        for (var j = 0; j < ps.length; j++) if (ps[j].name === name) return ps[j];
      }
      return null;
    }
    function openFix(cat, name) {
      if (!Wizard) { msg('功能未就绪', '请重启工作台后再试。'); return; }
      var part = findPart(cat, name);
      if (!part) { refresh(); return; }
      Wizard.openFix({ bridge: bridge, storage: storage, scan: scan, part: part, onDone: afterChange });
    }
    function showRules() {
      if (!O || !O.ui || !View) return;
      var box = document.createElement('div');
      box.innerHTML = View.rulesHtml();
      var dlg = O.ui.openDialog({
        title: '标准件规范说明',
        body: box,
        width: 600,
        footer: [{ label: '知道了', primary: true, onClick: function () { dlg.close(); } }],
      });
    }
    function issuePaths(issue) {
      var root = rootPath();
      var base = issue.source === 'root' ? root : partPath(root, issue.sourceCategory, '');
      base = String(base).replace(/[\\/]+$/, '');
      var sep = sepOf(root);
      return (issue.files || []).map(function (f) { return base + sep + f; });
    }

    var dialogs = root.WBKnowledgeStandardDialogs
      ? root.WBKnowledgeStandardDialogs.create({
          bridge: bridge,
          storage: storage,
          rerender: rerender,
          onChanged: function () { refresh(); },
        })
      : null;
    function openDir(path) { if (dialogs) dialogs.openDir(path); }
    function chooseDir() {
      bridge.pickStandardDir().then(function (res) {
        if (!res || !res.ok) {
          if (res && !res.canceled) msg('无法选择文件夹', errorText(res, '选择失败'));
          return;
        }
        bridge.saveStandardDir(res.path).then(function (saved) {
          if (!saved || !saved.ok) { msg('保存失败', errorText(saved, '无法保存标准件库文件夹')); return; }
          reset();
          refresh();
        });
      });
    }
    function trashEmpty(cat, name) {
      var full = partPath(rootPath(), cat, name);
      O.ui.confirm({
        title: '移出空文件夹',
        message: '把空的标准件文件夹「' + cat + ' / ' + name + '」移到系统回收站？里面没有文件，编号记录会在下次核对时标记缺失。',
        confirmLabel: '移到回收站',
        danger: true,
      }).then(function (yes) {
        if (!yes) return;
        Promise.resolve(bridge.trashStandardPath(full)).then(function (res) {
          if (!res || !res.ok) msg('移出失败', errorText(res, '移出失败'));
          refresh();
        });
      });
    }
    function handleClick(e) {
      var node = e.target && e.target.closest ? e.target.closest('[data-std-act]') : null;
      if (!node) return false;
      var act = node.getAttribute('data-std-act');
      if (act === 'choose-dir') chooseDir();
      else if (act === 'open-root') openDir(rootPath());
      else if (act === 'refresh') refresh();
      else if (act === 'intake') openIntake({});
      else if (act === 'show-rules') showRules();
      else if (act === 'create-category') { if (dialogs) dialogs.chooseCategory(); }
      else if (act === 'intake-issue') {
        var idx = Number(node.getAttribute('data-issue'));
        var issue = scan && scan.issues ? scan.issues[idx] : null;
        if (!issue) return true;
        openIntake({ initialPaths: issuePaths(issue), category: issue.sourceCategory || '', name: '' });
      } else if (act === 'flatten') {
        var idx2 = Number(node.getAttribute('data-issue'));
        var is2 = scan && scan.issues ? scan.issues[idx2] : null;
        if (!is2) return true;
        O.ui.confirm({
          title: '整理标准件文件夹',
          message: '把「' + is2.category + ' / ' + is2.name + '」里面子文件夹的文件移到标准件文件夹本层（不覆盖同名文件），可以吗？',
          confirmLabel: '移到本层',
        }).then(function (yes) {
          if (!yes) return;
          bridge.flattenStandardPart({ category: is2.category, part: is2.name }).then(function (res) {
            if (!res || !res.ok) msg('整理失败', errorText(res, '整理失败'));
            refresh();
          });
        });
      } else if (act === 'fix-part') {
        openFix(node.getAttribute('data-cat') || '', node.getAttribute('data-name') || '');
      } else if (act === 'add-files') {
        var cat = node.getAttribute('data-cat') || '';
        var nm = node.getAttribute('data-name') || '';
        var part = findPart(cat, nm);
        var reg = regOf(cat, nm, part ? part.code : '');
        openIntake({ category: cat, name: nm, alias: (reg && reg.alias) || '', conflictMode: 'supplement', title: '补充文件到 ' + nm, submitLabel: '补充' });
      } else if (act === 'trash-empty') {
        trashEmpty(node.getAttribute('data-cat') || '', node.getAttribute('data-name') || '');
      } else if (act === 'open-part-folder') {
        openDir(partPath(rootPath(), node.getAttribute('data-cat') || '', node.getAttribute('data-name') || ''));
      } else return false;
      return true;
    }
    function handleInput(e) {
      var node = e.target;
      if (!node || !node.classList || !node.classList.contains('kn-std-search')) return;
      var q = (lastQuery = String(node.value || '').trim().toLowerCase());
      var card = node.closest('.kn-std');
      if (!card) return;
      Array.prototype.forEach.call(card.querySelectorAll('.kn-std-part'), function (row) {
        row.hidden = !!q && (row.getAttribute('data-std-search') || '').indexOf(q) === -1;
      });
      Array.prototype.forEach.call(card.querySelectorAll('.kn-std-cat'), function (cat) {
        var any = Array.prototype.some.call(cat.querySelectorAll('.kn-std-part'), function (row) { return !row.hidden; });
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
      stats: function () {
        if (!scan) return null;
        return { categories: scan.totalCategories || 0, parts: scan.totalParts || 0 };
      },
      getScan: function () { return scan; },
    };
  }
  root.WBKnowledgeStandardUI = { create: create };
})(window);
