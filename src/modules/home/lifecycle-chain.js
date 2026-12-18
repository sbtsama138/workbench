/**
 * 首页 · 阶段链式约束纯逻辑（UMD，Node 可 require，渲染层挂 window.WBLifecycleChain）
 * ---------------------------------------------------------------
 * 阶段按开始日期排序后始终首尾相连（下一阶段 start = 上一阶段 end + 1 天），
 * 所有阶段保持各自时长（除边缘把手改时长外）：
 *   - 中段右移：互换位置——按重叠超过下一阶段时长一半为阈值依次越过后续阶段（可连续越过多个）；
 *     越过 c 个时 k 之前阶段（含前一阶段结尾）与 k+c 之后阶段位置完全不变，被越过的 k+1..k+c 按原顺序
 *     前移占据原 k 区块前面的位置（各自时长不变），被拖阶段排到它们之后（时长不变），整链仍首尾相连、
 *     总区块跨度不变；未越过阈值则预览/结果回弹原布局（不改变任何阶段、不落盘）；最后一阶段向右无下一阶段可换→不生效；
 *   - 中段左移：与前一阶段重叠超过其一半时长时磁吸交换（可连续越过多个），后缀日期不动；
 *   - 右缘改 end：后缀紧跟顺延 / 贴齐前移、时长不变；
 *   - 左缘改 start：第一阶段自由；其余提前则前缀整体等量前移，推迟则由前一阶段延长补位；
 *   - 弹窗改期 / 新增 / 删除：经本模块收口，越界返回错误不写非法日期。
 * 只依赖 lifecycle-dates.js 暴露的日期函数，不依赖 lifecycle-model.js；
 * 历史数据不在这里迁移：只在交互写路径（拖动基准 / 弹窗保存 / 新增 / 删除）调用本模块。
 * 1 天 = 最小单阶段时长，单阶段跨度 ≤3660 天，日期限 1970-01-01..2100-12-31。
 * 对外：window.WBLifecycleChain = { dragStages, editStage, addStage, deleteStage, nextRange, alignStages, rangeError }
 */
(function (root, factory) {
  'use strict';
  var D = root && root.WBLifecycleDates ? root.WBLifecycleDates : null;
  if (!D && typeof module !== 'undefined' && module.exports) D = require('./lifecycle-dates.js');
  var api = factory(D);
  if (root) root.WBLifecycleChain = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : null, function (D) {
  'use strict';
  var MIN_DATE = '1970-01-01';
  var MAX_DATE = '2100-12-31';
  var MAX_SPAN_DAYS = D.MAX_SPAN_DAYS;
  var TOTAL_DAYS = D.daysBetween(MIN_DATE, MAX_DATE) + 1;
  var LAST_IDX = TOTAL_DAYS - 1;

  function idxOf(ymd) {
    return D.daysBetween(MIN_DATE, ymd);
  }
  function dateOf(idx) {
    if (idx < 0 || idx > LAST_IDX) return '';
    return D.addDays(MIN_DATE, idx);
  }
  function isRangeValid(s) {
    return !!s && D.isValidDate(s.start) && D.isValidDate(s.end) && s.end >= s.start;
  }
  function durOf(s) {
    var d = D.daysBetween(s.start, s.end) + 1;
    return Math.max(1, Math.min(MAX_SPAN_DAYS, d));
  }
  /** 与 model.stageRangeError 同口径文案（链模块不能依赖 model，故在此复用同一校验口径） */
  function rangeError(start, end) {
    if (!D.isValidDate(start) || !D.isValidDate(end)) return '起止日期须为 1970–2100 年间的 YYYY-MM-DD';
    if (end < start) return '结束日期不能早于开始日期';
    if (D.daysBetween(start, end) + 1 > MAX_SPAN_DAYS) return '阶段跨度不能超过 3660 天（约 10 年）';
    return '';
  }
  /** 按 start→end→原顺序稳定排序（与 model.sortStages 同口径），过滤非法输入 */
  function sortedStages(stages) {
    var arr = Array.isArray(stages) ? stages : [];
    return arr
      .filter(function (s) {
        return s && typeof s === 'object' && isRangeValid(s);
      })
      .map(function (s, i) {
        return { s: s, i: i };
      })
      .sort(function (a, b) {
        if (a.s.start !== b.s.start) return a.s.start < b.s.start ? -1 : 1;
        if (a.s.end !== b.s.end) return a.s.end < b.s.end ? -1 : 1;
        return a.i - b.i;
      })
      .map(function (x) {
        return x.s;
      });
  }
  /** 链基准：按开始日期排序、保留各自时长、首阶段起点不变，重排为连续链 */
  function baseline(stages) {
    var list = sortedStages(stages);
    var out = [];
    if (!list.length) return out;
    var cursor = idxOf(list[0].start);
    if (!(cursor >= 0)) cursor = 0;
    for (var i = 0; i < list.length; i++) {
      var dur = durOf(list[i]);
      var s = Math.max(0, Math.min(LAST_IDX, cursor));
      var e = Math.min(LAST_IDX, s + dur - 1);
      out.push({ id: String(list[i].id), s: s, e: e });
      cursor = e + 1;
    }
    return out;
  }
  function cloneBase(base) {
    return base.map(function (x) {
      return { id: x.id, s: x.s, e: x.e };
    });
  }
  function durIdx(x) {
    return x.e - x.s + 1;
  }
  function toFlat(base) {
    return base.map(function (x) {
      return { id: x.id, start: dateOf(x.s), end: dateOf(x.e) };
    });
  }
  function findIndex(base, stageId) {
    var id = String(stageId);
    for (var i = 0; i < base.length; i++) if (base[i].id === id) return i;
    return -1;
  }
  function sameFlat(stages) {
    return (Array.isArray(stages) ? stages : [])
      .filter(function (s) {
        return s && typeof s === 'object' && isRangeValid(s);
      })
      .map(function (s) {
        return { id: String(s.id), start: s.start, end: s.end };
      });
  }
  function isChanged(origStages, flat) {
    var orig = {};
    var count = 0;
    (Array.isArray(origStages) ? origStages : []).forEach(function (s) {
      if (!s || typeof s !== 'object' || s.id === undefined) return;
      orig[String(s.id)] = s.start + '|' + s.end;
      count++;
    });
    if (!flat || flat.length !== count) return true;
    for (var i = 0; i < flat.length; i++) {
      if (orig[flat[i].id] !== flat[i].start + '|' + flat[i].end) return true;
    }
    return false;
  }

  /**
   * 拖动预览 / 提交计算：mode = move（中段互换位置）| start（左缘）| end（右缘）
   * 返回 { stages（最终提交布局）, preview（拖动中预览布局）, changed（相对原阶段是否有变化） }。
   * delta=0 不重排不标记 changed；右移未越过阈值/末阶段右移回弹原布局且不落盘；
   * 左移未达交换阈值时 preview 与 stages 统一为基准布局（不再出现预览/落盘错位）。
   */
  function dragStages(stages, stageId, mode, deltaDays) {
    var base = baseline(stages);
    var k = findIndex(base, stageId);
    var delta = Math.round(Number(deltaDays) || 0);
    if (!base.length || k < 0) {
      var rawSame = sameFlat(stages);
      return { stages: rawSame, preview: rawSame, changed: false };
    }
    if (delta === 0) {
      // 微小位移（不足 1 天）不按拖动处理：历史未贴齐数据也不在 delta=0 时静默重排写盘
      var zeroFlat = sameFlat(stages);
      return { stages: zeroFlat, preview: zeroFlat, changed: false };
    }
    var n = base.length;
    var result = cloneBase(base);
    var preview = null;

    if (mode === 'move') {
      if (delta > 0) {
        // 右移互换：被拖阶段与下一阶段重叠超过下一阶段时长一半（2*(delta-passed) > dur(next)）即越过，可连续越过多个
        var passed = 0;
        var crossed = 0;
        for (var r = k + 1; r < n; r++) {
          var dr = durIdx(base[r]);
          if (2 * (delta - passed) > dr) {
            crossed++;
            passed += dr;
          } else {
            break;
          }
        }
        if (crossed === 0) {
          // 未越过阈值 / 最后一阶段无下一阶段可换：回弹原布局，不改变任何阶段、不落盘
          var sameR = sameFlat(stages);
          return { stages: sameR, preview: sameR, changed: false };
        }
        // 越过 c 个：k+1..k+c 按原顺序前移占据原 k 区块前面的位置，被拖阶段 k 排到它们之后；其余阶段完全不变
        var cursorR = base[k].s;
        for (var t2 = k + 1; t2 <= k + crossed; t2++) {
          var dt2 = durIdx(base[t2]);
          result[t2].s = cursorR;
          result[t2].e = cursorR + dt2 - 1;
          cursorR += dt2;
        }
        var durK = durIdx(base[k]);
        result[k].s = cursorR;
        result[k].e = cursorR + durK - 1;
      } else if (delta < 0) {
        var m = -delta;
        if (k === 0) {
          // 首阶段左移：无前一阶段可交换，整链等量左移并夹紧到 1970-01-01
          var mm = Math.min(m, base[0].s);
          for (var a = 0; a < n; a++) {
            result[a].s = base[a].s - mm;
            result[a].e = base[a].e - mm;
          }
        } else {
          // 逐帧按当前位移判定：被拖阶段起点侵入前一阶段超过其时长一半即交换
          var passed = 0;
          var crossed = 0;
          for (var j = k - 1; j >= 0; j--) {
            var dj = durIdx(base[j]);
            if (2 * m > 2 * passed + dj) {
              crossed++;
              passed += dj;
            } else {
              break;
            }
          }
          if (crossed === 0) {
            // 未达交换阈值：预览与提交统一为基准布局（原样回弹 / 历史数据贴齐），不产生预览与落盘错位
            result = cloneBase(base);
          } else {
            // 磁吸交换：被拖阶段排到被越过前阶段之前，被越过的按原顺序排在其后；块区间与后缀不变（总时长守恒）
            var j0 = k - crossed;
            var blockStart = base[j0].s;
            var durT = durIdx(base[k]);
            var arr = [{ id: base[k].id, s: blockStart, e: blockStart + durT - 1 }];
            var cur = blockStart + durT;
            for (var t = j0; t <= k - 1; t++) {
              var dt = durIdx(base[t]);
              arr.push({ id: base[t].id, s: cur, e: cur + dt - 1 });
              cur += dt;
            }
            result = base.slice(0, j0).concat(arr, base.slice(k + 1));
          }
        }
      }
    } else if (mode === 'end') {
      // 右缘：end 变 delta，后缀紧跟顺延 / 贴齐前移（时长不变，前面阶段不动）
      var curDur = durIdx(base[k]);
      var lastEndE = base[n - 1].e;
      var loE = -(curDur - 1);
      var hiE = Math.min(MAX_SPAN_DAYS - curDur, LAST_IDX - lastEndE);
      var ddE = Math.max(loE, Math.min(hiE, delta));
      result[k].e = base[k].e + ddE;
      for (var s1 = k + 1; s1 < n; s1++) {
        result[s1].s = base[s1].s + ddE;
        result[s1].e = base[s1].e + ddE;
      }
    } else if (mode === 'start') {
      // 左缘：改 start、end 不变；首阶段自由；非首阶段提前→前缀等量前移，推迟→前一阶段延长补位
      var curDurS = durIdx(base[k]);
      var loS;
      var hiS;
      if (k === 0) {
        loS = Math.max(curDurS - MAX_SPAN_DAYS, -base[k].s);
        hiS = curDurS - 1;
      } else {
        var prevDur = durIdx(base[k - 1]);
        loS = Math.max(curDurS - MAX_SPAN_DAYS, -base[0].s);
        hiS = Math.min(curDurS - 1, MAX_SPAN_DAYS - prevDur);
      }
      var ddS = Math.max(loS, Math.min(hiS, delta));
      if (ddS < 0) {
        for (var p = 0; p < k; p++) {
          result[p].s = base[p].s + ddS;
          result[p].e = base[p].e + ddS;
        }
        result[k].s = base[k].s + ddS;
        result[k].e = base[k].e;
      } else if (ddS > 0) {
        result[k].s = base[k].s + ddS;
        result[k].e = base[k].e;
        if (k > 0) result[k - 1].e = base[k - 1].e + ddS;
      }
    }

    var finalFlat = toFlat(result);
    var previewFlat = preview ? toFlat(preview) : finalFlat;
    return { stages: finalFlat, preview: previewFlat, changed: isChanged(stages, finalFlat) };
  }

  /**
   * 弹窗改期：按用户输入的 start/end 设置目标阶段，并按左右缘语义联动：
   * 开始提前→前缀整体等量前移；开始推迟→前一阶段延长到新 start-1 补位；
   * 结束变化→后缀紧跟顺延 / 前移、时长不变。任何阶段超界 / 超 3660 天返回错误不写入。
   */
  function editStage(stages, stageId, newStart, newEnd) {
    var base = baseline(stages);
    var k = findIndex(base, stageId);
    var err = rangeError(newStart, newEnd);
    if (k < 0) return { stages: toFlat(base), error: err || '阶段不存在' };
    if (err) return { stages: toFlat(base), error: err };
    var ns = idxOf(newStart);
    var ne = idxOf(newEnd);
    var n = base.length;
    var result = cloneBase(base);
    if (k > 0) {
      if (ns < base[k].s) {
        var shift = ns - base[k].s;
        for (var i = 0; i < k; i++) {
          var ps = base[i].s + shift;
          if (ps < 0) return { stages: toFlat(base), error: '前面阶段将早于 1970-01-01，请调整开始日期' };
          result[i].s = ps;
          result[i].e = base[i].e + shift;
        }
      } else if (ns > base[k].s) {
        var prevEnd = ns - 1;
        if (prevEnd - base[k - 1].s + 1 > MAX_SPAN_DAYS) {
          return { stages: toFlat(base), error: '阶段跨度不能超过 3660 天（约 10 年）' };
        }
        result[k - 1].e = prevEnd;
      }
    }
    result[k].s = ns;
    result[k].e = ne;
    var endShift = ne - base[k].e;
    if (k < n - 1 && endShift !== 0) {
      if (base[n - 1].e + endShift > LAST_IDX) {
        return { stages: toFlat(base), error: '后续阶段将超出 2100-12-31，请调整结束日期' };
      }
      for (var j = k + 1; j < n; j++) {
        result[j].s = base[j].s + endShift;
        result[j].e = base[j].e + endShift;
      }
    }
    var flat = toFlat(result);
    for (var q = 0; q < flat.length; q++) {
      var e2 = rangeError(flat[q].start, flat[q].end);
      if (e2) return { stages: toFlat(base), error: e2 };
    }
    return { stages: flat, error: '' };
  }

  /** 新增阶段：接在贴齐后最后阶段 end+1 之后，时长取输入区间；超 2100 或超跨度返回错误 */
  function addStage(stages, input) {
    var base = baseline(stages);
    var st = input || {};
    var err = rangeError(st.start, st.end);
    if (err) return { stages: toFlat(base), error: err };
    var dur = D.daysBetween(st.start, st.end) + 1;
    if (dur > MAX_SPAN_DAYS) return { stages: toFlat(base), error: '阶段跨度不能超过 3660 天（约 10 年）' };
    if (!base.length) {
      var out0 = [{ id: String(st.id), s: idxOf(st.start), e: idxOf(st.end) }];
      var flat0 = toFlat(out0);
      return { stages: flat0, added: flat0[0], error: '' };
    }
    var lastEnd = base[base.length - 1].e;
    if (lastEnd >= LAST_IDX) {
      return { stages: toFlat(base), error: '最后阶段已结束于 2100-12-31，无法在其后新增阶段' };
    }
    var startIdx = lastEnd + 1;
    var endIdx = startIdx + dur - 1;
    if (endIdx > LAST_IDX) {
      return { stages: toFlat(base), error: '新增阶段将超出 2100-12-31，请缩短阶段时长' };
    }
    var result = cloneBase(base).concat([{ id: String(st.id), s: startIdx, e: endIdx }]);
    var flat = toFlat(result);
    return { stages: flat, added: flat[flat.length - 1], error: '' };
  }

  /** 删除阶段：后续阶段整体前移补位（各自时长不变、前阶段 end 不变）；至少保留 1 个 */
  function deleteStage(stages, stageId) {
    var base = baseline(stages);
    var k = findIndex(base, stageId);
    if (k < 0) return { stages: toFlat(base), error: '' };
    if (base.length <= 1) return { stages: toFlat(base), error: '至少保留一个阶段' };
    var cursor = base[0].s;
    var out = [];
    for (var i = 0; i < base.length; i++) {
      if (i === k) continue;
      var dur = durIdx(base[i]);
      var s = Math.max(0, Math.min(LAST_IDX, cursor));
      var e = Math.min(LAST_IDX, s + dur - 1);
      out.push({ id: base[i].id, s: s, e: e });
      cursor = e + 1;
    }
    return { stages: toFlat(out), error: '' };
  }

  /** 新增阶段默认区间：贴齐后最后阶段 end+1 起 14 天（空阶段从今天起） */
  function nextRange(stages, today) {
    var base = baseline(stages);
    if (!base.length) {
      var t = D.anchorDate(today);
      return { start: t, end: D.addDays(t, 13), error: '' };
    }
    var lastEnd = base[base.length - 1].e;
    if (lastEnd >= LAST_IDX) {
      return { start: MAX_DATE, end: MAX_DATE, error: '最后阶段已结束于 2100-12-31，无法在其后新增阶段' };
    }
    var s = lastEnd + 1;
    var e = Math.min(LAST_IDX, s + 13);
    return { start: dateOf(s), end: dateOf(e), error: '' };
  }

  function alignStages(stages) {
    return toFlat(baseline(stages));
  }

  return {
    MIN_DATE: MIN_DATE,
    MAX_DATE: MAX_DATE,
    MAX_SPAN_DAYS: MAX_SPAN_DAYS,
    rangeError: rangeError,
    alignStages: alignStages,
    dragStages: dragStages,
    editStage: editStage,
    addStage: addStage,
    deleteStage: deleteStage,
    nextRange: nextRange,
  };
});
