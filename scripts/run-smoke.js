'use strict';

/**
 * 启动画布冒烟（自动清掉 ELECTRON_RUN_AS_NODE）
 * ---------------------------------------------------------------
 * 某些终端/宿主会把 ELECTRON_RUN_AS_NODE 设为 1，那样 electron 会以纯 Node
 * 运行，app/ipcMain 都不存在。这里显式去掉该变量，再拉起真实渲染进程。
 *
 * 运行：npm run smoke
 */

const { spawn } = require('node:child_process');
const path = require('node:path');

const electron = require('electron');
const env = Object.assign({}, process.env);
delete env.ELECTRON_RUN_AS_NODE;

const child = spawn(electron, [path.join(__dirname, 'lifecycle-smoke.js')], {
  stdio: 'inherit',
  env: env,
});

child.on('exit', (code) => process.exit(code === null ? 1 : code));
