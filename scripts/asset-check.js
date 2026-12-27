'use strict';

/**
 * 文件档案库 · 纯 Node 快测（临时目录，不启动 Electron）
 * ---------------------------------------------------------------
 * 覆盖：首次扫描建档 v1、跳过临时/锁文件、内容去重（副本只存一份）、关键词正文（txt 与 docx）、
 *       改动静默标脏、手动升版（内容相同拒绝）、取回（先自动存当前改动再写回）、
 *       改名按指纹认回、缺失标记与从档案库恢复文件、关联钉版本/落后/改到最新/重复与自关联、
 *       以及 asset-manager 主窗口校验。
 * 运行：node scripts/asset-check.js
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert');

const { createAssetStore } = require('../lib/asset-store');
const { createAssetManager } = require('../lib/asset-manager');
const M = require('../lib/asset-model');

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-asset-check-'));
const dataDir = path.join(tmpRoot, 'data');
const projDir = path.join(tmpRoot, '项目一');
const extDir = path.join(tmpRoot, '外置标签目录');

let passed = 0;
async function check(name, fn) {
  try {
    await fn();
    passed++;
    console.log('  ok  ' + name);
  } catch (err) {
    console.error('  失败  ' + name);
    throw err;
  }
}
function put(root, rel, content) {
  const abs = path.join(root, rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, content);
  return abs;
}

/** 生成最小 stored ZIP（中央目录完整，够 asset-text 解析） */
function makeZip(entries) {
  const chunks = [];
  const central = [];
  let offset = 0;
  for (const [name, text] of entries) {
    const nameBuf = Buffer.from(name, 'utf8');
    const data = Buffer.from(text, 'utf8');
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(0, 8);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    chunks.push(local, nameBuf, data);
    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(0, 8);
    cd.writeUInt16LE(0, 10);
    cd.writeUInt32LE(data.length, 20);
    cd.writeUInt32LE(data.length, 24);
    cd.writeUInt16LE(nameBuf.length, 28);
    cd.writeUInt32LE(offset, 42);
    central.push(cd, nameBuf);
    offset += 30 + nameBuf.length + data.length;
  }
  const cdBuf = Buffer.concat(central);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([Buffer.concat(chunks), cdBuf, eocd]);
}

function blobCount(dir) {
  let n = 0;
  const root = path.join(dir, 'assets', 'blobs');
  if (!fs.existsSync(root)) return 0;
  for (const d of fs.readdirSync(root)) for (const f of fs.readdirSync(path.join(root, d))) n++;
  return n;
}

(async function main() {
  // 目录与样本文件
  put(projDir, '01_说明/技术要求.txt', '前保 分型面 加强筋 脱模角度');
  put(projDir, '04_Mould/DFM/前保_DFM报告.docx',
    makeZip([['word/document.xml', '<w:document><w:body><w:p><w:r><w:t>分型面 结论 主体 壁厚 均匀</w:t></w:r></w:p></w:body></w:document>']]));
  put(projDir, '02_3D/前保数据.CATPart', Buffer.from([1, 2, 3, 4, 5, 6, 7, 8]));
  put(projDir, '09_附件/技术要求副本.txt', '前保 分型面 加强筋 脱模角度'); // 与技术要求.txt 内容相同
  put(projDir, '~$前保报告.docx', '临时锁文件');
  put(projDir, '.work/项目索引.md', '索引内容不算项目文件');
  put(extDir, '外置参考.txt', '外置标签目录里的参考文件');

  const projects = [{ id: 'p1', name: '前保项目', customer: '北汽', rootPath: projDir, tagDirs: [path.join(projDir, '04_Mould'), extDir] }];
  const store = createAssetStore({ dataDir: dataDir });

  let s1;
  await check('首次扫描：项目目录（含子目录与外部标签目录）建档 v1，跳过临时文件与 .work', async () => {
    s1 = await store.scan(projects);
    assert.equal(s1.ok, true);
    const list = Object.values(s1.data.assets);
    assert.equal(list.length, 5);
    assert.ok(list.every((a) => a.versions.length === 1 && a.current === 1 && !a.dirty && !a.missing));
    assert.ok(list.some((a) => a.name === '外置参考.txt'));
    assert.ok(!list.some((a) => a.name.startsWith('~$')));
    assert.ok(!list.some((a) => a.relPath.indexOf('.work') !== -1));
  });
  let byName;
  await check('重复内容只在档案库存一份（副本按哈希去重）', async () => {
    byName = {};
    Object.values(s1.data.assets).forEach((a) => (byName[a.name] = a));
    assert.equal(byName['技术要求.txt'].versions[0].hash, byName['技术要求副本.txt'].versions[0].hash);
    assert.equal(blobCount(dataDir), 4); // 5 个文件 4 个不同哈希
  });
  await check('关键词正文：txt 与 docx 均抽到文字，二进制 3D 文件为空串', async () => {
    assert.ok(byName['技术要求.txt'].text.includes('分型面'));
    assert.ok(byName['前保_DFM报告.docx'].text.includes('壁厚'));
    assert.equal(byName['前保数据.CATPart'].text, '');
  });

  await check('再次扫描无变化：不置脏、不重复建版', async () => {
    const r = await store.scan(projects);
    const list = Object.values(r.data.assets);
    assert.equal(list.length, 5);
    assert.ok(list.every((a) => !a.dirty && a.versions.length === 1));
  });

  const txtPath = path.join(projDir, '01_说明/技术要求.txt');
  const reportPath = path.join(projDir, '04_Mould/DFM/前保_DFM报告.docx');
  const dataId = byName['前保数据.CATPart'].id;
  const reportId = byName['前保_DFM报告.docx'].id;
  await check('磁盘文件改动：只把改过的文件标脏，不自动升版', async () => {
    fs.appendFileSync(txtPath, ' 附加要求', 'utf8');
    const r = await store.scan(projects);
    const a = r.data.assets[byName['技术要求.txt'].id];
    assert.equal(a.dirty, true);
    assert.equal(a.versions.length, 1);
    assert.equal(r.data.assets[reportId].dirty, false);
    assert.equal(r.data.assets[byName['技术要求副本.txt'].id].dirty, false);
  });
  await check('手动升版：记 v2 与备注、副本入库、清掉改动标记', async () => {
    const r = await store.bump(byName['技术要求.txt'].id, '发常源前终版');
    assert.equal(r.ok, true);
    const a = r.data.assets[byName['技术要求.txt'].id];
    assert.equal(a.current, 2);
    assert.equal(a.versions.length, 2);
    assert.equal(a.versions[1].note, '发常源前终版');
    assert.equal(a.dirty, false);
    assert.ok(a.text.includes('附加要求'));
    assert.ok(fs.existsSync(store.blobPath(a.versions[1].hash)));
  });
  await check('内容没变时点升版：拒绝并降回干净状态', async () => {
    const r = await store.bump(byName['技术要求.txt'].id, '');
    assert.equal(r.ok, false);
    assert.equal(r.reason, 'same');
    const r2 = await store.bump('a_missing', '');
    assert.equal(r2.ok, false);
  });

  await check('关联：基于钉在当前版；重复/自关联/空交付对象被拒', async () => {
    const r = await store.addRef({ from: reportId, type: 'based', to: dataId, mode: 'pin', note: '分型面依据' });
    assert.equal(r.ok, true);
    const ref = r.data.refs[r.data.refs.length - 1];
    assert.equal(ref.toVersion, 1);
    assert.equal(ref.mode, 'pin');
    const dup = await store.addRef({ from: reportId, type: 'based', to: dataId, mode: 'pin' });
    assert.equal(dup.ok, false);
    const self = await store.addRef({ from: reportId, type: 'reference', to: reportId, mode: 'pin' });
    assert.equal(self.ok, false);
    const badDeliver = await store.addRef({ from: reportId, type: 'deliver', targetLabel: '  ' });
    assert.equal(badDeliver.ok, false);
    const del = await store.addRef({ from: reportId, type: 'deliver', targetLabel: '常源', note: '12-25' });
    assert.equal(del.ok, true);
    assert.equal(del.data.refs[del.data.refs.length - 1].toVersion, null);
  });

  const dataPath = path.join(projDir, '02_3D/前保数据.CATPart');
  await check('目标文件升版后：钉住的关联显示落后 1 版，改到最新后清零', async () => {
    fs.writeFileSync(dataPath, Buffer.from([9, 9, 9, 9]));
    let r = await store.scan(projects);
    assert.equal(r.data.assets[dataId].dirty, true);
    r = await store.bump(dataId, 'v2 数据');
    assert.equal(r.ok, true);
    assert.equal(r.data.assets[dataId].current, 2);
    const ref = r.data.refs.find((x) => x.type === 'based');
    assert.equal(M.refLag(ref, r.data), 1);
    assert.equal(M.lagByAsset(r.data)[dataId], 1);
    const up = await store.catchUpRef(ref.id);
    assert.equal(up.ok, true);
    const ref2 = up.data.refs.find((x) => x.id === ref.id);
    assert.equal(ref2.toVersion, 2);
    assert.equal(M.refLag(ref2, up.data), 0);
    assert.deepEqual(M.lagByAsset(up.data), {});
  });

  await check('取回旧版：当前未升版的修改先自动存一版，再把旧内容写回原文件', async () => {
    const txtId = byName['技术要求.txt'].id;
    fs.writeFileSync(txtPath, '第 3 次随手改的内容', 'utf8');
    const r = await store.restore(txtId, 1);
    assert.equal(r.ok, true);
    assert.equal(r.restored, 1);
    assert.equal(r.autoSaved, 3);
    const a = r.data.assets[txtId];
    assert.equal(a.versions.length, 3);
    assert.equal(a.versions[2].note, '取回 v1 前自动保存');
    assert.equal(fs.readFileSync(txtPath, 'utf8'), '前保 分型面 加强筋 脱模角度');
    assert.equal(a.dirty, true); // 磁盘是 v1，最新版仍是自动保存的 v3
    const again = await store.restore(txtId, 1);
    assert.equal(again.ok, true);
    assert.equal(again.unchanged, true);
    assert.equal(again.data.assets[txtId].versions.length, 3);
  });

  await check('改名/移动（内容不变）：按指纹认回同一份，版本不断', async () => {
    const from = txtPath;
    const to = path.join(projDir, '01_说明/技术要求-改名.txt');
    fs.renameSync(from, to);
    const r = await store.scan(projects);
    assert.equal(Object.keys(r.data.assets).length, 5);
    const a = r.data.assets[byName['技术要求.txt'].id];
    assert.equal(a.path, to);
    assert.equal(a.name, '技术要求-改名.txt');
    assert.equal(a.versions.length, 3);
    assert.equal(a.missing, false);
  });

  await check('文件被删：标为缺失但版本仍在；可从档案库取回重建原路径', async () => {
    fs.unlinkSync(dataPath);
    let r = await store.scan(projects);
    assert.equal(r.data.assets[dataId].missing, true);
    const bad = await store.bump(dataId, '');
    assert.equal(bad.ok, false);
    r = await store.restore(dataId, 1);
    assert.equal(r.ok, true);
    assert.equal(r.data.assets[dataId].missing, false);
    assert.deepEqual(fs.readFileSync(dataPath), Buffer.from([1, 2, 3, 4, 5, 6, 7, 8]));
    assert.equal(r.data.assets[dataId].dirty, true);
  });

  await check('删除关联', async () => {
    const st = await store.getState();
    const del = st.data.refs.find((x) => x.type === 'deliver');
    const r = await store.removeRef(del.id);
    assert.equal(r.ok, true);
    assert.ok(!r.data.refs.some((x) => x.id === del.id));
    const miss = await store.removeRef('r_missing');
    assert.equal(miss.ok, false);
  });

  await check('IPC 薄封装：非主窗口被拒，主窗口调用正常', async () => {
    const handlers = {};
    const ipcMain = { handle: (ch, fn) => (handlers[ch] = fn) };
    const mainWin = { isDestroyed: () => false, webContents: { id: 'main' } };
    createAssetManager({
      ipcMain,
      dataDir: path.join(tmpRoot, 'data-ipc'),
      shell: { showItemInFolder: () => {} },
      getMainWindow: () => mainWin,
    });
    const denied = await handlers['wb-assets:scan']({ sender: { id: 'other' } }, []);
    assert.equal(denied.ok, false);
    const ok = await handlers['wb-assets:scan']({ sender: mainWin.webContents }, []);
    assert.equal(ok.ok, true);
    assert.equal(Object.keys(ok.data.assets).length, 0);
  });

  console.log('\n全部通过：' + passed + ' 项');
  fs.rmSync(tmpRoot, { recursive: true, force: true });
})().catch((err) => {
  console.error(err && err.stack ? err.stack : err);
  process.exit(1);
});
