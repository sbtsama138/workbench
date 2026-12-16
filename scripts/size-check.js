'use strict';

/**
 * 文件行数棘轮（无需 Electron）
 * ---------------------------------------------------------------
 * 为什么有这个脚本：AGENTS.md「全局红线」与 docs/dev-guide.md §7 写了「单文件超 500 行先拆」，但只有文字，
 * 没人拦住悄悄变大的文件。这里把它变成确定性检查，进 npm run check。
 *
 * 三条规则：
 *   1. 未登记在基线表里的文件，超过本目录上限即失败（新文件一律不得膨胀）。
 *   2. 登记在基线表里的存量文件，只允许变小（当前行数 > 基线即失败）。
 *   3. 基线值本身不许被改高：与「历史基线」逐项比较，任何一项上升即失败。
 *      历史基线按 ref 优先级取：WB_BASELINE_REF → origin/<GITHUB_BASE_REF> → origin/main → HEAD。
 *      为什么不只比 HEAD：抬高基线一旦提交，HEAD 里就是抬高后的值，规则永远通过；
 *      比 origin/main 才能抓到「已提交但未合并」的抬高。优先级全落空时输出提示并跳过（不再静默）。
 *
 * 上限分两档：源码 500，scripts/ 800。测试脚本按用例数合法增长，用 500 会天天误报。
 * 口径是物理行数，与 git diff 的观感一致，不做注释/空行折算。
 *
 * 运行：node scripts/size-check.js     （由 npm run check 调用）
 */

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..');
const BASELINE_REL = 'scripts/size-baseline.json';

/** 上限规则：按目录前缀匹配，files 为根目录单文件；顺序即优先级 */
const LIMITS = [
  { dir: 'src', limit: 500 },
  { dir: 'lib', limit: 500 },
  { dir: 'scripts', limit: 800 },
];
const ROOT_FILES = { 'main.js': 500, 'preload.js': 500 };
const EXTS = new Set(['.js', '.css', '.html']);
const SKIP_DIRS = new Set(['node_modules', 'release', 'dist', 'build', '.git']);

function toPosix(p) {
  return p.split(path.sep).join('/');
}

/** 该文件的适用上限；不在管辖范围返回 0 */
function limitOf(rel) {
  if (Object.prototype.hasOwnProperty.call(ROOT_FILES, rel)) return ROOT_FILES[rel];
  for (const rule of LIMITS) {
    if (rel.startsWith(rule.dir + '/')) return rule.limit;
  }
  return 0;
}

function countLines(absPath) {
  const buf = fs.readFileSync(absPath);
  if (buf.length === 0) return 0;
  let n = 0;
  for (let i = 0; i < buf.length; i++) if (buf[i] === 0x0a) n++;
  // 末尾没有换行的最后一行也算一行
  if (buf[buf.length - 1] !== 0x0a) n++;
  return n;
}

function walk(dirAbs, out) {
  let entries;
  try {
    entries = fs.readdirSync(dirAbs, { withFileTypes: true });
  } catch (_) {
    return;
  }
  for (const e of entries) {
    if (e.isDirectory()) {
      if (SKIP_DIRS.has(e.name)) continue;
      walk(path.join(dirAbs, e.name), out);
    } else if (e.isFile() && EXTS.has(path.extname(e.name))) {
      out.push(path.join(dirAbs, e.name));
    }
  }
}

/** 采集受管文件：{ rel -> lines } */
function collect(root = ROOT) {
  const files = [];
  for (const rule of LIMITS) walk(path.join(root, rule.dir), files);
  for (const rel of Object.keys(ROOT_FILES)) {
    const abs = path.join(root, rel);
    if (fs.existsSync(abs)) files.push(abs);
  }
  const map = {};
  for (const abs of files) {
    const rel = toPosix(path.relative(root, abs));
    if (!limitOf(rel)) continue;
    map[rel] = countLines(abs);
  }
  return map;
}

/** 读基线表；缺失或损坏返回 null（按空表处理） */
function readBaseline(root = ROOT) {
  const abs = path.join(root, BASELINE_REL);
  if (!fs.existsSync(abs)) return null;
  try {
    const raw = JSON.parse(fs.readFileSync(abs, 'utf8'));
    const map = {};
    for (const k of Object.keys(raw)) {
      const n = Number(raw[k]);
      if (Number.isFinite(n) && n > 0) map[toPosix(k)] = n;
    }
    return map;
  } catch (_) {
    return null;
  }
}

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

/**
 * 纯判定：不读磁盘，只吃数据，方便用例覆盖失败分支。
 * @param {{current:Object, baseline:Object|null, history?:{ref:string,map:Object}|null, head?:Object|null}} input
 *   history 优先；head 仅为兼容旧调用（等价于 history.ref = 'HEAD'）。
 * @returns {{results:Array<{level:string,name:string,detail:string}>}}
 */
function evaluate(input) {
  const current = input.current || {};
  const baseline = input.baseline || {};
  const history = input.history || (input.head ? { ref: 'HEAD', map: input.head } : null);
  const results = [];

  // 1. 基线棘轮
  let ratchetOk = true;
  for (const rel of Object.keys(baseline)) {
    const base = baseline[rel];
    const now = current[rel];
    if (now === undefined) {
      ratchetOk = false;
      results.push({ level: 'fail', name: '存量文件缺失：' + rel, detail: '基线登记了但文件不存在，先从基线表删掉' });
      continue;
    }
    if (now > base) {
      ratchetOk = false;
      results.push({
        level: 'fail',
        name: '存量文件变大了：' + rel,
        detail: '基线 ' + base + ' → 现在 ' + now + '（+' + (now - base) + '），拆出去再改，或把拆出来的逻辑放到新文件',
      });
    }
  }
  if (ratchetOk) results.push({ level: 'ok', name: '存量 ' + Object.keys(baseline).length + ' 个文件均未超基线', detail: '' });

  // 2. 新文件上限
  const newcomers = Object.keys(current).filter((rel) => baseline[rel] === undefined);
  const overs = newcomers.filter((rel) => current[rel] > limitOf(rel));
  if (overs.length === 0) {
    results.push({ level: 'ok', name: '新文件均未超上限（' + newcomers.length + ' 个）', detail: '' });
  } else {
    for (const rel of overs) {
      results.push({
        level: 'fail',
        name: '新文件超上限：' + rel,
        detail: current[rel] + ' 行 > ' + limitOf(rel) + ' 行',
      });
    }
  }

  // 3. 基线条目已瘦到上限以内 → 提示移出（不失败，避免拆完还要手动同步的强制感）
  for (const rel of Object.keys(baseline)) {
    const now = current[rel];
    if (now === undefined) continue;
    if (now <= limitOf(rel)) {
      results.push({ level: 'notice', name: '可移出基线：' + rel, detail: now + ' 行已 ≤ ' + limitOf(rel) + '，从基线表删除该条目' });
    }
  }

  // 4. 基线值不许被改高（对照历史基线，见文件头第 3 条）
  if (history && Object.keys(history.map).length) {
    const was = history.map;
    let raised = 0;
    for (const rel of Object.keys(was)) {
      if (baseline[rel] !== undefined && baseline[rel] > was[rel]) {
        raised++;
        results.push({ level: 'fail', name: '基线被调高：' + rel, detail: was[rel] + ' → ' + baseline[rel] + '（对照 ' + history.ref + '），棘轮只许收紧' });
      }
    }
    if (raised === 0) results.push({ level: 'ok', name: '基线未被调高（对照 ' + history.ref + '）', detail: '' });
  } else {
    results.push({
      level: 'notice',
      name: '基线抬高检查未生效',
      detail: '读不到 ' + BASELINE_REL + ' 的历史版本（无 git / shallow clone / 首次引入），本条规则本轮跳过',
    });
  }

  return { results };
}

/** 候选历史 ref，按可信度排序：显式覆盖 → CI 的 PR 基分支 → 本地远端跟踪 → 本地 HEAD */
function candidateRefs() {
  const out = [];
  if (process.env.WB_BASELINE_REF) out.push(process.env.WB_BASELINE_REF);
  if (process.env.GITHUB_BASE_REF) out.push('origin/' + process.env.GITHUB_BASE_REF);
  out.push('origin/main', 'HEAD');
  return out;
}

function parseBaselineText(txt) {
  const raw = JSON.parse(txt);
  const map = {};
  for (const k of Object.keys(raw)) {
    const n = Number(raw[k]);
    if (Number.isFinite(n) && n > 0) map[toPosix(k)] = n;
  }
  return Object.keys(map).length ? map : null;
}

/** 取历史基线：返回 { ref, map }，全部候选都读不到返回 null */
function readHistoryBaseline() {
  for (const ref of candidateRefs()) {
    try {
      const txt = execFileSync('git', ['show', ref + ':' + BASELINE_REL], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
      const map = parseBaselineText(txt);
      if (map) return { ref, map };
    } catch (_) {
      // ref 不存在或该 ref 里还没有基线表：试下一个候选
    }
  }
  return null;
}

function main() {
  const current = collect();
  const baseline = readBaseline();
  const history = readHistoryBaseline();

  console.log('文件行数棘轮（src/lib/main/preload 上限 500，scripts 上限 800）');
  if (!baseline) console.log('  提示  未找到基线表 ' + BASELINE_REL + '，按空表处理');

  const { results } = evaluate({ current, baseline, history });
  let failed = 0;
  let passed = 0;
  for (const r of results) {
    if (r.level === 'ok') {
      passed++;
      console.log('  ok  ' + r.name + (r.detail ? '  [' + r.detail + ']' : ''));
    } else if (r.level === 'notice') {
      console.log('  提示  ' + r.name + (r.detail ? '  [' + r.detail + ']' : ''));
    } else {
      failed++;
      console.log('  失败  ' + r.name + (r.detail ? '  [' + r.detail + ']' : ''));
    }
  }

  if (failed > 0) {
    console.log('\n失败 ' + failed + ' 项，通过 ' + passed + ' 项');
    process.exitCode = 1;
    return;
  }
  console.log('\n全部通过：' + passed + ' 项');
}

if (require.main === module) main();

module.exports = { collect, readBaseline, readHistoryBaseline, candidateRefs, evaluate, limitOf, LIMITS, ROOT_FILES };
