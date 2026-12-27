/**
 * 日历 · 参会人截图识别结果清洗（UMD，Node 可 require，挂 window.WBCalendarAttendeeParse）
 * ---------------------------------------------------------------
 * 输入 OCR 文本行（Windows OCR 会在汉字之间插空格，并带「（我）/主持人/外部」等标签与界面标题），
 * 输出候选姓名、界面噪声/跳过的行与分区警告；可按历史参会人给「建议名」（英文名匹配 > 姓名相近），
 * 仅做精确去重与建议，不静默替换。所有结果交给用户确认后才写入会议参会人。
 */
(function (root, factory) {
  'use strict';
  var api = factory();
  if (root) root.WBCalendarAttendeeParse = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : null, function () {
  'use strict';

  var CJK_SPACE_RE = /([\u2e80-\u9fff\uf900-\ufaff\uff00-\uffef\u3000-\u303f])\s+(?=[\u2e80-\u9fff\uf900-\ufaff\uff00-\uffef\u3000-\u303f])/g;
  var BRACKET_RE = /[（(〔\[]([^（）()〔〕\[\]]{1,8})[)）〕\]]/g;
  var LATIN_RE = /[A-Za-z][A-Za-z0-9._-]{1,}/g;
  var ROLE_WORDS = ['联席主持人', '主持人', '外部', '内部', '嘉宾', '访客', '匿名', '未入会', '静音', '未静音', '屏幕共享中', '正在共享', '共享中', '开麦', '闭麦', '在线'];
  var BRACKET_WORDS = ROLE_WORDS.concat(['我', '本人']);
  var BRACKET_ROLE_RE = /(主持|联席|席|外部|内部|嘉宾|访客|匿名|未入会|静音|开麦|闭麦|共享|在线|我|本人|参会)/;
  var SUFFIX_WORDS = ['联席主持人', '主持人', '外部', '内部', '嘉宾', '访客', '匿名', '未入会'];
  var HEADER_RES = [
    /^参会人/,
    /^全部[（(]?\d*[)）]?$/,
    /^[（(]\d+[)）]$/,
    /^会议中[（(]?\d*[)）]?$/,
    /^未入会[（(]?\d*[)）]?$/,
    /^建议参会[（(]?\d*[)）]?$/,
    /^待入会[（(]?\d*[)）]?$/,
    /^已入会[（(]?\d*[)）]?$/,
    /^未邀请[（(]?\d*[)）]?$/,
    /^管理?成员[（(]?\d*[)）]?$/,
    /^成员[（(]?\d*[)）]?$/,
    /^搜索(成员|用户|参会人)?.*$/,
    /^共\d+人$/,
    /^\d+人参会$/,
  ];
  // 界面文案（会议端控件/提示条）——不当作姓名，避免把「邀请」「管理员升级套件」列成候选
  var UI_NOISE_RE = /(搜索|呼叫|邀请|升级|套件|获取|加人卡|限制|联系|管理员|全员静音|解除静音|请求全员|开麦|共享|会议|布局|字幕|视图|停止|表情|举手|聊天|录制|设置|添加|删除|确定|取消|关闭|发送|正在|已用尽|额度)/;

  function trim(s) { return String(s == null ? '' : s).replace(/^\s+|\s+$/g, ''); }

  /** 去掉 OCR 在汉字/全角标点之间插入的空格与括号周围空格，保留英文名字词间空格 */
  function normalizeLine(raw) {
    var s = String(raw == null ? '' : raw).replace(/\u00a0/g, ' ');
    var prev;
    do {
      prev = s;
      s = s.replace(CJK_SPACE_RE, '$1');
    } while (s !== prev);
    s = s.replace(/\s*([（()）〔〕\[\]])\s*/g, '$1');
    return s.replace(/\s+/g, ' ').trim();
  }

  function isHeader(line) {
    for (var i = 0; i < HEADER_RES.length; i++) {
      if (HEADER_RES[i].test(line)) return true;
    }
    return false;
  }

  /**
   * 去掉角色标签：
   * - 整行被括号包住（（张三））时展开；
   * - 括号内是角色词或带角色关键词（含 OCR 认花的「朕席主持人」）时去掉括号；英文别名如 (Arthur) 保留；
   * - 去掉尾部粘连的角色词（张三主持人 → 张三）。
   */
  function stripRoles(line) {
    var s = line;
    var whole = /^[（(〔\[](.{1,30})[)）〕\]]$/.exec(s);
    if (whole) s = trim(whole[1]);
    s = s.replace(BRACKET_RE, function (m, inner) {
      var label = trim(inner);
      if (BRACKET_WORDS.indexOf(label) !== -1) return '';
      if (BRACKET_ROLE_RE.test(label)) return '';
      // 公司/部门/身份类中文标签（供应商、客户、主机厂…）去掉；含拉丁字母的按英文别名保留（如 (Arthur)）
      if (!/[A-Za-z]/.test(label) && /^[\u4e00-\u9fff0-9·]{1,12}$/.test(label)) return '';
      return m;
    });
    var changed = true;
    while (changed) {
      changed = false;
      for (var i = 0; i < SUFFIX_WORDS.length; i++) {
        var w = SUFFIX_WORDS[i];
        if (s.length > w.length && s.slice(-w.length) === w) {
          s = s.slice(0, -w.length);
          changed = true;
          break;
        }
      }
    }
    return trim(s);
  }

  function validName(s) {
    if (!s) return false;
    var compact = s.replace(/\s+/g, '');
    if (compact.length < 2 || compact.length > 24) return false;
    if (!/[\u4e00-\u9fffA-Za-z]/.test(compact)) return false;
    var hasCjk = /[\u4e00-\u9fff]/.test(compact);
    var hasDigit = /[0-9]/.test(compact);
    if (hasCjk && hasDigit) return false;
    // 纯中文且超过 5 字的多半是提示语（如「管理员升级套件」），正常中文姓名 2–4 字、含间隔号可到 8 字
    if (hasCjk && !/[A-Za-z]/.test(compact) && !/·/.test(compact) && compact.length > 5) return false;
    return true;
  }

  function keyOf(name) {
    return String(name == null ? '' : name).toLowerCase().replace(/\s+/g, '');
  }

  /** 已有「参会人」文本拆成数组（支持顿号/逗号/分号/换行） */
  function splitNames(text) {
    return String(text == null ? '' : text).split(/[、,，;；\r\n]+/).map(trim).filter(Boolean);
  }

  /** 把新姓名并入已有文本：精确去重（忽略大小写与空格），用顿号连接 */
  function mergeNames(existingText, names) {
    var out = splitNames(existingText);
    var seen = {};
    out.forEach(function (n) { seen[keyOf(n)] = true; });
    (Array.isArray(names) ? names : []).forEach(function (n) {
      var name = trim(n);
      if (!name) return;
      var k = keyOf(name);
      if (seen[k]) return;
      seen[k] = true;
      out.push(name);
    });
    return out.join('、');
  }

  function latinTokens(name) {
    var out = [];
    var m;
    var re = new RegExp(LATIN_RE.source, 'g');
    while ((m = re.exec(String(name || ''))) !== null) out.push(m[0].toLowerCase());
    return out;
  }

  function cjkOnly(name) {
    return String(name || '').replace(/[^\u4e00-\u9fff]/g, '');
  }

  function editDistance(a, b) {
    if (a === b) return 0;
    var la = a.length, lb = b.length;
    if (!la) return lb;
    if (!lb) return la;
    var prev = [];
    var cur = [];
    for (var j = 0; j <= lb; j++) prev[j] = j;
    for (var i = 1; i <= la; i++) {
      cur[0] = i;
      for (var k = 1; k <= lb; k++) {
        var cost = a.charAt(i - 1) === b.charAt(k - 1) ? 0 : 1;
        cur[k] = Math.min(prev[k] + 1, cur[k - 1] + 1, prev[k - 1] + cost);
      }
      for (var x = 0; x <= lb; x++) prev[x] = cur[x];
    }
    return prev[lb];
  }

  /**
   * 用历史参会人给 OCR 姓名找最像的一条：英文别名一致优先（Arthur → 苏昞韬（Arthur）），
   * 否则中文部分编辑距离 ≤1 或包含关系；只给建议，不自动当作确定结果。
   * @returns {{name:string, reason:string}|null}
   */
  function suggestName(name, history) {
    var list = Array.isArray(history) ? history : [];
    if (!list.length) return null;
    var cLatin = latinTokens(name);
    var cCjk = cjkOnly(name);
    var best = null;
    var bestScore = 0;
    for (var i = 0; i < list.length; i++) {
      var h = trim(list[i]);
      if (!h) continue;
      if (keyOf(h) === keyOf(name)) continue;
      var hLatin = latinTokens(h);
      var hCjk = cjkOnly(h);
      var score = 0;
      var reason = '';
      for (var a = 0; a < cLatin.length; a++) {
        if (cLatin[a].length >= 3 && hLatin.indexOf(cLatin[a]) !== -1) { score = 100; reason = '英文名匹配'; break; }
      }
      if (!score && cCjk.length >= 2 && hCjk.length >= 2) {
        var d = editDistance(cCjk, hCjk);
        if (d === 1) { score = 80; reason = '姓名相近'; }
        else if (d === 0) { score = 85; reason = '中文名匹配'; }
        else if (hCjk.indexOf(cCjk) !== -1 || cCjk.indexOf(hCjk) !== -1) { score = 60; reason = '姓名包含'; }
      }
      if (score > bestScore) { bestScore = score; best = { name: h, reason: reason }; }
    }
    return best;
  }

  /**
   * @param {string[]|string} lines OCR 文本行
   * @param {{existing?: string[]|string, history?: string[]}} [opts]
   * @returns {{candidates: Array<{name:string, raw:string, duplicate:boolean, suggested:string, suggestReason:string}>, skipped: Array<{raw:string, reason:string}>, warning: string, total: number}}
   */
  function extract(lines, opts) {
    var o = opts || {};
    var existing = Array.isArray(o.existing) ? o.existing : splitNames(o.existing);
    var history = Array.isArray(o.history) ? o.history : [];
    var existSet = {};
    existing.forEach(function (n) { var k = keyOf(n); if (k) existSet[k] = true; });
    var arr = Array.isArray(lines) ? lines : String(lines == null ? '' : lines).split(/\r?\n/);
    var candidates = [];
    var skipped = [];
    var seen = {};
    var warning = '';
    arr.forEach(function (rawLine) {
      var raw = String(rawLine == null ? '' : rawLine);
      var line = normalizeLine(raw);
      if (!line) return;
      if (/未入会|待入会/.test(line) || /建议参会\s*[（(]?\s*[1-9]/.test(line)) {
        warning = '识别到「未入会 / 建议参会」等分区：只保留实际入会的人，未入会者请取消勾选。';
      }
      if (ROLE_WORDS.indexOf(line) !== -1 || line === '我' || line === '本人') {
        skipped.push({ raw: raw, reason: '角色标签' });
        return;
      }
      if (isHeader(line)) {
        skipped.push({ raw: raw, reason: '界面标题' });
        return;
      }
      if (UI_NOISE_RE.test(line)) {
        skipped.push({ raw: raw, reason: '界面文字' });
        return;
      }
      var parts = line.split(/[、，；;]/).map(trim).filter(Boolean);
      parts.forEach(function (part) {
        var cleaned = stripRoles(part);
        if (!cleaned || ROLE_WORDS.indexOf(cleaned) !== -1 || cleaned === '我' || cleaned === '本人') {
          skipped.push({ raw: raw, reason: '角色标签' });
          return;
        }
        if (!validName(cleaned)) {
          skipped.push({ raw: raw, reason: '不像姓名' });
          return;
        }
        var sug = suggestName(cleaned, history);
        var effective = sug ? sug.name : cleaned;
        var key = keyOf(effective);
        if (seen[key]) return;
        seen[key] = true;
        candidates.push({
          name: cleaned,
          raw: raw,
          duplicate: !!existSet[key],
          suggested: sug ? sug.name : '',
          suggestReason: sug ? sug.reason : '',
        });
      });
    });
    return { candidates: candidates, skipped: skipped, warning: warning, total: arr.length };
  }

  return {
    normalizeLine: normalizeLine,
    splitNames: splitNames,
    mergeNames: mergeNames,
    suggestName: suggestName,
    extract: extract,
    keyOf: keyOf,
  };
});
