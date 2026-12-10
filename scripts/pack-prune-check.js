/**
 * 产物清理逻辑自检（无需 Electron、无需真打包）
 * ---------------------------------------------------------------
 * 覆盖 scripts/pack.js 的 pruneReleases()：它会删目录，判错就会误删产物，
 * 因此这里用临时目录把「留几个、谁不碰、谁的目录绝不删、删失败怎么办」逐条钉死。
 * 全程只操作 os.tmpdir() 下的临时目录，不碰仓库里的 release/。
 *
 * 运行：node scripts/pack-prune-check.js     （由 npm run check 调用）
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert');

const { pruneReleases } = require('./pack');

const tmpRoots = [];
let passed = 0;

function check(name, fn) {
  fn();
  passed++;
  console.log('  ok  ' + name);
}

/** 造一个 release 形态的临时目录：names 里每个名字建成目录，isFile 里的建成文件 */
function fixture(names, files = []) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-pack-prune-'));
  tmpRoots.push(root);
  for (const name of names) fs.mkdirSync(path.join(root, name));
  for (const name of files) fs.writeFileSync(path.join(root, name), 'x');
  return root;
}

function remain(root) {
  return fs.readdirSync(root).sort();
}

check('只留最新 2 个：5 个目录删掉最早 3 个', () => {
  const root = fixture(['20261209-195249', '20261209-200354', '20261209-200554', '20261210-090000', '20261210-120000']);
  const r = pruneReleases(root, 2);
  assert.deepStrictEqual(r.removed.sort(), ['20261209-195249', '20261209-200354', '20261209-200554']);
  assert.deepStrictEqual(r.kept.sort(), ['20261210-090000', '20261210-120000']);
  assert.deepStrictEqual(remain(root), ['20261210-090000', '20261210-120000'], '磁盘上必须真的只剩两个');
});

check('目录数不超过保留数：一个都不删', () => {
  const root = fixture(['20261210-090000', '20261210-120000']);
  const r = pruneReleases(root, 2);
  assert.deepStrictEqual(r.removed, []);
  assert.strictEqual(r.kept.length, 2);
  assert.strictEqual(remain(root).length, 2);
});

check('非时间戳目录不碰：notes / 半截时间戳 / 普通文件都跳过', () => {
  const root = fixture(
    ['20261209-195249', '20261210-090000', 'notes', '20261209-1952', 'backup-2026'],
    ['20261209-185959.zip']
  );
  const r = pruneReleases(root, 1);
  assert.deepStrictEqual(r.removed, ['20261209-195249']);
  assert.deepStrictEqual(r.skipped.sort(), ['20261209-1952', 'backup-2026', 'notes']);
  const left = remain(root);
  for (const name of ['notes', '20261209-1952', 'backup-2026', '20261209-185959.zip']) {
    assert.ok(left.includes(name), name + ' 不该被删');
  }
});

check('刚打包出来的目录排最旧也保留：keepPath 一票否决', () => {
  const root = fixture(['20261209-195249', '20261210-090000', '20261210-120000']);
  const justBuilt = path.join(root, '20261209-195249');
  const r = pruneReleases(root, 1, { keepPath: justBuilt });
  assert.deepStrictEqual(r.kept.sort(), ['20261209-195249', '20261210-120000'], 'kept = 最新 1 个 + 被保护那个');
  assert.deepStrictEqual(r.removed, ['20261210-090000'], '只有中间那个该被删');
  assert.ok(fs.existsSync(justBuilt), '受保护目录不能被删');
});

check('release 目录不存在：返回空清单，不抛错', () => {
  const missing = path.join(os.tmpdir(), 'wb-pack-prune-missing-' + Date.now());
  const r = pruneReleases(missing, 2);
  assert.deepStrictEqual(r, { kept: [], removed: [], failed: [], skipped: [] }, '不存在时什么都不做');
});

check('保留数 0：全部删除', () => {
  const root = fixture(['20261210-090000', '20261210-120000']);
  const r = pruneReleases(root, 0);
  assert.deepStrictEqual(r.removed.sort(), ['20261210-090000', '20261210-120000']);
  assert.deepStrictEqual(remain(root), []);
});

check('按目录名排序即时间序：跨月跨年也不错位', () => {
  const root = fixture(['20251231-235959', '20260101-000000', '20261210-120000']);
  const r = pruneReleases(root, 2);
  assert.deepStrictEqual(r.removed, ['20251231-235959'], '最旧的是上一年那个');
  assert.deepStrictEqual(r.kept.sort(), ['20260101-000000', '20261210-120000']);
});

console.log('\n全部通过：' + passed + ' 项');

for (const root of tmpRoots) fs.rmSync(root, { recursive: true, force: true });
