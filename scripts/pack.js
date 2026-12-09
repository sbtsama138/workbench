/**
 * 打包脚本
 * ---------------------------------------------------------------
 * 直接调用 electron-packager API，避免 Windows cmd 对正则参数的转义问题。
 * 产物：dist/Workbench-win32-x64/Workbench.exe（免安装，双击即用）
 */
'use strict';

const path = require('node:path');
const packager = require('electron-packager');

const ROOT = path.join(__dirname, '..');
const IGNORE = /(^|\/)(release|dist|build|scripts|\.verify|\.workbuddy|node_modules)(\/|$)/;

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
