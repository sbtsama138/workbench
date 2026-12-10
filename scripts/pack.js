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

function main() {
  const zipDir = findElectronZip();
  if (zipDir) console.log('使用本地 Electron 缓存：' + zipDir);

  const releaseRoot = path.join(ROOT, 'release');
  const outDir = path.join(releaseRoot, timestamp());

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

module.exports = { pruneReleases, timestamp, KEEP_RELEASES, RELEASE_DIR_RE, ROOT };
