'use strict';

/**
 * 冒烟脚本输出管道保护（仅测试使用，不参与打包）
 * ---------------------------------------------------------------
 * 当冒烟输出被 `| head` 截断、或调用方提前退出导致读端关闭时，Electron 主进程后续
 * console.log 会触发 EPIPE。Electron 默认把未捕获异常弹成阻塞对话框，且进程继续存活，
 * 每写一行就再弹一次。这里把输出管道的 EPIPE 转为静默退出，避免孤儿进程和反复弹窗。
 * 其他类型的输出错误不吞，照常抛出。
 */

let closing = false;

/** 管道已断时 process.exit 仍可能被挂起；reallyExit 直接终止进程（纯 Node 同样可用） */
function terminate() {
  if (typeof process.reallyExit === 'function') {
    process.reallyExit(0);
    return;
  }
  process.exit(0);
}

function onPipeError(err) {
  if (closing) return;
  const code = err && err.code;
  if (code === 'EPIPE' || code === 'ERR_STREAM_DESTROYED' || code === 'EOF') {
    closing = true;
    terminate();
    return;
  }
  throw err;
}

[process.stdout, process.stderr].forEach(function (stream) {
  if (stream && typeof stream.on === 'function') stream.on('error', onPipeError);
});

/**
 * 用纯 node 启动冒烟脚本时自举成真实 Electron 进程重跑自己（ELECTRON_RUN_AS_NODE 下没有 app/ipcMain）。
 * 返回 true 表示已交给子进程，调用方直接 return；在 Electron 内返回 false 继续执行。
 */
function relaunch(file) {
  if (process.versions.electron && !process.env.ELECTRON_RUN_AS_NODE) return false;
  const { spawn } = require('node:child_process');
  const electron = require('electron');
  const env = Object.assign({}, process.env);
  delete env.ELECTRON_RUN_AS_NODE;
  const child = spawn(electron, [file], { stdio: 'inherit', env: env });
  child.on('exit', (code) => process.exit(code === null ? 1 : code));
  return true;
}

module.exports = { relaunch };
