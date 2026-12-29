/**
 * 外部参考 / 标准件统一登记（纯逻辑，UMD，Node 与渲染层共用）
 * ---------------------------------------------------------------
 * 存在 workbench-data.json 顶层（不进 validateShape、不升版本，缺省由 store.migrate 补齐）：
 *   data.standardParts = [{ id, code:'SP-0001', category, name, alias, pending, missing, createdAt }]
 *   data.externalRefs  = [{ id, code:'EX-0001', name, customer, path, note, createdAt }]
 * 项目参考 refs 补 refId 指向登记记录，不再只靠名字文本匹配：
 *   - 旧参考迁移时自动归并登记，同名同主机厂同路径合并成一条；
 *   - 标准件库里找不到对应文件夹的旧参考标 pending（待确认）；
 *   - 标准件文件夹里放隐藏识别文件（.wb-part-id，一行编号），改名/换库位置后靠编号认回。
 */
(function (root, factory) {
  'use strict';
  var api = factory();
  if (root) root.WBRefRegistry = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : null, function () {
  'use strict';

  function str(v, max) {
    var s = v === undefined || v === null ? '' : String(v).trim();
    return max && s.length > max ? s.slice(0, max) : s;
  }
  function normPath(p) {
    return str(p).replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
  }
  function keyCatName(category, name) {
    return (str(category) + '|' + str(name)).toLowerCase();
  }
  function keyExternal(name, customer, path) {
    return (str(customer) + '|' + str(name) + '|' + normPath(path)).toLowerCase();
  }
  function maxNum(list, re) {
    var n = 0;
    (Array.isArray(list) ? list : []).forEach(function (it) {
      var m = it && typeof it.code === 'string' ? re.exec(it.code) : null;
      if (m) n = Math.max(n, parseInt(m[1], 10) || 0);
    });
    return n;
  }
  function codeOf(prefix, n) {
    return prefix + '-' + String(n).padStart(4, '0');
  }

  function ensureData(data) {
    var d = data && typeof data === 'object' ? data : {};
    var changed = false;
    var sp = [];
    var seenSp = Object.create(null);
    (Array.isArray(d.standardParts) ? d.standardParts : []).forEach(function (it) {
      if (!it || typeof it !== 'object') return;
      var id = str(it.id, 40);
      var code = str(it.code, 20);
      var category = str(it.category, 60);
      var name = str(it.name, 60);
      if (!id || !code || !name || seenSp[id]) return;
      seenSp[id] = true;
      var item = {
        id: id,
        code: code,
        category: category,
        name: name,
        alias: str(it.alias, 40),
        pending: it.pending === true,
        missing: it.missing === true,
        createdAt: Number(it.createdAt) || 0,
      };
      sp.push(item);
    });
    d.standardParts = sp;
    var ex = [];
    var seenEx = Object.create(null);
    (Array.isArray(d.externalRefs) ? d.externalRefs : []).forEach(function (it) {
      if (!it || typeof it !== 'object') return;
      var id = str(it.id, 40);
      var code = str(it.code, 20);
      var name = str(it.name, 60);
      var path = str(it.path, 1024);
      if (!id || !code || !name || !path || seenEx[id]) return;
      seenEx[id] = true;
      ex.push({
        id: id,
        code: code,
        name: name,
        customer: str(it.customer, 20),
        path: path,
        note: str(it.note, 200),
        createdAt: Number(it.createdAt) || 0,
      });
    });
    d.externalRefs = ex;

    var spByKey = Object.create(null);
    var spById = Object.create(null);
    sp.forEach(function (it) {
      spByKey[keyCatName(it.category, it.name)] = it;
      spById[it.id] = it;
    });
    var exByKey = Object.create(null);
    var exById = Object.create(null);
    ex.forEach(function (it) {
      exByKey[keyExternal(it.name, it.customer, it.path)] = it;
      exById[it.id] = it;
    });
    var nextSp = maxNum(sp, /^SP-(\d+)$/);
    var nextEx = maxNum(ex, /^EX-(\d+)$/);

    (Array.isArray(d.projects) ? d.projects : []).forEach(function (p) {
      if (!p || !Array.isArray(p.refs)) return;
      p.refs.forEach(function (r) {
        if (!r || typeof r !== 'object') return;
        if (r.kind === 'standard') {
          var entry = r.refId ? spById[r.refId] : spByKey[keyCatName(r.category, r.name)];
          if (!entry) {
            nextSp++;
            entry = {
              id: 'sp_' + codeOf('SP', nextSp).slice(3).toLowerCase(),
              code: codeOf('SP', nextSp),
              category: str(r.category, 60) || '未分类',
              name: str(r.name, 60),
              alias: '',
              pending: true,
              missing: false,
              createdAt: Date.now(),
            };
            sp.push(entry);
            spByKey[keyCatName(entry.category, entry.name)] = entry;
            spById[entry.id] = entry;
            changed = true;
          }
          if (r.refId !== entry.id) {
            r.refId = entry.id;
            changed = true;
          }
          // 登记里已更新过名字（文件夹改名认回）时，参考跟着改
          if (entry.category && entry.name && (r.category !== entry.category || r.name !== entry.name)) {
            r.category = entry.category;
            r.name = entry.name;
            changed = true;
          }
        } else if (r.kind === 'external') {
          var exEntry = r.refId ? exById[r.refId] : exByKey[keyExternal(r.name, r.customer, r.path)];
          if (!exEntry) {
            nextEx++;
            exEntry = {
              id: 'ex_' + codeOf('EX', nextEx).slice(3).toLowerCase(),
              code: codeOf('EX', nextEx),
              name: str(r.name, 60),
              customer: str(r.customer, 20),
              path: str(r.path, 1024),
              note: str(r.note, 200),
              createdAt: Number(r.createdAt) || Date.now(),
            };
            ex.push(exEntry);
            exByKey[keyExternal(exEntry.name, exEntry.customer, exEntry.path)] = exEntry;
            exById[exEntry.id] = exEntry;
            changed = true;
          }
          if (r.refId !== exEntry.id) {
            r.refId = exEntry.id;
            changed = true;
          }
        }
      });
    });
    if (changed) {
      d.standardParts = sp;
      d.externalRefs = ex;
    }
    return changed;
  }

  /**
   * 把一次标准件库扫描结果与登记核对：
   *   - 隐藏编号命中 → 认回（改名/换库位置时更新登记的 大类+名称，所有引用同步改名）；
   *   - 分类+名称命中但文件夹没编号 → 让调用方补写隐藏编号；
   *   - 都没命中 → 新建登记并补写隐藏编号；
   *   - 登记里有、这次库里没找到 → missing=true（文件夹可能被删/移走，记录不删）。
   * 直接改 data（在 storage.update 草稿里调用）。返回摘要与要写隐藏编号的列表。
   */
  function reconcileScan(data, scan) {
    var d = data && typeof data === 'object' ? data : {};
    ensureData(d);
    var sp = d.standardParts;
    var byId = Object.create(null);
    var byKey = Object.create(null);
    sp.forEach(function (it) {
      byId[it.id] = it;
      byKey[keyCatName(it.category, it.name)] = it;
    });
    var folders = [];
    ((scan && Array.isArray(scan.categories) ? scan.categories : [])).forEach(function (c) {
      if (!c || !c.name) return;
      (Array.isArray(c.parts) ? c.parts : []).forEach(function (pt) {
        if (!pt || !pt.name) return;
        folders.push({ category: c.name, name: pt.name, code: str(pt.code, 20) });
      });
    });
    var matched = Object.create(null);
    var writes = [];
    var renamed = [];
    var added = [];
    var nextSp = maxNum(sp, /^SP-(\d+)$/);
    folders.forEach(function (f) {
      var entry = f.code ? null : null;
      if (f.code) {
        for (var i = 0; i < sp.length; i++) {
          if (sp[i].code === f.code) {
            entry = sp[i];
            break;
          }
        }
      }
      if (!entry) entry = byKey[keyCatName(f.category, f.name)] || null;
      if (entry) {
        if (matched[entry.id]) return;
        matched[entry.id] = true;
        if (entry.category !== f.category || entry.name !== f.name) {
          renamed.push({ id: entry.id, code: entry.code, from: { category: entry.category, name: entry.name }, to: { category: f.category, name: f.name } });
          entry.category = f.category;
          entry.name = f.name;
        }
        if (entry.pending) entry.pending = false;
        if (entry.missing) entry.missing = false;
        if (!f.code) writes.push({ category: f.category, name: f.name, code: entry.code });
      } else {
        nextSp++;
        entry = {
          id: 'sp_' + codeOf('SP', nextSp).slice(3).toLowerCase(),
          code: codeOf('SP', nextSp),
          category: f.category,
          name: f.name,
          alias: '',
          pending: false,
          missing: false,
          createdAt: Date.now(),
        };
        sp.push(entry);
        byId[entry.id] = entry;
        byKey[keyCatName(entry.category, entry.name)] = entry;
        matched[entry.id] = true;
        added.push(entry);
        writes.push({ category: f.category, name: f.name, code: entry.code });
      }
    });
    var missing = [];
    sp.forEach(function (it) {
      if (!matched[it.id]) {
        if (!it.missing) {
          it.missing = true;
        }
        missing.push(it);
      }
    });
    // 引用跟着改名 / 补 refId
    (Array.isArray(d.projects) ? d.projects : []).forEach(function (p) {
      if (!p || !Array.isArray(p.refs)) return;
      p.refs.forEach(function (r) {
        if (!r || r.kind !== 'standard') return;
        var entry = r.refId ? byId[r.refId] : null;
        if (!entry) entry = null;
        for (var i = 0; !entry && i < sp.length; i++) {
          if (keyCatName(sp[i].category, sp[i].name) === keyCatName(r.category, r.name)) entry = sp[i];
        }
        if (!entry) return;
        if (r.refId !== entry.id) r.refId = entry.id;
        if (r.category !== entry.category || r.name !== entry.name) {
          r.category = entry.category;
          r.name = entry.name;
        }
      });
    });
    return { changed: true, writes: writes, renamed: renamed, added: added, missing: missing };
  }

  /** 标准件显示信息：优先按 refId 找登记，找不到按大类+名称兜底 */
  function standardOf(data, ref) {
    var list = data && Array.isArray(data.standardParts) ? data.standardParts : [];
    if (ref && ref.refId) {
      for (var i = 0; i < list.length; i++) if (list[i].id === ref.refId) return list[i];
    }
    if (ref) {
      for (var j = 0; j < list.length; j++) {
        if (keyCatName(list[j].category, list[j].name) === keyCatName(ref.category, ref.name)) return list[j];
      }
    }
    return null;
  }
  function externalOf(data, ref) {
    var list = data && Array.isArray(data.externalRefs) ? data.externalRefs : [];
    if (ref && ref.refId) {
      for (var i = 0; i < list.length; i++) if (list[i].id === ref.refId) return list[i];
    }
    if (ref) {
      var k = keyExternal(ref.name, ref.customer, ref.path);
      for (var j = 0; j < list.length; j++) {
        if (keyExternal(list[j].name, list[j].customer, list[j].path) === k) return list[j];
      }
    }
    return null;
  }


  /** 标准件界面显示名：标准件名（说明名） */
  function standardLabel(entry, fallbackName) {
    var name = str(entry && entry.name ? entry.name : fallbackName);
    var alias = str(entry && entry.alias);
    return alias ? name + '（' + alias + '）' : name;
  }

  /** 修改标准件说明名（在 storage.update 草稿里调用；按 code 或 大类+名称 定位登记） */
  function setStandardAlias(data, target, alias) {
    var d = data && typeof data === 'object' ? data : {};
    ensureData(d);
    var t = target && typeof target === 'object' ? target : {};
    var list = d.standardParts || [];
    var hit = null;
    for (var i = 0; i < list.length; i++) {
      var it = list[i];
      if (t.code && it.code === t.code) { hit = it; break; }
      if (t.category && t.name && keyCatName(it.category, it.name) === keyCatName(t.category, t.name)) { hit = it; break; }
    }
    if (!hit) return false;
    var next = str(alias, 40);
    if (hit.alias === next) return false;
    hit.alias = next;
    return true;
  }

  return {
    normPath: normPath,
    keyCatName: keyCatName,
    keyExternal: keyExternal,
    ensureData: ensureData,
    reconcileScan: reconcileScan,
    standardOf: standardOf,
    externalOf: externalOf,
    standardLabel: standardLabel,
    setStandardAlias: setStandardAlias,
  };
});
