/**
 * 资料库 · 标准件视图小工具（纯渲染片段，UMD）
 * ---------------------------------------------------------------
 * 给标准件列表与收录/整理向导共用：按文件格式上色的文件清单、
 * 文件用途徽标、不合规类型短标签、规范说明弹窗内容。
 */
(function (root) {
  'use strict';
  var esc = (root.WBOverlay && root.WBOverlay.esc) || function (v) {
    return String(v === undefined || v === null ? '' : v).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  };

  var EXT_TONE = {
    catpart: '3d', stp: '3d', step: '3d', '3dxml': '3d',
    catdrawing: '2d', dwg: '2d', dxf: '2d',
    pdf: 'pdf',
    docx: 'doc', xlsx: 'doc', pptx: 'doc',
    txt: 'text', md: 'text',
    png: 'img', jpg: 'img', jpeg: 'img',
  };
  var TONE_LABEL = {
    '3d': '三维主数据', '2d': '二维图', pdf: 'PDF 文档', doc: 'Office 文档',
    text: '文本', img: '图片', other: '其他文件',
  };
  var ISSUE_LABEL = {
    'bad-name': '名称不合规',
    'bad-file': '文件类型不允许',
    'missing-main': '缺少三维主数据',
    'variant-mixed': '变体混放',
    'empty-part': '空文件夹',
    'nested-dir': '含子文件夹',
    'bad-category': '大类名不合规',
    'root-files': '根目录散落文件',
    'flat-files': '散落文件',
  };
  var KIND_TONE = { main: 'main', '说明': 'doc', '图纸': '2d', '检验': 'pdf', '图片': 'img', trash: 'trash' };
  var ISSUE_TONE = {
    'bad-name': 'amber', 'bad-file': 'red', 'missing-main': 'blue', 'variant-mixed': 'purple',
    'empty-part': 'gray', 'nested-dir': 'teal', 'bad-category': 'amber',
  };

  function extOf(name) {
    var s = String(name || '');
    var i = s.lastIndexOf('.');
    return i > 0 ? s.slice(i + 1).toLowerCase() : '';
  }
  function splitName(name) {
    var s = String(name || '');
    var i = s.lastIndexOf('.');
    if (i <= 0) return { base: s, ext: '' };
    return { base: s.slice(0, i), ext: s.slice(i) };
  }
  function toneOf(ext) {
    return EXT_TONE[String(ext || '').toLowerCase()] || 'other';
  }
  function fileChips(files) {
    var list = Array.isArray(files) ? files : [];
    if (!list.length) return '<span class="kn-muted">还没有文件</span>';
    return '<div class="std-files">' + list.map(function (f) {
      var name = typeof f === 'string' ? f : (f && f.name) || '';
      var ext = (typeof f === 'string' ? extOf(f) : (f && f.ext) || extOf(name));
      var tone = toneOf(ext);
      var parts = splitName(name);
      return '<span class="std-file ft-' + tone + '" title="' + esc(TONE_LABEL[tone] + ' · ' + name) + '">' +
        '<i class="std-file-dot"></i><span class="std-file-base">' + esc(parts.base) + '</span>' +
        '<span class="std-file-ext">' + esc(parts.ext) + '</span></span>';
    }).join('') + '</div>';
  }
  function kindBadge(kind) {
    var k = kind === 'main' ? 'main' : String(kind || '');
    var tone = KIND_TONE[k] || 'other';
    var label = k === 'main' ? '主数据' : k === 'trash' ? '移出' : (k || '资料');
    return '<span class="std-kind std-kind-' + tone + '">' + esc(label) + '</span>';
  }
  function issueLabel(type) {
    return ISSUE_LABEL[type] || '不合规';
  }
  function issueChips(types) {
    var seen = Object.create(null);
    var out = [];
    (types || []).forEach(function (t) {
      if (!t || seen[t]) return;
      seen[t] = true;
      out.push('<span class="std-issue-tag it-' + (ISSUE_TONE[t] || 'gray') + '">' + esc(issueLabel(t)) + '</span>');
    });
    return out.join('');
  }
  function variantChips(variants) {
    var list = (variants || []).filter(function (v) { return v && v.code; });
    if (!list.length) return '';
    return '<div class="std-variants"><span class="std-meta-label">变体</span>' + list.map(function (v, i) {
      return '<span class="std-variant tone-' + ((i % 4) + 1) + '">' + esc(v.code) +
        '<span class="std-variant-n">' + (v.files || []).length + '</span></span>';
    }).join('') + '</div>';
  }
  function rulesHtml() {
    return '<div class="std-rules">' +
      '<p class="std-rules-lead">标准件库固定为「大类 / 标准件」两层文件夹，下面这些规则用来保证库干净、文件名在 CATIA 里能正常打开。</p>' +
      '<div class="std-rules-group grp-name"><div class="std-rules-title">名称与文件夹</div><ul>' +
        '<li><b>标准件名</b>同时是文件夹名和主文件名：只用英文字母、数字、<code>_</code>、<code>-</code>、<code>+</code>，字母开头，2–40 个字符，统一大写，不能有中文或空格。</li>' +
        '<li><b>说明名</b>是给人看的中文名（例如「龙门卡扣」），只显示在工作台里，不写进文件夹或文件名。</li>' +
        '<li>大类、标准件文件夹里都不能直接放散落文件，也不能有子文件夹。</li>' +
      '</ul></div>' +
      '<div class="std-rules-group grp-file"><div class="std-rules-title">文件怎么放</div><ul>' +
        '<li>每个标准件至少有 <b>1 份三维主数据</b>（CATPart / stp / step / 3dxml），可另配二维图（CATDrawing / dwg / dxf）。</li>' +
        '<li><b>变体</b>：同一种卡扣的不同材料或状态不拆分文件夹，主数据命名为 <code>标准件名_变体代号.ext</code>（如 <code>SNAP_04_ABS.CATPart</code>、<code>SNAP_04_PC+ABS.CATPart</code>）。</li>' +
        '<li><b>附件</b>由整个标准件共用：<code>-说明</code>（pdf / docx / xlsx / txt / md）、<code>-图纸</code>（pdf）、<code>-检验</code>（pdf / docx / xlsx）、<code>-图片</code>（png / jpg / jpeg），多份时加序号。</li>' +
        '<li>不收录：子文件夹、压缩包、pptx、igs、CATProduct、脚本和临时文件。</li>' +
      '</ul></div>' +
      '<div class="std-rules-note">新标准件统一用「收录标准件」从任意位置收进来；已有标准件用「按规范整理」改名、换大类或重排变体。要给项目添加标准件参考，请到项目页右侧「项目参考」。</div>' +
    '</div>';
  }

  root.WBStandardPartsView = {
    extOf: extOf,
    toneOf: toneOf,
    fileChips: fileChips,
    kindBadge: kindBadge,
    issueLabel: issueLabel,
    issueChips: issueChips,
    variantChips: variantChips,
    rulesHtml: rulesHtml,
  };
})(typeof window !== 'undefined' ? window : null);
