/**
 * 打包脚本
 * ---------------------------------------------------------------
 * 直接调用 electron-packager API，避免 Windows cmd 对正则参数的转义问题。
 * 产物：release/<YYYYMMDD-HHmmss>/Workbench-win32-x64/Workbench.exe（免安装，双击即用）
 * 每次打包生成独立时间戳目录，不覆盖、不叠加旧产物；打包成功后只保留最近 KEEP_RELEASES 个目录。
 */
'use strict';

const path = require('node:path');
const fs = require('node:fs');
const packager = require('electron-packager');

const ROOT = path.join(__dirname, '..');
// 产物内排除：产物目录/构建产物/脚本/校验与临时目录/node_modules/内部方案文档，
// 以及任何 .lnk 快捷方式、.gitignore 与开发约定文档 AGENTS.md（产物给最终用户，不需要开发说明）。
// assets 不在排除范围内，模板必须随产物带上。
const IGNORE = /(^|\/)(release|dist|build|scripts|docs|\.verify|\.workbuddy|\.githooks|\.github|node_modules)(\/|$)|\.lnk$|(^|\/)(\.gitignore|AGENTS\.md)$/;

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

/** 并发锁文件名：同一时刻只允许一个打包进程 */
const LOCK_NAME = '.packing';

/**
 * 抢打包锁，防止连点/重复下达打出两份相同产物。
 *
 * 为什么要锁：目录名取的是开打前的时间戳，两次并发启动会各写一个时间戳目录且都成功，
 * overwrite:false 拦不住（名字不同），结果是两份内容完全一致的产物。
 * 锁里存 pid：上次崩在打包中途会留下陈旧锁，这里按 pid 判存活并接管，
 * 否则一次崩溃就能让后续打包永久被挡。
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

  let pid = 0;
  try {
    pid = Number(String(fs.readFileSync(lockPath, 'utf8')).trim()) || 0;
  } catch (_) {
    pid = 0;
  }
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
  fs.writeFileSync(lockPath, String(process.pid), 'utf8');
  return lockPath;
}

function releaseLock(lockPath) {
  try {
    fs.rmSync(lockPath, { force: true });
  } catch (_) {
    // 删不掉只会留下陈旧锁，下次 acquireLock 按 pid 判定接管
  }
}

function main() {
  const releaseRoot = path.join(ROOT, 'release');
  let lockPath;
  try {
    lockPath = acquireLock(releaseRoot);
  } catch (err) {
    console.error('打包中止：' + err.message);
    process.exit(1);
  }
  // 失败分支都走 process.exit，这里兜底解锁，否则下次打包被自己的锁挡住
  process.on('exit', () => releaseLock(lockPath));

  const zipDir = findElectronZip();
  if (zipDir) console.log('使用本地 Electron 缓存：' + zipDir);

  const outDir = path.join(releaseRoot, timestamp());
  // 先报目标和版本：打包全程静默约 40 秒，不先说清楚就会被当成没跑起来而重复下达
  console.log('开始打包 v' + APP_VERSION + ' → ' + outDir);
  console.log('打包中（约 40 秒无输出属正常，请勿重复下达）');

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
      const pruned = pruneReleases(releaseRoot, KEEP_RELEASES, { keepPath: outDir });
      // 报出还留着哪几个：不清点的话，残留的旧产物会被当成「刚打出来的重复份」
      if (pruned.kept.length) console.log('当前保留（' + pruned.kept.length + ' 个）：' + pruned.kept.join(', '));
      if (pruned.removed.length) console.log('已清理旧产物（只留最近 ' + KEEP_RELEASES + ' 个）：' + pruned.removed.join(', '));
      if (pruned.failed.length) console.log('旧产物删除失败（被占用或被删除保护拦截，需手动删或下次打包再试）：' + pruned.failed.join(', '));
      if (pruned.skipped.length) console.log('跳过非时间戳目录：' + pruned.skipped.join(', '));
    })
    .catch((err) => {
      console.error('打包失败：', err);
      process.exit(1);
    });
}

if (require.main === module) main();

module.exports = { pruneReleases, acquireLock, releaseLock, timestamp, KEEP_RELEASES, RELEASE_DIR_RE, ROOT };
