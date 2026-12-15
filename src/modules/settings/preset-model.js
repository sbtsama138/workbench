/**
 * 新建项目预设 · 纯逻辑层
 * ---------------------------------------------------------------
 * 不依赖 DOM，可直接在 Node 下 require 做自检：
 *   const NP = require('./src/modules/settings/preset-model');
 * 同时挂到 window.WBNewProjectPresetModel 供渲染层使用。
 *
 * 只放「校验 / 清洗 / 展开」三件事：
 *   - 校验在保存设置、弹窗提交时用，拦非法字段与全预设跨版块重复的 pathKey+索引名
 *   - 清洗在读取 settings 与展开前用，手改坏的数据跳过超限/非法项，不产生坏数据
 *   - 展开在新建项目时用，路径一律经 WBProjectModel.joinPath 逐段拼，避免混合斜杠
 * 版本块名 / 标签字段规则复用 project/model.js，不在这里复制第二套正则。
 */
(function (root) {
  'use strict';

  var M = root && root.WBProjectModel ? root.WBProjectModel : null;
  if (!M && typeof require === 'function') M = require('../project/model');

  var SECTION_MAX = 50;
  var TAG_MAX = 2000;
  var PATH_MAX = 1024;
  var SECTION_NAME_MAX = (M && M.SECTION_NAME_MAX) || 10;
  var TAG_NAME_MAX = 40;
  var INDEX_RE = (M && M.INDEX_NAME_RE) || /^[A-Za-z0-9_-]+$/;

  function trim(value) {
    if (typeof value === 'string') return value.trim();
    return value === undefined || value === null ? '' : String(value).trim();
  }

  /** 相对路径统一正斜杠存储；模板 dirs 已是正斜杠，比较前必须同口径 */
  function cleanRelPath(value) {
    return trim(value).replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  }

  /** 无模板目录时的基本防线：相对路径、长度不超限、不能跳出项目根 */
  function safeRel(p) {
    if (!p || p.length > PATH_MAX) return false;
    if (p.charAt(0) === '/' || /^[A-Za-z]:/.test(p)) return false;
    return p.split('/').every(function (seg) {
      return !!seg && seg !== '.' && seg !== '..';
    });
  }

  /** 相对路径比较键：正斜杠 + 小写（Windows 大小写不敏感，模板目录与标签路径同口径） */
  function pathKey(value) {
    return M.pathKey(cleanRelPath(value));
  }

  /** 目录列表一次性归一成比较键集合，供逐标签校验/清洗 O(1) 命中（避免每标签重扫 dirs） */
  function dirKeySet(dirs) {
    if (!Array.isArray(dirs)) return null;
    var set = Object.create(null);
    for (var i = 0; i < dirs.length; i++) set[pathKey(dirs[i])] = true;
    return set;
  }

  function inTemplateSet(p, set, key) {
    if (!safeRel(p)) return false;
    if (!set) return true;
    return !!set[key !== undefined ? key : pathKey(p)];
  }

  function inTemplate(p, dirs) {
    return inTemplateSet(p, dirKeySet(dirs));
  }

  function defaultPreset() {
    return { sections: [] };
  }

  function countTags(preset) {
    var sections = preset && Array.isArray(preset.sections) ? preset.sections : [];
    var total = 0;
    sections.forEach(function (sec) {
      if (sec && Array.isArray(sec.tags)) total += sec.tags.length;
    });
    return total;
  }

  function clonePreset(src) {
    var sections = src && Array.isArray(src.sections) ? src.sections : [];
    return {
      sections: sections.map(function (sec) {
        var tags = sec && Array.isArray(sec.tags) ? sec.tags : [];
        return {
          name: sec && typeof sec.name === 'string' ? sec.name : '',
          dateFolder: !!(sec && sec.dateFolder),
          tags: tags.map(function (t) {
            return {
              name: t && typeof t.name === 'string' ? t.name : '',
              index: t && typeof t.index === 'string' ? t.index : '',
              path: t && typeof t.path === 'string' ? t.path : '',
            };
          }),
        };
      }),
    };
  }

  /**
   * 读取 / 展开前的清洗：非法字段、重复版块名、模板里不存在的路径、重复的
   * pathKey+索引名、超限项一律跳过（保留先出现的项），返回全新对象。
   * dirs 不传（例如主题层只读标题）时只做相对路径基本校验；传数组时必须在模板内。
   */
  function normalizePreset(raw, dirs) {
    var out = { sections: [] };
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
    var list = Array.isArray(raw.sections) ? raw.sections : [];
    var seenNames = Object.create(null);
    var seenKeys = Object.create(null);
    var totalTags = 0;
    var dirSet = dirKeySet(dirs);

    for (var i = 0; i < list.length; i++) {
      if (out.sections.length >= SECTION_MAX) break;
      var src = list[i];
      if (!src || typeof src !== 'object' || Array.isArray(src)) continue;
      var name = trim(src.name);
      if (!name || name.length > SECTION_NAME_MAX || seenNames[name]) continue;
      var sec = { name: name, dateFolder: !!src.dateFolder, tags: [] };
      var tagList = Array.isArray(src.tags) ? src.tags : [];

      for (var j = 0; j < tagList.length; j++) {
        if (totalTags >= TAG_MAX) break;
        var t = tagList[j];
        if (!t || typeof t !== 'object' || Array.isArray(t)) continue;
        var tname = trim(t.name);
        var index = trim(t.index);
        var rel = cleanRelPath(t.path);
        if (!tname || tname.length > TAG_NAME_MAX) continue;
        if (!index || !INDEX_RE.test(index)) continue;
        if (!rel || rel.length > PATH_MAX) continue;
        if (dirSet ? !inTemplateSet(rel, dirSet) : !safeRel(rel)) continue;
        var key = tagKey(rel, index);
        if (seenKeys[key]) continue;
        seenKeys[key] = true;
        sec.tags.push({ name: tname, index: index, path: rel });
        totalTags++;
      }
      seenNames[name] = true;
      out.sections.push(sec);
    }
    return out;
  }

  function otherSectionNames(preset, index) {
    var list = preset && Array.isArray(preset.sections) ? preset.sections : [];
    var names = [];
    list.forEach(function (sec, i) {
      if (i !== index && sec && typeof sec.name === 'string') names.push(sec.name);
    });
    return names;
  }

  /** 版块名称校验：沿用 WBProjectModel.validateSectionInput，只把「本项目」改成「预设内」 */
  function validateSection(preset, input, index) {
    var res = M.validateSectionInput(input, otherSectionNames(preset, index));
    if (res.errors && res.errors.name && res.errors.name.indexOf('本项目已有同名版块') !== -1) {
      res.errors.name = '预设内已有同名版块，请换一个名字';
    }
    res.ok = Object.keys(res.errors).length === 0;
    return res;
  }

  /** 重复判定键：'<pathKey>|<索引名>'（路径大小写不敏感、索引名 trim），normalizePreset 与校验共用这一口径 */
  function tagKey(path, index) {
    return M.pathKey(cleanRelPath(path)) + '|' + trim(index);
  }

  function hasDuplicateKey(preset, value, except) {
    var sections = preset && Array.isArray(preset.sections) ? preset.sections : [];
    var key = tagKey(value.path, value.index);
    for (var i = 0; i < sections.length; i++) {
      var tags = sections[i] && Array.isArray(sections[i].tags) ? sections[i].tags : [];
      for (var j = 0; j < tags.length; j++) {
        if (except && except.section === i && except.tag === j) continue;
        var t = tags[j];
        if (!t || typeof t !== 'object') continue;
        if (tagKey(t.path, t.index) === key) return true;
      }
    }
    return false;
  }

  /** 一次遍历数出全预设每个 '<pathKey>|<索引名>' 出现几次，供 validatePreset 把重复判定从 O(n²) 降到 O(n) */
  function countTagKeys(preset) {
    var counts = Object.create(null);
    var sections = preset && Array.isArray(preset.sections) ? preset.sections : [];
    for (var i = 0; i < sections.length; i++) {
      var tags = sections[i] && Array.isArray(sections[i].tags) ? sections[i].tags : [];
      for (var j = 0; j < tags.length; j++) {
        var t = tags[j];
        if (!t || typeof t !== 'object') continue;
        var key = tagKey(t.path, t.index);
        counts[key] = (counts[key] || 0) + 1;
      }
    }
    return counts;
  }

  /**
   * 标签校验：先沿用 validateTagInput（名称≤40、索引名正则、path 必填），
   * 再补预设专属规则：路径≤1024 且在模板 dirs 内、全预设跨版块 path+index 不重复。
   * opts: { dirs: string[], except: { section:number, tag:number }, isDuplicate?: (value)=>boolean }。
   * isDuplicate 缺省逐项扫描 preset（hasDuplicateKey）；validatePreset 传基于一次性计数的判定。
   */
  function validateTag(preset, input, opts) {
    var o = opts || {};
    var check = M.validateTagInput(input);
    var value = { name: check.value.name, index: check.value.index, path: cleanRelPath(check.value.path) };
    var dirSet = o.dirSet !== undefined ? o.dirSet : dirKeySet(o.dirs);
    var pkey = pathKey(value.path);
    if (!check.errors.path) {
      if (value.path.length > PATH_MAX) check.errors.path = '路径最多 ' + PATH_MAX + ' 个字符';
      else if (dirSet && !inTemplateSet(value.path, dirSet, pkey)) check.errors.path = '只能选择标准目录树模板中的目录';
      else if (!safeRel(value.path)) check.errors.path = '路径必须是标准目录树模板中的相对路径';
    }
    if (!check.errors.index) {
      var key = pkey + '|' + value.index;
      var dup = typeof o.isDuplicate === 'function' ? o.isDuplicate(value, key) : hasDuplicateKey(preset, value, o.except);
      if (dup) check.errors.index = '同一路径下的索引名称不能重复（含其它版块）';
    }
    check.ok = Object.keys(check.errors).length === 0;
    check.value = value;
    return check;
  }

  /**
   * 保存前整份预设校验（弹窗里已逐项拦截，这里兜底手改 / 超限 / 跨版块重复）。
   * @returns {{ok:boolean, errors:Array<{scope:string, section:number, tag:number, field:string, message:string}>}}
   */
  function validatePreset(preset, dirs) {
    var errors = [];
    if (!preset || typeof preset !== 'object' || !Array.isArray(preset.sections)) {
      errors.push({ scope: 'preset', section: -1, tag: -1, field: 'sections', message: '预设结构不合法' });
      return { ok: false, errors: errors };
    }
    var sections = preset.sections;
    if (sections.length > SECTION_MAX) {
      errors.push({ scope: 'preset', section: -1, tag: -1, field: 'sections', message: '版块数量不能超过 ' + SECTION_MAX + ' 个' });
    }
    var total = 0;
    var overReported = false;
    // 先一次遍历统计每个 '<pathKey>|<索引名>' 出现次数；每个标签判重复只查表 O(1)，整体 O(n)
    var keyCounts = countTagKeys(preset);
    var dirSet = dirKeySet(dirs);
    sections.forEach(function (sec, i) {
      var s = sec && typeof sec === 'object' ? sec : {};
      var sc = validateSection(preset, { name: s.name }, i);
      if (!sc.ok) {
        errors.push({ scope: 'section', section: i, tag: -1, field: 'name', message: sc.errors.name || '版块名称不合法' });
      }
      var tags = Array.isArray(s.tags) ? s.tags : [];
      tags.forEach(function (t, j) {
        total++;
        if (total > TAG_MAX) {
          if (!overReported) {
            overReported = true;
            errors.push({ scope: 'preset', section: -1, tag: -1, field: 'tags', message: '标签总数不能超过 ' + TAG_MAX + ' 个' });
          }
          return;
        }
        // 对象标签自身在计数表里占 1（self=1），计数 > 1 才说明「除自己外」还有同 key；
        // 非对象标签不进计数表（self=0）——与 hasDuplicateKey 的 except 排除自身口径一致
        var self = t && typeof t === 'object' ? 1 : 0;
        var tc = validateTag(preset, t, {
          dirs: dirs,
          dirSet: dirSet,
          except: { section: i, tag: j },
          isDuplicate: function (value, key) {
            return (keyCounts[key !== undefined ? key : tagKey(value.path, value.index)] || 0) > self;
          },
        });
        if (!tc.ok) {
          var field = tc.errors.name ? 'name' : tc.errors.index ? 'index' : 'path';
          errors.push({
            scope: 'tag',
            section: i,
            tag: j,
            field: field,
            message: tc.errors[field] || '标签不合法',
          });
        }
      });
    });
    return { ok: errors.length === 0, errors: errors };
  }

  function joinRel(projectRoot, rel) {
    return String(rel)
      .split('/')
      .reduce(function (acc, part) {
        return M.joinPath(acc, part);
      }, String(projectRoot || ''));
  }

  /**
   * 展开预设为可写进项目的 sections / tags：id 现取（sec_* / tag_*），
   * 标签路径由项目根 + 相对路径逐段拼接（与主进程同一反斜杠口径）。
   * opts: { projectRoot, uid, now, dirs }
   */
  function expandPreset(preset, opts) {
    var o = opts || {};
    var uid = typeof o.uid === 'function' ? o.uid : function (p) { return p + '_x'; };
    var now = o.now === undefined ? Date.now() : o.now;
    var cleaned = normalizePreset(preset, o.dirs);
    var sections = [];
    var tags = [];
    cleaned.sections.forEach(function (sec) {
      var sid = uid('sec');
      sections.push({ id: sid, name: sec.name, dateFolder: !!sec.dateFolder });
      sec.tags.forEach(function (t) {
        tags.push({
          id: uid('tag'),
          section: sid,
          name: t.name,
          index: t.index,
          path: joinRel(o.projectRoot, t.path),
          createdAt: now,
        });
      });
    });
    return { sections: sections, tags: tags };
  }

  var API = {
    SECTION_MAX: SECTION_MAX,
    TAG_MAX: TAG_MAX,
    PATH_MAX: PATH_MAX,
    SECTION_NAME_MAX: SECTION_NAME_MAX,
    TAG_NAME_MAX: TAG_NAME_MAX,
    defaultPreset: defaultPreset,
    pathKey: pathKey,
    countTags: countTags,
    clonePreset: clonePreset,
    normalizePreset: normalizePreset,
    validateSection: validateSection,
    validateTag: validateTag,
    validatePreset: validatePreset,
    expandPreset: expandPreset,
  };

  if (root) root.WBNewProjectPresetModel = API;
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
})(typeof window !== 'undefined' ? window : null);
