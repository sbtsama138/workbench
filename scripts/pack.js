/**
 * 打包脚本
 * ---------------------------------------------------------------
 * 直接调用 electron-packager API，避免 Windows cmd 对正则参数的转义问题。
 * 产物：release/<YYYYMMDD-HHmmss>/Workbench-win32-x64/Workbench.exe（免安装，双击即用）
 * 每次打包生成独立时间戳目录，不覆盖、不叠加旧产物；旧产物不自动删除，由人手动清理。
 */
'use strict';

const path = require('node:path');
const fs = require('node:fs');
const packager = require('electron-packager');

const ROOT = path.join(__dirname, '..');
// 产物内排除：产物目录/构建产物/脚本/校验与临时目录/node_modules/内部方案文档，
// 以及任何 .lnk 快捷方式、.gitignore 与开发约定文档 AGENTS.md（产物给最终用户，不需要开发说明）。
// assets 不在排除范围内，模板必须随产物带上。
const IGNORE = /(^|\/)(release|dist|build|scripts|docs|icon-options|\.verify|\.workbuddy|\.oil-ui|\.githooks|\.github|node_modules)(\/|$)|\.lnk$|\.miora$|(^|\/)(\.gitignore|AGENTS\.md)$/;

/** 版本号以 package.json 为准，保证产物名与关于页一致 */
const APP_VERSION = require(path.join(ROOT, 'package.json')).version;

/** 产物目录保留数量：每个时间戳目录约 269MB，留太多会把磁盘吃满 */
const KEEP_RELEASES = 2;

/** 只认自己生成的时间戳目录名，其它目录一律不碰 */
const RELEASE_DIR_RE = /^\d{8}-\d{6}$/;

/** 本地时间时间戳 YYYYMMDD-HHmmss（到秒），无第三方依赖 */
function timestamp(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  const ymd = `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}`;
  const hms = `${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
  return `${ymd}-${hms}`;
}

/**
 * 优先用本机 electron 缓存包离线打包。
 * 没网时 packager 会去 GitHub 下载并报 ENOTFOUND，这里直接把缓存 zip 指给它。
 */
function findElectronZip() {
  const cache = path.join(process.env.LOCALAPPDATA || '', 'electron', 'Cache');
  if (!cache || !fs.existsSync(cache)) return null;
  const dirs = fs.readdirSync(cache);
  for (const name of dirs) {
    const dir = path.join(cache, name);
    let files;
    try {
      if (!fs.statSync(dir).isDirectory()) continue;
      files = fs.readdirSync(dir);
    } catch (_) {
      continue;
    }
    const hit = files.find((f) => /^electron-v[\d.]+-win32-x64\.zip$/.test(f));
    if (hit) return dir;
  }
  return null;
}

/**
 * 清理旧产物：按目录名字典序（等于时间序）保留最新 keep 个。
 *
 * 三条约束：
 *   - 只处理形如 YYYYMMDD-HHmmss 的目录，其它名字进 skipped 不动；
 *   - keepPath 指向的目录（刚打包出来的那个）无论排第几都保留；
 *   - 删除失败（例如产物里的 exe 正在运行）只记进 failed，不抛错、不影响打包结果。
 *
 * @param {string} releaseRoot release/ 的绝对路径
 * @param {number} keep 保留几个最新目录
 * @param {{keepPath?: string}} options
 * @returns {{kept: string[], removed: string[], failed: string[], skipped: string[]}}
 */
function pruneReleases(releaseRoot, keep = KEEP_RELEASES, options = {}) {
  const result = { kept: [], removed: [], failed: [], skipped: [] };
  let entries;
  try {
    entries = fs.readdirSync(releaseRoot, { withFileTypes: true });
  } catch (_) {
    return result; // release/ 还不存在：没有可清理的
  }

  const names = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    if (!RELEASE_DIR_RE.test(entry.name)) {
      result.skipped.push(entry.name);
      continue;
    }
    names.push(entry.name);
  }
  names.sort().reverse();

  const kept = new Set(names.slice(0, Math.max(0, keep)));
  const protectedPath = options.keepPath ? path.resolve(options.keepPath) : '';
  if (protectedPath) {
    for (const name of names) {
      if (path.resolve(releaseRoot, name) === protectedPath) kept.add(name);
    }
  }

  for (const name of names) {
    if (kept.has(name)) {
      result.kept.push(name);
      continue;
    }
    try {
      fs.rmSync(path.join(releaseRoot, name), { recursive: true, force: true, maxRetries: 3 });
      result.removed.push(name);
    } catch (_) {
      result.failed.push(name);
    }
  }
  return result;
}

/** 运行中锁：排他创建（wx），抢到即持有、结束即删 —— 互斥永远走原子创建，不因完成标记而退化 */
const LOCK_NAME = '.packing';

/** 完成标记：与锁分开存，不参与互斥，只供下一次启动判断「刚打过」 */
const LAST_NAME = '.last-pack';

/** 完成标记有效期：这段时间内源码没变就不再重复打包（一次打包约 5 秒，重复启动往往只差不到 1 秒） */
const DONE_TTL_MS = 60000;

/** 参与「源码有没有改过」判定的路径：改了其中任何一个就允许再打一份 */
const SOURCE_WATCH = [
  'main.js',
  'preload.js',
  'package.json',
  'package-lock.json',
  'README.md',
  'assets',
  'src',
  'lib',
  'build',
];

/** 递归取目标下最新的 mtime；路径不存在或读不动算 0，符号链接不跟进去（防止绕环） */
function newestMtime(target) {
  let stat;
  try {
    stat = fs.lstatSync(target, { throwIfNoEntry: false });
  } catch (_) {
    return 0;
  }
  if (!stat) return 0;
  if (stat.isSymbolicLink()) return stat.mtimeMs; // 软链本身当文件看，不跟进去防绕环，也不漏掉它的变更
  if (!stat.isDirectory()) return stat.mtimeMs;
  let names;
  try {
    names = fs.readdirSync(target);
  } catch (_) {
    return stat.mtimeMs; // 读不进目录就只算目录自身，不让一次权限错误打断打包
  }
  let newest = 0;
  for (const name of names) {
    const m = newestMtime(path.join(target, name));
    if (m > newest) newest = m;
  }
  return newest;
}

function sourceNewestMtime() {
  let newest = 0;
  for (const rel of SOURCE_WATCH) {
    const m = newestMtime(path.join(ROOT, rel));
    if (m > newest) newest = m;
  }
  return newest;
}

/** 读锁内容；文件不存在返回 ''，存在但读不动则抛错（不能当成「没有锁」去接管别人的活锁） */
function readLock(lockPath) {
  try {
    return String(fs.readFileSync(lockPath, 'utf8')).trim();
  } catch (err) {
    if (err.code === 'ENOENT') return '';
    throw err;
  }
}

/**
 * 抢打包锁。互斥只有这一条路径：靠 wx 排他创建，并发下也只有一个进程打得出去。
 *
 * 为什么把「刚完成」做成独立文件而不是写进锁：锁要能被下一次打包正常抢到，
 * 一旦为了记住完成状态而延长锁的生命周期，互斥就从原子创建退化成非原子覆盖，并发下会重新打出两份。
 *
 * 死锁接管：上次崩在打包中途会留下 pid 锁，按 pid 判存活后接管（先 rename 抢占再排他重建），
 * 不会被一次崩溃永久挡住，也不会两个进程同时接管。
 *
 * @param {string} releaseRoot release/ 的绝对路径
 * @returns {string} 锁文件路径，交给 releaseLock 释放
 */
function acquireLock(releaseRoot) {
  const lockPath = path.join(releaseRoot, LOCK_NAME);
  fs.mkdirSync(releaseRoot, { recursive: true });

  try {
    fs.writeFileSync(lockPath, String(process.pid), { flag: 'wx', encoding: 'utf8' });
    return lockPath;
  } catch (err) {
    if (err.code !== 'EEXIST') throw err;
  }

  const pid = Number(readLock(lockPath).replace(/^pid\|/, '')) || 0;
  let alive = false;
  if (pid > 0) {
    try {
      process.kill(pid, 0); // 信号 0 只探测进程是否存在，不真的发信号
      alive = true;
    } catch (_) {
      alive = false;
    }
  }
  if (alive) {
    throw new Error('已有打包在运行（pid ' + pid + '）。等它结束；确认没在跑就删掉 ' + lockPath + ' 再试');
  }

  // 陈旧锁（pid 已死或内容写坏）：先 rename 搬走，再校验搬走的确实是那张死锁
  const grave = lockPath + '.' + process.pid + '.stale';
  try {
    fs.renameSync(lockPath, grave);
  } catch (renameErr) {
    if (renameErr.code === 'ENOENT') {
      throw new Error('另一个打包进程刚刚接管了锁（' + lockPath + '），本次中止');
    }
    throw renameErr;
  }

  // rename 不是内容 CAS：搬走的那一刻，文件可能已被别的进程重建成活锁。
  // 只有内容仍是刚才判定为死的那张锁才继续，否则搬回去让位，否则两个进程会各打一份。
  let movedPid = -1;
  try {
    movedPid = Number(readLock(grave).replace(/^pid\|/, '')) || 0;
  } catch (_) {
    movedPid = -1; // 读不动也按「不是那张死锁」处理：宁可这次不接管，也不偷别人的锁
  }
  if (movedPid !== pid) {
    try {
      if (!fs.existsSync(lockPath)) fs.renameSync(grave, lockPath); // 别处已重建就别覆盖它的锁
    } catch (_) {
      // 搬不回去就让它留在 grave，本次让位
    }
    throw new Error('另一个打包进程已接管锁（' + lockPath + '），本次中止');
  }

  try {
    fs.rmSync(grave, { force: true });
    fs.writeFileSync(lockPath, String(process.pid), { flag: 'wx', encoding: 'utf8' });
  } catch (_) {
    throw new Error('抢打包锁失败（' + lockPath + '），请确认没有别的打包在跑');
  }
  return lockPath;
}

/** 读最近一次成功打包记录 { doneAt, dir }；没有或读不出返回 null */
function readLastPack(releaseRoot) {
  try {
    const parts = String(fs.readFileSync(path.join(releaseRoot, LAST_NAME), 'utf8')).trim().split('|');
    const doneAt = Number(parts[1]) || 0;
    if (!doneAt) return null;
    return { doneAt, dir: parts[2] || '?' };
  } catch (_) {
    return null;
  }
}

/**
 * 判断这次是否该跳过：刚打过、源码没改、且没带 --force。
 * 这条防线专门挡「同一条命令被上游执行两次」的串行接力 —— 那时前一次已退出、锁已释放，锁拦不住。
 *
 * @param {string} releaseRoot release/ 的绝对路径
 * @param {{force?: boolean, sourceMtime?: () => number}} options sourceMtime 可注入便于测试
 * @returns {string|null} 跳过原因；该继续打包时返回 null
 */
function skipReason(releaseRoot, options = {}) {
  const last = readLastPack(releaseRoot);
  if (!last) return null;
  const age = Date.now() - last.doneAt;
  if (options.force || age < 0 || age > DONE_TTL_MS) return null;
  const sourceMtime = (options.sourceMtime || sourceNewestMtime)();
  if (sourceMtime > last.doneAt) return null; // 源码改过了，就该再打一份
  return (
    '刚打过一份同内容产物：' +
    last.dir +
    '（' +
    Math.round(age / 1000) +
    ' 秒前，源码未改动）。确需重打：npm run pack -- --force'
  );
}

/** 打包成功：记下完成标记，让紧随其后的重复执行看到「刚打完」 */
function markDone(releaseRoot, outDir) {
  try {
    fs.writeFileSync(path.join(releaseRoot, LAST_NAME), 'done|' + Date.now() + '|' + outDir, 'utf8');
  } catch (_) {
    // 写不进去只是少了这道防线，不影响打包结果
  }
}

function releaseLock(lockPath) {
  try {
    fs.rmSync(lockPath, { force: true });
  } catch (_) {
    // 删不掉只会留下陈旧锁，下次 acquireLock 按 pid 判定接管
  }
}

/** 现存产物清单（只读，不删）：旧产物由用户手动清理 */
function listReleases(releaseRoot) {
  try {
    return fs
      .readdirSync(releaseRoot, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && RELEASE_DIR_RE.test(entry.name))
      .map((entry) => entry.name)
      .sort();
  } catch (_) {
    return [];
  }
}

/** 收集 @gutenye/ocr-node 与 sharp 的完整依赖闭包（含 optionalDependencies） */
function collectOcrRuntimePackages(srcModules) {
  const seen = new Set();
  const list = [];
  const queue = ['@gutenye/ocr-node', 'sharp'];
  while (queue.length) {
    const name = queue.shift();
    if (seen.has(name)) continue;
    seen.add(name);
    list.push(name);
    let pkg = null;
    try { pkg = JSON.parse(fs.readFileSync(path.join(srcModules, name, 'package.json'), 'utf8')); } catch (_) { continue; }
    const deps = Object.assign({}, pkg.dependencies || {}, pkg.optionalDependencies || {});
    Object.keys(deps).forEach((d) => queue.push(d));
  }
  return list;
}

/**
 * 复制精简 PaddleOCR 运行时到 <产物>/resources/ocr-runtime（node_modules 子集 + worker.mjs）。
 * 只保留 win32-x64 CPU 推理必需文件（剔除 darwin/linux/arm64 与 DirectML/dxcompiler）；
 * 产物内缺少运行时时应用自动回退系统 Windows OCR。
 */
function copyOcrRuntime(outDir) {
  const srcModules = path.join(ROOT, 'node_modules');
  const dest = path.join(outDir, 'resources', 'ocr-runtime');
  const destModules = path.join(dest, 'node_modules');
  fs.rmSync(dest, { recursive: true, force: true });
  fs.mkdirSync(destModules, { recursive: true });
  const names = collectOcrRuntimePackages(srcModules);
  let copied = 0;
  for (const name of names) {
    const from = path.join(srcModules, name);
    if (!fs.existsSync(from)) continue;
    fs.mkdirSync(path.dirname(path.join(destModules, name)), { recursive: true });
    fs.cpSync(from, path.join(destModules, name), { recursive: true });
    copied++;
  }
  const binBase = path.join(destModules, 'onnxruntime-node', 'bin', 'napi-v6');
  if (fs.existsSync(binBase)) {
    for (const plat of fs.readdirSync(binBase)) {
      if (plat !== 'win32') { fs.rmSync(path.join(binBase, plat), { recursive: true, force: true }); continue; }
      for (const arch of fs.readdirSync(path.join(binBase, plat))) {
        if (arch !== 'x64') fs.rmSync(path.join(binBase, plat, arch), { recursive: true, force: true });
      }
    }
    for (const dll of ['DirectML.dll', 'dxcompiler.dll']) {
      fs.rmSync(path.join(binBase, 'win32', 'x64', dll), { force: true });
    }
  }
  fs.copyFileSync(path.join(ROOT, 'lib', 'paddle-ocr-worker.mjs'), path.join(dest, 'worker.mjs'));
  return { dest, packages: copied };
}

function main() {
  const forced = process.argv.includes('--force');
  const releaseRoot = path.join(ROOT, 'release');

  // 先判「刚打过」：这一关不过就不必抢锁，避免与串行接力的第二次白白争一遍
  const skip = skipReason(releaseRoot, { force: forced });
  if (skip) {
    console.error('打包中止：' + skip);
    process.exit(1);
  }

  let lockPath;
  try {
    lockPath = acquireLock(releaseRoot);
  } catch (err) {
    console.error('打包中止：' + err.message);
    process.exit(1);
  }

  const zipDir = findElectronZip();
  if (zipDir) console.log('使用本地 Electron 缓存：' + zipDir);

  const outDir = path.join(releaseRoot, timestamp());
  // 先报目标和版本：打包全程静默，不先说清楚就会被当成没跑起来而重复下达
  console.log('开始打包 v' + APP_VERSION + ' → ' + outDir);
  console.log('打包中（约 5 秒无输出属正常，请勿重复下达）');

  packager({
    dir: ROOT,
    name: 'Workbench',
    platform: 'win32',
    arch: 'x64',
    out: outDir,
    overwrite: false,
    asar: true,
    appVersion: APP_VERSION,
    icon: path.join(ROOT, 'build', 'icon.ico'),
    ignore: [IGNORE],
    electronZipDir: zipDir || undefined,
    win32metadata: {
      CompanyName: 'SU',
      ProductName: 'Workbench',
      FileDescription: 'Personal Workbench',
    },
  })
    .then((out) => {
      console.log('打包完成：' + out.join(', '));
      try {
        const ocr = copyOcrRuntime(out[0]);
        console.log('已附带 PaddleOCR 运行时：' + ocr.dest + '（' + ocr.packages + ' 个依赖包）');
      } catch (e) {
        console.error('附带 PaddleOCR 运行时失败（应用将回退系统 OCR）：' + ((e && e.message) || e));
      }
      // 写完完成标记再放锁：互斥照常释放，拦重复执行的是 .last-pack
      markDone(releaseRoot, outDir);
      releaseLock(lockPath);
      // 旧产物不再自动删除（本机删除会被安全钩子拦成回收站且失败，删不删也由用户决定）
      const kept = listReleases(releaseRoot);
      if (kept.length) console.log('现有产物（不再自动删除，请手动清理）：' + kept.join(', '));
    })
    .catch((err) => {
      console.error('打包失败：', err);
      releaseLock(lockPath); // 失败则放行，允许立刻重试
      process.exit(1);
    });
}

if (require.main === module) main();

module.exports = {
  pruneReleases,
  acquireLock,
  releaseLock,
  markDone,
  skipReason,
  listReleases,
  timestamp,
  KEEP_RELEASES,
  DONE_TTL_MS,
  RELEASE_DIR_RE,
  ROOT,
  collectOcrRuntimePackages,
  copyOcrRuntime,
};
