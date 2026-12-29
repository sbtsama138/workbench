'use strict';

/**
 * 文件档案库 · 纯逻辑（无 IO，Node 可测）
 * ---------------------------------------------------------------
 * 状态：{ version:1, seq, assets:{id:asset}, refs:[ref] }
 * 资产：一「份」文件（按项目 + 路径跟踪，改名/移动按内容指纹认回），
 *       versions 只增不删，v1 首见建档，之后每次「升版」追加一版。
 * 关联：from 资产 → to 资产（基于/引用/替代）或交付对象（交付给）；
 *      mode='pin' 钉住建立时对方那一版（toVersion），mode='latest' 跟随最新。
 */

const REF_TYPES = ['based', 'reference', 'deliver', 'supersede'];
const REF_LABELS = { based: '基于', reference: '引用', deliver: '交付给', supersede: '替代' };
const DELIVER_PRESETS = ['常源', '蒂源', '景田'];
const MAX_NOTE = 120;
const MAX_LABEL = 40;
const MAX_TEXT = 4000;

function cleanText(v, max) {
  return String(v === undefined || v === null ? '' : v)
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max || MAX_NOTE);
}
function cleanNote(v) {
  return cleanText(v, MAX_NOTE);
}
function cleanLabel(v) {
  return cleanText(v, MAX_LABEL);
}

function emptyState() {
  return { version: 1, seq: 0, assets: {}, refs: [] };
}

function normalizeVersion(raw, index) {
  if (!raw || typeof raw !== 'object') return null;
  const hash = cleanText(raw.hash, 80).toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(hash)) return null;
  const v = Number.isInteger(raw.v) && raw.v > 0 ? raw.v : index + 1;
  return {
    v: v,
    hash: hash,
    size: Number.isFinite(raw.size) && raw.size >= 0 ? raw.size : 0,
    mtimeMs: Number.isFinite(raw.mtimeMs) ? Math.round(raw.mtimeMs) : 0,
    at: Number.isFinite(raw.at) ? raw.at : 0,
    note: cleanNote(raw.note),
  };
}

function normalizeAsset(raw) {
  if (!raw || typeof raw !== 'object' || !raw.id || !raw.projectId || !raw.path) return null;
  const versions = (Array.isArray(raw.versions) ? raw.versions : [])
    .map(normalizeVersion)
    .filter(Boolean)
    .sort(function (a, b) {
      return a.v - b.v;
    });
  if (!versions.length) return null;
  const latest = versions[versions.length - 1];
  return {
    id: String(raw.id),
    projectId: String(raw.projectId),
    name: cleanText(raw.name, 240) || latest.hash.slice(0, 8),
    path: String(raw.path),
    relPath: cleanText(raw.relPath, 400),
    createdAt: Number.isFinite(raw.createdAt) ? raw.createdAt : latest.at,
    updatedAt: Number.isFinite(raw.updatedAt) ? raw.updatedAt : latest.at,
    current: latest.v,
    versions: versions,
    dirty: raw.dirty === true,
    missing: raw.missing === true,
    projectDeleted: raw.projectDeleted === true,
    disk: {
      size: raw.disk && Number.isFinite(raw.disk.size) ? raw.disk.size : latest.size,
      mtimeMs: raw.disk && Number.isFinite(raw.disk.mtimeMs) ? Math.round(raw.disk.mtimeMs) : latest.mtimeMs,
    },
    text: typeof raw.text === 'string' ? raw.text.slice(0, MAX_TEXT) : '',
  };
}

function normalizeRef(raw, assets) {
  if (!raw || typeof raw !== 'object') return null;
  const id = cleanText(raw.id, 60);
  const from = cleanText(raw.from, 60);
  const type = REF_TYPES.indexOf(raw.type) !== -1 ? raw.type : '';
  if (!id || !from || !type || !assets[from]) return null;
  const base = {
    id: id,
    from: from,
    type: type,
    createdAt: Number.isFinite(raw.createdAt) ? raw.createdAt : 0,
    note: cleanNote(raw.note),
  };
  if (type === 'deliver') {
    const label = cleanLabel(raw.targetLabel);
    if (!label) return null;
    return Object.assign(base, { to: '', targetLabel: label, mode: '', fromVersion: null, toVersion: null });
  }
  const to = cleanText(raw.to, 60);
  if (!to || to === from || !assets[to]) return null;
  const mode = raw.mode === 'latest' ? 'latest' : 'pin';
  const target = assets[to];
  const toVersion = mode === 'latest' ? null : Math.min(Math.max(1, Number.isInteger(raw.toVersion) ? raw.toVersion : target.current), target.current);
  const fromVersion = Math.min(Math.max(1, Number.isInteger(raw.fromVersion) ? raw.fromVersion : assets[from].current), assets[from].current);
  return Object.assign(base, { to: to, targetLabel: '', mode: mode, fromVersion: fromVersion, toVersion: toVersion });
}

function normalizeState(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const state = { version: 1, seq: Number.isInteger(src.seq) && src.seq > 0 ? src.seq : 0, assets: {}, refs: [] };
  const srcAssets = src.assets && typeof src.assets === 'object' ? src.assets : {};
  Object.keys(srcAssets).forEach(function (k) {
    const a = normalizeAsset(srcAssets[k]);
    if (a) state.assets[a.id] = a;
  });
  const seenRef = {};
  (Array.isArray(src.refs) ? src.refs : []).forEach(function (r) {
    const ref = normalizeRef(r, state.assets);
    if (!ref || seenRef[ref.id]) return;
    seenRef[ref.id] = true;
    state.refs.push(ref);
  });
  return state;
}

function newId(state, prefix) {
  state.seq = (state.seq || 0) + 1;
  return prefix + '_' + Date.now().toString(36) + '_' + state.seq.toString(36);
}

function latestVersion(asset) {
  return (asset && asset.versions && asset.versions[asset.versions.length - 1]) || null;
}

/** 钉住的关联落后几版（交付、跟最新、目标不存在 → 0） */
function refLag(ref, state) {
  if (!ref || ref.type === 'deliver' || ref.mode === 'latest' || !ref.to) return 0;
  const target = state && state.assets ? state.assets[ref.to] : null;
  if (!target) return 0;
  return Math.max(0, target.current - (ref.toVersion || 0));
}

/** 哪些资产「被钉在旧版」：{ assetId: 最大落后版数 } */
function lagByAsset(state) {
  const out = {};
  ((state && state.refs) || []).forEach(function (r) {
    const lag = refLag(r, state);
    if (!lag || !r.to) return;
    if (!out[r.to] || out[r.to] < lag) out[r.to] = lag;
  });
  return out;
}

module.exports = {
  REF_TYPES,
  REF_LABELS,
  DELIVER_PRESETS,
  MAX_NOTE,
  MAX_LABEL,
  MAX_TEXT,
  cleanText,
  cleanNote,
  cleanLabel,
  emptyState,
  normalizeState,
  newId,
  latestVersion,
  refLag,
  lagByAsset,
};
