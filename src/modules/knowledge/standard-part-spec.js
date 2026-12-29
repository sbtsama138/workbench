/**
 * 标准件库 · 存放规范（纯逻辑，UMD，Node 与渲染层共用）
 * ---------------------------------------------------------------
 * 规范见 docs/standard-parts-spec.md：
 *   - 两层文件夹：大类 / 标准件（文件夹名 = 标准件名 = CATIA 安全名）
 *   - 标准件名：只能 A-Z 0-9 _ - +，字母开头，2–40 字符，统一大写
 *   - 变体：标准件名_变体代号.扩展名（材料/状态，同标准件不拆文件夹）
 *   - 文件：三维主数据、二维图（可带变体）+ 标准件级附件（-说明/-图纸/-检验/-图片）
 *   - 其它文件 / 子文件夹 / 不符合命名均为不合规
 */
(function (root, factory) {
  'use strict';
  var api = factory();
  if (root) root.WBStandardPartSpec = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : null, function () {
  'use strict';

  var EXT_3D = ['catpart', 'stp', 'step', '3dxml'];
  var EXT_2D = ['catdrawing', 'dwg', 'dxf'];
  var ATTACH_KINDS = ['说明', '图纸', '检验', '图片'];
  var ATTACH_EXT = {
    说明: ['pdf', 'docx', 'xlsx', 'txt', 'md'],
    图纸: ['pdf'],
    检验: ['pdf', 'docx', 'xlsx'],
    图片: ['png', 'jpg', 'jpeg'],
  };
  var ALL_EXT = EXT_3D.concat(EXT_2D).concat(['pdf', 'docx', 'xlsx', 'txt', 'md', 'png', 'jpg', 'jpeg']);
  var IGNORED = /^(thumbs\.db|desktop\.ini|\.ds_store)$/i;
  var RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;
  var CATEGORY_BANNED = ['新建文件夹', '其他', '杂项', '未分类', '待整理', '临时', '未分组'];
  var MAX_PART_NAME = 40;
  var MAX_VARIANT = 20;
  var MAX_ALIAS = 40;
  var MAX_CATEGORY = 20;

  function str(v) {
    return v === undefined || v === null ? '' : String(v).trim();
  }
  function extOf(fileName) {
    var s = String(fileName || '');
    var i = s.lastIndexOf('.');
    return i > 0 ? s.slice(i + 1).toLowerCase() : '';
  }
  function baseName(fileName) {
    var s = String(fileName || '');
    var i = s.lastIndexOf('.');
    return i > 0 ? s.slice(0, i) : s;
  }
  function isIgnoredName(name) {
    var s = String(name || '');
    return !s || s.charAt(0) === '.' || IGNORED.test(s) || /^~\$/.test(s);
  }
  function inList(list, v) {
    return list.indexOf(v) !== -1;
  }
  function normPartName(raw) {
    return str(raw).toUpperCase();
  }
  function normVariant(raw) {
    return str(raw).toUpperCase();
  }

  /** 大类名称校验（错误信息或空串） */
  function categoryNameError(raw) {
    var s = str(raw);
    if (!s) return '请填写大类名称';
    if (s.length < 2) return '大类名称至少 2 个字';
    if (s.length > MAX_CATEGORY) return '大类名称不能超过 ' + MAX_CATEGORY + ' 个字';
    if (/[\\/:*?"<>|\u0000-\u001f]/.test(s)) return '大类名称不能包含 \\ / : * ? " < > | 等字符';
    if (/[. ]$/.test(s) || s.charAt(0) === '.') return '大类名称不能以点或空格开头/结尾';
    if (RESERVED.test(s)) return '大类名称与 Windows 保留名冲突';
    if (CATEGORY_BANNED.indexOf(s) !== -1) return '大类名称不能叫「' + s + '」，请用有意义的分类名';
    return '';
  }

  /** 标准件名（文件夹名/主数据文件名）校验；必须符合 CATIA 文件命名规范 */
  function partNameError(raw) {
    var s = normPartName(raw);
    if (!s) return '请填写标准件名';
    if (s.length < 2) return '标准件名至少 2 个字符';
    if (s.length > MAX_PART_NAME) return '标准件名不能超过 ' + MAX_PART_NAME + ' 个字符';
    if (!/^[A-Z][A-Z0-9_+-]*$/.test(s)) {
      return '标准件名只能使用英文字母、数字、下划线 _、连字符 - 和加号 +，必须以字母开头（不能有中文或空格）';
    }
    if (/[_+-]$/.test(s)) return '标准件名不能以 _、- 或 + 结尾';
    if (RESERVED.test(s)) return '标准件名与 Windows 保留名冲突';
    return '';
  }

  /** 变体代号校验（材料/状态） */
  function variantError(raw) {
    var s = normVariant(raw);
    if (!s) return '请填写变体代号（材料或状态）';
    if (s.length > MAX_VARIANT) return '变体代号不能超过 ' + MAX_VARIANT + ' 个字符';
    if (!/^[A-Z][A-Z0-9_+]*$/.test(s)) return '变体代号只能使用英文字母、数字、下划线和加号，必须以字母开头';
    if (/[_+]$/.test(s)) return '变体代号不能以下划线或加号结尾';
    return '';
  }

  function aliasError(raw) {
    var s = str(raw);
    if (s.length > MAX_ALIAS) return '说明名不能超过 ' + MAX_ALIAS + ' 个字';
    return '';
  }

  /** 把来源文件名/文件夹名转写成建议的 CATIA 安全名（空格转 _、非法字符转 _、转大写、截 40 字） */
  function suggestName(raw) {
    var s = str(raw).toUpperCase();
    s = s.replace(/\s+/g, '_').replace(/[^A-Z0-9_+-]/g, '_');
    s = s.replace(/_+/g, '_').replace(/^[_-]+|[_-]+$/g, '');
    if (!s) return '';
    if (!/^[A-Z]/.test(s)) s = 'P_' + s.replace(/^[^A-Z0-9]+/, '');
    return s.slice(0, MAX_PART_NAME).replace(/[_+-]+$/, '');
  }

  function mainExt(ext) {
    if (inList(EXT_3D, ext)) return 'main3d';
    if (inList(EXT_2D, ext)) return 'main2d';
    return '';
  }

  /**
   * 解析标准件文件夹里的一个文件名。
   * 返回 { valid:true, no, ext, kind:'main3d'|'main2d'|'attach', variant, text, suffix, index }
   * 或 { valid:false, name, ext, reason }
   */
  function parsePartFile(folderName, fileName) {
    var name = String(fileName || '');
    var ext = extOf(name);
    var base = baseName(name);
    var F = normPartName(folderName);
    if (isIgnoredName(name)) return { valid: false, name: name, ext: ext, reason: '系统文件或隐藏文件', ignored: true };
    var b = base.toUpperCase();
    if (!F) return { valid: false, name: name, ext: ext, reason: '标准件文件夹名无效' };

    // 附件：标准件名-用途[序号].扩展名
    if (b === F || b.indexOf(F + '-') === 0) {
      var tail = b === F ? '' : base.slice(F.length + 1);
      var m = /^(说明|图纸|检验|图片)(\d*)$/.exec(tail);
      if (m) {
        var kind = m[1];
        var num = m[2] || '';
        if (num === '1' || (num && num.charAt(0) === '0')) {
          return { valid: false, name: name, ext: ext, reason: '附件序号从 2 开始（第一份不加序号）' };
        }
        if (!inList(ATTACH_EXT[kind], ext)) {
          return { valid: false, name: name, ext: ext, reason: '「-' + kind + '」不能使用 .' + (ext || '无扩展名') + ' 文件' };
        }
        return { valid: true, name: name, ext: ext, kind: 'attach', text: kind, suffix: kind, index: num ? parseInt(num, 10) : 1, variant: '' };
      }
    }

    // 主数据 / 二维图：标准件名[ _变体 ].扩展名
    var isMainExt = !!mainExt(ext);
    if (!(b === F || b.indexOf(F + '_') === 0)) {
      if (!isMainExt) return { valid: false, name: name, ext: ext, reason: '文件类型不允许放入标准件库' };
      if (!inList(ALL_EXT, ext)) return { valid: false, name: name, ext: ext, reason: '文件类型不允许放入标准件库' };
      return { valid: false, name: name, ext: ext, reason: '主数据文件名要以标准件名开头（可带 _变体代号 或 -说明 等用途）' };
    }
    var variant = '';
    if (b !== F) {
      variant = base.slice(F.length + 1).toUpperCase();
      var verr = variantError(variant);
      if (verr) return { valid: false, name: name, ext: ext, reason: verr };
    }
    if (!isMainExt) {
      if (b.indexOf(F + '-') === 0) return { valid: false, name: name, ext: ext, reason: '用途后缀只支持 -说明 / -图纸 / -检验 / -图片' };
      return { valid: false, name: name, ext: ext, reason: '主数据 / 二维图不能使用 .' + (ext || '无扩展名') + ' 文件' };
    }
    return { valid: true, name: name, ext: ext, kind: mainExt(ext), variant: variant, text: '', suffix: '', index: 0 };
  }

  /**
   * 检查一个标准件文件夹（不含子文件夹处理，scan 另行报 nested-dir）。
   * @param {string} folderName 标准件文件夹名
   * @param {string[]} fileNames 顶层可见文件名（不含 .wb-part-id / 系统文件）
   * @returns {{compliant:boolean, issues:Array, files:Array, mains:Array, attaches:Array, variants:Array, has3d:boolean}}
   */
  function analyzePart(folderName, fileNames) {
    var names = Array.isArray(fileNames) ? fileNames : [];
    var issues = [];
    var name = normPartName(folderName);
    var nerr = partNameError(folderName);
    if (nerr) issues.push({ type: 'bad-name', message: nerr, files: [] });
    else if (folderName !== name) issues.push({ type: 'bad-name', message: '标准件名需要统一大写：' + name, files: [] });

    var files = [];
    var badFiles = [];
    names.forEach(function (fn) {
      if (isIgnoredName(fn)) return;
      var p = parsePartFile(folderName, fn);
      files.push(p);
      if (!p.valid) badFiles.push({ name: fn, reason: p.reason });
    });
    if (badFiles.length) {
      issues.push({
        type: 'bad-file',
        message: badFiles.length + ' 个文件不符合规范：' + badFiles.slice(0, 3).map(function (x) { return x.name + '（' + x.reason + '）'; }).join('；') + (badFiles.length > 3 ? ' 等' : ''),
        files: badFiles,
      });
    }
    var mains = files.filter(function (f) { return f.valid && (f.kind === 'main3d' || f.kind === 'main2d'); });
    var attaches = files.filter(function (f) { return f.valid && f.kind === 'attach'; });
    var has3d = mains.some(function (f) { return f.kind === 'main3d'; });
    if (!names.length) {
      issues.push({ type: 'empty-part', message: '空的标准件文件夹', files: [] });
    } else if (!has3d) {
      issues.push({ type: 'missing-main', message: '缺少三维主数据（CATPart / stp / step / 3dxml 至少 1 份）', files: [] });
    }
    var variantSet = mains.filter(function (f) { return f.variant; });
    var bare = mains.filter(function (f) { return !f.variant; });
    if (variantSet.length && bare.length) {
      issues.push({ type: 'variant-mixed', message: '有变体的标准件里，所有主数据都要带 _变体代号（不能有的带、有的不带）', files: bare.map(function (f) { return f.name; }) });
    }
    var byVar = Object.create(null);
    var variants = [];
    mains.forEach(function (f) {
      var k = f.variant || '__NONE__';
      if (!byVar[k]) {
        byVar[k] = { code: f.variant || '', files: [], exts: [] };
        variants.push(byVar[k]);
      }
      byVar[k].files.push(f.name);
      if (byVar[k].exts.indexOf(f.ext) === -1) byVar[k].exts.push(f.ext);
    });
    return {
      compliant: issues.length === 0,
      issues: issues,
      files: files,
      badFiles: badFiles,
      mains: mains,
      attaches: attaches,
      variants: variants,
      has3d: has3d,
    };
  }

  /** 给原始主数据文件名算变体建议（从共同前缀提取标准件名） */
  function suggestFromMainFiles(fileNames) {
    var names = (Array.isArray(fileNames) ? fileNames : []).filter(function (n) {
      return inList(EXT_3D, extOf(n)) || inList(EXT_2D, extOf(n));
    });
    var groups = [];
    var byKey = Object.create(null);
    names.forEach(function (fn) {
      var rawBase = baseName(fn);
      var normBase = rawBase.toUpperCase().replace(/\s+/g, '_').replace(/[^A-Z0-9_+-]/g, '_').replace(/_+/g, '_').replace(/^[_-]+|[_-]+$/g, '');
      var key = normBase || ('FILE_' + groups.length);
      if (!byKey[key]) {
        byKey[key] = { key: key, normBase: normBase, rawBase: rawBase, files: [], exts: [], variant: '' };
        groups.push(byKey[key]);
      }
      byKey[key].files.push(fn);
      var e = extOf(fn);
      if (byKey[key].exts.indexOf(e) === -1) byKey[key].exts.push(e);
    });
    var uniq = groups.map(function (g) { return g.normBase; }).filter(Boolean);
    var distinct = uniq.filter(function (b, i) { return uniq.indexOf(b) === i; });
    function toks(s) { return String(s || '').split('_').filter(Boolean); }
    var common = [];
    if (distinct.length === 1) {
      var ts = toks(distinct[0]);
      if (ts.length >= 2 && /^\d/.test(ts[1])) common = ts.slice(0, 2);
      else common = ts;
    } else if (distinct.length > 1) {
      common = toks(distinct[0]);
      distinct.slice(1).forEach(function (b) {
        var t = toks(b);
        var i = 0;
        while (i < common.length && i < t.length && common[i] === t[i]) i++;
        common = common.slice(0, i);
      });
    }
    var name = common.join('_').replace(/[_-]+$/, '');
    var invalid = name ? partNameError(name) : '';
    if (invalid) name = '';
    groups.forEach(function (g) {
      if (!name) {
        g.variant = '';
      } else if (g.normBase === name) {
        g.variant = '';
      } else if (g.normBase.indexOf(name + '_') === 0) {
        g.variant = g.normBase.slice(name.length + 1);
      } else {
        g.variant = '';
      }
    });
    var variantMode = groups.length > 1 || groups.some(function (g) { return !!g.variant; });
    return { name: name, groups: groups, variantMode: variantMode };
  }

  /** 附件用途建议（按扩展名与文件名关键词） */
  function suggestAttachKind(fileName) {
    var ext = extOf(fileName);
    if (inList(ATTACH_EXT['图片'], ext)) return '图片';
    if (ext === 'pdf') {
      if (/检验|试验|报告|inspection|test/i.test(fileName)) return '检验';
      if (/说明|规格|设计|spec|description/i.test(fileName)) return '说明';
      return '图纸';
    }
    if (inList(ATTACH_EXT['说明'], ext)) return '说明';
    return '';
  }

  function targetMainName(partName, variant, ext) {
    return normPartName(partName) + (variant ? '_' + normVariant(variant) : '') + '.' + ext;
  }
  function targetAttachName(partName, kind, index, ext) {
    return normPartName(partName) + '-' + kind + (index > 1 ? String(index) : '') + '.' + ext;
  }

  return {
    EXT_3D: EXT_3D,
    EXT_2D: EXT_2D,
    ALL_EXT: ALL_EXT,
    ATTACH_KINDS: ATTACH_KINDS,
    ATTACH_EXT: ATTACH_EXT,
    MAX_PART_NAME: MAX_PART_NAME,
    MAX_VARIANT: MAX_VARIANT,
    MAX_ALIAS: MAX_ALIAS,
    IGNORED: IGNORED,
    isIgnoredName: isIgnoredName,
    extOf: extOf,
    baseName: baseName,
    normPartName: normPartName,
    normVariant: normVariant,
    categoryNameError: categoryNameError,
    partNameError: partNameError,
    variantError: variantError,
    aliasError: aliasError,
    suggestName: suggestName,
    mainExt: mainExt,
    parsePartFile: parsePartFile,
    analyzePart: analyzePart,
    suggestFromMainFiles: suggestFromMainFiles,
    suggestAttachKind: suggestAttachKind,
    targetMainName: targetMainName,
    targetAttachName: targetAttachName,
  };
});
