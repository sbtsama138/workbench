/**
 * 打包脚本
 * ---------------------------------------------------------------
 * 直接调用 electron-packager API，避免 Windows cmd 对正则参数的转义问题。
 * 产物：dist/Workbench-win32-x64/Workbench.exe（免安装，双击即用）
 */
'use strict';

const path = require('node:path');
const fs = require('node:fs');
const packager = require('electron-packager');

const ROOT = path.join(__dirname, '..');
const IGNORE = /(^|\/)(release|dist|build|scripts|\.verify|\.workbuddy|node_modules)(\/|$)/;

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
  out: path.join(ROOT, 'dist'),
  overwrite: true,
  asar: true,
  appVersion: '1.0.0',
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
