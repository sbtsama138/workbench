/**
 * 记忆宫殿 · 项目索引页（纯函数，Node 可 require）
 * ---------------------------------------------------------------
 * 把数据库里的项目结构（版块 / 标签）与文件档案库（文件、当前版本、状态、文件关联）
 * 合成一张只读的「项目索引」页：给人看清单、知道每个文件在哪一版；不复制文件正文与版本副本。
 */
(function (root, factory) {
  'use strict';
  var api = factory();
  if (root) root.WBKnowledgeIndex = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : null, function () {
  'use strict';

  var REF_LABELS = { based: '基于', reference: '引用', deliver: '交付给', supersede: '替代' };

  function oneLine(v) {
    return String(v === undefined || v === null ? '' : v).replace(/[\r\n]+/g, ' ').trim();
  }
  function assetLabel(a) {
    return oneLine((a && a.name) || '未命名文件');
  }
  function refLag(assets, ref) {
    if (!ref || ref.type === 'deliver' || ref.mode === 'latest' || !ref.to) return 0;
    var target = assets[ref.to];
    if (!target) return 0;
    return Math.max(0, (target.current || 1) - (ref.toVersion || 0));
  }

  function structureLines(p) {
    var sections = Array.isArray(p && p.sections) ? p.sections.filter(function (s) { return s && (s.name || s.id); }) : [];
    var tags = Array.isArray(p && p.tags) ? p.tags.filter(function (t) { return t && (t.name || t.index || t.path); }) : [];
    var order = Array.isArray(p && p.sectionOrder) ? p.sectionOrder : [];
    var sorted = sections.slice().sort(function (a, b) {
      var ia = order.indexOf(a.id);
      var ib = order.indexOf(b.id);
      if (ia === -1 && ib === -1) return 0;
      if (ia === -1) return 1;
      if (ib === -1) return -1;
      return ia - ib;
    });
    var lines = [];
    var known = Object.create(null);
    sorted.forEach(function (s) {
      known[s.id] = true;
      lines.push('- **版块：' + (oneLine(s.name) || '未命名版块') + '**');
      tags.filter(function (t) { return t.section === s.id; }).forEach(function (t) {
        lines.push('  - 标签：' + (oneLine(t.name) || '未命名标签') +
          (t.index ? '（索引 `' + oneLine(t.index) + '`）' : '') +
          (t.path ? ' → `' + oneLine(t.path) + '`' : ''));
      });
    });
    var orphans = tags.filter(function (t) { return !t.section || !known[t.section]; });
    if (orphans.length) {
      lines.push('- **未归入版块的标签**');
      orphans.forEach(function (t) {
        lines.push('  - 标签：' + (oneLine(t.name) || '未命名标签') +
          (t.index ? '（索引 `' + oneLine(t.index) + '`）' : '') +
          (t.path ? ' → `' + oneLine(t.path) + '`' : ''));
      });
    }
    if (!lines.length) lines.push('暂无版块与标签');
    return lines;
  }

  function buildProjectIndexNote(project, info, ctx, assetsState) {
    var p = project || {};
    var name = oneLine(p.name) || '未命名项目';
    var state = assetsState && typeof assetsState === 'object' ? assetsState : {};
    var assets = state.assets && typeof state.assets === 'object' ? state.assets : {};
    var refs = Array.isArray(state.refs) ? state.refs : [];
    var mine = Object.keys(assets).map(function (k) { return assets[k]; }).filter(function (a) {
      return a && a.projectId === p.id;
    });
    mine.sort(function (a, b) {
      var ra = String(a.relPath || a.path || a.name || '').toLowerCase();
      var rb = String(b.relPath || b.path || b.name || '').toLowerCase();
      return ra < rb ? -1 : ra > rb ? 1 : 0;
    });

    var lines = [
      ctx.frontmatter({
        类型: '项目索引',
        项目: name,
        项目ID: p.id,
      }),
      '# ' + name + ' - 项目索引',
      '',
      '> 此页由工作台自动生成，在这里修改会被覆盖；要写心得请到「我的笔记」。',
      '',
      '返回 ' + ctx.wikilink(info.pageKey, name) + ' · ' + ctx.workbenchLink(p.id) +
        ' · 升版 / 取回 / 文件关联请在「资料库 · 项目文件」里操作',
      '',
      '## 目录结构',
      '',
      '- 项目根目录：' + (oneLine(p.rootPath) ? '`' + oneLine(p.rootPath) + '`' : '未设置'),
      '',
    ];

    structureLines(p).forEach(function (l) { lines.push(l); });

    var logs = Array.isArray(p.archiveLog) ? p.archiveLog.slice() : [];
    lines.push('', '## 归档记录', '');
    if (!logs.length) lines.push('暂无归档记录（在项目管理里把文件拖到标签上会自动记一条）。');
    else {
      logs.sort(function (a, b) { return String((b && b.at) || '').localeCompare(String((a && a.at) || '')); });
      logs.slice(0, 30).forEach(function (e) {
        if (!e) return;
        var who = oneLine(e.tagName || e.index || '') || '未命名标签';
        var where = oneLine(e.path || '');
        lines.push('- ' + (oneLine(e.at) || '—') + ' · ' + who + ' · ' + (oneLine(e.fileName) || '未命名文件') + (where ? '（`' + where + '`）' : ''));
      });
      if (logs.length > 30) lines.push('- 还有 ' + (logs.length - 30) + ' 条较早的记录（在项目管理里点标签「查看历史」看全部）');
    }

    lines.push('', '## 文件与版本', '');
    if (!mine.length) {
      lines.push('暂无已建档文件（可在工作台「资料库 · 项目文件」里扫描项目目录）。');
    } else {
      lines.push('| 文件 | 位置 | 当前版本 | 状态 |', '| --- | --- | --- | --- |');
      mine.forEach(function (a) {
        var flags = [];
        if (a.dirty) flags.push('有改动（待升版）');
        if (a.missing) flags.push('文件不在原位置');
        var where = oneLine(a.relPath || a.path || '');
        lines.push('| ' + assetLabel(a) + ' | ' + (where ? '`' + where + '`' : '—') + ' | v' + (a.current || 1) +
          '（共 ' + ((a.versions && a.versions.length) || 1) + ' 版） | ' + (flags.length ? flags.join('、') : '正常') + ' |');
      });
    }

    lines.push('', '## 文件关联', '');
    var rows = refs.filter(function (r) {
      if (!r) return false;
      var from = assets[r.from];
      var to = r.to ? assets[r.to] : null;
      return (from && from.projectId === p.id) || (to && to.projectId === p.id);
    });
    if (!rows.length) {
      lines.push('还没有文件关联。');
    } else {
      rows.forEach(function (r) {
        var from = assets[r.from];
        var label = REF_LABELS[r.type] || r.type || '关联';
        var targetText = r.type === 'deliver'
          ? oneLine(r.targetLabel || '未填写对象')
          : r.to && assets[r.to] ? assetLabel(assets[r.to]) : '（文件已删除）';
        var extra = '';
        if (r.type !== 'deliver' && r.to && assets[r.to]) {
          var lag = refLag(assets, r);
          extra = r.mode === 'latest' ? '（跟最新版）' : '（钉在 v' + (r.toVersion || 1) + (lag > 0 ? '，落后 ' + lag + ' 版' : '') + '）';
        }
        lines.push('- ' + assetLabel(from) + ' — **' + label + '** → ' + targetText + extra +
          (r.note ? ' · 说明：' + oneLine(r.note) : ''));
      });
    }
    lines.push('');
    return lines.join('\n') + '\n';
  }

  return {
    REF_LABELS: REF_LABELS,
    buildProjectIndexNote: buildProjectIndexNote,
  };
});
