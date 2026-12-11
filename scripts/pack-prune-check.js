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
const { execFileSync } = require('node:child_process');

const { pruneReleases, acquireLock, releaseLock, markDone, skipReason, DONE_TTL_MS } = require('./pack');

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

check('打包锁：在跑时二次抢占被拒，释放后可再抢', () => {
  const root = fixture([]);
  const lockPath = acquireLock(root);
  assert.strictEqual(fs.readFileSync(lockPath, 'utf8'), String(process.pid), '锁里必须记当前进程 pid');
  assert.throws(() => acquireLock(root), /已有打包在运行/, '打包在跑时第二次必须被拒，否则会打出两份相同产物');
  releaseLock(lockPath);
  assert.ok(!fs.existsSync(lockPath), '释放后锁文件必须消失');
  releaseLock(acquireLock(root)); // 能再抢到就说明释放干净了
});

check('打包锁：release 目录不存在时自动创建', () => {
  const root = path.join(os.tmpdir(), 'wb-pack-lock-' + Date.now());
  tmpRoots.push(root);
  const lockPath = acquireLock(root);
  assert.ok(fs.existsSync(lockPath), '首次打包时 release/ 还不存在，锁要能自己建目录');
  releaseLock(lockPath);
});

check('打包锁：上次崩在打包中途留下的死锁按 pid 接管', () => {
  const root = fixture([]);
  // 起一个子进程拿它的 pid，它退出后这个 pid 必然已死，用来模拟崩溃残留
  const deadPid = Number(
    execFileSync(process.execPath, ['-e', 'process.stdout.write(String(process.pid))']).toString().trim()
  );
  assert.ok(deadPid > 0, '拿不到子进程 pid 就没法模拟死锁');
  fs.writeFileSync(path.join(root, '.packing'), String(deadPid));
  const lockPath = acquireLock(root);
  assert.strictEqual(fs.readFileSync(lockPath, 'utf8'), String(process.pid), '死锁必须被当前进程接管，不能永久挡住打包');
  releaseLock(lockPath);
});

check('打包锁：锁内容损坏（空文件/非数字）同样接管', () => {
  const root = fixture([]);
  fs.writeFileSync(path.join(root, '.packing'), '');
  releaseLock(acquireLock(root));
  fs.writeFileSync(path.join(root, '.packing'), 'garbage');
  releaseLock(acquireLock(root)); // 读不出 pid 的陈旧锁不能让人一直等
});

check('完成标记：刚打完且源码未变 → 拦下重复执行', () => {
  const root = fixture([]);
  const doneAt = Date.now() - 2000;
  fs.writeFileSync(path.join(root, '.last-pack'), 'done|' + doneAt + '|' + path.join(root, '20261211-120000'));
  const reason = skipReason(root, { sourceMtime: () => doneAt - 1000 });
  assert.ok(reason && /刚打过一份同内容产物/.test(reason), '串行接力（同一条命令被执行两次）只有这道防线能拦住');
});

check('完成标记：源码比标记新 → 允许再打', () => {
  const root = fixture([]);
  const doneAt = Date.now() - 5000;
  fs.writeFileSync(path.join(root, '.last-pack'), 'done|' + doneAt + '|x');
  assert.strictEqual(skipReason(root, { sourceMtime: () => doneAt + 1 }), null, '改过代码就该放行');
});

check('完成标记：--force 跳过', () => {
  const root = fixture([]);
  const doneAt = Date.now() - 1000;
  fs.writeFileSync(path.join(root, '.last-pack'), 'done|' + doneAt + '|x');
  assert.strictEqual(skipReason(root, { force: true, sourceMtime: () => doneAt - 1000 }), null);
});

check('完成标记：超过有效期后失效', () => {
  const root = fixture([]);
  const doneAt = Date.now() - DONE_TTL_MS - 1000;
  fs.writeFileSync(path.join(root, '.last-pack'), 'done|' + doneAt + '|x');
  assert.strictEqual(skipReason(root, { sourceMtime: () => doneAt - 1000 }), null);
});

check('完成标记：没有记录时照常打包', () => {
  assert.strictEqual(skipReason(fixture([]), { sourceMtime: () => Date.now() }), null);
});

check('markDone 落盘，紧随其后的第二次启动被拦', () => {
  const root = fixture([]);
  const outDir = path.join(root, '20261211-130000');
  markDone(root, outDir);
  const text = fs.readFileSync(path.join(root, '.last-pack'), 'utf8');
  assert.ok(text.startsWith('done|') && text.includes(outDir), '完成标记必须记下产物路径');
  assert.ok(skipReason(root, { sourceMtime: () => 0 }), '写完之后立刻重跑必须被拦');
});

check('完成标记不占锁：markDone 之后仍能正常抢锁（互斥不退化）', () => {
  const root = fixture([]);
  const lockPath = acquireLock(root);
  markDone(root, path.join(root, '20261211-140000'));
  releaseLock(lockPath);
  // 关键：完成标记若塞在锁里，接管分支就成了非原子覆盖，并发下会重新打出两份
  const again = acquireLock(root);
  assert.strictEqual(fs.readFileSync(again, 'utf8'), String(process.pid), '锁必须仍可被 wx 排他抢到');
  releaseLock(again);
});

console.log('\n全部通过：' + passed + ' 项');

for (const root of tmpRoots) fs.rmSync(root, { recursive: true, force: true });
