'use strict';

/**
 * 冒烟脚本输出管道保护检查（无需 Electron）
 * ---------------------------------------------------------------
 * 回归背景：冒烟输出被 `| head` 截断或调用方关闭管道后，Electron 主进程 console.log
 * 触发 EPIPE，被默认未捕获异常处理弹成阻塞对话框；进程继续存活，每写一行反复弹窗。
 * 这里验证两点：
 *   1. 9 个冒烟入口都加载了 scripts/smoke-stdio.js；
 *   2. 输出管道读端关闭时，进程静默退出（不抛未捕获异常、不残留）。
 *
 * 运行：node scripts/smoke-stdio-check.js（由 npm run check 调用）
 */

const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');

const SMOKE_SCRIPTS = [
  'lifecycle-smoke.js',
  'project-flow-smoke.js',
  'new-project-preset-smoke.js',
  'standard-tree-smoke.js',
  'template16949-smoke.js',
  'home-files-smoke.js',
  'home-nav-smoke.js',
  'home-insights-smoke.js',
  'knowledge-smoke.js',
];

let failed = 0;
function check(name, ok, detail) {
  if (!ok) {
    failed++;
    console.log('  FAIL ' + name + (detail === undefined ? '' : ' → ' + detail));
  } else {
    console.log('  ok  ' + name);
  }
}

console.log('[冒烟脚本输出管道保护]');

for (const file of SMOKE_SCRIPTS) {
  const full = path.join(__dirname, file);
  const src = fs.existsSync(full) ? fs.readFileSync(full, 'utf8') : '';
  check(file + ' 加载 smoke-stdio', src.includes("require('./smoke-stdio');"), full);
}

const helper = path.join(__dirname, 'smoke-stdio.js');
const childCode = [
  "require(" + JSON.stringify(helper) + ");",
  "let n = 0;",
  "setInterval(function () { n++; console.log('stdout line ' + n + ' ' + 'x'.repeat(200)); }, 15);",
].join('\n');

const child = spawn(process.execPath, ['-e', childCode], { stdio: ['ignore', 'pipe', 'pipe'] });
let first = true;
let stderr = '';
let done = false;
let timer = null;
function finish(ok, detail) {
  if (done) return;
  done = true;
  clearTimeout(timer);
  check('stdout 读端关闭后进程静默退出（exit=0，无未捕获异常）', ok, detail);
  if (!ok && child.exitCode === null) {
    try {
      child.kill('SIGKILL');
    } catch (_) {}
  }
  console.log(failed ? '失败 ' + failed + ' 项' : '全部通过');
  process.exit(failed ? 1 : 0);
}
child.stderr.on('data', (d) => {
  stderr += String(d);
});
child.stdout.on('data', () => {
  if (!first) return;
  first = false;
  child.stdout.destroy();
});
child.on('exit', (code, signal) => {
  finish(code === 0 && !stderr.trim(), 'code=' + code + ' signal=' + signal + ' stderr=' + JSON.stringify(stderr.slice(-200)));
});
timer = setTimeout(() => {
  finish(false, '4 秒内未退出（疑似孤儿进程）');
}, 4000);
