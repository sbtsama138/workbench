/**
 * 打包脚本
 * ---------------------------------------------------------------
 * 直接调用 electron-packager API，避免 Windows cmd 对正则参数的转义问题。
 * 产物：release/<YYYYMMDD-HHmmss>/Workbench-win32-x64/Workbench.exe（免安装，双击即用）
 * 每次打包生成独立时间戳目录，不覆盖、不叠加旧产物。
 */
'use strict';

const path = require('node:path');
const fs = require('node:fs');
const packager = require('electron-packager');

const ROOT = path.join(__dirname, '..');
// 产物内排除：产物目录/构建产物/脚本/校验与临时目录/node_modules/内部方案文档，
// 以及任何 .lnk 快捷方式、.gitignore 与开发约定文档 AGENTS.md（产物给最终用户，不需要开发说明）。
// assets 不在排除范围内，模板必须随产物带上。
const IGNORE = /(^|\/)(release|dist|build|scripts|docs|\.verify|\.workbuddy|node_modules)(\/|$)|\.lnk$|(^|\/)(\.gitignore|AGENTS\.md)$/;

/** 版本号以 package.json 为准，保证产物名与关于页一致 */
const APP_VERSION = require(path.join(ROOT, 'package.json')).version;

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

const zipDir = findElectronZip();
if (zipDir) console.log('使用本地 Electron 缓存：' + zipDir);

packager({
  dir: ROOT,
  name: 'Workbench',
  platform: 'win32',
  arch: 'x64',
  out: path.join(ROOT, 'release', timestamp()),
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
  })
  .catch((err) => {
    console.error('打包失败：', err);
    process.exit(1);
  });
