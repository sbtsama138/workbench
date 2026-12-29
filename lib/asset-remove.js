'use strict';

/**
 * 文件档案库 · 删除项目时的记录清理（纯函数，不改 IO）
 * 只清指定资产与指向它们的关联；副本是否删除由 unlinkBlob 回调决定（只删不再被任何剩余资产用到的）。
 */
function dropAssets(state, ids, unlinkBlob) {
  const drop = Object.create(null);
  (Array.isArray(ids) ? ids : []).forEach(function (id) { drop[id] = true; });
  const removedHashes = Object.create(null);
  let removed = 0;
  Object.keys(drop).forEach(function (id) {
    const a = state.assets[id];
    if (!a) return;
    ((a.versions || [])).forEach(function (v) { if (v && v.hash) removedHashes[v.hash] = true; });
    delete state.assets[id];
    removed++;
  });
  state.refs = (state.refs || []).filter(function (r) {
    return !(r && (drop[r.from] || (r.to && drop[r.to])));
  });
  const keep = Object.create(null);
  Object.keys(state.assets).forEach(function (id) {
    (((state.assets[id] && state.assets[id].versions) || [])).forEach(function (v) { if (v && v.hash) keep[v.hash] = true; });
  });
  Object.keys(removedHashes).forEach(function (hash) {
    if (!keep[hash] && typeof unlinkBlob === 'function') unlinkBlob(hash);
  });
  return removed;
}

module.exports = { dropAssets };
