/**
 * 行数棘轮判定用例（纯函数，不读磁盘、不碰 git）
 * ---------------------------------------------------------------
 * 为什么单独一个文件：`size-check.js` 里 `evaluate()` 是纯判定，但它会拦住
 * 每一次提交，判错就会出现「该拦没拦」（漏报）或「不该拦却拦」（误报）。
 * 这里用合成数据把四个规则逐条钉死，尤其第 4 条「基线不许调高」的 ref 回退链。
 *
 * 运行：node scripts/size-check-cases.js     （由 npm run check 调用）
 */

const assert = require('node:assert');

const { evaluate, limitOf } = require('./size-check');

let passed = 0;

function check(name, fn) {
  fn();
  passed++;
  console.log('  ok  ' + name);
}

/** 取判定结果里指定 level 的条目名，方便断言 */
function names(results, level) {
  return results.filter((r) => r.level === level).map((r) => r.name);
}

function fails(results) {
  return names(results, 'fail');
}

function notices(results) {
  return names(results, 'notice');
}

check('存量文件变大 → 失败', () => {
  const r = evaluate({ current: { 'lib/store.js': 720 }, baseline: { 'lib/store.js': 711 }, history: null }).results;
  assert.ok(fails(r).some((n) => n.indexOf('存量文件变大了') === 0), '应报存量变大');
});

check('基线登记的文件消失 → 失败', () => {
  const r = evaluate({ current: {}, baseline: { 'lib/store.js': 711 }, history: null }).results;
  assert.ok(fails(r).some((n) => n.indexOf('存量文件缺失') === 0), '应报文件缺失');
});

check('新文件超上限 → 失败；不超 → 通过', () => {
  const bad = evaluate({ current: { 'src/x.js': 501 }, baseline: {}, history: null }).results;
  assert.ok(fails(bad).some((n) => n.indexOf('新文件超上限') === 0), '501 行应超 500 上限');
  const ok = evaluate({ current: { 'scripts/x.js': 700 }, baseline: {}, history: null }).results;
  assert.deepStrictEqual(fails(ok), [], 'scripts 上限 800，700 行不该失败');
});

check('上限分档：src/lib/main/preload 为 500，scripts 为 800', () => {
  assert.strictEqual(limitOf('src/a.js'), 500);
  assert.strictEqual(limitOf('lib/a.js'), 500);
  assert.strictEqual(limitOf('main.js'), 500);
  assert.strictEqual(limitOf('preload.js'), 500);
  assert.strictEqual(limitOf('scripts/a.js'), 800);
  assert.strictEqual(limitOf('docs/a.md'), 0, '不管辖的目录返回 0');
});

check('基线调高（对照 origin/main）→ 失败，且 detail 写明对照 ref', () => {
  const r = evaluate({
    current: { 'lib/store.js': 800 },
    baseline: { 'lib/store.js': 800 },
    history: { ref: 'origin/main', map: { 'lib/store.js': 711 } },
  }).results;
  const hit = r.find((x) => x.level === 'fail' && x.name.indexOf('基线被调高') === 0);
  assert.ok(hit, '711 → 800 必须判为抬高');
  assert.ok(hit.detail.indexOf('origin/main') !== -1, 'detail 应写明对照的是哪个 ref');
});

check('同一份抬高只在 HEAD 里可见时也能抓到（ref 回退到 HEAD）', () => {
  const r = evaluate({
    current: { 'lib/store.js': 800 },
    baseline: { 'lib/store.js': 800 },
    history: { ref: 'HEAD', map: { 'lib/store.js': 711 } },
  }).results;
  assert.ok(fails(r).some((n) => n.indexOf('基线被调高') === 0), 'HEAD 对照也要能抓到抬高');
});

check('基线降低 / 持平 / 新增条目 → 不算抬高', () => {
  const lower = evaluate({ current: { 'lib/store.js': 650 }, baseline: { 'lib/store.js': 650 }, history: { ref: 'origin/main', map: { 'lib/store.js': 711 } } }).results;
  assert.deepStrictEqual(fails(lower), [], '降低不是抬高');
  const same = evaluate({ current: { 'lib/store.js': 711 }, baseline: { 'lib/store.js': 711 }, history: { ref: 'origin/main', map: { 'lib/store.js': 711 } } }).results;
  assert.deepStrictEqual(fails(same), [], '持平不是抬高');
  const added = evaluate({ current: { 'lib/store.js': 711, 'lib/x.js': 700 }, baseline: { 'lib/store.js': 711, 'lib/x.js': 700 }, history: { ref: 'origin/main', map: { 'lib/store.js': 711 } } }).results;
  assert.deepStrictEqual(fails(added), [], '历史里没有的条目上升不算抬高（只受上限约束）');
});

check('读不到历史基线 → 出提示但不失败（不再静默跳过）', () => {
  const r = evaluate({ current: { 'lib/store.js': 711 }, baseline: { 'lib/store.js': 711 }, history: null }).results;
  assert.deepStrictEqual(fails(r), [], '无历史时不能误报失败');
  assert.ok(notices(r).some((n) => n.indexOf('基线抬高检查未生效') === 0), '应明确提示规则未生效');
});

check('兼容旧调用：只给 head 时等价于 history.ref = HEAD', () => {
  const r = evaluate({ current: {}, baseline: { 'lib/store.js': 800 }, head: { 'lib/store.js': 711 } }).results;
  const hit = r.find((x) => x.level === 'fail' && x.name.indexOf('基线被调高') === 0);
  assert.ok(hit, '只给 head 也要能判定');
  assert.ok(hit.detail.indexOf('HEAD') !== -1, 'detail 应写明 HEAD');
});

check('已瘦到上限以内 → 只给「可移出基线」提示', () => {
  const r = evaluate({ current: { 'lib/store.js': 450 }, baseline: { 'lib/store.js': 450 }, history: { ref: 'origin/main', map: { 'lib/store.js': 450 } } }).results;
  assert.ok(notices(r).some((n) => n.indexOf('可移出基线') === 0), '450 行应提示移出基线');
  assert.deepStrictEqual(fails(r), [], '提示不能变成失败');
});

console.log('\n全部通过：' + passed + ' 项');
